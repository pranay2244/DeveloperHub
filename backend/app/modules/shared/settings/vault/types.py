"""Types, constants, strict base64url helpers, and AAD builders for the vault."""

from __future__ import annotations

import base64
import binascii
import json
import re
from dataclasses import dataclass
from typing import Protocol, runtime_checkable

from .exceptions import VaultEnvelopeError
from .secret import SecretValue

ENVELOPE_VERSION = 1
AAD_VERSION = 1
CIPHER_ALG_AES_256_GCM = "aes-256-gcm"

MASTER_KEY_SIZE_BYTES = 32
NONCE_SIZE_BYTES = 12
TAG_SIZE_BYTES = 16
DEFAULT_KEY_ID = "k1"

HKDF_SALT = b"dhub-vault-hkdf-v1"
PURPOSE_ENC = "enc"
PURPOSE_FP = "fp"
PURPOSE_PKCE = "pkce"
ALLOWED_PURPOSES = frozenset({PURPOSE_ENC, PURPOSE_FP, PURPOSE_PKCE})

KEY_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
IDENTIFIER_PATTERN = re.compile(r"^[a-z][a-z0-9_.-]{0,63}$")
HEX_SHA256_PATTERN = re.compile(r"^[0-9a-f]{64}$")
B64URL_CHARS_PATTERN = re.compile(r"^[A-Za-z0-9_-]+={0,2}$")
STATE_HASH_PATTERN = re.compile(r"^[A-Za-z0-9_-]{16,128}$")


def b64url_encode(raw: bytes) -> str:
    """Encode bytes as unpadded URL-safe base64 ASCII text."""
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def b64url_decode(encoded: str, *, allow_padding: bool = False) -> bytes:
    """Strictly decode URL-safe base64 ASCII text without whitespace or garbage."""
    if not isinstance(encoded, str) or not encoded:
        raise VaultEnvelopeError("Encoded base64url value must be a non-empty string.")
    if any(ch.isspace() for ch in encoded):
        raise VaultEnvelopeError("Encoded base64url value must not contain whitespace.")
    if not B64URL_CHARS_PATTERN.fullmatch(encoded):
        raise VaultEnvelopeError("Encoded base64url value contains invalid characters.")

    has_padding = "=" in encoded
    if has_padding and not allow_padding:
        raise VaultEnvelopeError("Encoded base64url value must not contain padding.")
    if has_padding and len(encoded) % 4 != 0:
        raise VaultEnvelopeError("Padded base64url value has invalid length.")

    unpadded = encoded.rstrip("=")
    if len(unpadded) % 4 == 1:
        raise VaultEnvelopeError("Encoded base64url value has invalid length.")

    padded = unpadded + ("=" * ((4 - (len(unpadded) % 4)) % 4))
    try:
        decoded = base64.urlsafe_b64decode(padded.encode("ascii"))
    except (binascii.Error, ValueError) as exc:
        raise VaultEnvelopeError("Encoded base64url value could not be decoded.") from exc

    # Verify canonical encoding (rejects non-zero unused trailing bits).
    if b64url_encode(decoded) != unpadded:
        raise VaultEnvelopeError("Encoded base64url value is not canonical.")
    return decoded


def validate_key_id(key_id: str) -> str:
    """Validate a keyring identifier."""
    if not isinstance(key_id, str) or not KEY_ID_PATTERN.fullmatch(key_id):
        raise VaultEnvelopeError("Invalid vault key_id format.")
    return key_id


@dataclass(frozen=True, slots=True)
class CredentialIdentity:
    """Immutable identity attributes bound into AES-GCM Associated Data (AAD).

    Mutable metadata such as ``credential_key`` or human display labels are
    intentionally excluded so renaming a label never breaks decryption.
    """

    credential_uid: str
    provider: str
    secret_kind: str
    envelope_version: int = ENVELOPE_VERSION
    aad_version: int = AAD_VERSION

    def __post_init__(self) -> None:
        if (
            not isinstance(self.credential_uid, str)
            or not self.credential_uid
            or self.credential_uid != self.credential_uid.strip()
            or len(self.credential_uid) > 128
        ):
            raise VaultEnvelopeError("Invalid credential_uid for vault AAD.")
        if not isinstance(self.provider, str) or not IDENTIFIER_PATTERN.fullmatch(self.provider):
            raise VaultEnvelopeError("Invalid provider identifier for vault AAD.")
        if (
            not isinstance(self.secret_kind, str)
            or not IDENTIFIER_PATTERN.fullmatch(self.secret_kind)
        ):
            raise VaultEnvelopeError("Invalid secret_kind identifier for vault AAD.")
        if isinstance(self.envelope_version, bool) or self.envelope_version < 1:
            raise VaultEnvelopeError("Invalid envelope_version for vault AAD.")
        if isinstance(self.aad_version, bool) or self.aad_version < 1:
            raise VaultEnvelopeError("Invalid aad_version for vault AAD.")

    def canonical_aad(self) -> bytes:
        """Return canonical sorted JSON UTF-8 bytes for GCM AAD."""
        payload = {
            "aad_v": self.aad_version,
            "kind": self.secret_kind,
            "provider": self.provider,
            "uid": self.credential_uid,
            "v": self.envelope_version,
        }
        return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")


