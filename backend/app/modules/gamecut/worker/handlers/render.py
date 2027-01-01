from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.gamecut.models import (
    AnalysisPlan,
    ChannelAsset,
    Deliverable,
    Production,
    ProductionJob,
    Recording,
    VisionReview,
    VisionReviewProposedEdit,
    VisionReviewRecording,
)
from app.modules.gamecut.services import (
    ingest_service,
    source_reference_service,
    workspace_staging_service,
)
from app.modules.gamecut.services.exceptions import GameCutServiceError
from app.modules.gamecut.worker.handlers.probe import _extract_probe_metadata
from app.modules.gamecut.worker.paths import (
    compute_file_sha256_and_size,
    resolve_output_media_path,
)
from app.modules.gamecut.worker.registry import (
    JobContext,
    JobExecutionResult,
    JobHandlerError,
)

logger = logging.getLogger(__name__)

_ALLOWED_OUTPUT_EXTENSIONS: frozenset[str] = frozenset({".mp4", ".mov", ".mkv"})
_HDR_TRANSFERS: frozenset[str] = frozenset({"smpte2084", "arib-std-b67"})
_MIN_SEGMENT_SECONDS = 0.05
_PRESERVED_DELIVERABLE_LIFECYCLES: frozenset[str] = frozenset(
    {"ready_to_upload", "scheduled", "published", "archived"}
)
_SUPPORTED_CODECS: frozenset[str] = frozenset({"libx264", "libx265"})
_SUPPORTED_PRESETS: frozenset[str] = frozenset(
    {"ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower"}
)
_SUPPORTED_FIT_MODES: frozenset[str] = frozenset({"pad", "crop"})


@dataclass(frozen=True)
class RenderProfile:
    key: str
    label: str
    description: str
    width: int
    height: int
    aspect_ratio: str
    fps: float
    video_codec: str
    audio_codec: str
    audio_bitrate: str
    crf: int
    preset: str
    prefer_hdr: bool = False
    is_vertical: bool = False
    fit_mode: str = "pad"


RENDER_PROFILES: dict[str, RenderProfile] = {
    "youtube_1080p_h264": RenderProfile(
        key="youtube_1080p_h264",
        label="YouTube 1080p (H.264 SDR)",
        description="Standard 1920x1080 landscape MP4 compatible everywhere.",
        width=1920,
        height=1080,
        aspect_ratio="16:9",
        fps=60.0,
        video_codec="libx264",
        audio_codec="aac",
        audio_bitrate="192k",
        crf=18,
        preset="medium",
    ),
    "youtube_4k_h264": RenderProfile(
        key="youtube_4k_h264",
        label="YouTube 4K (H.264 SDR)",
        description="High-bitrate 3840x2160 landscape MP4 for YouTube 4K.",
        width=3840,
        height=2160,
        aspect_ratio="16:9",
        fps=60.0,
        video_codec="libx264",
        audio_codec="aac",
        audio_bitrate="256k",
        crf=18,
        preset="medium",
    ),
    "youtube_4k_hevc_hdr": RenderProfile(
        key="youtube_4k_hevc_hdr",
        label="YouTube 4K (HEVC HDR if supported)",
        description="3840x2160 H.265 10-bit preserving HDR10/HLG metadata when source and encoder support HDR; safely renders SDR otherwise.",
        width=3840,
        height=2160,
        aspect_ratio="16:9",
        fps=60.0,
        video_codec="libx265",
        audio_codec="aac",
        audio_bitrate="256k",
        crf=19,
        preset="medium",
        prefer_hdr=True,
    ),
    "youtube_short_1080x1920": RenderProfile(
        key="youtube_short_1080x1920",
        label="YouTube Short 1080×1920 (Vertical)",
        description="Vertical 9:16 1080x1920 H.264 MP4 for Shorts, Reels, and TikTok.",
        width=1080,
        height=1920,
        aspect_ratio="9:16",
        fps=60.0,
        video_codec="libx264",
        audio_codec="aac",
        audio_bitrate="192k",
        crf=19,
        preset="medium",
        is_vertical=True,
        fit_mode="crop",
    ),
    "youtube_short_4k_vertical": RenderProfile(
        key="youtube_short_4k_vertical",
        label="YouTube Short 4K Vertical (2160×3840)",
        description="High-resolution vertical 9:16 2160x3840 H.264 MP4.",
        width=2160,
        height=3840,
        aspect_ratio="9:16",
        fps=60.0,
        video_codec="libx264",
        audio_codec="aac",
        audio_bitrate="256k",
        crf=18,
        preset="medium",
        is_vertical=True,
        fit_mode="crop",
    ),
}


@dataclass(frozen=True)
class RenderSegment:
    recording_id: int
    start_seconds: float
    end_seconds: float
    action: str
    title: str | None = None

    @property
    def duration_seconds(self) -> float:
        return max(0.0, self.end_seconds - self.start_seconds)


@dataclass(frozen=True)
class FfmpegCapabilities:
    ffmpeg_available: bool
    ffprobe_available: bool
    ffmpeg_path: str | None
    ffprobe_path: str | None
    has_libx264: bool
    has_libx265: bool
    has_aac: bool
    supports_hdr_hevc: bool


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def find_ffmpeg_binary() -> str | None:
    return shutil.which("ffmpeg")


