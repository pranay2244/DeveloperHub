from __future__ import annotations

import re
from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict

T = TypeVar("T")

_SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")

VolumeType = Literal["local", "external", "nas", "cloud_cache", "archive"]
RecordingAvailability = Literal[
    "available",
    "missing",
    "offline",
    "disconnected",
    "changed",
    "unverified",
    "archived",
    "pending_ingest",
]
FingerprintStatus = Literal["pending", "in_progress", "ready", "failed"]
RecordingReviewStatus = Literal["unreviewed", "in_review", "reviewed", "flagged", "archived"]
RecordingWorkflowStatus = Literal["active", "completed"]
FileVersionRole = Literal["source", "proxy", "remux", "trimmed", "archive", "backup"]
ProjectStatus = Literal["draft", "active", "on_hold", "in_review", "completed", "archived"]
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
ChannelAssetType = Literal[
    "thumbnail",
    "video",
    "short_video",
    "audio",
    "subtitle",
    "overlay",
    "banner",
    "metadata_pack",
    "other",
]
ChannelAssetSource = Literal["generated", "uploaded", "extracted", "ai_pending", "external"]
ChannelAssetStatus = Literal["draft", "ready", "approved", "published", "archived"]
AnalysisPlanMode = Literal["manual", "ai_generate", "modify_existing", "hybrid"]
AnalysisPlanStatus = Literal["draft", "active", "approved", "superseded", "archived"]
EvidenceType = Literal[
    "audio_peak",
    "speech",
    "visual_change",
    "ocr",
    "hud",
    "scoreboard",
    "chat",
    "motion",
    "manual_note",
    "other",
]
GameplayEventDecision = Literal["candidate", "keep", "trim", "remove", "ignored"]
VisualSamplingStrategy = Literal["uniform", "scene_change", "keyframe", "event_window", "manual"]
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


def validate_sha256_hex(value: str | None) -> str | None:
    """Validate and normalize an optional SHA-256 hex digest."""
    if value is None:
        return None
    cleaned = value.strip().lower()
    if not _SHA256_HEX_RE.fullmatch(cleaned):
        raise ValueError("SHA-256 digest must be exactly 64 hexadecimal characters.")
    return cleaned


def validate_safe_file_path(value: str | None) -> str | None:
    """Reject empty strings, null bytes, and parent-directory traversal segments."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Path cannot be empty.")
    if "\x00" in cleaned:
        raise ValueError("Path cannot contain null bytes.")
    segments = re.split(r"[\\/]+", cleaned)
    if ".." in segments:
        raise ValueError("Path cannot contain parent directory traversal ('..').")
    return cleaned


def validate_safe_filename(value: str | None) -> str | None:
    """Ensure a filename is non-empty and does not contain directory separators or traversal."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Filename cannot be empty.")
    if "\x00" in cleaned or "/" in cleaned or "\\" in cleaned or cleaned in {".", ".."}:
        raise ValueError("Filename must be a single path segment without directory separators.")
    return cleaned


class OrmSchema(BaseModel):
    """Base schema configured for clean SQLAlchemy ORM serialization."""

    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)


class PaginatedResponse(BaseModel, Generic[T]):
    """Consistent paginated list envelope across GameCut list endpoints."""

    items: list[T]
    total: int
    limit: int
    offset: int
