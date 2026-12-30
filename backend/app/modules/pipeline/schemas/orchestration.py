from __future__ import annotations

from datetime import datetime
from typing import Literal
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.modules.calendar.models.event import normalize_utc, validate_iana_timezone
from app.modules.calendar.schemas.event import CalendarEventResponse
from app.modules.codeacademy.schemas.common import ActorType, OrmSchema
from app.modules.codeacademy.schemas.content import ContentPieceResponse, ProductionRunResponse
from app.modules.codeacademy.schemas.workflow import WorkflowInstanceResponse
from app.modules.gamecut.schemas.production import ProductionJobResponse
from app.modules.gamecut.schemas.projects import DeliverableResponse, ProjectResponse
from app.modules.gamecut.schemas.reviews import VisionReviewSummaryResponse

PipelineLinkRole = Literal["primary", "derived_short", "teaser"]


def validate_http_url(value: str) -> str:
    """Allow only absolute http/https URLs with a non-empty host."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("URL cannot be empty.")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError("URL must be a valid http:// or https:// address.")
    return cleaned


class PipelineLinkResponse(OrmSchema):
    id: int
    content_piece_id: int
    production_run_id: int | None
    gamecut_project_id: int | None
    gamecut_deliverable_id: int | None
    gamecut_production_id: int | None
    vision_review_id: int | None
    role: PipelineLinkRole
    created_at: datetime
    updated_at: datetime


class PipelineInitiateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    production_run_id: int | None = Field(default=None, ge=1)
    run_number: int | None = Field(default=None, ge=1)
    template_id: int | None = Field(default=None, ge=1)
    project_name: str | None = Field(default=None, min_length=1, max_length=200)
    deliverable_title: str | None = Field(default=None, min_length=1, max_length=250)
    notes: str | None = None
    target_publish_at: datetime | None = None
    schedule_start_at: datetime | None = None
    schedule_end_at: datetime | None = None
    all_day: bool = False
    timezone: str = Field(default="UTC", min_length=1, max_length=64)
    actor_type: ActorType = "human"
    actor_name: str | None = Field(default=None, max_length=120)

    @field_validator("timezone")
    @classmethod
    def _check_timezone(cls, value: str) -> str:
        return validate_iana_timezone(value)

    @field_validator("target_publish_at", "schedule_start_at", "schedule_end_at")
    @classmethod
    def _to_utc(cls, value: datetime | None) -> datetime | None:
        return normalize_utc(value)

    @model_validator(mode="after")
    def _validate_window(self) -> PipelineInitiateRequest:
        if (
            self.schedule_start_at is not None
            and self.schedule_end_at is not None
            and self.schedule_end_at < self.schedule_start_at
        ):
            raise ValueError("schedule_end_at cannot be earlier than schedule_start_at.")
        if self.schedule_end_at is not None and self.schedule_start_at is None:
            raise ValueError("schedule_start_at is required when schedule_end_at is provided.")
        return self


class PipelineVisionReviewCreateRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=200)
    instructions: str | None = None
    ai_review_enabled: bool = False
    recording_ids: list[int] | None = Field(default=None, min_length=1)
    scheduled_upload_at: datetime | None = None
    actor_type: ActorType = "human"
    actor_name: str | None = Field(default=None, max_length=120)

    @field_validator("scheduled_upload_at")
    @classmethod
    def _to_utc(cls, value: datetime | None) -> datetime | None:
        return normalize_utc(value)

    @model_validator(mode="after")
    def _validate_recordings(self) -> PipelineVisionReviewCreateRequest:
        if self.recording_ids is not None:
            seen: set[int] = set()
            for rid in self.recording_ids:
                if rid < 1:
                    raise ValueError("recording_ids must contain positive integers.")
                if rid in seen:
                    raise ValueError(f"Duplicate recording_id {rid} in recording_ids.")
                seen.add(rid)
        return self


class PipelinePublishRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    external_url: str = Field(..., min_length=1, max_length=1024)
    external_video_id: str = Field(..., min_length=1, max_length=128)
    published_at: datetime | None = None
    deliverable_id: int | None = Field(default=None, ge=1)
    notes: str | None = None
    actor_type: ActorType = "human"
    actor_name: str | None = Field(default=None, max_length=120)

    @field_validator("external_url")
    @classmethod
    def _check_url(cls, value: str) -> str:
        return validate_http_url(value)

    @field_validator("published_at")
    @classmethod
    def _to_utc(cls, value: datetime | None) -> datetime | None:
        return normalize_utc(value)


class PipelineRunViewResponse(BaseModel):
    """Unified read-only projection across CodeAcademy, GameCut, Vision Review, and Calendar."""

    content_piece: ContentPieceResponse
    production_run: ProductionRunResponse
    workflow: WorkflowInstanceResponse | None = None
    workflow_rollup_status: str
    primary_link: PipelineLinkResponse | None = None
    links: list[PipelineLinkResponse] = Field(default_factory=list)
    project: ProjectResponse | None = None
    deliverable: DeliverableResponse | None = None
    vision_review: VisionReviewSummaryResponse | None = None
    calendar_events: list[CalendarEventResponse] = Field(default_factory=list)
    can_publish: bool
    publish_blockers: list[str] = Field(default_factory=list)


class PipelineContentPieceViewResponse(BaseModel):
    """All orchestrated production runs for a single CodeAcademy ContentPiece."""

    content_piece: ContentPieceResponse
    runs: list[PipelineRunViewResponse] = Field(default_factory=list)
    total_runs: int


class PipelineAiPlanRequest(BaseModel):
    """Request body for queueing an AI-assisted editing plan job for a production run."""

    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    recording_id: int | None = Field(default=None, ge=1)
    stage_instance_id: int | None = Field(default=None, ge=1)
    vision_review_id: int | None = Field(default=None, ge=1)
    instructions: str | None = Field(default=None, max_length=2000)
    target_duration_seconds: int | None = Field(default=None, gt=0, le=86400)
    max_output_tokens: int | None = Field(default=None, ge=64, le=16384)
    job_key: str | None = Field(default=None, min_length=1, max_length=120)
    max_attempts: int = Field(default=3, ge=1, le=10)
    actor_type: ActorType = "human"
    actor_name: str | None = Field(default=None, max_length=120)


class PipelineAiPlanResponse(BaseModel):
    """Response returned when queueing (202) or replaying (200) an AI plan job."""

    run: PipelineRunViewResponse
    production_id: int
    job: ProductionJobResponse
    queued: bool
