import type {
  BackendDeliverable,
  BackendDeliverableHistoryEntry,
  BackendGame,
  BackendProduction,
  BackendProductionJob,
  BackendProject,
  BackendRecording,
  BackendStorageVolume,
  GameCutAspectRatio,
  GameCutDeliverableLifecycle,
  GameCutDeliverableType,
  GameCutJobStatus,
  GameCutJobType,
  GameCutProductionStatus,
  GameCutProjectRecordingRole,
  GameCutProjectStatus,
  Project,
  Recording,
  RecordingImportResponse,
} from '../types/domain'

export interface ProjectWriteInput {
  game_id?: number | null
  name: string
  slug?: string | null
  description?: string | null
  creative_direction?: string | null
  editing_preferences?: string | null
  status?: GameCutProjectStatus
  target_publish_at?: string | null
}

export interface ProjectUpdateInput {
  game_id?: number | null
  name?: string
  slug?: string | null
  description?: string | null
  creative_direction?: string | null
  editing_preferences?: string | null
  status?: GameCutProjectStatus
  target_publish_at?: string | null
}

export interface ProjectRecordingAttachInput {
  recording_id: number
  sort_order?: number
  role?: GameCutProjectRecordingRole
  notes?: string | null
}

export interface DeliverableWriteInput {
  title: string
  deliverable_type?: GameCutDeliverableType
  description?: string | null
  editing_instructions?: string | null
  aspect_ratio?: GameCutAspectRatio
  target_duration_seconds?: number | string | null
  target_resolution?: string | null
  lifecycle?: GameCutDeliverableLifecycle
  review_done?: boolean
  platform?: string
  sort_order?: number
  scheduled_for?: string | null
  published_at?: string | null
  external_video_id?: string | null
  external_url?: string | null
}

export interface DeliverableUpdateInput {
  title?: string
  deliverable_type?: GameCutDeliverableType
  description?: string | null
  editing_instructions?: string | null
  aspect_ratio?: GameCutAspectRatio
  target_duration_seconds?: number | string | null
  target_resolution?: string | null
  lifecycle?: GameCutDeliverableLifecycle
  review_done?: boolean
  platform?: string
  sort_order?: number
  scheduled_for?: string | null
  published_at?: string | null
  external_video_id?: string | null
  external_url?: string | null
}

export interface ProductionCreateInput {
  project_id: number
  deliverable_id?: number | null
  analysis_plan_id?: number | null
  run_number?: number | null
  name: string
  status?: GameCutProductionStatus
  progress_pct?: number
  output_path?: string | null
  output_size_bytes?: number | null
  error_message?: string | null
  jobs?: ProductionJobCreateInput[]
}

export interface ProductionUpdateInput {
  deliverable_id?: number | null
  analysis_plan_id?: number | null
  name?: string
  status?: GameCutProductionStatus
  progress_pct?: number
  output_path?: string | null
  output_size_bytes?: number | null
  error_message?: string | null
  started_at?: string | null
  completed_at?: string | null
}

export interface ProductionJobCreateInput {
  job_key: string
  job_type: GameCutJobType
  status?: GameCutJobStatus
  sort_order?: number
  priority?: number
  max_attempts?: number
  progress_pct?: number
  payload_json?: Record<string, unknown> | null
  result_json?: Record<string, unknown> | null
  last_error?: string | null
}

export interface ProductionJobUpdateInput {
  status?: GameCutJobStatus
  sort_order?: number
  priority?: number
  max_attempts?: number
  progress_pct?: number
  payload_json?: Record<string, unknown> | null
  result_json?: Record<string, unknown> | null
  last_error?: string | null
  started_at?: string | null
  completed_at?: string | null
}

export const PROJECT_STATUS_LABELS: Record<GameCutProjectStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  on_hold: 'On hold',
  in_review: 'In review',
  completed: 'Completed',
  archived: 'Archived',
}

/** User-selectable lifecycle options in the Project UI (never exposes Archived). */
export const PROJECT_STATUS_OPTIONS: readonly GameCutProjectStatus[] = [
  'draft',
  'active',
  'on_hold',
  'completed',
]

