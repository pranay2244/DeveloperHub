from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.modules.calendar.models.event import normalize_utc
from app.modules.codeacademy.schemas.common import ActorType
from app.modules.shared.analytics.schemas.youtube import ChannelServiceScope

YouTubeUploadStatus = Literal[
    "queued",
    "uploading",
    "processing",
    "uploaded",
    "scheduled",
    "published",
    "failed",
    "cancelled",
]
YouTubePrivacyStatus = Literal["private", "unlisted", "public"]
YouTubeThumbnailStatus = Literal["none", "pending", "uploading", "uploaded", "failed", "skipped"]


class PublishingChannelResponse(BaseModel):
    """Safe YouTube channel option for publishing (never includes OAuth tokens or secrets)."""

    id: int
    channel_key: str
    label: str
    service_scope: ChannelServiceScope
    youtube_channel_id: str | None = None
    channel_title: str | None = None
    custom_url: str | None = None
    credentials_ready: bool
    publishing_enabled: bool
    allowed_for_publishing: bool
    unavailable_reason: str | None = None


class PublishingChannelListResponse(BaseModel):
    publishing_enabled: bool
    items: list[PublishingChannelResponse] = Field(default_factory=list)
    total: int


class PublishingIssue(BaseModel):
    code: str
    message: str


class PublishingSourceSummary(BaseModel):
    """Non-sensitive source video descriptor (never exposes absolute OS paths)."""

    asset_id: int | None = None
    filename: str
    mime_type: str | None = None
    size_bytes: int | None = None
    sha256: str | None = None
    source_kind: Literal["channel_asset", "production_output"]


class PublishingAssetSummary(BaseModel):
    asset_id: int
    filename: str | None = None
    mime_type: str | None = None
    status: str


class PublishingReadinessChecks(BaseModel):
    deliverable_upload_ready: bool
    review_done: bool
    production_ready: bool
    approvals_complete: bool
    publishing_enabled: bool
    channel_valid: bool
    source_valid: bool
    metadata_valid: bool
    no_active_upload: bool


class YouTubeUploadReadinessResponse(BaseModel):
    ready: bool
    deliverable_id: int
    deliverable_lifecycle: str
    channel_key: str | None = None
    youtube_channel_id: int | None = None
    active_upload_id: int | None = None
    checks: PublishingReadinessChecks
    source: PublishingSourceSummary | None = None
    thumbnail: PublishingAssetSummary | None = None
    blockers: list[PublishingIssue] = Field(default_factory=list)
    warnings: list[PublishingIssue] = Field(default_factory=list)


class YouTubeUploadCreateRequest(BaseModel):
    """Human-triggered request to enqueue a resumable YouTube upload for a Deliverable."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    youtube_channel_id: int | None = Field(default=None, ge=1)
    channel_key: str | None = Field(default=None, min_length=1, max_length=80)
    source_asset_id: int | None = Field(default=None, ge=1)
    thumbnail_asset_id: int | None = Field(default=None, ge=1)

    title: str = Field(..., min_length=1, max_length=100)
    description: str = Field(default="", max_length=5000)
    tags: list[str] = Field(default_factory=list, max_length=100)
    category_id: str = Field(default="20", min_length=1, max_length=4)
    privacy_status: YouTubePrivacyStatus = "private"
    self_declared_made_for_kids: bool = False
    publish_at: datetime | None = None
    default_language: str | None = Field(default=None, min_length=2, max_length=16)

    idempotency_key: str | None = Field(default=None, min_length=1, max_length=128)
    max_attempts: int = Field(default=3, ge=1, le=10)
    actor_type: ActorType = "human"
    actor_name: str | None = Field(default=None, max_length=120)

    @field_validator("publish_at")
    @classmethod
    def _to_utc(cls, value: datetime | None) -> datetime | None:
        return normalize_utc(value)

    @model_validator(mode="after")
    def _validate_target(self) -> YouTubeUploadCreateRequest:
        if self.youtube_channel_id is None and self.channel_key is None:
            raise ValueError("Either youtube_channel_id or channel_key is required.")
        if self.publish_at is not None and self.privacy_status != "private":
            raise ValueError("Scheduled publishing (publish_at) requires privacy_status='private'.")
        return self


class YouTubeUploadActionRequest(BaseModel):
    """Human-triggered retry or cancel action body."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    actor_type: ActorType = "human"
    actor_name: str | None = Field(default=None, max_length=120)
    reason: str | None = Field(default=None, max_length=500)


class YouTubeUploadAttemptSummary(BaseModel):
    id: int
    attempt_number: int
    status: str
    error_code: str | None = None
    error_message: str | None = None
    duration_ms: int | None = None
    started_at: datetime
    finished_at: datetime | None = None


class YouTubeUploadResponse(BaseModel):
    """Safe upload ledger projection (strictly excludes resumable_session_uri and credentials)."""

    id: int
    upload_key: str
    deliverable_id: int
    production_job_id: int | None = None
    youtube_channel_id: int
    channel_key: str | None = None
    source_asset_id: int | None = None
    thumbnail_asset_id: int | None = None
    source_filename: str
    source_sha256: str
    source_size_bytes: int
    source_mime_type: str

    title: str
    description: str
    tags: list[str] = Field(default_factory=list)
    category_id: str
    privacy_status: YouTubePrivacyStatus
    self_declared_made_for_kids: bool
    publish_at: datetime | None = None
    default_language: str | None = None

    status: YouTubeUploadStatus
    bytes_uploaded: int
    total_bytes: int
    progress_pct: int
    last_heartbeat_at: datetime | None = None
    has_resumable_session: bool

    youtube_video_id: str | None = None
    youtube_url: str | None = None
    youtube_upload_status: str | None = None
    youtube_processing_status: str | None = None
    youtube_privacy_status: str | None = None
    youtube_rejection_reason: str | None = None
    youtube_processing_failure_reason: str | None = None
    youtube_processing_parts_processed: int | None = None
    youtube_processing_parts_total: int | None = None
    youtube_published_at: datetime | None = None

    thumbnail_status: YouTubeThumbnailStatus
    thumbnail_error_code: str | None = None
    thumbnail_error_message: str | None = None

    last_error_code: str | None = None
    last_error_message: str | None = None
    last_error_retryable: bool | None = None

    idempotency_key: str
    retry_count: int
    can_retry: bool
    can_cancel: bool
    last_attempt_at: datetime | None = None
    started_at: datetime | None = None
    uploaded_at: datetime | None = None
    completed_at: datetime | None = None
    cancelled_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class YouTubeUploadDetailResponse(YouTubeUploadResponse):
    job_key: str | None = None
    job_status: str | None = None
    job_max_attempts: int | None = None
    attempts: list[YouTubeUploadAttemptSummary] = Field(default_factory=list)


class YouTubeUploadListResponse(BaseModel):
    deliverable_id: int
    items: list[YouTubeUploadResponse] = Field(default_factory=list)
    total: int
    limit: int
    offset: int


class YouTubeUploadEnqueueResponse(BaseModel):
    upload: YouTubeUploadResponse
    job_id: int | None = None
    job_key: str | None = None
    job_status: str | None = None
    queued: bool


class YouTubeUploadCancelResponse(BaseModel):
    upload: YouTubeUploadResponse
    remote_video_deleted: bool = False
    message: str
