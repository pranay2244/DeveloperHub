from __future__ import annotations

import threading
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.modules.shared.analytics.models.youtube import (
    YouTubeAnalyticsCache,
    YouTubeAnalyticsSnapshot,
    YouTubeChannel,
)
from app.modules.shared.analytics.schemas.youtube import (
    AnalyticsCacheStatus,
    AnalyticsScope,
    ChannelServiceScope,
    YouTubeAnalyticsBundleResponse,
    YouTubeAnalyticsStatusResponse,
    YouTubeChannelAnalyticsResponse,
    YouTubeChannelMetrics,
    YouTubeChannelSummaryResponse,
    YouTubeDailyMetricPoint,
    YouTubeSnapshotPageResponse,
    YouTubeSnapshotResponse,
)
from app.modules.shared.analytics.services.youtube_client import (
    GoogleYouTubeApiClient,
    YouTubeApiClient,
    YouTubeApiError,
    YouTubeConfigError,
)

# Serializes channel row creation/sync so concurrent cold-start requests cannot collide.
_CHANNEL_SYNC_LOCK = threading.Lock()

# Per-(channel_key, period_days) locks prevent concurrent requests from triggering duplicate API calls.
_LOCKS_GUARD = threading.Lock()
_SCOPE_LOCKS: dict[tuple[str, int], threading.Lock] = {}


def _get_scope_lock(channel_key: str, period_days: int) -> threading.Lock:
    key = (channel_key, period_days)
    with _LOCKS_GUARD:
        lock = _SCOPE_LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _SCOPE_LOCKS[key] = lock
        return lock


def _normalize_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _compute_period_bounds(now: datetime, period_days: int) -> tuple[str, str]:
    end_date = _normalize_utc(now).date()
    start_date = end_date - timedelta(days=max(1, period_days) - 1)
    return start_date.isoformat(), end_date.isoformat()


def get_missing_prerequisites(settings: Settings) -> list[str]:
    missing: list[str] = []
    if not settings.youtube_oauth_client_id.strip():
        missing.append("YOUTUBE_OAUTH_CLIENT_ID")
    if not settings.youtube_oauth_client_secret.strip():
        missing.append("YOUTUBE_OAUTH_CLIENT_SECRET")
    channels = settings.parsed_youtube_channels
    if not channels:
        missing.append("YOUTUBE_CHANNELS_JSON (at least one channel with a refresh_token)")
    else:
        channels_without_token = [c["channel_key"] for c in channels if not c["refresh_token"]]
        if channels_without_token:
            missing.append(
                f"OAuth refresh_token missing for channel(s): {', '.join(channels_without_token)}"
            )
    return missing


def get_youtube_status(settings: Settings) -> YouTubeAnalyticsStatusResponse:
    missing = get_missing_prerequisites(settings)
    channels = settings.parsed_youtube_channels
    return YouTubeAnalyticsStatusResponse(
        configured=len(missing) == 0,
        credentials_configured=settings.youtube_credentials_configured,
        channels_configured=len(channels),
        cache_ttl_seconds=settings.youtube_analytics_cache_ttl_seconds,
        missing_prerequisites=missing,
    )


def _build_client(settings: Settings) -> YouTubeApiClient:
    return GoogleYouTubeApiClient(
        client_id=settings.youtube_oauth_client_id,
        client_secret=settings.youtube_oauth_client_secret,
        timeout_seconds=settings.youtube_api_timeout_seconds,
    )


