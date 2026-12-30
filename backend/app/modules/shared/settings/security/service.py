"""Settings admin authentication and server-side session lifecycle service."""

from __future__ import annotations

import hashlib
import hmac
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.shared.settings.models.auth import (
    SESSION_ABSOLUTE_TIMEOUT_SECONDS,
    SESSION_IDLE_TIMEOUT_SECONDS,
    SettingsAuthConfig,
    SettingsSession,
)
from app.modules.shared.settings.models.common import utcnow

from .actor import ActorType, SettingsActor
from .exceptions import (
    SettingsAuthRequiredError,
    SettingsCsrfError,
    SettingsInvalidCredentialsError,
    SettingsLockedOutError,
    SettingsPassphrasePolicyError,
    SettingsSetupAlreadyCompletedError,
    SettingsSetupRequiredError,
)
from .passwords import hash_passphrase, verify_env_passphrase, verify_passphrase


def sha256_hex(raw: str) -> str:
    """Return the lowercase 64-character SHA-256 hex digest of a UTF-8 string."""
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _generate_opaque_token() -> str:
    return secrets.token_urlsafe(32)


def has_env_passphrase_override(settings: Settings) -> bool:
    return bool(settings.settings_admin_passphrase.strip())


def _get_auth_config(db: Session) -> SettingsAuthConfig | None:
    return db.get(SettingsAuthConfig, 1)


def _get_or_create_auth_config(db: Session) -> SettingsAuthConfig:
    cfg = _get_auth_config(db)
    if cfg is not None:
        return cfg
    cfg = SettingsAuthConfig(
        id=1,
        password_hash=None,
        hash_algorithm="scrypt",
        is_claimed=False,
        failed_attempts=0,
    )
    db.add(cfg)
    db.flush()
    return cfg


def _create_session(
    db: Session,
    *,
    now: datetime,
    user_agent: str | None = None,
    client_ip: str | None = None,
) -> tuple[str, str, SettingsSession]:
    raw_session_token = _generate_opaque_token()
    raw_csrf_token = _generate_opaque_token()
    idle_expires_at, absolute_expires_at = SettingsSession.default_expiry_timestamps(now)

    session = SettingsSession(
        token_hash=sha256_hex(raw_session_token),
        csrf_token_hash=sha256_hex(raw_csrf_token),
        created_at=now,
        last_activity_at=now,
        idle_expires_at=idle_expires_at,
        absolute_expires_at=absolute_expires_at,
        user_agent_hash=sha256_hex(user_agent) if user_agent else None,
        client_ip=client_ip[:64] if client_ip else None,
    )
    db.add(session)
    db.flush()
    return raw_session_token, raw_csrf_token, session


def _check_lockout(auth_cfg: SettingsAuthConfig | None, *, now: datetime) -> None:
    if auth_cfg is None or auth_cfg.locked_until is None:
        return
    locked_until = _as_utc(auth_cfg.locked_until)
    if now < locked_until:
        raise SettingsLockedOutError(
            "Too many failed sign-in attempts. Please wait before trying again."
        )


def _record_failed_attempt(
    db: Session,
    settings: Settings,
    *,
    now: datetime,
) -> None:
    auth_cfg = _get_or_create_auth_config(db)
    # Clear an expired lockout counter before incrementing.
    if auth_cfg.locked_until is not None and now >= _as_utc(auth_cfg.locked_until):
        auth_cfg.failed_attempts = 0
        auth_cfg.locked_until = None
    auth_cfg.failed_attempts += 1
    if auth_cfg.failed_attempts >= settings.settings_lockout_max_attempts:
        auth_cfg.locked_until = now + timedelta(seconds=settings.settings_lockout_seconds)
    db.commit()


def _validate_new_passphrase(passphrase: str, settings: Settings) -> None:
    if not isinstance(passphrase, str) or not passphrase.strip():
        raise SettingsPassphrasePolicyError("Admin passphrase must not be blank.")
    if len(passphrase) < settings.settings_min_passphrase_length:
        raise SettingsPassphrasePolicyError(
            f"Admin passphrase must be at least {settings.settings_min_passphrase_length} characters long."
        )
    if len(passphrase) > 512:
        raise SettingsPassphrasePolicyError("Admin passphrase is too long.")


@dataclass(frozen=True, slots=True)
class AuthSessionBundle:
    """Internal result holding newly minted raw tokens solely for HTTP cookie/CSRF response."""

    raw_session_token: str
    raw_csrf_token: str
    session: SettingsSession
    actor: SettingsActor

    def __repr__(self) -> str:
        return f"AuthSessionBundle(session_uid={self.session.session_uid!r}, actor={self.actor!r})"


