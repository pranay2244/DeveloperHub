from __future__ import annotations

import errno
import hashlib
import json
import mimetypes
import os
import re
import shutil
import stat as stat_module
import subprocess
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import UploadFile
from werkzeug.utils import secure_filename
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.gamecut.models import (
    MediaMetadata,
    Recording,
    RecordingFileVersion,
    StorageVolume,
)
from app.modules.gamecut.schemas.catalog import (
    RecordingImportItemResult,
    RecordingImportRequest,
    RecordingImportResponse,
    RecordingResponse,
    StorageDirectoryResponse,
    StorageFileListResponse,
    StorageMediaFileResponse,
    StorageVolumeResponse,
)
from app.modules.gamecut.services import catalog_service, volume_discovery_service
from app.modules.gamecut.services.exceptions import (
    ConflictError,
    GameCutServiceError,
    NotFoundError,
    PayloadTooLargeError,
    UnsupportedMediaTypeError,
    ValidationError,
    VolumeUnavailableError,
)

ALLOWED_VIDEO_EXTENSIONS: tuple[str, ...] = (
    ".mp4",
    ".mkv",
    ".mov",
    ".webm",
    ".avi",
    ".m4v",
    ".ts",
    ".m2ts",
    ".mpg",
    ".mpeg",
)
_ALLOWED_EXT_SET = frozenset(ALLOWED_VIDEO_EXTENSIONS)
_ALLOWED_GENERIC_CONTENT_TYPES = frozenset({"", "application/octet-stream", "binary/octet-stream"})
_HDR_TRANSFERS = frozenset({"smpte2084", "arib-std-b67"})
_MAX_SCAN_LIMIT = 500
_HASH_CHUNK_BYTES = 1024 * 1024
_FFPROBE_TIMEOUT_SECONDS = 15
_DIRECTORY_OPEN_FLAGS = (
    os.O_RDONLY
    | getattr(os, "O_DIRECTORY", 0)
    | getattr(os, "O_NOFOLLOW", 0)
    | getattr(os, "O_CLOEXEC", 0)
)
_FILE_READ_OPEN_FLAGS = (
    os.O_RDONLY
    | getattr(os, "O_NOFOLLOW", 0)
    | getattr(os, "O_NONBLOCK", 0)
    | getattr(os, "O_CLOEXEC", 0)
)


def _open_directory_chain(
    parent_fd: int,
    components: tuple[str, ...] | list[str],
    *,
    create: bool = False,
) -> int:
    """Open a child directory chain relative to a trusted directory descriptor."""
    current_fd = os.dup(parent_fd)
    try:
        for component in components:
            if create:
                try:
                    os.mkdir(component, mode=0o755, dir_fd=current_fd)
                except FileExistsError:
                    pass

            try:
                next_fd = os.open(component, _DIRECTORY_OPEN_FLAGS, dir_fd=current_fd)
            except OSError as exc:
                if exc.errno in {errno.ELOOP, errno.ENOTDIR}:
                    raise ValidationError(
                        "Storage paths must not contain symbolic links or non-directory components."
                    ) from exc
                raise

            os.close(current_fd)
            current_fd = next_fd

        return current_fd
    except Exception:
        os.close(current_fd)
        raise


def validate_relative_path(raw_path: str, *, allow_empty: bool = False) -> Path:
    """Validate a POSIX-style relative path without traversal, drive prefixes, or null bytes."""
    cleaned = raw_path.strip()
    if not cleaned:
        if allow_empty:
            return Path(".")
        raise ValidationError("Relative path must not be empty.")
    if "\x00" in cleaned or "\\" in cleaned:
        raise ValidationError("Relative path contains invalid characters.")
    if re.match(r"^[A-Za-z]:", cleaned):
        raise ValidationError("Absolute drive paths are not allowed.")
    candidate = Path(cleaned)
    if candidate.is_absolute() or ".." in candidate.parts:
        raise ValidationError("Absolute paths and parent directory traversal are not allowed.")
    return candidate


def sanitize_relative_path(raw_path: str, *, allow_empty: bool = False) -> Path:
    """Validate and sanitise each path component before filesystem use."""
    validated = validate_relative_path(raw_path, allow_empty=allow_empty)
    if validated == Path("."):
        return validated

    safe_parts: list[str] = []
    for part in validated.parts:
        safe_part = secure_filename(part)
        if not safe_part or safe_part != part or safe_part in {".", ".."}:
            raise ValidationError("Relative path contains an unsafe component.")
        safe_parts.append(safe_part)

    return Path(*safe_parts)


def validate_video_extension(filename: str) -> str:
    """Return lowercase extension if allowed; otherwise raise UnsupportedMediaTypeError."""
    ext = Path(filename).suffix.lower()
    if not ext or ext not in _ALLOWED_EXT_SET:
        allowed = ", ".join(ALLOWED_VIDEO_EXTENSIONS)
        raise UnsupportedMediaTypeError(
            f"Unsupported video format '{ext or '(none)'}'. Allowed extensions: {allowed}."
        )
    return ext


def validate_upload_content_type(content_type: str | None) -> None:
    """Reject explicitly conflicting MIME types while allowing video/* and octet-stream."""
    if not content_type:
        return
    normalized = content_type.split(";", 1)[0].strip().lower()
    if normalized in _ALLOWED_GENERIC_CONTENT_TYPES:
        return
    if normalized.startswith("video/"):
        return
    raise UnsupportedMediaTypeError(
        f"Unsupported Content-Type '{normalized}'. Expected a video/* media file."
    )


def sanitize_upload_filename(raw_filename: str | None) -> str:
    """Strip directory parts, sanitize unsafe characters, and validate video extension."""
    if not raw_filename or not raw_filename.strip():
        raise ValidationError("Uploaded file must include a filename.")
    # Handle both POSIX and Windows separators supplied by browsers.
    basename = raw_filename.strip().replace("\\", "/").rsplit("/", 1)[-1].strip()
    if not basename or basename in {".", ".."} or "\x00" in basename:
        raise ValidationError("Invalid upload filename.")
    ext = validate_video_extension(basename)
    raw_stem = basename[: -len(ext)]
    safe_stem = secure_filename(raw_stem)
    if not safe_stem:
        safe_stem = "recording"
    max_stem_len = max(1, 200 - len(ext))
    return f"{safe_stem[:max_stem_len]}{ext}"


