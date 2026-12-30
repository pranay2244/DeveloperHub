from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.shared.analytics.schemas import (
    AnalyticsScope,
    YouTubeAnalyticsBundleResponse,
    YouTubeAnalyticsStatusResponse,
    YouTubeChannelSummaryResponse,
    YouTubeRefreshRequest,
    YouTubeSnapshotPageResponse,
    YouTubeVideoAnalyticsPageResponse,
    YouTubeVideoAnalyticsResponse,
    YouTubeVideoBatchRefreshRequest,
    YouTubeVideoBatchRefreshResponse,
    YouTubeVideoRefreshRequest,
    YouTubeVideoSnapshotPageResponse,
)
from app.modules.shared.analytics.services import (
    get_video_analytics,
    get_youtube_analytics_bundle,
    get_youtube_status,
    list_channel_snapshots,
    list_video_analytics,
    list_video_snapshots,
    list_youtube_channels,
    refresh_video_analytics_batch,
)
from app.modules.shared.analytics.services.youtube_client import YouTubeValidationError

router = APIRouter(prefix="/youtube", tags=["analytics-youtube"])


def _get_app_settings(request: Request) -> Settings:
    state_settings = getattr(request.app.state, "settings", None)
    if isinstance(state_settings, Settings):
        return state_settings
    return get_settings()


@router.get(
    "/status",
    response_model=YouTubeAnalyticsStatusResponse,
    summary="Check YouTube Analytics integration configuration status",
)
def get_status(settings: Settings = Depends(_get_app_settings)) -> YouTubeAnalyticsStatusResponse:
    return get_youtube_status(settings)