export const PROJECT_STATUS_DESCRIPTIONS: Record<GameCutProjectStatus, string> = {
  draft: 'Early planning — not actively in production yet.',
  active: 'Work is currently underway across recordings and deliverables.',
  on_hold: 'Paused temporarily until you are ready to resume.',
  in_review: 'Submitted for review before final completion.',
  completed: 'Finished manually. Moves this project to History and can be reopened anytime.',
  archived: 'Legacy status preserved for existing records.',
}

export const PROJECT_SLUG_PATTERN = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/

export function slugifyProjectName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200)
    .replace(/-+$/g, '')
}

export function validateProjectSlug(raw: string): string | null {
  const cleaned = raw.trim()
  if (!cleaned) return null
  if (cleaned.length > 200) return 'Slug must be 200 characters or fewer.'
  if (!PROJECT_SLUG_PATTERN.test(cleaned)) {
    return 'Use lowercase letters, numbers, hyphens, or underscores only (no spaces or slashes).'
  }
  return null
}

export function sortCompletedProjects(projects: readonly Project[]): Project[] {
  return [...projects].sort((a, b) => {
    const timeA = a.completed_at ? Date.parse(a.completed_at) : 0
    const timeB = b.completed_at ? Date.parse(b.completed_at) : 0
    const validA = Number.isFinite(timeA) ? timeA : 0
    const validB = Number.isFinite(timeB) ? timeB : 0
    if (validB !== validA) return validB - validA
    return b.id - a.id
  })
}

export function filterHistoryProjects(projects: readonly Project[], rawQuery: string): Project[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return [...projects]
  return projects.filter((project) => {
    const haystack = [
      project.name,
      project.game_title ?? '',
      project.slug ?? '',
      project.description ?? '',
      `#${project.id}`,
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(query)
  })
}

export interface SearchableReviewHistoryItem {
  id: number
  name: string
  instructions?: string | null
  review_status?: string | null
  deliverable_id?: number | null
  recording_id?: number | null
  project_id?: number | null
}

export function filterHistoryReviews<T extends SearchableReviewHistoryItem>(
  reviews: readonly T[],
  rawQuery: string,
): T[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return [...reviews]
  return reviews.filter((review) => {
    const haystack = [
      review.name,
      review.instructions ?? '',
      review.review_status ?? '',
      `#${review.id}`,
      review.deliverable_id ? `deliverable ${review.deliverable_id}` : '',
      review.recording_id ? `recording ${review.recording_id}` : '',
      review.project_id ? `project ${review.project_id}` : '',
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(query)
  })
}

export interface LocalDateTimeParts {
  year: number
  month: number // 0-indexed (0..11)
  day: number // 1..31
  hour: number // 0..23
  minute: number // 0..59
}

export function formatLocalDateTimeParts(iso: string | null | undefined): LocalDateTimeParts | null {
  if (!iso) return null
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return null
  return {
    year: date.getFullYear(),
    month: date.getMonth(),
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
  }
}

export function buildIsoFromLocalDateTime(parts: LocalDateTimeParts): string | null {
  const date = new Date(parts.year, parts.month, parts.day, parts.hour, parts.minute, 0, 0)
  if (!Number.isFinite(date.getTime())) return null
  return date.toISOString()
}

export function getLocalTimezoneLabel(date: Date = new Date()): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const shortPart = new Intl.DateTimeFormat(undefined, { timeZoneName: 'shortOffset' })
      .formatToParts(date)
      .find((part) => part.type === 'timeZoneName')?.value
    if (zone && shortPart) return `${zone} (${shortPart})`
    if (zone) return zone
    if (shortPart) return shortPart
  } catch {
    // Fallback below.
  }
  const offsetMin = -date.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const absMin = Math.abs(offsetMin)
  const hh = String(Math.floor(absMin / 60)).padStart(2, '0')
  const mm = String(absMin % 60).padStart(2, '0')
  return `UTC${sign}${hh}:${mm}`
}

export const CORE_DELIVERABLE_TYPE_LABELS: Record<GameCutDeliverableType, string> = {
  full_video: 'Full video',
  short: 'Short',
  clip: 'Clip',
  teaser: 'Teaser',
  compilation: 'Compilation',
}

export const CORE_LIFECYCLE_LABELS: Record<GameCutDeliverableLifecycle, string> = {
  planned: 'Planned',
  in_review: 'In review',
  done: 'Done',
  rendering: 'Rendering',
  rendered: 'Rendered',
  ready_to_upload: 'Ready to upload',
  scheduled: 'Scheduled',
  published: 'Published',
  archived: 'Archived',
}