def _resolve_contained_path(
    root: Path,
    candidate: str | Path,
    *,
    allow_equal: bool = False,
) -> Path:
    """Resolve a candidate path and reject anything outside the approved storage root."""
    root_path = os.path.realpath(os.fspath(root))
    candidate_path = os.fspath(candidate)
    if not os.path.isabs(candidate_path):
        candidate_path = os.path.join(root_path, candidate_path)

    resolved_path = os.path.realpath(candidate_path)

    # Keep the accepted path on the positive startswith branch. CodeQL models
    # that branch as the safe-access check after realpath normalization.
    if resolved_path.startswith(root_path + os.sep):
        return Path(resolved_path)
    if allow_equal and resolved_path == root_path:
        return Path(resolved_path)
    raise ValidationError("Path escapes the approved media storage directory.")

def _is_within_root(
    resolved_target: Path,
    resolved_root: Path,
    *,
    allow_equal: bool = False,
) -> bool:
    """Retain the explicit resolved-Path containment predicate for approved-root checks."""
    if allow_equal and resolved_target == resolved_root:
        return True
    return resolved_target.is_relative_to(resolved_root) and resolved_target != resolved_root


def _is_game_images_path(candidate: Path, settings: Settings) -> bool:
    """Return True if candidate equals or resides inside the isolated game_images storage directory."""
    try:
        resolved_candidate = Path(os.path.realpath(os.fspath(candidate)))
        resolved_game_images = Path(os.path.realpath(os.fspath(settings.effective_game_images_dir)))
        return resolved_candidate == resolved_game_images or resolved_candidate.is_relative_to(
            resolved_game_images
        )
    except OSError:
        return False


def _assert_not_game_images_path(candidate: Path, settings: Settings) -> None:
    if _is_game_images_path(candidate, settings):
        raise ValidationError(
            "The game_images directory is reserved for game catalogue artwork and cannot be used for video recordings."
        )


def _is_volume_root_approved(
    resolved_root: Path,
    approved_roots: list[Path],
    volume: StorageVolume | None,
    settings: Settings | None = None,
) -> bool:
    if any(_is_within_root(resolved_root, approved, allow_equal=True) for approved in approved_roots):
        return True
    if volume is not None and volume_discovery_service.is_eligible_external_mount_path(resolved_root):
        return True
    if volume_discovery_service.is_user_approved_source_volume(volume, resolved_root, settings):
        return True
    return False


def resolve_storage_root(
    db: Session,
    settings: Settings,
    storage_volume_id: int | None = None,
    *,
    create_if_default_missing: bool = False,
) -> tuple[Path, StorageVolume | None]:
    """Resolve an approved storage directory and optional StorageVolume row."""
    approved_roots = [root.resolve() for root in settings.effective_vision_review_media_roots]
    if not approved_roots:
        raise VolumeUnavailableError("No approved media storage roots are configured.")

    volume: StorageVolume | None = None
    if storage_volume_id is not None:
        volume = catalog_service.get_storage_volume(db, storage_volume_id)
        if not volume.is_online:
            raise VolumeUnavailableError(f"Storage volume '{volume.name}' is marked offline.")
        root = Path(volume.mount_path).resolve()
        if not _is_volume_root_approved(root, approved_roots, volume, settings):
            raise ValidationError(
                f"Storage volume '{volume.name}' is outside approved media roots."
            )
    else:
        default_stmt = (
            select(StorageVolume)
            .where(StorageVolume.is_default.is_(True), StorageVolume.is_online.is_(True))
            .order_by(StorageVolume.id.asc())
            .limit(1)
        )
        candidate_vol = db.execute(default_stmt).scalar_one_or_none()
        if candidate_vol is not None:
            candidate_root = Path(candidate_vol.mount_path).resolve()
            if _is_volume_root_approved(candidate_root, approved_roots, candidate_vol, settings):
                volume = candidate_vol
                root = candidate_root
            else:
                root = approved_roots[0]
        else:
            root = approved_roots[0]

    _assert_not_game_images_path(root, settings)

    try:
        if create_if_default_missing and volume is None and not root.exists():
            root.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        label = volume.name if volume is not None else "default media storage"
        raise VolumeUnavailableError(f"Storage root for '{label}' could not be created.") from exc

    probe = volume_discovery_service.probe_volume_access(root)
    if probe.access_mode == "permission_denied":
        label = volume.name if volume is not None else "default media storage"
        guidance = probe.permission_guidance or volume_discovery_service.build_macos_permission_guidance()
        raise VolumeUnavailableError(f"Permission denied accessing '{label}'. {guidance}")
    if probe.access_mode == "unavailable":
        label = volume.name if volume is not None else "default media storage"
        raise VolumeUnavailableError(
            probe.unavailable_reason or f"Storage root for '{label}' is inaccessible."
        )

    return root, volume


def _is_directory_writable(directory: Path) -> bool:
    """Return True if the directory appears writable on a non-read-only filesystem."""
    try:
        if not os.access(directory, os.W_OK | os.X_OK):
            return False
        if hasattr(os, "statvfs") and hasattr(os, "ST_RDONLY"):
            vfs = os.statvfs(directory)
            if vfs.f_flag & os.ST_RDONLY:
                return False
        return True
    except OSError:
        return False


