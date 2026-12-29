from __future__ import annotations

from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base

if TYPE_CHECKING:
    from app.modules.gamecut.models.publishing import YouTubeUpload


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
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    channel_key: Mapped[str] = mapped_column(String(80), unique=True, index=True, nullable=False)
    service_scope: Mapped[str] = mapped_column(String(32), default="shared", index=True, nullable=False)
    youtube_channel_id: Mapped[str | None] = mapped_column(
        String(64), unique=True, index=True, nullable=True
    )
    channel_title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    custom_url: Mapped[str | None] = mapped_column(String(200), nullable=True)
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
