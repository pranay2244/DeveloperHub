from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.analysis import (
    AnalysisPlanResponse,
    ProjectAnalysisResponse,
)
from app.modules.gamecut.schemas.channel_assets import ChannelAssetResponse
from app.modules.gamecut.schemas.common import PaginatedResponse, ProjectStatus, SortDirection
from app.modules.gamecut.schemas.projects import (
    DeliverableResponse,
    ProjectCreate,
    ProjectDeliverableCreate,
    ProjectRecordingAttach,
    ProjectRecordingResponse,
    ProjectResponse,
    ProjectUpdate,
)
from app.modules.gamecut.services import analysis_service, channel_asset_service, project_service

router = APIRouter(prefix="/projects", tags=["gamecut-projects"])


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED, summary="Create a project")
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)) -> ProjectResponse:
    return ProjectResponse.model_validate(project_service.create_project(db, payload))


@router.get("", response_model=PaginatedResponse[ProjectResponse], summary="List projects")
def list_projects(
    game_id: int | None = Query(default=None, ge=1),
    status_filter: ProjectStatus | None = Query(default=None, alias="status"),
    exclude_status: ProjectStatus | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: SortDirection = Query(default="desc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[ProjectResponse]:
    items, total = project_service.list_projects(
        db,
        game_id=game_id,
        status=status_filter,
        exclude_status=exclude_status,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[ProjectResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{project_id}", response_model=ProjectResponse, summary="Retrieve a project")
def get_project(project_id: int, db: Session = Depends(get_db)) -> ProjectResponse:
    return ProjectResponse.model_validate(project_service.get_project(db, project_id))


@router.patch("/{project_id}", response_model=ProjectResponse, summary="Update a project")
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    db: Session = Depends(get_db),
) -> ProjectResponse:
    return ProjectResponse.model_validate(project_service.update_project(db, project_id, payload))


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a project")
def delete_project(project_id: int, db: Session = Depends(get_db)) -> Response:
    project_service.delete_project(db, project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{project_id}/recordings",
    response_model=ProjectRecordingResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Associate a recording with a project",
)
def attach_recording(
    project_id: int,
    payload: ProjectRecordingAttach,
    db: Session = Depends(get_db),
) -> ProjectRecordingResponse:
    return ProjectRecordingResponse.model_validate(
        project_service.attach_recording_to_project(db, project_id, payload)
    )


@router.get(
    "/{project_id}/recordings",
    response_model=list[ProjectRecordingResponse],
    summary="List recordings associated with a project",
)
def list_project_recordings(
    project_id: int,
    db: Session = Depends(get_db),
) -> list[ProjectRecordingResponse]:
    items = project_service.list_project_recordings(db, project_id)
    return [ProjectRecordingResponse.model_validate(item) for item in items]


@router.delete(
    "/{project_id}/recordings/{recording_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Disassociate a recording from a project",
)
def detach_recording(
    project_id: int,
    recording_id: int,
    db: Session = Depends(get_db),
) -> Response:
    project_service.detach_recording_from_project(db, project_id, recording_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/{project_id}/deliverables",
    response_model=list[DeliverableResponse],
    summary="List deliverables belonging to a project",
)
def list_project_deliverables(
    project_id: int,
    db: Session = Depends(get_db),
) -> list[DeliverableResponse]:
    items = project_service.list_project_deliverables(db, project_id)
    return [DeliverableResponse.model_validate(item) for item in items]


@router.post(
    "/{project_id}/deliverables",
    response_model=DeliverableResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a deliverable under a project",
)
def create_project_deliverable(
    project_id: int,
    payload: ProjectDeliverableCreate,
    db: Session = Depends(get_db),
) -> DeliverableResponse:
    return DeliverableResponse.model_validate(
        project_service.create_project_deliverable(db, project_id, payload)
    )


@router.get(
    "/{project_id}/channel-assets",
    response_model=list[ChannelAssetResponse],
    summary="List channel assets belonging to a project",
)
def list_project_channel_assets(
    project_id: int,
    db: Session = Depends(get_db),
) -> list[ChannelAssetResponse]:
    items = channel_asset_service.list_project_channel_assets(db, project_id)
    return [ChannelAssetResponse.model_validate(item) for item in items]


@router.get(
    "/{project_id}/analysis-plans",
    response_model=list[AnalysisPlanResponse],
    summary="List analysis plans belonging to a project",
)
def list_project_analysis_plans(
    project_id: int,
    db: Session = Depends(get_db),
) -> list[AnalysisPlanResponse]:
    items = analysis_service.list_project_analysis_plans(db, project_id)
    return [AnalysisPlanResponse.model_validate(item) for item in items]


@router.get(
    "/{project_id}/analysis",
    response_model=ProjectAnalysisResponse,
    summary="Retrieve aggregated analysis records associated with a project",
)
def get_project_analysis(
    project_id: int,
    db: Session = Depends(get_db),
) -> ProjectAnalysisResponse:
    return ProjectAnalysisResponse.model_validate(
        analysis_service.get_project_analysis(db, project_id)
    )
