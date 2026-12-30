"""Safe exception hierarchy for Settings authentication and request security.

Error messages must never contain passphrases, raw session tokens, CSRF tokens,
password hashes, or secret values.
"""

from __future__ import annotations


class UnsafeExternalBindError(RuntimeError):
    """Raised at startup when configured to bind externally without required safeguards."""


class SettingsSecurityError(Exception):
    """Base error for Settings authentication and request security failures."""

    status_code: int = 403
    code: str = "settings_security_error"

    def __init__(self, message: str = "Access to Settings was denied.") -> None:
        super().__init__(message)
        self.message = message


class SettingsAuthRequiredError(SettingsSecurityError):
    """Raised when a protected Settings route lacks a valid admin session."""

    status_code: int = 401
    code: str = "settings_auth_required"


class SettingsInvalidCredentialsError(SettingsSecurityError):
    """Raised when login passphrase verification fails."""

    status_code: int = 401
    code: str = "settings_invalid_credentials"


class SettingsPassphrasePolicyError(SettingsSecurityError):
    """Raised when a chosen admin passphrase fails policy validation."""

    status_code: int = 400
    code: str = "settings_passphrase_invalid"


class SettingsLockedOutError(SettingsSecurityError):
    """Raised when repeated failed login attempts trigger temporary lockout."""

    status_code: int = 429
    code: str = "settings_locked_out"


class SettingsSetupRequiredError(SettingsSecurityError):
    """Raised when login is attempted before first-run admin setup."""

    status_code: int = 403
    code: str = "settings_setup_required"


class SettingsSetupAlreadyCompletedError(SettingsSecurityError):
    """Raised when first-run setup is attempted after claiming or under env override."""

    status_code: int = 409
    code: str = "settings_setup_already_completed"


class SettingsInvalidHostError(SettingsSecurityError):
    """Raised when the request Host header is missing, malformed, or not allowlisted."""

    status_code: int = 400
    code: str = "settings_invalid_host"


class SettingsInvalidOriginError(SettingsSecurityError):
    """Raised when Origin/Referer validation fails on a mutating Settings request."""

    status_code: int = 403
    code: str = "settings_invalid_origin"


class SettingsCsrfError(SettingsSecurityError):
    """Raised when a mutating Settings request lacks a valid session-bound CSRF token."""

    status_code: int = 403
    code: str = "settings_csrf_invalid"


class SettingsActorForbiddenError(SettingsSecurityError):
    """Raised when a non-human-admin actor attempts a protected human-only mutation."""

    status_code: int = 403
    code: str = "settings_actor_forbidden"