def _slugify_volume_key(raw: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", raw.lower()).strip("-")
    return (cleaned or "media-root")[:100]


def _infer_volume_type(root: Path) -> str:
    as_posix = root.as_posix().lower()
    if as_posix.startswith(("/volumes/", "/media/", "/mnt/")):
        return "external"
    return "local"


def _derive_volume_display_name(root: Path, index: int) -> str:
    name = root.name.strip()
    if name:
        return name[:120]
    return f"Media Storage {index + 1}"


def sync_approved_media_volumes(db: Session, settings: Settings) -> None:
    """Reconcile explicitly approved media roots into StorageVolume rows without modifying existing records."""
    approved_roots = [root.resolve() for root in settings.effective_vision_review_media_roots]
    if not approved_roots:
        return

    existing_volumes = list(db.execute(select(StorageVolume).order_by(StorageVolume.id.asc())).scalars().all())
    existing_paths: set[str] = set()
    used_names: set[str] = set()
    used_keys: set[str] = set()
    has_default = False

    for vol in existing_volumes:
        try:
            existing_paths.add(os.path.realpath(vol.mount_path))
        except OSError:
            existing_paths.add(vol.mount_path)
        used_names.add(vol.name.lower())
        used_keys.add(vol.volume_key.lower())
        if vol.is_default:
            has_default = True

    created_any = False
    for index, root in enumerate(approved_roots):
        canonical_root = os.path.realpath(os.fspath(root))
        if canonical_root in existing_paths:
            continue

        base_name = _derive_volume_display_name(root, index)
        candidate_name = base_name
        name_suffix = 2
        while candidate_name.lower() in used_names:
            candidate_name = f"{base_name[:110]} ({name_suffix})"
            name_suffix += 1

        base_key = _slugify_volume_key(f"{base_name}-{index + 1}" if index > 0 else base_name)
        candidate_key = base_key
        key_suffix = 2
        while candidate_key.lower() in used_keys:
            candidate_key = f"{base_key[:95]}-{key_suffix}"
            key_suffix += 1

        is_dir_online = False
        total_bytes: int | None = None
        free_bytes: int | None = None
        try:
            if root.exists() and root.is_dir():
                is_dir_online = True
                usage = shutil.disk_usage(root)
                total_bytes = int(usage.total)
                free_bytes = int(usage.free)
        except OSError:
            is_dir_online = False

        volume = StorageVolume(
            name=candidate_name,
            volume_key=candidate_key,
            mount_path=root.as_posix(),
            volume_type=_infer_volume_type(root),
            is_online=is_dir_online,
            is_default=(not has_default and index == 0),
            total_bytes=total_bytes,
            free_bytes=free_bytes,
            notes="Discovered from configured VISION_REVIEW_MEDIA_ROOTS.",
        )
        db.add(volume)
        existing_paths.add(canonical_root)
        used_names.add(candidate_name.lower())
        used_keys.add(candidate_key.lower())
        if volume.is_default:
            has_default = True
        created_any = True

    if created_any:
        try:
            db.commit()
        except IntegrityError:
            # Concurrent requests may race on discovery; safely ignore duplicates.
            db.rollback()


def enrich_storage_volume(volume: StorageVolume, settings: Settings) -> StorageVolumeResponse:
    """Attach live mount verification, capacity, permission state, and read/write availability metadata."""
    response = StorageVolumeResponse.model_validate(volume)
    approved_roots = [root.resolve() for root in settings.effective_vision_review_media_roots]

    try:
        resolved_root = Path(volume.mount_path).resolve()
    except OSError:
        response.is_approved = False
        response.mount_verified = False
        response.is_writable = False
        response.access_mode = "unavailable"
        response.unavailable_reason = "Mount path could not be resolved."
        return response

    is_approved = _is_volume_root_approved(resolved_root, approved_roots, volume, settings)
    response.is_approved = is_approved

    if not volume.is_online:
        response.mount_verified = False
        response.is_writable = False
        response.access_mode = "unavailable"
        response.unavailable_reason = "Marked offline in StudioDeck settings."
        if response.total_bytes is not None and response.free_bytes is not None:
            response.used_bytes = max(0, response.total_bytes - response.free_bytes)
        return response

    if not is_approved:
        response.mount_verified = False
        response.is_writable = False
        response.access_mode = "unavailable"
        response.unavailable_reason = "Mount path is not in approved media roots or registered external volumes."
        if response.total_bytes is not None and response.free_bytes is not None:
            response.used_bytes = max(0, response.total_bytes - response.free_bytes)
        return response

    probe = volume_discovery_service.probe_volume_access(resolved_root)
    response.mount_verified = probe.mount_verified
    if probe.access_mode in {"read_write", "read_only"}:
        writable = _is_directory_writable(resolved_root)
        response.is_writable = writable
        response.access_mode = "read_write" if writable else "read_only"
    else:
        response.is_writable = probe.is_writable
        response.access_mode = probe.access_mode
    response.unavailable_reason = probe.unavailable_reason
    response.permission_guidance = probe.permission_guidance

    if probe.access_mode in {"unavailable", "permission_denied"}:
        if probe.access_mode == "unavailable":
            response.is_online = False
        if response.total_bytes is not None and response.free_bytes is not None:
            response.used_bytes = max(0, response.total_bytes - response.free_bytes)
        return response

    if probe.total_bytes is not None:
        response.total_bytes = probe.total_bytes
    if probe.free_bytes is not None:
        response.free_bytes = probe.free_bytes
    if probe.used_bytes is not None:
        response.used_bytes = probe.used_bytes
    return response


def _compute_file_sha256_and_size(path: Path, approved_root: Path) -> tuple[str, int]:
    digest = hashlib.sha256()
    total = 0
    root_path = os.path.realpath(os.fspath(approved_root))
    resolved_path = os.path.realpath(os.fspath(path))
    if not resolved_path.startswith(root_path + os.sep):
        raise ValidationError("Path escapes the approved media storage directory.")
    with open(resolved_path, "rb") as handle:
        while True:
            chunk = handle.read(_HASH_CHUNK_BYTES)
            if not chunk:
                break
            digest.update(chunk)
            total += len(chunk)
    return digest.hexdigest(), total


def _parse_ratio(raw: Any) -> float | None:
    if not isinstance(raw, str) or "/" not in raw:
        return None
    num_s, den_s = raw.split("/", 1)
    try:
        num = float(num_s)
        den = float(den_s)
    except ValueError:
        return None
    if den <= 0 or num <= 0:
        return None
    return round(num / den, 4)


def _to_positive_int(raw: Any) -> int | None:
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


def _to_non_negative_int(raw: Any) -> int | None:
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return None
    return value if value >= 0 else None


def _to_positive_float(raw: Any) -> float | None:
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    return value if value > 0 else None


_COMMON_FFPROBE_PATHS: tuple[str, ...] = (
    "/opt/homebrew/bin/ffprobe",
    "/usr/local/bin/ffprobe",
    "/usr/bin/ffprobe",
    "/opt/local/bin/ffprobe",
)


def find_ffprobe_binary() -> str | None:
    """Locate ffprobe on PATH or common macOS/Linux install prefixes."""
    found = shutil.which("ffprobe")
    if found:
        return found
    for candidate in _COMMON_FFPROBE_PATHS:
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return None


def _select_primary_video_stream(streams: list[Any]) -> dict[str, Any] | None:
    """Return the first real video stream, skipping embedded cover-art (attached_pic) streams."""
    fallback: dict[str, Any] | None = None
    for stream in streams:
        if not isinstance(stream, dict) or stream.get("codec_type") != "video":
            continue
        disposition = stream.get("disposition") if isinstance(stream.get("disposition"), dict) else {}
        if disposition.get("attached_pic") == 1:
            if fallback is None:
                fallback = stream
            continue
        return stream
    return fallback


def _normalize_codec_name(raw: Any) -> str | None:
    if raw is None:
        return None
    cleaned = str(raw).strip()[:64]
    if not cleaned or cleaned.lower() == "unknown":
        return None
    return cleaned


def probe_media_metadata(file_path: Path, *, fallback_extension: str) -> tuple[float | None, dict[str, Any]]:
    """Probe technical media metadata safely with ffprobe (no shell), falling back gracefully."""
    ext_format = fallback_extension.lstrip(".").lower() or None
    fallback_meta: dict[str, Any] = {
        "container_format": ext_format,
        "is_hdr": False,
    }
    ffprobe_bin = find_ffprobe_binary()
    if not ffprobe_bin:
        return None, fallback_meta

    try:
        proc = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            timeout=_FFPROBE_TIMEOUT_SECONDS,
            shell=False,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None, fallback_meta

    if proc.returncode != 0 or not proc.stdout.strip():
        return None, fallback_meta

    try:
        raw_probe = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return None, fallback_meta

    if not isinstance(raw_probe, dict):
        return None, fallback_meta

    fmt = raw_probe.get("format") if isinstance(raw_probe.get("format"), dict) else {}
    streams = raw_probe.get("streams") if isinstance(raw_probe.get("streams"), list) else []
    video_stream = _select_primary_video_stream(streams)
    audio_streams = [s for s in streams if isinstance(s, dict) and s.get("codec_type") == "audio"]
    subtitle_streams = [s for s in streams if isinstance(s, dict) and s.get("codec_type") == "subtitle"]
    audio_stream = audio_streams[0] if audio_streams else None

    duration = _to_positive_float(fmt.get("duration"))
    if duration is None and video_stream is not None:
        duration = _to_positive_float(video_stream.get("duration"))

    format_name = fmt.get("format_name")
    container = (
        format_name.split(",", 1)[0].strip().lower()[:64]
        if isinstance(format_name, str) and format_name.strip()
        else ext_format
    )

    color_transfer = (
        str(video_stream.get("color_transfer")).strip().lower()[:64]
        if video_stream and video_stream.get("color_transfer")
        else None
    )
    is_hdr = bool(color_transfer and color_transfer in _HDR_TRANSFERS)
    hdr_format: str | None = None
    if color_transfer == "smpte2084":
        hdr_format = "HDR10"
    elif color_transfer == "arib-std-b67":
        hdr_format = "HLG"

    fps = None
    if video_stream is not None:
        fps = _parse_ratio(video_stream.get("avg_frame_rate")) or _parse_ratio(
            video_stream.get("r_frame_rate")
        )

    metadata: dict[str, Any] = {
        "container_format": container,
        "video_codec": (
            _normalize_codec_name(video_stream.get("codec_name")) if video_stream else None
        ),
        "video_profile": (
            str(video_stream.get("profile")).strip()[:64]
            if video_stream and video_stream.get("profile")
            else None
        ),
        "width": _to_positive_int(video_stream.get("width")) if video_stream else None,
        "height": _to_positive_int(video_stream.get("height")) if video_stream else None,
        "fps": fps,
        "frame_count": _to_non_negative_int(video_stream.get("nb_frames")) if video_stream else None,
        "bit_rate_bps": _to_non_negative_int(fmt.get("bit_rate"))
        or (_to_non_negative_int(video_stream.get("bit_rate")) if video_stream else None),
        "pixel_format": (
            str(video_stream.get("pix_fmt")).strip()[:64]
            if video_stream and video_stream.get("pix_fmt")
            else None
        ),
        "color_space": (
            str(video_stream.get("color_space")).strip()[:64]
            if video_stream and video_stream.get("color_space")
            else None
        ),
        "color_transfer": color_transfer,
        "color_primaries": (
            str(video_stream.get("color_primaries")).strip()[:64]
            if video_stream and video_stream.get("color_primaries")
            else None
        ),
        "is_hdr": is_hdr,
        "hdr_format": hdr_format,
        "audio_codec": (
            str(audio_stream.get("codec_name")).strip()[:64]
            if audio_stream and audio_stream.get("codec_name")
            else None
        ),
        "audio_sample_rate_hz": (
            _to_positive_int(audio_stream.get("sample_rate")) if audio_stream else None
        ),
        "audio_channels": (
            _to_positive_int(audio_stream.get("channels")) if audio_stream else None
        ),
        "audio_track_count": len(audio_streams) if streams else None,
        "subtitle_track_count": len(subtitle_streams) if streams else None,
        "raw_probe_json": raw_probe,
        "probed_at": datetime.now(timezone.utc),
    }
    return duration, metadata


def find_duplicate_recording(
    db: Session,
    *,
    storage_volume_id: int | None,
    relative_path: str,
    sha256: str | None = None,
) -> Recording | None:
    """Detect duplicate active recordings by (storage_volume_id, relative_path) or SHA-256."""
    path_stmt = select(Recording).where(
        Recording.is_deleted.is_(False),
        Recording.relative_path == relative_path,
    )
    if storage_volume_id is None:
        path_stmt = path_stmt.where(Recording.storage_volume_id.is_(None))
    else:
        path_stmt = path_stmt.where(Recording.storage_volume_id == storage_volume_id)

    existing = db.execute(path_stmt.limit(1)).scalar_one_or_none()
    if existing is not None:
        return existing

    if sha256:
        hash_stmt = select(Recording).where(
            Recording.is_deleted.is_(False),
            Recording.sha256 == sha256,
        )
        return db.execute(hash_stmt.limit(1)).scalar_one_or_none()
    return None


def _build_verified_recording_response(recording: Recording) -> RecordingResponse:
    response = catalog_service.serialize_recording(recording)
    response.file_verified = True
    for version in response.file_versions:
        if version.is_current and version.is_available:
            version.file_verified = True
    return response


def _persist_verified_recording(
    db: Session,
    *,
    game_id: int | None,
    storage_volume_id: int | None,
    filename: str,
    original_filename: str | None,
    relative_path: str,
    sha256: str,
    file_size_bytes: int,
    duration_seconds: float | None,
    metadata_fields: dict[str, Any],
    notes: str | None,
    source_path: str | None = None,
    volume_identity: str | None = None,
) -> Recording:
    now = datetime.now(timezone.utc)
    ext = Path(filename).suffix.lower() or None
    guessed_media_type, _ = mimetypes.guess_type(filename)
    source_mtime_ns: int | None = None
    source_modified_at: datetime | None = None
    source_device_id: str | None = None
    source_inode: str | None = None
    canonical_source_path: str | None = None
    if source_path:
        try:
            canonical_source_path = os.path.realpath(source_path)
            st = os.stat(canonical_source_path)
            source_mtime_ns = st.st_mtime_ns
            source_modified_at = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc)
            source_device_id = str(st.st_dev)
            source_inode = str(st.st_ino)
        except OSError:
            canonical_source_path = source_path
    recording = Recording(
        game_id=game_id,
        storage_volume_id=storage_volume_id,
        filename=filename,
        original_filename=original_filename,
        relative_path=relative_path,
        source_path=canonical_source_path,
        volume_identity=volume_identity,
        file_extension=ext,
        media_type=guessed_media_type,
        sha256=sha256,
        file_size_bytes=file_size_bytes,
        source_mtime_ns=source_mtime_ns,
        source_modified_at=source_modified_at,
        source_device_id=source_device_id,
        source_inode=source_inode,
        fingerprint_status="ready",
        fingerprint_progress_pct=100,
        last_verified_at=now,
        duration_seconds=duration_seconds,
        availability="available",
        review_status="unreviewed",
        ingested_at=now,
        notes=notes,
    )
    recording.media_metadata = MediaMetadata(**metadata_fields)
    recording.file_versions.append(
        RecordingFileVersion(
            storage_volume_id=storage_volume_id,
            version_number=1,
            role="source",
            relative_path=relative_path,
            filename=filename,
            sha256=sha256,
            file_size_bytes=file_size_bytes,
            duration_seconds=duration_seconds,
            is_current=True,
            is_available=True,
            notes=notes,
        )
    )
    db.add(recording)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise ConflictError(
            "Recording conflicts with an existing (storage_volume_id, relative_path) entry."
        ) from exc
    return catalog_service.get_recording(db, recording.id)


