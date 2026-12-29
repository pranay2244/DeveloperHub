from __future__ import annotations

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.modules.gamecut.models import ChannelAsset
from app.modules.gamecut.schemas.channel_assets import ChannelAssetCreate, ChannelAssetUpdate
from app.modules.gamecut.schemas.common import SortDirection, validate_sha256_hex
from app.modules.gamecut.services.common import (
    apply_updates,
    commit_or_conflict,
    count_total,
    escape_like,
    resolve_sort_clause,
)
from app.modules.gamecut.services.exceptions import NotFoundError, ValidationError
from app.modules.gamecut.services.production_service import get_production
from app.modules.gamecut.services.project_service import get_deliverable, get_project

CHANNEL_ASSET_SORT_COLUMNS = {
    "id": ChannelAsset.id,
    "label": ChannelAsset.label,
    "asset_type": ChannelAsset.asset_type,
    "status": ChannelAsset.status,
    "file_size_bytes": ChannelAsset.file_size_bytes,
    "created_at": ChannelAsset.created_at,
}

_NON_NULLABLE_FIELDS = frozenset({"asset_type", "platform", "label", "source", "is_primary", "status"})


def _validate_channel_asset_refs(
    db: Session,
    *,
    project_id: int | None,
    deliverable_id: int | None,
    production_id: int | None,
) -> None:
    if project_id is not None:
        get_project(db, project_id)

    deliverable = get_deliverable(db, deliverable_id) if deliverable_id is not None else None
    production = get_production(db, production_id) if production_id is not None else None

    if project_id is not None and deliverable is not None and deliverable.project_id != project_id:
        raise ValidationError(
            f"Deliverable {deliverable_id} does not belong to project {project_id}."
        )
    if project_id is not None and production is not None and production.project_id != project_id:
        raise ValidationError(
            f"Production {production_id} does not belong to project {project_id}."
        )
    if deliverable is not None and production is not None:
        if deliverable.project_id != production.project_id:
            raise ValidationError(
                f"Deliverable {deliverable_id} and production {production_id} belong to different projects."
            )
        if production.deliverable_id is not None and production.deliverable_id != deliverable.id:
            raise ValidationError(
                f"Production {production_id} is linked to deliverable {production.deliverable_id}, "
                f"not deliverable {deliverable_id}."
            )


def create_channel_asset(db: Session, payload: ChannelAssetCreate) -> ChannelAsset:
    _validate_channel_asset_refs(
        db,
        project_id=payload.project_id,
        deliverable_id=payload.deliverable_id,
        production_id=payload.production_id,
    )
    asset = ChannelAsset(**payload.model_dump())
    db.add(asset)
    commit_or_conflict(db, "Failed to create channel asset due to a constraint conflict.")
    db.refresh(asset)
    return asset


def list_channel_assets(
    db: Session,
    *,
    project_id: int | None = None,
    deliverable_id: int | None = None,
    production_id: int | None = None,
    asset_type: str | None = None,
    platform: str | None = None,
    source: str | None = None,
    status: str | None = None,
    is_primary: bool | None = None,
    sha256: str | None = None,
    search: str | None = None,
    sort_by: str = "created_at",
    sort_dir: SortDirection = "desc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[ChannelAsset], int]:
    stmt = select(ChannelAsset)
    if project_id is not None:
        stmt = stmt.where(ChannelAsset.project_id == project_id)
    if deliverable_id is not None:
        stmt = stmt.where(ChannelAsset.deliverable_id == deliverable_id)
    if production_id is not None:
        stmt = stmt.where(ChannelAsset.production_id == production_id)
    if asset_type:
        stmt = stmt.where(ChannelAsset.asset_type == asset_type)
    if platform:
        stmt = stmt.where(ChannelAsset.platform == platform.strip())
    if source:
        stmt = stmt.where(ChannelAsset.source == source)
    if status:
        stmt = stmt.where(ChannelAsset.status == status)
    if is_primary is not None:
        stmt = stmt.where(ChannelAsset.is_primary.is_(is_primary))
    if sha256:
        try:
            normalized_sha = validate_sha256_hex(sha256)
        except ValueError as exc:
            raise ValidationError(str(exc)) from exc
        stmt = stmt.where(ChannelAsset.sha256 == normalized_sha)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                ChannelAsset.label.ilike(pattern, escape="\\"),
                ChannelAsset.filename.ilike(pattern, escape="\\"),
                ChannelAsset.file_path.ilike(pattern, escape="\\"),
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, CHANNEL_ASSET_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, ChannelAsset.id.desc()).limit(limit).offset(offset))
        .scalars()
        .all()
    )
    return items, total


def list_project_channel_assets(db: Session, project_id: int) -> list[ChannelAsset]:
    get_project(db, project_id)
    stmt = (
        select(ChannelAsset)
        .where(ChannelAsset.project_id == project_id)
        .order_by(ChannelAsset.is_primary.desc(), ChannelAsset.created_at.desc(), ChannelAsset.id.desc())
    )
    return list(db.execute(stmt).scalars().all())


def list_production_channel_assets(db: Session, production_id: int) -> list[ChannelAsset]:
    get_production(db, production_id)
    stmt = (
        select(ChannelAsset)
        .where(ChannelAsset.production_id == production_id)
        .order_by(ChannelAsset.is_primary.desc(), ChannelAsset.created_at.desc(), ChannelAsset.id.desc())
    )
    return list(db.execute(stmt).scalars().all())


def get_channel_asset(db: Session, asset_id: int) -> ChannelAsset:
    asset = db.get(ChannelAsset, asset_id)
    if asset is None:
        raise NotFoundError(f"Channel asset {asset_id} not found.")
    return asset


def update_channel_asset(
    db: Session,
    asset_id: int,
    payload: ChannelAssetUpdate,
) -> ChannelAsset:
    asset = get_channel_asset(db, asset_id)
    updates = payload.model_dump(exclude_unset=True)

    effective_project_id = updates["project_id"] if "project_id" in updates else asset.project_id
    effective_deliverable_id = (
        updates["deliverable_id"] if "deliverable_id" in updates else asset.deliverable_id
    )
    effective_production_id = (
        updates["production_id"] if "production_id" in updates else asset.production_id
    )
    _validate_channel_asset_refs(
        db,
        project_id=effective_project_id,
        deliverable_id=effective_deliverable_id,
        production_id=effective_production_id,
    )

    apply_updates(asset, updates, non_nullable_fields=_NON_NULLABLE_FIELDS)
    commit_or_conflict(db, "Update conflicts with channel asset constraints.")
    db.refresh(asset)
    return asset


def delete_channel_asset(db: Session, asset_id: int) -> None:
    asset = get_channel_asset(db, asset_id)
    db.delete(asset)
    db.commit()
