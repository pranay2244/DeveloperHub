from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Index,
    Integer,
    JSON,
    String,
    Text,
    event,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, validates

from app.db.base import Base

CALENDAR_SERVICES: tuple[str, ...] = ("gamecut", "codeacademy", "developerhub")
CALENDAR_EVENT_TYPES: tuple[str, ...] = (
    "deadline",
    "milestone",
    "production",
    "publishing",
    "meeting",
    "reminder",
    "other",
)
CALENDAR_STATUSES: tuple[str, ...] = ("scheduled", "completed", "cancelled")

_AVAILABLE_TIMEZONES: frozenset[str] = frozenset(available_timezones())


def utcnow() -> datetime:
    """Return a timezone-aware UTC timestamp for ORM defaults."""
    return datetime.now(timezone.utc)


def normalize_utc(value: datetime | None) -> datetime | None:
    """Normalize a datetime to timezone-aware UTC (treating naive values as UTC)."""
    if value is None:
        return None
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def validate_iana_timezone(value: str) -> str:
    """Validate that value is a non-empty IANA timezone identifier."""
    if not isinstance(value, str):
        raise ValueError("timezone must be a string.")
    if not value or value != value.strip():
        raise ValueError("timezone must be a valid IANA timezone identifier without leading/trailing whitespace.")
    if _AVAILABLE_TIMEZONES:
        if value not in _AVAILABLE_TIMEZONES:
            raise ValueError(f"Invalid IANA timezone identifier: '{value}'.")
    else:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Invalid IANA timezone identifier: '{value}'.") from exc
    return value


class CalendarEvent(Base):
    """Shared DeveloperHub calendar event optionally linked to a source entity without tight FKs."""

    __tablename__ = "calendar_events"
    __table_args__ = (
        CheckConstraint(
            "service IN ('gamecut', 'codeacademy', 'developerhub')",
            name="service_valid",
        ),
        CheckConstraint(
            "event_type IN ('deadline', 'milestone', 'production', 'publishing', 'meeting', 'reminder', 'other')",
            name="event_type_valid",
        ),
        CheckConstraint(
            "status IN ('scheduled', 'completed', 'cancelled')",
            name="status_valid",
        ),
        CheckConstraint("length(trim(title)) > 0", name="title_non_empty"),
        CheckConstraint("end_at IS NULL OR end_at >= start_at", name="end_after_start"),
        CheckConstraint("length(trim(timezone)) > 0", name="timezone_non_empty"),
        CheckConstraint("all_day IN (0, 1)", name="all_day_bool"),
        CheckConstraint(
            "(source_type IS NULL AND source_id IS NULL) OR "
            "(source_type IS NOT NULL AND source_id IS NOT NULL "
            "AND length(trim(source_type)) > 0 AND length(trim(source_id)) > 0)",
            name="source_pair_valid",
        ),
        Index("ix_calendar_events_start_at", "start_at"),
        Index("ix_calendar_events_service_start_at", "service", "start_at"),
        Index("ix_calendar_events_status_start_at", "status", "start_at"),
        Index("ix_calendar_events_source_type_source_id", "source_type", "source_id"),
        # Prevent duplicate synced events for the same (source_type, source_id, event_type, start_at)
        # while allowing multiple distinct event types or schedules for the same source.
        Index(
            "uq_calendar_events_source_event_schedule",
            "source_type",
            "source_id",
            "event_type",
            "start_at",
            unique=True,
            sqlite_where=text("source_type IS NOT NULL AND source_id IS NOT NULL"),
            postgresql_where=text("source_type IS NOT NULL AND source_id IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    service: Mapped[str] = mapped_column(String(32), nullable=False)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default="scheduled", nullable=False)
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    all_day: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    timezone: Mapped[str] = mapped_column(String(64), default="UTC", nullable=False)
    location: Mapped[str | None] = mapped_column(String(255), nullable=True)
    external_url: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    source_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    source_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    metadata_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )

    @validates("title")
    def _validate_title(self, _key: str, value: str) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("title cannot be empty.")
        return value

    @validates("timezone")
    def _validate_timezone(self, _key: str, value: str) -> str:
        return validate_iana_timezone(value)

    @validates("all_day")
    def _validate_all_day(self, _key: str, value: bool) -> bool:
        if not isinstance(value, bool):
            raise ValueError("all_day must be a boolean.")
        return value

    @validates("start_at", "end_at")
    def _normalize_datetimes(self, _key: str, value: datetime | None) -> datetime | None:
        return normalize_utc(value)


@event.listens_for(CalendarEvent, "before_insert")
@event.listens_for(CalendarEvent, "before_update")
def _validate_calendar_event_window(_mapper: Any, _connection: Any, target: CalendarEvent) -> None:
    start_utc = normalize_utc(target.start_at)
    end_utc = normalize_utc(target.end_at)
    if start_utc is not None and end_utc is not None and end_utc < start_utc:
        raise ValueError("end_at cannot be earlier than start_at.")
