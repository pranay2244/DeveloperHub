from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.common import (
    DeliverableLifecycle,
    DeliverableType,
    PaginatedResponse,
    SortDirection,
)
from app.modules.gamecut.schemas.projects import (
    DeliverableCreate,
    DeliverableHistoryEntryResponse,
    DeliverableResponse,
    DeliverableUpdate,
)
from app.modules.gamecut.services import project_service

router = APIRouter(prefix="/deliverables", tags=["gamecut-deliverables"])


@router.post(
    "",
    response_model=DeliverableResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a deliverable",
)
def create_deliverable(
    payload: DeliverableCreate,
    db: Session = Depends(get_db),
) -> DeliverableResponse:
    return DeliverableResponse.model_validate(project_service.create_deliverable(db, payload))


@router.get("", response_model=PaginatedResponse[DeliverableResponse], summary="List deliverables")
def list_deliverables(
    project_id: int | None = Query(default=None, ge=1),
    deliverable_type: DeliverableType | None = Query(default=None),
    lifecycle: DeliverableLifecycle | None = Query(default=None),
    platform: str | None = Query(default=None),
    review_done: bool | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="sort_order"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[DeliverableResponse]:
    items, total = project_service.list_deliverables(
        db,
        project_id=project_id,
        deliverable_type=deliverable_type,
        lifecycle=lifecycle,
        platform=platform,
        review_done=review_done,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[DeliverableResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{deliverable_id}", response_model=DeliverableResponse, summary="Retrieve a deliverable")
def get_deliverable(deliverable_id: int, db: Session = Depends(get_db)) -> DeliverableResponse:
    return DeliverableResponse.model_validate(project_service.get_deliverable(db, deliverable_id))


@router.patch("/{deliverable_id}", response_model=DeliverableResponse, summary="Update a deliverable")
def update_deliverable(
    deliverable_id: int,
    payload: DeliverableUpdate,
    db: Session = Depends(get_db),
) -> DeliverableResponse:
    return DeliverableResponse.model_validate(
        project_service.update_deliverable(db, deliverable_id, payload)
    )


@router.delete(
    "/{deliverable_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a deliverable",
)
def delete_deliverable(deliverable_id: int, db: Session = Depends(get_db)) -> Response:
    project_service.delete_deliverable(db, deliverable_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/{deliverable_id}/history",
    response_model=list[DeliverableHistoryEntryResponse],
    summary="List unified chronological revision history for a deliverable",
)
def list_deliverable_history(
    deliverable_id: int,
    db: Session = Depends(get_db),
) -> list[DeliverableHistoryEntryResponse]:
    entries = project_service.list_deliverable_history(db, deliverable_id)
    return [DeliverableHistoryEntryResponse.model_validate(entry) for entry in entries]
