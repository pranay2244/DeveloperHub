from __future__ import annotations

import mimetypes
import os
import shutil
import subprocess
import time
from typing import Any

from sqlalchemy import select

from app.modules.gamecut.models import ChannelAsset
from app.modules.gamecut.schemas.channel_assets import ChannelAssetCreate
from app.modules.gamecut.services import channel_asset_service
from app.modules.gamecut.worker.paths import (
    compute_file_sha256_and_size,
    resolve_input_media_path,
    resolve_output_media_path,
)
from app.modules.gamecut.worker.registry import (
    JobContext,
    JobExecutionResult,
    JobHandlerError,
)

ALLOWED_THUMBNAIL_EXTENSIONS: frozenset[str] = frozenset({".jpg", ".jpeg", ".png", ".webp"})


def _parse_optional_positive_int(payload: dict[str, Any], key: str) -> int | None:
    raw = payload.get(key)
    if raw is None:
        return None
    if isinstance(raw, bool) or not isinstance(raw, int) or raw < 1:
        raise JobHandlerError(
            "invalid_payload",
            f"Field '{key}' must be a positive integer.",
            retryable=False,
        )
    return raw


def _parse_non_negative_float(payload: dict[str, Any], key: str, default: float) -> float:
    raw = payload.get(key)
    if raw is None:
        return default
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or raw < 0:
        raise JobHandlerError(
            "invalid_payload",
            f"Field '{key}' must be a non-negative number.",
            retryable=False,
        )
    return float(raw)


def _parse_timeout(payload: dict[str, Any], default_timeout: float) -> float:
    raw = payload.get("timeout_seconds")
    if raw is None:
        return default_timeout
    if isinstance(raw, bool) or not isinstance(raw, (int, float)) or raw <= 0:
        raise JobHandlerError(
            "invalid_payload",
            "Field 'timeout_seconds' must be a positive number.",
            retryable=False,
        )
    return min(float(raw), default_timeout)


def _find_existing_thumbnail_asset(
    ctx: JobContext,
    *,
    output_relative_path: str,
) -> ChannelAsset | None:
    stmt = (
        select(ChannelAsset)
        .where(
            ChannelAsset.production_id == ctx.production.id,
            ChannelAsset.asset_type == "thumbnail",
            ChannelAsset.file_path == output_relative_path,
        )
        .order_by(ChannelAsset.id.asc())
        .limit(1)
    )
    return ctx.db.execute(stmt).scalar_one_or_none()


