from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.gamecut.schemas.channel_assets import (
    ChannelAssetCreate,
    ChannelAssetResponse,
    ChannelAssetUpdate,
)
from app.modules.gamecut.schemas.common import (
    ChannelAssetSource,
    ChannelAssetStatus,
    ChannelAssetType,
    PaginatedResponse,
    SortDirection,
)
from app.modules.gamecut.services import channel_asset_service
from app.modules.gamecut.services.exceptions import NotFoundError, ValidationError
from app.modules.gamecut.services.media_service import _resolve_against_approved_roots

router = APIRouter(prefix="/channel-assets", tags=["gamecut-channel-assets"])


@router.post(
    "",
    response_model=ChannelAssetResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a channel asset record",
)
def create_channel_asset(
    payload: ChannelAssetCreate,
    db: Session = Depends(get_db),
) -> ChannelAssetResponse:
    return ChannelAssetResponse.model_validate(
        channel_asset_service.create_channel_asset(db, payload)
    )


@router.get(
    "",
    response_model=PaginatedResponse[ChannelAssetResponse],
    summary="List channel assets",
)
def list_channel_assets(
    project_id: int | None = Query(default=None, ge=1),
    deliverable_id: int | None = Query(default=None, ge=1),
    production_id: int | None = Query(default=None, ge=1),
    asset_type: ChannelAssetType | None = Query(default=None),
    platform: str | None = Query(default=None),
    source: ChannelAssetSource | None = Query(default=None),
    status_filter: ChannelAssetStatus | None = Query(default=None, alias="status"),
    is_primary: bool | None = Query(default=None),
    sha256: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: SortDirection = Query(default="desc"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> PaginatedResponse[ChannelAssetResponse]:
    items, total = channel_asset_service.list_channel_assets(
        db,
        project_id=project_id,
        deliverable_id=deliverable_id,
        production_id=production_id,
        asset_type=asset_type,
        platform=platform,
        source=source,
        status=status_filter,
        is_primary=is_primary,
        sha256=sha256,
        search=search,
        sort_by=sort_by,
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )
    return PaginatedResponse(
        items=[ChannelAssetResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{asset_id}",
    response_model=ChannelAssetResponse,
    summary="Retrieve a channel asset",
)
def get_channel_asset(asset_id: int, db: Session = Depends(get_db)) -> ChannelAssetResponse:
    return ChannelAssetResponse.model_validate(channel_asset_service.get_channel_asset(db, asset_id))


@router.patch(
    "/{asset_id}",
    response_model=ChannelAssetResponse,
    summary="Update a channel asset",
)
def update_channel_asset(
    asset_id: int,
    payload: ChannelAssetUpdate,
    db: Session = Depends(get_db),
) -> ChannelAssetResponse:
    return ChannelAssetResponse.model_validate(
        channel_asset_service.update_channel_asset(db, asset_id, payload)
    )


@router.delete(
    "/{asset_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a channel asset",
)
def delete_channel_asset(asset_id: int, db: Session = Depends(get_db)) -> Response:
    channel_asset_service.delete_channel_asset(db, asset_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/{asset_id}/media",
    summary="Stream or download a channel asset file from approved media storage",
)
def get_channel_asset_media(
    asset_id: int,
    request: Request,
    download: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> FileResponse:
    asset = channel_asset_service.get_channel_asset(db, asset_id)
    if not asset.file_path:
        raise NotFoundError(f"Channel asset {asset_id} does not have a local file path.")
    settings: Settings = getattr(request.app.state, "settings", None) or get_settings()
    resolved = _resolve_against_approved_roots(
        asset.file_path,
        settings.effective_vision_review_media_roots,
    )
    if not resolved.exists() or not resolved.is_file():
        raise NotFoundError(f"Media file for channel asset {asset_id} is unavailable.")
    if resolved.is_symlink():
        raise ValidationError("Symlink media paths are not permitted.")
    safe_name = Path(asset.filename or resolved.name).name
    headers = {}
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{safe_name}"'
    return FileResponse(
        path=resolved,
        media_type=asset.mime_type or "video/mp4",
        filename=safe_name if download else None,
        headers=headers,
    )

