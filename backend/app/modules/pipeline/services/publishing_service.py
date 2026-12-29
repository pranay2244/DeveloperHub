from __future__ import annotations

import mimetypes
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.codeacademy.models import WorkflowActivityEvent, WorkflowInstance, WorkflowStageInstance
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
from app.modules.gamecut.models.publishing import YOUTUBE_UPLOAD_ACTIVE_STATUSES
from app.modules.gamecut.worker.handlers.upload import (
    ALLOWED_DELIVERABLE_UPLOAD_LIFECYCLES,
    ALLOWED_SOURCE_ASSET_STATUSES,
    ALLOWED_UPLOAD_THUMBNAIL_EXTENSIONS,
    ALLOWED_UPLOAD_VIDEO_EXTENSIONS,
    ALLOWED_VISION_REVIEW_UPLOAD_STATUSES,
    BLOCKED_PRODUCTION_STATUSES,
    _resolve_strict_media_file,
)
from app.modules.gamecut.worker.paths import compute_file_sha256_and_size
from app.modules.gamecut.worker.registry import JobHandlerError
from app.modules.pipeline.models import PipelineLink
from app.modules.pipeline.schemas.publishing import (
    YouTubeUploadActionRequest,
    YouTubeUploadCreateRequest,
)
from app.modules.pipeline.services.exceptions import (
    PipelineConflictError,
    PipelineForbiddenError,
    PipelineNotFoundError,
    PipelineServiceUnavailableError,
    PipelineValidationError,
)
from app.modules.pipeline.services.orchestration_service import evaluate_publish_blockers
from app.modules.shared.analytics.models.youtube import YouTubeChannel
from app.modules.shared.analytics.services.analytics_service import _sync_channel_row
from app.modules.shared.analytics.services.youtube_client import (
    ALLOWED_THUMBNAIL_MIME_TYPES,
    ALLOWED_VIDEO_MIME_TYPES,
    YouTubeValidationError,
    redact_youtube_secrets,
    validate_youtube_video_metadata,
)

_VIDEO_ASSET_TYPES: frozenset[str] = frozenset({"video", "short_video"})

# Errors that must never be retried automatically or via blind retry endpoint.
PERMANENT_NON_RETRYABLE_ERROR_CODES: frozenset[str] = frozenset(
    {
        "auth_expired",
        "missing_upload_scope",
        "permission_denied",
        "quota_exceeded",
        "invalid_request",
        "invalid_upload_metadata",
        "invalid_source_path",
        "invalid_source_extension",
        "invalid_source_mime_type",
        "invalid_chunk_size",
        "invalid_resumable_session",
        "invalid_upload_transition",
        "invalid_upload_offset",
        "source_sha256_mismatch",
        "source_size_mismatch",
        "source_file_changed",
        "source_not_found",
        "empty_source_file",
        "upload_cancelled",
        "upload_already_completed",
        "upload_already_failed",
        "upload_deliverable_mismatch",
        "upload_record_missing",
        "deliverable_not_found",
        "deliverable_not_upload_ready",
        "deliverable_not_approved",
        "production_not_ready",
        "source_asset_not_approved",
        "vision_review_not_approved",
        "pending_vision_review_edits",
        "workflow_approval_incomplete",
        "youtube_channel_not_found",
        "channel_not_allowed",
        "channel_not_configured",
        "missing_youtube_credentials",
        "publishing_disabled",
        "youtube_processing_failed",
        "missing_video_id",
        "upload_session_expired",
    }
)

_CANCELLABLE_STATUSES: frozenset[str] = frozenset({"queued", "uploading", "processing"})


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _safe_filename(path_str: str | None) -> str:
    if not path_str:
        return ""
    return Path(path_str.replace("\\", "/")).name


def _require_human_actor(actor_type: str, action: str) -> None:
    if actor_type != "human":
        raise PipelineForbiddenError(
            f"Only human actors may {action} YouTube publishing (received actor_type='{actor_type}')."
        )


def _sanitize_error_text(text: str | None, *, settings: Settings | None = None) -> str | None:
    if text is None:
        return None
    secrets: list[str] = []
    if settings is not None:
        if settings.youtube_oauth_client_secret:
            secrets.append(settings.youtube_oauth_client_secret)
        for cfg in settings.parsed_youtube_channels:
            if cfg.get("refresh_token"):
                secrets.append(cfg["refresh_token"])
    cleaned = redact_youtube_secrets(text, secrets=tuple(secrets), max_length=1000)
    return cleaned or None


def _get_deliverable_or_404(db: Session, deliverable_id: int) -> Deliverable:
    deliverable = db.get(Deliverable, deliverable_id)
    if deliverable is None:
        raise PipelineNotFoundError(f"Deliverable {deliverable_id} not found.")
    return deliverable


def _get_upload_or_404(db: Session, upload_id: int) -> YouTubeUpload:
    upload = db.get(YouTubeUpload, upload_id)
    if upload is None:
        raise PipelineNotFoundError(f"YouTube upload {upload_id} not found.")
    return upload


def _get_active_upload_for_deliverable(db: Session, deliverable_id: int) -> YouTubeUpload | None:
    return db.execute(
        select(YouTubeUpload)
        .where(
            YouTubeUpload.deliverable_id == deliverable_id,
            YouTubeUpload.status.in_(YOUTUBE_UPLOAD_ACTIVE_STATUSES),
        )
        .order_by(YouTubeUpload.id.desc())
        .limit(1)
    ).scalar_one_or_none()


def _find_pipeline_links_for_deliverable(
    db: Session,
    deliverable_id: int,
    production_id: int | None,
) -> list[PipelineLink]:
    if production_id is not None:
        clause = (PipelineLink.gamecut_deliverable_id == deliverable_id) | (
            PipelineLink.gamecut_production_id == production_id
        )
    else:
        clause = PipelineLink.gamecut_deliverable_id == deliverable_id
    return list(
        db.execute(select(PipelineLink).where(clause).order_by(PipelineLink.id.asc()))
        .scalars()
        .all()
    )


def _find_linked_production(
    db: Session,
    deliverable: Deliverable,
    links: list[PipelineLink],
) -> Production | None:
    for link in links:
        if link.gamecut_production_id is not None:
            prod = db.get(Production, link.gamecut_production_id)
            if prod is not None:
                return prod
    return db.execute(
        select(Production)
        .where(Production.deliverable_id == deliverable.id)
        .order_by(Production.id.desc())
        .limit(1)
    ).scalar_one_or_none()


def _collect_channel_config_map(settings: Settings) -> dict[str, dict[str, str]]:
    return {cfg["channel_key"]: cfg for cfg in settings.parsed_youtube_channels}


