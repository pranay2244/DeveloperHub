from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from app.modules.gamecut.schemas.catalog import RecordingSummaryResponse
from app.modules.gamecut.schemas.common import OrmSchema

VisionReviewStatus = Literal["pending", "in_review", "approved", "rejected", "needs_revision"]
VisionReviewDecision = Literal["candidate", "keep", "trim", "remove"]
SegmentAction = Literal["keep", "trim", "remove"]
TimestampMode = Literal["source", "clip"]
MediaAssetKind = Literal["clip", "thumbnail"]


class AnnotationSegment(OrmSchema):
    segment_id: str = Field(..., min_length=1, max_length=64)
    action: SegmentAction = "keep"
    label: str = Field(default="", max_length=200)
    start_seconds: float = Field(..., ge=0)
    end_seconds: float = Field(..., ge=0)
    notes: str | None = None

    @model_validator(mode="after")
    def _validate_range(self) -> AnnotationSegment:
        if self.end_seconds < self.start_seconds:
            raise ValueError("end_seconds must be greater than or equal to start_seconds.")
        return self


class VisionReviewCandidateCreate(OrmSchema):
    candidate_key: str = Field(..., min_length=1, max_length=80)
    recording_id: int = Field(..., ge=1)
    project_id: int | None = Field(default=None, ge=1)
    deliverable_id: int | None = Field(default=None, ge=1)
    gameplay_event_id: int | None = Field(default=None, ge=1)
    title: str = Field(..., min_length=1, max_length=200)
    summary: str | None = None
    review_status: VisionReviewStatus = "pending"
    decision: VisionReviewDecision = "candidate"
    source_start_seconds: float | None = Field(default=None, ge=0)
    source_end_seconds: float | None = Field(default=None, ge=0)
    review_clip_rel_path: str | None = Field(default=None, max_length=1024)
    thumbnail_rel_path: str | None = Field(default=None, max_length=1024)

    @model_validator(mode="after")
    def _validate_window(self) -> VisionReviewCandidateCreate:
        if (
            self.source_start_seconds is not None
            and self.source_end_seconds is not None
            and self.source_end_seconds < self.source_start_seconds
        ):
            raise ValueError("source_end_seconds must be greater than or equal to source_start_seconds.")
        return self


class LinkedProjectSummary(OrmSchema):
    id: int
    name: str
    status: str


class LinkedDeliverableSummary(OrmSchema):
    id: int
    project_id: int
    title: str
    deliverable_type: str
    lifecycle: str


class VisionReviewCandidateResponse(OrmSchema):
    id: int
    candidate_key: str
    recording_id: int
    project_id: int | None
    deliverable_id: int | None
    gameplay_event_id: int | None
    title: str
    summary: str | None
    review_status: VisionReviewStatus
    decision: VisionReviewDecision
    source_start_seconds: float | None
    source_end_seconds: float | None
    review_clip_rel_path: str | None
    thumbnail_rel_path: str | None
    current_revision_number: int
    current_sha256: str | None
    annotation_rel_path: str | None
    recording: RecordingSummaryResponse | None = None
    project: LinkedProjectSummary | None = None
    deliverable: LinkedDeliverableSummary | None = None
    created_at: datetime
    updated_at: datetime


class AnnotationSaveRequest(OrmSchema):
    expected_sha256: str | None = None
    review_status: VisionReviewStatus = "in_review"
    decision: VisionReviewDecision = "candidate"
    timestamp_mode: TimestampMode = "source"
    summary_note: str | None = Field(default=None, max_length=1000)
    notes: str | None = None
    labels: list[str] = Field(default_factory=list)
    segments: list[AnnotationSegment] = Field(default_factory=list)


class AnnotationContractSaveRequest(AnnotationSaveRequest):
    candidate_key: str = Field(..., min_length=1, max_length=80)


class CandidateReopenRequest(OrmSchema):
    expected_sha256: str | None = None
    summary_note: str | None = Field(default=None, max_length=1000)


class AnnotationStateResponse(BaseModel):
    candidate_key: str
    recording_id: int
    revision_number: int
    sha256: str | None
    review_status: VisionReviewStatus
    decision: VisionReviewDecision
    annotation: dict[str, Any] | None
    annotation_rel_path: str | None
    persisted: bool


class AnnotationSaveResponse(BaseModel):
    candidate_key: str
    recording_id: int
    revision_number: int
    sha256: str
    parent_sha256: str | None
    review_status: VisionReviewStatus
    decision: VisionReviewDecision
    backup_rel_path: str | None
    snapshot_rel_path: str | None
    annotation: dict[str, Any]
    saved_at: datetime


class VisionReviewRevisionResponse(OrmSchema):
    id: int
    candidate_id: int
    revision_number: int
    sha256: str
    parent_sha256: str | None
    review_status: VisionReviewStatus
    decision: VisionReviewDecision
    timestamp_mode: TimestampMode
    annotation_json: dict[str, Any]
    snapshot_rel_path: str | None
    backup_rel_path: str | None
    summary_note: str | None
    created_at: datetime


class VisionReviewStateResponse(BaseModel):
    candidates: list[VisionReviewCandidateResponse]
    recordings: list[RecordingSummaryResponse]
    status_counts: dict[str, int]
    total_candidates: int
    media_roots_configured: int