export const PRODUCTION_STATUS_LABELS: Record<GameCutProductionStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

export const JOB_STATUS_LABELS: Record<GameCutJobStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Succeeded',
  failed: 'Failed',
  cancelled: 'Cancelled',
  skipped: 'Skipped',
}

export const JOB_TYPE_LABELS: Record<GameCutJobType, string> = {
  probe: 'Probe',
  transcribe: 'Transcribe',
  visual_sample: 'Visual sample',
  analyze: 'Analyze',
  plan: 'Plan',
  render: 'Render',
  encode: 'Encode',
  thumbnail: 'Thumbnail',
  export: 'Export',
  upload: 'Upload',
  custom: 'Custom',
}

export function normalizeNullableText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export function normalizePositiveInt(
  value: number | string | null | undefined,
  fieldLabel = 'Target duration',
): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isFinite(parsed) || parsed <= 0 || !Number.isInteger(parsed)) {
    throw new Error(`${fieldLabel} must be a positive whole number.`)
  }
  return parsed
}

export function normalizeProgressPct(value: number): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0 || value > 100) {
    throw new Error('Progress percentage must be a whole number between 0 and 100.')
  }
  return value
}

export function adaptRecording(backend: BackendRecording): Recording {
  const meta = backend.media_metadata
  const hasVideo =
    meta !== null &&
    (meta.width !== null || meta.height !== null || (typeof meta.video_codec === 'string' && meta.video_codec.length > 0))
  const hdrType = meta
    ? meta.hdr_format || (meta.is_hdr ? 'HDR' : undefined)
    : undefined

  return {
    id: backend.id,
    filename: backend.filename,
    duration_seconds: backend.duration_seconds ?? undefined,
    file_size_bytes: backend.file_size_bytes ?? undefined,
    availability: backend.availability,
    video: hasVideo && meta
      ? {
          width: meta.width ?? undefined,
          height: meta.height ?? undefined,
          codec: meta.video_codec ?? undefined,
        }
      : undefined,
    hdr: hdrType ? { type: hdrType } : undefined,
    game_id: backend.game_id,
    storage_volume_id: backend.storage_volume_id,
    original_filename: backend.original_filename,
    relative_path: backend.relative_path,
    sha256: backend.sha256,
    review_status: backend.review_status,
    recorded_at: backend.recorded_at,
    ingested_at: backend.ingested_at,
    is_deleted: backend.is_deleted,
    file_verified: backend.file_verified,
    notes: backend.notes,
    media_metadata: meta,
    file_versions: [...(backend.file_versions ?? [])].sort(
      (a, b) => b.version_number - a.version_number || b.id - a.id,
    ),
    created_at: backend.created_at,
    updated_at: backend.updated_at,
  }
}