def get_auth_status(
    db: Session,
    settings: Settings,
    *,
    session: SettingsSession | None = None,
    actor: SettingsActor | None = None,
) -> dict[str, Any]:
    """Return safe authentication status without exposing hashes or tokens."""
    env_override = has_env_passphrase_override(settings)
    auth_cfg = _get_auth_config(db)
    is_claimed = bool(auth_cfg is not None and auth_cfg.is_claimed and auth_cfg.password_hash)
    setup_required = not env_override and not is_claimed
    authenticated = session is not None and actor is not None

    payload: dict[str, Any] = {
        "authenticated": authenticated,
        "setup_required": setup_required,
        "is_claimed": is_claimed,
        "env_override_active": env_override,
        "min_passphrase_length": settings.settings_min_passphrase_length,
        "idle_timeout_seconds": SESSION_IDLE_TIMEOUT_SECONDS,
        "absolute_timeout_seconds": SESSION_ABSOLUTE_TIMEOUT_SECONDS,
    }
    if authenticated and session is not None and actor is not None:
        payload.update(
            {
                "session_uid": session.session_uid,
                "auth_source": actor.auth_source,
                "actor_type": actor.actor_type.value,
                "idle_expires_at": _as_utc(session.idle_expires_at).isoformat(),
                "absolute_expires_at": _as_utc(session.absolute_expires_at).isoformat(),
            }
        )
    return payload


def setup_admin(
    db: Session,
    settings: Settings,
    passphrase: str,
    *,
    user_agent: str | None = None,
    client_ip: str | None = None,
    now: datetime | None = None,
) -> AuthSessionBundle:
    """One-time first-run setup that hashes and stores the admin passphrase."""
    if has_env_passphrase_override(settings):
        raise SettingsSetupAlreadyCompletedError(
            "Settings admin passphrase is already configured via SETTINGS_ADMIN_PASSPHRASE."
        )

    existing = _get_auth_config(db)
    if existing is not None and existing.is_claimed:
        raise SettingsSetupAlreadyCompletedError(
            "Settings admin setup has already been completed."
        )

    _validate_new_passphrase(passphrase, settings)
    current = now or utcnow()
    encoded_hash, alg = hash_passphrase(passphrase)

    try:
        auth_cfg = _get_or_create_auth_config(db)
        if auth_cfg.is_claimed:
            raise SettingsSetupAlreadyCompletedError(
                "Settings admin setup has already been completed."
            )
        auth_cfg.password_hash = encoded_hash
        auth_cfg.hash_algorithm = alg
        auth_cfg.is_claimed = True
        auth_cfg.claimed_at = current
        auth_cfg.password_updated_at = current
        auth_cfg.failed_attempts = 0
        auth_cfg.locked_until = None

        raw_token, raw_csrf, session = _create_session(
            db,
            now=current,
            user_agent=user_agent,
            client_ip=client_ip,
        )
        db.commit()
        db.refresh(session)
    except IntegrityError as exc:
        db.rollback()
        raise SettingsSetupAlreadyCompletedError(
            "Settings admin setup has already been completed."
        ) from exc

    actor = SettingsActor(
        actor_type=ActorType.HUMAN_ADMIN,
        session_id=session.id,
        session_uid=session.session_uid,
        auth_source="db_passphrase",
    )
    return AuthSessionBundle(
        raw_session_token=raw_token,
        raw_csrf_token=raw_csrf,
        session=session,
        actor=actor,
    )


def login(
    db: Session,
    settings: Settings,
    passphrase: str,
    *,
    user_agent: str | None = None,
    client_ip: str | None = None,
    now: datetime | None = None,
) -> AuthSessionBundle:
    """Authenticate an admin passphrase (env override takes precedence over DB hash)."""
    current = now or utcnow()
    env_override = has_env_passphrase_override(settings)
    auth_cfg = _get_auth_config(db)
    _check_lockout(auth_cfg, now=current)

    if env_override:
        verified = verify_env_passphrase(passphrase, settings.settings_admin_passphrase)
        auth_source = "env_override"
    else:
        if auth_cfg is None or not auth_cfg.is_claimed or not auth_cfg.password_hash:
            raise SettingsSetupRequiredError(
                "First-run Settings admin setup is required before signing in."
            )
        verified = verify_passphrase(passphrase, auth_cfg.password_hash)
        auth_source = "db_passphrase"

    if not verified:
        _record_failed_attempt(db, settings, now=current)
        raise SettingsInvalidCredentialsError("Invalid Settings admin passphrase.")

    if auth_cfg is not None and (auth_cfg.failed_attempts or auth_cfg.locked_until is not None):
        auth_cfg.failed_attempts = 0
        auth_cfg.locked_until = None

    raw_token, raw_csrf, session = _create_session(
        db,
        now=current,
        user_agent=user_agent,
        client_ip=client_ip,
    )
    db.commit()
    db.refresh(session)

    actor = SettingsActor(
        actor_type=ActorType.HUMAN_ADMIN,
        session_id=session.id,
        session_uid=session.session_uid,
        auth_source=auth_source,  # type: ignore[arg-type]
    )
    return AuthSessionBundle(
        raw_session_token=raw_token,
        raw_csrf_token=raw_csrf,
        session=session,
        actor=actor,
    )


