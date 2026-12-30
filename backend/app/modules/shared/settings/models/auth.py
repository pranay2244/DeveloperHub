"""Settings authentication configuration and session ORM models."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import TYPE_CHECKING
from uuid import uuid4

from sqlalchemy import Boolean, CheckConstraint, DateTime, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.shared.settings.models.common import utcnow

if TYPE_CHECKING:
    from app.modules.shared.settings.models.integrations import OAuthAuthorizationFlow

SESSION_IDLE_TIMEOUT_SECONDS = 2 * 60 * 60  # 2 hours
SESSION_ABSOLUTE_TIMEOUT_SECONDS = 12 * 60 * 60  # 12 hours

AUTH_HASH_ALGORITHMS: tuple[str, ...] = ("argon2id", "scrypt", "pbkdf2_sha256")
SESSION_REVOCATION_REASONS: tuple[str, ...] = (
    "manual_logout",
    "manual_lock",
    "idle_timeout",
    "absolute_timeout",
    "passphrase_changed",
    "admin_revoked",
)

SENSITIVE_AUTH_COLUMNS: frozenset[str] = frozenset(
    {"password_hash", "token_hash", "csrf_token_hash"}
)


def _default_session_uid() -> str:
    return str(uuid4())


class SettingsAuthConfig(Base):
    """Singleton admin authentication configuration (stores hash only, never plaintext)."""

    __tablename__ = "settings_auth_config"
    __table_args__ = (
        CheckConstraint("id = 1", name="singleton_row"),
        CheckConstraint(
            "hash_algorithm IN ('argon2id', 'scrypt', 'pbkdf2_sha256')",
            name="hash_alg_valid",
        ),
        CheckConstraint("failed_attempts >= 0", name="failed_attempts_non_neg"),
        CheckConstraint(
            "(NOT is_claimed) OR (password_hash IS NOT NULL AND claimed_at IS NOT NULL)",
            name="claimed_has_hash",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1, autoincrement=False)
    password_hash: Mapped[str | None] = mapped_column(
        String(255), nullable=True, info={"sensitive": True}
    )
    hash_algorithm: Mapped[str] = mapped_column(String(32), default="scrypt", nullable=False)
    is_claimed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    password_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    failed_attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    def __repr__(self) -> str:
        return (
            f"SettingsAuthConfig(id={self.id!r}, is_claimed={self.is_claimed!r}, "
            f"hash_algorithm={self.hash_algorithm!r}, failed_attempts={self.failed_attempts!r})"
        )


class SettingsSession(Base):
    """Server-side admin session ledger storing only hashed session tokens."""

    __tablename__ = "settings_sessions"
    __table_args__ = (
        CheckConstraint("length(trim(session_uid)) > 0", name="uid_non_empty"),
        CheckConstraint("length(token_hash) = 64", name="token_hash_len"),
        CheckConstraint(
            "csrf_token_hash IS NULL OR length(csrf_token_hash) = 64",
            name="csrf_hash_len",
        ),
        CheckConstraint(
            "revocation_reason IS NULL OR revocation_reason IN ("
            "'manual_logout', 'manual_lock', 'idle_timeout', "
            "'absolute_timeout', 'passphrase_changed', 'admin_revoked')",
            name="revoke_reason_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_uid: Mapped[str] = mapped_column(
        String(64), default=_default_session_uid, unique=True, index=True, nullable=False
    )
    token_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False, info={"sensitive": True}
    )
    csrf_token_hash: Mapped[str | None] = mapped_column(
        String(64), nullable=True, info={"sensitive": True}
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    last_activity_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    idle_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    absolute_expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revocation_reason: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    client_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)

    oauth_flows: Mapped[list[OAuthAuthorizationFlow]] = relationship(
        "OAuthAuthorizationFlow",
        back_populates="session",
        passive_deletes=True,
    )

    @classmethod
    def default_expiry_timestamps(
        cls,
        now: datetime | None = None,
    ) -> tuple[datetime, datetime]:
        """Return ``(idle_expires_at, absolute_expires_at)`` using approved 2h / 12h limits."""
        base = now or utcnow()
        return (
            base + timedelta(seconds=SESSION_IDLE_TIMEOUT_SECONDS),
            base + timedelta(seconds=SESSION_ABSOLUTE_TIMEOUT_SECONDS),
        )

    def __repr__(self) -> str:
        return (
            f"SettingsSession(id={self.id!r}, session_uid={self.session_uid!r}, "
            f"revoked={self.revoked_at is not None})"
        )