def _summarize_child_directory(directory_fd: int, name: str) -> tuple[int, int, bool]:
    """Return (total_video_count, direct_video_count, has_subdirectories) inside a child directory."""
    max_entries_scanned = 5000
    scanned = 0
    total_videos = 0
    direct_videos = 0
    has_subdirs = False

    try:
        root_child_fd = os.open(name, _DIRECTORY_OPEN_FLAGS, dir_fd=directory_fd)
    except OSError:
        return 0, 0, False

    stack: list[tuple[int, int]] = [(root_child_fd, 0)]
    try:
        while stack and scanned < max_entries_scanned:
            current_fd, depth = stack.pop()
            try:
                with os.scandir(current_fd) as iterator:
                    for entry in iterator:
                        scanned += 1
                        if scanned > max_entries_scanned:
                            break
                        entry_name = entry.name
                        if entry_name.startswith("."):
                            continue
                        try:
                            is_dir = entry.is_dir(follow_symlinks=False)
                        except OSError:
                            continue
                        if is_dir:
                            if depth == 0:
                                has_subdirs = True
                            try:
                                nested_fd = os.open(entry_name, _DIRECTORY_OPEN_FLAGS, dir_fd=current_fd)
                                stack.append((nested_fd, depth + 1))
                            except OSError:
                                continue
                            continue
                        if entry_name.endswith(".part") or entry_name.endswith(".tmp"):
                            continue
                        if Path(entry_name).suffix.lower() not in _ALLOWED_EXT_SET:
                            continue
                        try:
                            is_file = entry.is_file(follow_symlinks=False)
                        except OSError:
                            continue
                        if not is_file:
                            continue
                        total_videos += 1
                        if depth == 0:
                            direct_videos += 1
            except OSError:
                pass
            finally:
                try:
                    os.close(current_fd)
                except OSError:
                    pass
    finally:
        for leftover_fd, _depth in stack:
            try:
                os.close(leftover_fd)
            except OSError:
                pass

    return total_videos, direct_videos, has_subdirs


