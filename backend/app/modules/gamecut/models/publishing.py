from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    inspect as sa_inspect,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.db.base import Base
from app.modules.gamecut.models.common import TimestampMixin
from app.modules.shared.analytics.services.youtube_client import (
    redact_youtube_secrets,
    validate_resumable_session_url,
)

if TYPE_CHECKING:
    from app.modules.gamecut.models.production import ProductionJob
    from app.modules.gamecut.models.projects import ChannelAsset, Deliverable
    from app.modules.shared.analytics.models.youtube import YouTubeChannel

YOUTUBE_UPLOAD_STATUSES: tuple[str, ...] = (
    "queued",
    "uploading",
    "processing",
    "uploaded",
    "scheduled",
    "published",
    "failed",
    "cancelled",
)

# Active in-flight statuses: only one upload per deliverable may occupy these states at a time.
# Settled/historical states ('uploaded', 'scheduled', 'published', 'failed', 'cancelled')
# are preserved for audit history and do not block future retries or re-uploads.
YOUTUBE_UPLOAD_ACTIVE_STATUSES: tuple[str, ...] = (
    "queued",
    "uploading",
    "processing",
)

YOUTUBE_UPLOAD_PRIVACY_STATUSES: tuple[str, ...] = (
    "private",
    "unlisted",
    "public",
)

YOUTUBE_UPLOAD_THUMBNAIL_STATUSES: tuple[str, ...] = (
    "none",
    "pending",
    "uploading",
    "uploaded",
    "failed",
    "skipped",
)

SENSITIVE_YOUTUBE_UPLOAD_COLUMNS: frozenset[str] = frozenset({"resumable_session_uri"})


def _default_upload_key() -> str:
    return f"ytup_{uuid4().hex}"


