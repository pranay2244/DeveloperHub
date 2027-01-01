from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.gamecut.schemas.analysis import RecordingAnalysisResponse
from app.modules.gamecut.schemas.catalog import (
    NativePickerCapabilitiesResponse,
    NativePickerRequest,
    NativePickerResultResponse,
    RecordingBatchRelinkRequest,
    RecordingBatchRelinkResponse,
    RecordingCreate,
    RecordingFingerprintStatusResponse,
    RecordingImportRequest,
    RecordingImportResponse,
    RecordingMetadataRefreshRequest,
    RecordingMetadataRefreshResponse,
    RecordingRegisterRequest,
    RecordingRegisterResponse,
    RecordingRelinkByPathRequest,
    RecordingRelinkRequest,
    RecordingRelinkResponse,
    RecordingReplaceSourceRequest,
    RecordingReplaceSourceResponse,
    RecordingResponse,
    RecordingStageRequest,
    RecordingStageResponse,
    RecordingUpdate,
    RecordingVerifyResponse,
    ScanFolderRequest,
    ScanFolderResponse,
    StorageFileListResponse,
)
from app.modules.gamecut.schemas.common import (
    PaginatedResponse,
    RecordingAvailability,
    RecordingReviewStatus,
    RecordingWorkflowStatus,
    SortDirection,
)
from app.modules.gamecut.services import (
    analysis_service,
    catalog_service,
    ingest_service,
    native_picker_service,
    source_reference_service,
    thumbnail_service,
    workspace_staging_service,
)

router = APIRouter(prefix="/recordings", tags=["gamecut-recordings"])


def _resolve_session_factory(request: Request, db: Session) -> sessionmaker[Session] | None:
    app_factory = getattr(request.app.state, "session_factory", None)
    if app_factory is not None:
        return app_factory
    bind = db.get_bind()
    if bind is None:
        return None
    url = getattr(bind, "url", None)
    if url is not None and str(url.drivername).startswith("sqlite"):
        db_name = getattr(url, "database", None)
        if not db_name or db_name == ":memory:" or str(db_name).startswith("file::memory:"):
            return None
    return sessionmaker(bind=bind, autoflush=False, autocommit=False, expire_on_commit=False)


def _get_app_settings(request: Request) -> Settings:
    return getattr(request.app.state, "settings", get_settings())


@router.post(
    "",
    response_model=RecordingResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a recording record",
)
def create_recording(payload: RecordingCreate, db: Session = Depends(get_db)) -> RecordingResponse:
    return catalog_service.serialize_recording(catalog_service.create_recording(db, payload))


