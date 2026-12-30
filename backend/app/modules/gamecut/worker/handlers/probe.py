from __future__ import annotations

import json
import shutil
import subprocess
import time
from typing import Any

from app.modules.gamecut.services.ingest_service import (
    _parse_ratio,
    _to_non_negative_int,
    _to_positive_float,
    _to_positive_int,
)
from app.modules.gamecut.worker.paths import resolve_input_media_path
from app.modules.gamecut.worker.registry import (
    JobContext,
    JobExecutionResult,
    JobHandlerError,
)

_HDR_TRANSFERS: frozenset[str] = frozenset({"smpte2084", "arib-std-b67"})


def _parse_optional_int(payload: dict[str, Any], key: str) -> int | None:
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


def _extract_probe_metadata(raw_probe: dict[str, Any], fallback_ext: str) -> tuple[float | None, dict[str, Any]]:
    fmt = raw_probe.get("format") if isinstance(raw_probe.get("format"), dict) else {}
    streams = raw_probe.get("streams") if isinstance(raw_probe.get("streams"), list) else []
    video_stream = next(
        (s for s in streams if isinstance(s, dict) and s.get("codec_type") == "video"),
        None,
    )
    audio_streams = [s for s in streams if isinstance(s, dict) and s.get("codec_type") == "audio"]
    subtitle_streams = [s for s in streams if isinstance(s, dict) and s.get("codec_type") == "subtitle"]
    audio_stream = audio_streams[0] if audio_streams else None

    duration = _to_positive_float(fmt.get("duration"))
    if duration is None and video_stream is not None:
        duration = _to_positive_float(video_stream.get("duration"))

    format_name = fmt.get("format_name")
    ext_format = fallback_ext.lstrip(".").lower() or None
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
        "duration_seconds": duration,
        "video_codec": (
            str(video_stream.get("codec_name")).strip()[:64]
            if video_stream and video_stream.get("codec_name")
            else None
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
        "audio_track_count": len(audio_streams),
        "subtitle_track_count": len(subtitle_streams),
        "stream_count": len(streams),
    }
    return duration, metadata


def probe_handler(ctx: JobContext) -> JobExecutionResult:
    """Inspect media technical metadata using ffprobe with shell=False and strict timeouts."""
    payload = ctx.job.payload_json or {}
    if not isinstance(payload, dict):
        raise JobHandlerError("invalid_payload", "Job payload_json must be an object.", retryable=False)

    recording_id = _parse_optional_int(payload, "recording_id")
    storage_volume_id = _parse_optional_int(payload, "storage_volume_id")
    relative_path = payload.get("relative_path")
    if relative_path is not None and not isinstance(relative_path, str):
        raise JobHandlerError("invalid_payload", "Field 'relative_path' must be a string.", retryable=False)

    timeout_seconds = _parse_timeout(payload, ctx.command_timeout_seconds)
    resolved_input = resolve_input_media_path(
        ctx.db,
        ctx.settings,
        recording_id=recording_id,
        relative_path=relative_path,
        storage_volume_id=storage_volume_id,
    )

    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        raise JobHandlerError(
            "ffprobe_unavailable",
            "ffprobe executable was not found on PATH.",
            retryable=False,
        )

    cmd = [
        ffprobe_bin,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(resolved_input.absolute_path),
    ]
    started = time.monotonic()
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
            "ffprobe_timeout",
            f"ffprobe timed out after {timeout_seconds:.1f}s.",
            retryable=True,
            metrics_json={"duration_ms": elapsed_ms, "timeout_seconds": timeout_seconds},
        ) from exc
    except OSError as exc:
        elapsed_ms = int((time.monotonic() - started) * 1000)
        raise JobHandlerError(
            "ffprobe_exec_error",
            f"Failed to execute ffprobe: {exc}",
            retryable=True,
            metrics_json={"duration_ms": elapsed_ms},
        ) from exc

    elapsed_ms = int((time.monotonic() - started) * 1000)
    if proc.returncode != 0:
        stderr = (proc.stderr or "").strip()[:1000]
        raise JobHandlerError(
            "ffprobe_failed",
            stderr or f"ffprobe exited with status {proc.returncode}.",
            exit_code=proc.returncode,
            retryable=False,
            metrics_json={"duration_ms": elapsed_ms, "exit_code": proc.returncode},
        )

    try:
        raw_probe = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise JobHandlerError(
            "ffprobe_invalid_output",
            f"ffprobe returned invalid JSON output: {exc}",
            exit_code=proc.returncode,
            retryable=False,
            metrics_json={"duration_ms": elapsed_ms, "exit_code": proc.returncode},
        ) from exc

    if not isinstance(raw_probe, dict):
        raise JobHandlerError(
            "ffprobe_invalid_output",
            "ffprobe JSON output must be an object.",
            exit_code=proc.returncode,
            retryable=False,
            metrics_json={"duration_ms": elapsed_ms, "exit_code": proc.returncode},
        )

    duration_seconds, metadata = _extract_probe_metadata(
        raw_probe,
        resolved_input.absolute_path.suffix,
    )
    file_size_bytes = resolved_input.absolute_path.stat().st_size
    result_json: dict[str, Any] = {
        "recording_id": recording_id,
        "input_path": resolved_input.relative_path,
        "storage_volume_id": resolved_input.storage_volume_id,
        "file_size_bytes": file_size_bytes,
        "duration_seconds": duration_seconds,
        "metadata": metadata,
        "raw_probe": raw_probe,
    }
    metrics_json: dict[str, Any] = {
        "duration_ms": elapsed_ms,
        "exit_code": proc.returncode,
        "file_size_bytes": file_size_bytes,
        "stream_count": metadata["stream_count"],
    }
    return JobExecutionResult(result_json=result_json, metrics_json=metrics_json)
