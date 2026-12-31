from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import Field, field_serializer

from app.modules.gamecut.schemas.catalog import RecordingSummaryResponse
from app.modules.gamecut.schemas.common import (
    AspectRatio,
    DeliverableLifecycle,
    DeliverableType,
    OrmSchema,
    ProjectRecordingRole,
    ProjectStatus,
)


# --- Deliverables ---


class DeliverableBaseFields(OrmSchema):
    title: str = Field(..., min_length=1, max_length=250)
    deliverable_type: DeliverableType = "full_video"
    description: str | None = None
    editing_instructions: str | None = None
    aspect_ratio: AspectRatio = "16:9"
    target_duration_seconds: int | None = Field(default=None, gt=0)
    target_resolution: str | None = Field(default=None, max_length=32)
    lifecycle: DeliverableLifecycle = "planned"
    review_done: bool = False
    platform: str = Field(default="youtube", min_length=1, max_length=32)
    sort_order: int = Field(default=0, ge=0)
    scheduled_for: datetime | None = None
    published_at: datetime | None = None
    external_video_id: str | None = Field(default=None, max_length=128)
    external_url: str | None = Field(default=None, max_length=1024)


class DeliverableCreate(DeliverableBaseFields):
    project_id: int = Field(..., ge=1)


class ProjectDeliverableCreate(DeliverableBaseFields):
    """Create payload when project_id is provided in the URL path."""


class DeliverableUpdate(OrmSchema):
    title: str | None = Field(default=None, min_length=1, max_length=250)
    deliverable_type: DeliverableType | None = None
    description: str | None = None
    editing_instructions: str | None = None
    aspect_ratio: AspectRatio | None = None
    target_duration_seconds: int | None = Field(default=None, gt=0)
    target_resolution: str | None = Field(default=None, max_length=32)
    lifecycle: DeliverableLifecycle | None = None
    review_done: bool | None = None
    platform: str | None = Field(default=None, min_length=1, max_length=32)
    sort_order: int | None = Field(default=None, ge=0)
    scheduled_for: datetime | None = None
    published_at: datetime | None = None
    external_video_id: str | None = Field(default=None, max_length=128)
    external_url: str | None = Field(default=None, max_length=1024)


class DeliverableResponse(OrmSchema):
    id: int
    project_id: int
    title: str
    deliverable_type: DeliverableType
    description: str | None
    editing_instructions: str | None
    aspect_ratio: AspectRatio
    target_duration_seconds: int | None
    target_resolution: str | None
    lifecycle: DeliverableLifecycle
    review_done: bool
    platform: str
    sort_order: int
    scheduled_for: datetime | None
    published_at: datetime | None
    external_video_id: str | None
    external_url: str | None
    created_at: datetime
    updated_at: datetime


DeliverableHistoryRecordType = Literal["candidate_revision", "review_edit_plan_revision"]


class DeliverableHistoryEntryResponse(OrmSchema):
    """Unified read-only history entry aggregating candidate and review edit-plan revisions."""

    record_type: DeliverableHistoryRecordType
    id: int
    parent_id: int
    candidate_id: int | None = None
    candidate_key: str | None = None
    candidate_title: str | None = None
    review_id: int | None = None
    review_name: str | None = None
    revision_number: int
    sha256: str
    parent_sha256: str | None = None
    status: str
    decision: str | None = None
    source: str | None = None
    timestamp_mode: str | None = None
    summary_note: str | None = None
    created_at: datetime


# --- Project Recordings ---


class ProjectRecordingAttach(OrmSchema):
    recording_id: int = Field(..., ge=1)
    sort_order: int = Field(default=0, ge=0)
    role: ProjectRecordingRole = "primary"
    notes: str | None = None


class ProjectRecordingResponse(OrmSchema):
    id: int
    project_id: int
    recording_id: int
    sort_order: int
    role: ProjectRecordingRole
    notes: str | None
    created_at: datetime
    recording: RecordingSummaryResponse


# --- Projects ---


class ProjectCreate(OrmSchema):
    game_id: int | None = None
    name: str = Field(..., min_length=1, max_length=200)
    slug: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    creative_direction: str | None = None
    editing_preferences: str | None = None
    status: ProjectStatus = "draft"
    target_publish_at: datetime | None = None


class ProjectUpdate(OrmSchema):
    game_id: int | None = None
    name: str | None = Field(default=None, min_length=1, max_length=200)
    slug: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    creative_direction: str | None = None
    editing_preferences: str | None = None
    status: ProjectStatus | None = None
    target_publish_at: datetime | None = None


class ProjectResponse(OrmSchema):
    id: int
    game_id: int | None
    name: str
    slug: str | None
    description: str | None
    creative_direction: str | None
    editing_preferences: str | None
    status: ProjectStatus
    target_publish_at: datetime | None
    completed_at: datetime | None = None
    recordings: list[ProjectRecordingResponse] = Field(
        default_factory=list,
        validation_alias="recording_links",
    )
    deliverables: list[DeliverableResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime

    @field_serializer("target_publish_at", "completed_at")
    def _serialize_utc_datetime(self, value: datetime | None) -> str | None:
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        else:
            value = value.astimezone(timezone.utc)
        return value.isoformat().replace("+00:00", "Z")