class YouTubeUpload(TimestampMixin, Base):
    """Persistent YouTube resumable upload ledger for a GameCut Deliverable.

    Ownership boundaries (avoiding duplication with canonical tables):
    - Deliverable (gamecut_deliverables) owns editorial definition, lifecycle, platform,
      target duration/resolution, and final published link pointers.
    - ChannelAsset (gamecut_channel_assets) owns the reusable media asset registry.
    - ProductionJob / ProductionJobAttempt own generic worker queue scheduling, attempts,
      and execution diagnostics (compatible with job_type='upload').
    - YouTubeChannel (analytics_youtube_channels) owns channel identity and OAuth key mapping.
    - YouTubeUpload owns the per-upload immutable source/metadata snapshot captured at enqueue
      time, resumable transfer progress, private server-side session URI, remote YouTube
      processing status, thumbnail upload status, idempotency key, and history.
    """

    __tablename__ = "gamecut_youtube_uploads"
    __table_args__ = (
        UniqueConstraint("upload_key", name="uq_gamecut_youtube_uploads_upload_key"),
        UniqueConstraint("idempotency_key", name="uq_gamecut_youtube_uploads_idempotency_key"),
        UniqueConstraint("production_job_id", name="uq_gamecut_youtube_uploads_production_job_id"),
        UniqueConstraint("youtube_video_id", name="uq_gamecut_youtube_uploads_youtube_video_id"),
        Index(
            "uq_gamecut_youtube_uploads_active_deliverable",
            "deliverable_id",
            unique=True,
            sqlite_where=text("status IN ('queued', 'uploading', 'processing')"),
            postgresql_where=text("status IN ('queued', 'uploading', 'processing')"),
        ),
        Index(
            "ix_gamecut_youtube_uploads_deliverable_created",
            "deliverable_id",
            "created_at",
        ),
        Index(
            "ix_gamecut_youtube_uploads_channel_status",
            "youtube_channel_id",
            "status",
        ),
        Index(
            "ix_gamecut_youtube_uploads_status_heartbeat",
            "status",
            "last_heartbeat_at",
        ),
        CheckConstraint("length(trim(upload_key)) > 0", name="upload_key_non_empty"),
        CheckConstraint("length(trim(idempotency_key)) > 0", name="idempotency_key_non_empty"),
        CheckConstraint("length(trim(source_file_path)) > 0", name="source_path_non_empty"),
        CheckConstraint("length(source_sha256) = 64", name="source_sha256_len"),
        CheckConstraint("source_size_bytes > 0", name="source_size_positive"),
        CheckConstraint("length(trim(source_mime_type)) > 0", name="source_mime_non_empty"),
        CheckConstraint(
            "length(trim(title)) > 0 AND length(title) <= 100",
            name="title_valid",
        ),
        CheckConstraint("length(trim(category_id)) > 0", name="category_id_non_empty"),
        CheckConstraint(
            "privacy_status IN ('private', 'unlisted', 'public')",
            name="privacy_status_valid",
        ),
        CheckConstraint(
            "publish_at IS NULL OR privacy_status = 'private'",
            name="publish_at_requires_private",
        ),
        CheckConstraint(
            "status IN ('queued', 'uploading', 'processing', 'uploaded', "
            "'scheduled', 'published', 'failed', 'cancelled')",
            name="status_valid",
        ),
        CheckConstraint("total_bytes > 0", name="total_bytes_positive"),
        CheckConstraint("bytes_uploaded >= 0", name="bytes_uploaded_non_negative"),
        CheckConstraint("bytes_uploaded <= total_bytes", name="bytes_uploaded_lte_total"),
        CheckConstraint("progress_pct >= 0 AND progress_pct <= 100", name="progress_pct_range"),
        CheckConstraint(
            "resumable_session_uri IS NULL OR resumable_session_uri LIKE 'https://%'",
            name="resumable_uri_https",
        ),
        CheckConstraint(
            "youtube_video_id IS NULL OR length(trim(youtube_video_id)) > 0",
            name="youtube_video_id_non_empty",
        ),
        CheckConstraint(
            "youtube_processing_parts_processed IS NULL OR youtube_processing_parts_processed >= 0",
            name="proc_parts_processed_non_neg",
        ),
        CheckConstraint(
            "youtube_processing_parts_total IS NULL OR youtube_processing_parts_total >= 0",
            name="proc_parts_total_non_neg",
        ),
        CheckConstraint(
            "thumbnail_status IN ('none', 'pending', 'uploading', 'uploaded', 'failed', 'skipped')",
            name="thumbnail_status_valid",
        ),
        CheckConstraint("retry_count >= 0", name="retry_count_non_negative"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    upload_key: Mapped[str] = mapped_column(
        String(64),
        default=_default_upload_key,
        index=True,
        nullable=False,
    )

    # Canonical foreign-key references
    deliverable_id: Mapped[int] = mapped_column(
        ForeignKey("gamecut_deliverables.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    production_job_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_production_jobs.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    youtube_channel_id: Mapped[int] = mapped_column(
        ForeignKey("analytics_youtube_channels.id", ondelete="RESTRICT"),
        index=True,
        nullable=False,
    )
    source_asset_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_channel_assets.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    thumbnail_asset_id: Mapped[int | None] = mapped_column(
        ForeignKey("gamecut_channel_assets.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )

    # Source video snapshot captured at enqueue time (guards against mid-upload mutation)
    source_file_path: Mapped[str] = mapped_column(String(1024), nullable=False)
    source_sha256: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    source_size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    source_mime_type: Mapped[str] = mapped_column(String(120), default="video/mp4", nullable=False)

    # Upload metadata snapshot sent to YouTube videos.insert
    title: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    tags_json: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    category_id: Mapped[str] = mapped_column(String(16), default="20", nullable=False)
    privacy_status: Mapped[str] = mapped_column(String(16), default="private", nullable=False)
    self_declared_made_for_kids: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )
    publish_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    default_language: Mapped[str | None] = mapped_column(String(16), nullable=True)

    # Lifecycle and transfer progress
    status: Mapped[str] = mapped_column(String(32), default="queued", index=True, nullable=False)
    bytes_uploaded: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    progress_pct: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_heartbeat_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        index=True,
        nullable=True,
    )

    # Dedicated server-side resumable upload session URI (never exposed in repr/serializers/logs)
    resumable_session_uri: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
        deferred=True,
        info={"sensitive": True},
    )
    resumable_session_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    # Confirmed remote YouTube identity and processing/visibility status
    youtube_video_id: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    youtube_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    youtube_upload_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    youtube_processing_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    youtube_privacy_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    youtube_rejection_reason: Mapped[str | None] = mapped_column(String(128), nullable=True)
    youtube_processing_failure_reason: Mapped[str | None] = mapped_column(String(128), nullable=True)
    youtube_processing_parts_processed: Mapped[int | None] = mapped_column(Integer, nullable=True)
    youtube_processing_parts_total: Mapped[int | None] = mapped_column(Integer, nullable=True)
    youtube_published_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    # Hook for later per-video analytics synchronization (Step 8.5+).
    last_youtube_synced_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    # Thumbnail upload status and non-sensitive error details
    thumbnail_status: Mapped[str] = mapped_column(String(32), default="none", nullable=False)
    thumbnail_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    thumbnail_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_error_retryable: Mapped[bool | None] = mapped_column(Boolean, nullable=True)

    # Idempotency, retry tracking, and lifecycle timestamps
    idempotency_key: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    uploaded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Relationships
    deliverable: Mapped[Deliverable] = relationship(
        "Deliverable",
        back_populates="youtube_uploads",
    )
    production_job: Mapped[ProductionJob | None] = relationship(
        "ProductionJob",
        back_populates="youtube_upload",
    )
    youtube_channel: Mapped[YouTubeChannel] = relationship(
        "YouTubeChannel",
        back_populates="youtube_uploads",
    )
    source_asset: Mapped[ChannelAsset | None] = relationship(
        "ChannelAsset",
        foreign_keys=[source_asset_id],
    )
    thumbnail_asset: Mapped[ChannelAsset | None] = relationship(
        "ChannelAsset",
        foreign_keys=[thumbnail_asset_id],
    )

    @validates("resumable_session_uri")
    def _validate_session_uri(self, _key: str, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_resumable_session_url(value)

    @validates("last_error_message", "thumbnail_error_message")
    def _sanitize_error_message(self, _key: str, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = redact_youtube_secrets(value, max_length=1000)
        return cleaned or None

    def to_safe_dict(self) -> dict[str, Any]:
        """Serialize ledger fields without exposing the server-side resumable session URI."""
        state = sa_inspect(self)
        loaded_uri = state.attrs.resumable_session_uri.loaded_value
        has_session: bool | None
        if loaded_uri is None:
            has_session = False
        elif isinstance(loaded_uri, str):
            has_session = bool(loaded_uri)
        else:
            # Deferred attribute not loaded in current session: avoid extra IO.
            has_session = None

        return {
            "id": self.id,
            "upload_key": self.upload_key,
            "deliverable_id": self.deliverable_id,
            "production_job_id": self.production_job_id,
            "youtube_channel_id": self.youtube_channel_id,
            "source_asset_id": self.source_asset_id,
            "thumbnail_asset_id": self.thumbnail_asset_id,
            "source_file_path": self.source_file_path,
            "source_sha256": self.source_sha256,
            "source_size_bytes": self.source_size_bytes,
            "source_mime_type": self.source_mime_type,
            "title": self.title,
            "description": self.description,
            "tags_json": list(self.tags_json or []),
            "category_id": self.category_id,
            "privacy_status": self.privacy_status,
            "self_declared_made_for_kids": self.self_declared_made_for_kids,
            "publish_at": self.publish_at,
            "default_language": self.default_language,
            "status": self.status,
            "bytes_uploaded": self.bytes_uploaded,
            "total_bytes": self.total_bytes,
            "progress_pct": self.progress_pct,
            "last_heartbeat_at": self.last_heartbeat_at,
            "has_resumable_session": has_session,
            "resumable_session_expires_at": self.resumable_session_expires_at,
            "youtube_video_id": self.youtube_video_id,
            "youtube_url": self.youtube_url,
            "youtube_upload_status": self.youtube_upload_status,
            "youtube_processing_status": self.youtube_processing_status,
            "youtube_privacy_status": self.youtube_privacy_status,
            "youtube_rejection_reason": self.youtube_rejection_reason,
            "youtube_processing_failure_reason": self.youtube_processing_failure_reason,
            "youtube_processing_parts_processed": self.youtube_processing_parts_processed,
            "youtube_processing_parts_total": self.youtube_processing_parts_total,
            "youtube_published_at": self.youtube_published_at,
            "last_youtube_synced_at": self.last_youtube_synced_at,
            "thumbnail_status": self.thumbnail_status,
            "thumbnail_error_code": self.thumbnail_error_code,
            "thumbnail_error_message": self.thumbnail_error_message,
            "last_error_code": self.last_error_code,
            "last_error_message": self.last_error_message,
            "last_error_retryable": self.last_error_retryable,
            "idempotency_key": self.idempotency_key,
            "retry_count": self.retry_count,
            "last_attempt_at": self.last_attempt_at,
            "started_at": self.started_at,
            "uploaded_at": self.uploaded_at,
            "completed_at": self.completed_at,
            "cancelled_at": self.cancelled_at,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

    def __repr__(self) -> str:
        """Safe debug representation that never loads or exposes resumable_session_uri."""
        state = sa_inspect(self)
        upload_id = state.attrs.id.loaded_value
        upload_key = state.attrs.upload_key.loaded_value
        status = state.attrs.status.loaded_value
        deliverable_id = state.attrs.deliverable_id.loaded_value
        video_id = state.attrs.youtube_video_id.loaded_value
        return (
            "<YouTubeUpload("
            f"id={upload_id!r}, "
            f"upload_key={upload_key!r}, "
            f"deliverable_id={deliverable_id!r}, "
            f"status={status!r}, "
            f"youtube_video_id={video_id!r}"
            ")>"
        )
