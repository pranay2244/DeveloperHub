"""Unit tests for Phase 9.1 credential vault cryptographic core."""

from __future__ import annotations

import copy
import dataclasses
import hashlib
import hmac
import json
import pickle
from types import SimpleNamespace

import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import Settings
from app.modules.shared.settings.vault import (
    AAD_VERSION,
    CIPHER_ALG_AES_256_GCM,
    DEFAULT_KEY_ID,
    ENVELOPE_VERSION,
    MASTER_KEY_SIZE_BYTES,
    NONCE_SIZE_BYTES,
    PURPOSE_ENC,
    PURPOSE_FP,
    PURPOSE_PKCE,
    REDACTED_PLACEHOLDER,
    TAG_SIZE_BYTES,
    CredentialIdentity,
    EncryptedEnvelope,
    EnvMasterKeyProvider,
    KeyProvider,
    PkceEnvelope,
    SecretValue,
    VaultDecryptionError,
    VaultEnvelopeError,
    VaultKeyInvalidError,
    VaultKeyNotFoundError,
    VaultMasterKeyMissingError,
    b64url_decode,
    b64url_encode,
    decode_master_key,
    derive_subkey,
    generate_master_key,
    get_vault_status,
    load_master_keys_from_settings,
)


def _make_settings(
    *,
    vault_master_key: str = "",
    vault_active_key_id: str = "",
    vault_master_keys_json: str = "",
) -> SimpleNamespace:
    return SimpleNamespace(
        vault_master_key=vault_master_key,
        vault_active_key_id=vault_active_key_id,
        vault_master_keys_json=vault_master_keys_json,
    )


def _make_provider(key_id: str = "k1") -> tuple[EnvMasterKeyProvider, str]:
    key_b64 = generate_master_key()
    provider = EnvMasterKeyProvider.from_settings(
        _make_settings(vault_master_key=key_b64, vault_active_key_id=key_id)
    )
    return provider, key_b64


def _flip_first_byte(encoded_b64url: str) -> str:
    raw = bytearray(b64url_decode(encoded_b64url))
    raw[0] ^= 0x01
    return b64url_encode(bytes(raw))


def _default_identity(**overrides: object) -> CredentialIdentity:
    data: dict[str, object] = {
        "credential_uid": "cred-uid-001",
        "provider": "youtube",
        "secret_kind": "oauth_refresh_token",
    }
    data.update(overrides)
    return CredentialIdentity(**data)  # type: ignore[arg-type]


