import type {
  BackendChannelAsset,
  YouTubeChannelServiceScope,
} from '../types/domain'
import type {
  PublishingChannel,
  YouTubePrivacyStatus,
  YouTubeThumbnailStatus,
  YouTubeUploadCreateInput,
  YouTubeUploadReadinessResponse,
  YouTubeUploadRecord,
  YouTubeUploadStatus,
} from '../types/pipeline'

export const ACTIVE_YOUTUBE_UPLOAD_STATUSES = new Set<YouTubeUploadStatus>([
  'queued',
  'uploading',
  'processing',
])

export const YOUTUBE_CATEGORY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '20', label: 'Gaming (20)' },
  { value: '27', label: 'Education (27)' },
  { value: '28', label: 'Science & Technology (28)' },
  { value: '24', label: 'Entertainment (24)' },
  { value: '22', label: 'People & Blogs (22)' },
]

export const YOUTUBE_PRIVACY_OPTIONS: Array<{ value: YouTubePrivacyStatus; label: string }> = [
  { value: 'private', label: 'Private' },
  { value: 'unlisted', label: 'Unlisted' },
  { value: 'public', label: 'Public' },
]

export interface YouTubeUploadDraft {
  youtube_channel_id: number | null
  channel_key: string | null
  source_asset_id: number | null
  thumbnail_asset_id: number | null
  title: string
  description: string
  tagsRaw: string
  category_id: string
  privacy_status: YouTubePrivacyStatus
  self_declared_made_for_kids: boolean
  publish_at: string | null
  default_language?: string | null
  idempotency_key?: string | null
  actor_name?: string | null
}

export function isUploadActive(status: YouTubeUploadStatus | string | null | undefined): boolean {
  if (!status) return false
  return ACTIVE_YOUTUBE_UPLOAD_STATUSES.has(status as YouTubeUploadStatus)
}

export function findActiveUpload(
  uploads: ReadonlyArray<Pick<YouTubeUploadRecord, 'id' | 'status'>>,
): Pick<YouTubeUploadRecord, 'id' | 'status'> | null {
  return uploads.find((u) => isUploadActive(u.status)) ?? null
}

export function hasActiveUpload(
  uploads: ReadonlyArray<Pick<YouTubeUploadRecord, 'id' | 'status'>>,
): boolean {
  return findActiveUpload(uploads) !== null
}

/**
 * Explicitly distinguishes completed file transfer ('uploaded') from a
 * publicly published video ('published').
 */
export function isTransferCompleteOnly(
  upload: Pick<YouTubeUploadRecord, 'status' | 'youtube_privacy_status'>,
): boolean {
  if (upload.status === 'uploaded') return true
  if (
    upload.status === 'processing' &&
    upload.youtube_privacy_status &&
    upload.youtube_privacy_status !== 'public'
  ) {
    return true
  }
  return false
}

export function isVideoPubliclyPublished(
  upload: Pick<YouTubeUploadRecord, 'status' | 'youtube_privacy_status'>,
): boolean {
  if (upload.youtube_privacy_status === 'private' || upload.youtube_privacy_status === 'unlisted') {
    return false
  }
  return upload.status === 'published'
}

export function getUploadStatusLabel(status: YouTubeUploadStatus | string | null | undefined): string {
  switch (status) {
    case 'queued':
      return 'Queued'
    case 'uploading':
      return 'Uploading'
    case 'processing':
      return 'Processing on YouTube'
    case 'uploaded':
      return 'Uploaded (not published)'
    case 'scheduled':
      return 'Scheduled'
    case 'published':
      return 'Published'
    case 'failed':
      return 'Failed'
    case 'cancelled':
      return 'Cancelled'
    default:
      return status ? status.replace(/_/g, ' ') : 'Unknown'
  }
}

