from __future__ import annotations

import logging
import mimetypes
import stat
import threading
import time
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol

from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.modules.codeacademy.models import WorkflowInstance, WorkflowStageInstance
from app.modules.gamecut.models import (
    ChannelAsset,
    Deliverable,
    Production,
    ProductionJob,
    ProductionJobAttempt,
    VisionReview,
    VisionReviewProposedEdit,
    YouTubeUpload,
)
from app.modules.gamecut.services.exceptions import ValidationError
from app.modules.gamecut.services.media_service import _validate_relative_media_path
from app.modules.gamecut.worker.paths import compute_file_sha256_and_size
from app.modules.gamecut.worker.registry import (
    JobContext,
    JobExecutionResult,
    JobHandlerError,
)
from app.modules.pipeline.models import PipelineLink
from app.modules.shared.analytics.models.youtube import YouTubeChannel
from app.modules.shared.analytics.services.youtube_client import (
    ALLOWED_THUMBNAIL_MIME_TYPES,
    ALLOWED_VIDEO_MIME_TYPES,
    YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES,
    ChunkUploadResult,
    GoogleYouTubeApiClient,
    OAuthTokenInfo,
    ResumableProbeResult,
    ResumableSession,
    YouTubeApiError,
    YouTubeSessionExpiredError,
    YouTubeThumbnailResult,
    YouTubeValidationError,
    YouTubeVideoMetadata,
    YouTubeVideoUploadResult,
    redact_youtube_secrets,
    validate_resumable_session_url,
    validate_youtube_video_metadata,
)

logger = logging.getLogger(__name__)

ALLOWED_UPLOAD_VIDEO_EXTENSIONS: frozenset[str] = frozenset(
    {".mp4", ".mov", ".mkv", ".webm", ".avi", ".mpg", ".mpeg"}
)
ALLOWED_UPLOAD_THUMBNAIL_EXTENSIONS: frozenset[str] = frozenset({".jpg", ".jpeg", ".png"})
ALLOWED_DELIVERABLE_UPLOAD_LIFECYCLES: frozenset[str] = frozenset({"rendered", "ready_to_upload"})
ALLOWED_VISION_REVIEW_UPLOAD_STATUSES: frozenset[str] = frozenset({"approved", "rendered"})
ALLOWED_SOURCE_ASSET_STATUSES: frozenset[str] = frozenset({"approved", "ready"})
BLOCKED_PRODUCTION_STATUSES: frozenset[str] = frozenset({"failed", "cancelled", "paused"})

ALLOWED_UPLOAD_TRANSITIONS: dict[str, frozenset[str]] = {
    "queued": frozenset(
        {"queued", "uploading", "processing", "uploaded", "scheduled", "published", "failed", "cancelled"}
    ),
    "uploading": frozenset(
        {"uploading", "processing", "uploaded", "scheduled", "published", "failed", "cancelled"}
    ),
    "processing": frozenset({"processing", "uploaded", "scheduled", "published", "failed", "cancelled"}),
    "uploaded": frozenset({"uploaded", "scheduled", "published", "failed"}),
    "scheduled": frozenset({"scheduled", "published", "failed"}),
    "published": frozenset({"published"}),
    "failed": frozenset({"failed"}),
    "cancelled": frozenset({"cancelled"}),
}

_TERMINAL_REJECT_STATUSES: frozenset[str] = frozenset({"uploaded", "scheduled", "published"})
_DEFAULT_HEARTBEAT_INTERVAL_SECONDS = 15.0


