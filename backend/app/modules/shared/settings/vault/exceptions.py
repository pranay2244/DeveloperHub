"""Safe exception hierarchy for the credential vault.

Exception messages must never include master keys, derived subkeys,
plaintext secrets, or raw ciphertext.
"""

from __future__ import annotations


class VaultError(Exception):
    """Base error for all credential vault failures."""

    status_code: int = 500
    code: str = "vault_error"

    def __init__(self, message: str = "A credential vault error occurred.") -> None:
        super().__init__(message)
        self.message = message


class VaultUnavailableError(VaultError):
    """Raised when the vault cannot operate (missing backend or keys)."""

    status_code: int = 503
    code: str = "vault_unavailable"


class VaultMasterKeyMissingError(VaultUnavailableError):
    """Raised when no vault master key is configured in settings."""

    status_code: int = 503
    code: str = "vault_master_key_missing"


class VaultKeyInvalidError(VaultUnavailableError):
    """Raised when configured master key material is malformed or conflicting."""

    status_code: int = 503
    code: str = "vault_key_invalid"


class VaultKeyNotFoundError(VaultUnavailableError):
    """Raised when a requested key_id is not present in the configured keyring."""

    status_code: int = 503
    code: str = "vault_key_not_found"


class VaultDecryptionError(VaultError):
    """Raised when authenticated decryption or integrity verification fails."""

    status_code: int = 500
    code: str = "vault_decryption_failed"


class VaultEnvelopeError(VaultError):
    """Raised when an envelope or credential identity payload is invalid."""

    status_code: int = 400
    code: str = "vault_envelope_invalid"
