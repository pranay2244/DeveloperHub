from __future__ import annotations

import os
import re
import shutil
import uuid
from pathlib import Path

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.gamecut.schemas.catalog import (
    RecordingStageResponse,
    StagedRecordingAsset,
)
from app.modules.gamecut.services import catalog_service, source_reference_service
from app.modules.gamecut.services.exceptions import ValidationError

_SAFE_JOB_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$")
_COPY_CHUNK_BYTES = 1024 * 1024


def _resolve_job_workspace(settings: Settings, job_key: str) -> Path:
    cleaned = job_key.strip()
    if not _SAFE_JOB_KEY_RE.fullmatch(cleaned):
        raise ValidationError(
            "job_key must contain only letters, numbers, dots, underscores, or hyphens."
        )
    base_dir = settings.effective_editing_workspace_dir
    target = (base_dir / cleaned).resolve(strict=False)
    if not target.is_relative_to(base_dir) or target == base_dir:
        raise ValidationError("Invalid editing workspace path.")
    return target


def stage_recordings_for_editing(
    db: Session,
    settings: Settings,
    *,
    job_key: str,
    recording_ids: list[int],
    reuse_existing: bool = True,
) -> RecordingStageResponse:
    """Stage ONLY the explicitly requested recordings into editing_workspace, leaving sources untouched."""
    workspace_dir = _resolve_job_workspace(settings, job_key)
    workspace_dir.mkdir(parents=True, exist_ok=True)

    staged: list[StagedRecordingAsset] = []
    seen: set[int] = set()
    for rec_id in recording_ids:
        if rec_id in seen:
            continue
        seen.add(rec_id)

        verify_res = source_reference_service.verify_recording_source(db, settings, rec_id)
        if verify_res.availability != "available":
            raise ValidationError(
                f"Recording #{rec_id} cannot be staged because its source is '{verify_res.availability}': {verify_res.reason}"
            )

        rec = catalog_service.get_recording(db, rec_id)
        if rec.source_path:
            source = Path(os.path.realpath(rec.source_path))
            effective_source_path = rec.source_path
        elif rec.storage_volume is not None:
            vol_root = Path(rec.storage_volume.mount_path).resolve()
            source = (vol_root / rec.relative_path).resolve(strict=False)
            if not source.is_relative_to(vol_root) or source == vol_root:
                raise ValidationError(f"Recording #{rec_id} path escapes its registered volume.")
            effective_source_path = source.as_posix()
        else:
            raise ValidationError(f"Recording #{rec_id} has no canonical source_path.")
        ext = rec.file_extension or source.suffix.lower() or ".mp4"
        dest_name = f"rec_{rec.id}{ext}"
        dest = workspace_dir / dest_name

        if reuse_existing and dest.exists() and dest.is_file():
            existing_hash, existing_size = source_reference_service.stream_sha256_file(dest)
            if rec.sha256 and existing_hash == rec.sha256:
                staged.append(
                    StagedRecordingAsset(
                        recording_id=rec.id,
                        source_path=effective_source_path,
                        staged_path=dest.as_posix(),
                        file_size_bytes=existing_size,
                        sha256=existing_hash,
                        reused=True,
                    )
                )
                continue

        # Atomic bounded-chunk staging copy; original source file is opened read-only and never altered.
        tmp_path = workspace_dir / f".stage-{uuid.uuid4().hex}.part"
        try:
            total_written = 0
            with open(source, "rb") as src_fh, open(tmp_path, "wb") as dst_fh:
                while True:
                    chunk = src_fh.read(_COPY_CHUNK_BYTES)
                    if not chunk:
                        break
                    dst_fh.write(chunk)
                    total_written += len(chunk)
                dst_fh.flush()
                os.fsync(dst_fh.fileno())
            os.replace(tmp_path, dest)
        except Exception:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass
            raise

        staged.append(
            StagedRecordingAsset(
                recording_id=rec.id,
                source_path=effective_source_path,
                staged_path=dest.as_posix(),
                file_size_bytes=total_written,
                sha256=rec.sha256,
                reused=False,
            )
        )

    return RecordingStageResponse(
        job_key=job_key.strip(),
        workspace_dir=workspace_dir.as_posix(),
        staged=staged,
    )


def cleanup_editing_workspace(settings: Settings, job_key: str) -> bool:
    """Remove only the staged files for a specific editing job without touching source files."""
    workspace_dir = _resolve_job_workspace(settings, job_key)
    if not workspace_dir.exists():
        return False
    shutil.rmtree(workspace_dir)
    return True
