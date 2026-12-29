from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.shared.analytics.schemas.youtube import (
    AnalyticsCacheStatus,
    AnalyticsScope,
    ChannelServiceScope,
)

VideoAnalyticsDataStatus = Literal["available", "delayed", "partial", "unavailable"]


class VideoAnalyticsOrmSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class YouTubeVideoDeliverableLink(BaseModel):
    id: int
    project_id: int
    title: str
    deliverable_type: str
    lifecycle: str
    published_at: datetime | None = None


class YouTubeVideoChannelIdentity(BaseModel):
    channel_key: str
    label: str
    service_scope: ChannelServiceScope
    youtube_channel_id: str | None = None
    channel_title: str | None = None


class YouTubeVideoMetrics(BaseModel):
    views: int | None = None
    watch_time_minutes: float | None = None
    average_view_duration_seconds: float | None = None
    likes: int | None = None
    comments: int | None = None
    subscribers_gained: int | None = None
    subscribers_lost: int | None = None
    net_subscribers: int | None = None
    unavailable_metrics: list[str] = Field(default_factory=list)


class YouTubeVideoStatusInfo(BaseModel):
    title: str | None = None
    privacy_status: str | None = None
    upload_status: str | None = None
    processing_status: str | None = None
    rejection_reason: str | None = None
    processing_failure_reason: str | None = None
    published_at: datetime | None = None
    publish_at: str | None = None
    view_count: int | None = None
    like_count: int | None = None
    comment_count: int | None = None


class YouTubeVideoAnalyticsResponse(BaseModel):
    video_id: str
    youtube_url: str
    deliverable: YouTubeVideoDeliverableLink | None = None
    channel: YouTubeVideoChannelIdentity
    upload_record_status: str | None = None
    is_published: bool = False
    period_days: int
    period_start: str | None = None
    period_end: str | None = None
    cache_status: AnalyticsCacheStatus
    is_stale: bool
    analytics_available: bool
    data_status: VideoAnalyticsDataStatus
    data_delay_likely: bool = False
    freshness_note: str | None = None
    fetched_at: datetime | None = None
    last_updated: datetime | None = None
    next_refresh_at: datetime | None = None
    source: str = "youtube_api"
    metrics: YouTubeVideoMetrics | None = None
    video_status: YouTubeVideoStatusInfo | None = None
    error_code: str | None = None
    error_message: str | None = None


class YouTubeVideoAnalyticsPageResponse(BaseModel):
    items: list[YouTubeVideoAnalyticsResponse] = Field(default_factory=list)
    total: int
    limit: int
    offset: int
    period_days: int
    cache_ttl_seconds: int
    scope: AnalyticsScope = "all"
    channel_key: str | None = None


class YouTubeVideoDailySnapshotResponse(VideoAnalyticsOrmSchema):
    id: int
    channel_id: int
    video_id: str
    report_date: str
    views: int | None = None
    watch_time_minutes: float | None = None
    average_view_duration_seconds: float | None = None
    likes: int | None = None
    comments: int | None = None
    subscribers_gained: int | None = None
    subscribers_lost: int | None = None
    metrics_json: dict[str, Any]
    fetched_at: datetime
    updated_at: datetime


class YouTubeVideoSnapshotPageResponse(BaseModel):
    video_id: str
    channel_key: str
    items: list[YouTubeVideoDailySnapshotResponse] = Field(default_factory=list)
    total: int
    limit: int
    offset: int


class YouTubeVideoRefreshRequest(BaseModel):
    period_days: int = Field(default=28, ge=1, le=365)
    channel_key: str | None = Field(default=None, min_length=1, max_length=80)
    include_daily: bool = True


class YouTubeVideoBatchRefreshRequest(BaseModel):
    video_ids: list[str] | None = Field(default=None, max_length=200)
    channel_key: str | None = Field(default=None, min_length=1, max_length=80)
    scope: AnalyticsScope = "all"
    period_days: int = Field(default=28, ge=1, le=365)
    include_daily: bool = True
    max_videos: int = Field(default=50, ge=1, le=200)


class YouTubeVideoBatchRefreshResponse(BaseModel):
    period_days: int
    requested_count: int
    refreshed_count: int
    stale_count: int
    unavailable_count: int
    items: list[YouTubeVideoAnalyticsResponse] = Field(default_factory=list)