class YouTubeUploadClient(Protocol):
    def initiate_resumable_upload(
        self,
        *,
        metadata: YouTubeVideoMetadata,
        content_length: int,
        mime_type: str,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> ResumableSession: ...

    def probe_resumable_upload(
        self,
        *,
        session_url: str,
        total_size_bytes: int,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> ResumableProbeResult: ...

    def upload_resumable_chunk(
        self,
        *,
        session_url: str,
        file_path: Path,
        offset: int,
        total_size_bytes: int,
        chunk_size_bytes: int,
        mime_type: str,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> ChunkUploadResult: ...

    def set_video_thumbnail(
        self,
        *,
        video_id: str,
        file_path: Path,
        mime_type: str | None = None,
        refresh_token: str | None = None,
        access_token: str | None = None,
        token_info: OAuthTokenInfo | None = None,
        timeout_seconds: float | None = None,
    ) -> YouTubeThumbnailResult: ...


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _compute_progress_pct(bytes_uploaded: int, total_bytes: int) -> int:
    if total_bytes <= 0:
        return 0
    pct = int((max(0, bytes_uploaded) * 100) // total_bytes)
    return max(0, min(100, pct))


def _sanitize_error(message: str, *, secrets: tuple[str, ...] = ()) -> str:
    return redact_youtube_secrets(message, secrets=secrets, max_length=1000)


def _transition_upload_status(
    upload: YouTubeUpload,
    target_status: str,
    *,
    now: datetime,
) -> None:
    allowed = ALLOWED_UPLOAD_TRANSITIONS.get(upload.status, frozenset())
    if target_status not in allowed:
        raise JobHandlerError(
            "invalid_upload_transition",
            f"Invalid upload status transition from '{upload.status}' to '{target_status}'.",
            retryable=False,
        )
    upload.status = target_status
    if target_status == "uploading" and upload.started_at is None:
        upload.started_at = now
    if target_status in {"uploaded", "scheduled", "published"} and upload.completed_at is None:
        upload.completed_at = now
    if target_status == "published" and upload.youtube_published_at is None:
        upload.youtube_published_at = now


def _resolve_strict_media_file(
    rel_path: str,
    settings: Settings,
    *,
    allowed_extensions: frozenset[str],
    error_prefix: str = "source",
) -> Path:
    """Resolve a relative media path strictly inside approved roots, rejecting all symlinks."""
    if not isinstance(rel_path, str) or not rel_path.strip():
        raise JobHandlerError(
            f"invalid_{error_prefix}_path",
            f"{error_prefix.capitalize()} file path is empty.",
            retryable=False,
        )
    cleaned = rel_path.strip()
    try:
        safe_rel = _validate_relative_media_path(cleaned)
    except ValidationError as exc:
        raise JobHandlerError(
            f"invalid_{error_prefix}_path",
            exc.message,
            retryable=False,
        ) from exc

    if not safe_rel.parts:
        raise JobHandlerError(
            f"invalid_{error_prefix}_path",
            f"{error_prefix.capitalize()} file path is empty.",
            retryable=False,
        )

    suffix = safe_rel.suffix.lower()
    if suffix not in allowed_extensions:
        allowed = ", ".join(sorted(allowed_extensions))
        raise JobHandlerError(
            f"invalid_{error_prefix}_extension",
            f"Unsupported {error_prefix} file extension '{suffix or '(none)'}'. Allowed: {allowed}.",
            retryable=False,
        )

    approved_roots = settings.effective_vision_review_media_roots
    if not approved_roots:
        raise JobHandlerError(
            "media_root_unavailable",
            "No approved media roots are configured.",
            retryable=False,
        )

    saw_symlink = False
    for root in approved_roots:
        try:
            if not root.exists() or not root.is_dir():
                continue
        except OSError:
            continue
        resolved_root = root.resolve()
        cursor = resolved_root
        symlink_hit = False
        for part in safe_rel.parts:
            cursor = cursor / part
            try:
                if cursor.is_symlink():
                    symlink_hit = True
                    saw_symlink = True
                    break
            except OSError:
                break
        if symlink_hit:
            continue
        if not cursor.exists():
            continue
        try:
            lst = cursor.lstat()
        except OSError as exc:
            raise JobHandlerError(
                f"invalid_{error_prefix}_path",
                f"Unable to inspect {error_prefix} file metadata.",
                retryable=False,
            ) from exc
        if not stat.S_ISREG(lst.st_mode):
            raise JobHandlerError(
                f"invalid_{error_prefix}_path",
                f"{error_prefix.capitalize()} path must reference a regular file.",
                retryable=False,
            )
        resolved = cursor.resolve(strict=True)
        if not resolved.is_relative_to(resolved_root) or resolved == resolved_root:
            raise JobHandlerError(
                f"invalid_{error_prefix}_path",
                f"Resolved {error_prefix} path escapes approved media root.",
                retryable=False,
            )
        if lst.st_size <= 0:
            raise JobHandlerError(
                f"empty_{error_prefix}_file",
                f"{error_prefix.capitalize()} file is empty.",
                retryable=False,
            )
        return resolved

    if saw_symlink:
        raise JobHandlerError(
            f"invalid_{error_prefix}_path",
            f"Symlinks are not permitted for {error_prefix} upload paths.",
            retryable=False,
        )
    raise JobHandlerError(
        f"{error_prefix}_not_found",
        f"{error_prefix.capitalize()} file was not found inside approved media roots.",
        retryable=False,
    )


def _validate_channel_and_publishing(
    settings: Settings,
    channel: YouTubeChannel | None,
) -> tuple[str, str]:
    """Validate publishing kill switch, channel allowlist, and OAuth refresh token presence."""
    if channel is None:
        raise JobHandlerError(
            "youtube_channel_not_found",
            "Target YouTubeChannel record was not found.",
            retryable=False,
        )
    cfg_err = settings.youtube_publishing_configuration_error(channel.channel_key)
    if cfg_err is not None:
        code = "publishing_disabled" if not settings.youtube_publishing_enabled else "channel_not_allowed"
        if "YOUTUBE_OAUTH_CLIENT" in cfg_err or "refresh token" in cfg_err.lower():
            code = "missing_youtube_credentials"
        elif "not configured in YOUTUBE_CHANNELS_JSON" in cfg_err:
            code = "channel_not_configured"
        raise JobHandlerError(code, cfg_err, retryable=False)

    channel_cfg = next(
        (c for c in settings.parsed_youtube_channels if c["channel_key"] == channel.channel_key),
        None,
    )
    if channel_cfg is None or not channel_cfg.get("refresh_token"):
        raise JobHandlerError(
            "missing_youtube_credentials",
            f"No OAuth refresh token is configured for channel '{channel.channel_key}'.",
            retryable=False,
        )
    return channel.channel_key, channel_cfg["refresh_token"]


def _validate_approval_gates(
    db: Session,
    *,
    upload: YouTubeUpload,
    deliverable: Deliverable,
    production: Production,
) -> None:
    """Revalidate deliverable, production, vision review, asset, and workflow approval gates."""
    if deliverable.lifecycle not in ALLOWED_DELIVERABLE_UPLOAD_LIFECYCLES:
        allowed = ", ".join(sorted(ALLOWED_DELIVERABLE_UPLOAD_LIFECYCLES))
        raise JobHandlerError(
            "deliverable_not_upload_ready",
            f"Deliverable {deliverable.id} lifecycle '{deliverable.lifecycle}' is not upload-ready. "
            f"Allowed: {allowed}.",
            retryable=False,
        )
    if not deliverable.review_done:
        raise JobHandlerError(
            "deliverable_not_approved",
            f"Deliverable {deliverable.id} has not completed human review approval (review_done=false).",
            retryable=False,
        )
    if production.status in BLOCKED_PRODUCTION_STATUSES:
        raise JobHandlerError(
            "production_not_ready",
            f"Production {production.id} status '{production.status}' is not eligible for upload.",
            retryable=False,
        )

    if upload.source_asset_id is not None:
        source_asset = db.get(ChannelAsset, upload.source_asset_id)
        if source_asset is not None and source_asset.status not in ALLOWED_SOURCE_ASSET_STATUSES:
            raise JobHandlerError(
                "source_asset_not_approved",
                f"Source ChannelAsset {source_asset.id} status '{source_asset.status}' is not eligible for upload.",
                retryable=False,
            )

    # Collect linked PipelineLinks to check both VisionReview and Workflow approval stages.
    pipeline_links = list(
        db.execute(
            select(PipelineLink).where(
                (PipelineLink.gamecut_deliverable_id == deliverable.id)
                | (PipelineLink.gamecut_production_id == production.id)
            )
        )
        .scalars()
        .all()
    )

    review_map: dict[int, VisionReview] = {}
    for review in (
        db.execute(
            select(VisionReview).where(
                (VisionReview.deliverable_id == deliverable.id)
                | (VisionReview.production_id == production.id)
            )
        )
        .scalars()
        .all()
    ):
        if review.lifecycle_status != "archived":
            review_map[review.id] = review

    for link in pipeline_links:
        if link.vision_review_id is not None and link.vision_review_id not in review_map:
            linked_review = db.get(VisionReview, link.vision_review_id)
            if linked_review is not None and linked_review.lifecycle_status != "archived":
                review_map[linked_review.id] = linked_review

    for review in review_map.values():
        if review.lifecycle_status not in ALLOWED_VISION_REVIEW_UPLOAD_STATUSES:
            raise JobHandlerError(
                "vision_review_not_approved",
                f"Vision Review {review.id} lifecycle '{review.lifecycle_status}' is not approved for upload.",
                retryable=False,
            )
        pending_count = len(
            list(
                db.execute(
                    select(VisionReviewProposedEdit.id)
                    .where(
                        VisionReviewProposedEdit.review_id == review.id,
                        VisionReviewProposedEdit.approval_status == "pending",
                    )
                    .limit(1)
                )
                .scalars()
                .all()
            )
        )
        if pending_count > 0:
            raise JobHandlerError(
                "pending_vision_review_edits",
                f"Vision Review {review.id} still has pending proposed edits awaiting human decision.",
                retryable=False,
            )

    run_ids = sorted({link.production_run_id for link in pipeline_links if link.production_run_id is not None})
    if run_ids:
        workflows = list(
            db.execute(select(WorkflowInstance).where(WorkflowInstance.production_run_id.in_(run_ids)))
            .scalars()
            .all()
        )
        for wf in workflows:
            incomplete_approvals = list(
                db.execute(
                    select(WorkflowStageInstance)
                    .where(
                        WorkflowStageInstance.workflow_instance_id == wf.id,
                        WorkflowStageInstance.is_required.is_(True),
                        WorkflowStageInstance.requires_approval.is_(True),
                        WorkflowStageInstance.status != "completed",
                    )
                    .order_by(WorkflowStageInstance.position.asc())
                )
                .scalars()
                .all()
            )
            if incomplete_approvals:
                stage_keys = ", ".join(stage.stage_key for stage in incomplete_approvals)
                raise JobHandlerError(
                    "workflow_approval_incomplete",
                    f"Required workflow approval stage(s) not completed for workflow {wf.id}: {stage_keys}.",
                    retryable=False,
                )


def _validate_upload_metadata(upload: YouTubeUpload) -> YouTubeVideoMetadata:
    publish_at_iso: str | None = None
    if upload.publish_at is not None:
        publish_at_iso = _as_utc(upload.publish_at).isoformat().replace("+00:00", "Z")  # type: ignore[union-attr]
    tags = tuple(upload.tags_json) if isinstance(upload.tags_json, list) else ()
    try:
        return validate_youtube_video_metadata(
            title=upload.title,
            description=upload.description,
            tags=tags,
            category_id=upload.category_id,
            privacy_status=upload.privacy_status,
            self_declared_made_for_kids=bool(upload.self_declared_made_for_kids),
            publish_at=publish_at_iso,
            default_language=upload.default_language,
        )
    except YouTubeValidationError as exc:
        raise JobHandlerError("invalid_upload_metadata", exc.message, retryable=False) from exc


def _resolve_mime_type(upload: YouTubeUpload, source_path: Path) -> str:
    cleaned = (upload.source_mime_type or "").split(";")[0].strip().lower()
    if not cleaned:
        guessed, _ = mimetypes.guess_type(source_path.name)
        cleaned = (guessed or "").lower()
    if cleaned not in ALLOWED_VIDEO_MIME_TYPES:
        allowed = ", ".join(sorted(ALLOWED_VIDEO_MIME_TYPES))
        raise JobHandlerError(
            "invalid_source_mime_type",
            f"Unsupported video MIME type '{cleaned or '(empty)'}'. Allowed: {allowed}.",
            retryable=False,
        )
    return cleaned


def _persist_with_session(
    session_factory: sessionmaker[Session] | None,
    fallback_db: Session,
    fn: Callable[[Session], None],
) -> None:
    if session_factory is not None:
        with session_factory() as short_db:
            fn(short_db)
            short_db.commit()
    else:
        fn(fallback_db)
        fallback_db.commit()


def _write_heartbeat(
    session_factory: sessionmaker[Session] | None,
    fallback_db: Session,
    *,
    job_id: int,
    attempt_id: int,
    upload_id: int,
    bytes_uploaded: int | None = None,
    total_bytes: int | None = None,
    progress_pct: int | None = None,
) -> None:
    now = _utcnow()
    now_iso = now.isoformat()

    def _apply(target_db: Session) -> None:
        attempt = target_db.get(ProductionJobAttempt, attempt_id)
        if attempt is not None:
            metrics = dict(attempt.metrics_json) if isinstance(attempt.metrics_json, dict) else {}
            metrics["last_heartbeat_at"] = now_iso
            if bytes_uploaded is not None:
                metrics["bytes_uploaded"] = bytes_uploaded
            if total_bytes is not None:
                metrics["total_bytes"] = total_bytes
            if progress_pct is not None:
                metrics["progress_pct"] = progress_pct
            attempt.metrics_json = metrics
        job = target_db.get(ProductionJob, job_id)
        if job is not None:
            job.updated_at = now
            if progress_pct is not None:
                job.progress_pct = progress_pct
        upload_row = target_db.get(YouTubeUpload, upload_id)
        if upload_row is not None:
            upload_row.last_heartbeat_at = now
            if bytes_uploaded is not None:
                upload_row.bytes_uploaded = bytes_uploaded
            if progress_pct is not None:
                upload_row.progress_pct = progress_pct

    try:
        _persist_with_session(session_factory, fallback_db, _apply)
    except OperationalError as exc:
        logger.debug("Skipped transient heartbeat write for job_id=%s: %s", job_id, exc)


class _HeartbeatKeeper:
    """Periodic background heartbeat updater active only during network chunk calls."""

    def __init__(
        self,
        session_factory: sessionmaker[Session] | None,
        *,
        job_id: int,
        attempt_id: int,
        upload_id: int,
        interval_seconds: float,
    ) -> None:
        self._session_factory = session_factory
        self._job_id = job_id
        self._attempt_id = attempt_id
        self._upload_id = upload_id
        self._interval = max(0.05, float(interval_seconds))
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._session_factory is None:
            return
        self._thread = threading.Thread(target=self._run, daemon=True, name=f"yt-hb-{self._job_id}")
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.wait(self._interval):
            assert self._session_factory is not None
            try:
                now = _utcnow()
                now_iso = now.isoformat()
                with self._session_factory() as hb_db:
                    attempt = hb_db.get(ProductionJobAttempt, self._attempt_id)
                    if attempt is not None and attempt.status == "running":
                        metrics = (
                            dict(attempt.metrics_json) if isinstance(attempt.metrics_json, dict) else {}
                        )
                        metrics["last_heartbeat_at"] = now_iso
                        attempt.metrics_json = metrics
                    job = hb_db.get(ProductionJob, self._job_id)
                    if job is not None and job.status == "running":
                        job.updated_at = now
                    upload_row = hb_db.get(YouTubeUpload, self._upload_id)
                    if upload_row is not None and upload_row.status in {
                        "queued",
                        "uploading",
                        "processing",
                    }:
                        upload_row.last_heartbeat_at = now
                    hb_db.commit()
            except Exception as exc:  # noqa: BLE001 - heartbeat must never crash transfer
                logger.debug("Background upload heartbeat skipped for job_id=%s: %s", self._job_id, exc)

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)


def _derive_settled_status(
    *,
    privacy_status: str,
    has_publish_at: bool,
    youtube_upload_status: str | None,
    youtube_processing_status: str | None,
) -> str:
    """Resolve YouTubeUpload status strictly from YouTube's confirmed remote state."""
    proc = (youtube_processing_status or "").strip().lower()
    up_st = (youtube_upload_status or "").strip().lower()
    privacy = privacy_status.strip().lower()

    if proc in {"failed", "terminated"} or up_st in {"rejected", "failed", "deleted"}:
        return "failed"
    if proc == "succeeded" or up_st == "processed":
        if privacy == "public":
            return "published"
        if privacy == "private" and has_publish_at:
            return "scheduled"
        return "uploaded"
    return "processing"


def _persist_confirmed_video(
    session_factory: sessionmaker[Session] | None,
    fallback_db: Session,
    *,
    upload_id: int,
    video: YouTubeVideoUploadResult,
    total_bytes: int,
) -> None:
    """Commit confirmed YouTube video ID and clear the private resumable session URI."""
    now = _utcnow()

    def _apply(target_db: Session) -> None:
        row = target_db.get(YouTubeUpload, upload_id)
        if row is None:
            return
        row.youtube_video_id = video.video_id
        row.youtube_url = video.youtube_url
        row.youtube_upload_status = video.upload_status
        row.youtube_processing_status = video.processing_status
        row.youtube_privacy_status = video.privacy_status or row.privacy_status
        row.bytes_uploaded = total_bytes
        row.progress_pct = 100
        row.resumable_session_uri = None
        row.last_heartbeat_at = now
        if row.uploaded_at is None:
            row.uploaded_at = now
        if row.status in {"queued", "uploading"}:
            _transition_upload_status(row, "processing", now=now)

    _persist_with_session(session_factory, fallback_db, _apply)


def _upload_thumbnail_non_fatal(
    ctx: JobContext,
    *,
    client: YouTubeUploadClient,
    upload_id: int,
    video_id: str,
    refresh_token: str,
    secrets: tuple[str, ...],
) -> tuple[str, str | None]:
    """Attempt custom thumbnail upload; failures never fail the job or trigger video re-upload."""
    with_sf = ctx.session_factory

    # Load fresh state needed for thumbnail decision (avoid stale identity-map reads).
    if with_sf is not None:
        with with_sf() as read_db:
            upload = read_db.get(YouTubeUpload, upload_id)
            if upload is None:
                return "none", None
            if upload.thumbnail_asset_id is None:
                return upload.thumbnail_status, None
            if upload.thumbnail_status == "uploaded":
                return "uploaded", None
            thumb_asset_id = upload.thumbnail_asset_id
            asset = read_db.get(ChannelAsset, thumb_asset_id)
            asset_file_path = asset.file_path if asset is not None else None
            asset_mime_type = asset.mime_type if asset is not None else None
    else:
        upload = ctx.db.get(YouTubeUpload, upload_id)
        if upload is None:
            return "none", None
        if upload.thumbnail_asset_id is None:
            return upload.thumbnail_status, None
        if upload.thumbnail_status == "uploaded":
            return "uploaded", None
        asset = ctx.db.get(ChannelAsset, upload.thumbnail_asset_id)
        asset_file_path = asset.file_path if asset is not None else None
        asset_mime_type = asset.mime_type if asset is not None else None

    if not asset_file_path:
        def _mark_missing(target_db: Session) -> None:
            row = target_db.get(YouTubeUpload, upload_id)
            if row is not None:
                row.thumbnail_status = "failed"
                row.thumbnail_error_code = "thumbnail_asset_missing"
                row.thumbnail_error_message = "Configured thumbnail ChannelAsset or file_path is missing."

        _persist_with_session(with_sf, ctx.db, _mark_missing)
        return "failed", "thumbnail_asset_missing"

    def _mark_uploading(target_db: Session) -> None:
        row = target_db.get(YouTubeUpload, upload_id)
        if row is not None:
            row.thumbnail_status = "uploading"
            row.thumbnail_error_code = None
            row.thumbnail_error_message = None

    _persist_with_session(with_sf, ctx.db, _mark_uploading)

    try:
        thumb_path = _resolve_strict_media_file(
            asset_file_path,
            ctx.settings,
            allowed_extensions=ALLOWED_UPLOAD_THUMBNAIL_EXTENSIONS,
            error_prefix="thumbnail",
        )
        mime_type = (asset_mime_type or mimetypes.guess_type(thumb_path.name)[0] or "").split(";")[0].strip().lower()
        if mime_type not in ALLOWED_THUMBNAIL_MIME_TYPES:
            raise JobHandlerError(
                "invalid_thumbnail_mime_type",
                f"Unsupported thumbnail MIME type '{mime_type or '(empty)'}'.",
                retryable=False,
            )
        client.set_video_thumbnail(
            video_id=video_id,
            file_path=thumb_path,
            mime_type=mime_type,
            refresh_token=refresh_token,
            timeout_seconds=ctx.settings.youtube_upload_timeout_seconds,
        )
    except (JobHandlerError, YouTubeApiError, OSError) as exc:
        err_code = getattr(exc, "error_code", None) or getattr(exc, "code", None) or "thumbnail_upload_failed"
        safe_msg = _sanitize_error(str(exc), secrets=secrets)

        def _mark_failed(target_db: Session) -> None:
            row = target_db.get(YouTubeUpload, upload_id)
            if row is not None:
                row.thumbnail_status = "failed"
                row.thumbnail_error_code = str(err_code)[:64]
                row.thumbnail_error_message = safe_msg

        _persist_with_session(with_sf, ctx.db, _mark_failed)
        logger.warning(
            "Non-fatal thumbnail upload failure for upload_id=%s video_id=%s code=%s",
            upload_id,
            video_id,
            err_code,
        )
        return "failed", str(err_code)

    def _mark_uploaded(target_db: Session) -> None:
        row = target_db.get(YouTubeUpload, upload_id)
        if row is not None:
            row.thumbnail_status = "uploaded"
            row.thumbnail_error_code = None
            row.thumbnail_error_message = None

    _persist_with_session(with_sf, ctx.db, _mark_uploaded)
    return "uploaded", None


def _finalize_remote_status_and_deliverable(
    session_factory: sessionmaker[Session] | None,
    fallback_db: Session,
    *,
    upload_id: int,
    deliverable_id: int,
) -> tuple[str, str | None, str | None, str | None]:
    now = _utcnow()
    outcome: list[tuple[str, str | None, str | None, str | None]] = []

    def _apply(target_db: Session) -> None:
        row = target_db.get(YouTubeUpload, upload_id)
        deliv = target_db.get(Deliverable, deliverable_id)
        if row is None:
            outcome.append(("failed", None, None, "upload_record_missing"))
            return
        effective_privacy = (row.youtube_privacy_status or row.privacy_status).lower()
        target_status = _derive_settled_status(
            privacy_status=effective_privacy,
            has_publish_at=row.publish_at is not None,
            youtube_upload_status=row.youtube_upload_status,
            youtube_processing_status=row.youtube_processing_status,
        )
        _transition_upload_status(row, target_status, now=now)
        row.last_heartbeat_at = now
        if target_status == "failed":
            row.last_error_code = "youtube_processing_failed"
            reason = row.youtube_processing_failure_reason or row.youtube_rejection_reason or "processing failed"
            row.last_error_message = _sanitize_error(f"YouTube rejected or failed processing: {reason}")
            row.last_error_retryable = False
        else:
            row.last_error_code = None
            row.last_error_message = None
            row.last_error_retryable = None

        if deliv is not None and row.youtube_video_id:
            deliv.external_video_id = row.youtube_video_id
            deliv.external_url = row.youtube_url
            if target_status == "scheduled":
                deliv.lifecycle = "scheduled"
                deliv.scheduled_for = row.publish_at
            elif target_status == "published":
                deliv.lifecycle = "published"
                deliv.published_at = row.youtube_published_at or now

        outcome.append((target_status, row.youtube_video_id, row.youtube_url, row.last_error_code))

    _persist_with_session(session_factory, fallback_db, _apply)
    return outcome[0]


def _build_default_youtube_client(settings: Settings) -> GoogleYouTubeApiClient:
    return GoogleYouTubeApiClient(
        client_id=settings.youtube_oauth_client_id,
        client_secret=settings.youtube_oauth_client_secret,
        timeout_seconds=settings.youtube_api_timeout_seconds,
        upload_timeout_seconds=settings.youtube_upload_timeout_seconds,
    )


def _map_youtube_error(exc: YouTubeApiError, *, secrets: tuple[str, ...]) -> JobHandlerError:
    safe_msg = _sanitize_error(exc.message, secrets=secrets)
    return JobHandlerError(
        exc.code,
        safe_msg,
        retryable=bool(exc.retryable),
    )


def _initiate_and_persist_session(
    ctx: JobContext,
    *,
    client: YouTubeUploadClient,
    upload_id: int,
    metadata: YouTubeVideoMetadata,
    total_size: int,
    mime_type: str,
    refresh_token: str,
    secrets: tuple[str, ...],
) -> str:
    now = _utcnow()

    def _mark_uploading(target_db: Session) -> None:
        row = target_db.get(YouTubeUpload, upload_id)
        if row is not None and row.status in {"queued", "uploading"}:
            _transition_upload_status(row, "uploading", now=now)
            row.last_attempt_at = now
            row.last_heartbeat_at = now

    _persist_with_session(ctx.session_factory, ctx.db, _mark_uploading)

    try:
        session = client.initiate_resumable_upload(
            metadata=metadata,
            content_length=total_size,
            mime_type=mime_type,
            refresh_token=refresh_token,
            timeout_seconds=ctx.settings.youtube_upload_timeout_seconds,
        )
        safe_uri = validate_resumable_session_url(session.upload_url)
    except YouTubeApiError as exc:
        raise _map_youtube_error(exc, secrets=secrets) from exc

    def _save_uri(target_db: Session) -> None:
        row = target_db.get(YouTubeUpload, upload_id)
        if row is not None:
            row.resumable_session_uri = safe_uri
            row.bytes_uploaded = 0
            row.progress_pct = 0
            row.last_heartbeat_at = _utcnow()

    _persist_with_session(ctx.session_factory, ctx.db, _save_uri)
    return safe_uri


def upload_handler(ctx: JobContext) -> JobExecutionResult:
    """Execute a resumable, approval-gated YouTube upload tied to a YouTubeUpload ledger row."""
    started_mono = time.monotonic()

    upload = ctx.db.execute(
        select(YouTubeUpload).where(YouTubeUpload.production_job_id == ctx.job.id)
    ).scalar_one_or_none()
    if upload is None:
        raise JobHandlerError(
            "upload_record_missing",
            f"No YouTubeUpload ledger record is linked to ProductionJob {ctx.job.id}.",
            retryable=False,
        )

    if upload.status == "cancelled":
        raise JobHandlerError(
            "upload_cancelled",
            f"YouTubeUpload {upload.id} is cancelled and cannot be executed.",
            retryable=False,
        )
    if upload.status in _TERMINAL_REJECT_STATUSES:
        raise JobHandlerError(
            "upload_already_completed",
            f"YouTubeUpload {upload.id} is already settled with status '{upload.status}'.",
            retryable=False,
        )
    if upload.status == "failed":
        raise JobHandlerError(
            "upload_already_failed",
            f"YouTubeUpload {upload.id} is in terminal 'failed' state.",
            retryable=False,
        )

    deliverable = ctx.db.get(Deliverable, upload.deliverable_id)
    if deliverable is None:
        raise JobHandlerError(
            "deliverable_not_found",
            f"Deliverable {upload.deliverable_id} not found for YouTubeUpload {upload.id}.",
            retryable=False,
        )
    if ctx.production.deliverable_id is not None and ctx.production.deliverable_id != upload.deliverable_id:
        raise JobHandlerError(
            "upload_deliverable_mismatch",
            f"Production {ctx.production.id} deliverable {ctx.production.deliverable_id} does not match "
            f"YouTubeUpload deliverable {upload.deliverable_id}.",
            retryable=False,
        )

    channel = ctx.db.get(YouTubeChannel, upload.youtube_channel_id)
    channel_key, refresh_token = _validate_channel_and_publishing(ctx.settings, channel)
    secrets = tuple(
        s for s in (ctx.settings.youtube_oauth_client_secret, refresh_token) if s and s.strip()
    )

    chunk_size = int(ctx.settings.youtube_upload_chunk_bytes)
    if (
        chunk_size < YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES
        or chunk_size % YOUTUBE_UPLOAD_CHUNK_GRANULARITY_BYTES != 0
    ):
        raise JobHandlerError(
            "invalid_chunk_size",
            f"YOUTUBE_UPLOAD_CHUNK_BYTES ({chunk_size}) must be a multiple of 256 KiB.",
            retryable=False,
        )

    upload_id = upload.id
    deliverable_id = deliverable.id
    total_bytes = int(upload.total_bytes)
    existing_video_id = upload.youtube_video_id
    existing_session_uri = upload.resumable_session_uri

    client: YouTubeUploadClient = (
        ctx.youtube_client
        if ctx.youtube_client is not None
        else _build_default_youtube_client(ctx.settings)
    )

    recovered_from_probe = False
    reinitiated_after_expiry = False
    chunks_uploaded = 0

    # If YouTube already confirmed the video ID in an earlier attempt (e.g. crash before
    # thumbnail or job completion commit), NEVER re-upload the video.
    if existing_video_id:
        confirmed_video_id = existing_video_id
        bytes_uploaded = total_bytes
    else:
        # Mandatory pre-upload validation immediately before initiating or resuming transfer.
        _validate_approval_gates(
            ctx.db,
            upload=upload,
            deliverable=deliverable,
            production=ctx.production,
        )
        metadata = _validate_upload_metadata(upload)
        source_path = _resolve_strict_media_file(
            upload.source_file_path,
            ctx.settings,
            allowed_extensions=ALLOWED_UPLOAD_VIDEO_EXTENSIONS,
            error_prefix="source",
        )
        mime_type = _resolve_mime_type(upload, source_path)
        current_sha256, current_size = compute_file_sha256_and_size(source_path)
        if current_size != upload.source_size_bytes or current_size != total_bytes:
            raise JobHandlerError(
                "source_size_mismatch",
                f"Source file size ({current_size} bytes) does not match immutable ledger snapshot "
                f"({upload.source_size_bytes} bytes).",
                retryable=False,
            )
        if current_sha256.lower() != upload.source_sha256.lower():
            raise JobHandlerError(
                "source_sha256_mismatch",
                "Source file SHA-256 digest does not match immutable ledger snapshot.",
                retryable=False,
            )

        _write_heartbeat(
            ctx.session_factory,
            ctx.db,
            job_id=ctx.job.id,
            attempt_id=ctx.attempt.id,
            upload_id=upload_id,
            bytes_uploaded=int(upload.bytes_uploaded),
            total_bytes=total_bytes,
            progress_pct=_compute_progress_pct(int(upload.bytes_uploaded), total_bytes),
        )

        hb_interval = max(
            1.0,
            min(_DEFAULT_HEARTBEAT_INTERVAL_SECONDS, float(ctx.settings.worker_stale_job_timeout_seconds) / 4.0),
        )
        hb_keeper = _HeartbeatKeeper(
            ctx.session_factory,
            job_id=ctx.job.id,
            attempt_id=ctx.attempt.id,
            upload_id=upload_id,
            interval_seconds=hb_interval,
        )
        hb_keeper.start()
        try:
            session_uri: str | None = None
            offset = 0
            completed_video: YouTubeVideoUploadResult | None = None

            if existing_session_uri is not None:
                try:
                    session_uri = validate_resumable_session_url(existing_session_uri)
                except YouTubeValidationError as exc:
                    def _clear_bad_uri(target_db: Session) -> None:
                        row = target_db.get(YouTubeUpload, upload_id)
                        if row is not None:
                            row.resumable_session_uri = None

                    _persist_with_session(ctx.session_factory, ctx.db, _clear_bad_uri)
                    raise JobHandlerError(
                        "invalid_resumable_session",
                        f"Stored resumable session URI is invalid: {_sanitize_error(exc.message, secrets=secrets)}",
                        retryable=False,
                    ) from exc

                try:
                    probe = client.probe_resumable_upload(
                        session_url=session_uri,
                        total_size_bytes=total_bytes,
                        refresh_token=refresh_token,
                        timeout_seconds=ctx.settings.youtube_upload_timeout_seconds,
                    )
                except YouTubeSessionExpiredError:
                    def _clear_expired(target_db: Session) -> None:
                        row = target_db.get(YouTubeUpload, upload_id)
                        if row is not None:
                            row.resumable_session_uri = None
                            row.bytes_uploaded = 0
                            row.progress_pct = 0
                            row.last_heartbeat_at = _utcnow()

                    _persist_with_session(ctx.session_factory, ctx.db, _clear_expired)
                    session_uri = None
                    offset = 0
                    reinitiated_after_expiry = True
                except YouTubeApiError as exc:
                    raise _map_youtube_error(exc, secrets=(*secrets, session_uri)) from exc
                else:
                    if probe.status == "completed":
                        if probe.video is None or not probe.video.video_id:
                            raise JobHandlerError(
                                "missing_video_id",
                                "YouTube probe reported completion without a confirmed video ID.",
                                retryable=False,
                            )
                        completed_video = probe.video
                        recovered_from_probe = True
                    else:
                        offset = max(0, min(total_bytes, int(probe.bytes_uploaded)))
                        now = _utcnow()

                        def _sync_probe_offset(target_db: Session) -> None:
                            row = target_db.get(YouTubeUpload, upload_id)
                            if row is not None:
                                if row.status in {"queued", "uploading"}:
                                    _transition_upload_status(row, "uploading", now=now)
                                row.last_attempt_at = now
                                row.bytes_uploaded = offset
                                row.progress_pct = _compute_progress_pct(offset, total_bytes)
                                row.last_heartbeat_at = now

                        _persist_with_session(ctx.session_factory, ctx.db, _sync_probe_offset)
                        _write_heartbeat(
                            ctx.session_factory,
                            ctx.db,
                            job_id=ctx.job.id,
                            attempt_id=ctx.attempt.id,
                            upload_id=upload_id,
                            bytes_uploaded=offset,
                            total_bytes=total_bytes,
                            progress_pct=_compute_progress_pct(offset, total_bytes),
                        )

            if completed_video is None:
                if session_uri is None:
                    session_uri = _initiate_and_persist_session(
                        ctx,
                        client=client,
                        upload_id=upload_id,
                        metadata=metadata,
                        total_size=total_bytes,
                        mime_type=mime_type,
                        refresh_token=refresh_token,
                        secrets=secrets,
                    )
                    offset = 0

                while offset < total_bytes:
                    # Guard against symlink swaps or deletion during multi-chunk transfers.
                    if source_path.is_symlink() or not source_path.exists() or not source_path.is_file():
                        raise JobHandlerError(
                            "source_file_changed",
                            "Source file became unsafe or unavailable during upload.",
                            retryable=False,
                        )
                    try:
                        chunk_res = client.upload_resumable_chunk(
                            session_url=session_uri,
                            file_path=source_path,
                            offset=offset,
                            total_size_bytes=total_bytes,
                            chunk_size_bytes=chunk_size,
                            mime_type=mime_type,
                            refresh_token=refresh_token,
                            timeout_seconds=ctx.settings.youtube_upload_timeout_seconds,
                        )
                    except YouTubeSessionExpiredError as exc:
                        def _clear_expired_chunk(target_db: Session) -> None:
                            row = target_db.get(YouTubeUpload, upload_id)
                            if row is not None:
                                row.resumable_session_uri = None
                                row.bytes_uploaded = 0
                                row.progress_pct = 0
                                row.last_heartbeat_at = _utcnow()

                        _persist_with_session(ctx.session_factory, ctx.db, _clear_expired_chunk)
                        if reinitiated_after_expiry:
                            raise JobHandlerError(
                                "upload_session_expired",
                                "YouTube resumable upload session expired repeatedly.",
                                retryable=False,
                            ) from exc
                        reinitiated_after_expiry = True
                        session_uri = _initiate_and_persist_session(
                            ctx,
                            client=client,
                            upload_id=upload_id,
                            metadata=metadata,
                            total_size=total_bytes,
                            mime_type=mime_type,
                            refresh_token=refresh_token,
                            secrets=secrets,
                        )
                        offset = 0
                        continue
                    except YouTubeApiError as exc:
                        raise _map_youtube_error(exc, secrets=(*secrets, session_uri)) from exc

                    if chunk_res.status == "completed":
                        if chunk_res.video is None or not chunk_res.video.video_id:
                            raise JobHandlerError(
                                "missing_video_id",
                                "YouTube upload completed without returning a confirmed video ID.",
                                retryable=False,
                            )
                        chunks_uploaded += 1
                        completed_video = chunk_res.video
                        break

                    new_offset = int(chunk_res.bytes_uploaded)
                    if new_offset < offset or new_offset > total_bytes:
                        raise JobHandlerError(
                            "invalid_upload_offset",
                            f"YouTube returned invalid uploaded byte offset {new_offset} "
                            f"(current={offset}, total={total_bytes}).",
                            retryable=False,
                        )
                    if new_offset == offset:
                        raise JobHandlerError(
                            "upload_stalled",
                            "YouTube confirmed zero bytes of forward progress on chunk upload.",
                            retryable=True,
                        )
                    chunks_uploaded += 1
                    offset = new_offset
                    _write_heartbeat(
                        ctx.session_factory,
                        ctx.db,
                        job_id=ctx.job.id,
                        attempt_id=ctx.attempt.id,
                        upload_id=upload_id,
                        bytes_uploaded=offset,
                        total_bytes=total_bytes,
                        progress_pct=_compute_progress_pct(offset, total_bytes),
                    )

            if completed_video is None:
                raise JobHandlerError(
                    "upload_incomplete",
                    "Upload loop exited without confirmed YouTube video completion.",
                    retryable=True,
                )

            _persist_confirmed_video(
                ctx.session_factory,
                ctx.db,
                upload_id=upload_id,
                video=completed_video,
                total_bytes=total_bytes,
            )
            confirmed_video_id = completed_video.video_id
            bytes_uploaded = total_bytes
        finally:
            hb_keeper.stop()

    thumb_status, thumb_error_code = _upload_thumbnail_non_fatal(
        ctx,
        client=client,
        upload_id=upload_id,
        video_id=confirmed_video_id,
        refresh_token=refresh_token,
        secrets=secrets,
    )

    final_status, final_video_id, final_url, final_error_code = _finalize_remote_status_and_deliverable(
        ctx.session_factory,
        ctx.db,
        upload_id=upload_id,
        deliverable_id=deliverable_id,
    )
    elapsed_ms = int((time.monotonic() - started_mono) * 1000)

    if final_status == "failed":
        raise JobHandlerError(
            final_error_code or "youtube_processing_failed",
            f"YouTube video {confirmed_video_id} failed remote processing or was rejected.",
            retryable=False,
            metrics_json={
                "duration_ms": elapsed_ms,
                "youtube_video_id": confirmed_video_id,
                "bytes_uploaded": bytes_uploaded,
                "total_bytes": total_bytes,
                "chunks_uploaded": chunks_uploaded,
            },
        )

    # Return ONLY non-sensitive summary data; never include resumable_session_uri or tokens.
    return JobExecutionResult(
        result_json={
            "upload_id": upload_id,
            "deliverable_id": deliverable_id,
            "channel_key": channel_key,
            "status": final_status,
            "youtube_video_id": final_video_id,
            "youtube_url": final_url,
            "bytes_uploaded": bytes_uploaded,
            "total_bytes": total_bytes,
            "progress_pct": 100,
            "thumbnail_status": thumb_status,
            "thumbnail_error_code": thumb_error_code,
            "recovered_from_probe": recovered_from_probe,
            "reinitiated_after_expiry": reinitiated_after_expiry,
            "chunks_uploaded": chunks_uploaded,
        },
        metrics_json={
            "duration_ms": elapsed_ms,
            "exit_code": 0,
            "bytes_uploaded": bytes_uploaded,
            "total_bytes": total_bytes,
            "progress_pct": 100,
            "chunks_uploaded": chunks_uploaded,
            "recovered_from_probe": recovered_from_probe,
            "reinitiated_after_expiry": reinitiated_after_expiry,
            "thumbnail_status": thumb_status,
        },
    )
