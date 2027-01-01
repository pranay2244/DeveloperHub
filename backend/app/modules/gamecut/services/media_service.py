from __future__ import annotations

import mimetypes
import re
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.gamecut.models import Recording, StorageVolume, VisionReviewCandidate
from app.modules.gamecut.services import volume_discovery_service
from app.modules.gamecut.services.exceptions import (
    NotFoundError,
    RangeNotSatisfiableError,
    ValidationError,
    VolumeUnavailableError,
)

_RANGE_HEADER_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


@dataclass(frozen=True)
class ByteRange:
    start: int
    end: int
    is_partial: bool

    @property
    def content_length(self) -> int:
        return self.end - self.start + 1


@dataclass(frozen=True)
class ResolvedMediaFile:
    path: Path
    file_size: int
    media_type: str
    filename: str


def _validate_relative_media_path(rel_path: str) -> Path:
    if not rel_path or "\x00" in rel_path or "\\" in rel_path:
        raise ValidationError("Invalid relative media path.")
    candidate = Path(rel_path)
    if candidate.is_absolute() or ".." in candidate.parts:
        raise ValidationError("Absolute paths and parent directory traversal are not allowed.")
    return candidate


def _is_within_any_root(resolved_path: Path, approved_roots: list[Path]) -> bool:
    for root in approved_roots:
        resolved_root = root.resolve()
        if resolved_path.is_relative_to(resolved_root) and resolved_path != resolved_root:
            return True
    return False


def _resolve_against_approved_roots(
    rel_path: str,
    approved_roots: list[Path],
    *,
    preferred_volume: StorageVolume | None = None,
) -> Path:
    safe_rel = _validate_relative_media_path(rel_path)
    if not approved_roots:
        raise VolumeUnavailableError("No approved media storage roots are configured.")

    if preferred_volume is not None:
        if not preferred_volume.is_online:
            raise VolumeUnavailableError(
                f"Storage volume '{preferred_volume.name}' is marked offline."
            )
        volume_root = Path(preferred_volume.mount_path).resolve()
        is_approved_root = (
            _is_within_any_root(volume_root, approved_roots)
            or volume_root in [r.resolve() for r in approved_roots]
            or volume_discovery_service.is_eligible_external_mount_path(volume_root)
        )
        if not is_approved_root:
            raise ValidationError(
                f"Storage volume '{preferred_volume.name}' is outside approved media roots."
            )
        probe = volume_discovery_service.probe_volume_access(volume_root)
        if probe.access_mode == "permission_denied":
            guidance = probe.permission_guidance or volume_discovery_service.build_macos_permission_guidance()
            raise VolumeUnavailableError(
                f"Permission denied accessing '{preferred_volume.name}'. {guidance}"
            )
        if probe.access_mode == "unavailable":
            raise VolumeUnavailableError(
                probe.unavailable_reason
                or f"Storage volume '{preferred_volume.name}' is disconnected or inaccessible."
            )

        resolved = (volume_root / safe_rel).resolve(strict=False)
        if not resolved.is_relative_to(volume_root) or resolved == volume_root:
            raise ValidationError("Resolved media path escapes approved media roots.")
        if not resolved.exists() or not resolved.is_file():
            raise NotFoundError("Media file not found on storage volume.")
        return resolved

    found_root = False
    for root in approved_roots:
        resolved_root = root.resolve()
        try:
            if not resolved_root.exists() or not resolved_root.is_dir():
                continue
        except OSError:
            continue
        found_root = True
        resolved = (resolved_root / safe_rel).resolve(strict=False)
        if not resolved.is_relative_to(resolved_root):
            raise ValidationError("Resolved media path escapes approved media root.")
        if resolved.exists() and resolved.is_file():
            return resolved

    if not found_root:
        raise VolumeUnavailableError("No approved media storage roots are currently accessible.")
    raise NotFoundError("Media file not found in approved media roots.")


def _build_media_info(path: Path) -> ResolvedMediaFile:
    try:
        stat = path.stat()
    except OSError as exc:
        raise NotFoundError("Media file could not be accessed.") from exc
    guessed, _ = mimetypes.guess_type(path.name)
    return ResolvedMediaFile(
        path=path,
        file_size=stat.st_size,
        media_type=guessed or "application/octet-stream",
        filename=path.name,
    )


