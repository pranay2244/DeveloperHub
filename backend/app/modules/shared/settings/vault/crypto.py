"""Vault cryptographic core: HKDF-SHA256 derivation and AES-256-GCM envelopes.

The ``cryptography`` package is imported lazily inside cryptographic helpers so
non-vault modules and pure-Python vault types/config diagnostics remain
importable when the optional dependency is unavailable.
"""

from __future__ import annotations

import hashlib
import hmac
import importlib.util
import json
import os
from typing import Any

from .exceptions import (
    VaultDecryptionError,
    VaultEnvelopeError,
    VaultError,
    VaultKeyInvalidError,
    VaultKeyNotFoundError,
    VaultMasterKeyMissingError,
    VaultUnavailableError,
)
from .secret import SecretValue
from .types import (
    AAD_VERSION,
    ALLOWED_PURPOSES,
    CIPHER_ALG_AES_256_GCM,
    DEFAULT_KEY_ID,
    ENVELOPE_VERSION,
    HKDF_SALT,
    KEY_ID_PATTERN,
    MASTER_KEY_SIZE_BYTES,
    NONCE_SIZE_BYTES,
    PURPOSE_ENC,
    PURPOSE_FP,
    PURPOSE_PKCE,
    STATE_HASH_PATTERN,
    TAG_SIZE_BYTES,
    CredentialIdentity,
    EncryptedEnvelope,
    PkceEnvelope,
    VaultStatus,
    b64url_decode,
    b64url_encode,
)


def _require_crypto() -> tuple[Any, Any, Any, Any]:
    """Lazily import cryptography primitives or raise VaultUnavailableError."""
    try:
        from cryptography.exceptions import InvalidTag
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    except ImportError as exc:
        raise VaultUnavailableError(
            "The 'cryptography' package is required for vault encryption."
        ) from exc
    return AESGCM, HKDF, hashes, InvalidTag


def is_crypto_backend_installed() -> bool:
    """Return True if the ``cryptography`` package is importable."""
    return importlib.util.find_spec("cryptography") is not None


def _validate_key_id_for_config(key_id: str) -> str:
    if not isinstance(key_id, str) or not KEY_ID_PATTERN.fullmatch(key_id):
        raise VaultKeyInvalidError("Configured vault key_id is invalid.")
    return key_id


def _validate_state_hash(state_hash: str) -> str:
    if not isinstance(state_hash, str) or not STATE_HASH_PATTERN.fullmatch(state_hash):
        raise VaultEnvelopeError("Invalid OAuth state_hash for PKCE encryption.")
    return state_hash


def _pkce_aad(
    state_hash: str,
    *,
    envelope_version: int = ENVELOPE_VERSION,
    aad_version: int = AAD_VERSION,
) -> bytes:
    validated_state_hash = _validate_state_hash(state_hash)
    payload = {
        "aad_v": aad_version,
        "purpose": PURPOSE_PKCE,
        "state_hash": validated_state_hash,
        "v": envelope_version,
    }
    return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _hkdf_info(key_id: str, purpose: str) -> bytes:
    _validate_key_id_for_config(key_id)
    if purpose == PURPOSE_ENC:
        return f"aes-256-gcm:enc:{key_id}".encode("utf-8")
    if purpose == PURPOSE_FP:
        return f"hmac-sha256:fp:{key_id}".encode("utf-8")
    if purpose == PURPOSE_PKCE:
        return f"aes-256-gcm:pkce:{key_id}".encode("utf-8")
    raise VaultKeyInvalidError("Unsupported HKDF key-derivation purpose.")


def generate_master_key() -> str:
    """Generate a cryptographically random 32-byte master key encoded as base64url."""
    return b64url_encode(os.urandom(MASTER_KEY_SIZE_BYTES))


def decode_master_key(raw: str, *, key_id: str = DEFAULT_KEY_ID) -> bytes:
    """Decode and strictly validate a 32-byte base64url master key.

    Accepts canonical padded or unpadded URL-safe base64 without whitespace.
    Never echoes ``raw`` in exception messages.
    """
    _validate_key_id_for_config(key_id)
    if not isinstance(raw, str) or not raw:
        raise VaultKeyInvalidError(f"Master key for '{key_id}' must be a non-empty string.")
    try:
        key_bytes = b64url_decode(raw, allow_padding=True)
    except VaultEnvelopeError as exc:
        raise VaultKeyInvalidError(
            f"Master key for '{key_id}' is not valid canonical base64url."
        ) from exc
    if len(key_bytes) != MASTER_KEY_SIZE_BYTES:
        raise VaultKeyInvalidError(
            f"Master key for '{key_id}' must decode to exactly {MASTER_KEY_SIZE_BYTES} bytes."
        )
    return key_bytes


