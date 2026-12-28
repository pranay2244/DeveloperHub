from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.modules.codeacademy.schemas.common import (
    ActorType,
    ContentType,
    ExecutionType,
    OrmSchema,
    StageInstanceStatus,
)


class WorkflowStageDependencyCreate(BaseModel):
    depends_on_stage_id: int = Field(..., ge=1)


class WorkflowStageDependencyResponse(OrmSchema):
    id: int
    stage_id: int
    depends_on_stage_id: int


class WorkflowStageCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    key: str = Field(..., min_length=1, max_length=80)
    name: str = Field(..., min_length=1, max_length=200)
    description: str | None = None
    position: int = Field(..., gt=0)
    execution_type: ExecutionType
    completion_criteria: str | None = None
    is_required: bool = True
    requires_approval: bool = False


class WorkflowStageTemplateSeed(WorkflowStageCreate):
    """Stage definition accepted when creating a WorkflowTemplate with initial stages."""

    depends_on_keys: list[str] = Field(default_factory=list)


class WorkflowStageUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    key: str | None = Field(default=None, min_length=1, max_length=80)
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    position: int | None = Field(default=None, gt=0)
    execution_type: ExecutionType | None = None
    completion_criteria: str | None = None
    is_required: bool | None = None
    requires_approval: bool | None = None


class WorkflowStageResponse(OrmSchema):
    id: int
    template_id: int
    key: str
    name: str
    description: str | None
    position: int
    execution_type: ExecutionType
    completion_criteria: str | None
    is_required: bool
    requires_approval: bool
    depends_on_stage_ids: list[int] = Field(default_factory=list)


class WorkflowTemplateCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(..., min_length=1, max_length=200)
    description: str | None = None
    content_type: ContentType
    version: int = Field(default=1, ge=1)
    is_active: bool = True
    stages: list[WorkflowStageTemplateSeed] = Field(default_factory=list)


class WorkflowTemplateUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    content_type: ContentType | None = None
    version: int | None = Field(default=None, ge=1)
    is_active: bool | None = None


class WorkflowTemplateResponse(OrmSchema):
    id: int
    name: str
    description: str | None
    content_type: ContentType
    version: int
    is_active: bool
    created_at: datetime
    updated_at: datetime
    stages: list[WorkflowStageResponse] = Field(default_factory=list)


class WorkflowInstanceCreate(BaseModel):
    template_id: int = Field(..., ge=1)


class WorkflowStageInstanceUpdate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    status: StageInstanceStatus | None = None
    notes: str | None = None
    actor_type: ActorType = "human"
    actor_name: str | None = Field(default=None, max_length=120)
    message: str | None = None


class WorkflowStageInstanceResponse(OrmSchema):
    id: int
    workflow_instance_id: int
    stage_key: str
    name: str
    description: str | None
    position: int
    execution_type: ExecutionType
    completion_criteria: str | None
    is_required: bool
    requires_approval: bool
    status: StageInstanceStatus
    notes: str | None
    created_at: datetime
    updated_at: datetime
    depends_on_stage_instance_ids: list[int] = Field(default_factory=list)


class WorkflowInstanceResponse(OrmSchema):
    id: int
    production_run_id: int
    template_id: int | None
    template_name: str
    template_version: int
    status: str
    created_at: datetime
    updated_at: datetime
    stage_instances: list[WorkflowStageInstanceResponse] = Field(default_factory=list)


class WorkflowActivityEventResponse(OrmSchema):
    id: int
    workflow_instance_id: int
    stage_instance_id: int | None
    event_type: str
    actor_type: ActorType
    actor_name: str | None
    message: str
    created_at: datetime
