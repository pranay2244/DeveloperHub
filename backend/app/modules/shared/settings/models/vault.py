"""Encrypted credential vault and append-only audit event models."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.modules.shared.settings.models.common import utcnow
from app.modules.shared.settings.vault.types import (
    AAD_VERSION,
    CIPHER_ALG_AES_256_GCM,
    ENVELOPE_VERSION,
    CredentialIdentity,
)

VAULT_SECRET_KINDS: tuple[str, ...] = (
    "oauth_refresh_token",
    "oauth_access_token",
    "oauth_client_secret",
    "api_key",
    "webhook_secret",
    "other",
)
VAULT_CREDENTIAL_STATUSES: tuple[str, ...] = ("active", "disabled", "revoked")
VAULT_AUDIT_ACTOR_TYPES: tuple[str, ...] = ("admin", "system", "worker", "env_import")
VAULT_AUDIT_OUTCOMES: tuple[str, ...] = ("success", "failure", "denied")

SENSITIVE_VAULT_CREDENTIAL_COLUMNS: frozenset[str] = frozenset(
    {"nonce_b64", "ciphertext_b64", "tag_b64", "fingerprint_hmac"}
)


def _default_uuid() -> str:
    return str(uuid4())


class VaultCredential(Base):
    """Encrypted credential envelope storage (never stores plaintext secrets)."""

    __tablename__ = "settings_vault_credentials"
    __table_args__ = (
        Index("ix_settings_vault_credentials_provider_status", "provider", "status"),
        CheckConstraint("length(trim(credential_uid)) > 0", name="uid_non_empty"),
        CheckConstraint("length(trim(credential_key)) > 0", name="key_non_empty"),
        CheckConstraint("length(trim(provider)) > 0", name="provider_non_empty"),
        CheckConstraint(
            "secret_kind IN ('oauth_refresh_token', 'oauth_access_token', "
            "'oauth_client_secret', 'api_key', 'webhook_secret', 'other')",
            name="secret_kind_valid",
        ),
        CheckConstraint("cipher_alg = 'aes-256-gcm'", name="cipher_alg_valid"),
        CheckConstraint("length(trim(key_id)) > 0", name="key_id_non_empty"),
        CheckConstraint("key_version >= 1", name="key_version_pos"),
        CheckConstraint("aad_version >= 1", name="aad_version_pos"),
        CheckConstraint("envelope_version >= 1", name="env_version_pos"),
        CheckConstraint(
            "fingerprint_hmac IS NULL OR length(fingerprint_hmac) = 64",
            name="fp_len",
        ),
        CheckConstraint("status IN ('active', 'disabled', 'revoked')", name="status_valid"),
        CheckConstraint(
            "(status = 'revoked' AND nonce_b64 IS NULL AND ciphertext_b64 IS NULL AND tag_b64 IS NULL) "
            "OR (status != 'revoked' AND nonce_b64 IS NOT NULL AND ciphertext_b64 IS NOT NULL AND tag_b64 IS NOT NULL)",
            name="envelope_wipe",
        ),
        CheckConstraint("status != 'revoked' OR revoked_at IS NOT NULL", name="revoked_at_req"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # Immutable identity fields bound into AES-GCM AAD via CredentialIdentity.canonical_aad().
    credential_uid: Mapped[str] = mapped_column(
        String(64), default=_default_uuid, unique=True, index=True, nullable=False
    )
    provider: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    secret_kind: Mapped[str] = mapped_column(String(64), nullable=False)

    # Mutable logical key and label intentionally excluded from AAD.
    credential_key: Mapped[str] = mapped_column(String(120), unique=True, index=True, nullable=False)
    display_label: Mapped[str | None] = mapped_column(String(200), nullable=True)

    # Split AES-256-GCM encrypted envelope metadata and payload (wiped to NULL on revoke).
    cipher_alg: Mapped[str] = mapped_column(
        String(32), default=CIPHER_ALG_AES_256_GCM, nullable=False
    )
    key_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    key_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    nonce_b64: Mapped[str | None] = mapped_column(
        String(64), nullable=True, info={"sensitive": True}
    )
    ciphertext_b64: Mapped[str | None] = mapped_column(
        Text, nullable=True, info={"sensitive": True}
    )
    tag_b64: Mapped[str | None] = mapped_column(
        String(64), nullable=True, info={"sensitive": True}
    )
    aad_version: Mapped[int] = mapped_column(Integer, default=AAD_VERSION, nullable=False)
    envelope_version: Mapped[int] = mapped_column(
        Integer, default=ENVELOPE_VERSION, nullable=False
    )
    fingerprint_hmac: Mapped[str | None] = mapped_column(
        String(64), nullable=True, info={"sensitive": True}
    )

    # Safe metadata and lifecycle tracking.
    hint: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="active", nullable=False)
    last_rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    audit_events: Mapped[list[VaultAuditEvent]] = relationship(
        "VaultAuditEvent",
        back_populates="credential",
        passive_deletes=True,
    )

    def identity(self) -> CredentialIdentity:
        """Build the immutable Phase 9.1 AAD identity for this credential row."""
        return CredentialIdentity(
            credential_uid=self.credential_uid,
            provider=self.provider,
            secret_kind=self.secret_kind,
            envelope_version=self.envelope_version,
            aad_version=self.aad_version,
        )

    def __repr__(self) -> str:
        return (
            f"VaultCredential(id={self.id!r}, credential_uid={self.credential_uid!r}, "
            f"credential_key={self.credential_key!r}, provider={self.provider!r}, "
            f"secret_kind={self.secret_kind!r}, key_id={self.key_id!r}, status={self.status!r})"
        )


class VaultAuditEvent(Base):
    """Append-only audit record for vault and settings operations (never stores secrets)."""

    __tablename__ = "settings_vault_audit_events"
    __table_args__ = (
        Index("ix_settings_vault_audit_events_target_created", "target_type", "target_id", "created_at"),
        CheckConstraint("length(trim(event_uid)) > 0", name="uid_non_empty"),
        CheckConstraint("length(trim(event_type)) > 0", name="type_non_empty"),
        CheckConstraint(
            "actor_type IN ('admin', 'system', 'worker', 'env_import')",
            name="actor_valid",
        ),
        CheckConstraint(
            "outcome IN ('success', 'failure', 'denied')",
            name="outcome_valid",
        ),
        CheckConstraint("length(trim(target_type)) > 0", name="target_non_empty"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_uid: Mapped[str] = mapped_column(
        String(64), default=_default_uuid, unique=True, index=True, nullable=False
    )
    credential_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_vault_credentials.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    credential_uid: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    event_type: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    actor_type: Mapped[str] = mapped_column(String(32), default="admin", nullable=False)
    outcome: Mapped[str] = mapped_column(String(16), default="success", nullable=False)
    target_type: Mapped[str] = mapped_column(String(64), nullable=False)
    target_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    summary: Mapped[str | None] = mapped_column(String(500), nullable=True)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True, nullable=False
    )

    credential: Mapped[VaultCredential | None] = relationship(
        "VaultCredential",
        back_populates="audit_events",
    )

    def __repr__(self) -> str:
        return (
            f"VaultAuditEvent(id={self.id!r}, event_uid={self.event_uid!r}, "
            f"event_type={self.event_type!r}, actor_type={self.actor_type!r}, "
            f"outcome={self.outcome!r}, target_type={self.target_type!r})"
        )
