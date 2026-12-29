from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import Field, field_validator, model_validator

from app.modules.gamecut.schemas.common import (
    AnalysisPlanMode,
    AnalysisPlanStatus,
    EvidenceType,
    GameplayEventDecision,
    OrmSchema,
    VisualSamplingStrategy,
    validate_safe_file_path,
    validate_sha256_hex,
)


def _validate_time_range(start_seconds: float | None, end_seconds: float | None) -> None:
    if start_seconds is not None and end_seconds is not None and end_seconds < start_seconds:
        raise ValueError("end_seconds cannot be earlier than start_seconds.")


# --- Analysis Plans ---


class AnalysisPlanCreate(OrmSchema):
    project_id: int | None = Field(default=None, ge=1)
    recording_id: int = Field(..., ge=1)
    version: int | None = Field(default=None, ge=1)
    title: str = Field(..., min_length=1, max_length=200)
    mode: AnalysisPlanMode = "manual"
    status: AnalysisPlanStatus = "draft"
    schema_version: str = Field(default="1.0", min_length=1, max_length=32)
    instructions_text: str | None = None
    source_annotation_sha256: str | None = Field(default=None, max_length=64)
    target_duration_seconds: int | None = Field(default=None, gt=0)
    model_name: str | None = Field(default=None, max_length=120)
    plan_json: dict[str, Any] | None = None
    approved_at: datetime | None = None

    @field_validator("source_annotation_sha256")
    @classmethod
    def _validate_sha256(cls, value: str | None) -> str | None:
        return validate_sha256_hex(value)


class AnalysisPlanUpdate(OrmSchema):
    project_id: int | None = Field(default=None, ge=1)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    mode: AnalysisPlanMode | None = None
    status: AnalysisPlanStatus | None = None
    schema_version: str | None = Field(default=None, min_length=1, max_length=32)
    instructions_text: str | None = None
    source_annotation_sha256: str | None = Field(default=None, max_length=64)
    target_duration_seconds: int | None = Field(default=None, gt=0)
    model_name: str | None = Field(default=None, max_length=120)
    plan_json: dict[str, Any] | None = None
    approved_at: datetime | None = None

    @field_validator("source_annotation_sha256")
    @classmethod
    def _validate_sha256(cls, value: str | None) -> str | None:
        return validate_sha256_hex(value)


class AnalysisPlanResponse(OrmSchema):
    id: int
    project_id: int | None
    recording_id: int
    version: int
    title: str
    mode: AnalysisPlanMode
    status: AnalysisPlanStatus
    schema_version: str
    instructions_text: str | None
    source_annotation_sha256: str | None
    target_duration_seconds: int | None
    model_name: str | None
    plan_json: dict[str, Any] | None
    approved_at: datetime | None
    created_at: datetime
    updated_at: datetime


# --- Transcriptions ---


class TranscriptionCreate(OrmSchema):
    recording_id: int = Field(..., ge=1)
    analysis_plan_id: int | None = Field(default=None, ge=1)
    segment_index: int = Field(default=0, ge=0)
    language: str = Field(default="en", min_length=1, max_length=16)
    speaker: str | None = Field(default=None, max_length=100)
    start_seconds: float = Field(..., ge=0)
    end_seconds: float = Field(..., ge=0)
    text: str = Field(..., min_length=1)
    confidence: float | None = Field(default=None, ge=0, le=1)
    provider: str | None = Field(default=None, max_length=64)
    model_name: str | None = Field(default=None, max_length=120)
    words_json: list[dict[str, Any]] | None = None

    @model_validator(mode="after")
    def _check_window(self) -> TranscriptionCreate:
        _validate_time_range(self.start_seconds, self.end_seconds)
        return self


class TranscriptionUpdate(OrmSchema):
    analysis_plan_id: int | None = Field(default=None, ge=1)
    segment_index: int | None = Field(default=None, ge=0)
    language: str | None = Field(default=None, min_length=1, max_length=16)
    speaker: str | None = Field(default=None, max_length=100)
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)
    text: str | None = Field(default=None, min_length=1)
    confidence: float | None = Field(default=None, ge=0, le=1)
    provider: str | None = Field(default=None, max_length=64)
    model_name: str | None = Field(default=None, max_length=120)
    words_json: list[dict[str, Any]] | None = None

    @model_validator(mode="after")
    def _check_window(self) -> TranscriptionUpdate:
        _validate_time_range(self.start_seconds, self.end_seconds)
        return self