def test_settings_loads_without_vault_env_vars(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("VAULT_MASTER_KEY", raising=False)
    monkeypatch.delenv("VAULT_ACTIVE_KEY_ID", raising=False)
    monkeypatch.delenv("VAULT_MASTER_KEYS_JSON", raising=False)

    settings = Settings(_env_file=None)
    assert settings.vault_master_key == ""
    assert settings.vault_active_key_id == ""
    assert settings.vault_master_keys_json == ""

    status = get_vault_status(settings)
    assert status.available is False
    assert status.error_code == "vault_master_key_missing"
    assert status.active_key_id is None
    assert status.loaded_key_ids == ()


def test_hkdf_domain_separation_and_determinism() -> None:
    master_key_a = decode_master_key(generate_master_key(), key_id="k1")
    master_key_b = decode_master_key(generate_master_key(), key_id="k2")

    enc_k1 = derive_subkey(master_key_a, key_id="k1", purpose=PURPOSE_ENC)
    fp_k1 = derive_subkey(master_key_a, key_id="k1", purpose=PURPOSE_FP)
    pkce_k1 = derive_subkey(master_key_a, key_id="k1", purpose=PURPOSE_PKCE)

    assert len(enc_k1) == MASTER_KEY_SIZE_BYTES
    assert len(fp_k1) == MASTER_KEY_SIZE_BYTES
    assert len(pkce_k1) == MASTER_KEY_SIZE_BYTES

    assert enc_k1 == derive_subkey(master_key_a, key_id="k1", purpose=PURPOSE_ENC)
    assert len({enc_k1, fp_k1, pkce_k1}) == 3

    # Same master key bytes with different key_id must yield distinct subkeys.
    enc_k1_as_k2 = derive_subkey(master_key_a, key_id="k2", purpose=PURPOSE_ENC)
    assert enc_k1 != enc_k1_as_k2

    # Different master keys yield distinct subkeys.
    enc_k2 = derive_subkey(master_key_b, key_id="k2", purpose=PURPOSE_ENC)
    assert enc_k1 != enc_k2

    with pytest.raises(VaultKeyInvalidError):
        derive_subkey(master_key_a, key_id="k1", purpose="unknown")

    with pytest.raises(VaultKeyInvalidError):
        derive_subkey(b"too-short", key_id="k1", purpose=PURPOSE_ENC)


@pytest.mark.parametrize(
    "plaintext",
    [
        "1//0gFakeRefreshToken_ABC123",
        "unicode-token-\u00e9-\u4e2d\u6587-\U0001f510",
        "x" * 8192,
        "a",
    ],
)
def test_encrypt_decrypt_round_trip_and_envelope_structure(plaintext: str) -> None:
    provider, key_b64 = _make_provider("k1")
    assert isinstance(provider, KeyProvider)

    identity = _default_identity()
    envelope = provider.encrypt(plaintext, identity)

    assert envelope.envelope_version == ENVELOPE_VERSION
    assert envelope.cipher_alg == CIPHER_ALG_AES_256_GCM
    assert envelope.aad_version == AAD_VERSION
    assert envelope.key_id == "k1"

    nonce, ciphertext, tag = envelope.decode_parts()
    assert len(nonce) == NONCE_SIZE_BYTES
    assert len(tag) == TAG_SIZE_BYTES
    assert len(ciphertext) == len(plaintext.encode("utf-8"))

    # Fingerprint matches HMAC-SHA256 using fp subkey.
    expected_fp = provider.fingerprint(plaintext, key_id="k1")
    assert envelope.fingerprint_hmac == expected_fp
    assert len(envelope.fingerprint_hmac) == 64

    # Repr must only expose non-secret metadata fields.
    env_repr = repr(envelope)
    assert env_repr == (
        f"EncryptedEnvelope(envelope_version={ENVELOPE_VERSION}, "
        f"cipher_alg={CIPHER_ALG_AES_256_GCM!r}, key_id='k1', "
        f"aad_version={AAD_VERSION})"
    )
    if len(plaintext) >= 4:
        assert plaintext not in env_repr
    assert key_b64 not in env_repr
    assert envelope.ciphertext_b64 not in env_repr
    assert envelope.tag_b64 not in env_repr
    assert envelope.nonce_b64 not in env_repr

    decrypted = provider.decrypt(envelope, identity)
    assert isinstance(decrypted, SecretValue)
    assert str(decrypted) == REDACTED_PLACEHOLDER
    assert decrypted.compare(plaintext)
    assert decrypted.reveal() == plaintext


def test_empty_secret_is_rejected() -> None:
    provider, _ = _make_provider("k1")
    identity = _default_identity()

    with pytest.raises(VaultEnvelopeError):
        provider.encrypt("", identity)

    with pytest.raises(VaultEnvelopeError):
        provider.encrypt(SecretValue(""), identity)

    with pytest.raises(VaultEnvelopeError):
        provider.fingerprint("")


def test_nonce_uniqueness_across_consecutive_encryptions() -> None:
    provider, _ = _make_provider("k1")
    identity = _default_identity()
    secret = "identical-secret-value-for-nonce-test"

    nonces: set[str] = set()
    ciphertexts: set[str] = set()
    for _ in range(250):
        env = provider.encrypt(secret, identity)
        nonces.add(env.nonce_b64)
        ciphertexts.add(env.ciphertext_b64)

    assert len(nonces) == 250
    assert len(ciphertexts) == 250


def test_tampering_ciphertext_tag_nonce_and_fingerprint_fails_closed() -> None:
    provider, _ = _make_provider("k1")
    identity = _default_identity()
    envelope = provider.encrypt("super-secret-oauth-token", identity)

    tampered_ct = dataclasses.replace(
        envelope,
        ciphertext_b64=_flip_first_byte(envelope.ciphertext_b64),
    )
    tampered_tag = dataclasses.replace(
        envelope,
        tag_b64=_flip_first_byte(envelope.tag_b64),
    )
    tampered_nonce = dataclasses.replace(
        envelope,
        nonce_b64=_flip_first_byte(envelope.nonce_b64),
    )
    tampered_fp = dataclasses.replace(
        envelope,
        fingerprint_hmac=("0" if envelope.fingerprint_hmac[0] != "0" else "1")
        + envelope.fingerprint_hmac[1:],
    )

    for candidate in (tampered_ct, tampered_tag, tampered_nonce, tampered_fp):
        with pytest.raises(VaultDecryptionError):
            provider.decrypt(candidate, identity)


def test_aad_binding_prevents_cross_row_swap_and_metadata_mutation() -> None:
    provider, _ = _make_provider("k1")
    id_a = _default_identity(credential_uid="cred-row-a", provider="youtube", secret_kind="oauth_refresh_token")
    env_a = provider.encrypt("secret-bound-to-row-a", id_a)

    # Cross-row swap: copying ciphertext/nonce/tag to a different credential_uid fails.
    id_b = _default_identity(credential_uid="cred-row-b", provider="youtube", secret_kind="oauth_refresh_token")
    with pytest.raises(VaultDecryptionError):
        provider.decrypt(env_a, id_b)

    # Mutating provider or secret_kind fails.
    with pytest.raises(VaultDecryptionError):
        provider.decrypt(env_a, _default_identity(credential_uid="cred-row-a", provider="openai"))
    with pytest.raises(VaultDecryptionError):
        provider.decrypt(env_a, _default_identity(credential_uid="cred-row-a", secret_kind="api_key"))

    # Mutating version fields fails.
    with pytest.raises(VaultDecryptionError):
        provider.decrypt(env_a, _default_identity(credential_uid="cred-row-a", envelope_version=2))
    with pytest.raises(VaultDecryptionError):
        provider.decrypt(env_a, _default_identity(credential_uid="cred-row-a", aad_version=2))

    # Unsupported envelope versions are rejected at construction time.
    with pytest.raises(VaultEnvelopeError):
        dataclasses.replace(env_a, envelope_version=2)
    with pytest.raises(VaultEnvelopeError):
        dataclasses.replace(env_a, aad_version=2)


def test_canonical_aad_excludes_mutable_labels_and_keys() -> None:
    identity = _default_identity(
        credential_uid="cred-uid-immutable",
        provider="youtube",
        secret_kind="oauth_refresh_token",
    )
    decoded = json.loads(identity.canonical_aad().decode("utf-8"))
    assert decoded == {
        "aad_v": AAD_VERSION,
        "kind": "oauth_refresh_token",
        "provider": "youtube",
        "uid": "cred-uid-immutable",
        "v": ENVELOPE_VERSION,
    }
    assert identity.canonical_aad() == b'{"aad_v":1,"kind":"oauth_refresh_token","provider":"youtube","uid":"cred-uid-immutable","v":1}'


def test_key_rotation_and_reencryption() -> None:
    k1_b64 = generate_master_key()
    k2_b64 = generate_master_key()
    identity = _default_identity(credential_uid="cred-rotate-1")
    secret = "rotate-me-safely-token"

    provider_k1 = EnvMasterKeyProvider.from_settings(
        _make_settings(vault_master_key=k1_b64)
    )
    assert provider_k1.active_key_id == DEFAULT_KEY_ID
    env_k1 = provider_k1.encrypt(secret, identity)
    assert env_k1.key_id == "k1"

    # Both keys loaded, k2 active: old k1 envelope remains readable.
    keyring_json = json.dumps({"k1": k1_b64, "k2": k2_b64})
    provider_dual = EnvMasterKeyProvider.from_settings(
        _make_settings(vault_master_keys_json=keyring_json, vault_active_key_id="k2")
    )
    assert provider_dual.active_key_id == "k2"
    assert provider_dual.loaded_key_ids == ("k1", "k2")
    assert provider_dual.decrypt(env_k1, identity).compare(secret)

    # Re-encrypt upgrades envelope to k2 with a fresh nonce and distinct fingerprint.
    env_k2 = provider_dual.reencrypt(env_k1, identity)
    assert env_k2.key_id == "k2"
    assert env_k2.nonce_b64 != env_k1.nonce_b64
    assert env_k2.fingerprint_hmac != env_k1.fingerprint_hmac
    assert provider_dual.decrypt(env_k2, identity).compare(secret)

    # Removing k1 leaves k2 readable and old k1 envelope fails with VaultKeyNotFoundError.
    provider_k2_only = EnvMasterKeyProvider.from_settings(
        _make_settings(
            vault_master_keys_json=json.dumps({"k2": k2_b64}),
            vault_active_key_id="k2",
        )
    )
    assert provider_k2_only.decrypt(env_k2, identity).compare(secret)
    with pytest.raises(VaultKeyNotFoundError):
        provider_k2_only.decrypt(env_k1, identity)


def test_master_key_loading_validation_and_conflict_checks() -> None:
    # Missing key
    with pytest.raises(VaultMasterKeyMissingError):
        load_master_keys_from_settings(_make_settings())

    # Invalid base64 / wrong length / whitespace
    for bad in ("not!base64", "AAAA", f" {generate_master_key()} ", generate_master_key()[:-4]):
        with pytest.raises(VaultKeyInvalidError) as exc_info:
            decode_master_key(bad, key_id="k1")
        assert bad.strip() not in str(exc_info.value)

    # Invalid JSON keyring
    for bad_json in ("{not-json", "[]", "{}", '{"k1": 123}', '{"bad key": "' + generate_master_key() + '"}'):
        with pytest.raises(VaultKeyInvalidError):
            load_master_keys_from_settings(_make_settings(vault_master_keys_json=bad_json))

    k1 = generate_master_key()
    k2 = generate_master_key()

    # Multiple keys without active_key_id fails closed
    with pytest.raises(VaultKeyInvalidError):
        load_master_keys_from_settings(
            _make_settings(vault_master_keys_json=json.dumps({"k1": k1, "k2": k2}))
        )

    # Unknown active_key_id fails closed
    with pytest.raises(VaultKeyNotFoundError):
        load_master_keys_from_settings(
            _make_settings(
                vault_master_keys_json=json.dumps({"k1": k1}),
                vault_active_key_id="k99",
            )
        )

    # Conflicting VAULT_MASTER_KEY vs VAULT_MASTER_KEYS_JSON for same key_id fails closed
    with pytest.raises(VaultKeyInvalidError) as conflict_exc:
        load_master_keys_from_settings(
            _make_settings(
                vault_master_key=k1,
                vault_master_keys_json=json.dumps({"k1": k2}),
                vault_active_key_id="k1",
            )
        )
    assert k1 not in str(conflict_exc.value)
    assert k2 not in str(conflict_exc.value)

    # Identical key duplicated across both env vars is permitted cleanly
    active_id, keys = load_master_keys_from_settings(
        _make_settings(
            vault_master_key=k1,
            vault_master_keys_json=json.dumps({"k1": k1}),
            vault_active_key_id="k1",
        )
    )
    assert active_id == "k1"
    assert list(keys.keys()) == ["k1"]

    # Padded base64url master key works cleanly
    padded_k1 = k1 + "="
    active_id, _ = load_master_keys_from_settings(_make_settings(vault_master_key=padded_k1))
    assert active_id == "k1"

    # get_vault_status reports invalid keys without raising or leaking secret bytes
    bad_key = "short-bad-key-sentinel"
    status = get_vault_status(_make_settings(vault_master_key=bad_key))
    assert status.available is False
    assert status.error_code == "vault_key_invalid"
    assert bad_key not in (status.error_message or "")


def test_secret_value_redaction_compare_and_hinting() -> None:
    raw = "sk-live-secret-1234567890"
    secret = SecretValue(raw)

    assert repr(secret) == REDACTED_PLACEHOLDER
    assert str(secret) == REDACTED_PLACEHOLDER
    assert f"{secret}" == REDACTED_PLACEHOLDER
    assert f"{secret:>20}" == REDACTED_PLACEHOLDER
    assert raw not in repr(secret)
    assert secret.reveal() == raw
    assert secret.compare(raw) is True
    assert secret.compare(SecretValue(raw)) is True
    assert secret.compare("sk-live-wrong") is False
    assert secret.compare(12345) is False  # type: ignore[arg-type]

    # Copy preserves wrapper safely; pickling and hashing are blocked.
    assert copy.copy(secret).compare(raw) is True
    assert copy.deepcopy(secret).compare(raw) is True
    with pytest.raises(TypeError):
        pickle.dumps(secret)
    with pytest.raises(TypeError):
        hash(secret)

    # Hinting allowed ONLY for api_key with length >= 12.
    assert secret.hint(secret_kind="api_key") == "...7890"
    assert SecretValue("short_key11").hint(secret_kind="api_key") is None
    assert secret.hint(secret_kind="oauth_refresh_token") is None
    assert secret.hint(secret_kind="oauth_access_token") is None
    assert secret.hint(secret_kind="oauth_client_secret") is None
    assert secret.hint(secret_kind="pkce_verifier") is None


def test_pkce_verifier_round_trip_and_cross_purpose_isolation() -> None:
    provider, key_b64 = _make_provider("k1")
    master_bytes = decode_master_key(key_b64, key_id="k1")
    state_hash_a = hashlib.sha256(b"oauth-state-a").hexdigest()
    state_hash_b = hashlib.sha256(b"oauth-state-b").hexdigest()
    verifier = "pkce-verifier-random-value-0123456789abcdef"

    pkce_env = provider.encrypt_pkce_verifier(verifier, state_hash=state_hash_a)
    assert isinstance(pkce_env, PkceEnvelope)
    assert verifier not in repr(pkce_env)
    assert provider.decrypt_pkce_verifier(pkce_env, state_hash=state_hash_a).compare(verifier)

    # Wrong state_hash fails closed.
    with pytest.raises(VaultDecryptionError):
        provider.decrypt_pkce_verifier(pkce_env, state_hash=state_hash_b)

    # Cross-purpose isolation: PKCE subkey cannot decrypt credential envelopes and vice versa.
    identity = _default_identity(credential_uid="cred-cross-purpose")
    cred_env = provider.encrypt("oauth-refresh-secret", identity)

    nonce, ciphertext, tag = cred_env.decode_parts()
    pkce_subkey = derive_subkey(master_bytes, key_id="k1", purpose=PURPOSE_PKCE)
    with pytest.raises(Exception):
        AESGCM(pkce_subkey).decrypt(nonce, ciphertext + tag, identity.canonical_aad())

    # Attempting to wrap a PKCE ciphertext as a credential envelope also fails closed.
    fp_key = derive_subkey(master_bytes, key_id="k1", purpose=PURPOSE_FP)
    forged_fp = hmac.new(fp_key, verifier.encode("utf-8"), hashlib.sha256).hexdigest()
    forged_cred_env = EncryptedEnvelope(
        envelope_version=pkce_env.envelope_version,
        cipher_alg=pkce_env.cipher_alg,
        key_id=pkce_env.key_id,
        nonce_b64=pkce_env.nonce_b64,
        ciphertext_b64=pkce_env.ciphertext_b64,
        tag_b64=pkce_env.tag_b64,
        aad_version=pkce_env.aad_version,
        fingerprint_hmac=forged_fp,
    )
    with pytest.raises(VaultDecryptionError):
        provider.decrypt(forged_cred_env, identity)


def test_provider_repr_and_exceptions_never_leak_key_material() -> None:
    provider, key_b64 = _make_provider("k1")
    provider_repr = repr(provider)
    assert key_b64 not in provider_repr
    assert "k1" in provider_repr

    status = provider.status()
    assert status.available is True
    assert status.crypto_backend_installed is True
    assert status.active_key_id == "k1"
    assert key_b64 not in repr(status)

    identity = _default_identity()
    secret = "never-leak-this-secret-token"
    envelope = provider.encrypt(secret, identity)
    tampered = dataclasses.replace(envelope, tag_b64=_flip_first_byte(envelope.tag_b64))
    with pytest.raises(VaultDecryptionError) as exc_info:
        provider.decrypt(tampered, identity)
    msg = str(exc_info.value)
    assert secret not in msg
    assert key_b64 not in msg
    assert envelope.ciphertext_b64 not in msg
