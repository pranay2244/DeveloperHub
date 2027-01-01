from __future__ import annotations

import errno
import hashlib
import mimetypes
import os
import secrets
import stat as stat_module
import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.gamecut.models import (
    AnalysisPlan,
    MediaMetadata,
    Recording,
    RecordingFileVersion,
    StorageVolume,
)
from app.modules.gamecut.schemas.catalog import (
    RecordingBatchRelinkItem,
    RecordingBatchRelinkRequest,
    RecordingBatchRelinkResponse,
    RecordingFingerprintStatusResponse,
    RecordingRegisterItemResult,
    RecordingRegisterRequest,
    RecordingRegisterResponse,
    RecordingRelinkRequest,
    RecordingRelinkResponse,
    RecordingReplaceSourcePreview,
    RecordingReplaceSourceResponse,
    RecordingVerifyResponse,
    ScanFolderResponse,
    ScannedVideoItem,
)
from app.modules.gamecut.services import (
    catalog_service,
    ingest_service,
    thumbnail_service,
    volume_discovery_service,
)
from app.modules.gamecut.services.exceptions import (
    GameCutServiceError,
    NotFoundError,
    ValidationError,
    VolumeUnavailableError,
)

_HASH_CHUNK_BYTES = 1024 * 1024  # 1 MiB bounded streaming reads
_FILE_READ_OPEN_FLAGS = (
    os.O_RDONLY
    | getattr(os, "O_NOFOLLOW", 0)
    | getattr(os, "O_NONBLOCK", 0)
    | getattr(os, "O_CLOEXEC", 0)
)
_DIRECTORY_OPEN_FLAGS = (
    os.O_RDONLY
    | getattr(os, "O_DIRECTORY", 0)
    | getattr(os, "O_NOFOLLOW", 0)
    | getattr(os, "O_CLOEXEC", 0)
)

_METADATA_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="gamecut-metadata")
_SCAN_SESSIONS_LOCK = threading.Lock()
_PREVIEW_THUMB_LOCK = threading.Lock()


@dataclass(frozen=True)
class SourceFileIdentity:
    source_path: str
    filename: str
    file_extension: str
    media_type: str
    file_size_bytes: int
    source_mtime_ns: int
    source_modified_at: datetime
    source_device_id: str | None
    source_inode: str | None


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _is_permission_error(exc: OSError) -> bool:
    return isinstance(exc, PermissionError) or exc.errno in {errno.EACCES, errno.EPERM}


def compute_volume_identity(volume: StorageVolume | None, resolved_root: Path) -> str:
    """Derive a stable identifier for a registered volume (persisted independently of mount path)."""
    if volume is not None and volume.volume_key:
        return f"vol:{volume.volume_key}"
    if volume is not None:
        return f"vol-id:{volume.id}"
    try:
        st = os.stat(resolved_root)
        return f"fs-dev:{st.st_dev}"
    except OSError:
        return "local:default"


