from __future__ import annotations

import hashlib
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.gamecut.models import Recording, StorageVolume
from app.modules.gamecut.services.exceptions import (
    NotFoundError,
    ValidationError,
    VolumeUnavailableError,
)
from app.modules.gamecut.services.media_service import (
    _is_within_any_root,
    _resolve_against_approved_roots,
    _validate_relative_media_path,
)
from app.modules.gamecut.worker.registry import JobHandlerError

_HASH_CHUNK_BYTES = 1024 * 1024


@dataclass(frozen=True)
class ResolvedWorkerPath:
    absolute_path: Path
    relative_path: str
    root_path: Path
    storage_volume_id: int | None


def compute_file_sha256_and_size(path: Path) -> tuple[str, int]:
    """Stream a file to compute its lowercase SHA-256 hex digest and byte size."""
    digest = hashlib.sha256()
    total = 0
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(_HASH_CHUNK_BYTES)
            if not chunk:
                break
            digest.update(chunk)
            total += len(chunk)
    return digest.hexdigest(), total


def _match_root(resolved: Path, roots: list[Path]) -> Path | None:
    for root in roots:
        resolved_root = root.resolve()
        if resolved.is_relative_to(resolved_root) and resolved != resolved_root:
            return resolved_root
    return None


def _validate_filename(name: str) -> None:
    if not name or name in {".", ".."} or "\x00" in name or "/" in name or "\\" in name:
        raise JobHandlerError(
            "invalid_output_filename",
            f"Unsafe filename '{name}'.",
            retryable=False,
        )
    if name.strip() != name:
        raise JobHandlerError(
            "invalid_output_filename",
            "Output filename cannot have leading or trailing whitespace.",
            retryable=False,
        )


def resolve_input_media_path(
    db: Session,
    settings: Settings,
    *,
    recording_id: int | None = None,
    relative_path: str | None = None,
    storage_volume_id: int | None = None,
) -> ResolvedWorkerPath:
    """Resolve and validate a job input media file against configured approved media roots."""
    approved_roots = settings.effective_vision_review_media_roots
    volume: StorageVolume | None = None

    if recording_id is not None:
        recording = db.get(Recording, recording_id)
        if recording is None or recording.is_deleted:
            raise JobHandlerError(
                "recording_not_found",
                f"Recording {recording_id} not found or deleted.",
                retryable=False,
            )
        rel_path = recording.relative_path
        vol_id = storage_volume_id if storage_volume_id is not None else recording.storage_volume_id
    elif relative_path is not None:
        rel_path = relative_path
        vol_id = storage_volume_id
    else:
        raise JobHandlerError(
            "missing_input_path",
            "Job payload must specify either 'recording_id' or 'relative_path'.",
            retryable=False,
        )

    if vol_id is not None:
        volume = db.get(StorageVolume, vol_id)
        if volume is None:
            raise JobHandlerError(
                "storage_volume_not_found",
                f"Storage volume {vol_id} not found.",
                retryable=False,
            )

    try:
        resolved = _resolve_against_approved_roots(
            rel_path,
            approved_roots,
            preferred_volume=volume,
        )
    except NotFoundError as exc:
        raise JobHandlerError("input_not_found", exc.message, retryable=False) from exc
    except ValidationError as exc:
        raise JobHandlerError("invalid_input_path", exc.message, retryable=False) from exc
    except VolumeUnavailableError as exc:
        raise JobHandlerError("volume_unavailable", exc.message, retryable=True) from exc

    matched_root = _match_root(resolved, approved_roots)
    if matched_root is None:
        raise JobHandlerError(
            "invalid_input_path",
            "Resolved input path escapes approved media roots.",
            retryable=False,
        )
    normalized_rel = resolved.relative_to(matched_root).as_posix()
    return ResolvedWorkerPath(
        absolute_path=resolved,
        relative_path=normalized_rel,
        root_path=matched_root,
        storage_volume_id=volume.id if volume is not None else None,
    )


def resolve_output_media_path(
    settings: Settings,
    db: Session,
    *,
    output_relative_path: str,
    storage_volume_id: int | None = None,
    allowed_extensions: frozenset[str] | None = None,
    allow_overwrite: bool = False,
) -> ResolvedWorkerPath:
    """Resolve and validate a job output path inside approved media storage."""
    try:
        safe_rel = _validate_relative_media_path(output_relative_path.strip())
    except ValidationError as exc:
        raise JobHandlerError("invalid_output_path", exc.message, retryable=False) from exc

    if not safe_rel.parts:
        raise JobHandlerError("invalid_output_path", "Output path cannot be empty.", retryable=False)
    for part in safe_rel.parts:
        _validate_filename(part)

    suffix = safe_rel.suffix.lower()
    if allowed_extensions is not None and suffix not in allowed_extensions:
        allowed = ", ".join(sorted(allowed_extensions))
        raise JobHandlerError(
            "invalid_output_extension",
            f"Unsupported output extension '{suffix or '(none)'}'. Allowed: {allowed}.",
            retryable=False,
        )

    approved_roots = settings.effective_vision_review_media_roots
    if not approved_roots:
        raise JobHandlerError(
            "volume_unavailable",
            "No approved media storage roots are configured.",
            retryable=True,
        )

    volume: StorageVolume | None = None
    if storage_volume_id is not None:
        volume = db.get(StorageVolume, storage_volume_id)
        if volume is None:
            raise JobHandlerError(
                "storage_volume_not_found",
                f"Storage volume {storage_volume_id} not found.",
                retryable=False,
            )
        if not volume.is_online:
            raise JobHandlerError(
                "volume_unavailable",
                f"Storage volume '{volume.name}' is marked offline.",
                retryable=True,
            )
        base_root = Path(volume.mount_path).resolve()
        if not _is_within_any_root(base_root, approved_roots) and base_root not in [
            r.resolve() for r in approved_roots
        ]:
            raise JobHandlerError(
                "invalid_output_path",
                f"Storage volume '{volume.name}' is outside approved media roots.",
                retryable=False,
            )
    else:
        base_root = approved_roots[0].resolve()

    resolved = (base_root / safe_rel).resolve(strict=False)
    if not resolved.is_relative_to(base_root) or resolved == base_root:
        raise JobHandlerError(
            "invalid_output_path",
            "Resolved output path escapes approved media root.",
            retryable=False,
        )
    if not _is_within_any_root(resolved, approved_roots):
        raise JobHandlerError(
            "invalid_output_path",
            "Resolved output path escapes approved media roots.",
            retryable=False,
        )

    if resolved.exists() and not resolved.is_file():
        raise JobHandlerError(
            "invalid_output_path",
            "Output path already exists and is not a regular file.",
            retryable=False,
        )
    if resolved.exists() and not allow_overwrite:
        raise JobHandlerError(
            "output_exists",
            f"Output file '{safe_rel.as_posix()}' already exists.",
            retryable=False,
        )

    matched_root = _match_root(resolved, approved_roots) or base_root
    return ResolvedWorkerPath(
        absolute_path=resolved,
        relative_path=resolved.relative_to(matched_root).as_posix(),
        root_path=matched_root,
        storage_volume_id=volume.id if volume is not None else None,
    )
