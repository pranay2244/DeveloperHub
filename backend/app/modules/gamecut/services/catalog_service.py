from __future__ import annotations

from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.config import Settings
from app.modules.gamecut.models import (
    Game,
    MediaMetadata,
    Project,
    ProjectRecording,
    Recording,
    RecordingFileVersion,
    StorageVolume,
)
from app.modules.gamecut.models.common import utcnow
from app.modules.gamecut.schemas.catalog import (
    GameCreate,
    GameUpdate,
    RecordingCreate,
    RecordingResponse,
    RecordingUpdate,
    StorageVolumeCreate,
    StorageVolumeUpdate,
)
from app.modules.gamecut.schemas.common import SortDirection
from app.modules.gamecut.services import game_image_service
from app.modules.gamecut.services.common import (
    apply_updates,
    commit_or_conflict,
    count_total,
    escape_like,
    resolve_sort_clause,
)
from app.modules.gamecut.services.exceptions import ConflictError, NotFoundError

GAME_SORT_COLUMNS = {
    "id": Game.id,
    "slug": Game.slug,
    "title": Game.title,
    "release_year": Game.release_year,
    "created_at": Game.created_at,
}

VOLUME_SORT_COLUMNS = {
    "id": StorageVolume.id,
    "name": StorageVolume.name,
    "volume_key": StorageVolume.volume_key,
    "created_at": StorageVolume.created_at,
}

RECORDING_SORT_COLUMNS = {
    "id": Recording.id,
    "filename": Recording.filename,
    "duration_seconds": Recording.duration_seconds,
    "file_size_bytes": Recording.file_size_bytes,
    "recorded_at": Recording.recorded_at,
    "source_modified_at": Recording.source_modified_at,
    "completed_at": Recording.completed_at,
    "created_at": Recording.created_at,
}


# --- Games ---


def create_game(
    db: Session,
    payload: GameCreate,
    *,
    settings: Settings | None = None,
) -> Game:
    # Check duplicate slug before performing any outbound image fetch.
    existing_id = db.execute(select(Game.id).where(Game.slug == payload.slug)).scalar_one_or_none()
    if existing_id is not None:
        raise ConflictError(f"Game with slug '{payload.slug}' already exists.")

    data = payload.model_dump()
    external_url = data.pop("image_url", None)
    new_asset_key: str | None = None
    active_settings: Settings | None = settings

    if external_url:
        if active_settings is None:
            from app.core.config import get_settings

            active_settings = get_settings()
        new_asset_key, _media_type = game_image_service.ingest_remote_game_image(
            active_settings,
            external_url,
        )
        data["image_asset_key"] = new_asset_key
        data["image_url"] = None
    else:
        data["image_url"] = None

    game = Game(**data)
    db.add(game)
    try:
        commit_or_conflict(db, f"Game with slug '{payload.slug}' already exists.")
    except Exception:
        if active_settings is not None and new_asset_key:
            game_image_service.cleanup_asset_key_unchecked(active_settings, new_asset_key)
        raise
    db.refresh(game)
    return game


def list_games(
    db: Session,
    *,
    search: str | None = None,
    platform: str | None = None,
    genre: str | None = None,
    sort_by: str = "title",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Game], int]:
    stmt = select(Game)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(or_(Game.title.ilike(pattern, escape="\\"), Game.slug.ilike(pattern, escape="\\")))
    if platform:
        stmt = stmt.where(Game.platform == platform.strip())
    if genre:
        stmt = stmt.where(Game.genre == genre.strip())

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, GAME_SORT_COLUMNS)
    items = list(db.execute(stmt.order_by(order_clause, Game.id.asc()).limit(limit).offset(offset)).scalars().all())
    return items, total


def get_game(db: Session, game_id: int) -> Game:
    game = db.get(Game, game_id)
    if game is None:
        raise NotFoundError(f"Game {game_id} not found.")
    return game