export function getUploadStatusClass(status: YouTubeUploadStatus | string | null | undefined): string {
  switch (status) {
    case 'published':
      return 'run-status-completed'
    case 'scheduled':
    case 'uploaded':
    case 'processing':
      return 'run-status-awaiting_approval'
    case 'queued':
    case 'uploading':
      return 'run-status-in_progress'
    case 'failed':
    case 'cancelled':
      return 'run-status-failed'
    default:
      return 'run-status-pending'
  }
}

export function getThumbnailStatusLabel(
  status: YouTubeThumbnailStatus | string | null | undefined,
): string {
  switch (status) {
    case 'none':
      return 'None'
    case 'pending':
      return 'Pending'
    case 'uploading':
      return 'Uploading'
    case 'uploaded':
      return 'Uploaded'
    case 'failed':
      return 'Failed'
    case 'skipped':
      return 'Skipped'
    default:
      return 'Unknown'
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '—'
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unitIdx = 0
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024
    unitIdx += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIdx]}`
}

export function formatUploadProgressText(
  upload: Pick<YouTubeUploadRecord, 'bytes_uploaded' | 'total_bytes' | 'progress_pct'>,
): string {
  const pct = Math.max(0, Math.min(100, Math.round(upload.progress_pct)))
  if (upload.total_bytes > 0) {
    return `${pct}% (${formatBytes(upload.bytes_uploaded)} / ${formatBytes(upload.total_bytes)})`
  }
  return `${pct}%`
}

export function parseTagsInput(raw: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }
  return result
}

export function validateYouTubeUploadDraft(draft: YouTubeUploadDraft): string[] {
  const errors: string[] = []
  if (!draft.youtube_channel_id && !draft.channel_key?.trim()) {
    errors.push('Select a YouTube channel before enqueueing an upload.')
  }
  const title = draft.title.trim()
  if (!title) {
    errors.push('Video title is required.')
  } else if (title.length > 100) {
    errors.push('Video title must be 100 characters or fewer.')
  }
  if (draft.description.trim().length > 5000) {
    errors.push('Description must be 5,000 characters or fewer.')
  }
  const tags = parseTagsInput(draft.tagsRaw)
  if (tags.length > 100) {
    errors.push('At most 100 tags are allowed.')
  }
  const categoryId = draft.category_id.trim()
  if (!categoryId || !/^\d{1,4}$/.test(categoryId)) {
    errors.push('Category ID must be a 1–4 digit numeric YouTube category code.')
  }
  if (draft.publish_at && draft.publish_at.trim()) {
    if (draft.privacy_status !== 'private') {
      errors.push('Scheduled publishing (publish_at) requires privacy status to be Private.')
    }
    const parsed = new Date(draft.publish_at)
    if (Number.isNaN(parsed.getTime())) {
      errors.push('Scheduled publish date/time is invalid.')
    }
  }
  return errors
}

export function toBackendYouTubeUploadPayload(draft: YouTubeUploadDraft): YouTubeUploadCreateInput {
  const validationErrors = validateYouTubeUploadDraft(draft)
  if (validationErrors.length > 0) {
    throw new Error(validationErrors[0])
  }
  let publishAtIso: string | null = null
  if (draft.publish_at && draft.publish_at.trim()) {
    publishAtIso = new Date(draft.publish_at).toISOString()
  }
  const payload: YouTubeUploadCreateInput = {
    title: draft.title.trim(),
    description: draft.description.trim(),
    tags: parseTagsInput(draft.tagsRaw),
    category_id: draft.category_id.trim() || '20',
    privacy_status: draft.privacy_status,
    self_declared_made_for_kids: draft.self_declared_made_for_kids,
    publish_at: publishAtIso,
    // Publishing is strictly human-triggered.
    actor_type: 'human',
    actor_name: draft.actor_name?.trim() || 'Local user',
  }
  if (draft.youtube_channel_id !== null) {
    payload.youtube_channel_id = draft.youtube_channel_id
  }
  if (draft.channel_key?.trim()) {
    payload.channel_key = draft.channel_key.trim()
  }
  if (draft.source_asset_id !== null) {
    payload.source_asset_id = draft.source_asset_id
  }
  if (draft.thumbnail_asset_id !== null) {
    payload.thumbnail_asset_id = draft.thumbnail_asset_id
  }
  if (draft.default_language?.trim()) {
    payload.default_language = draft.default_language.trim()
  }
  if (draft.idempotency_key?.trim()) {
    payload.idempotency_key = draft.idempotency_key.trim()
  }
  return payload
}

export function canSubmitYouTubeUpload(params: {
  readiness: YouTubeUploadReadinessResponse | null
  uploads: ReadonlyArray<Pick<YouTubeUploadRecord, 'id' | 'status'>>
  draft: YouTubeUploadDraft
  channel?: PublishingChannel | null
}): boolean {
  const { readiness, uploads, draft, channel } = params
  if (!readiness || !readiness.ready) return false
  if (readiness.blockers.length > 0) return false
  if (hasActiveUpload(uploads)) return false
  if (readiness.active_upload_id !== null) return false
  if (channel && (!channel.publishing_enabled || !channel.allowed_for_publishing || !channel.credentials_ready)) {
    return false
  }
  return validateYouTubeUploadDraft(draft).length === 0
}

export function canRetryUpload(upload: Pick<YouTubeUploadRecord, 'can_retry' | 'status'>): boolean {
  return Boolean(upload.can_retry) && upload.status === 'failed'
}

export function canCancelUpload(
  upload: Pick<YouTubeUploadRecord, 'can_cancel' | 'status'>,
): boolean {
  return Boolean(upload.can_cancel) && upload.status !== 'cancelled' && upload.status !== 'published'
}

export function selectPreferredVideoAssets(assets: BackendChannelAsset[]): BackendChannelAsset[] {
  return assets.filter(
    (asset) =>
      (asset.asset_type === 'video' || asset.asset_type === 'short_video') &&
      asset.status !== 'archived',
  )
}

export function selectPreferredThumbnailAssets(assets: BackendChannelAsset[]): BackendChannelAsset[] {
  return assets.filter(
    (asset) => asset.asset_type === 'thumbnail' && asset.status !== 'archived',
  )
}

export function formatChannelOptionLabel(channel: PublishingChannel): string {
  const scopeLabel: Record<YouTubeChannelServiceScope, string> = {
    gamecut: 'GameCut',
    codeacademy: 'CodeAcademy',
    shared: 'Shared',
  }
  const base = `${channel.channel_title ?? channel.label} (${scopeLabel[channel.service_scope]})`
  if (!channel.publishing_enabled) return `${base} — publishing disabled`
  if (!channel.allowed_for_publishing) return `${base} — not allowlisted`
  if (!channel.credentials_ready) return `${base} — credentials missing`
  return base
}

export function describeReadinessCheck(key: keyof YouTubeUploadReadinessResponse['checks']): string {
  switch (key) {
    case 'deliverable_upload_ready':
      return 'Deliverable ready to upload'
    case 'review_done':
      return 'Vision Review complete'
    case 'production_ready':
      return 'Production render complete'
    case 'approvals_complete':
      return 'Workflow approvals complete'
    case 'publishing_enabled':
      return 'Publishing enabled'
    case 'channel_valid':
      return 'Channel authorized & ready'
    case 'source_valid':
      return 'Source video verified'
    case 'metadata_valid':
      return 'Metadata valid'
    case 'no_active_upload':
      return 'No active upload in progress'
    default:
      return key
  }
}

export function sanitizeAssetDisplay(asset: BackendChannelAsset): string {
  const sizePart = asset.file_size_bytes !== null ? ` · ${formatBytes(asset.file_size_bytes)}` : ''
  const namePart = asset.filename ? ` (${asset.filename})` : ''
  const primaryPart = asset.is_primary ? ' · Primary' : ''
  return `${asset.label}${namePart}${sizePart}${primaryPart}`
}