def inspect_ffmpeg_capabilities() -> FfmpegCapabilities:
    """Detect FFmpeg/FFprobe binaries and relevant encoder support without touching media drives."""
    ffmpeg_path = find_ffmpeg_binary()
    ffprobe_path = ingest_service.find_ffprobe_binary()
    has_libx264 = False
    has_libx265 = False
    has_aac = False
    supports_hdr_hevc = False

    if ffmpeg_path:
        try:
            enc = subprocess.run(
                [ffmpeg_path, "-hide_banner", "-encoders"],
                capture_output=True,
                text=True,
                timeout=8.0,
                shell=False,
                check=False,
            )
            enc_out = enc.stdout or ""
            has_libx264 = "libx264" in enc_out
            has_libx265 = "libx265" in enc_out
            has_aac = " aac " in enc_out or "\naac " in enc_out
        except Exception:
            pass

        if has_libx265:
            try:
                pf = subprocess.run(
                    [ffmpeg_path, "-hide_banner", "-h", "encoder=libx265"],
                    capture_output=True,
                    text=True,
                    timeout=8.0,
                    shell=False,
                    check=False,
                )
                pf_out = pf.stdout or ""
                supports_hdr_hevc = "yuv420p10le" in pf_out or "main10" in pf_out.lower()
            except Exception:
                supports_hdr_hevc = False

    return FfmpegCapabilities(
        ffmpeg_available=bool(ffmpeg_path),
        ffprobe_available=bool(ffprobe_path),
        ffmpeg_path=ffmpeg_path,
        ffprobe_path=ffprobe_path,
        has_libx264=has_libx264,
        has_libx265=has_libx265,
        has_aac=has_aac,
        supports_hdr_hevc=supports_hdr_hevc,
    )


def list_render_profiles_payload() -> dict[str, Any]:
    """Return available rendering profiles and host FFmpeg capabilities for the Productions UI."""
    caps = inspect_ffmpeg_capabilities()
    profiles: list[dict[str, Any]] = []
    for p in RENDER_PROFILES.values():
        codec_supported = (
            caps.has_libx265 if p.video_codec == "libx265" else caps.has_libx264
        )
        profiles.append(
            {
                "key": p.key,
                "label": p.label,
                "description": p.description,
                "width": p.width,
                "height": p.height,
                "aspect_ratio": p.aspect_ratio,
                "fps": p.fps,
                "video_codec": p.video_codec,
                "audio_codec": p.audio_codec,
                "audio_bitrate": p.audio_bitrate,
                "crf": p.crf,
                "preset": p.preset,
                "prefer_hdr": p.prefer_hdr,
                "is_vertical": p.is_vertical,
                "fit_mode": p.fit_mode,
                "available": bool(caps.ffmpeg_available and caps.ffprobe_available and codec_supported),
                "hdr_capable": bool(p.prefer_hdr and caps.supports_hdr_hevc),
            }
        )
    return {
        "ffmpeg_available": caps.ffmpeg_available,
        "ffprobe_available": caps.ffprobe_available,
        "has_libx264": caps.has_libx264,
        "has_libx265": caps.has_libx265,
        "supports_hdr_hevc": caps.supports_hdr_hevc,
        "profiles": profiles,
    }


def resolve_render_profile(
    profile_key: str | None,
    overrides: dict[str, Any] | None = None,
    *,
    deliverable: Deliverable | None = None,
) -> RenderProfile:
    """Resolve and strictly validate a RenderProfile with optional payload overrides."""
    cleaned_key = (profile_key or "").strip()
    if not cleaned_key:
        if deliverable is not None and deliverable.aspect_ratio == "9:16":
            cleaned_key = "youtube_short_1080x1920"
        elif deliverable is not None and deliverable.target_resolution and "3840" in deliverable.target_resolution:
            cleaned_key = "youtube_4k_h264"
        else:
            cleaned_key = "youtube_1080p_h264"

    base = RENDER_PROFILES.get(cleaned_key)
    if base is None:
        raise JobHandlerError(
            "invalid_render_profile",
            f"Unknown render profile '{cleaned_key}'. Allowed: {', '.join(sorted(RENDER_PROFILES))}.",
            retryable=False,
        )

    if not overrides:
        return base

    width = int(overrides.get("width", base.width))
    height = int(overrides.get("height", base.height))
    if width < 160 or width > 7680 or width % 2 != 0:
        raise JobHandlerError("invalid_render_profile", "Output width must be an even integer in [160, 7680].", retryable=False)
    if height < 160 or height > 4320 or height % 2 != 0:
        raise JobHandlerError("invalid_render_profile", "Output height must be an even integer in [160, 4320].", retryable=False)

    fps = float(overrides.get("fps", base.fps))
    if fps < 1.0 or fps > 120.0:
        raise JobHandlerError("invalid_render_profile", "Output fps must be within [1, 120].", retryable=False)

    video_codec = str(overrides.get("video_codec", base.video_codec)).strip().lower()
    if video_codec not in _SUPPORTED_CODECS:
        raise JobHandlerError(
            "invalid_render_profile",
            f"Unsupported video_codec '{video_codec}'. Allowed: {', '.join(sorted(_SUPPORTED_CODECS))}.",
            retryable=False,
        )

    preset = str(overrides.get("preset", base.preset)).strip().lower()
    if preset not in _SUPPORTED_PRESETS:
        raise JobHandlerError(
            "invalid_render_profile",
            f"Unsupported preset '{preset}'.",
            retryable=False,
        )

    crf = int(overrides.get("crf", base.crf))
    if crf < 0 or crf > 40:
        raise JobHandlerError("invalid_render_profile", "CRF must be within [0, 40].", retryable=False)

    fit_mode = str(overrides.get("fit_mode", base.fit_mode)).strip().lower()
    if fit_mode not in _SUPPORTED_FIT_MODES:
        raise JobHandlerError("invalid_render_profile", "fit_mode must be 'pad' or 'crop'.", retryable=False)

    audio_bitrate = str(overrides.get("audio_bitrate", base.audio_bitrate)).strip()
    prefer_hdr = bool(overrides.get("prefer_hdr", base.prefer_hdr))
    is_vertical = height > width
    aspect_ratio = str(overrides.get("aspect_ratio", "9:16" if is_vertical else base.aspect_ratio)).strip()

    return RenderProfile(
        key=base.key,
        label=base.label,
        description=base.description,
        width=width,
        height=height,
        aspect_ratio=aspect_ratio,
        fps=fps,
        video_codec=video_codec,
        audio_codec=base.audio_codec,
        audio_bitrate=audio_bitrate,
        crf=crf,
        preset=preset,
        prefer_hdr=prefer_hdr,
        is_vertical=is_vertical,
        fit_mode=fit_mode,
    )


