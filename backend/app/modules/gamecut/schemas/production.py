from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import Field

from app.modules.gamecut.schemas.common import (
    JobAttemptStatus,
    JobStatus,
    JobType,
    OrmSchema,
    ProductionStatus,
)


# --- Production Job Attempts ---


class ProductionJobAttemptCreate(OrmSchema):
    attempt_number: int | None = Field(default=None, ge=1)
    status: JobAttemptStatus = "queued"
    worker_id: str | None = Field(default=None, max_length=120)
    exit_code: int | None = None
    error_code: str | None = Field(default=None, max_length=64)
    error_message: str | None = None
    log_path: str | None = Field(default=None, max_length=1024)
    metrics_json: dict[str, Any] | None = None
    duration_ms: int | None = Field(default=None, ge=0)
    started_at: datetime | None = None
    finished_at: datetime | None = None


class ProductionJobAttemptUpdate(OrmSchema):
    status: JobAttemptStatus | None = None
    worker_id: str | None = Field(default=None, max_length=120)
    exit_code: int | None = None
    error_code: str | None = Field(default=None, max_length=64)
    error_message: str | None = None
    log_path: str | None = Field(default=None, max_length=1024)
    metrics_json: dict[str, Any] | None = None
    duration_ms: int | None = Field(default=None, ge=0)
    finished_at: datetime | None = None


class ProductionJobAttemptResponse(OrmSchema):
    id: int
    production_job_id: int
    attempt_number: int
    status: JobAttemptStatus
    worker_id: str | None
    exit_code: int | None
    error_code: str | None
    error_message: str | None
    log_path: str | None
    metrics_json: dict[str, Any] | None
    duration_ms: int | None
    started_at: datetime
    finished_at: datetime | None
    created_at: datetime


# --- Production Jobs ---


class ProductionJobCreate(OrmSchema):
    job_key: str = Field(..., min_length=1, max_length=120)
    job_type: JobType
    status: JobStatus = "queued"
    sort_order: int = Field(default=0, ge=0)
    priority: int = 0
    max_attempts: int = Field(default=3, ge=1)
    progress_pct: int = Field(default=0, ge=0, le=100)
    payload_json: dict[str, Any] | None = None
    result_json: dict[str, Any] | None = None
    last_error: str | None = None


class ProductionJobUpdate(OrmSchema):
    status: JobStatus | None = None
    sort_order: int | None = Field(default=None, ge=0)
    priority: int | None = None
    max_attempts: int | None = Field(default=None, ge=1)
    progress_pct: int | None = Field(default=None, ge=0, le=100)
    payload_json: dict[str, Any] | None = None
    result_json: dict[str, Any] | None = None
    last_error: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None


class ProductionJobResponse(OrmSchema):
    id: int
    production_id: int | None
    vision_review_id: int | None
    job_key: str
    job_type: JobType
    status: JobStatus
    sort_order: int
    priority: int
    max_attempts: int
    progress_pct: int
    payload_json: dict[str, Any] | None
    result_json: dict[str, Any] | None
    last_error: str | None
    started_at: datetime | None
    completed_at: datetime | None
    attempts: list[ProductionJobAttemptResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


# --- Productions ---


class ProductionCreate(OrmSchema):
    project_id: int = Field(..., ge=1)
    deliverable_id: int | None = Field(default=None, ge=1)
    analysis_plan_id: int | None = Field(default=None, ge=1)
    run_number: int | None = Field(default=None, ge=1)
    name: str = Field(..., min_length=1, max_length=200)
    status: ProductionStatus = "queued"
    progress_pct: int = Field(default=0, ge=0, le=100)
    output_path: str | None = Field(default=None, max_length=1024)
    output_size_bytes: int | None = Field(default=None, ge=0)
    error_message: str | None = None
    jobs: list[ProductionJobCreate] | None = None


class ProductionUpdate(OrmSchema):
    deliverable_id: int | None = Field(default=None, ge=1)
    analysis_plan_id: int | None = Field(default=None, ge=1)
    name: str | None = Field(default=None, min_length=1, max_length=200)
    status: ProductionStatus | None = None
    progress_pct: int | None = Field(default=None, ge=0, le=100)
    output_path: str | None = Field(default=None, max_length=1024)
    output_size_bytes: int | None = Field(default=None, ge=0)
    error_message: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None


class ProductionResponse(OrmSchema):
    id: int
    project_id: int
    deliverable_id: int | None
    analysis_plan_id: int | None
    run_number: int
    name: str
    status: ProductionStatus
    progress_pct: int
    output_path: str | None
    output_size_bytes: int | None
    error_message: str | None
    started_at: datetime | None
    completed_at: datetime | None
    jobs: list[ProductionJobResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


# --- Video Rendering ---


class RenderProfileInfo(OrmSchema):
    key: str
    label: str
    description: str
    width: int
    height: int
    aspect_ratio: str
    fps: float
    video_codec: str
    audio_codec: str
    audio_bitrate: str
    crf: int
    preset: str
    prefer_hdr: bool = False
    is_vertical: bool = False
    fit_mode: str = "pad"
    available: bool = False
    hdr_capable: bool = False


class RenderProfilesResponse(OrmSchema):
    ffmpeg_available: bool
    ffprobe_available: bool
    has_libx264: bool
    has_libx265: bool
    supports_hdr_hevc: bool
    profiles: list[RenderProfileInfo] = Field(default_factory=list)


class RenderStartRequest(OrmSchema):
    profile: str | None = Field(default=None, max_length=80)
    analysis_plan_id: int | None = Field(default=None, ge=1)
    vision_review_id: int | None = Field(default=None, ge=1)
    profile_overrides: dict[str, Any] | None = None
    output_extension: str = Field(default=".mp4", max_length=12)
    cleanup_workspace: bool = True
    force_rerender: bool = False
    priority: int = 10
    max_attempts: int = Field(default=2, ge=1, le=5)

