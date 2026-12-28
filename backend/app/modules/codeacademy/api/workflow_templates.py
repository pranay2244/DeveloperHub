from __future__ import annotations

from fastapi import APIRouter, Depends, Path, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.codeacademy.schemas.common import ContentType, PaginatedResponse
from app.modules.codeacademy.schemas.workflow import (
    WorkflowStageCreate,
    WorkflowStageDependencyCreate,
    WorkflowStageDependencyResponse,
    WorkflowStageResponse,
    WorkflowStageUpdate,
    WorkflowTemplateCreate,
    WorkflowTemplateResponse,
    WorkflowTemplateUpdate,
)
from app.modules.codeacademy.services import workflow_service

router = APIRouter(prefix="/workflow-templates", tags=["codeacademy-workflow-templates"])


@router.post(
    "",
    response_model=WorkflowTemplateResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a workflow template",
)
def create_workflow_template(
    payload: WorkflowTemplateCreate,
    db: Session = Depends(get_db),
) -> WorkflowTemplateResponse:
    template = workflow_service.create_workflow_template(db, payload)
    return WorkflowTemplateResponse.model_validate(workflow_service.serialize_template(template))


@router.get(
    "",
    response_model=PaginatedResponse[WorkflowTemplateResponse],
    summary="List workflow templates",
)
def list_workflow_templates(
    content_type: ContentType | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    search: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[WorkflowTemplateResponse]:
    items, total = workflow_service.list_workflow_templates(
        db,
        content_type=content_type,
        is_active=is_active,
        search=search,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[
            WorkflowTemplateResponse.model_validate(workflow_service.serialize_template(item))
            for item in items
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{template_id}",
    response_model=WorkflowTemplateResponse,
    summary="Retrieve a workflow template with stages and dependencies",
)
def get_workflow_template(
    template_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowTemplateResponse:
    template = workflow_service.get_workflow_template(db, template_id)
    return WorkflowTemplateResponse.model_validate(workflow_service.serialize_template(template))


@router.patch(
    "/{template_id}",
    response_model=WorkflowTemplateResponse,
    summary="Update a workflow template",
)
def update_workflow_template(
    payload: WorkflowTemplateUpdate,
    template_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowTemplateResponse:
    template = workflow_service.update_workflow_template(db, template_id, payload)
    return WorkflowTemplateResponse.model_validate(workflow_service.serialize_template(template))


@router.delete(
    "/{template_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a workflow template",
)
def delete_workflow_template(
    template_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> Response:
    workflow_service.delete_workflow_template(db, template_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{template_id}/stages",
    response_model=WorkflowStageResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a stage to a workflow template",
)
def create_template_stage(
    payload: WorkflowStageCreate,
    template_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowStageResponse:
    stage = workflow_service.create_template_stage(db, template_id, payload)
    return WorkflowStageResponse.model_validate(workflow_service.serialize_stage(stage))


@router.get(
    "/{template_id}/stages",
    response_model=list[WorkflowStageResponse],
    summary="List stages belonging to a workflow template",
)
def list_template_stages(
    template_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> list[WorkflowStageResponse]:
    stages = workflow_service.list_template_stages(db, template_id)
    return [WorkflowStageResponse.model_validate(workflow_service.serialize_stage(s)) for s in stages]


@router.patch(
    "/{template_id}/stages/{stage_id}",
    response_model=WorkflowStageResponse,
    summary="Update a workflow template stage",
)
def update_template_stage(
    payload: WorkflowStageUpdate,
    template_id: int = Path(..., ge=1),
    stage_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowStageResponse:
    stage = workflow_service.update_template_stage(db, template_id, stage_id, payload)
    return WorkflowStageResponse.model_validate(workflow_service.serialize_stage(stage))


@router.delete(
    "/{template_id}/stages/{stage_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a workflow template stage",
)
def delete_template_stage(
    template_id: int = Path(..., ge=1),
    stage_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> Response:
    workflow_service.delete_template_stage(db, template_id, stage_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{template_id}/stages/{stage_id}/dependencies",
    response_model=WorkflowStageDependencyResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a prerequisite dependency to a template stage",
)
def add_stage_dependency(
    payload: WorkflowStageDependencyCreate,
    template_id: int = Path(..., ge=1),
    stage_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> WorkflowStageDependencyResponse:
    dep = workflow_service.add_stage_dependency(
        db,
        template_id,
        stage_id,
        payload.depends_on_stage_id,
    )
    return WorkflowStageDependencyResponse.model_validate(dep)


@router.delete(
    "/{template_id}/stages/{stage_id}/dependencies/{depends_on_stage_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a prerequisite dependency from a template stage",
)
def remove_stage_dependency(
    template_id: int = Path(..., ge=1),
    stage_id: int = Path(..., ge=1),
    depends_on_stage_id: int = Path(..., ge=1),
    db: Session = Depends(get_db),
) -> Response:
    workflow_service.remove_stage_dependency(db, template_id, stage_id, depends_on_stage_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
