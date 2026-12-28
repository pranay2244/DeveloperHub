from __future__ import annotations

from fastapi import APIRouter, Depends, Path, Query, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.codeacademy.schemas.common import PaginatedResponse
from app.modules.codeacademy.schemas.workflow import (
    WorkflowActivityEventResponse,
    WorkflowInstanceCreate,
    WorkflowInstanceResponse,
    WorkflowStageInstanceResponse,
    WorkflowStageInstanceUpdate,
)
from app.modules.codeacademy.services import workflow_service

router = APIRouter(tags=["codeacademy-workflows"])


@router.post(
    "/production-runs/{production_run_id}/workflow",
    response_model=WorkflowInstanceResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a workflow instance for a production run from a template",
)
def create_workflow_for_production_run(
    payload: WorkflowInstanceCreate,
    production_run_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowInstanceResponse:
    instance = workflow_service.create_workflow_for_production_run(
        db,
        production_run_id,
        payload.template_id,
    )
    return WorkflowInstanceResponse.model_validate(
        workflow_service.serialize_workflow_instance(instance)
    )


@router.get(
    "/production-runs/{production_run_id}/workflow",
    response_model=WorkflowInstanceResponse,
    summary="Retrieve the workflow instance for a production run",
)
def get_workflow_for_production_run(
    production_run_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowInstanceResponse:
    instance = workflow_service.get_workflow_for_production_run(db, production_run_id)
    return WorkflowInstanceResponse.model_validate(
        workflow_service.serialize_workflow_instance(instance)
    )


@router.get(
    "/workflows/{workflow_instance_id}",
    response_model=WorkflowInstanceResponse,
    summary="Retrieve a workflow instance",
)
def get_workflow_instance(
    workflow_instance_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowInstanceResponse:
    instance = workflow_service.get_workflow_instance(db, workflow_instance_id)
    return WorkflowInstanceResponse.model_validate(
        workflow_service.serialize_workflow_instance(instance)
    )


@router.get(
    "/workflows/{workflow_instance_id}/stages",
    response_model=list[WorkflowStageInstanceResponse],
    summary="List stage instances belonging to a workflow",
)
def list_stage_instances(
    workflow_instance_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> list[WorkflowStageInstanceResponse]:
    stages = workflow_service.list_stage_instances(db, workflow_instance_id)
    return [
        WorkflowStageInstanceResponse.model_validate(workflow_service.serialize_stage_instance(s))
        for s in stages
    ]


@router.get(
    "/workflows/{workflow_instance_id}/stages/{stage_instance_id}",
    response_model=WorkflowStageInstanceResponse,
    summary="Retrieve an individual workflow stage instance",
)
def get_stage_instance(
    workflow_instance_id: int = Path(..., ge=1),
    stage_instance_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowStageInstanceResponse:
    stage = workflow_service.get_stage_instance(db, workflow_instance_id, stage_instance_id)
    return WorkflowStageInstanceResponse.model_validate(
        workflow_service.serialize_stage_instance(stage)
    )


@router.patch(
    "/workflows/{workflow_instance_id}/stages/{stage_instance_id}",
    response_model=WorkflowStageInstanceResponse,
    summary="Update stage instance status and notes with transition and dependency validation",
)
def update_stage_instance(
    payload: WorkflowStageInstanceUpdate,
    workflow_instance_id: int = Path(..., ge=1),
    stage_instance_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowStageInstanceResponse:
    stage = workflow_service.update_stage_instance(
        db,
        workflow_instance_id,
        stage_instance_id,
        payload,
    )
    return WorkflowStageInstanceResponse.model_validate(
        workflow_service.serialize_stage_instance(stage)
    )


@router.get(
    "/workflows/{workflow_instance_id}/activity",
    response_model=PaginatedResponse[WorkflowActivityEventResponse],
    summary="List workflow activity events in chronological order",
)
def list_workflow_activity(
    workflow_instance_id: int = Path(..., ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[WorkflowActivityEventResponse]:
    items, total = workflow_service.list_workflow_activity(
        db,
        workflow_instance_id,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[WorkflowActivityEventResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )
