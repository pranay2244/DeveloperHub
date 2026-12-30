from __future__ import annotations

import threading
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.shared.analytics.models.youtube import (
    YouTubeChannel,
    YouTubeVideoAnalyticsCache,
    YouTubeVideoDailySnapshot,
)
from app.modules.shared.analytics.schemas.youtube import (
    AnalyticsCacheStatus,
    AnalyticsScope,
)
from app.modules.shared.analytics.schemas.youtube_videos import (
    VideoAnalyticsDataStatus,
    YouTubeVideoAnalyticsPageResponse,
    YouTubeVideoAnalyticsResponse,
    YouTubeVideoBatchRefreshResponse,
    YouTubeVideoChannelIdentity,
    YouTubeVideoDailySnapshotResponse,
    YouTubeVideoDeliverableLink,
    YouTubeVideoMetrics,
    YouTubeVideoSnapshotPageResponse,
    YouTubeVideoStatusInfo,
)
from app.modules.shared.analytics.services.analytics_service import (
    _build_client,
    _compute_period_bounds,
    _normalize_utc,
    _sync_channel_row,
)
from app.modules.shared.analytics.services.youtube_client import (
    MAX_VIDEO_ANALYTICS_BATCH_SIZE,
    MAX_VIDEOS_LIST_BATCH_SIZE,
    YouTubeApiError,
    YouTubeAuthError,
    YouTubeConfigError,
    YouTubeQuotaError,
    YouTubeValidationError,
    YouTubeVideoAnalyticsResult,
    YouTubeVideoDetails,
    _chunk_video_ids,
    redact_youtube_secrets,
    validate_video_id,
)

if TYPE_CHECKING:
    from app.modules.gamecut.models.projects import Deliverable
    from app.modules.gamecut.models.publishing import YouTubeUpload

# YouTube Analytics API reporting typically lags 24–72 hours after publication.
REPORTING_DELAY_WINDOW = timedelta(hours=72)

# Upload ledger states with a confirmed remote YouTube video ID.
# Transfer states ('queued', 'uploading', 'failed', 'cancelled') are excluded.
CONFIRMED_UPLOAD_STATUSES: frozenset[str] = frozenset(
    {"processing", "uploaded", "scheduled", "published"}
)

# Per-channel locks serialize video batch refreshes and coalesce concurrent calls.
_VIDEO_LOCKS_GUARD = threading.Lock()
_VIDEO_CHANNEL_LOCKS: dict[int, threading.Lock] = {}


def _get_channel_video_lock(channel_id: int) -> threading.Lock:
    with _VIDEO_LOCKS_GUARD:
        lock = _VIDEO_CHANNEL_LOCKS.get(channel_id)
        if lock is None:
            lock = threading.Lock()
            _VIDEO_CHANNEL_LOCKS[channel_id] = lock
        return lock


@dataclass
class _TrackedVideo:
    video_id: str
    channel: YouTubeChannel
    channel_cfg: dict[str, str] | None
    deliverable: Deliverable | None
    upload: YouTubeUpload | None
    youtube_url: str
    upload_record_status: str | None
    published_at: datetime | None
    is_published: bool
    title_fallback: str | None


def _parse_iso_datetime(value: str | datetime | None) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return _normalize_utc(value)
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return _normalize_utc(parsed)


def _safe_error_text(message: str | None, *, secrets: Sequence[str] = ()) -> str | None:
    if message is None:
        return None
    cleaned = redact_youtube_secrets(message, secrets=secrets, max_length=600)
    return cleaned or None


def _channel_identity(
    channel: YouTubeChannel,
    channel_cfg: dict[str, str] | None,
) -> YouTubeVideoChannelIdentity:
    label = (channel_cfg["label"] if channel_cfg else channel.channel_title) or channel.channel_key
    return YouTubeVideoChannelIdentity(
        channel_key=channel.channel_key,
        label=label,
        service_scope=channel.service_scope,  # type: ignore[arg-type]
        youtube_channel_id=channel.youtube_channel_id,
        channel_title=channel.channel_title,
    )


def _deliverable_link(deliverable: Deliverable | None) -> YouTubeVideoDeliverableLink | None:
    if deliverable is None:
        return None
    return YouTubeVideoDeliverableLink(
        id=deliverable.id,
        project_id=deliverable.project_id,
        title=deliverable.title,
        deliverable_type=deliverable.deliverable_type,
        lifecycle=deliverable.lifecycle,
        published_at=_normalize_utc(deliverable.published_at) if deliverable.published_at else None,
    )


def _is_video_published(
    *,
    upload: YouTubeUpload | None,
    deliverable: Deliverable | None,
    privacy_status: str | None = None,
) -> bool:
    """Determine whether a video is publicly published, letting remote privacy take precedence."""
    if isinstance(privacy_status, str) and privacy_status.strip():
        normalized = privacy_status.strip().lower()
        if normalized == "public":
            return True
        if normalized in ("private", "unlisted"):
            return False

    if upload is not None and isinstance(upload.youtube_privacy_status, str):
        upload_privacy = upload.youtube_privacy_status.strip().lower()
        if upload_privacy == "public":
            return True
        if upload_privacy in ("private", "unlisted"):
            return False

    if upload is not None and upload.status == "published":
        return True
    if deliverable is not None and deliverable.lifecycle == "published":
        return True
    return False


def _evaluate_freshness(
    *,
    has_analytics_rows: bool,
    metrics: dict[str, Any] | None,
    is_published: bool,
    published_at: datetime | None,
    now: datetime,
) -> tuple[bool, VideoAnalyticsDataStatus, bool, str | None]:
    """Classify YouTube Analytics availability and reporting delay without fabricating zeros."""
    delay_likely = False
    if published_at is not None:
        age = _normalize_utc(now) - _normalize_utc(published_at)
        delay_likely = timedelta(0) <= age <= REPORTING_DELAY_WINDOW

    if not has_analytics_rows or metrics is None:
        if delay_likely:
            return (
                False,
                "delayed",
                True,
                "YouTube Analytics reporting typically lags 24–72 hours after publication; "
                "metrics are not yet available.",
            )
        if not is_published:
            return (
                False,
                "unavailable",
                False,
                "Video is not yet confirmed published; Analytics reporting may not be available.",
            )
        return (
            False,
            "unavailable",
            False,
            "No YouTube Analytics rows were returned for this reporting period.",
        )

    core_keys = (
        "views",
        "watch_time_minutes",
        "average_view_duration_seconds",
        "likes",
        "comments",
    )
    missing_core = [k for k in core_keys if metrics.get(k) is None]
    if missing_core:
        note = "Some YouTube Analytics metrics were unavailable for this reporting period."
        if delay_likely:
            note = (
                "Video was published recently; some YouTube Analytics metrics may still be delayed "
                "(24–72 hour reporting lag)."
            )
        return True, "partial", delay_likely, note

    note = (
        "Video was published within the last 72 hours; reported metrics may continue updating."
        if delay_likely
        else None
    )
    return True, "available", delay_likely, note


def _is_video_cache_fresh(
    cache: YouTubeVideoAnalyticsCache | None,
    now: datetime,
    ttl_seconds: int,
) -> bool:
    if cache is None or cache.fetched_at is None:
        return False
    age = (_normalize_utc(now) - _normalize_utc(cache.fetched_at)).total_seconds()
    return age < ttl_seconds


def _build_status_dict(
    details: YouTubeVideoDetails | None,
    *,
    upload: YouTubeUpload | None,
    title_fallback: str | None,
) -> dict[str, Any]:
    if details is not None:
        return {
            "title": details.title or title_fallback,
            "privacy_status": details.privacy_status,
            "upload_status": details.upload_status,
            "processing_status": details.processing_status,
            "rejection_reason": details.rejection_reason,
            "processing_failure_reason": details.processing_failure_reason,
            "published_at": details.published_at,
            "publish_at": details.publish_at,
            "view_count": details.view_count,
            "like_count": details.like_count,
            "comment_count": details.comment_count,
        }
    if upload is not None:
        return {
            "title": title_fallback or upload.title,
            "privacy_status": upload.youtube_privacy_status or upload.privacy_status,
            "upload_status": upload.youtube_upload_status,
            "processing_status": upload.youtube_processing_status,
            "rejection_reason": upload.youtube_rejection_reason,
            "processing_failure_reason": upload.youtube_processing_failure_reason,
            "published_at": (
                _normalize_utc(upload.youtube_published_at).isoformat()
                if upload.youtube_published_at
                else None
            ),
            "publish_at": (
                _normalize_utc(upload.publish_at).isoformat() if upload.publish_at else None
            ),
            "view_count": None,
            "like_count": None,
            "comment_count": None,
        }
    return {
        "title": title_fallback,
        "privacy_status": None,
        "upload_status": None,
        "processing_status": None,
        "rejection_reason": None,
        "processing_failure_reason": None,
        "published_at": None,
        "publish_at": None,
        "view_count": None,
        "like_count": None,
        "comment_count": None,
    }


def _status_info_from_dict(status_dict: dict[str, Any] | None) -> YouTubeVideoStatusInfo | None:
    if not isinstance(status_dict, dict) or not status_dict:
        return None
    return YouTubeVideoStatusInfo(
        title=status_dict.get("title"),
        privacy_status=status_dict.get("privacy_status"),
        upload_status=status_dict.get("upload_status"),
        processing_status=status_dict.get("processing_status"),
        rejection_reason=status_dict.get("rejection_reason"),
        processing_failure_reason=status_dict.get("processing_failure_reason"),
        published_at=_parse_iso_datetime(status_dict.get("published_at")),
        publish_at=status_dict.get("publish_at"),
        view_count=status_dict.get("view_count"),
        like_count=status_dict.get("like_count"),
        comment_count=status_dict.get("comment_count"),
    )


def _sync_configured_channels(
    db: Session,
    settings: Settings,
) -> dict[str, dict[str, str]]:
    configs = {c["channel_key"]: c for c in settings.parsed_youtube_channels}
    for cfg in configs.values():
        _sync_channel_row(db, cfg)
    return configs


def _discover_tracked_videos(
    db: Session,
    settings: Settings,
    *,
    scope: AnalyticsScope = "all",
    channel_key: str | None = None,
    target_video_ids: Sequence[str] | None = None,
) -> list[_TrackedVideo]:
    """Discover confirmed YouTube videos from YouTubeUpload and Deliverable records.

    Deduplicates where multiple upload rows or both upload + deliverable reference the same
    video ID, preferring the most recent confirmed YouTubeUpload and its canonical channel FK.
    """
    from app.modules.gamecut.models.projects import Deliverable
    from app.modules.gamecut.models.publishing import YouTubeUpload

    configs = _sync_configured_channels(db, settings)
    channels_by_id = {
        ch.id: ch for ch in db.execute(select(YouTubeChannel)).scalars().all()
    }
    target_set: set[str] | None = None
    if target_video_ids is not None:
        target_set = set()
        for raw in target_video_ids:
            try:
                target_set.add(validate_video_id(raw))
            except YouTubeValidationError:
                continue

    tracked_by_key: dict[tuple[int, str], _TrackedVideo] = {}
    seen_video_ids: set[str] = set()

    # 1) Confirmed YouTubeUpload records (newest first so latest row wins on duplicates).
    upload_stmt = (
        select(YouTubeUpload)
        .where(
            YouTubeUpload.youtube_video_id.is_not(None),
            YouTubeUpload.status.in_(tuple(CONFIRMED_UPLOAD_STATUSES)),
        )
        .order_by(YouTubeUpload.created_at.desc(), YouTubeUpload.id.desc())
    )
    uploads = list(db.execute(upload_stmt).scalars().all())

    deliverable_ids = {u.deliverable_id for u in uploads if u.deliverable_id is not None}
    deliverables_by_id: dict[int, Deliverable] = {}
    if deliverable_ids:
        for d in db.execute(
            select(Deliverable).where(Deliverable.id.in_(deliverable_ids))
        ).scalars():
            deliverables_by_id[d.id] = d

    for upload in uploads:
        raw_vid = (upload.youtube_video_id or "").strip()
        try:
            vid = validate_video_id(raw_vid)
        except YouTubeValidationError:
            continue
        # Mark every confirmed upload video ID as owned before filtering by scope/channel_key
        # so Pass 2 (Deliverable.external_video_id) can never reassign it to another channel.
        seen_video_ids.add(vid)
        if target_set is not None and vid not in target_set:
            continue
        ch = channels_by_id.get(upload.youtube_channel_id)
        if ch is None:
            continue
        if scope != "all" and ch.service_scope != scope:
            continue
        if channel_key is not None and ch.channel_key != channel_key:
            continue

        dedup_key = (ch.id, vid)
        if dedup_key in tracked_by_key:
            continue

        deliv = deliverables_by_id.get(upload.deliverable_id)
        published_at = _parse_iso_datetime(upload.youtube_published_at) or (
            _parse_iso_datetime(deliv.published_at) if deliv else None
        )
        tracked_by_key[dedup_key] = _TrackedVideo(
            video_id=vid,
            channel=ch,
            channel_cfg=configs.get(ch.channel_key),
            deliverable=deliv,
            upload=upload,
            youtube_url=upload.youtube_url or f"https://www.youtube.com/watch?v={vid}",
            upload_record_status=upload.status,
            published_at=published_at,
            is_published=_is_video_published(upload=upload, deliverable=deliv),
            title_fallback=upload.title or (deliv.title if deliv else None),
        )

    # 2) Deliverables carrying external_video_id without a YouTubeUpload ledger match.
    deliv_stmt = select(Deliverable).where(
        Deliverable.external_video_id.is_not(None),
        Deliverable.platform == "youtube",
    )
    extra_deliverables = list(db.execute(deliv_stmt).scalars().all())
    if extra_deliverables:
        existing_cache_channels: dict[str, int] = {}
        ext_ids = {
            (d.external_video_id or "").strip()
            for d in extra_deliverables
            if (d.external_video_id or "").strip()
        }
        if ext_ids:
            for row in db.execute(
                select(YouTubeVideoAnalyticsCache.video_id, YouTubeVideoAnalyticsCache.channel_id)
                .where(YouTubeVideoAnalyticsCache.video_id.in_(ext_ids))
                .order_by(YouTubeVideoAnalyticsCache.updated_at.desc())
            ).all():
                existing_cache_channels.setdefault(row[0], row[1])

        gamecut_channels = [c for c in channels_by_id.values() if c.service_scope == "gamecut"]

        for deliv in extra_deliverables:
            raw_vid = (deliv.external_video_id or "").strip()
            try:
                vid = validate_video_id(raw_vid)
            except YouTubeValidationError:
                continue
            if target_set is not None and vid not in target_set:
                continue
            if vid in seen_video_ids:
                continue

            ch: YouTubeChannel | None = None
            cached_ch_id = existing_cache_channels.get(vid)
            if cached_ch_id is not None and cached_ch_id in channels_by_id:
                ch = channels_by_id[cached_ch_id]
            elif len(gamecut_channels) == 1:
                ch = gamecut_channels[0]

            if ch is None:
                # Ambiguous channel ownership across multiple channels: never guess.
                continue
            if scope != "all" and ch.service_scope != scope:
                continue
            if channel_key is not None and ch.channel_key != channel_key:
                continue

            dedup_key = (ch.id, vid)
            if dedup_key in tracked_by_key:
                continue

            published_at = _parse_iso_datetime(deliv.published_at)
            tracked_by_key[dedup_key] = _TrackedVideo(
                video_id=vid,
                channel=ch,
                channel_cfg=configs.get(ch.channel_key),
                deliverable=deliv,
                upload=None,
                youtube_url=deliv.external_url or f"https://www.youtube.com/watch?v={vid}",
                upload_record_status=None,
                published_at=published_at,
                is_published=_is_video_published(upload=None, deliverable=deliv),
                title_fallback=deliv.title,
            )
            seen_video_ids.add(vid)

    # Sort deterministically: most recently published first, then video_id ascending.
    def _sort_key(item: _TrackedVideo) -> tuple[int, float, str]:
        if item.published_at is not None:
            return (0, -_normalize_utc(item.published_at).timestamp(), item.video_id)
        if item.upload is not None and item.upload.created_at is not None:
            return (1, -_normalize_utc(item.upload.created_at).timestamp(), item.video_id)
        return (2, 0.0, item.video_id)

    return sorted(tracked_by_key.values(), key=_sort_key)


def _video_cache_to_response(
    item: _TrackedVideo,
    cache: YouTubeVideoAnalyticsCache,
    *,
    ttl_seconds: int,
    cache_status: AnalyticsCacheStatus,
    is_stale: bool,
    now: datetime,
    error_code: str | None = None,
    error_message: str | None = None,
) -> YouTubeVideoAnalyticsResponse:
    fetched_utc = _normalize_utc(cache.fetched_at) if cache.fetched_at else None
    updated_utc = _normalize_utc(cache.updated_at) if cache.updated_at else fetched_utc
    next_refresh = (
        fetched_utc + timedelta(seconds=ttl_seconds) if fetched_utc is not None else None
    )
    metrics_dict = cache.metrics_json if isinstance(cache.metrics_json, dict) else {}
    status_dict = cache.status_json if isinstance(cache.status_json, dict) else {}
    status_info = _status_info_from_dict(status_dict)

    resolved_published_at = (
        _normalize_utc(cache.published_at)
        if cache.published_at
        else (status_info.published_at if status_info else item.published_at)
    )
    resolved_privacy = cache.privacy_status or (status_info.privacy_status if status_info else None)
    is_pub = _is_video_published(
        upload=item.upload,
        deliverable=item.deliverable,
        privacy_status=resolved_privacy,
    )
    analytics_available, data_status, delay_likely, freshness_note = _evaluate_freshness(
        has_analytics_rows=cache.analytics_available,
        metrics=metrics_dict if cache.analytics_available else None,
        is_published=is_pub,
        published_at=resolved_published_at,
        now=now,
    )
    if cache.fetched_at is None:
        analytics_available = False
        data_status = "unavailable"
        freshness_note = freshness_note or "Video analytics have not yet been fetched."

    return YouTubeVideoAnalyticsResponse(
        video_id=item.video_id,
        youtube_url=cache.youtube_url or item.youtube_url,
        deliverable=_deliverable_link(item.deliverable),
        channel=_channel_identity(item.channel, item.channel_cfg),
        upload_record_status=item.upload_record_status,
        is_published=is_pub,
        period_days=cache.period_days,
        period_start=cache.period_start,
        period_end=cache.period_end,
        cache_status=cache_status,
        is_stale=is_stale,
        analytics_available=analytics_available,
        data_status=data_status,
        data_delay_likely=delay_likely,
        freshness_note=freshness_note,
        fetched_at=fetched_utc,
        last_updated=updated_utc,
        next_refresh_at=next_refresh,
        source=cache.source,
        metrics=YouTubeVideoMetrics.model_validate(metrics_dict) if metrics_dict else None,
        video_status=status_info,
        error_code=error_code,
        error_message=_safe_error_text(error_message),
    )


def _unavailable_response(
    item: _TrackedVideo,
    *,
    period_days: int,
    period_start: str,
    period_end: str,
    now: datetime,
    error_code: str,
    error_message: str,
) -> YouTubeVideoAnalyticsResponse:
    _, data_status, delay_likely, note = _evaluate_freshness(
        has_analytics_rows=False,
        metrics=None,
        is_published=item.is_published,
        published_at=item.published_at,
        now=now,
    )
    fallback_status = _build_status_dict(
        None,
        upload=item.upload,
        title_fallback=item.title_fallback,
    )
    return YouTubeVideoAnalyticsResponse(
        video_id=item.video_id,
        youtube_url=item.youtube_url,
        deliverable=_deliverable_link(item.deliverable),
        channel=_channel_identity(item.channel, item.channel_cfg),
        upload_record_status=item.upload_record_status,
        is_published=item.is_published,
        period_days=period_days,
        period_start=period_start,
        period_end=period_end,
        cache_status="unavailable",
        is_stale=False,
        analytics_available=False,
        data_status=data_status,
        data_delay_likely=delay_likely,
        freshness_note=note,
        fetched_at=None,
        last_updated=None,
        next_refresh_at=None,
        metrics=None,
        video_status=_status_info_from_dict(fallback_status),
        error_code=error_code,
        error_message=_safe_error_text(error_message),
    )


def _upsert_daily_snapshots(
    db: Session,
    *,
    channel_id: int,
    video_id: str,
    result: YouTubeVideoAnalyticsResult,
    fetched_at: datetime,
) -> None:
    if not result.daily_series:
        return
    dates = [pt.report_date for pt in result.daily_series]
    existing_rows = {
        row.report_date: row
        for row in db.execute(
            select(YouTubeVideoDailySnapshot).where(
                YouTubeVideoDailySnapshot.channel_id == channel_id,
                YouTubeVideoDailySnapshot.video_id == video_id,
                YouTubeVideoDailySnapshot.report_date.in_(dates),
            )
        ).scalars()
    }
    for pt in result.daily_series:
        metrics_payload = pt.to_dict()
        existing = existing_rows.get(pt.report_date)
        if existing is None:
            db.add(
                YouTubeVideoDailySnapshot(
                    channel_id=channel_id,
                    video_id=video_id,
                    report_date=pt.report_date,
                    views=pt.views,
                    watch_time_minutes=pt.watch_time_minutes,
                    average_view_duration_seconds=pt.average_view_duration_seconds,
                    likes=pt.likes,
                    comments=pt.comments,
                    subscribers_gained=pt.subscribers_gained,
                    subscribers_lost=pt.subscribers_lost,
                    metrics_json=metrics_payload,
                    fetched_at=fetched_at,
                    updated_at=fetched_at,
                )
            )
        else:
            existing.views = pt.views
            existing.watch_time_minutes = pt.watch_time_minutes
            existing.average_view_duration_seconds = pt.average_view_duration_seconds
            existing.likes = pt.likes
            existing.comments = pt.comments
            existing.subscribers_gained = pt.subscribers_gained
            existing.subscribers_lost = pt.subscribers_lost
            existing.metrics_json = metrics_payload
            existing.fetched_at = fetched_at
            existing.updated_at = fetched_at


def _sync_channel_videos(
    db: Session,
    settings: Settings,
    *,
    channel: YouTubeChannel,
    channel_cfg: dict[str, str] | None,
    items: list[_TrackedVideo],
    period_days: int,
    force_refresh: bool,
    include_daily: bool,
    client_factory: Callable[[Settings], Any] | None = None,
    now_fn: Callable[[], datetime] | None = None,
) -> dict[str, YouTubeVideoAnalyticsResponse]:
    clock = now_fn or (lambda: datetime.now(timezone.utc))
    ttl_seconds = settings.youtube_analytics_cache_ttl_seconds
    request_started_at = _normalize_utc(clock())
    period_start, period_end = _compute_period_bounds(request_started_at, period_days)

    video_ids = [item.video_id for item in items]
    existing_caches: dict[str, YouTubeVideoAnalyticsCache] = {
        row.video_id: row
        for row in db.execute(
            select(YouTubeVideoAnalyticsCache).where(
                YouTubeVideoAnalyticsCache.channel_id == channel.id,
                YouTubeVideoAnalyticsCache.period_days == period_days,
                YouTubeVideoAnalyticsCache.video_id.in_(video_ids),
            )
        ).scalars()
    }

    responses: dict[str, YouTubeVideoAnalyticsResponse] = {}
    to_fetch: list[_TrackedVideo] = []
    for item in items:
        cache = existing_caches.get(item.video_id)
        if not force_refresh and _is_video_cache_fresh(cache, request_started_at, ttl_seconds):
            assert cache is not None
            responses[item.video_id] = _video_cache_to_response(
                item,
                cache,
                ttl_seconds=ttl_seconds,
                cache_status="fresh",
                is_stale=False,
                now=request_started_at,
            )
        else:
            to_fetch.append(item)

    if not to_fetch:
        return responses

    lock = _get_channel_video_lock(channel.id)
    with lock:
        db.expire_all()
        current_now = _normalize_utc(clock())
        period_start, period_end = _compute_period_bounds(current_now, period_days)
        pending_ids = [it.video_id for it in to_fetch]
        latest_caches: dict[str, YouTubeVideoAnalyticsCache] = {
            row.video_id: row
            for row in db.execute(
                select(YouTubeVideoAnalyticsCache).where(
                    YouTubeVideoAnalyticsCache.channel_id == channel.id,
                    YouTubeVideoAnalyticsCache.period_days == period_days,
                    YouTubeVideoAnalyticsCache.video_id.in_(pending_ids),
                )
            ).scalars()
        }

        still_needed: list[_TrackedVideo] = []
        for item in to_fetch:
            latest = latest_caches.get(item.video_id)
            if latest is not None and latest.fetched_at is not None:
                latest_fetched = _normalize_utc(latest.fetched_at)
                if not force_refresh and _is_video_cache_fresh(latest, current_now, ttl_seconds):
                    responses[item.video_id] = _video_cache_to_response(
                        item,
                        latest,
                        ttl_seconds=ttl_seconds,
                        cache_status="fresh",
                        is_stale=False,
                        now=current_now,
                    )
                    continue
                if force_refresh and latest_fetched >= request_started_at:
                    responses[item.video_id] = _video_cache_to_response(
                        item,
                        latest,
                        ttl_seconds=ttl_seconds,
                        cache_status="refreshed",
                        is_stale=False,
                        now=current_now,
                    )
                    continue
            still_needed.append(item)

        if not still_needed:
            return responses

        refresh_token = channel_cfg.get("refresh_token", "") if channel_cfg else ""
        secrets = (
            settings.youtube_oauth_client_secret,
            refresh_token,
        )

        status_by_id: dict[str, YouTubeVideoDetails] = {}
        analytics_by_id: dict[str, YouTubeVideoAnalyticsResult] = {}
        status_warning_code: str | None = None
        status_warning_message: str | None = None

        try:
            if not settings.youtube_credentials_configured:
                raise YouTubeConfigError(
                    "YouTube OAuth client credentials are not configured on the backend.",
                    code="not_configured",
                )
            if not refresh_token:
                raise YouTubeConfigError(
                    f"No OAuth refresh token is configured for channel '{channel.channel_key}'.",
                    code="missing_credentials",
                )

            factory = client_factory or _build_client
            client = factory(settings)
            needed_ids = [it.video_id for it in still_needed]

            # 1) Fetch live video status/statistics in bounded batches via videos.list.
            if hasattr(client, "get_videos_status"):
                for chunk in _chunk_video_ids(needed_ids, MAX_VIDEOS_LIST_BATCH_SIZE):
                    try:
                        details_list = client.get_videos_status(
                            video_ids=chunk,
                            refresh_token=refresh_token,
                        )
                        for detail in details_list:
                            status_by_id[detail.video_id] = detail
                    except (YouTubeAuthError, YouTubeQuotaError):
                        raise
                    except YouTubeApiError as exc:
                        # Continue to Analytics API if video read scope is absent or transiently fails.
                        status_warning_code = exc.code
                        status_warning_message = _safe_error_text(exc.message, secrets=secrets)

            # 2) Fetch Analytics API v2 per-video metrics (and optional daily trend) in batches.
            batch_result = client.fetch_video_analytics_batch(
                channel_key=channel.channel_key,
                channel_id=(
                    (channel_cfg.get("channel_id") if channel_cfg else "")
                    or (channel.youtube_channel_id or "")
                ),
                video_ids=needed_ids,
                refresh_token=refresh_token,
                period_start=period_start,
                period_end=period_end,
                include_daily=include_daily,
                batch_size=MAX_VIDEO_ANALYTICS_BATCH_SIZE,
            )
            analytics_by_id = batch_result.videos
            daily_err_code = batch_result.daily_error_code
            daily_err_message = _safe_error_text(batch_result.daily_error_message, secrets=secrets)
        except YouTubeApiError as exc:
            safe_msg = _safe_error_text(exc.message, secrets=secrets) or "YouTube API error."
            for item in still_needed:
                latest = latest_caches.get(item.video_id)
                if latest is not None and latest.fetched_at is not None:
                    latest.last_attempt_at = current_now
                    latest.last_error_code = exc.code
                    latest.last_error_message = safe_msg
                    db.add(latest)
                    responses[item.video_id] = _video_cache_to_response(
                        item,
                        latest,
                        ttl_seconds=ttl_seconds,
                        cache_status="stale",
                        is_stale=True,
                        now=current_now,
                        error_code=exc.code,
                        error_message=safe_msg,
                    )
                else:
                    responses[item.video_id] = _unavailable_response(
                        item,
                        period_days=period_days,
                        period_start=period_start,
                        period_end=period_end,
                        now=current_now,
                        error_code=exc.code,
                        error_message=safe_msg,
                    )
            db.commit()
            return responses

        fetched_at = _normalize_utc(clock())
        partial_err_code = daily_err_code or status_warning_code
        partial_err_msg = daily_err_message or status_warning_message

        for item in still_needed:
            details = status_by_id.get(item.video_id)
            vid_result = analytics_by_id.get(item.video_id)
            has_rows = vid_result.has_analytics_rows if vid_result else False
            metrics_dict = vid_result.metrics if vid_result else {}
            status_dict = _build_status_dict(
                details,
                upload=item.upload,
                title_fallback=item.title_fallback,
            )
            published_at = (
                _parse_iso_datetime(details.published_at) if details else None
            ) or item.published_at
            privacy = status_dict.get("privacy_status")
            is_pub = _is_video_published(
                upload=item.upload,
                deliverable=item.deliverable,
                privacy_status=privacy,
            )
            analytics_available, data_status, _delay, _note = _evaluate_freshness(
                has_analytics_rows=has_rows,
                metrics=metrics_dict if has_rows else None,
                is_published=is_pub,
                published_at=published_at,
                now=fetched_at,
            )

            cache_row = latest_caches.get(item.video_id)
            if cache_row is None:
                cache_row = YouTubeVideoAnalyticsCache(
                    channel_id=channel.id,
                    video_id=item.video_id,
                    period_days=period_days,
                    period_start=period_start,
                    period_end=period_end,
                    youtube_url=(details.youtube_url if details else item.youtube_url),
                    video_title=status_dict.get("title"),
                    privacy_status=privacy,
                    upload_status=status_dict.get("upload_status"),
                    processing_status=status_dict.get("processing_status"),
                    published_at=published_at,
                    source="youtube_api",
                    analytics_available=analytics_available,
                    data_status=data_status,
                    metrics_json=metrics_dict,
                    status_json=status_dict,
                    last_error_code=partial_err_code,
                    last_error_message=partial_err_msg,
                    last_attempt_at=fetched_at,
                    fetched_at=fetched_at,
                    updated_at=fetched_at,
                )
                db.add(cache_row)
            else:
                cache_row.period_start = period_start
                cache_row.period_end = period_end
                cache_row.youtube_url = details.youtube_url if details else item.youtube_url
                cache_row.video_title = status_dict.get("title")
                cache_row.privacy_status = privacy
                cache_row.upload_status = status_dict.get("upload_status")
                cache_row.processing_status = status_dict.get("processing_status")
                cache_row.published_at = published_at
                cache_row.source = "youtube_api"
                cache_row.analytics_available = analytics_available
                cache_row.data_status = data_status
                cache_row.metrics_json = metrics_dict
                cache_row.status_json = status_dict
                cache_row.last_error_code = partial_err_code
                cache_row.last_error_message = partial_err_msg
                cache_row.last_attempt_at = fetched_at
                cache_row.fetched_at = fetched_at
                cache_row.updated_at = fetched_at

            if vid_result is not None and include_daily:
                _upsert_daily_snapshots(
                    db,
                    channel_id=channel.id,
                    video_id=item.video_id,
                    result=vid_result,
                    fetched_at=fetched_at,
                )

            if item.upload is not None:
                from app.modules.gamecut.models.publishing import YouTubeUpload

                upload_row = db.get(YouTubeUpload, item.upload.id)
                if upload_row is not None:
                    upload_row.last_youtube_synced_at = fetched_at

            db.flush()
            responses[item.video_id] = _video_cache_to_response(
                item,
                cache_row,
                ttl_seconds=ttl_seconds,
                cache_status="refreshed",
                is_stale=False,
                now=fetched_at,
                error_code=partial_err_code,
                error_message=partial_err_msg,
            )

        db.commit()
        return responses


