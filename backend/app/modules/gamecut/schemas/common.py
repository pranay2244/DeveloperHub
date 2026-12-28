from __future__ import annotations

from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict

T = TypeVar("T")

VolumeType = Literal["local", "external", "nas", "cloud_cache", "archive"]
RecordingAvailability = Literal["available", "missing", "offline", "archived", "pending_ingest"]
RecordingReviewStatus = Literal["unreviewed", "in_review", "reviewed", "flagged", "archived"]
FileVersionRole = Literal["source", "proxy", "remux", "trimmed", "archive", "backup"]
ProjectStatus = Literal["draft", "active", "in_review", "completed", "archived"]
ProjectRecordingRole = Literal["primary", "b_roll", "audio_only", "reference", "supplemental"]
DeliverableType = Literal["full_video", "short", "clip", "teaser", "compilation"]
AspectRatio = Literal["16:9", "9:16", "1:1", "4:5"]
DeliverableLifecycle = Literal[
    "planned",
    "in_review",
    "done",
    "rendering",
    "rendered",
    "ready_to_upload",
    "scheduled",
    "published",
    "archived",
]
ProductionStatus = Literal["queued", "running", "paused", "completed", "failed", "cancelled"]
JobType = Literal[
    "probe",
    "transcribe",
    "visual_sample",
    "analyze",
    "plan",
    "render",
    "encode",
    "thumbnail",
    "export",
    "upload",
    "custom",
]
JobStatus = Literal["queued", "running", "succeeded", "failed", "cancelled", "skipped"]
JobAttemptStatus = Literal["queued", "running", "succeeded", "failed", "cancelled", "timed_out"]
SortDirection = Literal["asc", "desc"]


class OrmSchema(BaseModel):
    """Base schema configured for clean SQLAlchemy ORM serialization."""

    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)


class PaginatedResponse(BaseModel, Generic[T]):
    """Consistent paginated list envelope across GameCut list endpoints."""

    items: list[T]
    total: int
    limit: int
    offset: int
