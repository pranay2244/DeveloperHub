import { apiRequest } from './apiClient.ts'
import type {
  ScopeFilter,
  YouTubeAnalyticsBundle,
  YouTubeAnalyticsStatus,
  YouTubeChannelSummary,
  YouTubeSnapshotPage,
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
}
