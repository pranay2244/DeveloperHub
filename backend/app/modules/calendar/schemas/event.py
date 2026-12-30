from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator

from app.modules.calendar.models.event import normalize_utc, validate_iana_timezone

CalendarService = Literal["gamecut", "codeacademy", "developerhub"]
CalendarEventType = Literal[
    "deadline",
    "milestone",
    "production",
    "publishing",
    "meeting",
    "reminder",
    "other",
]
CalendarStatus = Literal["scheduled", "completed", "cancelled"]

NON_NULLABLE_UPDATE_FIELDS: frozenset[str] = frozenset(
    {"title", "service", "event_type", "status", "start_at", "all_day", "timezone"}
)


def _strip_if_str(value: Any) -> Any:
    if isinstance(value, str):
        return value.strip()
    return value


class CalendarEventCreate(BaseModel):
    """Request payload for creating a shared DeveloperHub calendar event."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = None
    service: CalendarService
    event_type: CalendarEventType
    status: CalendarStatus = "scheduled"
    start_at: datetime
    end_at: datetime | None = None
    all_day: StrictBool = False
    timezone: str = Field(default="UTC", min_length=1, max_length=64)
    location: str | None = Field(default=None, max_length=255)
    external_url: str | None = Field(default=None, max_length=2048)
    source_type: str | None = Field(default=None, min_length=1, max_length=64)
    source_id: str | None = Field(default=None, min_length=1, max_length=128)
    metadata_json: dict[str, Any] | None = None

    @field_validator("title", "description", "location", "external_url", "source_type", "source_id", mode="before")
    @classmethod
    def _strip_text_fields(cls, value: Any) -> Any:
        return _strip_if_str(value)

    @field_validator("timezone")
    @classmethod
    def _check_timezone(cls, value: str) -> str:
        return validate_iana_timezone(value)

    @field_validator("start_at", "end_at")
    @classmethod
    def _to_utc(cls, value: datetime | None) -> datetime | None:
        return normalize_utc(value)

    @model_validator(mode="after")
    def _validate_event_invariants(self) -> CalendarEventCreate:
        if self.end_at is not None and self.end_at < self.start_at:
            raise ValueError("end_at cannot be earlier than start_at.")
        if (self.source_type is None) != (self.source_id is None):
            raise ValueError("source_type and source_id must either both be provided or both be null.")
        return self


class CalendarEventUpdate(BaseModel):
    """Partial PATCH payload distinguishing omitted fields from explicit nulls."""

    model_config = ConfigDict(extra="forbid")

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    service: CalendarService | None = None
    event_type: CalendarEventType | None = None
    status: CalendarStatus | None = None
    start_at: datetime | None = None
    end_at: datetime | None = None
    all_day: StrictBool | None = None
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    location: str | None = Field(default=None, max_length=255)
    external_url: str | None = Field(default=None, max_length=2048)
    source_type: str | None = Field(default=None, min_length=1, max_length=64)
    source_id: str | None = Field(default=None, min_length=1, max_length=128)
    metadata_json: dict[str, Any] | None = None

    @field_validator("title", "description", "location", "external_url", "source_type", "source_id", mode="before")
    @classmethod
    def _strip_text_fields(cls, value: Any) -> Any:
        return _strip_if_str(value)

    @field_validator("timezone")
    @classmethod
    def _check_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_iana_timezone(value)

    @field_validator("start_at", "end_at")
    @classmethod
    def _to_utc(cls, value: datetime | None) -> datetime | None:
        return normalize_utc(value)

    @model_validator(mode="after")
    def _validate_patch_fields(self) -> CalendarEventUpdate:
        for field_name in NON_NULLABLE_UPDATE_FIELDS:
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"Field '{field_name}' cannot be null.")
        if self.start_at is not None and self.end_at is not None and self.end_at < self.start_at:
            raise ValueError("end_at cannot be earlier than start_at.")
        return self


class CalendarEventStatusUpdate(BaseModel):
    """Request payload for dedicated status transitions."""

    model_config = ConfigDict(extra="forbid")

    status: CalendarStatus


class CalendarEventResponse(BaseModel):
    """Serialized shared Calendar event with UTC-normalized timestamps."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    description: str | None
    service: CalendarService
    event_type: CalendarEventType
    status: CalendarStatus
    start_at: datetime
    end_at: datetime | None
    all_day: bool
    timezone: str
    location: str | None
    external_url: str | None
    source_type: str | None
    source_id: str | None
    metadata_json: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime

    @field_validator("start_at", "end_at", "created_at", "updated_at", mode="after")
    @classmethod
    def _ensure_utc(cls, value: datetime | None) -> datetime | None:
        return normalize_utc(value)


class CalendarEventListResponse(BaseModel):
    """Paginated list envelope for shared Calendar events."""

    items: list[CalendarEventResponse]
    total: int
    limit: int
    offset: int