export function adaptProject(
  backend: BackendProject,
  gameTitleById?: ReadonlyMap<number, string>,
): Project {
  const recordings = [...(backend.recordings ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order || a.id - b.id,
  )
  const deliverables = [...(backend.deliverables ?? [])].sort(
    (a, b) => a.sort_order - b.sort_order || a.id - b.id,
  )
  const derivedGameTitle =
    backend.game_id !== null && gameTitleById ? gameTitleById.get(backend.game_id) : undefined

  return {
    id: backend.id,
    name: backend.name,
    description: backend.description ?? undefined,
    game_title: derivedGameTitle,
    recordings_count: recordings.length,
    game_id: backend.game_id,
    slug: backend.slug,
    creative_direction: backend.creative_direction,
    editing_preferences: backend.editing_preferences,
    status: backend.status,
    target_publish_at: backend.target_publish_at,
    completed_at: backend.completed_at ?? null,
    recordings,
    deliverables,
    created_at: backend.created_at,
    updated_at: backend.updated_at,
  }
}

export function adaptProduction(backend: BackendProduction): BackendProduction {
  return {
    ...backend,
    jobs: [...(backend.jobs ?? [])]
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
      .map(adaptProductionJob),
  }
}

export function adaptProductionJob(backend: BackendProductionJob): BackendProductionJob {
  return {
    ...backend,
    attempts: [...(backend.attempts ?? [])].sort(
      (a, b) => b.attempt_number - a.attempt_number || b.id - a.id,
    ),
  }
}

export function adaptDeliverable(backend: BackendDeliverable): BackendDeliverable {
  return { ...backend }
}

export function adaptDeliverableHistoryEntry(
  backend: BackendDeliverableHistoryEntry,
): BackendDeliverableHistoryEntry {
  return {
    ...backend,
    candidate_id: backend.candidate_id ?? null,
    candidate_key: backend.candidate_key ?? null,
    candidate_title: backend.candidate_title ?? null,
    review_id: backend.review_id ?? null,
    review_name: backend.review_name ?? null,
    parent_sha256: backend.parent_sha256 ?? null,
    decision: backend.decision ?? null,
    source: backend.source ?? null,
    timestamp_mode: backend.timestamp_mode ?? null,
    summary_note: backend.summary_note ?? null,
  }
}

export function sortDeliverableHistory(
  entries: BackendDeliverableHistoryEntry[],
): BackendDeliverableHistoryEntry[] {
  return [...entries].sort((a, b) => {
    const timeDiff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff
    if (b.revision_number !== a.revision_number) return b.revision_number - a.revision_number
    if (b.record_type !== a.record_type) return b.record_type.localeCompare(a.record_type)
    return b.id - a.id
  })
}

export function toBackendProjectCreatePayload(input: ProjectWriteInput): Record<string, unknown> {
  const name = input.name.trim()
  if (!name) throw new Error('Project name is required.')
  const payload: Record<string, unknown> = {
    name,
    game_id: input.game_id ?? null,
    slug: normalizeNullableText(input.slug),
    description: normalizeNullableText(input.description),
    creative_direction: normalizeNullableText(input.creative_direction),
    editing_preferences: normalizeNullableText(input.editing_preferences),
    status: input.status ?? 'draft',
    target_publish_at: normalizeNullableText(input.target_publish_at),
  }
  return payload
}

export function toBackendProjectUpdatePayload(input: ProjectUpdateInput): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (input.name !== undefined) {
    const trimmed = input.name.trim()
    if (!trimmed) throw new Error('Project name is required.')
    payload.name = trimmed
  }
  if (input.game_id !== undefined) payload.game_id = input.game_id
  if (input.slug !== undefined) payload.slug = normalizeNullableText(input.slug)
  if (input.description !== undefined) payload.description = normalizeNullableText(input.description)
  if (input.creative_direction !== undefined) {
    payload.creative_direction = normalizeNullableText(input.creative_direction)
  }
  if (input.editing_preferences !== undefined) {
    payload.editing_preferences = normalizeNullableText(input.editing_preferences)
  }
  if (input.status !== undefined) payload.status = input.status
  if (input.target_publish_at !== undefined) {
    payload.target_publish_at = normalizeNullableText(input.target_publish_at)
  }
  return payload
}

export function toBackendDeliverableCreatePayload(
  input: DeliverableWriteInput,
): Record<string, unknown> {
  const title = input.title.trim()
  if (!title) throw new Error('Deliverable title is required.')
  const payload: Record<string, unknown> = {
    title,
    deliverable_type: input.deliverable_type ?? 'full_video',
    description: normalizeNullableText(input.description),
    editing_instructions: normalizeNullableText(input.editing_instructions),
    aspect_ratio: input.aspect_ratio ?? (input.deliverable_type === 'short' ? '9:16' : '16:9'),
    target_duration_seconds: normalizePositiveInt(input.target_duration_seconds, 'Target duration'),
    target_resolution: normalizeNullableText(input.target_resolution),
    lifecycle: input.lifecycle ?? 'planned',
    review_done: input.review_done ?? false,
    platform: input.platform?.trim() || 'youtube',
    sort_order: input.sort_order ?? 0,
    scheduled_for: normalizeNullableText(input.scheduled_for),
    published_at: normalizeNullableText(input.published_at),
    external_video_id: normalizeNullableText(input.external_video_id),
    external_url: normalizeNullableText(input.external_url),
  }
  return payload
}

export function toBackendDeliverableUpdatePayload(
  input: DeliverableUpdateInput,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (input.title !== undefined) {
    const trimmed = input.title.trim()
    if (!trimmed) throw new Error('Deliverable title is required.')
    payload.title = trimmed
  }
  if (input.deliverable_type !== undefined) payload.deliverable_type = input.deliverable_type
  if (input.description !== undefined) payload.description = normalizeNullableText(input.description)
  if (input.editing_instructions !== undefined) {
    payload.editing_instructions = normalizeNullableText(input.editing_instructions)
  }
  if (input.aspect_ratio !== undefined) payload.aspect_ratio = input.aspect_ratio
  if (input.target_duration_seconds !== undefined) {
    payload.target_duration_seconds = normalizePositiveInt(
      input.target_duration_seconds,
      'Target duration',
    )
  }
  if (input.target_resolution !== undefined) {
    payload.target_resolution = normalizeNullableText(input.target_resolution)
  }
  if (input.lifecycle !== undefined) payload.lifecycle = input.lifecycle
  if (input.review_done !== undefined) payload.review_done = input.review_done
  if (input.platform !== undefined && input.platform.trim()) {
    payload.platform = input.platform.trim()
  }
  if (input.sort_order !== undefined) payload.sort_order = input.sort_order
  if (input.scheduled_for !== undefined) {
    payload.scheduled_for = normalizeNullableText(input.scheduled_for)
  }
  if (input.published_at !== undefined) {
    payload.published_at = normalizeNullableText(input.published_at)
  }
  if (input.external_video_id !== undefined) {
    payload.external_video_id = normalizeNullableText(input.external_video_id)
  }
  if (input.external_url !== undefined) {
    payload.external_url = normalizeNullableText(input.external_url)
  }
  return payload
}

export function toBackendProductionCreatePayload(
  input: ProductionCreateInput,
): Record<string, unknown> {
  const name = input.name.trim()
  if (!name) throw new Error('Production name is required.')
  const payload: Record<string, unknown> = {
    project_id: input.project_id,
    deliverable_id: input.deliverable_id ?? null,
    analysis_plan_id: input.analysis_plan_id ?? null,
    run_number: input.run_number ?? null,
    name,
    status: input.status ?? 'queued',
    progress_pct: normalizeProgressPct(input.progress_pct ?? 0),
    output_path: normalizeNullableText(input.output_path),
    output_size_bytes: input.output_size_bytes ?? null,
    error_message: normalizeNullableText(input.error_message),
  }
  if (input.jobs) {
    payload.jobs = input.jobs.map(toBackendProductionJobCreatePayload)
  }
  return payload
}

export function toBackendProductionUpdatePayload(
  input: ProductionUpdateInput,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (input.deliverable_id !== undefined) payload.deliverable_id = input.deliverable_id
  if (input.analysis_plan_id !== undefined) payload.analysis_plan_id = input.analysis_plan_id
  if (input.name !== undefined) {
    const trimmed = input.name.trim()
    if (!trimmed) throw new Error('Production name is required.')
    payload.name = trimmed
  }
  if (input.status !== undefined) payload.status = input.status
  if (input.progress_pct !== undefined) payload.progress_pct = normalizeProgressPct(input.progress_pct)
  if (input.output_path !== undefined) payload.output_path = normalizeNullableText(input.output_path)
  if (input.output_size_bytes !== undefined) payload.output_size_bytes = input.output_size_bytes
  if (input.error_message !== undefined) payload.error_message = normalizeNullableText(input.error_message)
  if (input.started_at !== undefined) payload.started_at = normalizeNullableText(input.started_at)
  if (input.completed_at !== undefined) payload.completed_at = normalizeNullableText(input.completed_at)
  return payload
}

export function toBackendProductionJobCreatePayload(
  input: ProductionJobCreateInput,
): Record<string, unknown> {
  const jobKey = input.job_key.trim()
  if (!jobKey) throw new Error('Job key is required.')
  return {
    job_key: jobKey,
    job_type: input.job_type,
    status: input.status ?? 'queued',
    sort_order: input.sort_order ?? 0,
    priority: input.priority ?? 0,
    max_attempts: input.max_attempts ?? 3,
    progress_pct: normalizeProgressPct(input.progress_pct ?? 0),
    payload_json: input.payload_json ?? null,
    result_json: input.result_json ?? null,
    last_error: normalizeNullableText(input.last_error),
  }
}

export function toBackendProductionJobUpdatePayload(
  input: ProductionJobUpdateInput,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (input.status !== undefined) payload.status = input.status
  if (input.sort_order !== undefined) payload.sort_order = input.sort_order
  if (input.priority !== undefined) payload.priority = input.priority
  if (input.max_attempts !== undefined) payload.max_attempts = input.max_attempts
  if (input.progress_pct !== undefined) payload.progress_pct = normalizeProgressPct(input.progress_pct)
  if (input.payload_json !== undefined) payload.payload_json = input.payload_json
  if (input.result_json !== undefined) payload.result_json = input.result_json
  if (input.last_error !== undefined) payload.last_error = normalizeNullableText(input.last_error)
  if (input.started_at !== undefined) payload.started_at = normalizeNullableText(input.started_at)
  if (input.completed_at !== undefined) payload.completed_at = normalizeNullableText(input.completed_at)
  return payload
}

export function getCoreLifecycleTone(
  lifecycle: GameCutDeliverableLifecycle,
): 'muted' | 'warn' | 'info' | 'ok' | 'accent' {
  switch (lifecycle) {
    case 'planned':
    case 'archived':
      return 'muted'
    case 'in_review':
      return 'warn'
    case 'done':
      return 'accent'
    case 'rendering':
    case 'rendered':
    case 'scheduled':
      return 'info'
    case 'ready_to_upload':
    case 'published':
      return 'ok'
  }
}

export function getProductionStatusTone(
  status: GameCutProductionStatus | GameCutJobStatus,
): 'muted' | 'warn' | 'info' | 'ok' | 'danger' {
  switch (status) {
    case 'queued':
    case 'cancelled':
    case 'skipped' as GameCutJobStatus:
      return 'muted'
    case 'paused' as GameCutProductionStatus:
      return 'warn'
    case 'running':
      return 'info'
    case 'completed' as GameCutProductionStatus:
    case 'succeeded' as GameCutJobStatus:
      return 'ok'
    case 'failed':
      return 'danger'
    default:
      return 'muted'
  }
}

export const ALLOWED_VIDEO_EXTENSIONS = [
  '.mp4',
  '.mkv',
  '.mov',
  '.webm',
  '.avi',
  '.m4v',
  '.ts',
  '.m2ts',
  '.mpg',
  '.mpeg',
] as const

export const VIDEO_ACCEPT_ATTRIBUTE = ALLOWED_VIDEO_EXTENSIONS.join(',')

export function formatFileSizeBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes === 0) return '0 B'
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

export function validateVideoFile(
  file: Pick<File, 'name' | 'size' | 'type'>,
  maxBytes?: number,
): string | null {
  const name = file.name?.trim() ?? ''
  if (!name) return 'Selected file must have a filename.'
  const dotIndex = name.lastIndexOf('.')
  const ext = dotIndex >= 0 ? name.slice(dotIndex).toLowerCase() : ''
  if (!ext || !(ALLOWED_VIDEO_EXTENSIONS as readonly string[]).includes(ext)) {
    return `Unsupported video format (${ext || 'no extension'}). Allowed: ${ALLOWED_VIDEO_EXTENSIONS.join(', ')}.`
  }
  const normalizedType = (file.type ?? '').split(';', 1)[0].trim().toLowerCase()
  if (
    normalizedType &&
    !normalizedType.startsWith('video/') &&
    normalizedType !== 'application/octet-stream' &&
    normalizedType !== 'binary/octet-stream'
  ) {
    return `Unsupported file type (${normalizedType}). Please choose a video file.`
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return 'Selected file is empty (0 bytes).'
  }
  if (typeof maxBytes === 'number' && maxBytes > 0 && file.size > maxBytes) {
    return `File exceeds maximum upload size (${formatFileSizeBytes(maxBytes)}).`
  }
  return null
}

export function adaptStorageVolume(volume: BackendStorageVolume): BackendStorageVolume {
  return {
    ...volume,
    mount_verified: Boolean(volume.mount_verified),
    is_online: Boolean(volume.is_online),
    is_default: Boolean(volume.is_default),
  }
}

export interface RawRecordingImportResponse {
  imported_count: number
  skipped_count: number
  error_count: number
  results: Array<
    Omit<RecordingImportResponse['results'][number], 'recording'> & {
      recording: BackendRecording | null
    }
  >
}

export function adaptImportResponse(
  response: RawRecordingImportResponse,
): RecordingImportResponse {
  return {
    ...response,
    results: response.results.map((item) => ({
      ...item,
      recording: item.recording ? adaptRecording(item.recording) : null,
    })),
  }
}