def list_storage_files(
    db: Session,
    settings: Settings,
    *,
    storage_volume_id: int | None = None,
    subpath: str | None = None,
    recursive: bool = True,
    limit: int = 200,
) -> StorageFileListResponse:
    """List video files and immediate child folders confined to the approved storage root."""
    capped_limit = max(1, min(limit, _MAX_SCAN_LIMIT))
    root, volume = resolve_storage_root(
        db,
        settings,
        storage_volume_id,
        create_if_default_missing=True,
    )
    effective_volume_id = volume.id if volume is not None else None
    volume_name = volume.name if volume is not None else "Default media storage"
    is_writable = _is_directory_writable(root)

    rel_dir = sanitize_relative_path(subpath or "", allow_empty=True)
    rel_parts = () if rel_dir == Path(".") else tuple(rel_dir.parts)
    if rel_parts:
        _assert_not_game_images_path(root.joinpath(*rel_parts), settings)

    try:
        root_fd = os.open(root, _DIRECTORY_OPEN_FLAGS)
        try:
            scan_fd = _open_directory_chain(root_fd, rel_parts)
        finally:
            os.close(root_fd)
    except FileNotFoundError as exc:
        raise NotFoundError(f"Storage directory '{rel_dir.as_posix()}' was not found.") from exc
    except ValidationError:
        raise
    except PermissionError as exc:
        guidance = volume_discovery_service.build_macos_permission_guidance()
        raise VolumeUnavailableError(
            f"Permission denied reading '{volume_name}'. {guidance}"
        ) from exc
    except OSError as exc:
        if exc.errno in {errno.EACCES, errno.EPERM}:
            guidance = volume_discovery_service.build_macos_permission_guidance()
            raise VolumeUnavailableError(
                f"Permission denied reading '{volume_name}'. {guidance}"
            ) from exc
        raise NotFoundError(f"Storage directory '{rel_dir.as_posix()}' was not found.") from exc

    existing_stmt = select(Recording.id, Recording.relative_path).where(Recording.is_deleted.is_(False))
    if effective_volume_id is None:
        existing_stmt = existing_stmt.where(Recording.storage_volume_id.is_(None))
    else:
        existing_stmt = existing_stmt.where(Recording.storage_volume_id == effective_volume_id)
    existing_by_path = {rel: rec_id for rec_id, rel in db.execute(existing_stmt).all()}

    def _is_excluded_dir(parent_parts: tuple[str, ...], name: str) -> bool:
        return _is_game_images_path(root.joinpath(*(parent_parts + (name,))), settings)

    def read_directory_entries(directory_fd: int, parent_parts: tuple[str, ...]) -> list[tuple[str, bool]]:
        with os.scandir(directory_fd) as iterator:
            entries: list[tuple[str, bool]] = []
            for entry in iterator:
                name = entry.name
                if name.startswith("."):
                    continue
                try:
                    is_directory = entry.is_dir(follow_symlinks=False)
                except OSError:
                    continue
                if is_directory and _is_excluded_dir(parent_parts, name):
                    continue
                entries.append((name, is_directory))
        entries.sort(key=lambda item: f"{item[0]}/" if item[1] else item[0])
        return entries

    scan_fd_open = True
    try:
        initial_entries = read_directory_entries(scan_fd, rel_parts)
    except OSError:
        os.close(scan_fd)
        scan_fd_open = False
        initial_entries = []

    directories: list[StorageDirectoryResponse] = []
    if scan_fd_open:
        for name, is_directory in initial_entries:
            if not is_directory:
                continue
            video_count, direct_video_count, has_subdirs = _summarize_child_directory(scan_fd, name)
            directories.append(
                StorageDirectoryResponse(
                    name=name,
                    relative_path=Path(*(rel_parts + (name,))).as_posix(),
                    video_count=video_count,
                    direct_video_count=direct_video_count,
                    has_subdirectories=has_subdirs,
                )
            )

    discovered: list[StorageMediaFileResponse] = []
    truncated = False
    if initial_entries and scan_fd_open:
        stack: list[tuple[int, tuple[str, ...], list[tuple[str, bool]], int]] = [
            (scan_fd, rel_parts, initial_entries, 0)
        ]
    else:
        stack = []
        if scan_fd_open:
            os.close(scan_fd)
    try:
        while stack:
            directory_fd, parent_parts, entries, index = stack[-1]
            if index >= len(entries):
                os.close(directory_fd)
                stack.pop()
                continue

            name, is_directory = entries[index]
            stack[-1] = (directory_fd, parent_parts, entries, index + 1)

            if is_directory:
                if not recursive or _is_excluded_dir(parent_parts, name):
                    continue
                child_fd: int | None = None
                try:
                    child_fd = os.open(name, _DIRECTORY_OPEN_FLAGS, dir_fd=directory_fd)
                    child_parts = parent_parts + (name,)
                    child_entries = read_directory_entries(child_fd, child_parts)
                except OSError:
                    if child_fd is not None:
                        os.close(child_fd)
                    continue
                stack.append((child_fd, child_parts, child_entries, 0))
                continue

            if name.endswith(".part") or name.endswith(".tmp"):
                continue
            extension = Path(name).suffix.lower()
            if extension not in _ALLOWED_EXT_SET:
                continue

            try:
                file_fd = os.open(name, _FILE_READ_OPEN_FLAGS, dir_fd=directory_fd)
            except OSError:
                # O_NOFOLLOW prevents a symlink from being followed if an entry changes.
                continue
            try:
                file_stat = os.fstat(file_fd)
            except OSError:
                continue
            finally:
                os.close(file_fd)

            if not stat_module.S_ISREG(file_stat.st_mode):
                continue
            if len(discovered) >= capped_limit:
                truncated = True
                break

            relative_path = Path(*(parent_parts + (name,))).as_posix()
            existing_id = existing_by_path.get(relative_path)
            guessed_type, _ = mimetypes.guess_type(name)
            discovered.append(
                StorageMediaFileResponse(
                    relative_path=relative_path,
                    filename=name,
                    extension=extension,
                    media_type=guessed_type,
                    file_size_bytes=file_stat.st_size,
                    modified_at=datetime.fromtimestamp(
                        file_stat.st_mtime,
                        tz=timezone.utc,
                    ),
                    storage_volume_id=effective_volume_id,
                    already_imported=existing_id is not None,
                    existing_recording_id=existing_id,
                )
            )
    finally:
        for pending_fd, _parts, _entries, _index in stack:
            try:
                os.close(pending_fd)
            except OSError:
                pass

    normalized_subpath = None if rel_dir == Path(".") else rel_dir.as_posix()
    if len(rel_parts) == 0:
        parent_subpath: str | None = None
    elif len(rel_parts) == 1:
        parent_subpath = ""
    else:
        parent_subpath = Path(*rel_parts[:-1]).as_posix()

    return StorageFileListResponse(
        storage_volume_id=effective_volume_id,
        volume_name=volume_name,
        subpath=normalized_subpath,
        parent_subpath=parent_subpath,
        recursive=recursive,
        is_writable=is_writable,
        directories=directories,
        items=discovered,
        total=len(discovered),
        truncated=truncated,
        allowed_extensions=list(ALLOWED_VIDEO_EXTENSIONS),
    )