def update_game(
    db: Session,
    game_id: int,
    payload: GameUpdate,
    *,
    settings: Settings | None = None,
) -> Game:
    game = get_game(db, game_id)
    old_asset_key = game.image_asset_key
    updates = payload.model_dump(exclude_unset=True)

    # Check duplicate slug before performing any outbound image fetch.
    if "slug" in updates and updates["slug"] is not None and updates["slug"] != game.slug:
        conflict_id = db.execute(
            select(Game.id).where(Game.slug == updates["slug"], Game.id != game_id)
        ).scalar_one_or_none()
        if conflict_id is not None:
            raise ConflictError("Update conflicts with an existing game slug.")

    new_asset_key: str | None = None
    active_settings: Settings | None = settings
    if "image_url" in updates:
        external_url = updates.pop("image_url")
        if external_url:
            if active_settings is None:
                from app.core.config import get_settings

                active_settings = get_settings()
            new_asset_key, _media_type = game_image_service.ingest_remote_game_image(
                active_settings,
                external_url,
            )
            updates["image_asset_key"] = new_asset_key
            updates["image_url"] = None
        else:
            updates["image_url"] = None

    apply_updates(game, updates, non_nullable_fields=frozenset({"slug", "title"}))
    try:
        commit_or_conflict(db, "Update conflicts with an existing game slug.")
    except Exception:
        if active_settings is not None and new_asset_key:
            game_image_service.cleanup_asset_key_unchecked(active_settings, new_asset_key)
        raise
    db.refresh(game)

    if active_settings is not None and old_asset_key and old_asset_key != game.image_asset_key:
        game_image_service.remove_asset_if_unreferenced(db, active_settings, old_asset_key)

    return game


def set_game_image_asset(
    db: Session,
    settings: Settings,
    game_id: int,
    asset_key: str,
) -> Game:
    try:
        game = get_game(db, game_id)
        old_asset_key = game.image_asset_key
        game.image_asset_key = asset_key
        game.image_url = None
        db.commit()
    except Exception:
        db.rollback()
        game_image_service.cleanup_asset_key_unchecked(settings, asset_key)
        raise
    db.refresh(game)
    if old_asset_key and old_asset_key != asset_key:
        game_image_service.remove_asset_if_unreferenced(db, settings, old_asset_key)
    return game


def clear_game_image(
    db: Session,
    settings: Settings,
    game_id: int,
) -> Game:
    game = get_game(db, game_id)
    old_asset_key = game.image_asset_key
    game.image_asset_key = None
    game.image_url = None
    db.commit()
    db.refresh(game)
    if old_asset_key:
        game_image_service.remove_asset_if_unreferenced(db, settings, old_asset_key)
    return game


def delete_game(
    db: Session,
    game_id: int,
    *,
    settings: Settings | None = None,
) -> None:
    game = get_game(db, game_id)
    rec_count = int(
        db.execute(select(func.count(Recording.id)).where(Recording.game_id == game_id)).scalar_one()
    )
    proj_count = int(
        db.execute(select(func.count(Project.id)).where(Project.game_id == game_id)).scalar_one()
    )
    if rec_count > 0 or proj_count > 0:
        raise ConflictError(
            f"Game '{game.title}' is referenced by {proj_count} project(s) and {rec_count} recording(s) and cannot be deleted."
        )
    old_asset_key = game.image_asset_key
    db.delete(game)
    db.commit()
    if settings is not None and old_asset_key:
        game_image_service.remove_asset_if_unreferenced(db, settings, old_asset_key)


# --- Storage Volumes ---


def create_storage_volume(db: Session, payload: StorageVolumeCreate) -> StorageVolume:
    volume = StorageVolume(**payload.model_dump())
    db.add(volume)
    commit_or_conflict(
        db,
        f"Storage volume with name '{payload.name}' or volume_key '{payload.volume_key}' already exists.",
    )
    db.refresh(volume)
    return volume


def list_storage_volumes(
    db: Session,
    *,
    search: str | None = None,
    volume_type: str | None = None,
    is_online: bool | None = None,
    is_default: bool | None = None,
    sort_by: str = "name",
    sort_dir: SortDirection = "asc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[StorageVolume], int]:
    stmt = select(StorageVolume)
    if search:
        pattern = f"%{escape_like(search.strip())}%"
        stmt = stmt.where(
            or_(
                StorageVolume.name.ilike(pattern, escape="\\"),
                StorageVolume.volume_key.ilike(pattern, escape="\\"),
                StorageVolume.mount_path.ilike(pattern, escape="\\"),
            )
        )
    if volume_type:
        stmt = stmt.where(StorageVolume.volume_type == volume_type)
    if is_online is not None:
        stmt = stmt.where(StorageVolume.is_online.is_(is_online))
    if is_default is not None:
        stmt = stmt.where(StorageVolume.is_default.is_(is_default))

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, VOLUME_SORT_COLUMNS)
    items = list(
        db.execute(stmt.order_by(order_clause, StorageVolume.id.asc()).limit(limit).offset(offset)).scalars().all()
    )
    return items, total