// ---------------------------------------------------------------------------
// Games Catalogue helpers, validation, and payload builders
// ---------------------------------------------------------------------------

export const GAME_SLUG_PATTERN = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/

export const ALLOWED_GAME_IMAGE_EXTENSIONS: readonly string[] = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
]

export const GAME_IMAGE_ACCEPT_ATTRIBUTE = ALLOWED_GAME_IMAGE_EXTENSIONS.join(',')
export const MAX_GAME_IMAGE_BYTES = 5 * 1024 * 1024

export interface GameWriteInput {
  slug: string
  title: string
  platform?: string | null
  genre?: string | null
  developer?: string | null
  release_year?: number | string | null
  description?: string | null
  default_tags?: string[] | null
  image_url?: string | null
}

export interface GameUpdateInput {
  slug?: string
  title?: string
  platform?: string | null
  genre?: string | null
  developer?: string | null
  release_year?: number | string | null
  description?: string | null
  default_tags?: string[] | null
  image_url?: string | null
  image_asset_key?: null
}

export function slugifyGameTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '')
}

export function validateGameSlug(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase()
  if (!cleaned) return 'Slug is required.'
  if (cleaned.length > 120) return 'Slug must be 120 characters or fewer.'
  if (!GAME_SLUG_PATTERN.test(cleaned)) {
    return 'Use lowercase letters, numbers, hyphens, or underscores only (no spaces or slashes).'
  }
  return null
}

export function validateGameImageUrl(raw: string): string | null {
  const cleaned = raw.trim()
  if (!cleaned) return null
  if (cleaned.length > 2048) return 'Image URL must be 2048 characters or fewer.'
  if (/[\x00\r\n]/.test(cleaned)) return 'Image URL contains invalid characters.'
  try {
    const parsed = new URL(cleaned)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'Image URL must start with http:// or https://.'
    }
    if (!parsed.hostname) return 'Image URL must include a valid host.'
    return null
  } catch {
    return 'Enter a valid http:// or https:// image URL.'
  }
}

export function validateGameImageFile(
  file: Pick<File, 'name' | 'type' | 'size'>,
  maxBytes: number = MAX_GAME_IMAGE_BYTES,
): string | null {
  const name = file.name?.trim() ?? ''
  if (!name) return 'Selected image file must have a filename.'
  const dotIndex = name.lastIndexOf('.')
  const ext = dotIndex >= 0 ? name.slice(dotIndex).toLowerCase() : ''
  if (!ext || !ALLOWED_GAME_IMAGE_EXTENSIONS.includes(ext)) {
    return `Unsupported image format (${ext || 'no extension'}). Allowed: ${ALLOWED_GAME_IMAGE_EXTENSIONS.join(', ')}.`
  }
  const normalizedType = (file.type ?? '').split(';', 1)[0].trim().toLowerCase()
  const allowedMimes = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/octet-stream',
    'binary/octet-stream',
  ])
  if (normalizedType && !allowedMimes.has(normalizedType)) {
    return `Unsupported image MIME type (${normalizedType}). Choose a JPEG, PNG, WebP, or GIF image.`
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return 'Selected image file is empty (0 bytes).'
  }
  if (file.size > maxBytes) {
    return `Image exceeds maximum allowed size (${formatFileSizeBytes(maxBytes)}).`
  }
  return null
}

const SAFE_GAME_IMAGE_API_PATH_RE = /^\/api\/gamecut\/games\/\d+\/image(?:\?v=[a-zA-Z0-9._%-]+)?$/

export function normalizeSafeHttpImageUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.trim()
  if (!cleaned || cleaned.length > 2048 || /[\x00-\x1f\x7f]/.test(cleaned)) return null
  try {
    const parsed = new URL(cleaned)
    const scheme =
      parsed.protocol === 'https:' ? 'https:' : parsed.protocol === 'http:' ? 'http:' : null
    if (!scheme || !parsed.host) {
      return null
    }
    return `${scheme}//${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return null
  }
}

export function resolveGameImageUrl(game: BackendGame): string | null {
  const assetKey = typeof game.image_asset_key === 'string' ? game.image_asset_key.trim() : ''
  if (assetKey) {
    const fallbackBase = `/api/gamecut/games/${game.id}/image`
    const base =
      typeof game.resolved_image_url === 'string' &&
      SAFE_GAME_IMAGE_API_PATH_RE.test(game.resolved_image_url)
        ? game.resolved_image_url.split('?', 1)[0]
        : fallbackBase
    return `${base}?v=${encodeURIComponent(assetKey)}`
  }
  const candidate = typeof game.resolved_image_url === 'string' ? game.resolved_image_url.trim() : ''
  if (candidate && SAFE_GAME_IMAGE_API_PATH_RE.test(candidate)) {
    return candidate
  }
  return null
}

export function parseDefaultTagsInput(raw: string): string[] | null {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const part of raw.split(',')) {
    const cleaned = part.trim()
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    tags.push(cleaned)
  }
  return tags.length > 0 ? tags : null
}

export function formatDefaultTagsInput(tags?: string[] | null): string {
  return Array.isArray(tags) ? tags.join(', ') : ''
}

function normalizeOptionalReleaseYear(raw: number | string | null | undefined): number | null {
  if (raw === undefined || raw === null || raw === '') return null
  const num = Number(raw)
  if (!Number.isInteger(num)) {
    throw new Error('Release year must be a whole number.')
  }
  if (num < 1950 || num > 2100) {
    throw new Error('Release year must be between 1950 and 2100.')
  }
  return num
}

export function adaptGame(raw: BackendGame): BackendGame {
  const imageAssetKey =
    typeof raw.image_asset_key === 'string' ? raw.image_asset_key.trim() || null : null
  const candidateResolved =
    typeof raw.resolved_image_url === 'string' ? raw.resolved_image_url.trim() : ''
  const resolved = imageAssetKey
    ? `/api/gamecut/games/${raw.id}/image?v=${encodeURIComponent(imageAssetKey)}`
    : SAFE_GAME_IMAGE_API_PATH_RE.test(candidateResolved)
      ? candidateResolved
      : null
  return {
    ...raw,
    image_url: null,
    image_asset_key: imageAssetKey,
    resolved_image_url: resolved,
  }
}

export function toBackendGameCreatePayload(input: GameWriteInput): Record<string, unknown> {
  const title = input.title.trim()
  if (!title) throw new Error('Game title is required.')
  const slug = input.slug.trim().toLowerCase()
  const slugError = validateGameSlug(slug)
  if (slugError) throw new Error(slugError)
  const imageUrl = normalizeNullableText(input.image_url)
  if (imageUrl) {
    const urlError = validateGameImageUrl(imageUrl)
    if (urlError) throw new Error(urlError)
  }
  return {
    title,
    slug,
    platform: normalizeNullableText(input.platform),
    genre: normalizeNullableText(input.genre),
    developer: normalizeNullableText(input.developer),
    release_year: normalizeOptionalReleaseYear(input.release_year),
    description: normalizeNullableText(input.description),
    default_tags: input.default_tags && input.default_tags.length > 0 ? input.default_tags : null,
    image_url: imageUrl,
  }
}

export function toBackendGameUpdatePayload(input: GameUpdateInput): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if ('title' in input && input.title !== undefined) {
    const title = input.title.trim()
    if (!title) throw new Error('Game title is required.')
    payload.title = title
  }
  if ('slug' in input && input.slug !== undefined) {
    const slug = input.slug.trim().toLowerCase()
    const slugError = validateGameSlug(slug)
    if (slugError) throw new Error(slugError)
    payload.slug = slug
  }
  if ('platform' in input) payload.platform = normalizeNullableText(input.platform)
  if ('genre' in input) payload.genre = normalizeNullableText(input.genre)
  if ('developer' in input) payload.developer = normalizeNullableText(input.developer)
  if ('release_year' in input) {
    payload.release_year = normalizeOptionalReleaseYear(input.release_year)
  }
  if ('description' in input) payload.description = normalizeNullableText(input.description)
  if ('default_tags' in input) {
    payload.default_tags =
      input.default_tags && input.default_tags.length > 0 ? input.default_tags : null
  }
  if ('image_url' in input) {
    const imageUrl = normalizeNullableText(input.image_url)
    if (imageUrl) {
      const urlError = validateGameImageUrl(imageUrl)
      if (urlError) throw new Error(urlError)
    }
    payload.image_url = imageUrl
  }
  if ('image_asset_key' in input && input.image_asset_key === null) {
    payload.image_asset_key = null
  }
  return payload
}
