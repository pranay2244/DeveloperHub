from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.gamecut.schemas.analysis import RecordingAnalysisResponse
from app.modules.gamecut.schemas.catalog import (
    RecordingCreate,
    RecordingImportRequest,
    RecordingImportResponse,
    RecordingResponse,
    RecordingUpdate,
    StorageFileListResponse,
)
from app.modules.gamecut.schemas.common import (
    PaginatedResponse,
    RecordingAvailability,
    RecordingReviewStatus,
    SortDirection,
)
from app.modules.gamecut.services import analysis_service, catalog_service, ingest_service

router = APIRouter(prefix="/recordings", tags=["gamecut-recordings"])


def _get_app_settings(request: Request) -> Settings:
    return getattr(request.app.state, "settings", get_settings())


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


@router.get(
    "/storage-files",
    response_model=StorageFileListResponse,
    summary="List video files available in configured media storage",
)
def list_storage_files(
    storage_volume_id: int | None = Query(default=None, ge=1),
    subpath: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> StorageFileListResponse:
    return ingest_service.list_storage_files(
        db,
        settings,
        storage_volume_id=storage_volume_id,
        subpath=subpath,
        limit=limit,
    )


@router.post(
    "/import",
    response_model=RecordingImportResponse,
    summary="Import existing recordings from configured media storage",
)
def import_recordings(
    payload: RecordingImportRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingImportResponse:
    return ingest_service.import_recordings(db, settings, payload)


@router.post(
    "/upload",
    response_model=RecordingResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Upload a video recording into configured media storage",
)
async def upload_recording(
    file: UploadFile = File(...),
    storage_volume_id: int | None = Form(default=None),
    game_id: int | None = Form(default=None),
    subdir: str | None = Form(default=None),
    notes: str | None = Form(default=None),
    probe_metadata: bool = Form(default=True),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingResponse:
    return await ingest_service.upload_recording(
        db,
        settings,
        file=file,
        storage_volume_id=storage_volume_id,
        game_id=game_id,
        subdir=subdir,
        notes=notes,
        probe_metadata=probe_metadata,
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


@router.get(
    "/{recording_id}/analysis",
    response_model=RecordingAnalysisResponse,
    summary="Retrieve aggregated analysis records associated with a recording",
)
def get_recording_analysis(
    recording_id: int,
    db: Session = Depends(get_db),
) -> RecordingAnalysisResponse:
    return RecordingAnalysisResponse.model_validate(
        analysis_service.get_recording_analysis(db, recording_id)
    )