def derive_subkey(master_key: bytes, *, key_id: str, purpose: str) -> bytes:
    """Derive a domain-separated 32-byte subkey using HKDF-SHA256 (RFC 5869)."""
    if not isinstance(master_key, bytes) or len(master_key) != MASTER_KEY_SIZE_BYTES:
        raise VaultKeyInvalidError(
            f"Master key material must be exactly {MASTER_KEY_SIZE_BYTES} bytes."
        )
    if purpose not in ALLOWED_PURPOSES:
        raise VaultKeyInvalidError("Unsupported HKDF key-derivation purpose.")
    _, HKDF, hashes, _ = _require_crypto()
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=MASTER_KEY_SIZE_BYTES,
        salt=HKDF_SALT,
        info=_hkdf_info(key_id, purpose),
    )
    return hkdf.derive(master_key)


def load_master_keys_from_settings(settings: Any) -> tuple[str, dict[str, bytes]]:
    """Parse and validate vault master keyring settings from a Settings object.

    Supports:
    - ``vault_master_key`` (single 32-byte base64url master key; defaults to
      ``key_id="k1"`` unless ``vault_active_key_id`` is provided when no JSON
      keyring is present).
    - ``vault_master_keys_json`` (JSON object mapping ``key_id`` -> base64url
      32-byte key string for zero-downtime key rotation).
    - ``vault_active_key_id`` (required whenever more than one key is loaded).

    Fails closed if both sources define the same ``key_id`` with different bytes.
    """
    raw_single = getattr(settings, "vault_master_key", "") or ""
    raw_json = getattr(settings, "vault_master_keys_json", "") or ""
    raw_active_id = getattr(settings, "vault_active_key_id", "") or ""

    if not isinstance(raw_single, str) or not isinstance(raw_json, str):
        raise VaultKeyInvalidError("Vault master key settings must be strings.")
    if not isinstance(raw_active_id, str):
        raise VaultKeyInvalidError("VAULT_ACTIVE_KEY_ID must be a string.")

    single_value = raw_single.strip()
    json_value = raw_json.strip()
    active_id = raw_active_id.strip()

    keys: dict[str, bytes] = {}

    if json_value:
        try:
            parsed = json.loads(json_value)
        except json.JSONDecodeError as exc:
            raise VaultKeyInvalidError("VAULT_MASTER_KEYS_JSON must be valid JSON.") from exc
        if not isinstance(parsed, dict) or not parsed:
            raise VaultKeyInvalidError("VAULT_MASTER_KEYS_JSON must be a non-empty JSON object.")
        for key_id, encoded_key in parsed.items():
            validated_id = _validate_key_id_for_config(key_id)
            if not isinstance(encoded_key, str):
                raise VaultKeyInvalidError(
                    f"VAULT_MASTER_KEYS_JSON value for '{validated_id}' must be a string."
                )
            keys[validated_id] = decode_master_key(encoded_key, key_id=validated_id)

    if single_value:
        # When VAULT_MASTER_KEY is used alone, honor VAULT_ACTIVE_KEY_ID if given.
        # When combined with VAULT_MASTER_KEYS_JSON, VAULT_MASTER_KEY always
        # binds to DEFAULT_KEY_ID ("k1") and fails closed on conflicting bytes.
        single_key_id = (
            _validate_key_id_for_config(active_id)
            if (active_id and not json_value)
            else DEFAULT_KEY_ID
        )
        single_bytes = decode_master_key(single_value, key_id=single_key_id)
        existing = keys.get(single_key_id)
        if existing is not None:
            if not hmac.compare_digest(existing, single_bytes):
                raise VaultKeyInvalidError(
                    f"Conflicting master key configuration for key_id '{single_key_id}'."
                )
        else:
            keys[single_key_id] = single_bytes

    if not keys:
        raise VaultMasterKeyMissingError(
            "No vault master key is configured. Set VAULT_MASTER_KEY or VAULT_MASTER_KEYS_JSON."
        )

    if active_id:
        validated_active = _validate_key_id_for_config(active_id)
        if validated_active not in keys:
            raise VaultKeyNotFoundError(
                f"Configured VAULT_ACTIVE_KEY_ID '{validated_active}' was not found in keyring."
            )
        selected_active = validated_active
    elif len(keys) == 1:
        selected_active = next(iter(keys))
    else:
        raise VaultKeyInvalidError(
            "VAULT_ACTIVE_KEY_ID must be set when multiple vault master keys are configured."
        )

    return selected_active, keys