def validate_session(
    db: Session,
    settings: Settings,
    raw_session_token: str | None,
    *,
    now: datetime | None = None,
    touch: bool = True,
) -> tuple[SettingsSession, SettingsActor]:
    """Validate an opaque session token against SettingsSession hash and timeouts."""
    if not isinstance(raw_session_token, str) or not raw_session_token.strip():
        raise SettingsAuthRequiredError("Authentication required for Settings access.")

    current = now or utcnow()
    token_hash = sha256_hex(raw_session_token)
    session = db.scalar(
        select(SettingsSession).where(SettingsSession.token_hash == token_hash)
    )
    if session is None:
        raise SettingsAuthRequiredError("Invalid or expired Settings session.")

    if not hmac.compare_digest(session.token_hash, token_hash):
        raise SettingsAuthRequiredError("Invalid or expired Settings session.")

    if session.revoked_at is not None:
        raise SettingsAuthRequiredError("Settings session has been revoked.")

    absolute_expires_at = _as_utc(session.absolute_expires_at)
    if current >= absolute_expires_at:
        session.revoked_at = current
        session.revocation_reason = "absolute_timeout"
        db.commit()
        raise SettingsAuthRequiredError("Settings session has reached its maximum lifetime.")

    idle_expires_at = _as_utc(session.idle_expires_at)
    if current >= idle_expires_at:
        session.revoked_at = current
        session.revocation_reason = "idle_timeout"
        db.commit()
        raise SettingsAuthRequiredError("Settings session expired due to inactivity.")

    if touch:
        new_idle_expiry = min(
            current + timedelta(seconds=SESSION_IDLE_TIMEOUT_SECONDS),
            absolute_expires_at,
        )
        session.last_activity_at = current
        session.idle_expires_at = new_idle_expiry
        db.commit()

    auth_source = "env_override" if has_env_passphrase_override(settings) else "db_passphrase"
    actor = SettingsActor(
        actor_type=ActorType.HUMAN_ADMIN,
        session_id=session.id,
        session_uid=session.session_uid,
        auth_source=auth_source,  # type: ignore[arg-type]
    )
    return session, actor


def verify_csrf_token(session: SettingsSession, raw_csrf_token: str | None) -> None:
    """Validate a session-bound CSRF token in constant time."""
    if not isinstance(raw_csrf_token, str) or not raw_csrf_token.strip():
        raise SettingsCsrfError("Missing CSRF token for Settings mutation.")
    if not session.csrf_token_hash:
        raise SettingsCsrfError("Session CSRF protection is not initialized.")
    candidate_hash = sha256_hex(raw_csrf_token.strip())
    if not hmac.compare_digest(session.csrf_token_hash, candidate_hash):
        raise SettingsCsrfError("Invalid CSRF token for Settings mutation.")


def rotate_csrf_token(db: Session, session: SettingsSession) -> str:
    """Mint a new random CSRF token bound to the active session (persisting only its hash)."""
    raw_csrf_token = _generate_opaque_token()
    session.csrf_token_hash = sha256_hex(raw_csrf_token)
    db.commit()
    return raw_csrf_token


def revoke_session(
    db: Session,
    session: SettingsSession,
    *,
    reason: str = "manual_logout",
    now: datetime | None = None,
) -> None:
    """Revoke a single Settings session immediately."""
    if session.revoked_at is None:
        session.revoked_at = now or utcnow()
        session.revocation_reason = reason
        db.commit()


def revoke_all_sessions(
    db: Session,
    *,
    reason: str = "passphrase_changed",
    now: datetime | None = None,
) -> int:
    """Revoke all currently active Settings sessions."""
    current = now or utcnow()
    active_sessions = list(
        db.scalars(select(SettingsSession).where(SettingsSession.revoked_at.is_(None))).all()
    )
    for session in active_sessions:
        session.revoked_at = current
        session.revocation_reason = reason
    if active_sessions:
        db.commit()
    return len(active_sessions)
