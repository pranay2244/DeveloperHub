"""Integration connection and OAuth authorization flow ORM models."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.shared.settings.models.common import utcnow
from app.modules.shared.settings.vault.types import (
    AAD_VERSION,
    CIPHER_ALG_AES_256_GCM,
    ENVELOPE_VERSION,
)

if TYPE_CHECKING:
    from app.modules.shared.analytics.models.youtube import YouTubeChannel
    from app.modules.shared.settings.models.auth import SettingsSession
    from app.modules.shared.settings.models.vault import VaultCredential

INTEGRATION_CONNECTION_STATUSES: tuple[str, ...] = (
    "connected",
    "disconnected",
    "reauth_required",
    "error",
    "disabled",
)

SENSITIVE_OAUTH_FLOW_COLUMNS: frozenset[str] = frozenset(
    {"state_hash", "pkce_nonce_b64", "pkce_ciphertext_b64", "pkce_tag_b64"}
)


def _default_flow_uid() -> str:
    return str(uuid4())


class IntegrationConnection(Base):
    """Non-secret integration connection metadata linking out to VaultCredential rows."""

    __tablename__ = "settings_integration_connections"
    __table_args__ = (
        CheckConstraint("length(trim(connection_key)) > 0", name="key_non_empty"),
        CheckConstraint("length(trim(provider)) > 0", name="provider_non_empty"),
        CheckConstraint(
            "status IN ('connected', 'disconnected', 'reauth_required', 'error', 'disabled')",
            name="status_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    connection_key: Mapped[str] = mapped_column(
        String(120), unique=True, index=True, nullable=False
    )
    provider: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    display_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    account_identifier: Mapped[str | None] = mapped_column(String(200), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="disconnected", nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    scopes_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    client_secret_cred_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_vault_credentials.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    refresh_token_cred_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_vault_credentials.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    last_health_check_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    client_secret_credential: Mapped[VaultCredential | None] = relationship(
        "VaultCredential",
        foreign_keys=[client_secret_cred_id],
    )
    refresh_token_credential: Mapped[VaultCredential | None] = relationship(
        "VaultCredential",
        foreign_keys=[refresh_token_cred_id],
    )
    youtube_channels: Mapped[list[YouTubeChannel]] = relationship(
        "YouTubeChannel",
        back_populates="connection",
    )
    oauth_flows: Mapped[list[OAuthAuthorizationFlow]] = relationship(
        "OAuthAuthorizationFlow",
        back_populates="connection",
    )

    def __repr__(self) -> str:
        return (
            f"IntegrationConnection(id={self.id!r}, connection_key={self.connection_key!r}, "
            f"provider={self.provider!r}, status={self.status!r}, is_enabled={self.is_enabled!r})"
        )


class OAuthAuthorizationFlow(Base):
    """Pending/consumed OAuth PKCE authorization flow (no raw state or plaintext verifier)."""

    __tablename__ = "settings_oauth_authorization_flows"
    __table_args__ = (
        CheckConstraint("length(trim(flow_uid)) > 0", name="uid_non_empty"),
        CheckConstraint("length(trim(provider)) > 0", name="provider_non_empty"),
        CheckConstraint("length(state_hash) = 64", name="state_hash_len"),
        CheckConstraint("pkce_cipher_alg = 'aes-256-gcm'", name="pkce_alg_valid"),
        CheckConstraint("length(trim(pkce_key_id)) > 0", name="pkce_key_id_non_empty"),
        CheckConstraint("pkce_aad_version >= 1", name="pkce_aad_pos"),
        CheckConstraint("pkce_envelope_version >= 1", name="pkce_env_pos"),
        CheckConstraint("length(trim(redirect_uri)) > 0", name="redirect_non_empty"),
        CheckConstraint(
            "return_path IS NULL OR return_path LIKE '/%'",
            name="return_path_rel",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    flow_uid: Mapped[str] = mapped_column(
        String(64), default=_default_flow_uid, unique=True, index=True, nullable=False
    )
    provider: Mapped[str] = mapped_column(String(64), default="youtube", index=True, nullable=False)
    connection_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_integration_connections.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    session_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_sessions.id", ondelete="CASCADE"),
        index=True,
        nullable=True,
    )
    # SHA-256 hex digest of CSRF state token (raw state is never stored).
    state_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False, info={"sensitive": True}
    )
    # Encrypted PKCE verifier envelope (domain-separated via Phase 9.1 `pkce` subkey).
    pkce_cipher_alg: Mapped[str] = mapped_column(
        String(32), default=CIPHER_ALG_AES_256_GCM, nullable=False
    )
    pkce_key_id: Mapped[str] = mapped_column(String(64), nullable=False)
    pkce_nonce_b64: Mapped[str] = mapped_column(
        String(64), nullable=False, info={"sensitive": True}
    )
    pkce_ciphertext_b64: Mapped[str] = mapped_column(
        Text, nullable=False, info={"sensitive": True}
    )
    pkce_tag_b64: Mapped[str] = mapped_column(
        String(64), nullable=False, info={"sensitive": True}
    )
    pkce_aad_version: Mapped[int] = mapped_column(Integer, default=AAD_VERSION, nullable=False)
    pkce_envelope_version: Mapped[int] = mapped_column(
        Integer, default=ENVELOPE_VERSION, nullable=False
    )
    requested_scopes_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    redirect_uri: Mapped[str] = mapped_column(String(512), nullable=False)
    return_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    connection: Mapped[IntegrationConnection | None] = relationship(
        "IntegrationConnection",
        back_populates="oauth_flows",
    )
    session: Mapped[SettingsSession | None] = relationship(
        "SettingsSession",
        back_populates="oauth_flows",
    )

    def __repr__(self) -> str:
        return (
            f"OAuthAuthorizationFlow(id={self.id!r}, flow_uid={self.flow_uid!r}, "
            f"provider={self.provider!r}, consumed={self.consumed_at is not None})"
        )
