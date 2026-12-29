import type {
  AnalyticsCacheStatus,
  VideoAnalyticsDataStatus,
  YouTubeVideoAnalytics,
} from '../types/domain'

export const VIDEO_CACHE_STATUS_LABELS: Record<AnalyticsCacheStatus, string> = {
  fresh: 'Cached (fresh)',
  refreshed: 'Refreshed',
  stale: 'Stale cache',
  unavailable: 'Unavailable',
}

export const VIDEO_DATA_STATUS_LABELS: Record<VideoAnalyticsDataStatus, string> = {
  available: 'Available',
  delayed: 'Reporting delay',
  partial: 'Partial data',
  unavailable: 'Unavailable',
}

export function formatNullableNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString()
}

export function formatNullableWatchHours(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—'
  return `${(minutes / 60).toFixed(1)}h`
}

export function formatNullableDurationSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—'
  const total = Math.round(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function formatNullableSigned(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const rounded = Math.round(value)
  return rounded > 0 ? `+${rounded.toLocaleString()}` : rounded.toLocaleString()
}

export function getVideoDataStatusLabel(status: VideoAnalyticsDataStatus): string {
  return VIDEO_DATA_STATUS_LABELS[status] ?? status
}

export function getVideoDataStatusClass(status: VideoAnalyticsDataStatus): string {
  switch (status) {
    case 'available':
      return 'run-status-completed'
    case 'delayed':
    case 'partial':
      return 'run-status-awaiting_approval'
    case 'unavailable':
      return 'run-status-failed'
    default:
      return 'run-status-pending'
  }
}

export function getVideoCacheStatusLabel(status: AnalyticsCacheStatus): string {
  return VIDEO_CACHE_STATUS_LABELS[status] ?? status
}

export function shouldShowReportingDelayNotice(
  video: Pick<YouTubeVideoAnalytics, 'data_status' | 'data_delay_likely'>,
): boolean {
  return video.data_status === 'delayed' || Boolean(video.data_delay_likely)
}

/**
 * Resolves a human-readable publication badge strictly respecting remote YouTube
 * privacy status when known (never labeling private/unlisted as publicly published).
 */
export function getVideoPublicationLabel(
  video: Pick<YouTubeVideoAnalytics, 'is_published' | 'video_status' | 'upload_record_status'>,
): { label: string; className: string } {
  const remotePrivacy = video.video_status?.privacy_status?.toLowerCase()
  if (remotePrivacy === 'private') {
    return { label: 'Private', className: 'run-status-pending' }
  }
  if (remotePrivacy === 'unlisted') {
    return { label: 'Unlisted', className: 'run-status-awaiting_approval' }
  }
  if (remotePrivacy === 'public') {
    return { label: 'Published', className: 'run-status-completed' }
  }
  if (video.is_published) {
    return { label: 'Published', className: 'run-status-completed' }
  }
  if (video.upload_record_status === 'uploaded') {
    return { label: 'Uploaded (unconfirmed)', className: 'run-status-awaiting_approval' }
  }
  if (video.upload_record_status === 'scheduled') {
    return { label: 'Scheduled', className: 'run-status-awaiting_approval' }
  }
  return { label: 'Not public', className: 'run-status-pending' }
}

export function isSafeYouTubeUrl(url: string | null | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url.trim())
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)
  } catch {
    return false
  }
}

export function getVideoDisplayTitle(video: YouTubeVideoAnalytics): string {
  return (
    video.video_status?.title?.trim() ||
    video.deliverable?.title?.trim() ||
    `Video ${video.video_id}`
  )
}