def _sync_channel_row(
    db: Session,
    channel_cfg: dict[str, str],
) -> YouTubeChannel:
    channel_key = channel_cfg["channel_key"]
    with _CHANNEL_SYNC_LOCK:
        row = db.execute(
            select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key)
        ).scalar_one_or_none()
        if row is None:
            row = YouTubeChannel(
                channel_key=channel_key,
                service_scope=channel_cfg["service_scope"],
                youtube_channel_id=channel_cfg["channel_id"] or None,
                channel_title=channel_cfg["label"] or None,
            )
            db.add(row)
            try:
                db.commit()
                db.refresh(row)
            except IntegrityError:
                # Re-query by channel_key to tolerate a cross-process create race for this
                # exact channel only; re-raise unrelated conflicts (e.g. duplicate
                # youtube_channel_id on a different channel_key or CHECK violations).
                db.rollback()
                row = db.execute(
                    select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key)
                ).scalar_one_or_none()
                if row is None:
                    raise
        else:
            changed = False
            if row.service_scope != channel_cfg["service_scope"]:
                row.service_scope = channel_cfg["service_scope"]
                changed = True
            if channel_cfg["channel_id"] and not row.youtube_channel_id:
                row.youtube_channel_id = channel_cfg["channel_id"]
                changed = True
            if changed:
                db.commit()
                db.refresh(row)
        return row


def list_youtube_channels(
    db: Session,
    settings: Settings,
    *,
    scope: AnalyticsScope = "all",
) -> list[YouTubeChannelSummaryResponse]:
    configs = {c["channel_key"]: c for c in settings.parsed_youtube_channels}
    for cfg in configs.values():
        _sync_channel_row(db, cfg)

    stmt = select(YouTubeChannel).order_by(YouTubeChannel.channel_key.asc())
    if scope != "all":
        stmt = stmt.where(YouTubeChannel.service_scope == scope)
    rows = list(db.execute(stmt).scalars().all())

    summaries: list[YouTubeChannelSummaryResponse] = []
    for row in rows:
        cfg = configs.get(row.channel_key)
        creds_ready = bool(
            settings.youtube_credentials_configured and cfg and cfg.get("refresh_token")
        )
        summaries.append(
            YouTubeChannelSummaryResponse(
                id=row.id,
                channel_key=row.channel_key,
                label=(cfg["label"] if cfg else row.channel_title) or row.channel_key,
                service_scope=row.service_scope,  # type: ignore[arg-type]
                youtube_channel_id=row.youtube_channel_id,
                channel_title=row.channel_title,
                custom_url=row.custom_url,
                credentials_ready=creds_ready,
                last_fetched_at=row.last_fetched_at,
                last_attempt_at=row.last_attempt_at,
                last_error_code=row.last_error_code,
                last_error_message=row.last_error_message,
            )
        )
    return summaries


def _cache_to_response(
    channel: YouTubeChannel,
    label: str,
    cache: YouTubeAnalyticsCache,
    *,
    ttl_seconds: int,
    cache_status: AnalyticsCacheStatus,
    is_stale: bool,
    error_code: str | None = None,
    error_message: str | None = None,
) -> YouTubeChannelAnalyticsResponse:
    fetched_utc = _normalize_utc(cache.fetched_at)
    next_refresh = fetched_utc + timedelta(seconds=ttl_seconds)
    metrics_dict = cache.metrics_json if isinstance(cache.metrics_json, dict) else {}
    daily_list = cache.daily_series_json if isinstance(cache.daily_series_json, list) else []
    return YouTubeChannelAnalyticsResponse(
        channel_key=channel.channel_key,
        label=label,
        service_scope=channel.service_scope,  # type: ignore[arg-type]
        youtube_channel_id=channel.youtube_channel_id,
        channel_title=channel.channel_title,
        custom_url=channel.custom_url,
        period_days=cache.period_days,
        period_start=cache.period_start,
        period_end=cache.period_end,
        cache_status=cache_status,
        is_stale=is_stale,
        fetched_at=fetched_utc,
        next_refresh_at=next_refresh,
        source=cache.source,
        metrics=YouTubeChannelMetrics.model_validate(metrics_dict),
        daily_series=[YouTubeDailyMetricPoint.model_validate(pt) for pt in daily_list],
        error_code=error_code,
        error_message=error_message,
    )


def _get_cache_row(
    db: Session,
    channel_id: int,
    period_days: int,
) -> YouTubeAnalyticsCache | None:
    return db.execute(
        select(YouTubeAnalyticsCache).where(
            YouTubeAnalyticsCache.channel_id == channel_id,
            YouTubeAnalyticsCache.period_days == period_days,
        )
    ).scalar_one_or_none()