def get_storage_volume(db: Session, volume_id: int) -> StorageVolume:
    volume = db.get(StorageVolume, volume_id)
    if volume is None:
        raise NotFoundError(f"Storage volume {volume_id} not found.")
    return volume


def update_storage_volume(
    db: Session,
    volume_id: int,
    payload: StorageVolumeUpdate,
) -> StorageVolume:
    volume = get_storage_volume(db, volume_id)
    updates = payload.model_dump(exclude_unset=True)
    apply_updates(
        volume,
        updates,
        non_nullable_fields=frozenset({"name", "volume_key", "mount_path", "volume_type", "is_online", "is_default"}),
    )
    commit_or_conflict(db, "Update conflicts with an existing storage volume name or volume_key.")
    db.refresh(volume)
    return volume


def delete_storage_volume(db: Session, volume_id: int) -> None:
    volume = get_storage_volume(db, volume_id)
    db.delete(volume)
    db.commit()


# --- Recordings ---


def _recording_eager_options() -> tuple[object, ...]:
    return (
        selectinload(Recording.media_metadata),
        selectinload(Recording.file_versions),
        joinedload(Recording.game),
        joinedload(Recording.storage_volume),
        selectinload(Recording.project_links).joinedload(ProjectRecording.project),
    )


def serialize_recording(recording: Recording) -> RecordingResponse:
    """Validate a Recording ORM object and attach lightweight relational labels for History/UI."""
    response = RecordingResponse.model_validate(recording)
    response.game_title = recording.game.title if recording.game is not None else None
    response.storage_volume_name = (
        recording.storage_volume.name if recording.storage_volume is not None else None
    )
    project_names: list[str] = []
    seen: set[str] = set()
    for link in recording.project_links or []:
        project = getattr(link, "project", None)
        if project is not None and project.name and project.name not in seen:
            seen.add(project.name)
            project_names.append(project.name)
    response.associated_project_names = project_names
    response.file_verified = recording.availability == "available" and bool(recording.sha256)
    return response


def _validate_recording_refs(
    db: Session,
    *,
    game_id: int | None,
    storage_volume_id: int | None,
) -> None:
    if game_id is not None:
        get_game(db, game_id)
    if storage_volume_id is not None:
        get_storage_volume(db, storage_volume_id)


def create_recording(db: Session, payload: RecordingCreate) -> Recording:
    _validate_recording_refs(
        db,
        game_id=payload.game_id,
        storage_volume_id=payload.storage_volume_id,
    )

    data = payload.model_dump(exclude={"media_metadata", "file_versions"})
    if data.get("workflow_status") == "completed" and data.get("completed_at") is None:
        data["completed_at"] = utcnow()
    elif data.get("workflow_status", "active") == "active":
        data["completed_at"] = None
    recording = Recording(**data)

    if payload.media_metadata is not None:
        recording.media_metadata = MediaMetadata(**payload.media_metadata.model_dump())

    if payload.file_versions:
        seen_versions: set[int] = set()
        for fv in payload.file_versions:
            if fv.version_number in seen_versions:
                raise ConflictError(f"Duplicate file version_number {fv.version_number} in request.")
            seen_versions.add(fv.version_number)
            if fv.storage_volume_id is not None:
                get_storage_volume(db, fv.storage_volume_id)
            recording.file_versions.append(RecordingFileVersion(**fv.model_dump()))

    db.add(recording)
    commit_or_conflict(
        db,
        "Recording conflicts with an existing (storage_volume_id, relative_path) or file version.",
    )
    return get_recording(db, recording.id)


