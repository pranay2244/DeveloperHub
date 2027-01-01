from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.gamecut.schemas.catalog import (
    DiscoveredStorageVolumeResponse,
    SourceFolderApproveRequest,
    StorageVolumeCreate,
    StorageVolumeRegisterRequest,
    StorageVolumeResponse,
    StorageVolumeUpdate,
)
from app.modules.gamecut.schemas.common import PaginatedResponse, SortDirection, VolumeType
from app.modules.gamecut.services import catalog_service, ingest_service, volume_discovery_service

router = APIRouter(prefix="/storage-volumes", tags=["gamecut-storage-volumes"])


def _get_app_settings(request: Request) -> Settings:
    return getattr(request.app.state, "settings", get_settings())


@router.post(
    "",
    response_model=StorageVolumeResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a storage volume",
)
def create_storage_volume(
    payload: StorageVolumeCreate,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> StorageVolumeResponse:
    volume = catalog_service.create_storage_volume(db, payload)
    volume_discovery_service.invalidate_storage_health_cache()
    return ingest_service.enrich_storage_volume(volume, settings)


@router.get("", response_model=PaginatedResponse[StorageVolumeResponse], summary="List storage volumes")
def list_storage_volumes(
    search: str | None = Query(default=None),
    volume_type: VolumeType | None = Query(default=None),
    is_online: bool | None = Query(default=None),
    is_default: bool | None = Query(default=None),
    sort_by: str = Query(default="name"),
    sort_dir: SortDirection = Query(default="asc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> PaginatedResponse[StorageVolumeResponse]:
    ingest_service.sync_approved_media_volumes(db, settings)
    items, total = catalog_service.list_storage_volumes(
        db,
        search=search,
        volume_type=volume_type,
        is_online=is_online,
        is_default=is_default,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[ingest_service.enrich_storage_volume(item, settings) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/discovered",
    response_model=list[DiscoveredStorageVolumeResponse],
    summary="Discover eligible mounted OS storage volumes for explicit registration",
)
def list_discovered_storage_volumes(
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> list[DiscoveredStorageVolumeResponse]:
    return volume_discovery_service.discover_os_volumes(db, settings)


@router.post(
    "/register",
    response_model=StorageVolumeResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Explicitly register a discovered external storage volume",
)
def register_discovered_storage_volume(
    payload: StorageVolumeRegisterRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> StorageVolumeResponse:
    volume = volume_discovery_service.register_discovered_volume(db, settings, payload)
    return ingest_service.enrich_storage_volume(volume, settings)


@router.post(
    "/approve-folder",
    response_model=StorageVolumeResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Explicitly approve a local or external folder as a recording source root",
)
def approve_source_folder(
    payload: SourceFolderApproveRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> StorageVolumeResponse:
    volume = volume_discovery_service.approve_source_folder(
        db,
        settings,
        payload.folder_path,
        name=payload.name,
        notes=payload.notes,
    )
    return ingest_service.enrich_storage_volume(volume, settings)


@router.get("/{volume_id}", response_model=StorageVolumeResponse, summary="Retrieve a storage volume")
def get_storage_volume(
    volume_id: int,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> StorageVolumeResponse:
    return ingest_service.enrich_storage_volume(
        catalog_service.get_storage_volume(db, volume_id),
        settings,
    )


@router.patch("/{volume_id}", response_model=StorageVolumeResponse, summary="Update a storage volume")
def update_storage_volume(
    volume_id: int,
    payload: StorageVolumeUpdate,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> StorageVolumeResponse:
    updated = catalog_service.update_storage_volume(db, volume_id, payload)
    volume_discovery_service.invalidate_storage_health_cache()
    return ingest_service.enrich_storage_volume(updated, settings)


@router.delete(
    "/{volume_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a storage volume record without deleting recordings",
)
def delete_storage_volume(volume_id: int, db: Session = Depends(get_db)) -> Response:
    catalog_service.delete_storage_volume(db, volume_id)
    volume_discovery_service.invalidate_storage_health_cache()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