def _evaluate_channel_eligibility(
    settings: Settings,
    channel: YouTubeChannel | None,
) -> tuple[bool, str | None, str | None]:
    """Return ``(ok, error_code, error_message)`` without exposing credentials."""
    if channel is None:
        return False, "youtube_channel_not_found", "Selected YouTube channel was not found."
    if not settings.youtube_publishing_enabled:
        return (
            False,
            "publishing_disabled",
            "YouTube publishing is disabled (YOUTUBE_PUBLISHING_ENABLED=false).",
        )
    if not settings.youtube_credentials_configured:
        return (
            False,
            "missing_youtube_credentials",
            "Missing YOUTUBE_OAUTH_CLIENT_ID or YOUTUBE_OAUTH_CLIENT_SECRET.",
        )

    configs = _collect_channel_config_map(settings)
    cfg = configs.get(channel.channel_key)
    if cfg is None:
        return (
            False,
            "channel_not_configured",
            f"YouTube channel '{channel.channel_key}' is not configured in YOUTUBE_CHANNELS_JSON.",
        )
    if (
        channel.youtube_channel_id
        and cfg.get("channel_id")
        and channel.youtube_channel_id != cfg["channel_id"]
    ):
        return (
            False,
            "channel_ownership_mismatch",
            f"YouTube channel '{channel.channel_key}' ID does not match the connected account configuration.",
        )
    allowlist = settings.allowed_youtube_channel_keys
    if allowlist and channel.channel_key not in allowlist:
        return (
            False,
            "channel_not_allowed",
            f"YouTube channel '{channel.channel_key}' is not permitted by YOUTUBE_ALLOWED_CHANNEL_KEYS.",
        )
    if not cfg.get("refresh_token"):
        return (
            False,
            "missing_youtube_credentials",
            f"No OAuth refresh token is configured for channel '{channel.channel_key}'.",
        )
    return True, None, None


def _resolve_channel(
    db: Session,
    *,
    youtube_channel_id: int | None,
    channel_key: str | None,
) -> YouTubeChannel | None:
    if youtube_channel_id is not None:
        channel = db.get(YouTubeChannel, youtube_channel_id)
        if channel is None:
            return None
        if channel_key is not None and channel.channel_key != channel_key.strip():
            raise PipelineValidationError(
                f"YouTube channel {youtube_channel_id} key '{channel.channel_key}' "
                f"does not match requested channel_key '{channel_key.strip()}'."
            )
        return channel
    if channel_key is not None:
        return db.execute(
            select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key.strip())
        ).scalar_one_or_none()
    return None


def list_publishing_channels(db: Session, settings: Settings) -> dict[str, Any]:
    """List YouTube channels available for publishing selection without exposing secrets."""
    configs = _collect_channel_config_map(settings)
    for cfg in configs.values():
        _sync_channel_row(db, cfg)

    rows = list(
        db.execute(select(YouTubeChannel).order_by(YouTubeChannel.channel_key.asc()))
        .scalars()
        .all()
    )
    items: list[dict[str, Any]] = []
    for row in rows:
        cfg = configs.get(row.channel_key)
        creds_ready = bool(
            settings.youtube_credentials_configured
            and cfg is not None
            and bool(cfg.get("refresh_token"))
        )
        allowed, _err_code, err_msg = _evaluate_channel_eligibility(settings, row)
        items.append(
            {
                "id": row.id,
                "channel_key": row.channel_key,
                "label": (cfg.get("label") if cfg else None) or row.channel_title or row.channel_key,
                "service_scope": row.service_scope,
                "youtube_channel_id": row.youtube_channel_id,
                "channel_title": row.channel_title,
                "custom_url": row.custom_url,
                "credentials_ready": creds_ready,
                "publishing_enabled": settings.youtube_publishing_enabled,
                "allowed_for_publishing": allowed,
                "unavailable_reason": None if allowed else err_msg,
            }
        )
    return {
        "publishing_enabled": settings.youtube_publishing_enabled,
        "items": items,
        "total": len(items),
    }