def detect_media_type(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    guessed, _ = mimetypes.guess_type(filename)
    if guessed:
        return guessed
    fallback = {
        ".mkv": "video/x-matroska",
        ".mp4": "video/mp4",
        ".m4v": "video/mp4",
        ".mov": "video/quicktime",
        ".webm": "video/webm",
        ".avi": "video/x-msvideo",
        ".ts": "video/mp2t",
        ".m2ts": "video/mp2t",
        ".mpg": "video/mpeg",
        ".mpeg": "video/mpeg",
    }
    return fallback.get(ext, "application/octet-stream")


def _assert_contained_regular_file(root: Path, candidate_path: Path, settings: Settings) -> Path:
    root_real = os.path.realpath(os.fspath(root))
    cand_real = os.path.realpath(os.fspath(candidate_path))
    if not cand_real.startswith(root_real + os.sep):
        raise ValidationError("Path escapes the approved storage root.")
    resolved = Path(cand_real)
    ingest_service._assert_not_game_images_path(resolved, settings)
    return resolved


def capture_file_identity(file_path: Path) -> SourceFileIdentity:
    """Inspect a regular file via O_NOFOLLOW + fstat without copying or modifying it."""
    canonical = os.path.realpath(os.fspath(file_path))
    fd = os.open(canonical, _FILE_READ_OPEN_FLAGS)
    try:
        st = os.fstat(fd)
    finally:
        os.close(fd)

    if not stat_module.S_ISREG(st.st_mode):
        raise ValidationError(f"Source path '{Path(canonical).name}' is not a regular file.")

    filename = Path(canonical).name
    ext = Path(filename).suffix.lower()
    return SourceFileIdentity(
        source_path=canonical,
        filename=filename,
        file_extension=ext,
        media_type=detect_media_type(filename),
        file_size_bytes=int(st.st_size),
        source_mtime_ns=int(st.st_mtime_ns),
        source_modified_at=datetime.fromtimestamp(st.st_mtime, tz=timezone.utc),
        source_device_id=str(st.st_dev) if st.st_dev is not None else None,
        source_inode=str(st.st_ino) if st.st_ino is not None else None,
    )


def stream_sha256_file(
    file_path: Path,
    *,
    chunk_size: int = _HASH_CHUNK_BYTES,
    on_progress: Callable[[int, int, int], None] | None = None,
) -> tuple[str, int]:
    """Stream SHA-256 hash in bounded chunks without loading the whole file or writing temp files."""
    canonical = os.path.realpath(os.fspath(file_path))
    fd = os.open(canonical, _FILE_READ_OPEN_FLAGS)
    digest = hashlib.sha256()
    bytes_read = 0
    last_reported_pct = -1

    with os.fdopen(fd, "rb") as handle:
        st = os.fstat(handle.fileno())
        if not stat_module.S_ISREG(st.st_mode):
            raise ValidationError("Source path is not a regular file.")
        total_size = int(st.st_size)

        while True:
            chunk = handle.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
            bytes_read += len(chunk)
            if on_progress is not None:
                pct = 100 if total_size <= 0 else min(99, int((bytes_read * 100) / total_size))
                if pct != last_reported_pct:
                    last_reported_pct = pct
                    on_progress(bytes_read, total_size, pct)

    if on_progress is not None:
        on_progress(bytes_read, bytes_read, 100)
    return digest.hexdigest(), bytes_read


def _metadata_matches_identity(recording: Recording, identity: SourceFileIdentity) -> bool:
    """Return True when cached size, nanosecond mtime, device, and inode match."""
    if recording.file_size_bytes is None or recording.source_mtime_ns is None:
        return False
    if int(recording.file_size_bytes) != identity.file_size_bytes:
        return False
    if int(recording.source_mtime_ns) != identity.source_mtime_ns:
        return False
    if recording.source_device_id is not None and identity.source_device_id is not None:
        if recording.source_device_id != identity.source_device_id:
            return False
    if recording.source_inode is not None and identity.source_inode is not None:
        if recording.source_inode != identity.source_inode:
            return False
    return True


def _collect_folder_relative_paths_with_mtime(
    root: Path,
    folder_subpath: str | None,
    *,
    recursive: bool,
    settings: Settings,
) -> tuple[list[str], int | None]:
    """Walk an approved directory safely without following symlinks and collect supported videos + root mtime."""
    rel_dir = ingest_service.validate_relative_path(folder_subpath or "", allow_empty=True)
    rel_parts = () if rel_dir == Path(".") else tuple(rel_dir.parts)
    if rel_parts:
        _assert_contained_regular_file(root, root.joinpath(*rel_parts), settings)

    root_fd = os.open(root, _DIRECTORY_OPEN_FLAGS)
    try:
        scan_fd = ingest_service._open_directory_chain(root_fd, rel_parts, create=False)
    finally:
        os.close(root_fd)

    collected: list[str] = []
    root_mtime_ns: int | None = None
    stack: list[tuple[int, tuple[str, ...]]] = [(scan_fd, rel_parts)]
    try:
        try:
            root_mtime_ns = os.fstat(scan_fd).st_mtime_ns
        except OSError:
            root_mtime_ns = None
        while stack:
            current_fd, parent_parts = stack.pop()
            try:
                with os.scandir(current_fd) as iterator:
                    entries = sorted(
                        (e.name, e.is_dir(follow_symlinks=False))
                        for e in iterator
                        if e.name and not e.name.startswith(".")
                    )
            except OSError:
                os.close(current_fd)
                continue

            child_dirs: list[tuple[int, tuple[str, ...]]] = []
            for name, is_dir in entries:
                if is_dir:
                    if not recursive:
                        continue
                    candidate_dir = root.joinpath(*(parent_parts + (name,)))
                    if ingest_service._is_game_images_path(candidate_dir, settings):
                        continue
                    try:
                        child_fd = os.open(name, _DIRECTORY_OPEN_FLAGS, dir_fd=current_fd)
                    except OSError:
                        continue
                    child_dirs.append((child_fd, parent_parts + (name,)))
                    continue

                if name.endswith(".part") or name.endswith(".tmp"):
                    continue
                ext = Path(name).suffix.lower()
                if ext not in ingest_service._ALLOWED_EXT_SET:
                    continue
                try:
                    file_fd = os.open(name, _FILE_READ_OPEN_FLAGS, dir_fd=current_fd)
                except OSError:
                    continue
                try:
                    st = os.fstat(file_fd)
                    if not stat_module.S_ISREG(st.st_mode):
                        continue
                finally:
                    os.close(file_fd)
                collected.append(Path(*(parent_parts + (name,))).as_posix())

            os.close(current_fd)
            stack.extend(reversed(child_dirs))
    finally:
        for fd, _ in stack:
            try:
                os.close(fd)
            except OSError:
                pass

    collected.sort()
    return collected, root_mtime_ns


def _collect_folder_relative_paths(
    root: Path,
    folder_subpath: str | None,
    *,
    recursive: bool,
    settings: Settings,
) -> list[str]:
    """Walk an approved directory safely without following symlinks and collect supported videos."""
    collected, _ = _collect_folder_relative_paths_with_mtime(
        root,
        folder_subpath,
        recursive=recursive,
        settings=settings,
    )
    return collected


def compute_and_persist_fingerprint(
    db: Session,
    settings: Settings,
    recording_id: int,
    *,
    chunk_size: int = _HASH_CHUNK_BYTES,
) -> Recording:
    """Compute SHA-256 fingerprint for a referenced recording directly against its source file."""
    recording = catalog_service.get_recording(db, recording_id)
    if not recording.source_path:
        recording.fingerprint_status = "failed"
        recording.fingerprint_error = "No canonical source path is stored for this recording."
        db.commit()
        return recording

    try:
        root, _volume = ingest_service.resolve_storage_root(
            db,
            settings,
            recording.storage_volume_id,
            create_if_default_missing=False,
        )
        resolved = _assert_contained_regular_file(root, Path(recording.source_path), settings)
    except VolumeUnavailableError as exc:
        msg = exc.message
        recording.fingerprint_status = "failed"
        recording.fingerprint_error = msg
        if "permission denied" not in msg.lower():
            recording.availability = "disconnected"
        db.commit()
        return recording
    except GameCutServiceError as exc:
        recording.fingerprint_status = "failed"
        recording.fingerprint_error = exc.message
        db.commit()
        return recording

    recording.fingerprint_status = "in_progress"
    recording.fingerprint_progress_pct = 0
    recording.fingerprint_error = None
    db.commit()

    def _update_progress(_read: int, _total: int, pct: int) -> None:
        # Update progress at coarse increments to reduce SQLite write churn on huge files.
        if pct == 100 or (recording.fingerprint_progress_pct or 0) + 10 <= pct:
            recording.fingerprint_progress_pct = pct
            db.commit()

    try:
        digest, byte_count = stream_sha256_file(
            resolved,
            chunk_size=chunk_size,
            on_progress=_update_progress,
        )
        identity = capture_file_identity(resolved)
    except PermissionError:
        recording.fingerprint_status = "failed"
        recording.fingerprint_error = volume_discovery_service.build_macos_permission_guidance()
        db.commit()
        return recording
    except FileNotFoundError:
        recording.fingerprint_status = "failed"
        recording.fingerprint_error = "Source file is missing."
        recording.availability = "missing"
        db.commit()
        return recording
    except OSError as exc:
        recording.fingerprint_status = "failed"
        if _is_permission_error(exc):
            recording.fingerprint_error = volume_discovery_service.build_macos_permission_guidance()
        else:
            recording.fingerprint_error = f"Could not read source file: {exc.strerror or exc}"
        db.commit()
        return recording

    now = _utcnow()
    # Never silently overwrite an existing baseline SHA-256 with a different file hash.
    if recording.sha256 and recording.sha256 != digest:
        recording.availability = "changed"
        recording.fingerprint_status = "ready"
        recording.fingerprint_progress_pct = 100
        recording.fingerprint_error = (
            "Source file content differs from the originally stored SHA-256 fingerprint."
        )
        recording.last_verified_at = now
        db.commit()
        return recording

    recording.sha256 = digest
    recording.file_size_bytes = byte_count
    recording.source_mtime_ns = identity.source_mtime_ns
    recording.source_modified_at = identity.source_modified_at
    recording.source_device_id = identity.source_device_id
    recording.source_inode = identity.source_inode
    recording.fingerprint_status = "ready"
    recording.fingerprint_progress_pct = 100
    recording.fingerprint_error = None
    recording.availability = "available"
    recording.last_verified_at = now

    for fv in recording.file_versions:
        if fv.is_current and fv.role == "source":
            fv.sha256 = digest
            fv.file_size_bytes = byte_count
            fv.is_available = True

    db.commit()
    return catalog_service.get_recording(db, recording_id)


def _needs_metadata_probe(recording: Recording, *, force: bool = False) -> bool:
    if not recording.source_path:
        return False
    if force:
        return True
    meta = recording.media_metadata
    has_codec = bool(meta and meta.video_codec and meta.video_codec.strip().lower() != "unknown")
    has_dims = bool(meta and meta.width and meta.height)
    has_duration = recording.duration_seconds is not None and recording.duration_seconds > 0
    return not (has_codec and has_dims and has_duration)


def _probe_and_persist_metadata(
    db: Session,
    settings: Settings,
    recording_id: int,
    *,
    force: bool = False,
) -> bool:
    """Populate duration, resolution, codec, and technical metadata in the background when FFprobe is available."""
    if not ingest_service.find_ffprobe_binary():
        return False
    recording = catalog_service.get_recording(db, recording_id)
    if not _needs_metadata_probe(recording, force=force):
        return False
    resolved = Path(recording.source_path)  # type: ignore[arg-type]
    if not resolved.exists():
        return False
    try:
        duration, metadata_fields = ingest_service.probe_media_metadata(
            resolved,
            fallback_extension=recording.file_extension or resolved.suffix.lower(),
        )
    except Exception:
        return False
    updated = False
    if duration is not None and (force or recording.duration_seconds is None):
        recording.duration_seconds = duration
        updated = True
    if recording.media_metadata is None:
        recording.media_metadata = MediaMetadata(**metadata_fields)
        updated = True
    else:
        for key, value in metadata_fields.items():
            if value is not None and hasattr(recording.media_metadata, key):
                current_val = getattr(recording.media_metadata, key)
                if force or current_val is None or current_val == "":
                    setattr(recording.media_metadata, key, value)
                    updated = True
    for fv in recording.file_versions:
        if fv.is_current and fv.role == "source" and duration is not None:
            if force or fv.duration_seconds is None:
                fv.duration_seconds = duration
                updated = True
    if updated:
        db.commit()
    return updated


def _run_background_metadata_probe(
    session_factory: sessionmaker[Session],
    settings: Settings,
    recording_id: int,
    *,
    force: bool = False,
) -> None:
    db = session_factory()
    try:
        _probe_and_persist_metadata(db, settings, recording_id, force=force)
    except Exception:
        db.rollback()
    finally:
        db.close()


def _generate_background_thumbnail(
    db: Session,
    settings: Settings,
    recording_id: int,
) -> None:
    """Lazily generate and cache a thumbnail in the background without blocking ingestion."""
    recording = catalog_service.get_recording(db, recording_id)
    if not recording.source_path:
        return
    try:
        thumbnail_service.get_or_generate_thumbnail(
            settings,
            Path(recording.source_path),
            sha256=recording.sha256,
            file_size_bytes=recording.file_size_bytes,
            source_mtime_ns=recording.source_mtime_ns,
        )
    except Exception:
        # Thumbnail generation is best-effort and must never fail ingestion or hashing.
        return


def enqueue_fingerprint_task(
    session_factory: sessionmaker[Session] | None,
    settings: Settings,
    recording_id: int,
    *,
    db: Session | None = None,
    force_requeue: bool = False,
) -> int | None:
    """Persist a durable RecordingFingerprintTask for the standalone GameCut worker.

    Fast metadata probing (codec/duration/resolution) still runs immediately on the
    lightweight metadata pool, while SHA-256 hashing is strictly worker-executed so
    tasks survive API restarts, enforce retries/leases, and never create fake Productions.
    """
    from app.modules.gamecut.services import fingerprint_task_service

    task_id: int | None = None
    if db is not None:
        task = fingerprint_task_service.enqueue_fingerprint_task_record(
            db,
            recording_id,
            force_requeue=force_requeue,
        )
        task_id = task.id
    elif session_factory is not None:
        task_db = session_factory()
        try:
            task = fingerprint_task_service.enqueue_fingerprint_task_record(
                task_db,
                recording_id,
                force_requeue=force_requeue,
            )
            task_id = task.id
        finally:
            task_db.close()

    if session_factory is not None:
        _METADATA_EXECUTOR.submit(
            _run_background_metadata_probe,
            session_factory,
            settings,
            recording_id,
        )
    return task_id


def enqueue_missing_metadata_probes(
    db: Session,
    settings: Settings,
    session_factory: sessionmaker[Session] | None,
    *,
    recording_ids: list[int] | None = None,
    force: bool = False,
) -> dict[str, object]:
    """Queue parallel background ffprobe jobs for recordings missing codec/duration/resolution."""
    ffprobe_available = bool(ingest_service.find_ffprobe_binary())
    if not ffprobe_available:
        return {
            "ffprobe_available": False,
            "queued_count": 0,
            "skipped_count": len(recording_ids) if recording_ids else 0,
            "recording_ids": [],
        }

    stmt = select(Recording).where(Recording.is_deleted.is_(False))
    if recording_ids:
        stmt = stmt.where(Recording.id.in_(recording_ids))
    else:
        stmt = stmt.where(Recording.workflow_status == "active")
    rows = list(db.execute(stmt.order_by(Recording.id.asc())).scalars().all())

    queued_ids: list[int] = []
    skipped_count = 0
    for rec in rows:
        if not _needs_metadata_probe(rec, force=force):
            skipped_count += 1
            continue
        if session_factory is not None:
            _METADATA_EXECUTOR.submit(
                _run_background_metadata_probe,
                session_factory,
                settings,
                rec.id,
                force=force,
            )
            queued_ids.append(rec.id)
        else:
            _probe_and_persist_metadata(db, settings, rec.id, force=force)
            queued_ids.append(rec.id)

    return {
        "ffprobe_available": True,
        "queued_count": len(queued_ids),
        "skipped_count": skipped_count,
        "recording_ids": queued_ids,
    }


def register_source_recordings(
    db: Session,
    settings: Settings,
    payload: RecordingRegisterRequest,
    *,
    session_factory: sessionmaker[Session] | None = None,
) -> RecordingRegisterResponse:
    """Register existing video files by source reference without copying a single byte."""
    if payload.game_id is not None:
        catalog_service.get_game(db, payload.game_id)

    if not payload.relative_paths and payload.folder_subpath is None:
        raise ValidationError("Select at least one video file or a folder to register.")

    root, volume = ingest_service.resolve_storage_root(
        db,
        settings,
        payload.storage_volume_id,
        create_if_default_missing=False,
    )
    effective_volume_id = volume.id if volume is not None else None
    volume_identity = compute_volume_identity(volume, root)
    notes = payload.notes.strip() if isinstance(payload.notes, str) and payload.notes.strip() else None

    target_paths: list[str] = list(payload.relative_paths)
    if payload.folder_subpath is not None:
        target_paths.extend(
            _collect_folder_relative_paths(
                root,
                payload.folder_subpath,
                recursive=payload.recursive,
                settings=settings,
            )
        )

    if not target_paths:
        raise ValidationError("No supported video files were found in the selected location.")

    results: list[RecordingRegisterItemResult] = []
    seen_in_batch: set[str] = set()
    registered_count = 0
    updated_count = 0
    skipped_count = 0
    error_count = 0
    fingerprints_queued = 0

    # Preload existing recordings once to avoid N+1 queries during large batch inserts.
    existing_all = list(db.execute(select(Recording)).scalars().all())
    by_vol_rel: dict[tuple[int | None, str], Recording] = {}
    by_source_path: dict[str, Recording] = {}
    for rec in existing_all:
        # Prefer active records over soft-deleted ones if both exist.
        vr_key = (rec.storage_volume_id, rec.relative_path)
        prev_vr = by_vol_rel.get(vr_key)
        if prev_vr is None or (prev_vr.is_deleted and not rec.is_deleted):
            by_vol_rel[vr_key] = rec
        if rec.source_path:
            sp_key = os.path.realpath(rec.source_path)
            prev_sp = by_source_path.get(sp_key)
            if prev_sp is None or (prev_sp.is_deleted and not rec.is_deleted):
                by_source_path[sp_key] = rec

    # Track staged items so we can commit ALL DB rows in ONE fast transaction
    # before starting any background probe, SHA-256 hash, or thumbnail jobs.
    staged_entries: list[tuple[str, str, Recording, SourceFileIdentity]] = []
    staged_object_ids: set[int] = set()
    now = _utcnow()

    for raw_rel in target_paths:
        fallback_name = raw_rel.strip().replace("\\", "/").rsplit("/", 1)[-1] or raw_rel
        try:
            rel_obj = ingest_service.validate_relative_path(raw_rel)
            rel_posix = rel_obj.as_posix()
            if rel_posix in seen_in_batch:
                skipped_count += 1
                results.append(
                    RecordingRegisterItemResult(
                        relative_path=rel_posix,
                        filename=rel_obj.name,
                        status="skipped_duplicate",
                        reason="Duplicate path in registration request.",
                    )
                )
                continue
            seen_in_batch.add(rel_posix)

            ext = ingest_service.validate_video_extension(rel_obj.name)
            resolved = _assert_contained_regular_file(root, root / rel_obj, settings)
            if not resolved.exists():
                raise NotFoundError(f"Source file '{rel_posix}' does not exist.")

            identity = capture_file_identity(resolved)

            # Match existing recording by (storage_volume_id, relative_path) or canonical source_path.
            existing = by_vol_rel.get((effective_volume_id, rel_posix))
            if existing is None:
                existing = by_source_path.get(identity.source_path)

            if existing is not None and id(existing) in staged_object_ids:
                skipped_count += 1
                results.append(
                    RecordingRegisterItemResult(
                        relative_path=rel_posix,
                        source_path=identity.source_path,
                        filename=identity.filename,
                        status="skipped_duplicate",
                        recording_id=existing.id,
                        reason="Duplicate source path in registration request.",
                    )
                )
                continue

            if payload.probe_metadata:
                duration, metadata_fields = ingest_service.probe_media_metadata(
                    resolved,
                    fallback_extension=ext,
                )
            else:
                duration = None
                metadata_fields = {"container_format": ext.lstrip("."), "is_hdr": False}

            if existing is not None:
                # Upsert existing record cleanly without creating duplicates or erroring.
                existing.storage_volume_id = effective_volume_id
                existing.volume_identity = volume_identity
                existing.relative_path = rel_posix
                existing.source_path = identity.source_path
                existing.filename = identity.filename
                existing.file_extension = identity.file_extension
                existing.media_type = identity.media_type
                existing.file_size_bytes = identity.file_size_bytes
                existing.source_mtime_ns = identity.source_mtime_ns
                existing.source_modified_at = identity.source_modified_at
                existing.source_device_id = identity.source_device_id
                existing.source_inode = identity.source_inode
                if payload.game_id is not None:
                    existing.game_id = payload.game_id
                if notes is not None:
                    existing.notes = notes
                if duration is not None:
                    existing.duration_seconds = duration
                if existing.is_deleted:
                    existing.is_deleted = False
                    existing.workflow_status = "active"
                    existing.completed_at = None
                if existing.media_metadata is None:
                    existing.media_metadata = MediaMetadata(**metadata_fields)
                elif payload.probe_metadata:
                    for key, value in metadata_fields.items():
                        if value is not None and hasattr(existing.media_metadata, key):
                            setattr(existing.media_metadata, key, value)
                updated_fv = False
                for fv in existing.file_versions:
                    if fv.is_current and fv.role == "source":
                        fv.storage_volume_id = effective_volume_id
                        fv.relative_path = rel_posix
                        fv.filename = identity.filename
                        fv.file_size_bytes = identity.file_size_bytes
                        if duration is not None:
                            fv.duration_seconds = duration
                        fv.is_available = True
                        if notes is not None:
                            fv.notes = notes
                        updated_fv = True
                if not updated_fv:
                    next_ver = max((fv.version_number for fv in existing.file_versions), default=0) + 1
                    existing.file_versions.append(
                        RecordingFileVersion(
                            storage_volume_id=effective_volume_id,
                            version_number=next_ver,
                            role="source",
                            relative_path=rel_posix,
                            filename=identity.filename,
                            sha256=existing.sha256,
                            file_size_bytes=identity.file_size_bytes,
                            duration_seconds=duration or existing.duration_seconds,
                            is_current=True,
                            is_available=True,
                            notes=notes,
                        )
                    )
                existing.ingested_at = now
                if payload.wait_for_fingerprint:
                    existing.last_verified_at = now
                    if existing.availability in {"unverified", "missing", "disconnected", "offline"}:
                        existing.availability = "available"
                else:
                    existing.last_verified_at = None
                    existing.availability = "unverified"
                staged_object_ids.add(id(existing))
                staged_entries.append(("updated", rel_posix, existing, identity))
                updated_count += 1
                continue

            recording = Recording(
                game_id=payload.game_id,
                storage_volume_id=effective_volume_id,
                filename=identity.filename,
                original_filename=identity.filename,
                relative_path=rel_posix,
                source_path=identity.source_path,
                volume_identity=volume_identity,
                file_extension=identity.file_extension,
                media_type=identity.media_type,
                source_mtime_ns=identity.source_mtime_ns,
                source_modified_at=identity.source_modified_at,
                source_device_id=identity.source_device_id,
                source_inode=identity.source_inode,
                fingerprint_status="pending",
                fingerprint_progress_pct=0,
                fingerprint_error=None,
                last_verified_at=None,
                sha256=None,
                file_size_bytes=identity.file_size_bytes,
                duration_seconds=duration,
                availability="unverified",
                review_status="unreviewed",
                workflow_status="active",
                completed_at=None,
                ingested_at=now,
                notes=notes,
            )
            recording.media_metadata = MediaMetadata(**metadata_fields)
            recording.file_versions.append(
                RecordingFileVersion(
                    storage_volume_id=effective_volume_id,
                    version_number=1,
                    role="source",
                    relative_path=rel_posix,
                    filename=identity.filename,
                    sha256=None,
                    file_size_bytes=identity.file_size_bytes,
                    duration_seconds=duration,
                    is_current=True,
                    is_available=True,
                    notes=notes,
                )
            )
            db.add(recording)
            by_vol_rel[(effective_volume_id, rel_posix)] = recording
            by_source_path[identity.source_path] = recording
            staged_entries.append(("registered", rel_posix, recording, identity))
            registered_count += 1
        except GameCutServiceError as exc:
            error_count += 1
            results.append(
                RecordingRegisterItemResult(
                    relative_path=raw_rel,
                    filename=fallback_name,
                    status="error",
                    reason=exc.message,
                )
            )
        except PermissionError:
            error_count += 1
            results.append(
                RecordingRegisterItemResult(
                    relative_path=raw_rel,
                    filename=fallback_name,
                    status="error",
                    reason=volume_discovery_service.build_macos_permission_guidance(),
                )
            )
        except OSError as exc:
            error_count += 1
            results.append(
                RecordingRegisterItemResult(
                    relative_path=raw_rel,
                    filename=fallback_name,
                    status="error",
                    reason=(
                        volume_discovery_service.build_macos_permission_guidance()
                        if _is_permission_error(exc)
                        else f"Could not access source file: {exc.strerror or exc}"
                    ),
                )
            )

    # Single atomic batch commit: ALL recording rows are persisted immediately before background work starts.
    if staged_entries:
        db.commit()

    # Phase 2: Post-commit fingerprinting, metadata probe, and thumbnails.
    for entry_status, rel_posix, recording, identity in staged_entries:
        rec_id = recording.id
        if payload.wait_for_fingerprint:
            recording = compute_and_persist_fingerprint(db, settings, rec_id)
        elif session_factory is not None:
            enqueue_fingerprint_task(session_factory, settings, rec_id)
            fingerprints_queued += 1

        fresh = catalog_service.get_recording(db, rec_id)
        serialized = catalog_service.serialize_recording(fresh)
        serialized.file_verified = fresh.availability == "available"
        results.append(
            RecordingRegisterItemResult(
                relative_path=rel_posix,
                source_path=identity.source_path,
                filename=identity.filename,
                status=entry_status,  # type: ignore[arg-type]
                recording_id=rec_id,
                fingerprint_status=fresh.fingerprint_status,  # type: ignore[arg-type]
                reason=(
                    f"Updated existing recording #{rec_id} metadata."
                    if entry_status == "updated"
                    else None
                ),
                recording=serialized,
            )
        )

    return RecordingRegisterResponse(
        registered_count=registered_count,
        updated_count=updated_count,
        skipped_count=skipped_count,
        error_count=error_count,
        fingerprints_queued=fingerprints_queued,
        results=results,
    )


def get_fingerprint_status(db: Session, recording_id: int) -> RecordingFingerprintStatusResponse:
    recording = catalog_service.get_recording(db, recording_id)
    return RecordingFingerprintStatusResponse(
        recording_id=recording.id,
        sha256=recording.sha256,
        fingerprint_status=recording.fingerprint_status,  # type: ignore[arg-type]
        fingerprint_progress_pct=recording.fingerprint_progress_pct,
        fingerprint_error=recording.fingerprint_error,
        availability=recording.availability,  # type: ignore[arg-type]
        last_verified_at=recording.last_verified_at,
    )


def verify_recording_source(
    db: Session,
    settings: Settings,
    recording_id: int,
    *,
    force_hash: bool = False,
) -> RecordingVerifyResponse:
    """Verify source availability & identity using metadata fast-path plus streaming SHA-256."""
    recording = catalog_service.get_recording(db, recording_id)
    now = _utcnow()

    try:
        root, volume = ingest_service.resolve_storage_root(
            db,
            settings,
            recording.storage_volume_id,
            create_if_default_missing=False,
        )
    except VolumeUnavailableError as exc:
        msg = exc.message
        msg_lower = msg.lower()
        if (
            "permission denied" in msg_lower
            or "macos blocked access" in msg_lower
            or "removable volumes" in msg_lower
            or "operation not permitted" in msg_lower
        ):
            guidance = volume_discovery_service.build_macos_permission_guidance()
            recording.last_verified_at = now
            db.commit()
            fresh = catalog_service.get_recording(db, recording_id)
            return RecordingVerifyResponse(
                recording_id=recording.id,
                availability=fresh.availability,  # type: ignore[arg-type]
                fingerprint_status=fresh.fingerprint_status,  # type: ignore[arg-type]
                verified=False,
                rehashed=False,
                reason=msg,
                permission_guidance=guidance,
                source_path=fresh.source_path,
                stored_sha256=fresh.sha256,
                computed_sha256=None,
                checked_at=now,
                recording=catalog_service.serialize_recording(fresh),
            )

        # Drive/root is offline or disconnected — never mark the file itself Missing!
        recording.availability = "disconnected"
        recording.last_verified_at = now
        db.commit()
        fresh = catalog_service.get_recording(db, recording_id)
        return RecordingVerifyResponse(
            recording_id=recording.id,
            availability="disconnected",
            fingerprint_status=fresh.fingerprint_status,  # type: ignore[arg-type]
            verified=False,
            rehashed=False,
            reason=f"Source volume is disconnected or unmounted: {msg}",
            source_path=fresh.source_path,
            stored_sha256=fresh.sha256,
            computed_sha256=None,
            checked_at=now,
            recording=catalog_service.serialize_recording(fresh),
        )

    target_candidate = (
        Path(recording.source_path) if recording.source_path else (root / recording.relative_path)
    )
    try:
        resolved = _assert_contained_regular_file(root, target_candidate, settings)
    except ValidationError as exc:
        recording.availability = "missing"
        recording.last_verified_at = now
        db.commit()
        fresh = catalog_service.get_recording(db, recording_id)
        return RecordingVerifyResponse(
            recording_id=recording.id,
            availability="missing",
            fingerprint_status=fresh.fingerprint_status,  # type: ignore[arg-type]
            verified=False,
            rehashed=False,
            reason=exc.message,
            source_path=recording.source_path,
            stored_sha256=recording.sha256,
            computed_sha256=None,
            checked_at=now,
            recording=catalog_service.serialize_recording(fresh),
        )

    if not resolved.exists():
        recording.availability = "missing"
        recording.last_verified_at = now
        for fv in recording.file_versions:
            if fv.is_current and fv.role == "source":
                fv.is_available = False
        db.commit()
        fresh = catalog_service.get_recording(db, recording_id)
        return RecordingVerifyResponse(
            recording_id=recording.id,
            availability="missing",
            fingerprint_status=fresh.fingerprint_status,  # type: ignore[arg-type]
            verified=False,
            rehashed=False,
            reason="Source volume is connected, but the original file path no longer exists (deleted, moved, or renamed).",
            source_path=recording.source_path or resolved.as_posix(),
            stored_sha256=recording.sha256,
            computed_sha256=None,
            checked_at=now,
            recording=catalog_service.serialize_recording(fresh),
        )

    try:
        identity = capture_file_identity(resolved)
    except PermissionError:
        guidance = volume_discovery_service.build_macos_permission_guidance()
        recording.last_verified_at = now
        db.commit()
        fresh = catalog_service.get_recording(db, recording_id)
        return RecordingVerifyResponse(
            recording_id=recording.id,
            availability=fresh.availability,  # type: ignore[arg-type]
            fingerprint_status=fresh.fingerprint_status,  # type: ignore[arg-type]
            verified=False,
            rehashed=False,
            reason=f"Permission denied accessing source file. {guidance}",
            permission_guidance=guidance,
            source_path=resolved.as_posix(),
            stored_sha256=recording.sha256,
            computed_sha256=None,
            checked_at=now,
            recording=catalog_service.serialize_recording(fresh),
        )

    # Fast path: valid baseline hash AND unchanged file identity metadata.
    if not force_hash and recording.sha256 and _metadata_matches_identity(recording, identity):
        recording.availability = "available"
        recording.fingerprint_status = "ready"
        recording.fingerprint_progress_pct = 100
        recording.fingerprint_error = None
        recording.last_verified_at = now
        db.commit()
        fresh = catalog_service.get_recording(db, recording_id)
        serialized = catalog_service.serialize_recording(fresh)
        serialized.file_verified = True
        return RecordingVerifyResponse(
            recording_id=recording.id,
            availability="available",
            fingerprint_status="ready",
            verified=True,
            rehashed=False,
            reason="Source file is accessible and cached filesystem identity matches baseline.",
            source_path=fresh.source_path or identity.source_path,
            stored_sha256=fresh.sha256,
            computed_sha256=None,
            checked_at=now,
            recording=serialized,
        )

    # Metadata changed, no baseline hash yet, or forced full verification -> stream SHA-256.
    computed_hash, byte_count = stream_sha256_file(resolved)
    if recording.sha256 and computed_hash != recording.sha256:
        recording.availability = "changed"
        recording.fingerprint_error = (
            "File content SHA-256 differs from the original baseline fingerprint."
        )
        recording.last_verified_at = now
        db.commit()
        fresh = catalog_service.get_recording(db, recording_id)
        return RecordingVerifyResponse(
            recording_id=recording.id,
            availability="changed",
            fingerprint_status=fresh.fingerprint_status,  # type: ignore[arg-type]
            verified=False,
            rehashed=True,
            reason="File exists at the stored path, but its SHA-256 content fingerprint has changed.",
            source_path=recording.source_path or identity.source_path,
            stored_sha256=recording.sha256,
            computed_sha256=computed_hash,
            checked_at=now,
            recording=catalog_service.serialize_recording(fresh),
        )

    # Matches baseline (or establishes baseline for legacy rows).
    recording.sha256 = recording.sha256 or computed_hash
    recording.source_path = identity.source_path
    recording.volume_identity = recording.volume_identity or compute_volume_identity(volume, root)
    recording.file_extension = identity.file_extension
    recording.media_type = identity.media_type
    recording.file_size_bytes = byte_count
    recording.source_mtime_ns = identity.source_mtime_ns
    recording.source_modified_at = identity.source_modified_at
    recording.source_device_id = identity.source_device_id
    recording.source_inode = identity.source_inode
    recording.fingerprint_status = "ready"
    recording.fingerprint_progress_pct = 100
    recording.fingerprint_error = None
    recording.availability = "available"
    recording.last_verified_at = now
    for fv in recording.file_versions:
        if fv.is_current and fv.role == "source":
            fv.sha256 = recording.sha256
            fv.file_size_bytes = byte_count
            fv.is_available = True
    db.commit()
    fresh = catalog_service.get_recording(db, recording_id)
    serialized = catalog_service.serialize_recording(fresh)
    serialized.file_verified = True
    return RecordingVerifyResponse(
        recording_id=recording.id,
        availability="available",
        fingerprint_status="ready",
        verified=True,
        rehashed=True,
        reason="Source file verified via streaming SHA-256 fingerprint.",
        source_path=fresh.source_path,
        stored_sha256=fresh.sha256,
        computed_sha256=computed_hash,
        checked_at=now,
        recording=serialized,
    )


def relink_recording_source(
    db: Session,
    settings: Settings,
    recording_id: int,
    payload: RecordingRelinkRequest,
) -> RecordingRelinkResponse:
    """Relink a recording to a moved/renamed file only when SHA-256 matches baseline exactly."""
    recording = catalog_service.get_recording(db, recording_id)
    root, volume = ingest_service.resolve_storage_root(
        db,
        settings,
        payload.storage_volume_id,
        create_if_default_missing=False,
    )
    rel_obj = ingest_service.validate_relative_path(payload.relative_path)
    rel_posix = rel_obj.as_posix()
    ingest_service.validate_video_extension(rel_obj.name)
    resolved = _assert_contained_regular_file(root, root / rel_obj, settings)
    if not resolved.exists():
        raise NotFoundError(f"Candidate file '{rel_posix}' does not exist in selected storage.")

    identity = capture_file_identity(resolved)
    candidate_hash, byte_count = stream_sha256_file(resolved)
    stored_hash = recording.sha256

    if stored_hash and candidate_hash != stored_hash:
        if not payload.register_as_new:
            return RecordingRelinkResponse(
                status="hash_mismatch",
                matched=False,
                reason=(
                    "The selected file's SHA-256 fingerprint does not match the original recording. "
                    "Baseline metadata was preserved; choose the original file or explicitly register it as a new recording."
                ),
                stored_sha256=stored_hash,
                candidate_sha256=candidate_hash,
                candidate_source_path=identity.source_path,
                recording=catalog_service.serialize_recording(recording),
            )

        # User explicitly requested registering the different file as a separate Recording.
        reg_resp = register_source_recordings(
            db,
            settings,
            RecordingRegisterRequest(
                storage_volume_id=payload.storage_volume_id,
                relative_paths=[rel_posix],
                game_id=payload.game_id if payload.game_id is not None else recording.game_id,
                notes=payload.notes,
                probe_metadata=True,
                wait_for_fingerprint=True,
            ),
        )
        new_rec = reg_resp.results[0].recording if reg_resp.results else None
        return RecordingRelinkResponse(
            status="registered_new",
            matched=False,
            reason="Registered the different file as a separate new recording without modifying the original record.",
            stored_sha256=stored_hash,
            candidate_sha256=candidate_hash,
            candidate_source_path=identity.source_path,
            recording=new_rec,
        )

    # Exact content match (or recording had no baseline hash yet).
    effective_volume_id = volume.id if volume is not None else None
    now = _utcnow()
    recording.storage_volume_id = effective_volume_id
    recording.volume_identity = compute_volume_identity(volume, root)
    recording.relative_path = rel_posix
    recording.source_path = identity.source_path
    recording.filename = identity.filename
    recording.file_extension = identity.file_extension
    recording.media_type = identity.media_type
    recording.file_size_bytes = byte_count
    recording.source_mtime_ns = identity.source_mtime_ns
    recording.source_modified_at = identity.source_modified_at
    recording.source_device_id = identity.source_device_id
    recording.source_inode = identity.source_inode
    recording.sha256 = stored_hash or candidate_hash
    recording.fingerprint_status = "ready"
    recording.fingerprint_progress_pct = 100
    recording.fingerprint_error = None
    recording.availability = "available"
    recording.last_verified_at = now

    for fv in recording.file_versions:
        if fv.is_current and fv.role == "source":
            fv.storage_volume_id = effective_volume_id
            fv.relative_path = rel_posix
            fv.filename = identity.filename
            fv.sha256 = recording.sha256
            fv.file_size_bytes = byte_count
            fv.is_available = True

    db.commit()
    fresh = catalog_service.get_recording(db, recording_id)
    serialized = catalog_service.serialize_recording(fresh)
    serialized.file_verified = True
    return RecordingRelinkResponse(
        status="relinked",
        matched=True,
        reason="Relinked successfully after exact SHA-256 fingerprint verification. Recording ID and all associations were preserved.",
        stored_sha256=fresh.sha256,
        candidate_sha256=candidate_hash,
        candidate_source_path=identity.source_path,
        recording=serialized,
    )


def batch_relink_folder(
    db: Session,
    settings: Settings,
    payload: RecordingBatchRelinkRequest,
) -> RecordingBatchRelinkResponse:
    """Match moved/renamed recordings inside an explicitly selected approved folder by SHA-256."""
    root, volume = ingest_service.resolve_storage_root(
        db,
        settings,
        payload.storage_volume_id,
        create_if_default_missing=False,
    )
    rel_paths = _collect_folder_relative_paths(
        root,
        payload.folder_subpath,
        recursive=payload.recursive,
        settings=settings,
    )

    stmt = select(Recording).where(Recording.is_deleted.is_(False), Recording.sha256.is_not(None))
    if payload.recording_ids:
        stmt = stmt.where(Recording.id.in_(payload.recording_ids))
    else:
        stmt = stmt.where(Recording.availability.in_(("missing", "changed")))
    target_recordings = list(db.execute(stmt).scalars().all())

    by_hash: dict[str, list[tuple[str, Path]]] = {}
    for rel_posix in rel_paths:
        resolved = _assert_contained_regular_file(root, root / rel_posix, settings)
        try:
            digest, _ = stream_sha256_file(resolved)
        except OSError:
            continue
        by_hash.setdefault(digest, []).append((rel_posix, resolved))

    matched_files: set[str] = set()
    relinked: list[RecordingBatchRelinkItem] = []
    ambiguous: list[RecordingBatchRelinkItem] = []
    unmatched_recordings: list[RecordingBatchRelinkItem] = []

    for rec in target_recordings:
        matches = by_hash.get(rec.sha256 or "", [])
        if len(matches) == 1:
            rel_posix, resolved = matches[0]
            previous = rec.source_path
            relink_res = relink_recording_source(
                db,
                settings,
                rec.id,
                RecordingRelinkRequest(
                    storage_volume_id=volume.id if volume is not None else None,
                    relative_path=rel_posix,
                ),
            )
            matched_files.add(rel_posix)
            relinked.append(
                RecordingBatchRelinkItem(
                    recording_id=rec.id,
                    filename=rec.filename,
                    previous_source_path=previous,
                    new_source_path=relink_res.candidate_source_path,
                    reason="Relinked via exact unique SHA-256 match.",
                )
            )
        elif len(matches) > 1:
            ambiguous.append(
                RecordingBatchRelinkItem(
                    recording_id=rec.id,
                    filename=rec.filename,
                    previous_source_path=rec.source_path,
                    candidate_paths=[p.as_posix() for _, p in matches],
                    reason=f"Multiple files ({len(matches)}) matched the stored SHA-256 hash; select one manually.",
                )
            )
        else:
            unmatched_recordings.append(
                RecordingBatchRelinkItem(
                    recording_id=rec.id,
                    filename=rec.filename,
                    previous_source_path=rec.source_path,
                    reason="No file with a matching SHA-256 hash was found in the selected folder.",
                )
            )

    unmatched_files = [
        rel_posix for rel_posix in rel_paths if rel_posix not in matched_files
    ]
    return RecordingBatchRelinkResponse(
        relinked=relinked,
        ambiguous=ambiguous,
        unmatched_recordings=unmatched_recordings,
        unmatched_files=unmatched_files,
    )


_SCAN_DEFAULT_PAGE_SIZE = 200
_SCAN_MAX_PAGE_SIZE = 500
_SCAN_SESSION_TTL_SECONDS = 900.0
_SCAN_MAX_SESSIONS = 16


@dataclass(frozen=True)
class _FolderScanSession:
    token: str
    folder_path: str
    approved_root: str
    storage_volume_id: int | None
    storage_volume_name: str
    recursive: bool
    folder_signature: str
    rel_paths: tuple[str, ...]
    created_at_mono: float
    expires_at_mono: float


_SCAN_SESSIONS: OrderedDict[str, _FolderScanSession] = OrderedDict()
_PREVIEW_THUMB_TOKENS: OrderedDict[str, tuple[str, int, int]] = OrderedDict()
_PREVIEW_THUMB_MAX_TOKENS = 10000


def _purge_expired_scan_sessions(now_mono: float) -> None:
    expired = [key for key, sess in _SCAN_SESSIONS.items() if sess.expires_at_mono <= now_mono]
    for key in expired:
        _SCAN_SESSIONS.pop(key, None)
    while len(_SCAN_SESSIONS) > _SCAN_MAX_SESSIONS:
        _SCAN_SESSIONS.popitem(last=False)


def _compute_folder_signature(
    folder_label: str,
    rel_paths: list[str],
    root_mtime_ns: int | None = None,
) -> str:
    """Stable lightweight digest of folder contents so mid-pagination changes are detected."""
    hasher = hashlib.sha256()
    hasher.update(f"{folder_label}|{len(rel_paths)}".encode("utf-8"))
    if root_mtime_ns is not None:
        hasher.update(f"|{root_mtime_ns}".encode("utf-8"))
    for rel in rel_paths:
        hasher.update(rel.encode("utf-8", errors="replace"))
        hasher.update(b"\n")
    return hasher.hexdigest()


def _encode_scan_cursor(session_token: str, offset: int) -> str:
    return f"{session_token}.{max(0, int(offset))}"


def _decode_scan_cursor(cursor: str) -> tuple[str, int]:
    parts = cursor.strip().split(".")
    if len(parts) != 2 or not parts[0] or not parts[1].isdigit():
        raise ValidationError("Invalid scan pagination cursor. Please re-scan the folder.")
    offset = int(parts[1])
    if offset < 0:
        raise ValidationError("Invalid scan pagination offset. Please re-scan the folder.")
    return parts[0], offset


def _register_preview_thumb_token(source_path: str, file_size_bytes: int, mtime_ns: int) -> str:
    token = hashlib.sha256(f"{source_path}|{file_size_bytes}|{mtime_ns}".encode("utf-8")).hexdigest()[:32]
    with _PREVIEW_THUMB_LOCK:
        if token in _PREVIEW_THUMB_TOKENS:
            _PREVIEW_THUMB_TOKENS.move_to_end(token)
        else:
            while len(_PREVIEW_THUMB_TOKENS) >= _PREVIEW_THUMB_MAX_TOKENS:
                _PREVIEW_THUMB_TOKENS.popitem(last=False)
        _PREVIEW_THUMB_TOKENS[token] = (source_path, file_size_bytes, mtime_ns)
    return token


def resolve_preview_thumbnail_file(settings: Settings, token: str) -> Path | None:
    """Resolve a preview thumbnail strictly from a server-issued scan token (never arbitrary client paths)."""
    cleaned = token.strip().lower()
    with _PREVIEW_THUMB_LOCK:
        entry = _PREVIEW_THUMB_TOKENS.get(cleaned)
        if entry is not None:
            _PREVIEW_THUMB_TOKENS.move_to_end(cleaned)
    if entry is None:
        return None
    source_path, size_bytes, mtime_ns = entry
    return thumbnail_service.get_or_generate_thumbnail(
        settings,
        Path(source_path),
        file_size_bytes=size_bytes,
        source_mtime_ns=mtime_ns,
    )


def find_approved_volume_for_path(
    db: Session,
    settings: Settings,
    resolved_target: Path,
) -> tuple[StorageVolume | None, Path | None]:
    """Return the deepest matching approved StorageVolume/root containing resolved_target."""
    approved_roots = [Path(os.path.realpath(os.fspath(r))) for r in settings.effective_vision_review_media_roots]
    volumes = list(db.execute(select(StorageVolume).order_by(StorageVolume.id.asc())).scalars().all())

    best_vol: StorageVolume | None = None
    best_root: Path | None = None
    best_len = -1

    for vol in volumes:
        if not vol.is_online:
            continue
        vol_root = Path(os.path.realpath(vol.mount_path))
        if not ingest_service._is_volume_root_approved(vol_root, approved_roots, vol, settings):
            continue
        if resolved_target == vol_root or resolved_target.is_relative_to(vol_root):
            root_len = len(vol_root.as_posix())
            if root_len > best_len:
                best_vol = vol
                best_root = vol_root
                best_len = root_len

    if best_root is not None:
        return best_vol, best_root

    for root in approved_roots:
        if resolved_target == root or resolved_target.is_relative_to(root):
            return None, root

    return None, None


def _try_quick_probe_dimensions(file_path: Path) -> tuple[float | None, int | None, int | None]:
    """Optional fast FFprobe call for duration/resolution without blocking when FFprobe is absent."""
    if not ingest_service.find_ffprobe_binary():
        return None, None, None
    try:
        duration, meta = ingest_service.probe_media_metadata(file_path, fallback_extension=file_path.suffix.lower())
        width = meta.get("width")
        height = meta.get("height")
        return duration, (int(width) if width is not None else None), (int(height) if height is not None else None)
    except Exception:
        return None, None, None


def scan_source_folder(
    db: Session,
    settings: Settings,
    folder_path: str,
    *,
    recursive: bool = True,
    probe_metadata: bool = False,
    cursor: str | None = None,
    page_size: int = _SCAN_DEFAULT_PAGE_SIZE,
) -> ScanFolderResponse:
    """Recursively discover supported videos inside a native-picked folder with bounded cursor pagination."""
    raw = folder_path.strip()
    if not raw or "\x00" in raw:
        raise ValidationError("Folder path must not be empty or contain null bytes.")
    candidate = Path(raw)
    if not candidate.is_absolute():
        raise ValidationError("Folder path must be an absolute path.")

    bounded_page_size = max(1, min(int(page_size or _SCAN_DEFAULT_PAGE_SIZE), _SCAN_MAX_PAGE_SIZE))
    resolved = Path(os.path.realpath(os.fspath(candidate)))
    folder_name = resolved.name or resolved.as_posix()
    friendly = volume_discovery_service.friendly_display_path(resolved)

    if volume_discovery_service.is_forbidden_source_path(resolved):
        raise ValidationError("Operating system directories cannot be scanned for recordings.")

    ingest_service._assert_not_game_images_path(resolved, settings)

    probe = volume_discovery_service.probe_volume_access(resolved)
    if probe.access_mode == "permission_denied":
        return ScanFolderResponse(
            status="permission_denied",
            folder_path=resolved.as_posix(),
            folder_name=folder_name,
            friendly_path=friendly,
            permission_guidance=probe.permission_guidance or volume_discovery_service.build_macos_permission_guidance(),
            approval_reason=probe.unavailable_reason,
            page_size=bounded_page_size,
        )
    if probe.access_mode == "unavailable":
        return ScanFolderResponse(
            status="unavailable",
            folder_path=resolved.as_posix(),
            folder_name=folder_name,
            friendly_path=friendly,
            approval_reason=probe.unavailable_reason or "Selected folder does not exist or is unreadable.",
            page_size=bounded_page_size,
        )

    volume, approved_root = find_approved_volume_for_path(db, settings, resolved)
    if approved_root is None:
        return ScanFolderResponse(
            status="needs_approval",
            folder_path=resolved.as_posix(),
            folder_name=folder_name,
            friendly_path=friendly,
            needs_approval=True,
            approval_reason=(
                "This folder is outside StudioDeck's registered source locations. "
                "Approve it to index videos in place without copying them."
            ),
            page_size=bounded_page_size,
        )

    now_mono = time.monotonic()
    folder_subpath: str | None = None
    if resolved != approved_root:
        folder_subpath = resolved.relative_to(approved_root).as_posix()

    scan_session: _FolderScanSession
    offset = 0
    if cursor:
        session_token, offset = _decode_scan_cursor(cursor)
        with _SCAN_SESSIONS_LOCK:
            _purge_expired_scan_sessions(now_mono)
            existing_session = _SCAN_SESSIONS.get(session_token)
            if existing_session is None:
                raise ValidationError(
                    "This scan session has expired or is invalid. Please re-scan the folder to continue."
                )
            if (
                existing_session.folder_path != resolved.as_posix()
                or existing_session.approved_root != approved_root.as_posix()
                or existing_session.recursive != bool(recursive)
            ):
                raise ValidationError(
                    "Scan cursor does not match the requested folder or scan options. Please re-scan."
                )
            _SCAN_SESSIONS.move_to_end(session_token)
            scan_session = existing_session
        # Detect folder content changes without returning duplicate or silently shifted rows.
        current_paths, current_mtime_ns = _collect_folder_relative_paths_with_mtime(
            approved_root,
            folder_subpath,
            recursive=recursive,
            settings=settings,
        )
        current_sig = _compute_folder_signature(resolved.as_posix(), current_paths, current_mtime_ns)
        if current_sig != scan_session.folder_signature:
            with _SCAN_SESSIONS_LOCK:
                _SCAN_SESSIONS.pop(scan_session.token, None)
            raise ValidationError(
                "Folder contents changed since this scan started. Please re-scan to load the updated list."
            )
    else:
        rel_paths, root_mtime_ns = _collect_folder_relative_paths_with_mtime(
            approved_root,
            folder_subpath,
            recursive=recursive,
            settings=settings,
        )
        sig = _compute_folder_signature(resolved.as_posix(), rel_paths, root_mtime_ns)
        session_token = secrets.token_hex(12)
        vol_id_initial = volume.id if volume is not None else None
        scan_session = _FolderScanSession(
            token=session_token,
            folder_path=resolved.as_posix(),
            approved_root=approved_root.as_posix(),
            storage_volume_id=vol_id_initial,
            storage_volume_name=volume.name if volume is not None else "Media",
            recursive=bool(recursive),
            folder_signature=sig,
            rel_paths=tuple(rel_paths),
            created_at_mono=now_mono,
            expires_at_mono=now_mono + _SCAN_SESSION_TTL_SECONDS,
        )
        with _SCAN_SESSIONS_LOCK:
            _purge_expired_scan_sessions(now_mono)
            _SCAN_SESSIONS[session_token] = scan_session

    total_count = len(scan_session.rel_paths)
    if offset > total_count:
        raise ValidationError("Scan pagination offset is out of range. Please re-scan the folder.")

    vol_id = volume.id if volume is not None else scan_session.storage_volume_id
    vol_name = volume.name if volume is not None else scan_session.storage_volume_name

    # Preload existing recording mappings for accurate full-folder counts and fast page lookup.
    existing_rows = db.execute(
        select(Recording.id, Recording.source_path, Recording.storage_volume_id, Recording.relative_path).where(
            Recording.is_deleted.is_(False)
        )
    ).all()
    by_source_path: dict[str, int] = {}
    by_vol_rel: dict[tuple[int | None, str], int] = {}
    for rec_id, rec_source, rec_vol_id, rec_rel in existing_rows:
        if rec_source:
            by_source_path[os.path.realpath(rec_source)] = rec_id
        by_vol_rel[(rec_vol_id, rec_rel)] = rec_id

    registered_total = 0
    for rel_posix in scan_session.rel_paths:
        canonical_guess = os.path.realpath(os.fspath(approved_root / rel_posix))
        if canonical_guess in by_source_path or (vol_id, rel_posix) in by_vol_rel:
            registered_total += 1

    page_slice = scan_session.rel_paths[offset : offset + bounded_page_size]
    items: list[ScannedVideoItem] = []
    for rel_posix in page_slice:
        try:
            abs_path = _assert_contained_regular_file(approved_root, approved_root / rel_posix, settings)
            st = os.stat(abs_path)
        except (GameCutServiceError, OSError):
            continue
        canonical = os.path.realpath(os.fspath(abs_path))
        existing_id = by_source_path.get(canonical) or by_vol_rel.get((vol_id, rel_posix))
        already_reg = existing_id is not None

        try:
            rel_to_picked = Path(canonical).relative_to(resolved)
            rel_folder = rel_to_picked.parent.as_posix()
            if rel_folder == ".":
                rel_folder = ""
        except ValueError:
            rel_folder = Path(rel_posix).parent.as_posix()
            if rel_folder == ".":
                rel_folder = ""

        duration: float | None = None
        width: int | None = None
        height: int | None = None
        if probe_metadata and len(items) < 60:
            duration, width, height = _try_quick_probe_dimensions(abs_path)

        token = _register_preview_thumb_token(canonical, int(st.st_size), int(st.st_mtime_ns))
        items.append(
            ScannedVideoItem(
                relative_path=rel_posix,
                relative_folder=rel_folder,
                filename=Path(canonical).name,
                extension=Path(canonical).suffix.lower(),
                file_size_bytes=int(st.st_size),
                modified_at=datetime.fromtimestamp(st.st_mtime, tz=timezone.utc),
                duration_seconds=duration,
                width=width,
                height=height,
                already_registered=already_reg,
                existing_recording_id=existing_id,
                thumbnail_token=token,
            )
        )

    next_offset = offset + len(page_slice)
    has_more = next_offset < total_count
    next_cursor = _encode_scan_cursor(scan_session.token, next_offset) if has_more else None

    return ScanFolderResponse(
        status="ok",
        folder_path=resolved.as_posix(),
        folder_name=folder_name,
        friendly_path=friendly,
        storage_volume_id=vol_id,
        storage_volume_name=vol_name,
        needs_approval=False,
        total_count=total_count,
        registered_count=registered_total,
        new_count=max(0, total_count - registered_total),
        page_size=bounded_page_size,
        offset=offset,
        returned_count=len(items),
        has_more=has_more,
        next_cursor=next_cursor,
        truncated=False,
        items=items,
    )


def _resolve_or_approve_candidate_root(
    db: Session,
    settings: Settings,
    candidate_path: Path,
) -> tuple[StorageVolume | None, Path, str]:
    """Find an approved root for candidate_path, auto-approving non-system parent folder if needed."""
    resolved_file = Path(os.path.realpath(os.fspath(candidate_path)))
    if volume_discovery_service.is_forbidden_source_path(resolved_file):
        raise ValidationError("Operating system files cannot be used as recording sources.")
    ingest_service._assert_not_game_images_path(resolved_file, settings)

    volume, root = find_approved_volume_for_path(db, settings, resolved_file)
    if root is None:
        # User explicitly chose this file via native picker; approve its parent folder safely.
        volume = volume_discovery_service.approve_source_folder(
            db,
            settings,
            resolved_file.parent.as_posix(),
        )
        root = Path(os.path.realpath(volume.mount_path))

    rel_posix = resolved_file.relative_to(root).as_posix()
    return volume, root, rel_posix


def relink_recording_by_native_path(
    db: Session,
    settings: Settings,
    recording_id: int,
    candidate_path: str,
    *,
    notes: str | None = None,
) -> RecordingRelinkResponse:
    """Relink a recording to a user-selected file path ONLY when SHA-256 matches baseline exactly."""
    recording = catalog_service.get_recording(db, recording_id)
    raw = candidate_path.strip()
    if not raw or "\x00" in raw:
        raise ValidationError("Candidate file path must not be empty.")
    cand = Path(raw)
    if not cand.is_absolute():
        raise ValidationError("Candidate file path must be absolute.")

    resolved = Path(os.path.realpath(os.fspath(cand)))
    if not resolved.exists() or not resolved.is_file():
        raise NotFoundError("Selected file does not exist or is not a regular file.")
    ingest_service.validate_video_extension(resolved.name)

    volume, root, rel_posix = _resolve_or_approve_candidate_root(db, settings, resolved)
    identity = capture_file_identity(resolved)
    candidate_hash, byte_count = stream_sha256_file(resolved)
    stored_hash = recording.sha256

    if stored_hash and candidate_hash != stored_hash:
        return RecordingRelinkResponse(
            status="hash_mismatch",
            matched=False,
            reason=(
                "The selected file's SHA-256 fingerprint does not match the original recording. "
                "Use 'Replace source video' if you intentionally want to switch to a different file."
            ),
            stored_sha256=stored_hash,
            candidate_sha256=candidate_hash,
            candidate_source_path=identity.source_path,
            recording=catalog_service.serialize_recording(recording),
        )

    previous_path = recording.source_path
    effective_volume_id = volume.id if volume is not None else None
    now = _utcnow()

    recording.storage_volume_id = effective_volume_id
    recording.volume_identity = compute_volume_identity(volume, root)
    recording.relative_path = rel_posix
    recording.source_path = identity.source_path
    recording.filename = identity.filename
    recording.file_extension = identity.file_extension
    recording.media_type = identity.media_type
    recording.file_size_bytes = byte_count
    recording.source_mtime_ns = identity.source_mtime_ns
    recording.source_modified_at = identity.source_modified_at
    recording.source_device_id = identity.source_device_id
    recording.source_inode = identity.source_inode
    recording.sha256 = stored_hash or candidate_hash
    recording.fingerprint_status = "ready"
    recording.fingerprint_progress_pct = 100
    recording.fingerprint_error = None
    recording.availability = "available"
    recording.last_verified_at = now

    max_version = max((fv.version_number for fv in recording.file_versions), default=0)
    for fv in recording.file_versions:
        if fv.is_current and fv.role == "source":
            fv.is_current = False

    relink_note = (
        notes.strip() if notes and notes.strip() else f"Relinked from {previous_path or 'previous location'} (exact SHA-256 match)."
    )
    recording.file_versions.append(
        RecordingFileVersion(
            storage_volume_id=effective_volume_id,
            version_number=max_version + 1,
            role="source",
            relative_path=rel_posix,
            filename=identity.filename,
            sha256=recording.sha256,
            file_size_bytes=byte_count,
            duration_seconds=recording.duration_seconds,
            is_current=True,
            is_available=True,
            notes=relink_note,
        )
    )

    db.commit()
    fresh = catalog_service.get_recording(db, recording_id)
    serialized = catalog_service.serialize_recording(fresh)
    serialized.file_verified = True
    return RecordingRelinkResponse(
        status="relinked",
        matched=True,
        reason="Relinked successfully after exact SHA-256 match. Recording ID, game, projects, and review history were preserved.",
        stored_sha256=fresh.sha256,
        candidate_sha256=candidate_hash,
        candidate_source_path=identity.source_path,
        recording=serialized,
    )


def replace_recording_source(
    db: Session,
    settings: Settings,
    recording_id: int,
    candidate_path: str,
    *,
    confirmed: bool = False,
    notes: str | None = None,
) -> RecordingReplaceSourceResponse:
    """Explicitly replace a recording's source video (requires confirmed=True after preview)."""
    recording = catalog_service.get_recording(db, recording_id)
    raw = candidate_path.strip()
    if not raw or "\x00" in raw:
        raise ValidationError("Candidate file path must not be empty.")
    cand = Path(raw)
    if not cand.is_absolute():
        raise ValidationError("Candidate file path must be absolute.")

    resolved = Path(os.path.realpath(os.fspath(cand)))
    if not resolved.exists() or not resolved.is_file():
        raise NotFoundError("Selected file does not exist or is not a regular file.")
    ingest_service.validate_video_extension(resolved.name)

    if volume_discovery_service.is_forbidden_source_path(resolved):
        raise ValidationError("Operating system files cannot be used as recording sources.")
    ingest_service._assert_not_game_images_path(resolved, settings)

    identity = capture_file_identity(resolved)
    candidate_hash, byte_count = stream_sha256_file(resolved)
    hashes_match = bool(recording.sha256 and recording.sha256 == candidate_hash)

    active_plans = [
        plan
        for plan in db.execute(
            select(AnalysisPlan).where(AnalysisPlan.recording_id == recording.id)
        ).scalars().all()
        if plan.status in {"draft", "active", "approved"}
    ]
    reviews_count = len(getattr(recording, "review_sessions", []) or [])
    projects_count = len(getattr(recording, "project_links", []) or [])

    preview = RecordingReplaceSourcePreview(
        previous_source_path=recording.source_path,
        previous_filename=recording.filename,
        previous_file_size_bytes=recording.file_size_bytes,
        previous_sha256=recording.sha256,
        candidate_source_path=identity.source_path,
        candidate_filename=identity.filename,
        candidate_file_size_bytes=byte_count,
        candidate_sha256=candidate_hash,
        hashes_match=hashes_match,
        dependent_analysis_plans_count=len(active_plans),
        dependent_reviews_count=reviews_count,
        dependent_projects_count=projects_count,
    )

    if not confirmed:
        return RecordingReplaceSourceResponse(
            status="same_file" if hashes_match else "preview",
            confirmed=False,
            reason=(
                "The selected file has the same SHA-256 fingerprint as the current recording. Consider using Relink instead."
                if hashes_match
                else "Review the old and new file details below before confirming source replacement."
            ),
            stale_analysis_plans_marked=0,
            preview=preview,
            recording=None,
        )

    # Confirmed intentional replacement -> approve parent if needed, update source & mark active analysis plans superseded.
    volume, root, rel_posix = _resolve_or_approve_candidate_root(db, settings, resolved)
    duration, metadata_fields = ingest_service.probe_media_metadata(
        resolved,
        fallback_extension=identity.file_extension,
    )

    previous_path = recording.source_path
    effective_volume_id = volume.id if volume is not None else None
    now = _utcnow()

    recording.storage_volume_id = effective_volume_id
    recording.volume_identity = compute_volume_identity(volume, root)
    recording.relative_path = rel_posix
    recording.source_path = identity.source_path
    recording.filename = identity.filename
    recording.file_extension = identity.file_extension
    recording.media_type = identity.media_type
    recording.file_size_bytes = byte_count
    recording.duration_seconds = duration
    recording.source_mtime_ns = identity.source_mtime_ns
    recording.source_modified_at = identity.source_modified_at
    recording.source_device_id = identity.source_device_id
    recording.source_inode = identity.source_inode
    recording.sha256 = candidate_hash
    recording.fingerprint_status = "ready"
    recording.fingerprint_progress_pct = 100
    recording.fingerprint_error = None
    recording.availability = "available"
    recording.last_verified_at = now

    if recording.media_metadata is None:
        recording.media_metadata = MediaMetadata(**metadata_fields)
    else:
        for key, value in metadata_fields.items():
            if hasattr(recording.media_metadata, key):
                setattr(recording.media_metadata, key, value)

    max_version = max((fv.version_number for fv in recording.file_versions), default=0)
    for fv in recording.file_versions:
        if fv.is_current and fv.role == "source":
            fv.is_current = False

    replace_note = (
        notes.strip()
        if notes and notes.strip()
        else f"Source video intentionally replaced (previous: {previous_path or 'unknown'})."
    )
    recording.file_versions.append(
        RecordingFileVersion(
            storage_volume_id=effective_volume_id,
            version_number=max_version + 1,
            role="source",
            relative_path=rel_posix,
            filename=identity.filename,
            sha256=candidate_hash,
            file_size_bytes=byte_count,
            duration_seconds=duration,
            is_current=True,
            is_available=True,
            notes=replace_note,
        )
    )

    stale_marked = 0
    if not hashes_match:
        for plan in active_plans:
            plan.status = "superseded"
            stale_marked += 1

    db.commit()
    fresh = catalog_service.get_recording(db, recording_id)
    serialized = catalog_service.serialize_recording(fresh)
    serialized.file_verified = True
    return RecordingReplaceSourceResponse(
        status="replaced",
        confirmed=True,
        reason=(
            f"Source video replaced. Updated metadata and marked {stale_marked} dependent analysis plan(s) as superseded."
            if stale_marked
            else "Source video replaced and media metadata refreshed."
        ),
        stale_analysis_plans_marked=stale_marked,
        preview=preview,
        recording=serialized,
    )