def _sync_tracked_items(
    db: Session,
    settings: Settings,
    items: list[_TrackedVideo],
    *,
    period_days: int,
    force_refresh: bool,
    include_daily: bool = True,
    client_factory: Callable[[Settings], Any] | None = None,
    now_fn: Callable[[], datetime] | None = None,
) -> list[YouTubeVideoAnalyticsResponse]:
    if not items:
        return []
    grouped: dict[int, list[_TrackedVideo]] = {}
    for item in items:
        grouped.setdefault(item.channel.id, []).append(item)

    results_by_key: dict[tuple[int, str], YouTubeVideoAnalyticsResponse] = {}
    for ch_id, group_items in grouped.items():
        first = group_items[0]
        ch_results = _sync_channel_videos(
            db,
            settings,
            channel=first.channel,
            channel_cfg=first.channel_cfg,
            items=group_items,
            period_days=period_days,
            force_refresh=force_refresh,
            include_daily=include_daily,
            client_factory=client_factory,
            now_fn=now_fn,
        )
        for vid, resp in ch_results.items():
            results_by_key[(ch_id, vid)] = resp

    return [results_by_key[(it.channel.id, it.video_id)] for it in items]


def list_video_analytics(
    db: Session,
    settings: Settings,
    *,
    scope: AnalyticsScope = "all",
    channel_key: str | None = None,
    period_days: int = 28,
    published_after: date | None = None,
    published_before: date | None = None,
    published_only: bool = False,
    limit: int = 25,
    offset: int = 0,
    force_refresh: bool = False,
    include_daily: bool = True,
    client_factory: Callable[[Settings], Any] | None = None,
    now_fn: Callable[[], datetime] | None = None,
) -> YouTubeVideoAnalyticsPageResponse:
    items = _discover_tracked_videos(
        db,
        settings,
        scope=scope,
        channel_key=channel_key,
    )

    filtered: list[_TrackedVideo] = []
    for it in items:
        if published_only and not it.is_published:
            continue
        if published_after is not None or published_before is not None:
            if it.published_at is None:
                continue
            pub_date = _normalize_utc(it.published_at).date()
            if published_after is not None and pub_date < published_after:
                continue
            if published_before is not None and pub_date > published_before:
                continue
        filtered.append(it)

    total = len(filtered)
    page_items = filtered[offset : offset + limit]
    responses = _sync_tracked_items(
        db,
        settings,
        page_items,
        period_days=period_days,
        force_refresh=force_refresh,
        include_daily=include_daily,
        client_factory=client_factory,
        now_fn=now_fn,
    )
    return YouTubeVideoAnalyticsPageResponse(
        items=responses,
        total=total,
        limit=limit,
        offset=offset,
        period_days=period_days,
        cache_ttl_seconds=settings.youtube_analytics_cache_ttl_seconds,
        scope=scope,
        channel_key=channel_key,
    )