def _subtract_intervals(
    base_duration: float,
    cuts: list[tuple[float, float]],
) -> list[tuple[float, float]]:
    """Subtract cut/remove intervals from [0, base_duration] and return ordered remaining ranges."""
    if not cuts:
        return [(0.0, base_duration)]
    clamped = sorted(
        (max(0.0, s), min(base_duration, e))
        for s, e in cuts
        if e > s
    )
    merged: list[tuple[float, float]] = []
    for s, e in clamped:
        if not merged or s > merged[-1][1]:
            merged.append((s, e))
        else:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))

    kept: list[tuple[float, float]] = []
    cursor = 0.0
    for s, e in merged:
        if s - cursor >= _MIN_SEGMENT_SECONDS:
            kept.append((cursor, s))
        cursor = max(cursor, e)
    if base_duration - cursor >= _MIN_SEGMENT_SECONDS:
        kept.append((cursor, base_duration))
    return kept


def _probe_local_file(ffprobe_path: str, file_path: Path, timeout_seconds: float = 30.0) -> tuple[float, dict[str, Any]]:
    cmd = [
        ffprobe_path,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(file_path),
    ]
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
        raise JobHandlerError("ffprobe_timeout", f"ffprobe timed out on {file_path.name}.", retryable=True) from exc
    except OSError as exc:
        raise JobHandlerError("ffprobe_exec_error", f"Failed to execute ffprobe: {exc}", retryable=True) from exc

    if proc.returncode != 0:
        stderr = (proc.stderr or "").strip()[:800]
        raise JobHandlerError(
            "ffprobe_failed",
            stderr or f"ffprobe failed for '{file_path.name}' (exit {proc.returncode}).",
            exit_code=proc.returncode,
            retryable=False,
        )

    try:
        raw_probe = json.loads(proc.stdout or "{}")
    except ValueError as exc:
        raise JobHandlerError("ffprobe_invalid_json", f"Invalid ffprobe JSON for '{file_path.name}'.", retryable=False) from exc

    duration, meta = _extract_probe_metadata(raw_probe, file_path.suffix.lower())
    if not meta.get("video_codec") or not meta.get("width") or not meta.get("height"):
        raise JobHandlerError(
            "invalid_media_stream",
            f"Media file '{file_path.name}' does not contain a readable video stream.",
            retryable=False,
        )
    if duration is None or duration <= 0:
        raise JobHandlerError(
            "invalid_media_duration",
            f"Media file '{file_path.name}' does not report a valid positive duration.",
            retryable=False,
        )
    return float(duration), meta


def _parse_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if num != num:  # NaN
        return None
    return num


def _resolve_approved_segments_from_review(
    db: Session,
    review: VisionReview,
) -> tuple[list[RenderSegment], list[int]]:
    if review.lifecycle_status not in {"approved", "rendered"}:
        raise JobHandlerError(
            "plan_not_approved",
            f"VisionReview #{review.id} must be approved before rendering (current status: '{review.lifecycle_status}').",
            retryable=False,
        )

    edits = list(
        db.execute(
            select(VisionReviewProposedEdit)
            .where(VisionReviewProposedEdit.review_id == review.id)
            .order_by(VisionReviewProposedEdit.sort_order.asc(), VisionReviewProposedEdit.id.asc())
        )
        .scalars()
        .all()
    )
    pending = [e for e in edits if e.approval_status == "pending"]
    if pending:
        raise JobHandlerError(
            "plan_has_pending_edits",
            f"VisionReview #{review.id} still has {len(pending)} pending edit(s). Approve or reject all edits before rendering.",
            retryable=False,
        )

    approved_edits = [e for e in edits if e.approval_status == "approved"]
    if not approved_edits:
        raise JobHandlerError(
            "empty_edit_plan",
            f"VisionReview #{review.id} has no approved edit instructions to render.",
            retryable=False,
        )

    review_recs = list(
        db.execute(
            select(VisionReviewRecording)
            .where(VisionReviewRecording.review_id == review.id)
            .order_by(VisionReviewRecording.sort_order.asc(), VisionReviewRecording.id.asc())
        )
        .scalars()
        .all()
    )
    fallback_rec_id = review_recs[0].recording_id if review_recs else None

    keep_actions = {"keep", "trim", "highlight", "reorder", "custom"}
    cut_actions = {"cut", "remove"}

    keeps: list[RenderSegment] = []
    cuts_by_rec: dict[int, list[tuple[float, float]]] = {}
    referenced_rec_ids: list[int] = []

    for edit in approved_edits:
        rec_id = edit.recording_id or fallback_rec_id
        if rec_id is None:
            raise JobHandlerError(
                "missing_source_recording",
                f"Approved edit #{edit.id} is not linked to a source recording.",
                retryable=False,
            )
        if rec_id not in referenced_rec_ids:
            referenced_rec_ids.append(rec_id)
        start = _parse_float(edit.start_seconds)
        end = _parse_float(edit.end_seconds)
        if start is None or end is None or end <= start or start < 0:
            raise JobHandlerError(
                "invalid_segment_range",
                f"Approved edit #{edit.id} ('{edit.title}') has invalid time range [{edit.start_seconds}, {edit.end_seconds}].",
                retryable=False,
            )
        action = (edit.action or "keep").strip().lower()
        if action in keep_actions:
            keeps.append(
                RenderSegment(
                    recording_id=rec_id,
                    start_seconds=start,
                    end_seconds=end,
                    action=action,
                    title=edit.title,
                )
            )
        elif action in cut_actions:
            cuts_by_rec.setdefault(rec_id, []).append((start, end))

    if keeps:
        # Respect explicit kept segments in order (subtracts any overlapping cuts on the same recording).
        final_segments: list[RenderSegment] = []
        for seg in keeps:
            cuts = cuts_by_rec.get(seg.recording_id, [])
            if not cuts:
                final_segments.append(seg)
            else:
                remaining = _subtract_intervals(seg.end_seconds, cuts)
                for rs, re in remaining:
                    cs = max(seg.start_seconds, rs)
                    ce = min(seg.end_seconds, re)
                    if ce - cs >= _MIN_SEGMENT_SECONDS:
                        final_segments.append(
                            RenderSegment(
                                recording_id=seg.recording_id,
                                start_seconds=cs,
                                end_seconds=ce,
                                action=seg.action,
                                title=seg.title,
                            )
                        )
        return final_segments, referenced_rec_ids

    # Cut-only plan: sentinel segment with end_seconds=-1.0 resolved after probing source duration.
    sentinel_segments: list[RenderSegment] = []
    for rec_id in referenced_rec_ids:
        cuts = cuts_by_rec.get(rec_id, [])
        if cuts:
            # Encode cuts in action payload handled after probing in _materialize_segments.
            sentinel_segments.append(
                RenderSegment(
                    recording_id=rec_id,
                    start_seconds=0.0,
                    end_seconds=-1.0,
                    action=f"subtract:{json.dumps(cuts)}",
                    title="Cut-only plan remainder",
                )
            )
    return sentinel_segments, referenced_rec_ids