@dataclass(frozen=True, slots=True)
class EncryptedEnvelope:
    """Split AES-256-GCM credential envelope with HMAC-SHA256 fingerprint."""

    envelope_version: int
    cipher_alg: str
    key_id: str
    nonce_b64: str
    ciphertext_b64: str
    tag_b64: str
    aad_version: int
    fingerprint_hmac: str

    def __post_init__(self) -> None:
        if isinstance(self.envelope_version, bool) or self.envelope_version != ENVELOPE_VERSION:
            raise VaultEnvelopeError("Unsupported vault envelope version.")
        if self.cipher_alg != CIPHER_ALG_AES_256_GCM:
            raise VaultEnvelopeError("Unsupported vault cipher algorithm.")
        validate_key_id(self.key_id)
        if isinstance(self.aad_version, bool) or self.aad_version != AAD_VERSION:
            raise VaultEnvelopeError("Unsupported vault AAD version.")
        if (
            not isinstance(self.fingerprint_hmac, str)
            or not HEX_SHA256_PATTERN.fullmatch(self.fingerprint_hmac)
        ):
            raise VaultEnvelopeError("Invalid vault fingerprint HMAC format.")
        self.decode_parts()

    def decode_parts(self) -> tuple[bytes, bytes, bytes]:
        """Decode and validate split ``(nonce, ciphertext, tag)`` bytes."""
        nonce = b64url_decode(self.nonce_b64)
        ciphertext = b64url_decode(self.ciphertext_b64)
        tag = b64url_decode(self.tag_b64)
        if len(nonce) != NONCE_SIZE_BYTES:
            raise VaultEnvelopeError("Vault envelope nonce must be 12 bytes.")
        if len(tag) != TAG_SIZE_BYTES:
            raise VaultEnvelopeError("Vault envelope authentication tag must be 16 bytes.")
        if not ciphertext:
            raise VaultEnvelopeError("Vault envelope ciphertext must not be empty.")
        return nonce, ciphertext, tag

    def __repr__(self) -> str:
        return (
            f"EncryptedEnvelope(envelope_version={self.envelope_version}, "
            f"cipher_alg={self.cipher_alg!r}, key_id={self.key_id!r}, "
            f"aad_version={self.aad_version})"
        )


@dataclass(frozen=True, slots=True)
class PkceEnvelope:
    """Split AES-256-GCM envelope for domain-separated OAuth PKCE verifiers."""

    envelope_version: int
    cipher_alg: str
    key_id: str
    nonce_b64: str
    ciphertext_b64: str
    tag_b64: str
    aad_version: int

    def __post_init__(self) -> None:
        if isinstance(self.envelope_version, bool) or self.envelope_version != ENVELOPE_VERSION:
            raise VaultEnvelopeError("Unsupported PKCE envelope version.")
        if self.cipher_alg != CIPHER_ALG_AES_256_GCM:
            raise VaultEnvelopeError("Unsupported PKCE cipher algorithm.")
        validate_key_id(self.key_id)
        if isinstance(self.aad_version, bool) or self.aad_version != AAD_VERSION:
            raise VaultEnvelopeError("Unsupported PKCE AAD version.")
        self.decode_parts()

    def decode_parts(self) -> tuple[bytes, bytes, bytes]:
        """Decode and validate split ``(nonce, ciphertext, tag)`` bytes."""
        nonce = b64url_decode(self.nonce_b64)
        ciphertext = b64url_decode(self.ciphertext_b64)
        tag = b64url_decode(self.tag_b64)
        if len(nonce) != NONCE_SIZE_BYTES:
            raise VaultEnvelopeError("PKCE envelope nonce must be 12 bytes.")
        if len(tag) != TAG_SIZE_BYTES:
            raise VaultEnvelopeError("PKCE envelope authentication tag must be 16 bytes.")
        if not ciphertext:
            raise VaultEnvelopeError("PKCE envelope ciphertext must not be empty.")
        return nonce, ciphertext, tag

    def __repr__(self) -> str:
        return (
            f"PkceEnvelope(envelope_version={self.envelope_version}, "
            f"cipher_alg={self.cipher_alg!r}, key_id={self.key_id!r}, "
            f"aad_version={self.aad_version})"
        )


@dataclass(frozen=True, slots=True)
class VaultStatus:
    """Safe, non-secret vault readiness diagnostics."""

    available: bool
    crypto_backend_installed: bool
    active_key_id: str | None
    loaded_key_ids: tuple[str, ...]
    error_code: str | None = None
    error_message: str | None = None


@runtime_checkable
class KeyProvider(Protocol):
    """Protocol implemented by credential vault key providers."""

    @property
    def active_key_id(self) -> str: ...

    @property
    def loaded_key_ids(self) -> tuple[str, ...]: ...

    def encrypt(
        self,
        secret: SecretValue | str,
        identity: CredentialIdentity,
    ) -> EncryptedEnvelope: ...

    def decrypt(
        self,
        envelope: EncryptedEnvelope,
        identity: CredentialIdentity,
    ) -> SecretValue: ...

    def reencrypt(
        self,
        envelope: EncryptedEnvelope,
        identity: CredentialIdentity,
        *,
        target_key_id: str | None = None,
    ) -> EncryptedEnvelope: ...

    def fingerprint(
        self,
        secret: SecretValue | str,
        *,
        key_id: str | None = None,
    ) -> str: ...

    def encrypt_pkce_verifier(
        self,
        verifier: SecretValue | str,
        *,
        state_hash: str,
    ) -> PkceEnvelope: ...

    def decrypt_pkce_verifier(
        self,
        envelope: PkceEnvelope,
        *,
        state_hash: str,
    ) -> SecretValue: ...

    def status(self) -> VaultStatus: ...