def _select_source_video(
    db: Session,
    *,
    deliverable: Deliverable,
    production: Production | None,
    requested_source_asset_id: int | None,
) -> tuple[ChannelAsset | None, str | None, str | None, str | None]:
    """Return ``(asset, rel_path, mime_type, error_code_and_message)``."""
    if requested_source_asset_id is not None:
        asset = db.get(ChannelAsset, requested_source_asset_id)
        if asset is None:
            return None, None, None, "source_asset_not_found:Selected source video asset was not found."
        if asset.project_id is not None and asset.project_id != deliverable.project_id:
            return (
                asset,
                None,
                None,
                "source_asset_mismatch:Selected source video asset does not belong to this deliverable's project.",
            )
        if asset.deliverable_id is not None and asset.deliverable_id != deliverable.id:
            return (
                asset,
                None,
                None,
                "source_asset_mismatch:Selected source video asset belongs to a different deliverable.",
            )
        if asset.asset_type not in _VIDEO_ASSET_TYPES:
            return (
                asset,
                None,
                None,
                f"invalid_source_asset_type:Selected asset type '{asset.asset_type}' is not a video.",
            )
        if asset.status not in ALLOWED_SOURCE_ASSET_STATUSES:
            return (
                asset,
                None,
                None,
                f"source_asset_not_approved:Source video asset {asset.id} status '{asset.status}' is not eligible for upload.",
            )
        if not asset.file_path:
            return (
                asset,
                None,
                None,
                f"source_not_found:Source video asset {asset.id} does not have a file_path.",
            )
        return asset, asset.file_path, asset.mime_type, None

    # Auto-select the latest approved/ready video asset linked to this deliverable.
    asset = db.execute(
        select(ChannelAsset)
        .where(
            ChannelAsset.deliverable_id == deliverable.id,
            ChannelAsset.asset_type.in_(_VIDEO_ASSET_TYPES),
            ChannelAsset.status.in_(ALLOWED_SOURCE_ASSET_STATUSES),
            ChannelAsset.file_path.is_not(None),
        )
        .order_by(ChannelAsset.is_primary.desc(), ChannelAsset.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    if asset is not None and asset.file_path:
        return asset, asset.file_path, asset.mime_type, None

    if production is not None and production.output_path:
        return None, production.output_path, None, None

    return None, None, None, "source_not_found:No approved video asset or rendered production output is available."


def _select_thumbnail_asset(
    db: Session,
    *,
    deliverable: Deliverable,
    requested_thumbnail_asset_id: int | None,
) -> tuple[ChannelAsset | None, bool]:
    """Return ``(asset, explicitly_requested)``."""
    if requested_thumbnail_asset_id is not None:
        return db.get(ChannelAsset, requested_thumbnail_asset_id), True
    asset = db.execute(
        select(ChannelAsset)
        .where(
            ChannelAsset.deliverable_id == deliverable.id,
            ChannelAsset.asset_type == "thumbnail",
            ChannelAsset.status.in_(ALLOWED_SOURCE_ASSET_STATUSES),
            ChannelAsset.file_path.is_not(None),
        )
        .order_by(ChannelAsset.is_primary.desc(), ChannelAsset.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    return asset, False


def _validate_thumbnail_candidate(
    asset: ChannelAsset | None,
    *,
    deliverable: Deliverable,
    settings: Settings,
) -> tuple[str | None, str | None]:
    """Return ``(error_code, error_message)`` for a thumbnail asset candidate."""
    if asset is None:
        return "thumbnail_asset_not_found", "Selected thumbnail asset was not found."
    if asset.project_id is not None and asset.project_id != deliverable.project_id:
        return "thumbnail_asset_mismatch", "Thumbnail asset does not belong to this deliverable's project."
    if asset.deliverable_id is not None and asset.deliverable_id != deliverable.id:
        return "thumbnail_asset_mismatch", "Thumbnail asset belongs to a different deliverable."
    if asset.asset_type != "thumbnail":
        return "invalid_thumbnail_asset_type", f"Asset type '{asset.asset_type}' is not a thumbnail."
    if asset.status not in ALLOWED_SOURCE_ASSET_STATUSES:
        return "thumbnail_asset_not_approved", f"Thumbnail asset {asset.id} status '{asset.status}' is not eligible."
    if not asset.file_path:
        return "thumbnail_not_found", f"Thumbnail asset {asset.id} does not have a file_path."
    try:
        resolved = _resolve_strict_media_file(
            asset.file_path,
            settings,
            allowed_extensions=ALLOWED_UPLOAD_THUMBNAIL_EXTENSIONS,
            error_prefix="thumbnail",
        )
    except JobHandlerError as exc:
        return exc.error_code, exc.message
    mime = (asset.mime_type or mimetypes.guess_type(resolved.name)[0] or "").split(";")[0].strip().lower()
    if mime not in ALLOWED_THUMBNAIL_MIME_TYPES:
        return "invalid_thumbnail_mime_type", f"Unsupported thumbnail MIME type '{mime or '(empty)'}'."
    return None, None


def _collect_approval_blockers(
    db: Session,
    *,
    deliverable: Deliverable,
    production: Production | None,
    links: list[PipelineLink],
) -> list[dict[str, str]]:
    """Reuse evaluate_publish_blockers() and enforce all linked review/workflow gates."""
    issues: list[dict[str, str]] = []
    seen_messages: set[str] = set()

    def _add(code: str, msg: str) -> None:
        if msg not in seen_messages:
            seen_messages.add(msg)
            issues.append({"code": code, "message": msg})

    review_map: dict[int, VisionReview] = {}
    review_clause = VisionReview.deliverable_id == deliverable.id
    if production is not None:
        review_clause = review_clause | (VisionReview.production_id == production.id)
    for review in db.execute(select(VisionReview).where(review_clause)).scalars().all():
        if review.lifecycle_status != "archived":
            review_map[review.id] = review

    for link in links:
        if link.vision_review_id is not None and link.vision_review_id not in review_map:
            linked = db.get(VisionReview, link.vision_review_id)
            if linked is not None and linked.lifecycle_status != "archived":
                review_map[linked.id] = linked

    run_ids = sorted({link.production_run_id for link in links if link.production_run_id is not None})
    workflows = (
        list(
            db.execute(select(WorkflowInstance).where(WorkflowInstance.production_run_id.in_(run_ids)))
            .scalars()
            .all()
        )
        if run_ids
        else []
    )

    # Call shared evaluate_publish_blockers() for canonical review/workflow checks.
    if workflows or review_map:
        primary_wf = workflows[0] if workflows else None
        primary_review = next(iter(review_map.values()), None)
        for msg in evaluate_publish_blockers(
            workflow=primary_wf,
            deliverable=deliverable,
            vision_review=primary_review,
        ):
            code = "workflow_approval_incomplete" if "approval stage" in msg.lower() else "vision_review_not_approved"
            if "pending edit" in msg.lower():
                code = "pending_vision_review_edits"
            _add(code, msg)

    # Enforce strict non-rendering Vision Review check across ALL linked non-archived reviews.
    for review in review_map.values():
        if review.lifecycle_status not in ALLOWED_VISION_REVIEW_UPLOAD_STATUSES:
            _add(
                "vision_review_not_approved",
                f"Vision Review {review.id} lifecycle '{review.lifecycle_status}' must be approved or rendered.",
            )
        pending_exists = (
            db.execute(
                select(VisionReviewProposedEdit.id)
                .where(
                    VisionReviewProposedEdit.review_id == review.id,
                    VisionReviewProposedEdit.approval_status == "pending",
                )
                .limit(1)
            ).scalar_one_or_none()
            is not None
        )
        if pending_exists:
            _add(
                "pending_vision_review_edits",
                f"Vision Review {review.id} still has pending proposed edits awaiting human decision.",
            )

    # Check every linked workflow instance's required approval stages.
    for wf in workflows:
        incomplete = list(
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
        if incomplete:
            keys = ", ".join(s.stage_key for s in incomplete)
            _add(
                "workflow_approval_incomplete",
                f"Required approval stage(s) not completed for workflow {wf.id}: {keys}.",
            )

    return issues


def _validate_metadata_and_schedule(
    *,
    title: str,
    description: str = "",
    tags: list[str] | tuple[str, ...] = (),
    category_id: str = "20",
    privacy_status: str = "private",
    self_declared_made_for_kids: bool = False,
    publish_at: datetime | None = None,
    default_language: str | None = None,
    now: datetime | None = None,
) -> tuple[Any | None, list[dict[str, str]]]:
    issues: list[dict[str, str]] = []
    publish_at_utc = _as_utc(publish_at)
    publish_at_iso: str | None = None
    if publish_at_utc is not None:
        publish_at_iso = publish_at_utc.isoformat().replace("+00:00", "Z")
        current_time = now or _utcnow()
        if publish_at_utc <= current_time:
            issues.append(
                {
                    "code": "invalid_publish_at",
                    "message": "Scheduled publish_at timestamp must be in the future (UTC).",
                }
            )
    try:
        validated = validate_youtube_video_metadata(
            title=title,
            description=description,
            tags=tuple(tags),
            category_id=category_id,
            privacy_status=privacy_status,
            self_declared_made_for_kids=self_declared_made_for_kids,
            publish_at=publish_at_iso,
            default_language=default_language,
        )
    except YouTubeValidationError as exc:
        issues.append({"code": "invalid_upload_metadata", "message": exc.message})
        return None, issues
    return validated, issues


def _evaluate_readiness_internal(
    db: Session,
    *,
    deliverable: Deliverable,
    settings: Settings,
    youtube_channel_id: int | None = None,
    channel_key: str | None = None,
    source_asset_id: int | None = None,
    thumbnail_asset_id: int | None = None,
    title: str | None = None,
    description: str = "",
    tags: list[str] | tuple[str, ...] = (),
    category_id: str = "20",
    privacy_status: str | None = None,
    self_declared_made_for_kids: bool = False,
    publish_at: datetime | None = None,
    default_language: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Evaluate upload readiness returning ``(response_dict, resolved_context)``."""
    blockers: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []

    deliverable_upload_ready = deliverable.lifecycle in ALLOWED_DELIVERABLE_UPLOAD_LIFECYCLES
    if not deliverable_upload_ready:
        allowed = ", ".join(sorted(ALLOWED_DELIVERABLE_UPLOAD_LIFECYCLES))
        blockers.append(
            {
                "code": "deliverable_not_upload_ready",
                "message": (
                    f"Deliverable {deliverable.id} lifecycle '{deliverable.lifecycle}' is not upload-ready. "
                    f"Allowed: {allowed}."
                ),
            }
        )

    review_done = bool(deliverable.review_done)
    if not review_done:
        blockers.append(
            {
                "code": "deliverable_not_approved",
                "message": f"Deliverable {deliverable.id} has not completed human review (review_done=false).",
            }
        )

    links = _find_pipeline_links_for_deliverable(db, deliverable.id, None)
    production = _find_linked_production(db, deliverable, links)
    if production is not None:
        links = _find_pipeline_links_for_deliverable(db, deliverable.id, production.id)

    production_ready = True
    if production is None:
        production_ready = False
        blockers.append(
            {
                "code": "production_not_found",
                "message": f"No GameCut Production is linked to deliverable {deliverable.id}.",
            }
        )
    elif production.status in BLOCKED_PRODUCTION_STATUSES:
        production_ready = False
        blockers.append(
            {
                "code": "production_not_ready",
                "message": f"Production {production.id} status '{production.status}' is not eligible for upload.",
            }
        )

    approval_issues = _collect_approval_blockers(
        db,
        deliverable=deliverable,
        production=production,
        links=links,
    )
    approvals_complete = len(approval_issues) == 0
    blockers.extend(approval_issues)

    active_upload = _get_active_upload_for_deliverable(db, deliverable.id)
    no_active_upload = active_upload is None
    if active_upload is not None:
        blockers.append(
            {
                "code": "active_upload_exists",
                "message": (
                    f"Deliverable {deliverable.id} already has active YouTube upload "
                    f"{active_upload.id} in status '{active_upload.status}'."
                ),
            }
        )

    publishing_enabled = bool(settings.youtube_publishing_enabled)
    if not publishing_enabled:
        blockers.append(
            {
                "code": "publishing_disabled",
                "message": "YouTube publishing is disabled (YOUTUBE_PUBLISHING_ENABLED=false).",
            }
        )

    channel: YouTubeChannel | None = None
    channel_valid = False
    if youtube_channel_id is not None or channel_key is not None:
        channel = _resolve_channel(
            db,
            youtube_channel_id=youtube_channel_id,
            channel_key=channel_key,
        )
        ok, err_code, err_msg = _evaluate_channel_eligibility(settings, channel)
        channel_valid = ok
        if not ok and err_code and err_msg:
            if err_code != "publishing_disabled":
                blockers.append({"code": err_code, "message": err_msg})
    else:
        # Without an explicit channel, check whether at least one configured channel is publishable.
        configs = _collect_channel_config_map(settings)
        eligible_channels = [
            key
            for key, cfg in configs.items()
            if cfg.get("refresh_token")
            and (not settings.allowed_youtube_channel_keys or key in settings.allowed_youtube_channel_keys)
        ]
        if settings.youtube_credentials_configured and eligible_channels:
            channel_valid = True
            warnings.append(
                {
                    "code": "channel_not_selected",
                    "message": "No target YouTube channel specified; select one before enqueueing.",
                }
            )
        elif publishing_enabled:
            blockers.append(
                {
                    "code": "channel_not_configured",
                    "message": "No eligible YouTube channel with OAuth credentials is available for publishing.",
                }
            )

    source_asset, source_rel_path, source_asset_mime, source_err = _select_source_video(
        db,
        deliverable=deliverable,
        production=production,
        requested_source_asset_id=source_asset_id,
    )
    source_valid = False
    source_summary: dict[str, Any] | None = None
    source_sha256: str | None = None
    source_size_bytes: int | None = None
    source_mime_type: str | None = None

    if source_err is not None:
        code, msg = source_err.split(":", 1)
        blockers.append({"code": code, "message": msg})
    elif source_rel_path is not None:
        try:
            resolved_path = _resolve_strict_media_file(
                source_rel_path,
                settings,
                allowed_extensions=ALLOWED_UPLOAD_VIDEO_EXTENSIONS,
                error_prefix="source",
            )
        except JobHandlerError as exc:
            blockers.append({"code": exc.error_code, "message": exc.message})
        else:
            mime = (source_asset_mime or mimetypes.guess_type(resolved_path.name)[0] or "").split(";")[0].strip().lower()
            if mime not in ALLOWED_VIDEO_MIME_TYPES:
                blockers.append(
                    {
                        "code": "invalid_source_mime_type",
                        "message": f"Unsupported video MIME type '{mime or '(empty)'}'.",
                    }
                )
            else:
                sha, size = compute_file_sha256_and_size(resolved_path)
                integrity_ok = True
                if source_asset is not None and source_asset.file_size_bytes is not None and source_asset.file_size_bytes != size:
                    integrity_ok = False
                    blockers.append(
                        {
                            "code": "source_size_mismatch",
                            "message": (
                                f"Source file size ({size} bytes) does not match recorded asset size "
                                f"({source_asset.file_size_bytes} bytes)."
                            ),
                        }
                    )
                if source_asset is not None and source_asset.sha256 and source_asset.sha256.lower() != sha.lower():
                    integrity_ok = False
                    blockers.append(
                        {
                            "code": "source_sha256_mismatch",
                            "message": "Source file SHA-256 digest does not match the recorded ChannelAsset hash.",
                        }
                    )
                source_sha256 = sha
                source_size_bytes = size
                source_mime_type = mime
                source_valid = integrity_ok
                source_summary = {
                    "asset_id": source_asset.id if source_asset is not None else None,
                    "filename": _safe_filename(source_rel_path),
                    "mime_type": mime,
                    "size_bytes": size,
                    "sha256": sha,
                    "source_kind": "channel_asset" if source_asset is not None else "production_output",
                }
                if (
                    production is not None
                    and production.output_path
                    and production.output_path.strip() != source_rel_path.strip()
                ):
                    warnings.append(
                        {
                            "code": "source_differs_from_production_output",
                            "message": "Selected source video asset differs from the linked Production output_path.",
                        }
                    )

    thumb_asset, thumb_explicit = _select_thumbnail_asset(
        db,
        deliverable=deliverable,
        requested_thumbnail_asset_id=thumbnail_asset_id,
    )
    thumbnail_summary: dict[str, Any] | None = None
    validated_thumb_asset: ChannelAsset | None = None
    if thumb_asset is not None or thumb_explicit:
        t_code, t_msg = _validate_thumbnail_candidate(thumb_asset, deliverable=deliverable, settings=settings)
        if t_code and t_msg:
            if thumb_explicit:
                blockers.append({"code": t_code, "message": t_msg})
            else:
                warnings.append({"code": t_code, "message": t_msg})
        elif thumb_asset is not None:
            validated_thumb_asset = thumb_asset
            thumbnail_summary = {
                "asset_id": thumb_asset.id,
                "filename": _safe_filename(thumb_asset.file_path),
                "mime_type": thumb_asset.mime_type,
                "status": thumb_asset.status,
            }
    else:
        warnings.append(
            {
                "code": "no_thumbnail_attached",
                "message": "No approved thumbnail asset is attached; YouTube will auto-generate one.",
            }
        )

    effective_title = title if title is not None else deliverable.title
    effective_privacy = privacy_status if privacy_status is not None else "private"
    validated_meta, meta_issues = _validate_metadata_and_schedule(
        title=effective_title,
        description=description,
        tags=tags,
        category_id=category_id,
        privacy_status=effective_privacy,
        self_declared_made_for_kids=self_declared_made_for_kids,
        publish_at=publish_at,
        default_language=default_language,
    )
    metadata_valid = len(meta_issues) == 0
    blockers.extend(meta_issues)

    checks = {
        "deliverable_upload_ready": deliverable_upload_ready,
        "review_done": review_done,
        "production_ready": production_ready,
        "approvals_complete": approvals_complete,
        "publishing_enabled": publishing_enabled,
        "channel_valid": channel_valid,
        "source_valid": source_valid,
        "metadata_valid": metadata_valid,
        "no_active_upload": no_active_upload,
    }
    response = {
        "ready": len(blockers) == 0,
        "deliverable_id": deliverable.id,
        "deliverable_lifecycle": deliverable.lifecycle,
        "channel_key": channel.channel_key if channel is not None else None,
        "youtube_channel_id": channel.id if channel is not None else None,
        "active_upload_id": active_upload.id if active_upload is not None else None,
        "checks": checks,
        "source": source_summary,
        "thumbnail": thumbnail_summary,
        "blockers": blockers,
        "warnings": warnings,
    }
    context = {
        "deliverable": deliverable,
        "production": production,
        "links": links,
        "channel": channel,
        "source_asset": source_asset,
        "source_rel_path": source_rel_path,
        "source_sha256": source_sha256,
        "source_size_bytes": source_size_bytes,
        "source_mime_type": source_mime_type,
        "thumbnail_asset": validated_thumb_asset,
        "metadata": validated_meta,
    }
    return response, context


def evaluate_upload_readiness(
    db: Session,
    deliverable_id: int,
    *,
    settings: Settings,
    youtube_channel_id: int | None = None,
    channel_key: str | None = None,
    source_asset_id: int | None = None,
    thumbnail_asset_id: int | None = None,
    title: str | None = None,
    privacy_status: str | None = None,
    publish_at: datetime | None = None,
) -> dict[str, Any]:
    """Read-only readiness projection for uploading a GameCut Deliverable to YouTube."""
    deliverable = _get_deliverable_or_404(db, deliverable_id)
    response, _ = _evaluate_readiness_internal(
        db,
        deliverable=deliverable,
        settings=settings,
        youtube_channel_id=youtube_channel_id,
        channel_key=channel_key,
        source_asset_id=source_asset_id,
        thumbnail_asset_id=thumbnail_asset_id,
        title=title,
        privacy_status=privacy_status,
        publish_at=publish_at,
    )
    return response


def _load_has_resumable_session_map(db: Session, upload_ids: list[int]) -> dict[int, bool]:
    if not upload_ids:
        return {}
    rows = db.execute(
        select(
            YouTubeUpload.id,
            YouTubeUpload.resumable_session_uri.is_not(None),
        ).where(YouTubeUpload.id.in_(upload_ids))
    ).all()
    return {int(row[0]): bool(row[1]) for row in rows}


def _is_retry_eligible(upload: YouTubeUpload) -> bool:
    if upload.status != "failed":
        return False
    if upload.youtube_video_id is not None:
        return False
    if upload.last_error_retryable is False:
        return False
    if upload.last_error_code and upload.last_error_code in PERMANENT_NON_RETRYABLE_ERROR_CODES:
        return False
    return True


def _is_cancel_eligible(upload: YouTubeUpload) -> bool:
    if upload.status not in _CANCELLABLE_STATUSES:
        return False
    if upload.status == "processing" and upload.youtube_video_id is not None:
        return False
    return True


def _serialize_upload(
    upload: YouTubeUpload,
    *,
    channel_key: str | None,
    has_resumable_session: bool,
    settings: Settings | None = None,
) -> dict[str, Any]:
    return {
        "id": upload.id,
        "upload_key": upload.upload_key,
        "deliverable_id": upload.deliverable_id,
        "production_job_id": upload.production_job_id,
        "youtube_channel_id": upload.youtube_channel_id,
        "channel_key": channel_key,
        "source_asset_id": upload.source_asset_id,
        "thumbnail_asset_id": upload.thumbnail_asset_id,
        "source_filename": _safe_filename(upload.source_file_path),
        "source_sha256": upload.source_sha256,
        "source_size_bytes": upload.source_size_bytes,
        "source_mime_type": upload.source_mime_type,
        "title": upload.title,
        "description": upload.description,
        "tags": list(upload.tags_json or []),
        "category_id": upload.category_id,
        "privacy_status": upload.privacy_status,
        "self_declared_made_for_kids": bool(upload.self_declared_made_for_kids),
        "publish_at": upload.publish_at,
        "default_language": upload.default_language,
        "status": upload.status,
        "bytes_uploaded": upload.bytes_uploaded,
        "total_bytes": upload.total_bytes,
        "progress_pct": upload.progress_pct,
        "last_heartbeat_at": upload.last_heartbeat_at,
        "has_resumable_session": has_resumable_session,
        "youtube_video_id": upload.youtube_video_id,
        "youtube_url": upload.youtube_url,
        "youtube_upload_status": upload.youtube_upload_status,
        "youtube_processing_status": upload.youtube_processing_status,
        "youtube_privacy_status": upload.youtube_privacy_status,
        "youtube_rejection_reason": upload.youtube_rejection_reason,
        "youtube_processing_failure_reason": upload.youtube_processing_failure_reason,
        "youtube_processing_parts_processed": upload.youtube_processing_parts_processed,
        "youtube_processing_parts_total": upload.youtube_processing_parts_total,
        "youtube_published_at": upload.youtube_published_at,
        "thumbnail_status": upload.thumbnail_status,
        "thumbnail_error_code": upload.thumbnail_error_code,
        "thumbnail_error_message": _sanitize_error_text(upload.thumbnail_error_message, settings=settings),
        "last_error_code": upload.last_error_code,
        "last_error_message": _sanitize_error_text(upload.last_error_message, settings=settings),
        "last_error_retryable": upload.last_error_retryable,
        "idempotency_key": upload.idempotency_key,
        "retry_count": upload.retry_count,
        "can_retry": _is_retry_eligible(upload),
        "can_cancel": _is_cancel_eligible(upload),
        "last_attempt_at": upload.last_attempt_at,
        "started_at": upload.started_at,
        "uploaded_at": upload.uploaded_at,
        "completed_at": upload.completed_at,
        "cancelled_at": upload.cancelled_at,
        "created_at": upload.created_at,
        "updated_at": upload.updated_at,
    }


def _append_workflow_activity_for_links(
    db: Session,
    *,
    links: list[PipelineLink],
    event_type: str,
    actor_type: str,
    actor_name: str | None,
    message: str,
) -> None:
    run_ids = sorted({link.production_run_id for link in links if link.production_run_id is not None})
    if not run_ids:
        return
    workflows = list(
        db.execute(select(WorkflowInstance).where(WorkflowInstance.production_run_id.in_(run_ids)))
        .scalars()
        .all()
    )
    for wf in workflows:
        db.add(
            WorkflowActivityEvent(
                workflow_instance_id=wf.id,
                event_type=event_type,
                actor_type=actor_type,
                actor_name=actor_name,
                message=message,
            )
        )


def _idempotency_matches(
    existing: YouTubeUpload,
    *,
    deliverable_id: int,
    channel_id: int,
    title: str,
    description: str,
    privacy_status: str,
    publish_at: datetime | None,
    source_asset_id: int | None,
) -> bool:
    if source_asset_id is not None and existing.source_asset_id != source_asset_id:
        return False
    return (
        existing.deliverable_id == deliverable_id
        and existing.youtube_channel_id == channel_id
        and existing.title == title
        and existing.description == description
        and existing.privacy_status == privacy_status
        and _as_utc(existing.publish_at) == _as_utc(publish_at)
    )


def enqueue_youtube_upload(
    db: Session,
    deliverable_id: int,
    payload: YouTubeUploadCreateRequest,
    *,
    settings: Settings,
) -> tuple[dict[str, Any], bool]:
    """Atomically create a YouTubeUpload ledger row and queued ProductionJob(job_type='upload').

    Returns ``(response_dict, created)`` where ``created`` is ``False`` on idempotent replay.
    """
    _require_human_actor(payload.actor_type, "initiate")
    deliverable = _get_deliverable_or_404(db, deliverable_id)

    # Check idempotency key first before running conflict checks on active uploads.
    channel_for_idem = _resolve_channel(
        db,
        youtube_channel_id=payload.youtube_channel_id,
        channel_key=payload.channel_key,
    )
    if payload.idempotency_key is not None:
        existing_idem = db.execute(
            select(YouTubeUpload).where(YouTubeUpload.idempotency_key == payload.idempotency_key)
        ).scalar_one_or_none()
        if existing_idem is not None:
            if channel_for_idem is not None and _idempotency_matches(
                existing_idem,
                deliverable_id=deliverable.id,
                channel_id=channel_for_idem.id,
                title=payload.title,
                description=payload.description,
                privacy_status=payload.privacy_status,
                publish_at=payload.publish_at,
                source_asset_id=payload.source_asset_id,
            ):
                has_sess = _load_has_resumable_session_map(db, [existing_idem.id]).get(existing_idem.id, False)
                job = db.get(ProductionJob, existing_idem.production_job_id) if existing_idem.production_job_id else None
                return (
                    {
                        "upload": _serialize_upload(
                            existing_idem,
                            channel_key=channel_for_idem.channel_key,
                            has_resumable_session=has_sess,
                            settings=settings,
                        ),
                        "job_id": job.id if job else None,
                        "job_key": job.job_key if job else None,
                        "job_status": job.status if job else None,
                        "queued": False,
                    },
                    False,
                )
            raise PipelineConflictError(
                f"Idempotency key '{payload.idempotency_key}' is already used by a different upload request."
            )

    readiness, ctx = _evaluate_readiness_internal(
        db,
        deliverable=deliverable,
        settings=settings,
        youtube_channel_id=payload.youtube_channel_id,
        channel_key=payload.channel_key,
        source_asset_id=payload.source_asset_id,
        thumbnail_asset_id=payload.thumbnail_asset_id,
        title=payload.title,
        description=payload.description,
        tags=payload.tags,
        category_id=payload.category_id,
        privacy_status=payload.privacy_status,
        self_declared_made_for_kids=payload.self_declared_made_for_kids,
        publish_at=payload.publish_at,
        default_language=payload.default_language,
    )

    if not readiness["ready"]:
        blocker_codes = {item["code"] for item in readiness["blockers"]}
        summary_msg = " ".join(item["message"] for item in readiness["blockers"])
        if "publishing_disabled" in blocker_codes or "missing_youtube_credentials" in blocker_codes:
            raise PipelineServiceUnavailableError(summary_msg)
        if "active_upload_exists" in blocker_codes:
            raise PipelineConflictError(summary_msg)
        raise PipelineValidationError(summary_msg)

    production: Production = ctx["production"]
    channel: YouTubeChannel = ctx["channel"]
    source_asset: ChannelAsset | None = ctx["source_asset"]
    thumbnail_asset: ChannelAsset | None = ctx["thumbnail_asset"]
    metadata = ctx["metadata"]
    source_rel_path: str = ctx["source_rel_path"]
    source_sha256: str = ctx["source_sha256"]
    source_size_bytes: int = ctx["source_size_bytes"]
    source_mime_type: str = ctx["source_mime_type"]
    links: list[PipelineLink] = ctx["links"]

    upload_key = f"ytup_{uuid4().hex}"
    idempotency_key = payload.idempotency_key or upload_key
    job_key = f"yt-upload-d{deliverable.id}-{upload_key[5:17]}"

    # Keep credentials, resumable session URIs, and absolute filesystem paths out of payload_json.
    job_payload: dict[str, Any] = {
        "deliverable_id": deliverable.id,
        "youtube_channel_id": channel.id,
        "channel_key": channel.channel_key,
        "source_asset_id": source_asset.id if source_asset is not None else None,
        "thumbnail_asset_id": thumbnail_asset.id if thumbnail_asset is not None else None,
        "actor_type": payload.actor_type,
        "actor_name": payload.actor_name,
    }

    try:
        job = ProductionJob(
            production_id=production.id,
            job_key=job_key,
            job_type="upload",
            status="queued",
            max_attempts=payload.max_attempts,
            progress_pct=0,
            payload_json=job_payload,
        )
        db.add(job)
        db.flush()

        upload = YouTubeUpload(
            upload_key=upload_key,
            deliverable_id=deliverable.id,
            production_job_id=job.id,
            youtube_channel_id=channel.id,
            source_asset_id=source_asset.id if source_asset is not None else None,
            thumbnail_asset_id=thumbnail_asset.id if thumbnail_asset is not None else None,
            source_file_path=source_rel_path,
            source_sha256=source_sha256,
            source_size_bytes=source_size_bytes,
            source_mime_type=source_mime_type,
            title=metadata.title,
            description=metadata.description,
            tags_json=list(metadata.tags),
            category_id=metadata.category_id,
            privacy_status=metadata.privacy_status,
            self_declared_made_for_kids=bool(metadata.self_declared_made_for_kids),
            publish_at=payload.publish_at,
            default_language=metadata.default_language,
            status="queued",
            bytes_uploaded=0,
            total_bytes=source_size_bytes,
            progress_pct=0,
            thumbnail_status="pending" if thumbnail_asset is not None else "none",
            idempotency_key=idempotency_key,
            retry_count=0,
        )
        db.add(upload)
        db.flush()

        _append_workflow_activity_for_links(
            db,
            links=links,
            event_type="youtube_upload_queued",
            actor_type=payload.actor_type,
            actor_name=payload.actor_name,
            message=(
                f"Queued YouTube upload {upload.id} (job '{job.job_key}') for deliverable {deliverable.id} "
                f"on channel '{channel.channel_key}' ({metadata.privacy_status})."
            ),
        )
        db.commit()
        db.refresh(upload)
        db.refresh(job)
    except IntegrityError as exc:
        db.rollback()
        if payload.idempotency_key is not None:
            raced = db.execute(
                select(YouTubeUpload).where(YouTubeUpload.idempotency_key == payload.idempotency_key)
            ).scalar_one_or_none()
            if raced is not None and _idempotency_matches(
                raced,
                deliverable_id=deliverable.id,
                channel_id=channel.id,
                title=payload.title,
                description=payload.description,
                privacy_status=payload.privacy_status,
                publish_at=payload.publish_at,
                source_asset_id=payload.source_asset_id,
            ):
                has_sess = _load_has_resumable_session_map(db, [raced.id]).get(raced.id, False)
                raced_job = db.get(ProductionJob, raced.production_job_id) if raced.production_job_id else None
                return (
                    {
                        "upload": _serialize_upload(
                            raced,
                            channel_key=channel.channel_key,
                            has_resumable_session=has_sess,
                            settings=settings,
                        ),
                        "job_id": raced_job.id if raced_job else None,
                        "job_key": raced_job.job_key if raced_job else None,
                        "job_status": raced_job.status if raced_job else None,
                        "queued": False,
                    },
                    False,
                )
        raise PipelineConflictError(
            f"An active YouTube upload or duplicate upload key already exists for deliverable {deliverable.id}."
        ) from exc
    except Exception:
        db.rollback()
        raise

    return (
        {
            "upload": _serialize_upload(
                upload,
                channel_key=channel.channel_key,
                has_resumable_session=False,
                settings=settings,
            ),
            "job_id": job.id,
            "job_key": job.job_key,
            "job_status": job.status,
            "queued": True,
        },
        True,
    )


def get_youtube_upload(
    db: Session,
    upload_id: int,
    *,
    settings: Settings | None = None,
) -> dict[str, Any]:
    """Return safe status and attempt history for a single YouTubeUpload."""
    upload = _get_upload_or_404(db, upload_id)
    channel = db.get(YouTubeChannel, upload.youtube_channel_id)
    has_sess = _load_has_resumable_session_map(db, [upload.id]).get(upload.id, False)
    job = db.get(ProductionJob, upload.production_job_id) if upload.production_job_id else None
    attempts: list[dict[str, Any]] = []
    if job is not None:
        attempt_rows = list(
            db.execute(
                select(ProductionJobAttempt)
                .where(ProductionJobAttempt.production_job_id == job.id)
                .order_by(ProductionJobAttempt.attempt_number.asc())
            )
            .scalars()
            .all()
        )
        attempts = [
            {
                "id": att.id,
                "attempt_number": att.attempt_number,
                "status": att.status,
                "error_code": att.error_code,
                "error_message": _sanitize_error_text(att.error_message, settings=settings),
                "duration_ms": att.duration_ms,
                "started_at": att.started_at,
                "finished_at": att.finished_at,
            }
            for att in attempt_rows
        ]
    data = _serialize_upload(
        upload,
        channel_key=channel.channel_key if channel is not None else None,
        has_resumable_session=has_sess,
        settings=settings,
    )
    data.update(
        {
            "job_key": job.job_key if job is not None else None,
            "job_status": job.status if job is not None else None,
            "job_max_attempts": job.max_attempts if job is not None else None,
            "attempts": attempts,
        }
    )
    return data


def list_deliverable_youtube_uploads(
    db: Session,
    deliverable_id: int,
    *,
    settings: Settings | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    """List upload history (active and historical) for a Deliverable."""
    _get_deliverable_or_404(db, deliverable_id)
    total = int(
        db.execute(
            select(func.count())
            .select_from(YouTubeUpload)
            .where(YouTubeUpload.deliverable_id == deliverable_id)
        ).scalar_one()
    )
    rows = list(
        db.execute(
            select(YouTubeUpload)
            .where(YouTubeUpload.deliverable_id == deliverable_id)
            .order_by(YouTubeUpload.created_at.desc(), YouTubeUpload.id.desc())
            .limit(limit)
            .offset(offset)
        )
        .scalars()
        .all()
    )
    channel_ids = {r.youtube_channel_id for r in rows}
    channel_map: dict[int, str] = {}
    if channel_ids:
        channel_map = {
            cid: ckey
            for cid, ckey in db.execute(
                select(YouTubeChannel.id, YouTubeChannel.channel_key).where(
                    YouTubeChannel.id.in_(channel_ids)
                )
            ).all()
        }
    sess_map = _load_has_resumable_session_map(db, [r.id for r in rows])
    items = [
        _serialize_upload(
            row,
            channel_key=channel_map.get(row.youtube_channel_id),
            has_resumable_session=sess_map.get(row.id, False),
            settings=settings,
        )
        for row in rows
    ]
    return {
        "deliverable_id": deliverable_id,
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def retry_youtube_upload(
    db: Session,
    upload_id: int,
    payload: YouTubeUploadActionRequest,
    *,
    settings: Settings,
) -> dict[str, Any]:
    """Requeue an eligible failed YouTubeUpload while preserving immutable snapshot and session."""
    _require_human_actor(payload.actor_type, "retry")
    upload = _get_upload_or_404(db, upload_id)

    if upload.status != "failed":
        raise PipelineConflictError(
            f"YouTube upload {upload.id} is in status '{upload.status}' and cannot be retried (only 'failed')."
        )
    if upload.youtube_video_id is not None:
        raise PipelineConflictError(
            f"YouTube upload {upload.id} already has confirmed video ID '{upload.youtube_video_id}' and cannot be retried as a new upload."
        )
    if not _is_retry_eligible(upload):
        raise PipelineConflictError(
            f"YouTube upload {upload.id} failed with non-retryable error "
            f"'{upload.last_error_code or 'unknown'}' and cannot be retried."
        )

    active = _get_active_upload_for_deliverable(db, upload.deliverable_id)
    if active is not None and active.id != upload.id:
        raise PipelineConflictError(
            f"Deliverable {upload.deliverable_id} already has active YouTube upload {active.id}."
        )

    deliverable = _get_deliverable_or_404(db, upload.deliverable_id)
    channel = db.get(YouTubeChannel, upload.youtube_channel_id)
    ch_ok, ch_code, ch_msg = _evaluate_channel_eligibility(settings, channel)
    if not ch_ok:
        if ch_code in {"publishing_disabled", "missing_youtube_credentials"}:
            raise PipelineServiceUnavailableError(ch_msg or "YouTube publishing unavailable.")
        raise PipelineValidationError(ch_msg or "Channel is not eligible for publishing.")

    links = _find_pipeline_links_for_deliverable(db, deliverable.id, None)
    production = _find_linked_production(db, deliverable, links)
    if production is not None:
        links = _find_pipeline_links_for_deliverable(db, deliverable.id, production.id)

    if deliverable.lifecycle not in ALLOWED_DELIVERABLE_UPLOAD_LIFECYCLES:
        raise PipelineValidationError(
            f"Deliverable {deliverable.id} lifecycle '{deliverable.lifecycle}' is not upload-ready."
        )
    if not deliverable.review_done:
        raise PipelineValidationError(
            f"Deliverable {deliverable.id} has not completed human review approval."
        )
    if production is None or production.status in BLOCKED_PRODUCTION_STATUSES:
        raise PipelineValidationError(
            f"Linked Production for deliverable {deliverable.id} is missing or not ready for upload."
        )
    approval_issues = _collect_approval_blockers(
        db,
        deliverable=deliverable,
        production=production,
        links=links,
    )
    if approval_issues:
        raise PipelineValidationError(" ".join(i["message"] for i in approval_issues))

    # Revalidate source file against the original immutable ledger snapshot before requeuing.
    try:
        resolved_source = _resolve_strict_media_file(
            upload.source_file_path,
            settings,
            allowed_extensions=ALLOWED_UPLOAD_VIDEO_EXTENSIONS,
            error_prefix="source",
        )
    except JobHandlerError as exc:
        raise PipelineValidationError(exc.message) from exc
    current_sha, current_size = compute_file_sha256_and_size(resolved_source)
    if current_size != upload.source_size_bytes or current_sha.lower() != upload.source_sha256.lower():
        raise PipelineValidationError(
            "Source video no longer matches the immutable SHA-256/size snapshot captured at enqueue time."
        )

    now = _utcnow()
    try:
        # Preserve resumable_session_uri, bytes_uploaded, progress_pct, and immutable metadata snapshot.
        upload.status = "queued"
        upload.last_error_code = None
        upload.last_error_message = None
        upload.last_error_retryable = None
        upload.completed_at = None
        upload.updated_at = now

        job: ProductionJob | None = (
            db.get(ProductionJob, upload.production_job_id) if upload.production_job_id else None
        )
        if job is not None:
            attempts_used = int(
                db.execute(
                    select(func.max(ProductionJobAttempt.attempt_number)).where(
                        ProductionJobAttempt.production_job_id == job.id
                    )
                ).scalar()
                or 0
            )
            if attempts_used >= job.max_attempts:
                job.max_attempts = attempts_used + 1
            job.status = "queued"
            job.started_at = None
            job.completed_at = None
            job.last_error = None
            job.progress_pct = upload.progress_pct
            job.updated_at = now
        else:
            job = ProductionJob(
                production_id=production.id,
                job_key=f"yt-upload-d{deliverable.id}-retry-{uuid4().hex[:10]}",
                job_type="upload",
                status="queued",
                max_attempts=3,
                progress_pct=upload.progress_pct,
                payload_json={
                    "deliverable_id": deliverable.id,
                    "youtube_channel_id": upload.youtube_channel_id,
                    "channel_key": channel.channel_key if channel else None,
                    "source_asset_id": upload.source_asset_id,
                    "thumbnail_asset_id": upload.thumbnail_asset_id,
                    "actor_type": payload.actor_type,
                    "actor_name": payload.actor_name,
                },
            )
            db.add(job)
            db.flush()
            upload.production_job_id = job.id

        _append_workflow_activity_for_links(
            db,
            links=links,
            event_type="youtube_upload_retried",
            actor_type=payload.actor_type,
            actor_name=payload.actor_name,
            message=(
                f"Human retry queued for YouTube upload {upload.id} (job '{job.job_key}')."
                + (f" Reason: {payload.reason}" if payload.reason else "")
            ),
        )
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise PipelineConflictError(
            f"Cannot retry upload {upload.id}: another active upload exists for deliverable {deliverable.id}."
        ) from exc
    except Exception:
        db.rollback()
        raise

    return get_youtube_upload(db, upload_id, settings=settings)


def cancel_youtube_upload(
    db: Session,
    upload_id: int,
    payload: YouTubeUploadActionRequest,
    *,
    settings: Settings,
) -> dict[str, Any]:
    """Cancel an in-flight local upload without claiming any remote YouTube video was deleted."""
    _require_human_actor(payload.actor_type, "cancel")
    upload = _get_upload_or_404(db, upload_id)

    if upload.status == "processing" and upload.youtube_video_id is not None:
        raise PipelineConflictError(
            f"YouTube upload {upload.id} already created remote video '{upload.youtube_video_id}' "
            "and is processing on YouTube. Local cancellation cannot delete remote videos."
        )
    if not _is_cancel_eligible(upload):
        raise PipelineConflictError(
            f"YouTube upload {upload.id} is in status '{upload.status}' and cannot be cancelled."
        )

    now = _utcnow()
    links = _find_pipeline_links_for_deliverable(db, upload.deliverable_id, None)
    try:
        upload.status = "cancelled"
        upload.cancelled_at = now
        upload.completed_at = now
        upload.resumable_session_uri = None
        upload.last_error_code = "upload_cancelled"
        upload.last_error_message = _sanitize_error_text(
            payload.reason or "Upload cancelled locally by user.",
            settings=settings,
        )
        upload.last_error_retryable = False
        upload.updated_at = now

        if upload.production_job_id is not None:
            job = db.get(ProductionJob, upload.production_job_id)
            if job is not None and job.status in {"queued", "running"}:
                job.status = "cancelled"
                job.completed_at = now
                job.last_error = upload.last_error_message
                job.updated_at = now

        _append_workflow_activity_for_links(
            db,
            links=links,
            event_type="youtube_upload_cancelled",
            actor_type=payload.actor_type,
            actor_name=payload.actor_name,
            message=(
                f"Cancelled local YouTube upload {upload.id}. No remote YouTube video was deleted."
                + (f" Reason: {payload.reason}" if payload.reason else "")
            ),
        )
        db.commit()
    except Exception:
        db.rollback()
        raise

    channel = db.get(YouTubeChannel, upload.youtube_channel_id)
    return {
        "upload": _serialize_upload(
            upload,
            channel_key=channel.channel_key if channel is not None else None,
            has_resumable_session=False,
            settings=settings,
        ),
        "remote_video_deleted": False,
        "message": "Local upload cancelled. No remote YouTube video was deleted.",
    }
