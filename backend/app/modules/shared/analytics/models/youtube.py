from __future__ import annotations

from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.db.base import Base
from app.modules.shared.settings.models.integrations import IntegrationConnection
from app.modules.shared.settings.models.vault import VaultCredential

if TYPE_CHECKING:
    from app.modules.gamecut.models.publishing import YouTubeUpload

VIDEO_ANALYTICS_DATA_STATUSES: tuple[str, ...] = (
    "available",
    "delayed",
    "partial",
    "unavailable",
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class YouTubeChannel(Base):
    """Tracked YouTube channel identity and fetch status (no plaintext secrets stored in DB)."""

    __tablename__ = "analytics_youtube_channels"
    __table_args__ = (
        CheckConstraint("length(trim(channel_key)) > 0", name="channel_key_non_empty"),
        CheckConstraint(
            "service_scope IN ('gamecut', 'codeacademy', 'shared')",
            name="service_scope_valid",
        ),
        Index(
            "uq_analytics_yt_channels_default_per_scope",
            "service_scope",
            unique=True,
            sqlite_where=text("is_default = 1"),
            postgresql_where=text("is_default = true"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_key: Mapped[str] = mapped_column(String(80), unique=True, index=True, nullable=False)
    service_scope: Mapped[str] = mapped_column(String(32), default="shared", index=True, nullable=False)
    youtube_channel_id: Mapped[str | None] = mapped_column(
        String(64), unique=True, index=True, nullable=True
    )
    channel_title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    custom_url: Mapped[str | None] = mapped_column(String(200), nullable=True)
    connection_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_integration_connections.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    refresh_token_cred_id: Mapped[int | None] = mapped_column(
        ForeignKey("settings_vault_credentials.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    display_label: Mapped[str | None] = mapped_column(String(200), nullable=True)
    scopes: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    last_health_check_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    publishing_allowed: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    connection: Mapped[IntegrationConnection | None] = relationship(
        "IntegrationConnection",
        back_populates="youtube_channels",
    )
    refresh_token_credential: Mapped[VaultCredential | None] = relationship(
        "VaultCredential",
        foreign_keys=[refresh_token_cred_id],
    )
    cache_entries: Mapped[list[YouTubeAnalyticsCache]] = relationship(
        "YouTubeAnalyticsCache",
        back_populates="channel",
        cascade="all, delete-orphan",
    )
    snapshots: Mapped[list[YouTubeAnalyticsSnapshot]] = relationship(
        "YouTubeAnalyticsSnapshot",
        back_populates="channel",
        cascade="all, delete-orphan",
    )
    youtube_uploads: Mapped[list[YouTubeUpload]] = relationship(
        "YouTubeUpload",
        back_populates="youtube_channel",
    )
    video_cache_entries: Mapped[list[YouTubeVideoAnalyticsCache]] = relationship(
        "YouTubeVideoAnalyticsCache",
        back_populates="channel",
        cascade="all, delete-orphan",
    )
    video_snapshots: Mapped[list[YouTubeVideoDailySnapshot]] = relationship(
        "YouTubeVideoDailySnapshot",
        back_populates="channel",
        cascade="all, delete-orphan",
    )


class YouTubeAnalyticsCache(Base):
    """Latest cached YouTube analytics payload per (channel, period_days)."""

    __tablename__ = "analytics_youtube_cache"
    __table_args__ = (
        UniqueConstraint("channel_id", "period_days", name="uq_analytics_yt_cache_channel_period"),
        CheckConstraint("period_days >= 1", name="period_days_positive"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_id: Mapped[int] = mapped_column(
        ForeignKey("analytics_youtube_channels.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    period_days: Mapped[int] = mapped_column(Integer, nullable=False)
    period_start: Mapped[str] = mapped_column(String(10), nullable=False)
    period_end: Mapped[str] = mapped_column(String(10), nullable=False)
    source: Mapped[str] = mapped_column(String(32), default="youtube_api", nullable=False)
    metrics_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    daily_series_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    channel: Mapped[YouTubeChannel] = relationship("YouTubeChannel", back_populates="cache_entries")


class YouTubeAnalyticsSnapshot(Base):
    """Append-only historical snapshot recorded after each successful YouTube fetch."""

    __tablename__ = "analytics_youtube_snapshots"
    __table_args__ = (CheckConstraint("period_days >= 1", name="period_days_positive"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_id: Mapped[int] = mapped_column(
        ForeignKey("analytics_youtube_channels.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    period_days: Mapped[int] = mapped_column(Integer, nullable=False)
    period_start: Mapped[str] = mapped_column(String(10), nullable=False)
    period_end: Mapped[str] = mapped_column(String(10), nullable=False)
    views: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    watch_time_minutes: Mapped[float | None] = mapped_column(Float, nullable=True)
    average_view_duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    subscribers_gained: Mapped[int | None] = mapped_column(Integer, nullable=True)
    subscribers_lost: Mapped[int | None] = mapped_column(Integer, nullable=True)
    net_subscribers: Mapped[int | None] = mapped_column(Integer, nullable=True)
    subscriber_count_total: Mapped[int | None] = mapped_column(Integer, nullable=True)
    video_count_total: Mapped[int | None] = mapped_column(Integer, nullable=True)
    total_view_count: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    metrics_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )

    channel: Mapped[YouTubeChannel] = relationship("YouTubeChannel", back_populates="snapshots")


class YouTubeVideoAnalyticsCache(Base):
    """Latest cached per-video YouTube analytics and status per (channel, video_id, period_days)."""

    __tablename__ = "analytics_youtube_video_cache"
    __table_args__ = (
        UniqueConstraint(
            "channel_id",
            "video_id",
            "period_days",
            name="uq_analytics_yt_video_cache_ch_vid_period",
        ),
        Index("ix_analytics_yt_video_cache_channel_video", "channel_id", "video_id"),
        CheckConstraint("period_days >= 1", name="period_days_positive"),
        CheckConstraint("length(trim(video_id)) > 0", name="video_id_non_empty"),
        CheckConstraint(
            "data_status IN ('available', 'delayed', 'partial', 'unavailable')",
            name="data_status_valid",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_id: Mapped[int] = mapped_column(
        ForeignKey("analytics_youtube_channels.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    video_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    period_days: Mapped[int] = mapped_column(Integer, nullable=False)
    period_start: Mapped[str] = mapped_column(String(10), nullable=False)
    period_end: Mapped[str] = mapped_column(String(10), nullable=False)
    youtube_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    video_title: Mapped[str | None] = mapped_column(String(250), nullable=True)
    privacy_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    upload_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    processing_status: Mapped[str | None] = mapped_column(String(32), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    source: Mapped[str] = mapped_column(String(32), default="youtube_api", nullable=False)
    analytics_available: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    data_status: Mapped[str] = mapped_column(String(32), default="unavailable", nullable=False)
    metrics_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    status_json: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    last_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    fetched_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        index=True,
        nullable=True,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    channel: Mapped[YouTubeChannel] = relationship(
        "YouTubeChannel",
        back_populates="video_cache_entries",
    )

    @validates("last_error_message")
    def _sanitize_error_message(self, _key: str, value: str | None) -> str | None:
        if value is None:
            return None
        from app.modules.shared.analytics.services.youtube_client import redact_youtube_secrets

        cleaned = redact_youtube_secrets(value, max_length=1000)
        return cleaned or None


class YouTubeVideoDailySnapshot(Base):
    """Per-video daily historical metrics snapshot keyed uniquely by (channel, video_id, report_date)."""

    __tablename__ = "analytics_youtube_video_snapshots"
    __table_args__ = (
        UniqueConstraint(
            "channel_id",
            "video_id",
            "report_date",
            name="uq_analytics_yt_video_snap_ch_vid_date",
        ),
        Index("ix_analytics_yt_video_snap_video_date", "video_id", "report_date"),
        Index("ix_analytics_yt_video_snap_channel_date", "channel_id", "report_date"),
        CheckConstraint("length(trim(video_id)) > 0", name="video_id_non_empty"),
        CheckConstraint("length(report_date) = 10", name="report_date_len"),
        CheckConstraint("views IS NULL OR views >= 0", name="views_non_negative"),
        CheckConstraint(
            "watch_time_minutes IS NULL OR watch_time_minutes >= 0",
            name="watch_time_non_negative",
        ),
        CheckConstraint(
            "average_view_duration_seconds IS NULL OR average_view_duration_seconds >= 0",
            name="avg_duration_non_negative",
        ),
        CheckConstraint("likes IS NULL OR likes >= 0", name="likes_non_negative"),
        CheckConstraint("comments IS NULL OR comments >= 0", name="comments_non_negative"),
        CheckConstraint(
            "subscribers_gained IS NULL OR subscribers_gained >= 0",
            name="subs_gained_non_negative",
        ),
        CheckConstraint(
            "subscribers_lost IS NULL OR subscribers_lost >= 0",
            name="subs_lost_non_negative",
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_id: Mapped[int] = mapped_column(
        ForeignKey("analytics_youtube_channels.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    video_id: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    report_date: Mapped[str] = mapped_column(String(10), nullable=False)
    views: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    watch_time_minutes: Mapped[float | None] = mapped_column(Float, nullable=True)
    average_view_duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    likes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    comments: Mapped[int | None] = mapped_column(Integer, nullable=True)
    subscribers_gained: Mapped[int | None] = mapped_column(Integer, nullable=True)
    subscribers_lost: Mapped[int | None] = mapped_column(Integer, nullable=True)
    metrics_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        index=True,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    channel: Mapped[YouTubeChannel] = relationship(
        "YouTubeChannel",
        back_populates="video_snapshots",
    )