def resolve_recording_media(
    db: Session,
    settings: Settings,
    recording_id: int,
) -> ResolvedMediaFile:
    recording = db.get(Recording, recording_id)
    if recording is None or recording.is_deleted:
        raise NotFoundError(f"Recording {recording_id} not found.")
    volume = db.get(StorageVolume, recording.storage_volume_id) if recording.storage_volume_id else None
    approved_roots = settings.effective_vision_review_media_roots
    if recording.source_path:
        if volume is not None:
            if not volume.is_online:
                raise VolumeUnavailableError(f"Storage volume '{volume.name}' is marked offline.")
            volume_root = Path(volume.mount_path).resolve()
            is_approved_root = (
                _is_within_any_root(volume_root, approved_roots)
                or volume_root in [r.resolve() for r in approved_roots]
                or volume_discovery_service.is_eligible_external_mount_path(volume_root)
            )
            if not is_approved_root:
                raise ValidationError(
                    f"Storage volume '{volume.name}' is outside approved media roots."
                )
            probe = volume_discovery_service.probe_volume_access(volume_root)
            if probe.access_mode == "permission_denied":
                guidance = (
                    probe.permission_guidance
                    or volume_discovery_service.build_macos_permission_guidance()
                )
                raise VolumeUnavailableError(
                    f"Permission denied accessing '{volume.name}'. {guidance}"
                )
            if probe.access_mode == "unavailable":
                raise VolumeUnavailableError(
                    probe.unavailable_reason
                    or f"Storage volume '{volume.name}' is disconnected or inaccessible."
                )
            resolved_src = Path(recording.source_path).resolve(strict=False)
            if not resolved_src.is_relative_to(volume_root) or resolved_src == volume_root:
                raise ValidationError("Recording source_path escapes its registered storage volume.")
            if not resolved_src.exists() or not resolved_src.is_file():
                raise NotFoundError("Media file not found at its registered source path.")
            return _build_media_info(resolved_src)
        resolved_src = Path(recording.source_path).resolve(strict=False)
        if not _is_within_any_root(resolved_src, approved_roots):
            raise ValidationError("Recording source_path is outside approved media roots.")
        if resolved_src.exists() and resolved_src.is_file():
            return _build_media_info(resolved_src)
    resolved = _resolve_against_approved_roots(
        recording.relative_path,
        approved_roots,
        preferred_volume=volume,
    )
    return _build_media_info(resolved)


def resolve_candidate_media(
    db: Session,
    settings: Settings,
    candidate: VisionReviewCandidate,
    asset_kind: str,
) -> ResolvedMediaFile:
    if asset_kind == "clip":
        rel_path = candidate.review_clip_rel_path
        volume = None
        if rel_path is None:
            recording = db.get(Recording, candidate.recording_id)
            if recording is None:
                raise NotFoundError("Associated recording not found.")
            rel_path = recording.relative_path
            volume = (
                db.get(StorageVolume, recording.storage_volume_id)
                if recording.storage_volume_id
                else None
            )
    elif asset_kind == "thumbnail":
        rel_path = candidate.thumbnail_rel_path
        volume = None
        if rel_path is None:
            raise NotFoundError(f"Thumbnail not configured for candidate '{candidate.candidate_key}'.")
    else:
        raise ValidationError("asset_kind must be 'clip' or 'thumbnail'.")

    resolved = _resolve_against_approved_roots(
        rel_path,
        settings.effective_vision_review_media_roots,
        preferred_volume=volume,
    )
    return _build_media_info(resolved)


def parse_byte_range(range_header: str | None, file_size: int) -> ByteRange:
    """Parse a single RFC 9110 HTTP byte Range header against file_size."""
    if not range_header:
        if file_size == 0:
            return ByteRange(start=0, end=-1, is_partial=False)
        return ByteRange(start=0, end=file_size - 1, is_partial=False)

    match = _RANGE_HEADER_RE.fullmatch(range_header.strip())
    if match is None:
        raise RangeNotSatisfiableError("Malformed or unsupported Range header.", file_size=file_size)

    start_raw, end_raw = match.groups()
    if not start_raw and not end_raw:
        raise RangeNotSatisfiableError("Empty byte range.", file_size=file_size)

    if file_size == 0:
        raise RangeNotSatisfiableError("Cannot satisfy range for empty file.", file_size=0)

    if not start_raw:
        # Suffix range: bytes=-N
        suffix = int(end_raw)
        if suffix <= 0:
            raise RangeNotSatisfiableError("Suffix byte range must be positive.", file_size=file_size)
        start = max(file_size - suffix, 0)
        end = file_size - 1
        return ByteRange(start=start, end=end, is_partial=True)

    start = int(start_raw)
    if start >= file_size:
        raise RangeNotSatisfiableError("Range start exceeds file size.", file_size=file_size)

    if not end_raw:
        end = file_size - 1
    else:
        end = int(end_raw)
        if end < start:
            raise RangeNotSatisfiableError("Range end precedes range start.", file_size=file_size)
        end = min(end, file_size - 1)

    return ByteRange(start=start, end=end, is_partial=True)


def iter_file_range(
    path: Path,
    start: int,
    length: int,
    chunk_size: int,
) -> Iterator[bytes]:
    """Stream a byte range in bounded chunks without loading the whole file into memory."""
    if length <= 0:
        return
    remaining = length
    with path.open("rb") as handle:
        handle.seek(start)
        while remaining > 0:
            to_read = min(chunk_size, remaining)
            chunk = handle.read(to_read)
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk
