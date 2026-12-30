from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_validator

from app.modules.gamecut.schemas.catalog import RecordingSummaryResponse
from app.modules.gamecut.schemas.common import OrmSchema

ReviewAiAnalysisStatus = Literal["disabled", "queued", "running", "completed", "failed"]
ReviewLifecycleStatus = Literal[
    "draft",
    "queued_for_ai",
    "manual_review",
    "in_review",
    "approved",
    "rendering",
    "rendered",
    "failed",
    "archived",
]
ReviewRenderStatus = Literal["not_started", "queued", "rendering", "completed", "failed"]
ProposedEditSource = Literal["manual", "ai_proposal", "ai_alternative"]
ProposedEditAction = Literal["keep", "trim", "remove", "cut", "highlight", "reorder", "custom"]
ProposedEditApprovalStatus = Literal["pending", "approved", "rejected"]
EditPlanRevisionSource = Literal["manual", "ai_proposal", "approval_update"]


class VisionReviewRecordingResponse(OrmSchema):
    id: int
    review_id: int
    recording_id: int
    sort_order: int
    created_at: datetime
    recording: RecordingSummaryResponse


class VisionReviewProposedEditCreate(OrmSchema):
    recording_id: int | None = Field(default=None, ge=1)
    candidate_id: int | None = Field(default=None, ge=1)
    source: ProposedEditSource = "manual"
    action: ProposedEditAction = "keep"
    title: str = Field(..., min_length=1, max_length=200)
    rationale: str | None = None
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)
    alternative_group_key: str | None = Field(default=None, max_length=80)
    is_selected_alternative: bool = False
    sort_order: int = Field(default=0, ge=0)
    metadata_json: dict[str, Any] | None = None
    expected_sha256: str | None = None

    @model_validator(mode="after")
    def _validate_range(self) -> VisionReviewProposedEditCreate:
        if (
            self.start_seconds is not None
            and self.end_seconds is not None
            and self.end_seconds < self.start_seconds
        ):
            raise ValueError("end_seconds must be greater than or equal to start_seconds.")
        return self


class VisionReviewProposedEditUpdate(OrmSchema):
    recording_id: int | None = Field(default=None, ge=1)
    action: ProposedEditAction | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    rationale: str | None = None
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)
    approval_status: ProposedEditApprovalStatus | None = None
    alternative_group_key: str | None = Field(default=None, max_length=80)
    is_selected_alternative: bool | None = None
    sort_order: int | None = Field(default=None, ge=0)
    metadata_json: dict[str, Any] | None = None
    expected_sha256: str | None = None


class VisionReviewProposedEditResponse(OrmSchema):
    id: int
    review_id: int
    recording_id: int | None
    candidate_id: int | None
    source: ProposedEditSource
    action: ProposedEditAction
    title: str
    rationale: str | None
    start_seconds: float | None
    end_seconds: float | None
    approval_status: ProposedEditApprovalStatus
    alternative_group_key: str | None
    is_selected_alternative: bool
    sort_order: int
    metadata_json: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime


class VisionReviewEditSummary(BaseModel):
    total: int
    pending: int
    approved: int
    rejected: int
    approval_progress_pct: int


class VisionReviewEditPlanRevisionCreate(OrmSchema):
    expected_sha256: str | None = None
    source: EditPlanRevisionSource = "manual"
    summary_note: str | None = Field(default=None, max_length=1000)


class VisionReviewEditPlanRevisionResponse(OrmSchema):
    id: int
    review_id: int
    revision_number: int
    sha256: str
    parent_sha256: str | None
    source: EditPlanRevisionSource
    lifecycle_status: ReviewLifecycleStatus
    instructions_snapshot: str | None
    plan_json: dict[str, Any]
    summary_note: str | None
    created_at: datetime


class VisionReviewCreate(OrmSchema):
    name: str = Field(..., min_length=1, max_length=200)
    recording_ids: list[int] = Field(..., min_length=1)
    ai_review_enabled: bool = False
    instructions: str | None = None
    project_id: int | None = Field(default=None, ge=1)
    deliverable_id: int | None = Field(default=None, ge=1)
    scheduled_upload_at: datetime | None = None

    @model_validator(mode="after")
    def _validate_recordings(self) -> VisionReviewCreate:
        cleaned_name = self.name.strip()
        if not cleaned_name:
            raise ValueError("Review name is required.")
        seen: set[int] = set()
        for rid in self.recording_ids:
            if rid < 1:
                raise ValueError("recording_ids must contain positive integers.")
            if rid in seen:
                raise ValueError(f"Duplicate recording_id {rid} in recording_ids.")
            seen.add(rid)
        return self


class VisionReviewUpdate(OrmSchema):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    instructions: str | None = None
    ai_review_enabled: bool | None = None
    lifecycle_status: ReviewLifecycleStatus | None = None
    project_id: int | None = Field(default=None, ge=1)
    deliverable_id: int | None = Field(default=None, ge=1)
    scheduled_upload_at: datetime | None = None
    recording_ids: list[int] | None = None

    @model_validator(mode="after")
    def _validate_recordings(self) -> VisionReviewUpdate:
        if self.recording_ids is not None:
            if len(self.recording_ids) == 0:
                raise ValueError("A Review must include at least one source recording.")
            seen: set[int] = set()
            for rid in self.recording_ids:
                if rid < 1:
                    raise ValueError("recording_ids must contain positive integers.")
                if rid in seen:
                    raise ValueError(f"Duplicate recording_id {rid} in recording_ids.")
                seen.add(rid)
        return self


class VisionReviewSummaryResponse(BaseModel):
    id: int
    name: str
    instructions: str | None
    ai_review_enabled: bool
    ai_analysis_status: ReviewAiAnalysisStatus
    ai_analysis_error: str | None
    lifecycle_status: ReviewLifecycleStatus
    project_id: int | None
    deliverable_id: int | None
    production_id: int | None
    render_status: ReviewRenderStatus
    render_output_path: str | None
    scheduled_upload_at: datetime | None
    current_revision_number: int
    current_revision_sha256: str | None
    recording_count: int
    proposed_edit_count: int
    approved_edit_count: int
    rejected_edit_count: int
    pending_edit_count: int
    approval_progress_pct: int
    created_at: datetime
    updated_at: datetime


class VisionReviewDetailResponse(VisionReviewSummaryResponse):
    recordings: list[VisionReviewRecordingResponse]
    proposed_edits: list[VisionReviewProposedEditResponse]
    edit_summary: VisionReviewEditSummary