class TranscriptionResponse(OrmSchema):
    id: int
    recording_id: int
    analysis_plan_id: int | None
    segment_index: int
    language: str
    speaker: str | None
    start_seconds: float
    end_seconds: float
    text: str
    confidence: float | None
    provider: str | None
    model_name: str | None
    words_json: list[dict[str, Any]] | None
    created_at: datetime
    updated_at: datetime


# --- Evidence ---


class EvidenceCreate(OrmSchema):
    recording_id: int = Field(..., ge=1)
    analysis_plan_id: int | None = Field(default=None, ge=1)
    evidence_type: EvidenceType
    start_seconds: float = Field(..., ge=0)
    end_seconds: float = Field(..., ge=0)
    confidence: float | None = Field(default=None, ge=0, le=1)
    score: float | None = None
    source: str = Field(default="analyzer", min_length=1, max_length=64)
    summary: str = Field(..., min_length=1)
    payload_json: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _check_window(self) -> EvidenceCreate:
        _validate_time_range(self.start_seconds, self.end_seconds)
        return self


class EvidenceUpdate(OrmSchema):
    analysis_plan_id: int | None = Field(default=None, ge=1)
    evidence_type: EvidenceType | None = None
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)
    confidence: float | None = Field(default=None, ge=0, le=1)
    score: float | None = None
    source: str | None = Field(default=None, min_length=1, max_length=64)
    summary: str | None = Field(default=None, min_length=1)
    payload_json: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _check_window(self) -> EvidenceUpdate:
        _validate_time_range(self.start_seconds, self.end_seconds)
        return self


class EvidenceResponse(OrmSchema):
    id: int
    recording_id: int
    analysis_plan_id: int | None
    evidence_type: EvidenceType
    start_seconds: float
    end_seconds: float
    confidence: float | None
    score: float | None
    source: str
    summary: str
    payload_json: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime


# --- Gameplay Events ---


class GameplayEventCreate(OrmSchema):
    recording_id: int = Field(..., ge=1)
    analysis_plan_id: int | None = Field(default=None, ge=1)
    evidence_id: int | None = Field(default=None, ge=1)
    event_type: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=200)
    start_seconds: float = Field(..., ge=0)
    end_seconds: float = Field(..., ge=0)
    severity_score: float | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    decision: GameplayEventDecision = "candidate"
    source: str = Field(default="detector", min_length=1, max_length=64)
    notes: str | None = None
    metadata_json: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _check_window(self) -> GameplayEventCreate:
        _validate_time_range(self.start_seconds, self.end_seconds)
        return self


class GameplayEventUpdate(OrmSchema):
    analysis_plan_id: int | None = Field(default=None, ge=1)
    evidence_id: int | None = Field(default=None, ge=1)
    event_type: str | None = Field(default=None, min_length=1, max_length=64)
    label: str | None = Field(default=None, min_length=1, max_length=200)
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)
    severity_score: float | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)
    decision: GameplayEventDecision | None = None
    source: str | None = Field(default=None, min_length=1, max_length=64)
    notes: str | None = None
    metadata_json: dict[str, Any] | None = None

    @model_validator(mode="after")
    def _check_window(self) -> GameplayEventUpdate:
        _validate_time_range(self.start_seconds, self.end_seconds)
        return self


class GameplayEventResponse(OrmSchema):
    id: int
    recording_id: int
    analysis_plan_id: int | None
    evidence_id: int | None
    event_type: str
    label: str
    start_seconds: float
    end_seconds: float
    severity_score: float | None
    confidence: float | None
    decision: GameplayEventDecision
    source: str
    notes: str | None
    metadata_json: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime


# --- Visual Samplings ---


