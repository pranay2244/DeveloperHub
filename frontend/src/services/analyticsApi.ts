import { apiRequest } from './apiClient.ts'
import type {
  ScopeFilter,
  YouTubeAnalyticsBundle,
  YouTubeAnalyticsStatus,
  YouTubeChannelSummary,
  YouTubeSnapshotPage,
  YouTubeVideoAnalytics,
  YouTubeVideoAnalyticsPage,
  YouTubeVideoBatchRefreshRequest,
  YouTubeVideoBatchRefreshResponse,
  YouTubeVideoSnapshotPage,
} from '../types/domain'

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    sp.set(key, String(value))
  }
  const qs = sp.toString()
  return qs ? `?${qs}` : ''
}

export interface ListYouTubeVideosParams {
  scope?: ScopeFilter
  channelKey?: string | null
  periodDays?: number
  publishedAfter?: string | null
  publishedBefore?: string | null
  publishedOnly?: boolean
  limit?: number
  offset?: number
  refresh?: boolean
}

export const analyticsApi = {
  getStatus: () => apiRequest<YouTubeAnalyticsStatus>('/api/analytics/youtube/status'),

  listChannels: (scope: ScopeFilter = 'all') =>
    apiRequest<YouTubeChannelSummary[]>(`/api/analytics/youtube/channels${buildQuery({ scope })}`),

  getYouTubeAnalytics: (params: {
    scope?: ScopeFilter
    channelKey?: string | null
    periodDays?: number
    refresh?: boolean
  } = {}) =>
    apiRequest<YouTubeAnalyticsBundle>(
      `/api/analytics/youtube${buildQuery({
        scope: params.scope ?? 'all',
        channel_key: params.channelKey ?? undefined,
        period_days: params.periodDays ?? 56,
        refresh: params.refresh ? 'true' : undefined,
      })}`,
    ),

  refreshYouTubeAnalytics: (params: {
    scope?: ScopeFilter
    channelKey?: string | null
    periodDays?: number
  } = {}) =>
    apiRequest<YouTubeAnalyticsBundle>('/api/analytics/youtube/refresh', {
      method: 'POST',
      body: JSON.stringify({
        scope: params.scope ?? 'all',
        channel_key: params.channelKey ?? null,
        period_days: params.periodDays ?? 56,
      }),
    }),

  listChannelSnapshots: (
    channelKey: string,
    params: { periodDays?: number; limit?: number; offset?: number } = {},
  ) =>
    apiRequest<YouTubeSnapshotPage>(
      `/api/analytics/youtube/channels/${encodeURIComponent(channelKey)}/snapshots${buildQuery({
        period_days: params.periodDays,
        limit: params.limit ?? 30,
        offset: params.offset ?? 0,
      })}`,
    ),

  // Per-video YouTube analytics (Phase 8 Step 8.5)
  listYouTubeVideos: (params: ListYouTubeVideosParams = {}) =>
    apiRequest<YouTubeVideoAnalyticsPage>(
      `/api/analytics/youtube/videos${buildQuery({
        scope: params.scope ?? 'all',
        channel_key: params.channelKey ?? undefined,
        period_days: params.periodDays ?? 28,
        published_after: params.publishedAfter ?? undefined,
        published_before: params.publishedBefore ?? undefined,
        published_only: params.publishedOnly ? 'true' : undefined,
        limit: params.limit ?? 25,
        offset: params.offset ?? 0,
        refresh: params.refresh ? 'true' : undefined,
      })}`,
    ),

  getYouTubeVideo: (
    videoId: string,
    params: { channelKey?: string | null; periodDays?: number; refresh?: boolean } = {},
  ) =>
    apiRequest<YouTubeVideoAnalytics>(
      `/api/analytics/youtube/videos/${encodeURIComponent(videoId)}${buildQuery({
        channel_key: params.channelKey ?? undefined,
        period_days: params.periodDays ?? 28,
        refresh: params.refresh ? 'true' : undefined,
      })}`,
    ),

  listYouTubeVideoSnapshots: (
    videoId: string,
    params: {
      channelKey?: string | null
      startDate?: string | null
      endDate?: string | null
      limit?: number
      offset?: number
    } = {},
  ) =>
    apiRequest<YouTubeVideoSnapshotPage>(
      `/api/analytics/youtube/videos/${encodeURIComponent(videoId)}/snapshots${buildQuery({
        channel_key: params.channelKey ?? undefined,
        start_date: params.startDate ?? undefined,
        end_date: params.endDate ?? undefined,
        limit: params.limit ?? 90,
        offset: params.offset ?? 0,
      })}`,
    ),

  refreshYouTubeVideo: (
    videoId: string,
    params: { channelKey?: string | null; periodDays?: number; includeDaily?: boolean } = {},
  ) =>
    apiRequest<YouTubeVideoAnalytics>(
      `/api/analytics/youtube/videos/${encodeURIComponent(videoId)}/refresh`,
      {
        method: 'POST',
        body: JSON.stringify({
          channel_key: params.channelKey ?? null,
          period_days: params.periodDays ?? 28,
          include_daily: params.includeDaily ?? true,
        }),
      },
    ),

  refreshYouTubeVideosBatch: (input: YouTubeVideoBatchRefreshRequest = {}) =>
    apiRequest<YouTubeVideoBatchRefreshResponse>('/api/analytics/youtube/videos/refresh', {
      method: 'POST',
      body: JSON.stringify({
        video_ids: input.video_ids ?? null,
        channel_key: input.channel_key ?? null,
        scope: input.scope ?? 'all',
        period_days: input.period_days ?? 28,
        include_daily: input.include_daily ?? true,
        max_videos: input.max_videos ?? 50,
      }),
    }),
}