@router.get("", response_model=PaginatedResponse[RecordingResponse], summary="List recordings")
def list_recordings(
    game_id: int | None = Query(default=None, ge=1),
    storage_volume_id: int | None = Query(default=None, ge=1),
    availability: RecordingAvailability | None = Query(default=None),
    review_status: RecordingReviewStatus | None = Query(default=None),
    workflow_status: RecordingWorkflowStatus | None = Query(default=None),
    attention_only: bool = Query(default=False),
    processing_only: bool = Query(default=False),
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
        workflow_status=workflow_status,
        attention_only=attention_only,
        processing_only=processing_only,
        include_deleted=include_deleted,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[catalog_service.serialize_recording(item) for item in items],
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
    recursive: bool = Query(default=True),
    limit: int = Query(default=200, ge=1, le=500),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> StorageFileListResponse:
    return ingest_service.list_storage_files(
        db,
        settings,
        storage_volume_id=storage_volume_id,
        subpath=subpath,
        recursive=recursive,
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


@router.post(
    "/register",
    response_model=RecordingRegisterResponse,
    summary="Register existing video files or folders by source reference without copying",
)
def register_recordings(
    payload: RecordingRegisterRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingRegisterResponse:
    return source_reference_service.register_source_recordings(
        db,
        settings,
        payload,
        session_factory=_resolve_session_factory(request, db),
    )


@router.post(
    "/refresh-metadata",
    response_model=RecordingMetadataRefreshResponse,
    summary="Queue background ffprobe metadata extraction for recordings missing codec, resolution, or duration",
)
def refresh_recording_metadata(
    payload: RecordingMetadataRefreshRequest,
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingMetadataRefreshResponse:
    result = source_reference_service.enqueue_missing_metadata_probes(
        db,
        settings,
        _resolve_session_factory(request, db),
        recording_ids=payload.recording_ids,
        force=payload.force,
    )
    return RecordingMetadataRefreshResponse.model_validate(result)


@router.post(
    "/relink-batch",
    response_model=RecordingBatchRelinkResponse,
    summary="Relink missing or changed recordings by matching SHA-256 inside a selected folder",
)
def batch_relink_recordings(
    payload: RecordingBatchRelinkRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingBatchRelinkResponse:
    return source_reference_service.batch_relink_folder(db, settings, payload)


@router.post(
    "/stage",
    response_model=RecordingStageResponse,
    summary="Stage selected verified recordings into the editing workspace on demand",
)
def stage_recordings(
    payload: RecordingStageRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingStageResponse:
    return workspace_staging_service.stage_recordings_for_editing(
        db,
        settings,
        job_key=payload.job_key,
        recording_ids=payload.recording_ids,
        reuse_existing=payload.reuse_existing,
    )


@router.delete(
    "/stage/{job_key}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Clean up staged files for an editing job without touching source videos",
)
def cleanup_staged_workspace(
    job_key: str,
    settings: Settings = Depends(_get_app_settings),
) -> Response:
    workspace_staging_service.cleanup_editing_workspace(settings, job_key)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/picker/capabilities",
    response_model=NativePickerCapabilitiesResponse,
    summary="Report whether the local backend can open native OS folder and file pickers",
)
def get_picker_capabilities() -> NativePickerCapabilitiesResponse:
    caps = native_picker_service.get_native_picker_capabilities()
    return NativePickerCapabilitiesResponse(
        supported=caps.supported,
        platform=caps.platform,
        supports_folder=caps.supports_folder,
        supports_file=caps.supports_file,
        reason=caps.reason,
    )


@router.post(
    "/picker/folder",
    response_model=NativePickerResultResponse,
    summary="Open the native OS folder picker dialog",
)
def pick_folder_native(
    payload: NativePickerRequest | None = None,
) -> NativePickerResultResponse:
    prompt = (payload.prompt if payload and payload.prompt else None) or "Select a folder containing game recordings"
    try:
        selected = native_picker_service.pick_folder(prompt=prompt)
        return NativePickerResultResponse(
            status="selected",
            selected_path=selected.as_posix(),
            display_name=selected.name or selected.as_posix(),
        )
    except native_picker_service.NativePickerCancelledError as exc:
        return NativePickerResultResponse(status="cancelled", reason=exc.message)
    except native_picker_service.NativePickerPermissionError as exc:
        return NativePickerResultResponse(status="permission_denied", reason=exc.message)
    except native_picker_service.NativePickerUnavailableError as exc:
        return NativePickerResultResponse(status="unavailable", reason=exc.message)


@router.post(
    "/picker/file",
    response_model=NativePickerResultResponse,
    summary="Open the native OS file picker dialog",
)
def pick_file_native(
    payload: NativePickerRequest | None = None,
) -> NativePickerResultResponse:
    prompt = (payload.prompt if payload and payload.prompt else None) or "Select the recording video file"
    allowed = tuple(payload.allowed_extensions) if payload and payload.allowed_extensions else ingest_service.ALLOWED_VIDEO_EXTENSIONS
    try:
        selected = native_picker_service.pick_file(prompt=prompt, allowed_extensions=allowed)
        return NativePickerResultResponse(
            status="selected",
            selected_path=selected.as_posix(),
            display_name=selected.name or selected.as_posix(),
        )
    except native_picker_service.NativePickerCancelledError as exc:
        return NativePickerResultResponse(status="cancelled", reason=exc.message)
    except native_picker_service.NativePickerPermissionError as exc:
        return NativePickerResultResponse(status="permission_denied", reason=exc.message)
    except native_picker_service.NativePickerUnavailableError as exc:
        return NativePickerResultResponse(status="unavailable", reason=exc.message)


@router.post(
    "/scan-folder",
    response_model=ScanFolderResponse,
    summary="Recursively discover supported videos inside a selected folder without copying them",
)
def scan_source_folder(
    payload: ScanFolderRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> ScanFolderResponse:
    return source_reference_service.scan_source_folder(
        db,
        settings,
        payload.folder_path,
        recursive=payload.recursive,
        probe_metadata=payload.probe_metadata,
        cursor=payload.cursor,
        page_size=payload.page_size,
    )


@router.get(
    "/preview-thumbnail",
    summary="Serve a lazily generated cached thumbnail for a scanned video token",
)
def get_preview_thumbnail(
    token: str = Query(..., min_length=8, max_length=64),
    settings: Settings = Depends(_get_app_settings),
) -> FileResponse:
    thumb_path = source_reference_service.resolve_preview_thumbnail_file(settings, token)
    if thumb_path is None or not thumb_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail unavailable.")
    return FileResponse(thumb_path, media_type="image/jpeg")


@router.get("/{recording_id}", response_model=RecordingResponse, summary="Retrieve a recording")
def get_recording(recording_id: int, db: Session = Depends(get_db)) -> RecordingResponse:
    return catalog_service.serialize_recording(catalog_service.get_recording(db, recording_id))


@router.get(
    "/{recording_id}/fingerprint-status",
    response_model=RecordingFingerprintStatusResponse,
    summary="Retrieve SHA-256 fingerprinting progress and availability for a recording",
)
def get_recording_fingerprint_status(
    recording_id: int,
    db: Session = Depends(get_db),
) -> RecordingFingerprintStatusResponse:
    return source_reference_service.get_fingerprint_status(db, recording_id)


@router.post(
    "/{recording_id}/verify",
    response_model=RecordingVerifyResponse,
    summary="Verify recording source file availability and identity",
)
def verify_recording(
    recording_id: int,
    force_hash: bool = Query(default=False),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingVerifyResponse:
    return source_reference_service.verify_recording_source(
        db,
        settings,
        recording_id,
        force_hash=force_hash,
    )


@router.post(
    "/{recording_id}/relink",
    response_model=RecordingRelinkResponse,
    summary="Relink a recording to a moved or renamed file matching its SHA-256 identity",
)
def relink_recording(
    recording_id: int,
    payload: RecordingRelinkRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingRelinkResponse:
    return source_reference_service.relink_recording_source(db, settings, recording_id, payload)


@router.post(
    "/{recording_id}/relink-file",
    response_model=RecordingRelinkResponse,
    summary="Relink a recording to a native-picker file path after exact SHA-256 verification",
)
def relink_recording_by_file(
    recording_id: int,
    payload: RecordingRelinkByPathRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingRelinkResponse:
    return source_reference_service.relink_recording_by_native_path(
        db,
        settings,
        recording_id,
        payload.candidate_path,
        notes=payload.notes,
    )


@router.post(
    "/{recording_id}/replace-source",
    response_model=RecordingReplaceSourceResponse,
    summary="Preview or confirm intentionally replacing a recording's source video",
)
def replace_recording_source(
    recording_id: int,
    payload: RecordingReplaceSourceRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> RecordingReplaceSourceResponse:
    return source_reference_service.replace_recording_source(
        db,
        settings,
        recording_id,
        payload.candidate_path,
        confirmed=payload.confirmed,
        notes=payload.notes,
    )


@router.get(
    "/{recording_id}/thumbnail",
    summary="Serve a lazily generated cached thumbnail for a registered recording",
)
def get_recording_thumbnail(
    recording_id: int,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> FileResponse:
    recording = catalog_service.get_recording(db, recording_id)
    if not recording.source_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail unavailable.")
    thumb_path = thumbnail_service.get_or_generate_thumbnail(
        settings,
        Path(recording.source_path),
        sha256=recording.sha256,
        file_size_bytes=recording.file_size_bytes,
        source_mtime_ns=recording.source_mtime_ns,
    )
    if thumb_path is None or not thumb_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thumbnail unavailable.")
    return FileResponse(thumb_path, media_type="image/jpeg")


@router.patch("/{recording_id}", response_model=RecordingResponse, summary="Update a recording")
def update_recording(
    recording_id: int,
    payload: RecordingUpdate,
    db: Session = Depends(get_db),
) -> RecordingResponse:
    return catalog_service.serialize_recording(catalog_service.update_recording(db, recording_id, payload))


@router.post(
    "/{recording_id}/complete",
    response_model=RecordingResponse,
    summary="Mark a recording as completed and move it to History",
)
def complete_recording(recording_id: int, db: Session = Depends(get_db)) -> RecordingResponse:
    return catalog_service.serialize_recording(catalog_service.complete_recording(db, recording_id))


@router.post(
    "/{recording_id}/restore",
    response_model=RecordingResponse,
    summary="Restore a completed recording back to active Recordings",
)
def restore_recording(recording_id: int, db: Session = Depends(get_db)) -> RecordingResponse:
    return catalog_service.serialize_recording(catalog_service.restore_recording(db, recording_id))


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