class VisualSamplingCreate(OrmSchema):
    recording_id: int = Field(..., ge=1)
    analysis_plan_id: int | None = Field(default=None, ge=1)
    strategy: VisualSamplingStrategy = "uniform"
    frame_index: int | None = Field(default=None, ge=0)
    timestamp_seconds: float = Field(..., ge=0)
    image_path: str | None = Field(default=None, max_length=1024)
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    sha256: str | None = Field(default=None, max_length=64)
    brightness_score: float | None = None
    motion_score: float | None = None
    scene_change_score: float | None = None
    caption: str | None = None
    metadata_json: dict[str, Any] | None = None

    @field_validator("image_path")
    @classmethod
    def _validate_image_path(cls, value: str | None) -> str | None:
        return validate_safe_file_path(value)

    @field_validator("sha256")
    @classmethod
    def _validate_sha256(cls, value: str | None) -> str | None:
        return validate_sha256_hex(value)


class VisualSamplingUpdate(OrmSchema):
    analysis_plan_id: int | None = Field(default=None, ge=1)
    strategy: VisualSamplingStrategy | None = None
    frame_index: int | None = Field(default=None, ge=0)
    timestamp_seconds: float | None = Field(default=None, ge=0)
    image_path: str | None = Field(default=None, max_length=1024)
    width: int | None = Field(default=None, gt=0)
    height: int | None = Field(default=None, gt=0)
    sha256: str | None = Field(default=None, max_length=64)
    brightness_score: float | None = None
    motion_score: float | None = None
    scene_change_score: float | None = None
    caption: str | None = None
    metadata_json: dict[str, Any] | None = None

    @field_validator("image_path")
    @classmethod
    def _validate_image_path(cls, value: str | None) -> str | None:
        return validate_safe_file_path(value)

    @field_validator("sha256")
    @classmethod
    def _validate_sha256(cls, value: str | None) -> str | None:
        return validate_sha256_hex(value)


class VisualSamplingResponse(OrmSchema):
    id: int
    recording_id: int
    analysis_plan_id: int | None
    strategy: VisualSamplingStrategy
    frame_index: int | None
    timestamp_seconds: float
    image_path: str | None
    width: int | None
    height: int | None
    sha256: str | None
    brightness_score: float | None
    motion_score: float | None
    scene_change_score: float | None
    caption: str | None
    metadata_json: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime


# --- Aggregated Analysis Read Projections ---


class AnalysisPlanResultsResponse(OrmSchema):
    analysis_plan: AnalysisPlanResponse
    transcriptions: list[TranscriptionResponse] = Field(default_factory=list)
    evidence_items: list[EvidenceResponse] = Field(default_factory=list)
    gameplay_events: list[GameplayEventResponse] = Field(default_factory=list)
    visual_samplings: list[VisualSamplingResponse] = Field(default_factory=list)


class RecordingAnalysisResponse(OrmSchema):
    recording_id: int
    analysis_plans: list[AnalysisPlanResponse] = Field(default_factory=list)
    transcriptions: list[TranscriptionResponse] = Field(default_factory=list)
    evidence_items: list[EvidenceResponse] = Field(default_factory=list)
    gameplay_events: list[GameplayEventResponse] = Field(default_factory=list)
    visual_samplings: list[VisualSamplingResponse] = Field(default_factory=list)


class ProjectAnalysisResponse(OrmSchema):
    project_id: int
    analysis_plans: list[AnalysisPlanResponse] = Field(default_factory=list)
    transcriptions: list[TranscriptionResponse] = Field(default_factory=list)
    evidence_items: list[EvidenceResponse] = Field(default_factory=list)
    gameplay_events: list[GameplayEventResponse] = Field(default_factory=list)
    visual_samplings: list[VisualSamplingResponse] = Field(default_factory=list)


class ProductionAnalysisResponse(OrmSchema):
    production_id: int
    project_id: int
    deliverable_id: int | None
    analysis_plan: AnalysisPlanResponse | None
    transcriptions: list[TranscriptionResponse] = Field(default_factory=list)
    evidence_items: list[EvidenceResponse] = Field(default_factory=list)
    gameplay_events: list[GameplayEventResponse] = Field(default_factory=list)
    visual_samplings: list[VisualSamplingResponse] = Field(default_factory=list)
