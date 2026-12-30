from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.modules.codeacademy.models.common import normalize_utc
from app.modules.codeacademy.schemas.common import ContentPieceStatus, ContentType, OrmSchema


class TopicCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = None
    status: str = Field(default="active", min_length=1, max_length=32)


class TopicUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    status: str | None = Field(default=None, min_length=1, max_length=32)


class TopicResponse(OrmSchema):
    id: int
    title: str
    description: str | None
    status: str
    created_at: datetime
    updated_at: datetime


class ContentPieceCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    topic_id: int = Field(..., ge=1)
    title: str = Field(..., min_length=1, max_length=200)
    description: str | None = None
    content_type: ContentType
    target_duration_seconds: int | None = Field(default=None, gt=0)
    status: ContentPieceStatus = "idea"


class ContentPieceUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    topic_id: int | None = Field(default=None, ge=1)
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    content_type: ContentType | None = None
    target_duration_seconds: int | None = Field(default=None, gt=0)
    status: ContentPieceStatus | None = None


class ContentPieceResponse(OrmSchema):
    id: int
    topic_id: int
    title: str
    description: str | None
    content_type: ContentType
    target_duration_seconds: int | None
    status: ContentPieceStatus
    created_at: datetime
    updated_at: datetime


class ProductionRunCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    run_number: int | None = Field(default=None, ge=1)
    status: str = Field(default="pending", min_length=1, max_length=32)
    notes: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None

    @model_validator(mode="after")
    def _validate_timestamps(self) -> ProductionRunCreate:
        started_utc = normalize_utc(self.started_at)
        completed_utc = normalize_utc(self.completed_at)
        if started_utc is not None and completed_utc is not None:
            if completed_utc < started_utc:
                raise ValueError("completed_at cannot be earlier than started_at.")
        return self


class ProductionRunUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    status: str | None = Field(default=None, min_length=1, max_length=32)
    notes: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None


class ProductionRunResponse(OrmSchema):
    id: int
    content_piece_id: int
    status: str
    run_number: int
    notes: str | None
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime
