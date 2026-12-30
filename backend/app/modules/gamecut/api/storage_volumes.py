from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.modules.gamecut.schemas.catalog import (
    StorageVolumeCreate,
    StorageVolumeResponse,
    StorageVolumeUpdate,
)
from app.modules.gamecut.schemas.common import PaginatedResponse, SortDirection, VolumeType
from app.modules.gamecut.services import catalog_service

router = APIRouter(prefix="/storage-volumes", tags=["gamecut-storage-volumes"])


@router.post(
    "",
    response_model=StorageVolumeResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a storage volume",
)
def create_storage_volume(
    payload: StorageVolumeCreate,
    db: Session = Depends(get_db),
) -> StorageVolumeResponse:
    return StorageVolumeResponse.model_validate(catalog_service.create_storage_volume(db, payload))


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
) -> PaginatedResponse[StorageVolumeResponse]:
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
        items=[StorageVolumeResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/{volume_id}", response_model=StorageVolumeResponse, summary="Retrieve a storage volume")
def get_storage_volume(volume_id: int, db: Session = Depends(get_db)) -> StorageVolumeResponse:
    return StorageVolumeResponse.model_validate(catalog_service.get_storage_volume(db, volume_id))


@router.patch("/{volume_id}", response_model=StorageVolumeResponse, summary="Update a storage volume")
def update_storage_volume(
    volume_id: int,
    payload: StorageVolumeUpdate,
    db: Session = Depends(get_db),
) -> StorageVolumeResponse:
    return StorageVolumeResponse.model_validate(
        catalog_service.update_storage_volume(db, volume_id, payload)
    )


@router.delete(
    "/{volume_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a storage volume record",
)
def delete_storage_volume(volume_id: int, db: Session = Depends(get_db)) -> Response:
    catalog_service.delete_storage_volume(db, volume_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
