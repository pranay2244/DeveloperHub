from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.catalog import RecordingCreate, RecordingResponse, RecordingUpdate
from app.modules.gamecut.schemas.common import (
    PaginatedResponse,
    RecordingAvailability,
    RecordingReviewStatus,
    SortDirection,
)
from app.modules.gamecut.services import catalog_service

router = APIRouter(prefix="/recordings", tags=["gamecut-recordings"])


@router.post(
    "",
    response_model=RecordingResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a recording record",
)
def create_recording(payload: RecordingCreate, db: Session = Depends(get_db)) -> RecordingResponse:
    return RecordingResponse.model_validate(catalog_service.create_recording(db, payload))


@router.get("", response_model=PaginatedResponse[RecordingResponse], summary="List recordings")
def list_recordings(
    game_id: int | None = Query(default=None, ge=1),
    storage_volume_id: int | None = Query(default=None, ge=1),
    availability: RecordingAvailability | None = Query(default=None),
    review_status: RecordingReviewStatus | None = Query(default=None),
    include_deleted: bool = Query(default=False),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: SortDirection = Query(default="desc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[RecordingResponse]:
    items, total = catalog_service.list_recordings(
        db,
        game_id=game_id,
        storage_volume_id=storage_volume_id,
        availability=availability,
        review_status=review_status,
        include_deleted=include_deleted,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[RecordingResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{recording_id}", response_model=RecordingResponse, summary="Retrieve a recording")
def get_recording(recording_id: int, db: Session = Depends(get_db)) -> RecordingResponse:
    return RecordingResponse.model_validate(catalog_service.get_recording(db, recording_id))


@router.patch("/{recording_id}", response_model=RecordingResponse, summary="Update a recording")
def update_recording(
    recording_id: int,
    payload: RecordingUpdate,
    db: Session = Depends(get_db),
) -> RecordingResponse:
    return RecordingResponse.model_validate(catalog_service.update_recording(db, recording_id, payload))


@router.delete(
    "/{recording_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a recording record",
)
def delete_recording(recording_id: int, db: Session = Depends(get_db)) -> Response:
    catalog_service.delete_recording(db, recording_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