def _is_cache_fresh(cache: YouTubeAnalyticsCache | None, now: datetime, ttl_seconds: int) -> bool:
    if cache is None:
        return False
    age = (_normalize_utc(now) - _normalize_utc(cache.fetched_at)).total_seconds()
    return age < ttl_seconds


def _fetch_channel_with_cache(
    db: Session,
    settings: Settings,
    channel: YouTubeChannel,
    channel_cfg: dict[str, str] | None,
    *,
    period_days: int,
    force_refresh: bool,
    client_factory: Callable[[Settings], YouTubeApiClient] = _build_client,
    now_fn: Callable[[], datetime] | None = None,
) -> YouTubeChannelAnalyticsResponse:
    clock = now_fn or (lambda: datetime.now(timezone.utc))
    ttl_seconds = settings.youtube_analytics_cache_ttl_seconds
    label = (channel_cfg["label"] if channel_cfg else channel.channel_title) or channel.channel_key

    request_started_at = _normalize_utc(clock())
    existing_cache = _get_cache_row(db, channel.id, period_days)
    if not force_refresh and _is_cache_fresh(existing_cache, request_started_at, ttl_seconds):
        assert existing_cache is not None
        return _cache_to_response(
            channel,
            label,
            existing_cache,
            ttl_seconds=ttl_seconds,
            cache_status="fresh",
            is_stale=False,
        )

    lock = _get_scope_lock(channel.channel_key, period_days)
    with lock:
        # Refresh session state so we observe writes made by any concurrent leader before us.
        db.expire_all()
        channel = db.get(YouTubeChannel, channel.id) or channel
        current_now = _normalize_utc(clock())
        latest_cache = _get_cache_row(db, channel.id, period_days)

        # If another caller refreshed while we were waiting on the lock, reuse its result.
        if latest_cache is not None:
            latest_fetched = _normalize_utc(latest_cache.fetched_at)
            if not force_refresh and _is_cache_fresh(latest_cache, current_now, ttl_seconds):
                return _cache_to_response(
                    channel,
                    label,
                    latest_cache,
                    ttl_seconds=ttl_seconds,
                    cache_status="fresh",
                    is_stale=False,
                )
            if force_refresh and latest_fetched >= request_started_at:
                return _cache_to_response(
                    channel,
                    label,
                    latest_cache,
                    ttl_seconds=ttl_seconds,
                    cache_status="refreshed",
                    is_stale=False,
                )

        period_start, period_end = _compute_period_bounds(current_now, period_days)
        try:
            if not settings.youtube_credentials_configured:
                raise YouTubeConfigError(
                    "YouTube OAuth client credentials are not configured on the backend.",
                    code="not_configured",
                )
            if not channel_cfg or not channel_cfg.get("refresh_token"):
                raise YouTubeConfigError(
                    f"No OAuth refresh token is configured for channel '{channel.channel_key}'.",
                    code="missing_credentials",
                )
            client = client_factory(settings)
            result = client.fetch_channel_analytics(
                channel_key=channel.channel_key,
                channel_id=channel_cfg.get("channel_id") or (channel.youtube_channel_id or ""),
                refresh_token=channel_cfg["refresh_token"],
                period_start=period_start,
                period_end=period_end,
            )
        except YouTubeApiError as exc:
            channel.last_attempt_at = current_now
            channel.last_error_code = exc.code
            channel.last_error_message = exc.message
            db.commit()
            db.refresh(channel)

            if latest_cache is not None:
                return _cache_to_response(
                    channel,
                    label,
                    latest_cache,
                    ttl_seconds=ttl_seconds,
                    cache_status="stale",
                    is_stale=True,
                    error_code=exc.code,
                    error_message=exc.message,
                )
            return YouTubeChannelAnalyticsResponse(
                channel_key=channel.channel_key,
                label=label,
                service_scope=channel.service_scope,  # type: ignore[arg-type]
                youtube_channel_id=channel.youtube_channel_id,
                channel_title=channel.channel_title,
                custom_url=channel.custom_url,
                period_days=period_days,
                period_start=period_start,
                period_end=period_end,
                cache_status="unavailable",
                is_stale=False,
                fetched_at=None,
                next_refresh_at=None,
                metrics=None,
                daily_series=[],
                error_code=exc.code,
                error_message=exc.message,
            )

        # Persist successful response to channel, latest cache, and append-only snapshot history.
        fetched_at = _normalize_utc(clock())
        channel.youtube_channel_id = result.youtube_channel_id or channel.youtube_channel_id
        channel.channel_title = result.channel_title or channel.channel_title
        channel.custom_url = result.custom_url or channel.custom_url
        channel.last_fetched_at = fetched_at
        channel.last_attempt_at = fetched_at
        channel.last_error_code = None
        channel.last_error_message = None

        if latest_cache is None:
            latest_cache = YouTubeAnalyticsCache(
                channel_id=channel.id,
                period_days=period_days,
                period_start=result.period_start,
                period_end=result.period_end,
                source="youtube_api",
                metrics_json=result.metrics,
                daily_series_json=result.daily_series,
                fetched_at=fetched_at,
                updated_at=fetched_at,
            )
            db.add(latest_cache)
        else:
            latest_cache.period_start = result.period_start
            latest_cache.period_end = result.period_end
            latest_cache.source = "youtube_api"
            latest_cache.metrics_json = result.metrics
            latest_cache.daily_series_json = result.daily_series
            latest_cache.fetched_at = fetched_at
            latest_cache.updated_at = fetched_at

        snapshot = YouTubeAnalyticsSnapshot(
            channel_id=channel.id,
            period_days=period_days,
            period_start=result.period_start,
            period_end=result.period_end,
            views=result.metrics.get("views"),
            watch_time_minutes=result.metrics.get("watch_time_minutes"),
            average_view_duration_seconds=result.metrics.get("average_view_duration_seconds"),
            subscribers_gained=result.metrics.get("subscribers_gained"),
            subscribers_lost=result.metrics.get("subscribers_lost"),
            net_subscribers=result.metrics.get("net_subscribers"),
            subscriber_count_total=result.metrics.get("subscriber_count_total"),
            video_count_total=result.metrics.get("video_count_total"),
            total_view_count=result.metrics.get("total_view_count"),
            metrics_json=result.metrics,
            fetched_at=fetched_at,
        )
        db.add(snapshot)
        db.commit()
        db.refresh(channel)
        db.refresh(latest_cache)

        return _cache_to_response(
            channel,
            label,
            latest_cache,
            ttl_seconds=ttl_seconds,
            cache_status="refreshed",
            is_stale=False,
        )