def _resolve_approved_segments_from_plan(plan: AnalysisPlan) -> tuple[list[RenderSegment], list[int]]:
    if plan.status != "approved":
        raise JobHandlerError(
            "plan_not_approved",
            f"AnalysisPlan #{plan.id} must have status 'approved' before rendering (current status: '{plan.status}').",
            retryable=False,
        )
    if not plan.recording_id:
        raise JobHandlerError(
            "missing_source_recording",
            f"AnalysisPlan #{plan.id} is not linked to a source recording.",
            retryable=False,
        )
    plan_json = plan.plan_json if isinstance(plan.plan_json, dict) else {}
    raw_edits = plan_json.get("proposed_edits")
    if not isinstance(raw_edits, list) or not raw_edits:
        raise JobHandlerError(
            "empty_edit_plan",
            f"AnalysisPlan #{plan.id} has no 'proposed_edits' entries to render.",
            retryable=False,
        )

    keep_actions = {"keep", "trim", "highlight", "reorder", "custom"}
    cut_actions = {"cut", "remove"}
    keeps: list[RenderSegment] = []
    cuts: list[tuple[float, float]] = []

    for idx, raw in enumerate(raw_edits):
        if not isinstance(raw, dict):
            continue
        action = str(raw.get("action") or "keep").strip().lower()
        start = _parse_float(raw.get("start_seconds"))
        end = _parse_float(raw.get("end_seconds"))
        if start is None or end is None or end <= start or start < 0:
            raise JobHandlerError(
                "invalid_segment_range",
                f"AnalysisPlan #{plan.id} edit #{idx + 1} has invalid time range [{raw.get('start_seconds')}, {raw.get('end_seconds')}].",
                retryable=False,
            )
        title = str(raw.get("title") or "").strip() or None
        if action in keep_actions:
            keeps.append(
                RenderSegment(
                    recording_id=plan.recording_id,
                    start_seconds=start,
                    end_seconds=end,
                    action=action,
                    title=title,
                )
            )
        elif action in cut_actions:
            cuts.append((start, end))

    if keeps:
        if not cuts:
            return keeps, [plan.recording_id]
        result: list[RenderSegment] = []
        for seg in keeps:
            rem = _subtract_intervals(seg.end_seconds, cuts)
            for rs, re in rem:
                cs = max(seg.start_seconds, rs)
                ce = min(seg.end_seconds, re)
                if ce - cs >= _MIN_SEGMENT_SECONDS:
                    result.append(
                        RenderSegment(
                            recording_id=seg.recording_id,
                            start_seconds=cs,
                            end_seconds=ce,
                            action=seg.action,
                            title=seg.title,
                        )
                    )
        return result, [plan.recording_id]

    if cuts:
        return (
            [
                RenderSegment(
                    recording_id=plan.recording_id,
                    start_seconds=0.0,
                    end_seconds=-1.0,
                    action=f"subtract:{json.dumps(cuts)}",
                    title="Cut-only plan remainder",
                )
            ],
            [plan.recording_id],
        )

    raise JobHandlerError(
        "empty_edit_plan",
        f"AnalysisPlan #{plan.id} produced no renderable segments.",
        retryable=False,
    )


def _materialize_segments(
    raw_segments: list[RenderSegment],
    durations_by_rec: dict[int, float],
) -> list[RenderSegment]:
    final: list[RenderSegment] = []
    for seg in raw_segments:
        duration = durations_by_rec.get(seg.recording_id)
        if duration is None or duration <= 0:
            raise JobHandlerError(
                "missing_source_recording",
                f"Duration unavailable for staged recording #{seg.recording_id}.",
                retryable=False,
            )
        if seg.end_seconds < 0 and seg.action.startswith("subtract:"):
            cuts_raw = json.loads(seg.action.split(":", 1)[1])
            cuts = [(float(s), float(e)) for s, e in cuts_raw]
            for rs, re in _subtract_intervals(duration, cuts):
                final.append(
                    RenderSegment(
                        recording_id=seg.recording_id,
                        start_seconds=rs,
                        end_seconds=re,
                        action="keep_remainder",
                        title=seg.title,
                    )
                )
            continue

        if seg.start_seconds >= duration:
            raise JobHandlerError(
                "segment_out_of_range",
                f"Segment start ({seg.start_seconds:.2f}s) exceeds recording #{seg.recording_id} duration ({duration:.2f}s).",
                retryable=False,
            )
        clamped_end = min(seg.end_seconds, duration)
        if clamped_end - seg.start_seconds < _MIN_SEGMENT_SECONDS:
            raise JobHandlerError(
                "segment_too_short",
                f"Segment [{seg.start_seconds:.2f}s, {seg.end_seconds:.2f}s] is too short to render.",
                retryable=False,
            )
        final.append(
            RenderSegment(
                recording_id=seg.recording_id,
                start_seconds=seg.start_seconds,
                end_seconds=clamped_end,
                action=seg.action,
                title=seg.title,
            )
        )

    if not final:
        raise JobHandlerError(
            "empty_edit_plan",
            "Approved edit plan resulted in zero seconds of output after applying cuts.",
            retryable=False,
        )
    return final