def import_recordings(
    db: Session,
    settings: Settings,
    payload: RecordingImportRequest,
) -> RecordingImportResponse:
    """Import selected existing media files from approved storage without duplicating DB rows."""
    if payload.game_id is not None:
        catalog_service.get_game(db, payload.game_id)

    root, volume = resolve_storage_root(
        db,
        settings,
        payload.storage_volume_id,
        create_if_default_missing=True,
    )
    effective_volume_id = volume.id if volume is not None else None
    notes = payload.notes.strip() if isinstance(payload.notes, str) and payload.notes.strip() else None

    results: list[RecordingImportItemResult] = []
    seen_in_batch: set[str] = set()
    imported_count = 0
    skipped_count = 0
    error_count = 0

    for raw_rel in payload.relative_paths:
        fallback_name = raw_rel.strip().replace("\\", "/").rsplit("/", 1)[-1] or raw_rel
        try:
            rel_obj = sanitize_relative_path(raw_rel)
            rel_posix = rel_obj.as_posix()
            if rel_posix in seen_in_batch:
                skipped_count += 1
                results.append(
                    RecordingImportItemResult(
                        relative_path=rel_posix,
                        filename=rel_obj.name,
                        status="skipped_duplicate",
                        reason="Duplicate path in import request.",
                    )
                )
                continue
            seen_in_batch.add(rel_posix)

            ext = validate_video_extension(rel_obj.name)
            root_path = os.path.realpath(os.fspath(root))
            candidate_path = os.path.realpath(os.path.join(root_path, rel_obj.as_posix()))
            if not candidate_path.startswith(root_path + os.sep):
                raise ValidationError("Path escapes the approved media storage directory.")
            resolved = Path(candidate_path)
            _assert_not_game_images_path(resolved, settings)
            if not resolved.exists() or not resolved.is_file():
                raise NotFoundError(f"File '{rel_posix}' does not exist in storage.")

            # Check path duplicate before hashing large files.
            existing_by_path = find_duplicate_recording(
                db,
                storage_volume_id=effective_volume_id,
                relative_path=rel_posix,
            )
            if existing_by_path is not None:
                skipped_count += 1
                results.append(
                    RecordingImportItemResult(
                        relative_path=rel_posix,
                        filename=rel_obj.name,
                        status="skipped_duplicate",
                        recording_id=existing_by_path.id,
                        reason=f"Already imported as recording #{existing_by_path.id}.",
                    )
                )
                continue

            sha256, file_size = _compute_file_sha256_and_size(resolved, root)
            if file_size == 0:
                raise ValidationError(f"File '{rel_posix}' is empty (0 bytes).")

            existing_by_hash = find_duplicate_recording(
                db,
                storage_volume_id=effective_volume_id,
                relative_path=rel_posix,
                sha256=sha256,
            )
            if existing_by_hash is not None:
                skipped_count += 1
                results.append(
                    RecordingImportItemResult(
                        relative_path=rel_posix,
                        filename=rel_obj.name,
                        status="skipped_duplicate",
                        recording_id=existing_by_hash.id,
                        reason=(
                            f"Duplicate file content matches existing recording "
                            f"#{existing_by_hash.id} ({existing_by_hash.filename})."
                        ),
                    )
                )
                continue

            if payload.probe_metadata:
                duration, metadata_fields = probe_media_metadata(resolved, fallback_extension=ext)
            else:
                duration = None
                metadata_fields = {"container_format": ext.lstrip("."), "is_hdr": False}

            vol_identity = f"vol:{volume.volume_key}" if volume is not None and volume.volume_key else None
            created = _persist_verified_recording(
                db,
                game_id=payload.game_id,
                storage_volume_id=effective_volume_id,
                filename=rel_obj.name,
                original_filename=rel_obj.name,
                relative_path=rel_posix,
                sha256=sha256,
                file_size_bytes=file_size,
                duration_seconds=duration,
                metadata_fields=metadata_fields,
                notes=notes,
                source_path=os.fspath(resolved),
                volume_identity=vol_identity,
            )
            imported_count += 1
            results.append(
                RecordingImportItemResult(
                    relative_path=rel_posix,
                    filename=rel_obj.name,
                    status="imported",
                    recording_id=created.id,
                    recording=_build_verified_recording_response(created),
                )
            )
        except GameCutServiceError as exc:
            error_count += 1
            results.append(
                RecordingImportItemResult(
                    relative_path=raw_rel,
                    filename=fallback_name,
                    status="error",
                    reason=exc.message,
                )
            )
        except OSError:
            error_count += 1
            results.append(
                RecordingImportItemResult(
                    relative_path=raw_rel,
                    filename=fallback_name,
                    status="error",
                    reason="Storage read error while importing file.",
                )
            )

    return RecordingImportResponse(
        imported_count=imported_count,
        skipped_count=skipped_count,
        error_count=error_count,
        results=results,
    )