def _aggregate_bundle_status(
    channels: list[YouTubeChannelAnalyticsResponse],
) -> tuple[AnalyticsCacheStatus, bool, datetime | None, str | None, str | None]:
    if not channels:
        return "unavailable", False, None, None, None
    statuses = {c.cache_status for c in channels}
    is_stale = any(c.is_stale for c in channels)
    fetched_times = [_normalize_utc(c.fetched_at) for c in channels if c.fetched_at is not None]
    latest_fetched = max(fetched_times) if fetched_times else None
    first_error = next((c for c in channels if c.error_code), None)
    error_code = first_error.error_code if first_error else None
    error_message = first_error.error_message if first_error else None

    if "stale" in statuses:
        return "stale", True, latest_fetched, error_code, error_message
    if "unavailable" in statuses and len(statuses) == 1:
        return "unavailable", False, latest_fetched, error_code, error_message
    if "refreshed" in statuses:
        return "refreshed", False, latest_fetched, error_code, error_message
    return "fresh", False, latest_fetched, error_code, error_message


def get_youtube_analytics_bundle(
    db: Session,
    settings: Settings,
    *,
    scope: AnalyticsScope = "all",
    channel_key: str | None = None,
    period_days: int = 56,
    force_refresh: bool = False,
    client_factory: Callable[[Settings], YouTubeApiClient] = _build_client,
    now_fn: Callable[[], datetime] | None = None,
) -> YouTubeAnalyticsBundleResponse:
    missing = get_missing_prerequisites(settings)
    configs = {c["channel_key"]: c for c in settings.parsed_youtube_channels}
    for cfg in configs.values():
        _sync_channel_row(db, cfg)

    stmt = select(YouTubeChannel).order_by(YouTubeChannel.channel_key.asc())
    if channel_key:
        stmt = stmt.where(YouTubeChannel.channel_key == channel_key.strip())
    elif scope != "all":
        stmt = stmt.where(YouTubeChannel.service_scope == scope)
    rows = list(db.execute(stmt).scalars().all())

    if not rows:
        if channel_key:
            return YouTubeAnalyticsBundleResponse(
                configured=len(missing) == 0,
                scope=scope,
                period_days=period_days,
                cache_ttl_seconds=settings.youtube_analytics_cache_ttl_seconds,
                cache_status="unavailable",
                is_stale=False,
                last_fetched_at=None,
                missing_prerequisites=missing,
                channels=[],
                error_code="channel_not_found",
                error_message=f"YouTube channel '{channel_key}' is not configured.",
            )
        return YouTubeAnalyticsBundleResponse(
            configured=len(missing) == 0,
            scope=scope,
            period_days=period_days,
            cache_ttl_seconds=settings.youtube_analytics_cache_ttl_seconds,
            cache_status="unavailable",
            is_stale=False,
            last_fetched_at=None,
            missing_prerequisites=missing,
            channels=[],
            error_code="not_configured" if missing else "no_channels",
            error_message=(
                "YouTube OAuth credentials and channel configuration are required before live analytics can be fetched."
                if missing
                else f"No YouTube channels are configured for scope '{scope}'."
            ),
        )

    channel_responses = [
        _fetch_channel_with_cache(
            db,
            settings,
            row,
            configs.get(row.channel_key),
            period_days=period_days,
            force_refresh=force_refresh,
            client_factory=client_factory,
            now_fn=now_fn,
        )
        for row in rows
    ]

    bundle_status, is_stale, last_fetched, error_code, error_message = _aggregate_bundle_status(
        channel_responses
    )
    return YouTubeAnalyticsBundleResponse(
        configured=len(missing) == 0,
        scope=scope,
        period_days=period_days,
        cache_ttl_seconds=settings.youtube_analytics_cache_ttl_seconds,
        cache_status=bundle_status,
        is_stale=is_stale,
        last_fetched_at=last_fetched,
        missing_prerequisites=missing,
        channels=channel_responses,
        error_code=error_code,
        error_message=error_message,
    )


def list_channel_snapshots(
    db: Session,
    channel_key: str,
    *,
    period_days: int | None = None,
    limit: int = 30,
    offset: int = 0,
) -> YouTubeSnapshotPageResponse | None:
    channel = db.execute(
        select(YouTubeChannel).where(YouTubeChannel.channel_key == channel_key.strip())
    ).scalar_one_or_none()
    if channel is None:
        return None

    stmt = select(YouTubeAnalyticsSnapshot).where(
        YouTubeAnalyticsSnapshot.channel_id == channel.id
    )
    if period_days is not None:
        stmt = stmt.where(YouTubeAnalyticsSnapshot.period_days == period_days)

    total = int(db.execute(select(func.count()).select_from(stmt.subquery())).scalar_one())
    items = list(
        db.execute(
            stmt.order_by(
                YouTubeAnalyticsSnapshot.fetched_at.desc(),
                YouTubeAnalyticsSnapshot.id.desc(),
            )
            .limit(limit)
            .offset(offset)
        )
        .scalars()
        .all()
    )
    return YouTubeSnapshotPageResponse(
        channel_key=channel.channel_key,
        items=[YouTubeSnapshotResponse.model_validate(item) for item in items],
        total=total,
        limit=limit,
        offset=offset,
    )