def _is_job_cancelled(ctx: JobContext) -> bool:
    if ctx.session_factory is None:
        return False
    try:
        with ctx.session_factory() as check_db:
            job = check_db.get(ProductionJob, ctx.job.id)
            if job is not None and job.status == "cancelled":
                return True
            prod = check_db.get(Production, ctx.production.id)
            if prod is not None and prod.status == "cancelled":
                return True
    except Exception:
        return False
    return False


def _update_render_progress(ctx: JobContext, pct: int) -> None:
    bounded = max(0, min(99, int(pct)))
    if ctx.session_factory is None:
        return
    try:
        from app.modules.gamecut.worker.runner import record_job_heartbeat

        record_job_heartbeat(
            ctx.session_factory,
            job_id=ctx.job.id,
            attempt_id=ctx.attempt.id,
            progress_pct=bounded,
        )
        with ctx.session_factory() as p_db:
            prod = p_db.get(Production, ctx.production.id)
            if prod is not None and prod.status in {"queued", "running"}:
                prod.status = "running"
                prod.progress_pct = bounded
                p_db.commit()
    except Exception:
        logger.debug("Progress update skipped for render job_id=%s", ctx.job.id)


def _build_ffmpeg_command(
    *,
    ffmpeg_path: str,
    staged_paths: dict[int, Path],
    probe_by_rec: dict[int, dict[str, Any]],
    segments: list[RenderSegment],
    profile: RenderProfile,
    tmp_output: Path,
    encode_hdr: bool,
    hdr_transfer: str | None,
) -> tuple[list[str], str]:
    """Construct safe shell=False FFmpeg arg array applying trims, ordering, scaling, and concat."""
    rec_order: list[int] = []
    rec_to_input_idx: dict[int, int] = {}
    for seg in segments:
        if seg.recording_id not in rec_to_input_idx:
            rec_to_input_idx[seg.recording_id] = len(rec_order)
            rec_order.append(seg.recording_id)

    cmd: list[str] = [ffmpeg_path, "-y", "-hide_banner", "-loglevel", "error", "-progress", "pipe:1", "-nostats"]
    for rec_id in rec_order:
        cmd.extend(["-i", str(staged_paths[rec_id])])

    pix_fmt = "yuv420p10le" if encode_hdr else "yuv420p"
    w, h = profile.width, profile.height
    if profile.fit_mode == "crop":
        scale_filter = (
            f"scale={w}:{h}:force_original_aspect_ratio=increase,"
            f"crop={w}:{h},setsar=1"
        )
    else:
        scale_filter = (
            f"scale={w}:{h}:force_original_aspect_ratio=decrease,"
            f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1"
        )

    filter_parts: list[str] = []
    concat_labels: list[str] = []
    for idx, seg in enumerate(segments):
        in_idx = rec_to_input_idx[seg.recording_id]
        meta = probe_by_rec[seg.recording_id]
        has_audio = int(meta.get("audio_track_count") or 0) > 0
        s = f"{seg.start_seconds:.6f}"
        e = f"{seg.end_seconds:.6f}"
        dur = f"{seg.duration_seconds:.6f}"

        filter_parts.append(
            f"[{in_idx}:v]trim=start={s}:end={e},setpts=PTS-STARTPTS,"
            f"fps={profile.fps:g},{scale_filter},format={pix_fmt}[v{idx}]"
        )
        if has_audio:
            filter_parts.append(
                f"[{in_idx}:a]atrim=start={s}:end={e},asetpts=PTS-STARTPTS,"
                f"aresample=48000,aformat=channel_layouts=stereo[a{idx}]"
            )
        else:
            filter_parts.append(
                f"anullsrc=channel_layout=stereo:sample_rate=48000:d={dur},"
                f"asetpts=PTS-STARTPTS[a{idx}]"
            )
        concat_labels.append(f"[v{idx}][a{idx}]")

    filter_parts.append(f"{''.join(concat_labels)}concat=n={len(segments)}:v=1:a=1[outv][outa]")
    filter_complex = ";".join(filter_parts)

    cmd.extend(["-filter_complex", filter_complex, "-map", "[outv]", "-map", "[outa]"])
    cmd.extend(
        [
            "-c:v",
            profile.video_codec,
            "-preset",
            profile.preset,
            "-crf",
            str(profile.crf),
            "-pix_fmt",
            pix_fmt,
        ]
    )

    if encode_hdr and profile.video_codec == "libx265":
        transfer_val = hdr_transfer if hdr_transfer in _HDR_TRANSFERS else "smpte2084"
        color_trc_x265 = "arib-std-b67" if transfer_val == "arib-std-b67" else "smpte2084"
        cmd.extend(
            [
                "-tag:v",
                "hvc1",
                "-color_primaries",
                "bt2020",
                "-color_trc",
                transfer_val,
                "-colorspace",
                "bt2020nc",
                "-x265-params",
                f"hdr-opt=1:repeat-headers=1:colorprim=bt2020:transfer={color_trc_x265}:colormatrix=bt2020nc",
            ]
        )
    else:
        if profile.video_codec == "libx265":
            cmd.extend(["-tag:v", "hvc1"])
        cmd.extend(
            [
                "-color_primaries",
                "bt709",
                "-color_trc",
                "bt709",
                "-colorspace",
                "bt709",
            ]
        )

    cmd.extend(
        [
            "-c:a",
            profile.audio_codec,
            "-b:a",
            profile.audio_bitrate,
            "-ar",
            "48000",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            str(tmp_output),
        ]
    )
    return cmd, pix_fmt