async def upload_recording(
    db: Session,
    settings: Settings,
    *,
    file: UploadFile,
    storage_volume_id: int | None = None,
    game_id: int | None = None,
    subdir: str | None = None,
    notes: str | None = None,
    probe_metadata: bool = True,
) -> RecordingResponse:
    """Stream an upload through a trusted directory descriptor without path races."""
    if game_id is not None:
        catalog_service.get_game(db, game_id)

    original_filename = (file.filename or "").strip() or None
    safe_filename = sanitize_upload_filename(file.filename)
    ext = Path(safe_filename).suffix.lower()
    validate_upload_content_type(file.content_type)

    root, volume = resolve_storage_root(
        db,
        settings,
        storage_volume_id,
        create_if_default_missing=True,
    )
    if not _is_directory_writable(root):
        label = volume.name if volume is not None else "default media storage"
        raise VolumeUnavailableError(
            f"Storage volume '{label}' is read-only and cannot accept uploads."
        )
    effective_volume_id = volume.id if volume is not None else None
    rel_subdir = sanitize_relative_path(subdir or "", allow_empty=True)
    rel_parts = () if rel_subdir == Path(".") else tuple(rel_subdir.parts)
    if rel_parts:
        _assert_not_game_images_path(root.joinpath(*rel_parts), settings)

    max_bytes = settings.max_recording_upload_bytes
    chunk_size = settings.media_stream_chunk_size
    target_fd: int | None = None
    tmp_name: str | None = None
    final_name: str | None = None

    try:
        try:
            root_fd = os.open(root, _DIRECTORY_OPEN_FLAGS)
            try:
                target_fd = _open_directory_chain(root_fd, rel_parts, create=True)
            finally:
                os.close(root_fd)
        except ValidationError:
            raise
        except OSError as exc:
            raise VolumeUnavailableError(
                "Could not create or access upload directory on media storage."
            ) from exc

        digest = hashlib.sha256()
        bytes_written = 0

        # Create a private temporary file relative to the already-open target directory.
        for _attempt in range(10):
            candidate_tmp = f".upload-{uuid.uuid4().hex}.part"
            try:
                tmp_fd = os.open(
                    candidate_tmp,
                    os.O_WRONLY
                    | os.O_CREAT
                    | os.O_EXCL
                    | getattr(os, "O_NOFOLLOW", 0)
                    | getattr(os, "O_CLOEXEC", 0),
                    0o600,
                    dir_fd=target_fd,
                )
            except FileExistsError:
                continue
            tmp_name = candidate_tmp
            break
        else:
            raise VolumeUnavailableError("Could not allocate a temporary upload file.")

        try:
            with os.fdopen(tmp_fd, "wb") as handle:
                while True:
                    chunk = await file.read(chunk_size)
                    if not chunk:
                        break
                    bytes_written += len(chunk)
                    if bytes_written > max_bytes:
                        raise PayloadTooLargeError(
                            f"Uploaded file exceeds maximum allowed size of {max_bytes} bytes."
                        )
                    digest.update(chunk)
                    handle.write(chunk)
                handle.flush()
                os.fsync(handle.fileno())
        except OSError as exc:
            raise VolumeUnavailableError(
                "Storage write error while saving uploaded file."
            ) from exc

        if bytes_written == 0:
            raise ValidationError("Uploaded file is empty (0 bytes).")

        sha256 = digest.hexdigest()
        existing_by_hash = db.execute(
            select(Recording)
            .where(Recording.is_deleted.is_(False), Recording.sha256 == sha256)
            .limit(1)
        ).scalar_one_or_none()
        if existing_by_hash is not None:
            raise ConflictError(
                f"This recording is already stored as recording #{existing_by_hash.id} ({existing_by_hash.filename})."
            )

        # Hard-linking the completed temporary file gives us an atomic no-overwrite
        # operation. A collision simply retries with a fresh generated suffix.
        stem = safe_filename[: -len(ext)] if ext else safe_filename
        for attempt in range(10):
            if attempt == 0:
                candidate_name = safe_filename
            else:
                candidate_name = f"{stem}_{uuid.uuid4().hex[:8]}{ext}"
            try:
                os.link(
                    tmp_name,
                    candidate_name,
                    src_dir_fd=target_fd,
                    dst_dir_fd=target_fd,
                    follow_symlinks=False,
                )
            except FileExistsError:
                continue
            except OSError as exc:
                raise VolumeUnavailableError(
                    "Failed to finalize uploaded file in media storage."
                ) from exc
            final_name = candidate_name
            os.unlink(tmp_name, dir_fd=target_fd)
            tmp_name = None
            break
        else:
            raise VolumeUnavailableError("Could not allocate a unique recording filename.")

        os.fsync(target_fd)
        relative_parts = rel_parts + (final_name,)
        rel_posix = Path(*relative_parts).as_posix()
        final_path = root.joinpath(*relative_parts)

        if probe_metadata:
            duration, metadata_fields = probe_media_metadata(final_path, fallback_extension=ext)
        else:
            duration = None
            metadata_fields = {"container_format": ext.lstrip("."), "is_hdr": False}

        cleaned_notes = notes.strip() if isinstance(notes, str) and notes.strip() else None
        vol_identity = f"vol:{volume.volume_key}" if volume is not None and volume.volume_key else None
        created = _persist_verified_recording(
            db,
            game_id=game_id,
            storage_volume_id=effective_volume_id,
            filename=final_name,
            original_filename=original_filename,
            relative_path=rel_posix,
            sha256=sha256,
            file_size_bytes=bytes_written,
            duration_seconds=duration,
            metadata_fields=metadata_fields,
            notes=cleaned_notes,
            source_path=os.fspath(final_path),
            volume_identity=vol_identity,
        )
        return _build_verified_recording_response(created)
    except Exception:
        if target_fd is not None:
            if tmp_name is not None:
                try:
                    os.unlink(tmp_name, dir_fd=target_fd)
                except OSError:
                    pass
            if final_name is not None:
                try:
                    os.unlink(final_name, dir_fd=target_fd)
                except OSError:
                    pass
        raise
    finally:
        if target_fd is not None:
            os.close(target_fd)
        await file.close()
