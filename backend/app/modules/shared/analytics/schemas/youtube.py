from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

AnalyticsScope = Literal["all", "gamecut", "codeacademy"]
ChannelServiceScope = Literal["gamecut", "codeacademy", "shared"]
AnalyticsCacheStatus = Literal["fresh", "refreshed", "stale", "unavailable"]


class AnalyticsOrmSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class YouTubeAnalyticsStatusResponse(BaseModel):
    configured: bool
    credentials_configured: bool
    channels_configured: int
    cache_ttl_seconds: int
    missing_prerequisites: list[str] = Field(default_factory=list)


class YouTubeChannelSummaryResponse(BaseModel):
    id: int | None = None
    channel_key: str
    label: str
    service_scope: ChannelServiceScope
    youtube_channel_id: str | None = None
    channel_title: str | None = None
    custom_url: str | None = None
    credentials_ready: bool
    last_fetched_at: datetime | None = None
    last_attempt_at: datetime | None = None
    last_error_code: str | None = None
    last_error_message: str | None = None


class YouTubeDailyMetricPoint(BaseModel):
    day: str
    views: int | None = None
    watch_time_minutes: float | None = None
    average_view_duration_seconds: float | None = None
    subscribers_gained: int | None = None
    subscribers_lost: int | None = None


class YouTubeChannelMetrics(BaseModel):
    views: int | None = None
    watch_time_minutes: float | None = None
    average_view_duration_seconds: float | None = None
    subscribers_gained: int | None = None
    subscribers_lost: int | None = None
    net_subscribers: int | None = None
    subscriber_count_total: int | None = None
    video_count_total: int | None = None
    total_view_count: int | None = None
    unavailable_metrics: list[str] = Field(default_factory=list)


class YouTubeChannelAnalyticsResponse(BaseModel):
    channel_key: str
    label: str
    service_scope: ChannelServiceScope
    youtube_channel_id: str | None = None
    channel_title: str | None = None
    custom_url: str | None = None
    period_days: int
    period_start: str | None = None
    period_end: str | None = None
    cache_status: AnalyticsCacheStatus
    is_stale: bool
    fetched_at: datetime | None = None
    next_refresh_at: datetime | None = None
    source: str = "youtube_api"
    metrics: YouTubeChannelMetrics | None = None
    daily_series: list[YouTubeDailyMetricPoint] = Field(default_factory=list)
    error_code: str | None = None
    error_message: str | None = None


class YouTubeAnalyticsBundleResponse(BaseModel):
    configured: bool
    scope: AnalyticsScope
    period_days: int
    cache_ttl_seconds: int
    cache_status: AnalyticsCacheStatus
    is_stale: bool
    last_fetched_at: datetime | None = None
    missing_prerequisites: list[str] = Field(default_factory=list)
    channels: list[YouTubeChannelAnalyticsResponse] = Field(default_factory=list)
    error_code: str | None = None
    error_message: str | None = None


class YouTubeRefreshRequest(BaseModel):
    channel_key: str | None = Field(default=None, min_length=1, max_length=80)
    scope: AnalyticsScope = "all"
    period_days: int = Field(default=56, ge=1, le=365)


class YouTubeSnapshotResponse(AnalyticsOrmSchema):
    id: int
    channel_id: int
    period_days: int
    period_start: str
    period_end: str
    views: int | None = None
    watch_time_minutes: float | None = None
    average_view_duration_seconds: float | None = None
    subscribers_gained: int | None = None
    subscribers_lost: int | None = None
    net_subscribers: int | None = None
    subscriber_count_total: int | None = None
    video_count_total: int | None = None
    total_view_count: int | None = None
    metrics_json: dict[str, Any]
    fetched_at: datetime


class YouTubeSnapshotPageResponse(BaseModel):
    channel_key: str
    items: list[YouTubeSnapshotResponse]
    total: int
    limit: int
    offset: int