def render_handler(ctx: JobContext) -> JobExecutionResult:
    """Execute a real FFmpeg render from an approved AnalysisPlan or VisionReview."""
    payload = ctx.job.payload_json or {}
    if not isinstance(payload, dict):
        raise JobHandlerError("invalid_payload", "Job payload_json must be an object.", retryable=False)

    caps = inspect_ffmpeg_capabilities()
    if not caps.ffmpeg_available or not caps.ffmpeg_path:
        raise JobHandlerError(
            "ffmpeg_unavailable",
            "FFmpeg executable was not found on PATH.",
            retryable=False,
        )
    if not caps.ffprobe_available or not caps.ffprobe_path:
        raise JobHandlerError(
            "ffprobe_unavailable",
            "ffprobe executable was not found on PATH.",
            retryable=False,
        )

    production = ctx.production
    deliverable: Deliverable | None = (
        ctx.db.get(Deliverable, production.deliverable_id) if production.deliverable_id else None
    )

    profile = resolve_render_profile(
        payload.get("profile") if isinstance(payload.get("profile"), str) else None,
        payload.get("profile_overrides") if isinstance(payload.get("profile_overrides"), dict) else None,
        deliverable=deliverable,
    )
    if profile.video_codec == "libx265" and not caps.has_libx265:
        raise JobHandlerError(
            "encoder_unavailable",
            "FFmpeg on this host does not include libx265 encoder required by the selected profile.",
            retryable=False,
        )
    if profile.video_codec == "libx264" and not caps.has_libx264:
        raise JobHandlerError(
            "encoder_unavailable",
            "FFmpeg on this host does not include libx264 encoder required by the selected profile.",
            retryable=False,
        )

    # Resolve approved editing plan using existing models ONLY (no second schema).
    vision_review_id = payload.get("vision_review_id")
    analysis_plan_id = payload.get("analysis_plan_id") or production.analysis_plan_id
    review: VisionReview | None = None
    plan: AnalysisPlan | None = None

    if vision_review_id is not None:
        if isinstance(vision_review_id, bool) or not isinstance(vision_review_id, int) or vision_review_id < 1:
            raise JobHandlerError("invalid_payload", "vision_review_id must be a positive integer.", retryable=False)
        review = ctx.db.get(VisionReview, vision_review_id)
        if review is None:
            raise JobHandlerError("review_not_found", f"VisionReview #{vision_review_id} not found.", retryable=False)
        raw_segments, referenced_rec_ids = _resolve_approved_segments_from_review(ctx.db, review)
    elif analysis_plan_id is not None:
        if isinstance(analysis_plan_id, bool) or not isinstance(analysis_plan_id, int) or analysis_plan_id < 1:
            raise JobHandlerError("invalid_payload", "analysis_plan_id must be a positive integer.", retryable=False)
        plan = ctx.db.get(AnalysisPlan, analysis_plan_id)
        if plan is None:
            raise JobHandlerError("plan_not_found", f"AnalysisPlan #{analysis_plan_id} not found.", retryable=False)
        raw_segments, referenced_rec_ids = _resolve_approved_segments_from_plan(plan)
    else:
        raise JobHandlerError(
            "missing_approved_plan",
            "Render job requires an approved analysis_plan_id or vision_review_id.",
            retryable=False,
        )

    if _is_job_cancelled(ctx):
        raise JobHandlerError("render_cancelled", "Render job was cancelled before staging.", retryable=False)

    # Deterministic output path strictly inside approved media roots.
    output_ext = str(payload.get("output_extension") or ".mp4").strip().lower()
    if not output_ext.startswith("."):
        output_ext = f".{output_ext}"
    if output_ext not in _ALLOWED_OUTPUT_EXTENSIONS:
        raise JobHandlerError(
            "invalid_output_extension",
            f"Unsupported render output extension '{output_ext}'.",
            retryable=False,
        )
    output_rel = (
        str(payload.get("output_relative_path")).strip()
        if isinstance(payload.get("output_relative_path"), str) and payload.get("output_relative_path").strip()
        else f"renders/prod_{production.id}_job_{ctx.job.id}{output_ext}"
    )
    resolved_out = resolve_output_media_path(
        ctx.settings,
        ctx.db,
        output_relative_path=output_rel,
        allowed_extensions=_ALLOWED_OUTPUT_EXTENSIONS,
        allow_overwrite=True,
    )

    # Idempotency guard on retries: if a valid output file + ChannelAsset already exists for this exact job.
    existing_asset = ctx.db.execute(
        select(ChannelAsset).where(
            ChannelAsset.production_id == production.id,
            ChannelAsset.file_path == resolved_out.relative_path,
        )
    ).scalar_one_or_none()
    if (
        existing_asset is not None
        and resolved_out.absolute_path.exists()
        and existing_asset.sha256
        and not payload.get("force_rerender")
    ):
        disk_hash, disk_size = compute_file_sha256_and_size(resolved_out.absolute_path)
        if disk_hash == existing_asset.sha256 and disk_size > 0:
            production.status = "completed"
            production.progress_pct = 100
            production.output_path = resolved_out.relative_path
            production.output_size_bytes = disk_size
            production.completed_at = production.completed_at or _utcnow()
            production.error_message = None
            ctx.db.commit()
            return JobExecutionResult(
                result_json={
                    "channel_asset_id": existing_asset.id,
                    "output_path": resolved_out.relative_path,
                    "output_size_bytes": disk_size,
                    "sha256": disk_hash,
                    "profile": profile.key,
                    "reused_existing_output": True,
                },
                metrics_json={"exit_code": 0, "reused_existing_output": True},
            )

    # Mark Production & VisionReview as running (never complete yet!).
    now_start = _utcnow()
    production.status = "running"
    production.started_at = production.started_at or now_start
    production.progress_pct = 2
    production.error_message = None
    if review is not None:
        review.render_status = "rendering"
    ctx.db.commit()

    # Stage source recordings via existing workspace staging service (originals stay untouched).
    stage_job_key = f"render-prod-{production.id}-job-{ctx.job.id}"
    cleanup_workspace = bool(payload.get("cleanup_workspace", True))
    staged_paths: dict[int, Path] = {}
    probe_by_rec: dict[int, dict[str, Any]] = {}
    durations_by_rec: dict[int, float] = {}

    tmp_output = resolved_out.absolute_path.parent / f".render-{ctx.job.id}-{uuid.uuid4().hex}.part{output_ext}"
    started_mono = time.monotonic()

    try:
        try:
            stage_res = workspace_staging_service.stage_recordings_for_editing(
                ctx.db,
                ctx.settings,
                job_key=stage_job_key,
                recording_ids=referenced_rec_ids,
                reuse_existing=True,
            )
        except GameCutServiceError as exc:
            raise JobHandlerError("source_staging_failed", exc.message, retryable=False) from exc

        for item in stage_res.staged:
            staged_paths[item.recording_id] = Path(item.staged_path)

        for rec_id in referenced_rec_ids:
            if rec_id not in staged_paths:
                raise JobHandlerError(
                    "source_staging_failed",
                    f"Recording #{rec_id} was not staged successfully.",
                    retryable=False,
                )
            dur, meta = _probe_local_file(caps.ffprobe_path, staged_paths[rec_id])
            durations_by_rec[rec_id] = dur
            probe_by_rec[rec_id] = meta

        segments = _materialize_segments(raw_segments, durations_by_rec)
        total_expected_duration = sum(seg.duration_seconds for seg in segments)
        if total_expected_duration < _MIN_SEGMENT_SECONDS:
            raise JobHandlerError("empty_edit_plan", "Total rendered duration is below minimum threshold.", retryable=False)

        # Decide HDR honesty: only encode/claim HDR when source is HDR AND profile requests HDR AND encoder supports 10-bit.
        source_hdr_transfers = [
            probe_by_rec[s.recording_id].get("color_transfer")
            for s in segments
            if probe_by_rec[s.recording_id].get("is_hdr")
        ]
        all_sources_hdr = len(source_hdr_transfers) == len(segments)
        encode_hdr = bool(profile.prefer_hdr and all_sources_hdr and caps.supports_hdr_hevc and profile.video_codec == "libx265")
        chosen_transfer = source_hdr_transfers[0] if encode_hdr and source_hdr_transfers else None
        hdr_fallback_reason: str | None = None
        if profile.prefer_hdr and not encode_hdr:
            if not all_sources_hdr:
                hdr_fallback_reason = "Source recording(s) are SDR; rendered as SDR bt709."
            elif not caps.supports_hdr_hevc:
                hdr_fallback_reason = "Installed FFmpeg libx265 does not support 10-bit HDR; rendered as SDR bt709."

        resolved_out.absolute_path.parent.mkdir(parents=True, exist_ok=True)
        cmd, pix_fmt = _build_ffmpeg_command(
            ffmpeg_path=caps.ffmpeg_path,
            staged_paths=staged_paths,
            probe_by_rec=probe_by_rec,
            segments=segments,
            profile=profile,
            tmp_output=tmp_output,
            encode_hdr=encode_hdr,
            hdr_transfer=chosen_transfer,
        )

        _update_render_progress(ctx, 5)
        timeout_seconds = max(30.0, float(ctx.command_timeout_seconds))
        deadline = time.monotonic() + timeout_seconds

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            shell=False,
        )
        last_hb_mono = 0.0
        last_pct = 5
        cancelled = False
        timed_out = False

        assert proc.stdout is not None
        try:
            for line in proc.stdout:
                now_mono = time.monotonic()
                if now_mono > deadline:
                    timed_out = True
                    proc.terminate()
                    break
                key_val = line.strip().split("=", 1)
                if len(key_val) == 2 and key_val[0] in {"out_time_us", "out_time_ms"}:
                    try:
                        raw_t = float(key_val[1])
                        elapsed_out_sec = raw_t / 1_000_000.0
                        pct = int(min(98, max(5, 5 + (elapsed_out_sec / total_expected_duration) * 93.0)))
                        if pct > last_pct or now_mono - last_hb_mono >= 2.0:
                            last_pct = pct
                            last_hb_mono = now_mono
                            _update_render_progress(ctx, pct)
                            if _is_job_cancelled(ctx):
                                cancelled = True
                                proc.terminate()
                                break
                    except ValueError:
                        pass
                elif now_mono - last_hb_mono >= 2.0:
                    last_hb_mono = now_mono
                    _update_render_progress(ctx, last_pct)
                    if _is_job_cancelled(ctx):
                        cancelled = True
                        proc.terminate()
                        break

            try:
                exit_code = proc.wait(timeout=10.0)
            except subprocess.TimeoutExpired:
                proc.kill()
                exit_code = proc.wait(timeout=5.0)
        finally:
            stderr_text = ""
            try:
                if proc.stderr is not None:
                    stderr_text = (proc.stderr.read() or "").strip()[:1500]
            except Exception:
                pass

        if cancelled or _is_job_cancelled(ctx):
            tmp_output.unlink(missing_ok=True)
            if review is not None:
                review.render_status = "failed"
                ctx.db.commit()
            raise JobHandlerError("render_cancelled", "Render job was cancelled by user.", retryable=False)

        if timed_out:
            tmp_output.unlink(missing_ok=True)
            if review is not None:
                review.render_status = "failed"
                ctx.db.commit()
            raise JobHandlerError(
                "ffmpeg_timeout",
                f"FFmpeg render timed out after {timeout_seconds:.1f}s.",
                retryable=True,
            )

        if exit_code != 0:
            tmp_output.unlink(missing_ok=True)
            if review is not None:
                review.render_status = "failed"
                ctx.db.commit()
            raise JobHandlerError(
                "ffmpeg_failed",
                stderr_text or f"FFmpeg exited with code {exit_code}.",
                exit_code=exit_code,
                retryable=False,
            )

        if not tmp_output.exists() or tmp_output.stat().st_size <= 0:
            tmp_output.unlink(missing_ok=True)
            raise JobHandlerError(
                "ffmpeg_empty_output",
                "FFmpeg completed without writing a non-empty output file.",
                retryable=False,
            )

        # Validate rendered output before atomic commit.
        out_duration, out_meta = _probe_local_file(caps.ffprobe_path, tmp_output)
        os.replace(tmp_output, resolved_out.absolute_path)

        sha256_hex, size_bytes = compute_file_sha256_and_size(resolved_out.absolute_path)
        finished_at = _utcnow()
        elapsed_ms = int((time.monotonic() - started_mono) * 1000)

        out_is_hdr = bool(out_meta.get("is_hdr"))
        out_hdr_format = out_meta.get("hdr_format") if out_is_hdr else None
        asset_type = "short_video" if profile.is_vertical else "video"
        mime_type = "video/mp4" if output_ext == ".mp4" else ("video/quicktime" if output_ext == ".mov" else "video/x-matroska")

        metadata_json: dict[str, Any] = {
            "render_job_id": ctx.job.id,
            "render_profile": profile.key,
            "render_profile_label": profile.label,
            "aspect_ratio": profile.aspect_ratio,
            "fit_mode": profile.fit_mode,
            "analysis_plan_id": plan.id if plan is not None else None,
            "vision_review_id": review.id if review is not None else None,
            "source_recording_ids": referenced_rec_ids,
            "segment_count": len(segments),
            "duration_seconds": round(out_duration, 3),
            "expected_duration_seconds": round(total_expected_duration, 3),
            "width": out_meta.get("width"),
            "height": out_meta.get("height"),
            "fps": out_meta.get("fps"),
            "video_codec": out_meta.get("video_codec"),
            "audio_codec": out_meta.get("audio_codec"),
            "pixel_format": out_meta.get("pixel_format") or pix_fmt,
            "color_space": out_meta.get("color_space"),
            "color_transfer": out_meta.get("color_transfer"),
            "color_primaries": out_meta.get("color_primaries"),
            "is_hdr": out_is_hdr,
            "hdr_format": out_hdr_format,
            "hdr_fallback_reason": hdr_fallback_reason,
            "auto_published": False,
        }

        if existing_asset is not None:
            asset = existing_asset
            asset.asset_type = asset_type
            asset.source = "generated"
            asset.status = "ready"
            asset.filename = resolved_out.absolute_path.name
            asset.mime_type = mime_type
            asset.file_size_bytes = size_bytes
            asset.width = out_meta.get("width")
            asset.height = out_meta.get("height")
            asset.sha256 = sha256_hex
            asset.is_primary = True
            asset.metadata_json = metadata_json
        else:
            asset = ChannelAsset(
                project_id=production.project_id,
                deliverable_id=production.deliverable_id,
                production_id=production.id,
                asset_type=asset_type,
                platform=deliverable.platform if deliverable is not None else "youtube",
                source="generated",
                status="ready",
                label=f"{production.name} ({profile.label})"[:200],
                file_path=resolved_out.relative_path,
                filename=resolved_out.absolute_path.name,
                mime_type=mime_type,
                file_size_bytes=size_bytes,
                width=out_meta.get("width"),
                height=out_meta.get("height"),
                sha256=sha256_hex,
                is_primary=True,
                metadata_json=metadata_json,
            )
            ctx.db.add(asset)

        production.status = "completed"
        production.progress_pct = 100
        production.output_path = resolved_out.relative_path
        production.output_size_bytes = size_bytes
        production.completed_at = finished_at
        production.error_message = None

        if deliverable is not None and deliverable.lifecycle not in _PRESERVED_DELIVERABLE_LIFECYCLES:
            deliverable.lifecycle = "rendered"

        if review is not None:
            review.render_status = "completed"
            review.render_output_path = resolved_out.relative_path
            if review.lifecycle_status == "approved":
                review.lifecycle_status = "rendered"

        ctx.db.commit()
        ctx.db.refresh(asset)

        if cleanup_workspace:
            try:
                workspace_staging_service.cleanup_editing_workspace(ctx.settings, stage_job_key)
            except Exception:
                logger.debug("Workspace cleanup skipped for %s", stage_job_key)

        return JobExecutionResult(
            result_json={
                "channel_asset_id": asset.id,
                "output_path": resolved_out.relative_path,
                "output_size_bytes": size_bytes,
                "sha256": sha256_hex,
                "duration_seconds": round(out_duration, 3),
                "width": out_meta.get("width"),
                "height": out_meta.get("height"),
                "video_codec": out_meta.get("video_codec"),
                "audio_codec": out_meta.get("audio_codec"),
                "is_hdr": out_is_hdr,
                "hdr_format": out_hdr_format,
                "hdr_fallback_reason": hdr_fallback_reason,
                "profile": profile.key,
                "segment_count": len(segments),
                "auto_published": False,
            },
            metrics_json={
                "exit_code": 0,
                "duration_ms": elapsed_ms,
                "output_size_bytes": size_bytes,
                "output_duration_seconds": round(out_duration, 3),
                "segment_count": len(segments),
            },
        )
    except JobHandlerError:
        tmp_output.unlink(missing_ok=True)
        raise
    except Exception as exc:
        tmp_output.unlink(missing_ok=True)
        if review is not None:
            try:
                review.render_status = "failed"
                ctx.db.commit()
            except Exception:
                ctx.db.rollback()
        raise JobHandlerError(
            "render_error",
            f"Unexpected render error: {type(exc).__name__}: {exc}",
            retryable=True,
        ) from exc