def get_video_analytics(
    db: Session,
    settings: Settings,
    video_id: str,
    *,
    channel_key: str | None = None,
    period_days: int = 28,
    force_refresh: bool = False,
    include_daily: bool = True,
    client_factory: Callable[[Settings], Any] | None = None,
    now_fn: Callable[[], datetime] | None = None,
) -> YouTubeVideoAnalyticsResponse | None:
    cleaned_id = validate_video_id(video_id)
    matches = _discover_tracked_videos(
        db,
        settings,
        channel_key=channel_key,
        target_video_ids=[cleaned_id],
    )
    if not matches:
        return None
    responses = _sync_tracked_items(
        db,
        settings,
        [matches[0]],
        period_days=period_days,
        force_refresh=force_refresh,
        include_daily=include_daily,
        client_factory=client_factory,
        now_fn=now_fn,
    )
    return responses[0] if responses else None


def refresh_video_analytics_batch(
    db: Session,
    settings: Settings,
    *,
    video_ids: Sequence[str] | None = None,
    channel_key: str | None = None,
    scope: AnalyticsScope = "all",
    period_days: int = 28,
    include_daily: bool = True,
    max_videos: int = 50,
    client_factory: Callable[[Settings], Any] | None = None,
    now_fn: Callable[[], datetime] | None = None,
) -> YouTubeVideoBatchRefreshResponse:
    items = _discover_tracked_videos(
        db,
        settings,
        scope=scope,
        channel_key=channel_key,
        target_video_ids=video_ids,
    )
    bounded = items[:max_videos]
    responses = _sync_tracked_items(
        db,
        settings,
        bounded,
        period_days=period_days,
        force_refresh=True,
        include_daily=include_daily,
        client_factory=client_factory,
        now_fn=now_fn,
    )
    refreshed_count = sum(1 for r in responses if r.cache_status == "refreshed")
    stale_count = sum(1 for r in responses if r.cache_status == "stale")
    unavailable_count = sum(1 for r in responses if r.cache_status == "unavailable")
    return YouTubeVideoBatchRefreshResponse(
        period_days=period_days,
        requested_count=len(bounded),
        refreshed_count=refreshed_count,
        stale_count=stale_count,
        unavailable_count=unavailable_count,
        items=responses,
    )


def list_video_snapshots(
    db: Session,
    video_id: str,
    *,
    channel_key: str | None = None,
    start_date: date | None = None,
    end_date: date | None = None,
    limit: int = 90,
    offset: int = 0,
) -> YouTubeVideoSnapshotPageResponse | None:
    cleaned_id = validate_video_id(video_id)
    channel: YouTubeChannel | None = None
    if channel_key is not None:
        channel = db.execute(
            select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key)
        ).scalar_one_or_none()
        if channel is None:
            return None
    else:
        # Resolve channel from latest snapshot, then cache, then upload ledger.
        snap_ch_id = db.execute(
            select(YouTubeVideoDailySnapshot.channel_id)
            .where(YouTubeVideoDailySnapshot.video_id == cleaned_id)
            .order_by(YouTubeVideoDailySnapshot.updated_at.desc())
            .limit(1)
        ).scalar_one_or_none()
        if snap_ch_id is not None:
            channel = db.get(YouTubeChannel, snap_ch_id)
        if channel is None:
            cache_ch_id = db.execute(
                select(YouTubeVideoAnalyticsCache.channel_id)
                .where(YouTubeVideoAnalyticsCache.video_id == cleaned_id)
                .order_by(YouTubeVideoAnalyticsCache.updated_at.desc())
                .limit(1)
            ).scalar_one_or_none()
            if cache_ch_id is not None:
                channel = db.get(YouTubeChannel, cache_ch_id)
        if channel is None:
            from app.modules.gamecut.models.publishing import YouTubeUpload

            upload_ch_id = db.execute(
                select(YouTubeUpload.youtube_channel_id)
                .where(
                    YouTubeUpload.youtube_video_id == cleaned_id,
                    YouTubeUpload.status.in_(tuple(CONFIRMED_UPLOAD_STATUSES)),
                )
                .order_by(YouTubeUpload.created_at.desc())
                .limit(1)
            ).scalar_one_or_none()
            if upload_ch_id is not None:
                channel = db.get(YouTubeChannel, upload_ch_id)
        if channel is None:
            return None

    filters = [
        YouTubeVideoDailySnapshot.channel_id == channel.id,
        YouTubeVideoDailySnapshot.video_id == cleaned_id,
    ]
    if start_date is not None:
        filters.append(YouTubeVideoDailySnapshot.report_date >= start_date.isoformat())
    if end_date is not None:
        filters.append(YouTubeVideoDailySnapshot.report_date <= end_date.isoformat())

    total = int(
        db.execute(
            select(func.count(YouTubeVideoDailySnapshot.id)).where(*filters)
        ).scalar_one()
    )
    rows = list(
        db.execute(
            select(YouTubeVideoDailySnapshot)
            .where(*filters)
            .order_by(YouTubeVideoDailySnapshot.report_date.asc())
            .offset(offset)
            .limit(limit)
        ).scalars()
    )
    return YouTubeVideoSnapshotPageResponse(
        video_id=cleaned_id,
        channel_key=channel.channel_key,
        items=[YouTubeVideoDailySnapshotResponse.model_validate(r) for r in rows],
        total=total,
        limit=limit,
        offset=offset,
    )