def _coerce_non_empty_secret(secret: SecretValue | str, *, label: str) -> SecretValue:
    if isinstance(secret, SecretValue):
        wrapped = secret
    elif isinstance(secret, str):
        wrapped = SecretValue(secret)
    else:
        raise VaultEnvelopeError(f"{label} must be a SecretValue or str.")
    if not wrapped:
        raise VaultEnvelopeError(f"{label} must not be empty.")
    return wrapped


class EnvMasterKeyProvider:
    """In-memory keyring provider backed by environment/settings master keys."""

    def __init__(self, *, active_key_id: str, keys: dict[str, bytes]) -> None:
        if not keys:
            raise VaultMasterKeyMissingError("Vault keyring must contain at least one master key.")
        validated_active = _validate_key_id_for_config(active_key_id)
        validated_keys: dict[str, bytes] = {}
        for key_id, raw_key in keys.items():
            vid = _validate_key_id_for_config(key_id)
            if not isinstance(raw_key, bytes) or len(raw_key) != MASTER_KEY_SIZE_BYTES:
                raise VaultKeyInvalidError(
                    f"Master key for '{vid}' must be exactly {MASTER_KEY_SIZE_BYTES} bytes."
                )
            validated_keys[vid] = raw_key
        if validated_active not in validated_keys:
            raise VaultKeyNotFoundError(
                f"Active key_id '{validated_active}' was not found in keyring."
            )

        self._active_key_id = validated_active
        self._keys = validated_keys
        self._subkey_cache: dict[tuple[str, str], bytes] = {}

    @classmethod
    def from_settings(cls, settings: Any) -> EnvMasterKeyProvider:
        """Instantiate a provider from application settings."""
        active_key_id, keys = load_master_keys_from_settings(settings)
        return cls(active_key_id=active_key_id, keys=keys)

    @property
    def active_key_id(self) -> str:
        return self._active_key_id

    @property
    def loaded_key_ids(self) -> tuple[str, ...]:
        return tuple(sorted(self._keys.keys()))

    def _get_master_key(self, key_id: str) -> bytes:
        _validate_key_id_for_config(key_id)
        master_key = self._keys.get(key_id)
        if master_key is None:
            raise VaultKeyNotFoundError(f"Vault key_id '{key_id}' is not loaded in keyring.")
        return master_key

    def _get_subkey(self, key_id: str, purpose: str) -> bytes:
        cache_key = (key_id, purpose)
        cached = self._subkey_cache.get(cache_key)
        if cached is not None:
            return cached
        master_key = self._get_master_key(key_id)
        derived = derive_subkey(master_key, key_id=key_id, purpose=purpose)
        self._subkey_cache[cache_key] = derived
        return derived

    def _encrypt_with_key(
        self,
        plaintext: bytes,
        *,
        aad: bytes,
        key_id: str,
        purpose: str,
    ) -> tuple[str, str, str]:
        AESGCM, _, _, _ = _require_crypto()
        enc_key = self._get_subkey(key_id, purpose)
        nonce = os.urandom(NONCE_SIZE_BYTES)
        ct_and_tag = AESGCM(enc_key).encrypt(nonce, plaintext, aad)
        ciphertext = ct_and_tag[:-TAG_SIZE_BYTES]
        tag = ct_and_tag[-TAG_SIZE_BYTES:]
        return b64url_encode(nonce), b64url_encode(ciphertext), b64url_encode(tag)

    def _decrypt_with_key(
        self,
        nonce: bytes,
        ciphertext: bytes,
        tag: bytes,
        *,
        aad: bytes,
        key_id: str,
        purpose: str,
    ) -> bytes:
        AESGCM, _, _, InvalidTag = _require_crypto()
        enc_key = self._get_subkey(key_id, purpose)
        try:
            return AESGCM(enc_key).decrypt(nonce, ciphertext + tag, aad)
        except InvalidTag as exc:
            raise VaultDecryptionError(
                "Failed to authenticate and decrypt vault envelope."
            ) from exc

    def fingerprint(
        self,
        secret: SecretValue | str,
        *,
        key_id: str | None = None,
    ) -> str:
        """Compute HMAC-SHA256 fingerprint using the domain-separated ``fp`` subkey."""
        wrapped = _coerce_non_empty_secret(secret, label="Secret value")
        resolved_key_id = key_id if key_id is not None else self._active_key_id
        fp_key = self._get_subkey(resolved_key_id, PURPOSE_FP)
        return hmac.new(fp_key, wrapped.reveal().encode("utf-8"), hashlib.sha256).hexdigest()

    def encrypt(
        self,
        secret: SecretValue | str,
        identity: CredentialIdentity,
    ) -> EncryptedEnvelope:
        """Encrypt a credential secret bound to its immutable CredentialIdentity AAD."""
        return self._encrypt_credential(secret, identity, key_id=self._active_key_id)

    def _encrypt_credential(
        self,
        secret: SecretValue | str,
        identity: CredentialIdentity,
        *,
        key_id: str,
    ) -> EncryptedEnvelope:
        if not isinstance(identity, CredentialIdentity):
            raise VaultEnvelopeError("A valid CredentialIdentity is required.")
        if identity.envelope_version != ENVELOPE_VERSION:
            raise VaultEnvelopeError("Unsupported envelope_version for encryption.")
        if identity.aad_version != AAD_VERSION:
            raise VaultEnvelopeError("Unsupported aad_version for encryption.")

        wrapped = _coerce_non_empty_secret(secret, label="Secret value")
        plaintext_bytes = wrapped.reveal().encode("utf-8")
        nonce_b64, ciphertext_b64, tag_b64 = self._encrypt_with_key(
            plaintext_bytes,
            aad=identity.canonical_aad(),
            key_id=key_id,
            purpose=PURPOSE_ENC,
        )
        fp_key = self._get_subkey(key_id, PURPOSE_FP)
        fp_hex = hmac.new(fp_key, plaintext_bytes, hashlib.sha256).hexdigest()
        return EncryptedEnvelope(
            envelope_version=ENVELOPE_VERSION,
            cipher_alg=CIPHER_ALG_AES_256_GCM,
            key_id=key_id,
            nonce_b64=nonce_b64,
            ciphertext_b64=ciphertext_b64,
            tag_b64=tag_b64,
            aad_version=AAD_VERSION,
            fingerprint_hmac=fp_hex,
        )

    def decrypt(
        self,
        envelope: EncryptedEnvelope,
        identity: CredentialIdentity,
    ) -> SecretValue:
        """Decrypt and verify a credential envelope against its immutable AAD."""
        if not isinstance(envelope, EncryptedEnvelope):
            raise VaultEnvelopeError("A valid EncryptedEnvelope is required.")
        if not isinstance(identity, CredentialIdentity):
            raise VaultEnvelopeError("A valid CredentialIdentity is required.")
        if envelope.envelope_version != identity.envelope_version:
            raise VaultDecryptionError("Envelope version does not match credential identity.")
        if envelope.aad_version != identity.aad_version:
            raise VaultDecryptionError("AAD version does not match credential identity.")

        nonce, ciphertext, tag = envelope.decode_parts()
        plaintext_bytes = self._decrypt_with_key(
            nonce,
            ciphertext,
            tag,
            aad=identity.canonical_aad(),
            key_id=envelope.key_id,
            purpose=PURPOSE_ENC,
        )

        # Verify stored fingerprint HMAC against decrypted plaintext using fp subkey.
        fp_key = self._get_subkey(envelope.key_id, PURPOSE_FP)
        expected_fp = hmac.new(fp_key, plaintext_bytes, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected_fp, envelope.fingerprint_hmac):
            raise VaultDecryptionError(
                "Vault envelope fingerprint verification failed."
            )

        try:
            plaintext = plaintext_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise VaultDecryptionError("Decrypted vault payload is not valid UTF-8.") from exc
        return SecretValue(plaintext)

    def reencrypt(
        self,
        envelope: EncryptedEnvelope,
        identity: CredentialIdentity,
        *,
        target_key_id: str | None = None,
    ) -> EncryptedEnvelope:
        """Decrypt an envelope and re-encrypt it under ``target_key_id`` (or active key)."""
        resolved_target = target_key_id if target_key_id is not None else self._active_key_id
        self._get_master_key(resolved_target)
        secret = self.decrypt(envelope, identity)
        return self._encrypt_credential(secret, identity, key_id=resolved_target)

    def encrypt_pkce_verifier(
        self,
        verifier: SecretValue | str,
        *,
        state_hash: str,
    ) -> PkceEnvelope:
        """Encrypt an OAuth PKCE verifier using the domain-separated ``pkce`` subkey."""
        wrapped = _coerce_non_empty_secret(verifier, label="PKCE verifier")
        aad = _pkce_aad(state_hash)
        nonce_b64, ciphertext_b64, tag_b64 = self._encrypt_with_key(
            wrapped.reveal().encode("utf-8"),
            aad=aad,
            key_id=self._active_key_id,
            purpose=PURPOSE_PKCE,
        )
        return PkceEnvelope(
            envelope_version=ENVELOPE_VERSION,
            cipher_alg=CIPHER_ALG_AES_256_GCM,
            key_id=self._active_key_id,
            nonce_b64=nonce_b64,
            ciphertext_b64=ciphertext_b64,
            tag_b64=tag_b64,
            aad_version=AAD_VERSION,
        )

    def decrypt_pkce_verifier(
        self,
        envelope: PkceEnvelope,
        *,
        state_hash: str,
    ) -> SecretValue:
        """Decrypt an OAuth PKCE verifier bound to ``state_hash``."""
        if not isinstance(envelope, PkceEnvelope):
            raise VaultEnvelopeError("A valid PkceEnvelope is required.")
        aad = _pkce_aad(
            state_hash,
            envelope_version=envelope.envelope_version,
            aad_version=envelope.aad_version,
        )
        nonce, ciphertext, tag = envelope.decode_parts()
        plaintext_bytes = self._decrypt_with_key(
            nonce,
            ciphertext,
            tag,
            aad=aad,
            key_id=envelope.key_id,
            purpose=PURPOSE_PKCE,
        )
        try:
            plaintext = plaintext_bytes.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise VaultDecryptionError("Decrypted PKCE payload is not valid UTF-8.") from exc
        return SecretValue(plaintext)

    def status(self) -> VaultStatus:
        """Return safe, non-secret status information for this provider."""
        backend_installed = is_crypto_backend_installed()
        if not backend_installed:
            return VaultStatus(
                available=False,
                crypto_backend_installed=False,
                active_key_id=self._active_key_id,
                loaded_key_ids=self.loaded_key_ids,
                error_code="vault_unavailable",
                error_message="The 'cryptography' package is required for vault encryption.",
            )
        return VaultStatus(
            available=True,
            crypto_backend_installed=True,
            active_key_id=self._active_key_id,
            loaded_key_ids=self.loaded_key_ids,
        )

    def __repr__(self) -> str:
        return (
            f"EnvMasterKeyProvider(active_key_id={self._active_key_id!r}, "
            f"key_count={len(self._keys)})"
        )


def get_vault_status(settings: Any) -> VaultStatus:
    """Inspect vault readiness without raising when keys or dependencies are missing."""
    backend_installed = is_crypto_backend_installed()
    try:
        active_key_id, keys = load_master_keys_from_settings(settings)
    except VaultError as exc:
        return VaultStatus(
            available=False,
            crypto_backend_installed=backend_installed,
            active_key_id=None,
            loaded_key_ids=(),
            error_code=exc.code,
            error_message=exc.message,
        )

    loaded_ids = tuple(sorted(keys.keys()))
    if not backend_installed:
        return VaultStatus(
            available=False,
            crypto_backend_installed=False,
            active_key_id=active_key_id,
            loaded_key_ids=loaded_ids,
            error_code="vault_unavailable",
            error_message="The 'cryptography' package is required for vault encryption.",
        )

    return VaultStatus(
        available=True,
        crypto_backend_installed=True,
        active_key_id=active_key_id,
        loaded_key_ids=loaded_ids,
    )