def thumbnail_handler(ctx: JobContext) -> JobExecutionResult:
    """Generate a thumbnail frame with FFmpeg and register it as a ChannelAsset."""
    payload = ctx.job.payload_json or {}
    if not isinstance(payload, dict):
        raise JobHandlerError("invalid_payload", "Job payload_json must be an object.", retryable=False)

    recording_id = _parse_optional_positive_int(payload, "recording_id")
    input_volume_id = _parse_optional_positive_int(payload, "storage_volume_id")
    output_volume_id = _parse_optional_positive_int(payload, "output_storage_volume_id")
    if output_volume_id is None:
        output_volume_id = input_volume_id

    relative_path = payload.get("relative_path")
    if relative_path is not None and not isinstance(relative_path, str):
        raise JobHandlerError("invalid_payload", "Field 'relative_path' must be a string.", retryable=False)

    raw_output_path = payload.get("output_path")
    if raw_output_path is None:
        output_rel_str = f"thumbnails/prod_{ctx.production.id}_job_{ctx.job.id}.jpg"
    elif isinstance(raw_output_path, str):
        output_rel_str = raw_output_path
    else:
        raise JobHandlerError("invalid_payload", "Field 'output_path' must be a string.", retryable=False)

    timestamp_seconds = _parse_non_negative_float(payload, "timestamp_seconds", 1.0)
    width = _parse_optional_positive_int(payload, "width")
    height = _parse_optional_positive_int(payload, "height")
    quality = _parse_optional_positive_int(payload, "quality")
    if quality is not None and not (2 <= quality <= 31):
        raise JobHandlerError(
            "invalid_payload",
            "Field 'quality' must be between 2 and 31.",
            retryable=False,
        )

    overwrite = bool(payload.get("overwrite", False))
    is_primary = bool(payload.get("is_primary", False))
    platform = str(payload.get("platform") or "youtube").strip()[:32] or "youtube"
    label = str(
        payload.get("label") or f"{ctx.production.name} Thumbnail ({ctx.job.job_key})"
    ).strip()[:200]
    timeout_seconds = _parse_timeout(payload, ctx.command_timeout_seconds)

    resolved_input = resolve_input_media_path(
        ctx.db,
        ctx.settings,
        recording_id=recording_id,
        relative_path=relative_path,
        storage_volume_id=input_volume_id,
    )

    # First resolve output path allowing existing file so we can perform idempotency lookup cleanly.
    resolved_output = resolve_output_media_path(
        ctx.settings,
        ctx.db,
        output_relative_path=output_rel_str,
        storage_volume_id=output_volume_id,
        allowed_extensions=ALLOWED_THUMBNAIL_EXTENSIONS,
        allow_overwrite=True,
    )

    existing_asset = _find_existing_thumbnail_asset(
        ctx,
        output_relative_path=resolved_output.relative_path,
    )
    if resolved_output.absolute_path.exists() and not overwrite:
        if existing_asset is not None:
            sha256, file_size = compute_file_sha256_and_size(resolved_output.absolute_path)
            return JobExecutionResult(
                result_json={
                    "already_existed": True,
                    "channel_asset_id": existing_asset.id,
                    "output_path": resolved_output.relative_path,
                    "filename": resolved_output.absolute_path.name,
                    "mime_type": existing_asset.mime_type,
                    "file_size_bytes": file_size,
                    "sha256": sha256,
                    "timestamp_seconds": timestamp_seconds,
                    "input_path": resolved_input.relative_path,
                },
                metrics_json={"duration_ms": 0, "file_size_bytes": file_size, "skipped": True},
            )
        raise JobHandlerError(
            "output_exists",
            f"Output file '{resolved_output.relative_path}' already exists.",
            retryable=False,
        )

    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise JobHandlerError(
            "ffmpeg_unavailable",
            "ffmpeg executable was not found on PATH.",
            retryable=False,
        )

    output_path = resolved_output.absolute_path
    output_path.parent.mkdir(parents=True, exist_ok=True)
    # Re-verify resolved parent stayed inside the approved root after directory creation.
    if not output_path.parent.resolve().is_relative_to(resolved_output.root_path.resolve()):
        raise JobHandlerError(
            "invalid_output_path",
            "Output directory escapes approved media root.",
            retryable=False,
        )

    temp_path = output_path.with_name(
        f".{output_path.stem}.tmp.{os.getpid()}.{ctx.job.id}.{ctx.attempt.attempt_number}{output_path.suffix}"
    )

    cmd: list[str] = [
        ffmpeg_bin,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        f"{timestamp_seconds:.3f}",
        "-i",
        str(resolved_input.absolute_path),
        "-frames:v",
        "1",
    ]
    if width is not None or height is not None:
        scale_w = str(width) if width is not None else "-2"
        scale_h = str(height) if height is not None else "-2"
        cmd.extend(["-vf", f"scale={scale_w}:{scale_h}"])
    if quality is not None and output_path.suffix.lower() in {".jpg", ".jpeg"}:
        cmd.extend(["-q:v", str(quality)])
    cmd.append(str(temp_path))

    started = time.monotonic()
    try:
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout_seconds,
                shell=False,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            elapsed_ms = int((time.monotonic() - started) * 1000)
            raise JobHandlerError(
                "ffmpeg_timeout",
                f"ffmpeg timed out after {timeout_seconds:.1f}s.",
                retryable=True,
                metrics_json={"duration_ms": elapsed_ms, "timeout_seconds": timeout_seconds},
            ) from exc
        except OSError as exc:
            elapsed_ms = int((time.monotonic() - started) * 1000)
            raise JobHandlerError(
                "ffmpeg_exec_error",
                f"Failed to execute ffmpeg: {exc}",
                retryable=True,
                metrics_json={"duration_ms": elapsed_ms},
            ) from exc

        elapsed_ms = int((time.monotonic() - started) * 1000)
        if proc.returncode != 0:
            stderr = (proc.stderr or "").strip()[:1000]
            raise JobHandlerError(
                "ffmpeg_failed",
                stderr or f"ffmpeg exited with status {proc.returncode}.",
                exit_code=proc.returncode,
                retryable=False,
                metrics_json={"duration_ms": elapsed_ms, "exit_code": proc.returncode},
            )

        if not temp_path.exists() or temp_path.stat().st_size == 0:
            raise JobHandlerError(
                "ffmpeg_empty_output",
                "ffmpeg completed without producing a non-empty thumbnail file.",
                exit_code=proc.returncode,
                retryable=False,
                metrics_json={"duration_ms": elapsed_ms, "exit_code": proc.returncode},
            )

        if overwrite:
            os.replace(temp_path, output_path)
        else:
            try:
                os.link(temp_path, output_path)
            except FileExistsError as exc:
                raise JobHandlerError(
                    "output_exists",
                    f"Output file '{resolved_output.relative_path}' already exists.",
                    retryable=False,
                    metrics_json={"duration_ms": elapsed_ms},
                ) from exc
            finally:
                if temp_path.exists():
                    temp_path.unlink(missing_ok=True)
    finally:
        if temp_path.exists():
            temp_path.unlink(missing_ok=True)

    sha256, file_size = compute_file_sha256_and_size(output_path)
    guessed_mime, _ = mimetypes.guess_type(output_path.name)
    mime_type = guessed_mime or "application/octet-stream"

    metadata_json: dict[str, Any] = {
        "job_id": ctx.job.id,
        "job_key": ctx.job.job_key,
        "attempt_number": ctx.attempt.attempt_number,
        "timestamp_seconds": timestamp_seconds,
        "input_path": resolved_input.relative_path,
        "recording_id": recording_id,
    }

    if existing_asset is not None and overwrite:
        existing_asset.filename = output_path.name
        existing_asset.mime_type = mime_type
        existing_asset.file_size_bytes = file_size
        existing_asset.sha256 = sha256
        existing_asset.width = width or existing_asset.width
        existing_asset.height = height or existing_asset.height
        existing_asset.metadata_json = metadata_json
        ctx.db.commit()
        ctx.db.refresh(existing_asset)
        asset = existing_asset
    else:
        asset = channel_asset_service.create_channel_asset(
            ctx.db,
            ChannelAssetCreate(
                project_id=ctx.production.project_id,
                deliverable_id=ctx.production.deliverable_id,
                production_id=ctx.production.id,
                asset_type="thumbnail",
                platform=platform,
                label=label,
                filename=output_path.name,
                file_path=resolved_output.relative_path,
                mime_type=mime_type,
                file_size_bytes=file_size,
                width=width,
                height=height,
                sha256=sha256,
                source="generated",
                is_primary=is_primary,
                status="ready",
                metadata_json=metadata_json,
            ),
        )

    return JobExecutionResult(
        result_json={
            "already_existed": False,
            "channel_asset_id": asset.id,
            "output_path": resolved_output.relative_path,
            "filename": output_path.name,
            "mime_type": mime_type,
            "file_size_bytes": file_size,
            "sha256": sha256,
            "timestamp_seconds": timestamp_seconds,
            "input_path": resolved_input.relative_path,
        },
        metrics_json={
            "duration_ms": elapsed_ms,
            "exit_code": 0,
            "file_size_bytes": file_size,
        },
    )