@router.get(
    "/channels",
    response_model=list[YouTubeChannelSummaryResponse],
    summary="List configured YouTube channels and cache metadata",
)
def list_channels(
    scope: AnalyticsScope = Query(default="all"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> list[YouTubeChannelSummaryResponse]:
    return list_youtube_channels(db, settings, scope=scope)


@router.get(
    "",
    response_model=YouTubeAnalyticsBundleResponse,
    summary="Fetch cached or live YouTube channel analytics (2-hour TTL)",
)
def get_analytics(
    scope: AnalyticsScope = Query(default="all"),
    channel_key: str | None = Query(default=None, min_length=1, max_length=80),
    period_days: int = Query(default=56, ge=1, le=365),
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> YouTubeAnalyticsBundleResponse:
    return get_youtube_analytics_bundle(
        db,
        settings,
        scope=scope,
        channel_key=channel_key,
        period_days=period_days,
        force_refresh=refresh,
    )


@router.post(
    "/refresh",
    response_model=YouTubeAnalyticsBundleResponse,
    summary="Force a manual refresh of YouTube channel analytics",
)
def refresh_analytics(
    payload: YouTubeRefreshRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> YouTubeAnalyticsBundleResponse:
    return get_youtube_analytics_bundle(
        db,
        settings,
        scope=payload.scope,
        channel_key=payload.channel_key,
        period_days=payload.period_days,
        force_refresh=True,
    )


@router.get(
    "/channels/{channel_key}/snapshots",
    response_model=YouTubeSnapshotPageResponse,
    summary="List persisted historical YouTube analytics snapshots for a channel",
)
def get_channel_snapshots(
    channel_key: str,
    period_days: int | None = Query(default=None, ge=1, le=365),
    limit: int = Query(default=30, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> YouTubeSnapshotPageResponse:
    page = list_channel_snapshots(
        db,
        channel_key,
        period_days=period_days,
        limit=limit,
        offset=offset,
    )
    if page is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"YouTube channel '{channel_key}' not found.",
        )
    return page


@router.get(
    "/videos",
    response_model=YouTubeVideoAnalyticsPageResponse,
    summary="List paginated per-video YouTube analytics linked to confirmed deliverables/uploads",
)
def get_videos_analytics(
    scope: AnalyticsScope = Query(default="all"),
    channel_key: str | None = Query(default=None, min_length=1, max_length=80),
    period_days: int = Query(default=28, ge=1, le=365),
    published_after: date | None = Query(default=None),
    published_before: date | None = Query(default=None),
    published_only: bool = Query(default=False),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> YouTubeVideoAnalyticsPageResponse:
    if (
        published_after is not None
        and published_before is not None
        and published_after > published_before
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="published_after must be on or before published_before.",
        )
    return list_video_analytics(
        db,
        settings,
        scope=scope,
        channel_key=channel_key,
        period_days=period_days,
        published_after=published_after,
        published_before=published_before,
        published_only=published_only,
        limit=limit,
        offset=offset,
        force_refresh=refresh,
    )


@router.post(
    "/videos/refresh",
    response_model=YouTubeVideoBatchRefreshResponse,
    summary="Force a bounded batched refresh of per-video YouTube analytics",
)
def refresh_videos_analytics(
    payload: YouTubeVideoBatchRefreshRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> YouTubeVideoBatchRefreshResponse:
    return refresh_video_analytics_batch(
        db,
        settings,
        video_ids=payload.video_ids,
        channel_key=payload.channel_key,
        scope=payload.scope,
        period_days=payload.period_days,
        include_daily=payload.include_daily,
        max_videos=payload.max_videos,
    )


@router.get(
    "/videos/{video_id}",
    response_model=YouTubeVideoAnalyticsResponse,
    summary="Get cached or refreshed analytics and status for a single YouTube video",
)
def get_single_video_analytics(
    video_id: str,
    channel_key: str | None = Query(default=None, min_length=1, max_length=80),
    period_days: int = Query(default=28, ge=1, le=365),
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> YouTubeVideoAnalyticsResponse:
    try:
        result = get_video_analytics(
            db,
            settings,
            video_id,
            channel_key=channel_key,
            period_days=period_days,
            force_refresh=refresh,
        )
    except YouTubeValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=exc.message,
        ) from exc
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Tracked YouTube video '{video_id}' not found.",
        )
    return result


@router.get(
    "/videos/{video_id}/snapshots",
    response_model=YouTubeVideoSnapshotPageResponse,
    summary="List daily historical analytics snapshots for a single YouTube video",
)
def get_video_snapshots(
    video_id: str,
    channel_key: str | None = Query(default=None, min_length=1, max_length=80),
    start_date: date | None = Query(default=None),
    end_date: date | None = Query(default=None),
    limit: int = Query(default=90, ge=1, le=365),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> YouTubeVideoSnapshotPageResponse:
    if start_date is not None and end_date is not None and start_date > end_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="start_date must be on or before end_date.",
        )
    try:
        page = list_video_snapshots(
            db,
            video_id,
            channel_key=channel_key,
            start_date=start_date,
            end_date=end_date,
            limit=limit,
            offset=offset,
        )
    except YouTubeValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=exc.message,
        ) from exc
    if page is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"YouTube video '{video_id}' not found.",
        )
    return page


@router.post(
    "/videos/{video_id}/refresh",
    response_model=YouTubeVideoAnalyticsResponse,
    summary="Explicitly refresh analytics and status for a single YouTube video",
)
def refresh_single_video_analytics(
    video_id: str,
    payload: YouTubeVideoRefreshRequest | None = None,
    db: Session = Depends(get_db),
    settings: Settings = Depends(_get_app_settings),
) -> YouTubeVideoAnalyticsResponse:
    req = payload or YouTubeVideoRefreshRequest()
    try:
        result = get_video_analytics(
            db,
            settings,
            video_id,
            channel_key=req.channel_key,
            period_days=req.period_days,
            force_refresh=True,
            include_daily=req.include_daily,
        )
    except YouTubeValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=exc.message,
        ) from exc
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Tracked YouTube video '{video_id}' not found.",
        )
    return result