def list_recordings(
    db: Session,
    *,
    game_id: int | None = None,
    storage_volume_id: int | None = None,
    availability: str | None = None,
    review_status: str | None = None,
    workflow_status: str | None = None,
    attention_only: bool = False,
    processing_only: bool = False,
    include_deleted: bool = False,
    search: str | None = None,
    sort_by: str = "created_at",
    sort_dir: SortDirection = "desc",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Recording], int]:
    stmt = select(Recording)
    if not include_deleted:
        stmt = stmt.where(Recording.is_deleted.is_(False))
    if game_id is not None:
        stmt = stmt.where(Recording.game_id == game_id)
    if storage_volume_id is not None:
        stmt = stmt.where(Recording.storage_volume_id == storage_volume_id)
    if availability:
        stmt = stmt.where(Recording.availability == availability)
    if review_status:
        stmt = stmt.where(Recording.review_status == review_status)
    if workflow_status:
        stmt = stmt.where(Recording.workflow_status == workflow_status)
    if attention_only:
        stmt = stmt.where(Recording.availability.in_(("missing", "offline", "disconnected", "changed")))
    if processing_only:
        stmt = stmt.where(Recording.availability.in_(("pending_ingest", "unverified")))
    if search and search.strip():
        pattern = f"%{escape_like(search.strip())}%"
        game_match = exists(
            select(1).where(
                Game.id == Recording.game_id,
                Game.title.ilike(pattern, escape="\\"),
            )
        )
        project_match = exists(
            select(1)
            .select_from(ProjectRecording)
            .join(Project, Project.id == ProjectRecording.project_id)
            .where(
                ProjectRecording.recording_id == Recording.id,
                Project.name.ilike(pattern, escape="\\"),
            )
        )
        stmt = stmt.where(
            or_(
                Recording.filename.ilike(pattern, escape="\\"),
                Recording.original_filename.ilike(pattern, escape="\\"),
                Recording.relative_path.ilike(pattern, escape="\\"),
                Recording.sha256.ilike(pattern, escape="\\"),
                game_match,
                project_match,
            )
        )

    total = count_total(db, stmt)
    order_clause = resolve_sort_clause(sort_by, sort_dir, RECORDING_SORT_COLUMNS)
    items_stmt = (
        stmt.options(*_recording_eager_options())
        .order_by(order_clause, Recording.id.desc())
        .limit(limit)
        .offset(offset)
    )
    items = list(db.execute(items_stmt).scalars().unique().all())
    return items, total


def get_recording(db: Session, recording_id: int) -> Recording:
    stmt = (
        select(Recording)
        .options(*_recording_eager_options())
        .where(Recording.id == recording_id)
    )
    recording = db.execute(stmt).scalar_one_or_none()
    if recording is None:
        raise NotFoundError(f"Recording {recording_id} not found.")
    return recording


def update_recording(
    db: Session,
    recording_id: int,
    payload: RecordingUpdate,
) -> Recording:
    recording = get_recording(db, recording_id)
    previous_workflow_status = recording.workflow_status
    updates = payload.model_dump(exclude_unset=True)

    has_media_update = "media_metadata" in updates
    media_update = updates.pop("media_metadata", None)

    if "game_id" in updates and updates["game_id"] is not None:
        get_game(db, updates["game_id"])
    if "storage_volume_id" in updates and updates["storage_volume_id"] is not None:
        get_storage_volume(db, updates["storage_volume_id"])

    apply_updates(
        recording,
        updates,
        non_nullable_fields=frozenset(
            {"filename", "relative_path", "availability", "review_status", "workflow_status", "is_deleted"}
        ),
    )

    if recording.workflow_status == "completed":
        if previous_workflow_status != "completed" or recording.completed_at is None:
            recording.completed_at = utcnow()
    elif previous_workflow_status == "completed" or recording.completed_at is not None:
        recording.completed_at = None

    if has_media_update:
        if media_update is None:
            recording.media_metadata = None
        elif recording.media_metadata is None:
            recording.media_metadata = MediaMetadata(**media_update)
        else:
            apply_updates(recording.media_metadata, media_update, non_nullable_fields=frozenset({"is_hdr"}))

    commit_or_conflict(db, "Update conflicts with an existing (storage_volume_id, relative_path).")
    return get_recording(db, recording_id)


def complete_recording(db: Session, recording_id: int) -> Recording:
    """Manually mark a recording as completed so it moves into History without touching files."""
    return update_recording(db, recording_id, RecordingUpdate(workflow_status="completed"))


def restore_recording(db: Session, recording_id: int) -> Recording:
    """Restore a completed recording back to active Recordings without duplicating rows or touching files."""
    return update_recording(db, recording_id, RecordingUpdate(workflow_status="active"))


def delete_recording(db: Session, recording_id: int) -> None:
    recording = get_recording(db, recording_id)
    db.delete(recording)
    db.commit()
