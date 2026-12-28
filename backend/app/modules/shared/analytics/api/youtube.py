from __future__ import annotations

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
)
from app.modules.shared.analytics.services import (
    get_youtube_analytics_bundle,
    get_youtube_status,
    list_channel_snapshots,
    list_youtube_channels,
)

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
