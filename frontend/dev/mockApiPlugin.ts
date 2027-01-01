import type { Plugin, PreviewServer, ViteDevServer } from 'vite'

type Topic = {
  id: number
  title: string
  description: string | null
  status: string
  created_at: string
  updated_at: string
}
type Content = {
  id: number
  topic_id: number
  title: string
  description: string | null
  content_type: string
  target_duration_seconds: number | null
  status: string
  created_at: string
  updated_at: string
}
type MockWorkflowTemplateStage = {
  id: number
  template_id: number
  key: string
  name: string
  description: string | null
  position: number
  execution_type: 'manual' | 'automated' | 'ai_assisted'
  completion_criteria: string | null
  is_required: boolean
  requires_approval: boolean
  depends_on_stage_ids: number[]
}
type MockWorkflowTemplate = {
  id: number
  name: string
  description: string | null
  content_type: 'long_form' | 'short' | 'demo'
  version: number
  is_active: boolean
  created_at: string
  updated_at: string
  stages: MockWorkflowTemplateStage[]
}
type MockStageInstance = {
  id: number
  workflow_instance_id: number
  stage_key: string
  name: string
  description: string | null
  position: number
  execution_type: 'manual' | 'automated' | 'ai_assisted'
  completion_criteria: string | null
  is_required: boolean
  requires_approval: boolean
  status: 'pending' | 'in_progress' | 'awaiting_approval' | 'completed' | 'failed' | 'skipped'
  notes: string | null
  created_at: string
  updated_at: string
  depends_on_stage_instance_ids: number[]
}
type MockWorkflowInstance = {
  id: number
  production_run_id: number
  template_id: number | null
  template_name: string
  template_version: number
  status: string
  created_at: string
  updated_at: string
  stage_instances: MockStageInstance[]
}
type MockWorkflowActivityEvent = {
  id: number
  workflow_instance_id: number
  stage_instance_id: number | null
  event_type: string
  actor_type: 'human' | 'ai' | 'system'
  actor_name: string | null
  message: string
  created_at: string
}
type ProductionRun = {
  id: number
  content_piece_id: number
  run_number: number
  status: string
  notes: string | null
  started_at: string | null
  completed_at: string | null
  created_at: string
}

type MockVisionReviewStatus = 'pending' | 'in_review' | 'approved' | 'rejected' | 'needs_revision'
type MockVisionReviewDecision = 'candidate' | 'keep' | 'trim' | 'remove'
type MockTimestampMode = 'source' | 'clip'

type MockAnnotationSegment = {
  segment_id: string
  action: 'keep' | 'trim' | 'remove'
  label: string
  start_seconds: number
  end_seconds: number
  notes: string | null
}

type MockAnnotationDocument = {
  schema_version: string
  candidate_key: string
  recording_id: number
  revision_number: number
  parent_sha256: string | null
  review_status: MockVisionReviewStatus
  decision: MockVisionReviewDecision
  timestamp_mode: MockTimestampMode
  summary_note: string | null
  notes: string | null
  labels: string[]
  segments: MockAnnotationSegment[]
  saved_at: string
}

type MockVisionReviewCandidate = {
  id: number
  candidate_key: string
  recording_id: number
  project_id: number | null
  deliverable_id: number | null
  gameplay_event_id: number | null
  title: string
  summary: string | null
  review_status: MockVisionReviewStatus
  decision: MockVisionReviewDecision
  source_start_seconds: number | null
  source_end_seconds: number | null
  review_clip_rel_path: string | null
  thumbnail_rel_path: string | null
  current_revision_number: number
  current_sha256: string | null
  annotation_rel_path: string | null
  created_at: string
  updated_at: string
}

type MockVisionReviewRevision = {
  id: number
  candidate_id: number
  revision_number: number
  sha256: string
  parent_sha256: string | null
  review_status: MockVisionReviewStatus
  decision: MockVisionReviewDecision
  timestamp_mode: MockTimestampMode
  annotation_json: MockAnnotationDocument
  snapshot_rel_path: string | null
  backup_rel_path: string | null
  summary_note: string | null
  created_at: string
}

type MockReviewAiAnalysisStatus = 'disabled' | 'queued' | 'running' | 'completed' | 'failed'
type MockReviewLifecycleStatus =
  | 'draft'
  | 'queued_for_ai'
  | 'manual_review'
  | 'in_review'
  | 'approved'
  | 'rendering'
  | 'rendered'
  | 'failed'
  | 'archived'
type MockReviewRenderStatus = 'not_started' | 'queued' | 'rendering' | 'completed' | 'failed'
type MockProposedEditSource = 'manual' | 'ai_proposal' | 'ai_alternative'
type MockProposedEditAction = 'keep' | 'trim' | 'remove' | 'cut' | 'highlight' | 'reorder' | 'custom'
type MockProposedEditApprovalStatus = 'pending' | 'approved' | 'rejected'
type MockEditPlanRevisionSource = 'manual' | 'ai_proposal' | 'approval_update'

type MockVisionReviewRecordingLink = {
  id: number
  review_id: number
  recording_id: number
  sort_order: number
  created_at: string
}

type MockVisionReviewProposedEdit = {
  id: number
  review_id: number
  recording_id: number | null
  candidate_id: number | null
  source: MockProposedEditSource
  action: MockProposedEditAction
  title: string
  rationale: string | null
  start_seconds: number | null
  end_seconds: number | null
  approval_status: MockProposedEditApprovalStatus
  alternative_group_key: string | null
  is_selected_alternative: boolean
  sort_order: number
  metadata_json: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

type MockVisionReviewEditPlanRevision = {
  id: number
  review_id: number
  revision_number: number
  sha256: string
  parent_sha256: string | null
  source: MockEditPlanRevisionSource
  lifecycle_status: MockReviewLifecycleStatus
  instructions_snapshot: string | null
  plan_json: Record<string, unknown>
  summary_note: string | null
  created_at: string
}

type MockVisionReview = {
  id: number
  name: string
  instructions: string | null
  ai_review_enabled: boolean
  ai_analysis_status: MockReviewAiAnalysisStatus
  ai_analysis_error: string | null
  lifecycle_status: MockReviewLifecycleStatus
  project_id: number | null
  deliverable_id: number | null
  production_id: number | null
  render_status: MockReviewRenderStatus
  render_output_path: string | null
  scheduled_upload_at: string | null
  current_revision_number: number
  current_revision_sha256: string | null
  created_at: string
  updated_at: string
}

type MockDeliverableType = 'full_video' | 'short'
type MockLifecycle =
  | 'planned'
  | 'in_review'
  | 'done'
  | 'rendering'
  | 'rendered'
  | 'ready_to_upload'
  | 'scheduled'
  | 'published'

type MockRevision = {
  revision_id: string
  revision_number: number
  created_at: string
  approved_at: string | null
  status: 'draft' | 'approved' | 'superseded'
  source_annotation_sha256: string
  summary_note: string
  plan: Record<string, unknown>
}

type MockPublishing = {
  title: string
  description: string
  tags: string[]
  category: string
  playlist: string
  thumbnail_source: 'none' | 'manual' | 'ai_pending'
  thumbnail_data_url: string | null
  thumbnail_filename: string | null
  visibility: 'public' | 'unlisted' | 'private'
  publish_mode: 'immediate' | 'scheduled'
  scheduled_date: string | null
  scheduled_time: string | null
  last_error: string | null
  scheduled_calendar_event_id: string | null
  updated_at: string
  is_mock: true
}

type MockDeliverable = {
  id: string
  project_id: string
  type: MockDeliverableType
  title: string
  description: string
  source_recording_ids: number[]
  primary_candidate_id: string | null
  editing_instructions: string
  highlight_moment: string
  target_duration_seconds: number | null
  aspect_ratio: '16:9' | '9:16'
  lifecycle: MockLifecycle
  review_done: boolean
  active_revision_number: number
  last_reviewed_at: string | null
  revisions: MockRevision[]
  latest_render_id: string | null
  publishing: MockPublishing | null
  created_at: string
  updated_at: string
  is_mock: true
}

type MockReviewProject = {
  id: string
  title: string
  description: string
  creative_direction: string
  editing_preferences: string
  source_recording_ids: number[]
  deliverables: MockDeliverable[]
  created_at: string
  updated_at: string
  is_mock: true
}

type MockRenderJob = {
  id: string
  project_id: string
  deliverable_id: string
  deliverable_title: string
  deliverable_type: MockDeliverableType
  revision_number: number
  status: 'queued' | 'rendering' | 'completed' | 'failed'
  progress_pct: number
  output_filename: string | null
  output_duration_seconds: number | null
  output_size_bytes: number | null
  output_resolution: string | null
  error_message: string | null
  created_at: string
  completed_at: string | null
  is_mock: true
}

type MockCoreGame = {
  id: number
  slug: string
  title: string
  platform: string | null
  genre: string | null
  developer: string | null
  release_year: number | null
  description: string | null
  default_tags: string[] | null
  image_url: string | null
  image_asset_key: string | null
  resolved_image_url: string | null
  created_at: string
  updated_at: string
}

type MockCoreMediaMetadata = {
  id: number
  recording_id: number
  container_format: string | null
  video_codec: string | null
  video_profile: string | null
  width: number | null
  height: number | null
  fps: number | null
  frame_count: number | null
  bit_rate_bps: number | null
  pixel_format: string | null
  color_space: string | null
  color_transfer: string | null
  color_primaries: string | null
  is_hdr: boolean
  hdr_format: string | null
  audio_codec: string | null
  audio_sample_rate_hz: number | null
  audio_channels: number | null
  audio_track_count: number | null
  subtitle_track_count: number | null
  raw_probe_json: Record<string, unknown> | null
  probed_at: string | null
  created_at: string
  updated_at: string
}

type MockCoreRecording = {
  id: number
  game_id: number | null
  storage_volume_id: number | null
  filename: string
  original_filename: string | null
  relative_path: string
  source_path?: string | null
  volume_identity?: string | null
  file_extension?: string | null
  media_type?: string | null
  sha256: string | null
  file_size_bytes: number | null
  source_mtime_ns?: number | null
  source_modified_at?: string | null
  source_device_id?: string | null
  source_inode?: string | null
  fingerprint_status?: 'pending' | 'in_progress' | 'ready' | 'failed'
  fingerprint_progress_pct?: number
  fingerprint_error?: string | null
  last_verified_at?: string | null
  duration_seconds: number | null
  availability:
    | 'available'
    | 'missing'
    | 'disconnected'
    | 'changed'
    | 'unverified'
    | 'offline'
    | 'archived'
    | 'pending_ingest'
  review_status: 'unreviewed' | 'in_review' | 'reviewed' | 'flagged' | 'archived'
  workflow_status?: 'active' | 'completed'
  completed_at?: string | null
  recorded_at: string | null
  ingested_at: string | null
  is_deleted: boolean
  file_verified: boolean
  notes: string | null
  media_metadata: MockCoreMediaMetadata | null
  file_versions: Array<Record<string, unknown>>
  created_at: string
  updated_at: string
}

type MockCoreDeliverable = {
  id: number
  project_id: number
  title: string
  deliverable_type: 'full_video' | 'short' | 'clip' | 'teaser' | 'compilation'
  description: string | null
  editing_instructions: string | null
  aspect_ratio: '16:9' | '9:16' | '1:1' | '4:5'
  target_duration_seconds: number | null
  target_resolution: string | null
  lifecycle:
    | 'planned'
    | 'in_review'
    | 'done'
    | 'rendering'
    | 'rendered'
    | 'ready_to_upload'
    | 'scheduled'
    | 'published'
    | 'archived'
  review_done: boolean
  platform: string
  sort_order: number
  scheduled_for: string | null
  published_at: string | null
  external_video_id: string | null
  external_url: string | null
  created_at: string
  updated_at: string
}

type MockCoreProjectRecordingLink = {
  id: number
  project_id: number
  recording_id: number
  sort_order: number
  role: 'primary' | 'b_roll' | 'audio_only' | 'reference' | 'supplemental'
  notes: string | null
  created_at: string
}

type MockCoreProject = {
  id: number
  game_id: number | null
  name: string
  slug: string | null
  description: string | null
  creative_direction: string | null
  editing_preferences: string | null
  status: 'draft' | 'active' | 'on_hold' | 'in_review' | 'completed' | 'archived'
  target_publish_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
}

type MockCoreJobAttempt = {
  id: number
  production_job_id: number
  attempt_number: number
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out'
  worker_id: string | null
  exit_code: number | null
  error_code: string | null
  error_message: string | null
  log_path: string | null
  metrics_json: Record<string, unknown> | null
  duration_ms: number | null
  started_at: string
  finished_at: string | null
  created_at: string
}

type MockCoreProductionJob = {
  id: number
  production_id: number
  job_key: string
  job_type:
    | 'probe'
    | 'transcribe'
    | 'visual_sample'
    | 'analyze'
    | 'plan'
    | 'render'
    | 'encode'
    | 'thumbnail'
    | 'export'
    | 'upload'
    | 'custom'
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'skipped'
  sort_order: number
  priority: number
  max_attempts: number
  progress_pct: number
  payload_json: Record<string, unknown> | null
  result_json: Record<string, unknown> | null
  last_error: string | null
  started_at: string | null
  completed_at: string | null
  attempts: MockCoreJobAttempt[]
  created_at: string
  updated_at: string
}

type MockCoreProduction = {
  id: number
  project_id: number
  deliverable_id: number | null
  analysis_plan_id: number | null
  run_number: number
  name: string
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled'
  progress_pct: number
  output_path: string | null
  output_size_bytes: number | null
  error_message: string | null
  started_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
}

type MockStorageVolume = {
  id: number
  name: string
  volume_key: string
  mount_path: string
  volume_type: 'local' | 'external' | 'nas' | 'cloud' | 'archive' | 'other'
  is_online: boolean
  is_default: boolean
  mount_verified: boolean
  is_approved: boolean
  is_writable: boolean
  access_mode: 'read_write' | 'read_only' | 'permission_denied' | 'unavailable'
  unavailable_reason: string | null
  permission_guidance?: string | null
  total_bytes: number | null
  used_bytes: number | null
  free_bytes: number | null
  last_scanned_at: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

type MockStorageMediaFile = {
  relative_path: string
  filename: string
  extension: string
  file_size_bytes: number
  modified_at: string
  storage_volume_id: number | null
  sha256: string
}

export type MockRequest = {
  method?: string
  url?: string
  headers?: Record<string, string | string[] | undefined>
  on: (event: string, listener: (chunk?: unknown) => void) => void
}

export type MockResponse = {
  statusCode: number
  setHeader: (name: string, value: string) => void
  end: (body?: string | Uint8Array) => void
}

export type MockHandlerOptions = {
  mediaRootsConfigured?: number
}

export type MockMiddleware = (req: MockRequest, res: MockResponse, next: () => void) => Promise<void>

function sendJson(res: MockResponse, status: number, body?: unknown) {
  res.statusCode = status
  res.setHeader('X-DeveloperHub-Api-Mode', 'mock')
  if (status === 204) {
    res.end()
    return
  }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

const MOCK_GAME_SLUG_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/
const MOCK_GAME_IMAGE_MAX_BYTES = 5 * 1024 * 1024
const MOCK_GAME_IMAGE_EXT_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}
const MOCK_GAME_IMAGE_FORMAT_INFO: Record<string, { ext: string; mime: string }> = {
  jpeg: { ext: '.jpg', mime: 'image/jpeg' },
  png: { ext: '.png', mime: 'image/png' },
  webp: { ext: '.webp', mime: 'image/webp' },
  gif: { ext: '.gif', mime: 'image/gif' },
}

function validateMockGameSlug(raw: unknown): { value?: string; error?: string } {
  if (typeof raw !== 'string') return { error: 'slug is required.' }
  const cleaned = raw.trim().toLowerCase()
  if (!cleaned) return { error: 'Slug cannot be empty.' }
  if (cleaned.length > 120) return { error: 'Slug must be 120 characters or fewer.' }
  if (!MOCK_GAME_SLUG_RE.test(cleaned)) {
    return { error: 'Slug must be URL-safe (lowercase letters, numbers, hyphens, or underscores).' }
  }
  return { value: cleaned }
}

function isPrivateOrLocalMockHost(rawHost: string): boolean {
  const lower = rawHost.trim().toLowerCase().replace(/\.$/, '')
  if (!lower) return true
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) {
    return true
  }
  if (lower === '::1' || lower === '[::1]') return true
  const bare = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower
  const ipv4Match = bare.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4Match) {
    const a = Number(ipv4Match[1])
    const b = Number(ipv4Match[2])
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 192 && b === 168) return true
    if (a === 172 && b >= 16 && b <= 31) return true
  }
  return false
}

function validateMockGameImageUrl(raw: unknown): { value: string | null; error?: string } {
  if (raw === null || raw === undefined) return { value: null }
  if (typeof raw !== 'string') return { value: null, error: 'Image URL must be a string.' }
  const cleaned = raw.trim()
  if (!cleaned) return { value: null }
  if (cleaned.length > 2048) return { value: null, error: 'Image URL must be 2048 characters or fewer.' }
  if (/[\x00\r\n]/.test(cleaned)) {
    return { value: null, error: 'Image URL contains invalid control characters.' }
  }
  const match = cleaned.match(/^https?:\/\/([^\s/?#]+)(?:[/?#][^\s]*)?$/i)
  if (!match) {
    return { value: null, error: 'Image URL must be a valid http:// or https:// URL.' }
  }
  const authority = match[1]
  if (authority.includes('@')) {
    return { value: null, error: 'Image URL must not include embedded credentials.' }
  }
  const hostOnly = authority.startsWith('[')
    ? authority.slice(0, authority.indexOf(']') + 1)
    : authority.split(':', 1)[0]
  if (isPrivateOrLocalMockHost(hostOnly)) {
    return { value: null, error: 'Image URL host must be a public address.' }
  }
  return { value: cleaned }
}

// Minimal valid 1x1 WebP image used in mock mode when ingesting external image URLs.
const MOCK_MANAGED_WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
  0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00,
  0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe,
  0x07, 0x00,
])

function detectMockImageFormat(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp'
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'gif'
  }
  return null
}

function serializeMockGame(game: MockCoreGame): MockCoreGame {
  return {
    ...game,
    image_url: null,
    resolved_image_url: game.image_asset_key
      ? `/api/gamecut/games/${game.id}/image?v=${game.image_asset_key}`
      : null,
  }
}

function mockIfNoneMatchMatches(headerValue: string | null | undefined, etag: string): boolean {
  if (!headerValue) return false
  const target = etag.trim()
  return headerValue.split(',').some((part) => {
    let token = part.trim()
    if (token === '*') return true
    if (token.startsWith('W/')) token = token.slice(2).trim()
    return token === target
  })
}

let nextMockGameImageSeq = 1

function generateMockGameImageKey(ext: string): string {
  const seed = encodeUtf8(`game-image:${Date.now()}:${nextMockGameImageSeq++}`)
  const hex = computeMockBytesHash(seed).slice(0, 32)
  return `${hex}${ext}`
}

function readJson(req: MockRequest): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk) => {
      if (chunk) raw += String(chunk)
    })
    req.on('end', () => {
      if (!raw) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>)
      } catch {
        resolve({})
      }
    })
  })
}

const MOCK_ALLOWED_VIDEO_EXTENSIONS = [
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

function encodeUtf8(str: string): Uint8Array {
  const bytes: number[] = []
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i)
    if (code < 0x80) {
      bytes.push(code)
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff))
        i += 1
        bytes.push(
          0xf0 | (code >> 18),
          0x80 | ((code >> 12) & 0x3f),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f),
        )
      } else {
        bytes.push(0xef, 0xbf, 0xbd)
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    }
  }
  return new Uint8Array(bytes)
}

function decodeUtf8(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) {
    const b1 = bytes[i]
    if (b1 < 0x80) {
      out += String.fromCharCode(b1)
    } else if ((b1 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const b2 = bytes[++i] & 0x3f
      out += String.fromCharCode(((b1 & 0x1f) << 6) | b2)
    } else if ((b1 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const b2 = bytes[++i] & 0x3f
      const b3 = bytes[++i] & 0x3f
      out += String.fromCharCode(((b1 & 0x0f) << 12) | (b2 << 6) | b3)
    } else if ((b1 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const b2 = bytes[++i] & 0x3f
      const b3 = bytes[++i] & 0x3f
      const b4 = bytes[++i] & 0x3f
      const cp = (((b1 & 0x07) << 18) | (b2 << 12) | (b3 << 6) | b4) - 0x10000
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
    } else {
      out += '\ufffd'
    }
  }
  return out
}

function readRawBytes(req: MockRequest): Promise<Uint8Array> {
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = []
    let total = 0
    req.on('data', (chunk) => {
      if (!chunk) return
      let bytes: Uint8Array
      if (chunk instanceof Uint8Array) {
        bytes = chunk
      } else if (typeof chunk === 'string') {
        bytes = encodeUtf8(chunk)
      } else {
        bytes = encodeUtf8(String(chunk))
      }
      chunks.push(bytes)
      total += bytes.length
    })
    req.on('end', () => {
      const merged = new Uint8Array(total)
      let offset = 0
      for (const c of chunks) {
        merged.set(c, offset)
        offset += c.length
      }
      resolve(merged)
    })
  })
}

function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, fromIndex: number): number {
  outer: for (let i = fromIndex; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}

type ParsedMultipart = {
  fields: Record<string, string>
  file: { filename: string; contentType: string; bytes: Uint8Array } | null
}

function parseMultipartBody(body: Uint8Array, contentTypeHeader: string): ParsedMultipart | null {
  const boundaryMatch = contentTypeHeader.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
  if (!boundaryMatch) return null
  const boundary = boundaryMatch[1] ?? boundaryMatch[2]
  if (!boundary) return null

  const delimiter = encodeUtf8(`--${boundary}`)
  const headerSep = encodeUtf8('\r\n\r\n')
  const fields: Record<string, string> = {}
  let file: ParsedMultipart['file'] = null

  let pos = indexOfBytes(body, delimiter, 0)
  while (pos !== -1) {
    pos += delimiter.length
    if (body[pos] === 45 && body[pos + 1] === 45) break // "--" closing boundary
    if (body[pos] === 13 && body[pos + 1] === 10) pos += 2 // skip CRLF
    const nextPos = indexOfBytes(body, delimiter, pos)
    if (nextPos === -1) break
    let partEnd = nextPos
    if (body[partEnd - 2] === 13 && body[partEnd - 1] === 10) partEnd -= 2
    const part = body.subarray(pos, partEnd)
    const sepIdx = indexOfBytes(part, headerSep, 0)
    if (sepIdx !== -1) {
      const headerText = decodeUtf8(part.subarray(0, sepIdx))
      const payloadBytes = part.subarray(sepIdx + headerSep.length)
      const dispMatch = headerText.match(/content-disposition:\s*form-data;\s*([^\r\n]+)/i)
      const nameMatch = dispMatch?.[1].match(/name="([^"]+)"/i)
      const fileMatch = dispMatch?.[1].match(/filename="([^"]*)"/i)
      const ctMatch = headerText.match(/content-type:\s*([^\r\n]+)/i)
      const fieldName = nameMatch?.[1]
      if (fieldName) {
        if (fileMatch) {
          file = {
            filename: fileMatch[1],
            contentType: (ctMatch?.[1] ?? 'application/octet-stream').trim(),
            bytes: payloadBytes,
          }
        } else {
          fields[fieldName] = decodeUtf8(payloadBytes).trim()
        }
      }
    }
    pos = nextPos
  }
  return { fields, file }
}

function validateMockRelativePath(raw: string, allowEmpty = false): string | null {
  const cleaned = raw.trim()
  if (!cleaned) return allowEmpty ? '' : null
  if (cleaned.includes('\0') || cleaned.includes('\\')) return null
  if (/^[A-Za-z]:/.test(cleaned) || cleaned.startsWith('/')) return null
  const parts = cleaned.split('/').filter((segment) => segment && segment !== '.')
  if (parts.some((segment) => segment === '..')) return null
  return parts.join('/')
}

function sanitizeMockUploadFilename(raw: string): string | null {
  const base = raw.trim().replace(/\\/g, '/').split('/').pop()?.trim() ?? ''
  if (!base || base === '.' || base === '..') return null
  const dotIdx = base.lastIndexOf('.')
  if (dotIdx <= 0) return null
  const ext = base.slice(dotIdx).toLowerCase()
  if (!(MOCK_ALLOWED_VIDEO_EXTENSIONS as readonly string[]).includes(ext)) return null
  const stem = base
    .slice(0, dotIdx)
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
  return `${stem || 'recording'}${ext}`
}

function computeMockBytesHash(bytes: Uint8Array): string {
  const seeds = [0x811c9dc5, 0x01000193, 0x9e3779b1, 0x85ebca77, 0xc2b2ae3d, 0x27d4eb2f, 0x165667b1, 0x7f4a7c15]
  return seeds
    .map((seed, idx) => {
      let h = seed >>> 0
      for (let i = 0; i < bytes.length; i += 1) {
        h ^= (bytes[i] + idx * 31) & 0xff
        h = Math.imul(h, 0x01000193) >>> 0
      }
      return h.toString(16).padStart(8, '0')
    })
    .join('')
}

function getQueryParam(queryString: string, key: string): string | null {
  for (const part of queryString.split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const k = eq === -1 ? part : part.slice(0, eq)
    if (decodeURIComponent(k) === key) {
      return eq === -1 ? '' : decodeURIComponent(part.slice(eq + 1))
    }
  }
  return null
}

function computeMockSha256(payload: unknown): string {
  // Deterministic 64-hex digest for in-memory mock concurrency (no node:crypto dependency).
  const text = JSON.stringify(payload)
  const seeds = [0x811c9dc5, 0x01000193, 0x9e3779b1, 0x85ebca77, 0xc2b2ae3d, 0x27d4eb2f, 0x165667b1, 0x7f4a7c15]
  return seeds
    .map((seed, idx) => {
      let h = seed >>> 0
      for (let i = 0; i < text.length; i++) {
        h ^= (text.charCodeAt(i) + idx * 31) & 0xff
        h = Math.imul(h, 0x01000193) >>> 0
      }
      return h.toString(16).padStart(8, '0')
    })
    .join('')
}

function getHeaderValue(req: MockRequest, name: string): string | null {
  if (!req.headers) return null
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(req.headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v[0] ?? null
      return v ?? null
    }
  }
  return null
}

function parseMockByteRange(
  rangeHeader: string | null,
  fileSize: number,
): { start: number; end: number; contentLength: number; isPartial: boolean } | { error: string } {
  if (!rangeHeader || !rangeHeader.trim()) {
    return { start: 0, end: Math.max(0, fileSize - 1), contentLength: fileSize, isPartial: false }
  }
  const trimmed = rangeHeader.trim()
  const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed)
  if (!match || (!match[1] && !match[2])) {
    return { error: `Invalid Range header: ${trimmed}` }
  }
  if (fileSize <= 0) {
    return { error: 'Requested range not satisfiable for empty media file.' }
  }
  const [, startRaw, endRaw] = match
  if (!startRaw && endRaw) {
    const suffix = Number(endRaw)
    if (!Number.isFinite(suffix) || suffix <= 0) {
      return { error: 'Invalid suffix byte range.' }
    }
    const len = Math.min(suffix, fileSize)
    const start = fileSize - len
    return { start, end: fileSize - 1, contentLength: len, isPartial: true }
  }
  const start = Number(startRaw)
  if (!Number.isFinite(start) || start >= fileSize) {
    return { error: 'Requested range start exceeds file size.' }
  }
  const end = endRaw ? Math.min(Number(endRaw), fileSize - 1) : fileSize - 1
  if (!Number.isFinite(end) || end < start) {
    return { error: 'Requested range end is before range start.' }
  }
  return { start, end, contentLength: end - start + 1, isPartial: true }
}

const VALID_VR_STATUSES = new Set<MockVisionReviewStatus>([
  'pending',
  'in_review',
  'approved',
  'rejected',
  'needs_revision',
])
const VALID_VR_DECISIONS = new Set<MockVisionReviewDecision>(['candidate', 'keep', 'trim', 'remove'])
const VALID_SEGMENT_ACTIONS = new Set<'keep' | 'trim' | 'remove'>(['keep', 'trim', 'remove'])
const SAFE_CANDIDATE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/

function createInitialMockStore() {
  const seedTimestamp = '2026-12-26T09:00:00Z'
  const topics: Topic[] = [
    {
      id: 1,
      title: '[Mock] TypeScript Fundamentals',
      description: 'Sample topic for UI preview in Google AI Studio mock mode.',
      status: 'active',
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
    {
      id: 2,
      title: '[Mock] FastAPI Proxy Patterns',
      description: 'Sample topic demonstrating search and editing without a local backend.',
      status: 'active',
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const content: Content[] = [
    {
      id: 1,
      topic_id: 1,
      title: '[Mock] Strict Typing Walkthrough',
      description: 'Preview content piece stored in memory only.',
      content_type: 'long_form',
      target_duration_seconds: 900,
      status: 'planned',
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
    {
      id: 2,
      topic_id: 2,
      title: '[Mock] Dual-Environment Setup Short',
      description: 'Preview short demonstrating workflow runs.',
      content_type: 'short',
      target_duration_seconds: 60,
      status: 'idea',
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const workflowTemplates: MockWorkflowTemplate[] = [
    {
      id: 1,
      name: '[Mock] Long-form Tutorial Pipeline',
      description: 'Sample workflow template for preview mode.',
      content_type: 'long_form',
      version: 1,
      is_active: true,
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
      stages: [
        {
          id: 1,
          template_id: 1,
          key: 'script',
          name: 'Script',
          description: 'Draft outline and talking points.',
          position: 1,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: false,
          depends_on_stage_ids: [],
        },
        {
          id: 2,
          template_id: 1,
          key: 'record',
          name: 'Record',
          description: 'Capture narration and screen demo.',
          position: 2,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: false,
          depends_on_stage_ids: [1],
        },
        {
          id: 3,
          template_id: 1,
          key: 'edit',
          name: 'Edit',
          description: 'Optional pacing and polish pass.',
          position: 3,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: false,
          requires_approval: false,
          depends_on_stage_ids: [2],
        },
        {
          id: 4,
          template_id: 1,
          key: 'review',
          name: 'Review',
          description: 'Final approval before publishing.',
          position: 4,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: true,
          depends_on_stage_ids: [2],
        },
      ],
    },
    {
      id: 2,
      name: '[Mock] Short Video Pipeline',
      description: 'Compact template for short-form previews.',
      content_type: 'short',
      version: 1,
      is_active: true,
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
      stages: [
        {
          id: 5,
          template_id: 2,
          key: 'outline',
          name: 'Outline',
          description: 'Hook and key takeaway.',
          position: 1,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: false,
          depends_on_stage_ids: [],
        },
        {
          id: 6,
          template_id: 2,
          key: 'record',
          name: 'Record',
          description: 'Record vertical take.',
          position: 2,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: false,
          depends_on_stage_ids: [5],
        },
        {
          id: 7,
          template_id: 2,
          key: 'review',
          name: 'Review',
          description: 'Approve final cut.',
          position: 3,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: true,
          depends_on_stage_ids: [6],
        },
      ],
    },
  ]

  const runs: ProductionRun[] = []
  const workflows: MockWorkflowInstance[] = []
  const workflowActivityEvents: MockWorkflowActivityEvent[] = []

  const recordings = [
    {
      id: 1,
      filename: 'mock-session-01.mp4',
      duration_seconds: 1840,
      file_size_bytes: 2_684_354_560,
      availability: 'mock',
      video: { width: 3840, height: 2160, codec: 'hevc' },
      hdr: { type: 'HDR10' },
    },
    {
      id: 2,
      filename: 'mock-session-02.mp4',
      duration_seconds: 960,
      file_size_bytes: 1_288_490_188,
      availability: 'mock',
      video: { width: 1920, height: 1080, codec: 'h264' },
      hdr: {},
    },
    {
      id: 3,
      filename: 'mock-boss-run-03.mp4',
      duration_seconds: 1290,
      file_size_bytes: 1_932_735_283,
      availability: 'mock',
      video: { width: 2560, height: 1440, codec: 'hevc' },
      hdr: { type: 'HDR10' },
    },
  ]

  const projects = [
    {
      id: 1,
      name: '[Mock] Highlight Reel',
      description: 'Preview project shown in Google AI Studio mock mode.',
      game_title: 'Sample Game',
      recordings_count: 3,
    },
  ]

  const coreGames: MockCoreGame[] = [
    {
      id: 1,
      slug: 'sample-game',
      title: 'Sample Game',
      platform: 'PC',
      genre: 'Action RPG',
      developer: 'Mock Studio',
      release_year: 2025,
      description: 'Mock game catalog entry for AI Studio preview mode.',
      default_tags: ['mock', 'gameplay'],
      image_url: null,
      image_asset_key: null,
      resolved_image_url: null,
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const coreGameImages = new Map<string, { bytes: Uint8Array; mediaType: string }>()

  const coreRecordings: MockCoreRecording[] = [
    {
      id: 1,
      game_id: 1,
      storage_volume_id: 1,
      filename: 'mock-session-01.mp4',
      original_filename: 'OBS_2026-12-20_session-01.mp4',
      relative_path: 'captures/sample-game/mock-session-01.mp4',
      sha256: 'mocksha01',
      duration_seconds: 1840,
      file_size_bytes: 2_684_354_560,
      availability: 'pending_ingest',
      review_status: 'in_review',
      recorded_at: seedTimestamp,
      ingested_at: null,
      is_deleted: false,
      file_verified: false,
      notes: 'Mock capture entry for preview mode.',
      media_metadata: {
        id: 1,
        recording_id: 1,
        container_format: 'mp4',
        video_codec: 'hevc',
        video_profile: 'Main 10',
        width: 3840,
        height: 2160,
        fps: 60,
        frame_count: 110400,
        bit_rate_bps: 11_670_000,
        pixel_format: 'yuv420p10le',
        color_space: 'bt2020nc',
        color_transfer: 'smpte2084',
        color_primaries: 'bt2020',
        is_hdr: true,
        hdr_format: 'HDR10',
        audio_codec: 'aac',
        audio_sample_rate_hz: 48000,
        audio_channels: 2,
        audio_track_count: 2,
        subtitle_track_count: 0,
        raw_probe_json: null,
        probed_at: seedTimestamp,
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      file_versions: [],
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
    {
      id: 2,
      game_id: 1,
      storage_volume_id: 1,
      filename: 'mock-session-02.mp4',
      original_filename: 'OBS_2026-12-21_session-02.mp4',
      relative_path: 'captures/sample-game/mock-session-02.mp4',
      sha256: 'mocksha02',
      duration_seconds: 960,
      file_size_bytes: 1_288_490_188,
      availability: 'available',
      review_status: 'reviewed',
      recorded_at: seedTimestamp,
      ingested_at: seedTimestamp,
      is_deleted: false,
      file_verified: false,
      notes: null,
      media_metadata: {
        id: 2,
        recording_id: 2,
        container_format: 'mp4',
        video_codec: 'h264',
        video_profile: 'High',
        width: 1920,
        height: 1080,
        fps: 60,
        frame_count: 57600,
        bit_rate_bps: 10_730_000,
        pixel_format: 'yuv420p',
        color_space: 'bt709',
        color_transfer: 'bt709',
        color_primaries: 'bt709',
        is_hdr: false,
        hdr_format: null,
        audio_codec: 'aac',
        audio_sample_rate_hz: 48000,
        audio_channels: 2,
        audio_track_count: 1,
        subtitle_track_count: 0,
        raw_probe_json: null,
        probed_at: seedTimestamp,
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      file_versions: [],
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
    {
      id: 3,
      game_id: 1,
      storage_volume_id: 1,
      filename: 'mock-boss-run-03.mp4',
      original_filename: 'OBS_2026-12-22_boss-run-03.mp4',
      relative_path: 'captures/sample-game/mock-boss-run-03.mp4',
      sha256: 'mocksha03',
      duration_seconds: 1290,
      file_size_bytes: 1_932_735_283,
      availability: 'available',
      review_status: 'unreviewed',
      recorded_at: seedTimestamp,
      ingested_at: seedTimestamp,
      is_deleted: false,
      file_verified: false,
      notes: null,
      media_metadata: {
        id: 3,
        recording_id: 3,
        container_format: 'mp4',
        video_codec: 'hevc',
        video_profile: 'Main 10',
        width: 2560,
        height: 1440,
        fps: 60,
        frame_count: 77400,
        bit_rate_bps: 11_980_000,
        pixel_format: 'yuv420p10le',
        color_space: 'bt2020nc',
        color_transfer: 'smpte2084',
        color_primaries: 'bt2020',
        is_hdr: true,
        hdr_format: 'HDR10',
        audio_codec: 'aac',
        audio_sample_rate_hz: 48000,
        audio_channels: 2,
        audio_track_count: 1,
        subtitle_track_count: 0,
        raw_probe_json: null,
        probed_at: seedTimestamp,
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      file_versions: [],
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
    {
      id: 4,
      game_id: 1,
      storage_volume_id: 1,
      filename: 'mock-offline-archive-04.mp4',
      original_filename: 'OBS_2026-12-18_archive-04.mp4',
      relative_path: 'captures/sample-game/mock-offline-archive-04.mp4',
      sha256: 'mocksha04',
      duration_seconds: 600,
      file_size_bytes: 524_288_000,
      availability: 'offline',
      review_status: 'unreviewed',
      recorded_at: seedTimestamp,
      ingested_at: seedTimestamp,
      is_deleted: false,
      file_verified: false,
      notes: 'Offline drive recording used to verify unavailable video rejection.',
      media_metadata: null,
      file_versions: [],
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const coreProjects: MockCoreProject[] = [
    {
      id: 1,
      game_id: 1,
      name: '[Mock] Highlight Reel',
      slug: 'mock-highlight-reel',
      description: 'Preview project shown in Google AI Studio mock mode.',
      creative_direction: 'Fast pacing, tight opening hook',
      editing_preferences: 'Trim menu pauses, preserve boss audio',
      status: 'active',
      target_publish_at: null,
      completed_at: null,
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const coreProjectRecordingLinks: MockCoreProjectRecordingLink[] = [
    {
      id: 1,
      project_id: 1,
      recording_id: 1,
      sort_order: 0,
      role: 'primary',
      notes: null,
      created_at: seedTimestamp,
    },
    {
      id: 2,
      project_id: 1,
      recording_id: 2,
      sort_order: 1,
      role: 'supplemental',
      notes: null,
      created_at: seedTimestamp,
    },
    {
      id: 3,
      project_id: 1,
      recording_id: 3,
      sort_order: 2,
      role: 'primary',
      notes: null,
      created_at: seedTimestamp,
    },
  ]

  const coreDeliverables: MockCoreDeliverable[] = [
    {
      id: 1,
      project_id: 1,
      title: '[Mock] Full Highlight Cut',
      deliverable_type: 'full_video',
      description: 'Sample 16:9 deliverable in unified GameCut Core schema.',
      editing_instructions: 'Keep boss splits intact.',
      aspect_ratio: '16:9',
      target_duration_seconds: 600,
      target_resolution: '1920x1080',
      lifecycle: 'in_review',
      review_done: false,
      platform: 'youtube',
      sort_order: 0,
      scheduled_for: null,
      published_at: null,
      external_video_id: null,
      external_url: null,
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const coreProductions: MockCoreProduction[] = [
    {
      id: 1,
      project_id: 1,
      deliverable_id: 1,
      analysis_plan_id: null,
      run_number: 1,
      name: '[Mock] Initial Metadata Run',
      status: 'queued',
      progress_pct: 0,
      output_path: null,
      output_size_bytes: null,
      error_message: null,
      started_at: null,
      completed_at: null,
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const coreProductionJobs: MockCoreProductionJob[] = [
    {
      id: 1,
      production_id: 1,
      job_key: 'probe-source',
      job_type: 'probe',
      status: 'queued',
      sort_order: 0,
      priority: 0,
      max_attempts: 3,
      progress_pct: 0,
      payload_json: null,
      result_json: null,
      last_error: null,
      started_at: null,
      completed_at: null,
      attempts: [],
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const visionCandidates: MockVisionReviewCandidate[] = [
    {
      id: 1,
      candidate_key: 'MOCK-C001',
      recording_id: 1,
      project_id: 1,
      deliverable_id: 1,
      gameplay_event_id: null,
      title: 'Opening encounter highlight',
      summary: 'High-tempo opening combat sequence from Session 01.',
      review_status: 'pending',
      decision: 'candidate',
      source_start_seconds: 12,
      source_end_seconds: 56,
      review_clip_rel_path: 'clips/mock-c001.mp4',
      thumbnail_rel_path: 'thumbs/mock-c001.jpg',
      current_revision_number: 1,
      current_sha256: null,
      annotation_rel_path: 'annotations/MOCK-C001.json',
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
    {
      id: 2,
      candidate_key: 'MOCK-C002',
      recording_id: 2,
      project_id: 1,
      deliverable_id: 1,
      gameplay_event_id: null,
      title: 'NPC briefing cutscene',
      summary: 'Story dialogue transition with clean audio cues.',
      review_status: 'in_review',
      decision: 'keep',
      source_start_seconds: 40,
      source_end_seconds: 82,
      review_clip_rel_path: null,
      thumbnail_rel_path: null,
      current_revision_number: 1,
      current_sha256: null,
      annotation_rel_path: 'annotations/MOCK-C002.json',
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
    {
      id: 3,
      candidate_key: 'MOCK-C003',
      recording_id: 3,
      project_id: 1,
      deliverable_id: null,
      gameplay_event_id: null,
      title: 'Boss phase-two finisher',
      summary: 'Clean victory finish ready for vertical highlight cut.',
      review_status: 'approved',
      decision: 'keep',
      source_start_seconds: 120,
      source_end_seconds: 168,
      review_clip_rel_path: 'clips/mock-c003.mp4',
      thumbnail_rel_path: 'thumbs/mock-c003.jpg',
      current_revision_number: 1,
      current_sha256: null,
      annotation_rel_path: 'annotations/MOCK-C003.json',
      created_at: seedTimestamp,
      updated_at: seedTimestamp,
    },
  ]

  const seedDocs: Record<string, { labels: string[]; notes: string; summary_note: string; segments: MockAnnotationSegment[]; timestamp_mode: MockTimestampMode }> = {
    'MOCK-C001': {
      labels: ['combat', 'opening'],
      notes: 'Trim idle inventory check in the middle segment.',
      summary_note: 'Initial mock candidate seed.',
      timestamp_mode: 'source',
      segments: [
        { segment_id: 'seg-1', action: 'keep', label: 'Opening action', start_seconds: 12, end_seconds: 28, notes: 'Clean opening sequence.' },
        { segment_id: 'seg-2', action: 'remove', label: 'Inventory pause', start_seconds: 28, end_seconds: 39, notes: 'Candidate to remove in final cut.' },
        { segment_id: 'seg-3', action: 'keep', label: 'Final push', start_seconds: 39, end_seconds: 56, notes: 'Strong climax segment.' },
      ],
    },
    'MOCK-C002': {
      labels: ['dialogue'],
      notes: 'Verified dialogue cue transitions.',
      summary_note: 'Started dialogue pass.',
      timestamp_mode: 'source',
      segments: [
        { segment_id: 'seg-1', action: 'keep', label: 'NPC briefing', start_seconds: 40, end_seconds: 64, notes: null },
        { segment_id: 'seg-2', action: 'trim', label: 'Corridor walk', start_seconds: 64, end_seconds: 82, notes: 'Trim dead space before door.' },
      ],
    },
    'MOCK-C003': {
      labels: ['boss_fight', 'highlight'],
      notes: 'Approved for highlight reel.',
      summary_note: 'Approved initial boss finisher.',
      timestamp_mode: 'clip',
      segments: [
        { segment_id: 'seg-1', action: 'keep', label: 'Phase two finish', start_seconds: 0, end_seconds: 48, notes: 'Clean victory finish.' },
      ],
    },
  }

  const visionAnnotations = new Map<string, MockAnnotationDocument>()
  const visionRevisions: MockVisionReviewRevision[] = []
  let seedRevId = 1
  for (const cand of visionCandidates) {
    const seed = seedDocs[cand.candidate_key]
    const doc: MockAnnotationDocument = {
      schema_version: '1.0',
      candidate_key: cand.candidate_key,
      recording_id: cand.recording_id,
      revision_number: 1,
      parent_sha256: null,
      review_status: cand.review_status,
      decision: cand.decision,
      timestamp_mode: seed.timestamp_mode,
      summary_note: seed.summary_note,
      notes: seed.notes,
      labels: seed.labels,
      segments: seed.segments,
      saved_at: seedTimestamp,
    }
    const sha = computeMockSha256(doc)
    cand.current_sha256 = sha
    visionAnnotations.set(cand.candidate_key, doc)
    visionRevisions.push({
      id: seedRevId++,
      candidate_id: cand.id,
      revision_number: 1,
      sha256: sha,
      parent_sha256: null,
      review_status: cand.review_status,
      decision: cand.decision,
      timestamp_mode: seed.timestamp_mode,
      annotation_json: doc,
      snapshot_rel_path: `snapshots/${cand.candidate_key}-r1-${sha.slice(0, 8)}.json`,
      backup_rel_path: null,
      summary_note: seed.summary_note,
      created_at: seedTimestamp,
    })
  }

  const nowIso = new Date().toISOString()

  const sampleApprovedPlan = (candidateId: string, filename: string, isShort: boolean) => ({
    schema_version: '1.0',
    plan_id: `plan-${candidateId.toLowerCase()}`,
    recording_id: 1,
    recording_filename: filename,
    candidate_id: candidateId,
    source_annotation_sha256: 'mock-rev-1',
    creation_mode: 'manual',
    instruction_source: 'manual',
    timestamp_reference: 'source',
    approval_status: 'approved',
    approved_at: nowIso,
    summary: {
      kept_segments: isShort ? 1 : 2,
      trimmed_segments: 0,
      removed_segments: 1,
      original_duration_seconds: 44,
      kept_duration_seconds: isShort ? 17 : 33,
    },
    manual_instructions_text: isShort
      ? 'Keep 00:39–00:56 boss climax'
      : 'Keep 00:12–00:28 opening action\nRemove 00:28–00:39 inventory pause\nKeep 00:39–00:56 final push',
    ai_metadata: {
      enabled: false,
      model: null,
      status: 'pending_local_model',
      instructions_text: '',
    },
    segments: isShort
      ? [
          {
            segment_id: 'man-01',
            source_event_id: 'manual-01',
            action: 'keep',
            label: 'boss climax',
            source_start_seconds: 39,
            source_end_seconds: 56,
            duration_seconds: 17,
            notes: 'Vertical 9:16 center crop',
            order: 1,
          },
        ]
      : [
          {
            segment_id: 'man-01',
            source_event_id: 'manual-01',
            action: 'keep',
            label: 'opening action',
            source_start_seconds: 12,
            source_end_seconds: 28,
            duration_seconds: 16,
            notes: '',
            order: 1,
          },
          {
            segment_id: 'man-02',
            source_event_id: 'manual-02',
            action: 'remove',
            label: 'inventory pause',
            source_start_seconds: 28,
            source_end_seconds: 39,
            duration_seconds: 11,
            notes: '',
            order: 2,
          },
          {
            segment_id: 'man-03',
            source_event_id: 'manual-03',
            action: 'keep',
            label: 'final push',
            source_start_seconds: 39,
            source_end_seconds: 56,
            duration_seconds: 17,
            notes: '',
            order: 3,
          },
        ],
  })

  const renderJobs: MockRenderJob[] = [
    {
      id: 'RND-1001',
      project_id: 'RP-101',
      deliverable_id: 'DEL-102',
      deliverable_title: '[Mock] Final Boss Finish Short',
      deliverable_type: 'short',
      revision_number: 1,
      status: 'completed',
      progress_pct: 100,
      output_filename: 'mock-boss-finish-short-9x16.mp4',
      output_duration_seconds: 48,
      output_size_bytes: 94_371_840,
      output_resolution: '1080×1920',
      error_message: null,
      created_at: nowIso,
      completed_at: nowIso,
      is_mock: true,
    },
    {
      id: 'RND-1002',
      project_id: 'RP-101',
      deliverable_id: 'DEL-103',
      deliverable_title: '[Mock] Opening Run Breakdown',
      deliverable_type: 'full_video',
      revision_number: 1,
      status: 'failed',
      progress_pct: 62,
      output_filename: null,
      output_duration_seconds: null,
      output_size_bytes: null,
      output_resolution: null,
      error_message: 'Mock encoder timeout while processing HDR10 tonemap pass.',
      created_at: nowIso,
      completed_at: null,
      is_mock: true,
    },
  ]

  const reviewProjects: MockReviewProject[] = [
    {
      id: 'RP-101',
      title: '[Mock] Boss Rush Highlight Session',
      description: 'Multi-deliverable mock project combining opening gameplay and boss finish captures.',
      creative_direction: 'Fast-paced cuts, minimal menu downtime, strong hooks for Shorts.',
      editing_preferences: 'Keep combat audio crisp; center-frame action for 9:16 exports.',
      source_recording_ids: [1, 3],
      deliverables: [
        {
          id: 'DEL-101',
          project_id: 'RP-101',
          type: 'full_video',
          title: '[Mock] Full Boss Rush Cut',
          description: 'Main full-length highlight episode from Session 01 and Boss Run 03.',
          source_recording_ids: [1, 3],
          primary_candidate_id: 'MOCK-C001',
          editing_instructions: 'Cut inventory pauses and build momentum into phase two.',
          highlight_moment: '',
          target_duration_seconds: 480,
          aspect_ratio: '16:9',
          lifecycle: 'in_review',
          review_done: false,
          active_revision_number: 1,
          last_reviewed_at: nowIso,
          revisions: [],
          latest_render_id: null,
          publishing: null,
          created_at: nowIso,
          updated_at: nowIso,
          is_mock: true,
        },
        {
          id: 'DEL-102',
          project_id: 'RP-101',
          type: 'short',
          title: '[Mock] Final Boss Finish Short',
          description: 'Punchy vertical recap of the phase-two finisher.',
          source_recording_ids: [3],
          primary_candidate_id: 'MOCK-C003',
          editing_instructions: 'Open straight on the final hit windup; punchy ending.',
          highlight_moment: 'Phase two victory combo',
          target_duration_seconds: 48,
          aspect_ratio: '9:16',
          lifecycle: 'ready_to_upload',
          review_done: true,
          active_revision_number: 1,
          last_reviewed_at: nowIso,
          revisions: [
            {
              revision_id: 'REV-102-1',
              revision_number: 1,
              created_at: nowIso,
              approved_at: nowIso,
              status: 'approved',
              source_annotation_sha256: 'mock-rev-1',
              summary_note: 'Initial approved manual cut plan.',
              plan: sampleApprovedPlan('MOCK-C003', 'mock-boss-run-03.mp4', true),
            },
          ],
          latest_render_id: 'RND-1001',
          publishing: null,
          created_at: nowIso,
          updated_at: nowIso,
          is_mock: true,
        },
        {
          id: 'DEL-103',
          project_id: 'RP-101',
          type: 'full_video',
          title: '[Mock] Opening Run Breakdown',
          description: 'Completed review awaiting retry of failed mock render job.',
          source_recording_ids: [1],
          primary_candidate_id: 'MOCK-C001',
          editing_instructions: 'Tight pacing with minimal idle time.',
          highlight_moment: '',
          target_duration_seconds: 300,
          aspect_ratio: '16:9',
          lifecycle: 'done',
          review_done: true,
          active_revision_number: 1,
          last_reviewed_at: nowIso,
          revisions: [
            {
              revision_id: 'REV-103-1',
              revision_number: 1,
              created_at: nowIso,
              approved_at: nowIso,
              status: 'approved',
              source_annotation_sha256: 'mock-rev-1',
              summary_note: 'Approved cut plan ready for render retry.',
              plan: sampleApprovedPlan('MOCK-C001', 'mock-session-01.mp4', false),
            },
          ],
          latest_render_id: 'RND-1002',
          publishing: null,
          created_at: nowIso,
          updated_at: nowIso,
          is_mock: true,
        },
      ],
      created_at: nowIso,
      updated_at: nowIso,
      is_mock: true,
    },
  ]

  return {
    topics,
    content,
    runs,
    workflowTemplates,
    workflows,
    workflowActivityEvents,
    recordings,
    projects,
    coreGames,
    coreGameImages,
    coreRecordings,
    coreStorageVolumes: [
      {
        id: 1,
        name: 'Primary Captures (Mock)',
        volume_key: 'mock-primary-captures',
        mount_path: '/mock-media/captures',
        volume_type: 'local',
        is_online: true,
        is_default: true,
        mount_verified: true,
        is_approved: true,
        is_writable: true,
        access_mode: 'read_write',
        unavailable_reason: null,
        total_bytes: 2_000_000_000_000,
        used_bytes: 760_000_000_000,
        free_bytes: 1_240_000_000_000,
        last_scanned_at: seedTimestamp,
        notes: 'Mock online writable media volume for preview mode.',
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      {
        id: 2,
        name: 'NVMe Scratch Drive (Mock)',
        volume_key: 'mock-nvme-scratch',
        mount_path: '/Volumes/NVMeScratch',
        volume_type: 'external',
        is_online: true,
        is_default: false,
        mount_verified: true,
        is_approved: true,
        is_writable: true,
        access_mode: 'read_write',
        unavailable_reason: null,
        total_bytes: 4_000_000_000_000,
        used_bytes: 1_120_000_000_000,
        free_bytes: 2_880_000_000_000,
        last_scanned_at: seedTimestamp,
        notes: 'Mock external writable capture SSD.',
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      {
        id: 3,
        name: 'Archive Vault Read-Only (Mock)',
        volume_key: 'mock-archive-readonly',
        mount_path: '/Volumes/ArchiveVault',
        volume_type: 'nas',
        is_online: true,
        is_default: false,
        mount_verified: true,
        is_approved: true,
        is_writable: false,
        access_mode: 'read_only',
        unavailable_reason: null,
        total_bytes: 8_000_000_000_000,
        used_bytes: 5_400_000_000_000,
        free_bytes: 2_600_000_000_000,
        last_scanned_at: seedTimestamp,
        notes: 'Mock read-only NAS archive volume.',
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      {
        id: 4,
        name: 'Backup Drive Offline (Mock)',
        volume_key: 'mock-backup-offline',
        mount_path: '/Volumes/BackupDrive',
        volume_type: 'external',
        is_online: false,
        is_default: false,
        mount_verified: false,
        is_approved: true,
        is_writable: false,
        access_mode: 'unavailable',
        unavailable_reason: 'Volume is disconnected or mount path does not exist.',
        total_bytes: 4_000_000_000_000,
        used_bytes: 2_100_000_000_000,
        free_bytes: 1_900_000_000_000,
        last_scanned_at: seedTimestamp,
        notes: 'Mock disconnected external drive.',
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
    ] as MockStorageVolume[],
    mockStorageFiles: [
      {
        relative_path: 'captures/sample-game/mock-session-01.mp4',
        filename: 'mock-session-01.mp4',
        extension: '.mp4',
        file_size_bytes: 2_684_354_560,
        modified_at: seedTimestamp,
        storage_volume_id: 1,
        sha256: 'mocksha01',
      },
      {
        relative_path: 'captures/sample-game/mock-session-02.mp4',
        filename: 'mock-session-02.mp4',
        extension: '.mp4',
        file_size_bytes: 1_288_490_188,
        modified_at: seedTimestamp,
        storage_volume_id: 1,
        sha256: 'mocksha02',
      },
      {
        relative_path: 'captures/sample-game/new-boss-run.mkv',
        filename: 'new-boss-run.mkv',
        extension: '.mkv',
        file_size_bytes: 486_539_264,
        modified_at: nowIso,
        storage_volume_id: 1,
        sha256: 'mocksha-new-boss-run-003',
      },
      {
        relative_path: '2026/highlight-clip-04.mp4',
        filename: 'highlight-clip-04.mp4',
        extension: '.mp4',
        file_size_bytes: 142_606_336,
        modified_at: nowIso,
        storage_volume_id: 1,
        sha256: 'mocksha-highlight-clip-004',
      },
      {
        relative_path: '2026/bosses/malenia-phase2.mkv',
        filename: 'malenia-phase2.mkv',
        extension: '.mkv',
        file_size_bytes: 820_400_128,
        modified_at: nowIso,
        storage_volume_id: 1,
        sha256: 'mocksha-malenia-005',
      },
      {
        relative_path: 'raw/2026/hades2-run-12.mov',
        filename: 'hades2-run-12.mov',
        extension: '.mov',
        file_size_bytes: 1_942_000_000,
        modified_at: nowIso,
        storage_volume_id: 2,
        sha256: 'mocksha-nvme-hades2-012',
      },
      {
        relative_path: 'raw/2026/hades2-run-13.mov',
        filename: 'hades2-run-13.mov',
        extension: '.mov',
        file_size_bytes: 1_654_000_000,
        modified_at: nowIso,
        storage_volume_id: 2,
        sha256: 'mocksha-nvme-hades2-013',
      },
      {
        relative_path: 'vault/2025/season-finale-master.mkv',
        filename: 'season-finale-master.mkv',
        extension: '.mkv',
        file_size_bytes: 6_200_000_000,
        modified_at: seedTimestamp,
        storage_volume_id: 3,
        sha256: 'mocksha-vault-finale-2025',
      },
    ] as MockStorageMediaFile[],
    coreProjects,
    coreProjectRecordingLinks,
    coreDeliverables,
    coreProductions,
    coreProductionJobs,
    visionCandidates,
    visionAnnotations,
    visionRevisions,
    visionReviews: [
      {
        id: 1,
        name: 'Season Finale Multi-Session Cut',
        instructions: 'Keep boss fight momentum tight; cut long menu pauses between matches.',
        ai_review_enabled: false,
        ai_analysis_status: 'disabled',
        ai_analysis_error: null,
        lifecycle_status: 'in_review',
        project_id: coreProjects[0]?.id ?? null,
        deliverable_id: coreDeliverables[0]?.id ?? null,
        production_id: null,
        render_status: 'not_started',
        render_output_path: null,
        scheduled_upload_at: null,
        current_revision_number: 0,
        current_revision_sha256: null,
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      {
        id: 2,
        name: 'Boss Rush Highlight Reel',
        instructions: 'Identify clutch dodges and phase transitions across both recordings.',
        ai_review_enabled: true,
        ai_analysis_status: 'queued',
        ai_analysis_error: null,
        lifecycle_status: 'queued_for_ai',
        project_id: coreProjects[0]?.id ?? null,
        deliverable_id: null,
        production_id: null,
        render_status: 'not_started',
        render_output_path: null,
        scheduled_upload_at: null,
        current_revision_number: 0,
        current_revision_sha256: null,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ] as MockVisionReview[],
    visionReviewRecordings: [
      { id: 1, review_id: 1, recording_id: 2, sort_order: 0, created_at: seedTimestamp },
      { id: 2, review_id: 1, recording_id: 3, sort_order: 1, created_at: seedTimestamp },
      { id: 3, review_id: 2, recording_id: 2, sort_order: 0, created_at: nowIso },
      { id: 4, review_id: 2, recording_id: 3, sort_order: 1, created_at: nowIso },
    ] as MockVisionReviewRecordingLink[],
    visionReviewProposedEdits: [
      {
        id: 1,
        review_id: 1,
        recording_id: 2,
        candidate_id: null,
        source: 'manual',
        action: 'keep',
        title: 'Keep opening arena duel',
        rationale: 'Clean parry sequence sets the pacing for the finale.',
        start_seconds: 12,
        end_seconds: 74,
        approval_status: 'approved',
        alternative_group_key: null,
        is_selected_alternative: false,
        sort_order: 0,
        metadata_json: null,
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
      {
        id: 2,
        review_id: 1,
        recording_id: 3,
        candidate_id: null,
        source: 'manual',
        action: 'remove',
        title: 'Remove inventory pause',
        rationale: 'Dead air between phase 1 and phase 2 attempts.',
        start_seconds: 185,
        end_seconds: 242,
        approval_status: 'pending',
        alternative_group_key: null,
        is_selected_alternative: false,
        sort_order: 1,
        metadata_json: null,
        created_at: seedTimestamp,
        updated_at: seedTimestamp,
      },
    ] as MockVisionReviewProposedEdit[],
    visionReviewEditPlanRevisions: [] as MockVisionReviewEditPlanRevision[],
    reviewProjects,
    renderJobs,
  }
}

/**
 * Isolated in-memory mock handler for Google AI Studio preview mode (API_MODE=mock).
 * Mirrors the unified DeveloperHub FastAPI contracts. Never imported by src/ or mounted in real mode.
 */
export function createMockApiHandler(options: MockHandlerOptions = {}): MockMiddleware {
  const mediaRootsConfigured = options.mediaRootsConfigured ?? 1
  const store = createInitialMockStore()
  let nextTopicId = store.topics.length + 1
  let nextContentId = store.content.length + 1
  let nextRunId = 1
  let nextWorkflowId = 1
  let nextStageId = 1
  let nextWorkflowActivityId = 1
  let nextCoreGameId = store.coreGames.length + 1
  let nextCoreRecordingId = store.coreRecordings.length + 1
  let nextCoreFileVersionId = 1
  let nextCoreProjectId = store.coreProjects.length + 1
  let nextCoreProjectRecLinkId = store.coreProjectRecordingLinks.length + 1
  let nextCoreDeliverableId = store.coreDeliverables.length + 1
  let nextCoreProductionId = store.coreProductions.length + 1
  let nextCoreJobId = store.coreProductionJobs.length + 1
  let nextCoreAttemptId = 1
  let nextVisionCandidateId = store.visionCandidates.length + 1
  let nextVisionRevisionId = store.visionRevisions.length + 1
  let nextVisionReviewId = store.visionReviews.length + 1
  let nextVisionReviewRecLinkId = store.visionReviewRecordings.length + 1
  let nextVisionReviewEditId = store.visionReviewProposedEdits.length + 1
  let nextVisionReviewPlanRevId = store.visionReviewEditPlanRevisions.length + 1
  let nextReviewProjectNum = 102
  let nextDeliverableNum = 104
  let nextRenderNum = 1003
  let nextPipelineLinkId = 1
  let nextPipelineCalendarEventId = 1

  interface MockPipelineLink {
    id: number
    content_piece_id: number
    production_run_id: number | null
    gamecut_project_id: number | null
    gamecut_deliverable_id: number | null
    gamecut_production_id: number | null
    vision_review_id: number | null
    role: 'primary' | 'derived_short' | 'teaser'
    created_at: string
    updated_at: string
  }

  interface MockPipelineCalendarEvent {
    id: number
    title: string
    description: string | null
    service: 'gamecut' | 'codeacademy' | 'developerhub'
    event_type: 'deadline' | 'milestone' | 'production' | 'publishing' | 'meeting' | 'reminder' | 'other'
    status: 'scheduled' | 'completed' | 'cancelled'
    start_at: string
    end_at: string | null
    all_day: boolean
    timezone: string
    location: string | null
    external_url: string | null
    source_type: string | null
    source_id: string | null
    metadata_json: Record<string, unknown> | null
    created_at: string
    updated_at: string
  }

  const pipelineLinks: MockPipelineLink[] = []
  const pipelineCalendarEvents: MockPipelineCalendarEvent[] = []
  let nextMockUploadId = 1
  const mockPublishingChannels = [
    {
      id: 1,
      channel_key: 'gamecut-mock',
      label: 'GameCut (Mock)',
      service_scope: 'gamecut' as const,
      youtube_channel_id: 'UC_MOCK_GAMECUT',
      channel_title: 'GameCut Preview Channel',
      custom_url: '@gamecut-mock',
      credentials_ready: false,
      publishing_enabled: false,
      allowed_for_publishing: false,
      unavailable_reason: 'Mock mode — live YouTube OAuth publishing is disabled.',
    },
  ]
  const mockYouTubeUploads: Array<Record<string, unknown>> = []

  const VALID_EDIT_ACTIONS = new Set<MockProposedEditAction>([
    'keep',
    'trim',
    'remove',
    'cut',
    'highlight',
    'reorder',
    'custom',
  ])
  const VALID_EDIT_SOURCES = new Set<MockProposedEditSource>([
    'manual',
    'ai_proposal',
    'ai_alternative',
  ])
  const VALID_EDIT_APPROVALS = new Set<MockProposedEditApprovalStatus>([
    'pending',
    'approved',
    'rejected',
  ])
  const VALID_REVIEW_LIFECYCLES = new Set<MockReviewLifecycleStatus>([
    'draft',
    'queued_for_ai',
    'manual_review',
    'in_review',
    'approved',
    'rendering',
    'rendered',
    'failed',
    'archived',
  ])

  const EDITABLE_REVIEW_LIFECYCLES = new Set<MockReviewLifecycleStatus>([
    'draft',
    'queued_for_ai',
    'manual_review',
    'in_review',
    'approved',
  ])
  const PROTECTED_EDIT_LIFECYCLES = new Set<MockReviewLifecycleStatus>([
    'rendering',
    'rendered',
    'archived',
  ])
  const RENDER_READY_LIFECYCLES = new Set<MockReviewLifecycleStatus>([
    'approved',
    'rendering',
    'rendered',
  ])

  const computeReviewEditSummary = (edits: MockVisionReviewProposedEdit[]) => {
    const total = edits.length
    const approved = edits.filter((e) => e.approval_status === 'approved').length
    const rejected = edits.filter((e) => e.approval_status === 'rejected').length
    const pending = edits.filter((e) => e.approval_status === 'pending').length
    const approval_progress_pct = total > 0 ? Math.round((approved / total) * 100) : 0
    return { total, pending, approved, rejected, approval_progress_pct }
  }

  const reconcileMockReviewLifecycle = (
    review: MockVisionReview,
    edits: MockVisionReviewProposedEdit[],
  ): { previous: MockReviewLifecycleStatus; next: MockReviewLifecycleStatus } => {
    const previous = review.lifecycle_status
    if (!EDITABLE_REVIEW_LIFECYCLES.has(previous)) {
      return { previous, next: previous }
    }
    const summary = computeReviewEditSummary(edits)
    if (summary.total > 0 && summary.pending === 0) {
      review.lifecycle_status = 'approved'
    } else if (summary.total > 0 && summary.pending > 0) {
      review.lifecycle_status = 'in_review'
    }
    return { previous, next: review.lifecycle_status }
  }

  const COMPLETED_REVIEW_LIFECYCLES = new Set<MockReviewLifecycleStatus>([
    'approved',
    'rendered',
    'archived',
  ])

  const syncMockRecordingsForReviewLifecycle = (
    review: MockVisionReview,
    previousLifecycle: MockReviewLifecycleStatus,
  ): void => {
    const nextLifecycle = review.lifecycle_status
    if (previousLifecycle === nextLifecycle) return
    const now = new Date().toISOString()
    const linkedRecordingIds = store.visionReviewRecordings
      .filter((link) => link.review_id === review.id)
      .map((link) => link.recording_id)
    if (linkedRecordingIds.length === 0) return

    if (
      COMPLETED_REVIEW_LIFECYCLES.has(nextLifecycle) &&
      !COMPLETED_REVIEW_LIFECYCLES.has(previousLifecycle)
    ) {
      for (const recId of linkedRecordingIds) {
        const rec = store.coreRecordings.find((r) => r.id === recId && !r.is_deleted)
        if (!rec) continue
        if (rec.workflow_status !== 'completed' || !rec.completed_at) {
          rec.workflow_status = 'completed'
          rec.completed_at = now
        }
        if ((nextLifecycle === 'approved' || nextLifecycle === 'rendered') && rec.review_status !== 'archived') {
          rec.review_status = 'reviewed'
        }
      }
    } else if (
      COMPLETED_REVIEW_LIFECYCLES.has(previousLifecycle) &&
      !COMPLETED_REVIEW_LIFECYCLES.has(nextLifecycle)
    ) {
      for (const recId of linkedRecordingIds) {
        const rec = store.coreRecordings.find((r) => r.id === recId && !r.is_deleted)
        if (!rec) continue
        const hasOtherCompleted = store.visionReviews.some(
          (other) =>
            other.id !== review.id &&
            COMPLETED_REVIEW_LIFECYCLES.has(other.lifecycle_status) &&
            store.visionReviewRecordings.some(
              (link) => link.review_id === other.id && link.recording_id === recId,
            ),
        )
        if (!hasOtherCompleted) {
          rec.workflow_status = 'active'
          rec.completed_at = null
          if (rec.review_status === 'reviewed') {
            rec.review_status = 'in_review'
          }
        }
      }
    }
  }

  const formatMockApprovalNote = ({
    editTitle,
    previousApproval,
    newApproval,
    previousLifecycle,
    newLifecycle,
  }: {
    editTitle: string
    previousApproval: MockProposedEditApprovalStatus
    newApproval: MockProposedEditApprovalStatus
    previousLifecycle: MockReviewLifecycleStatus
    newLifecycle: MockReviewLifecycleStatus
  }): string => {
    let base = `Updated edit '${editTitle}'`
    if (newApproval === 'approved') {
      base = `Approved edit '${editTitle}' (${previousApproval} -> approved)`
    } else if (newApproval === 'rejected') {
      base = `Rejected edit '${editTitle}' (${previousApproval} -> rejected)`
    } else if (newApproval === 'pending' && previousApproval !== 'pending') {
      base = `Reset edit '${editTitle}' to pending (${previousApproval} -> pending)`
    }
    if (previousLifecycle !== newLifecycle) {
      if (newLifecycle === 'approved') {
        return `${base}; all edits resolved — Review approved (ready for render)`
      }
      if (newLifecycle === 'in_review' && previousLifecycle === 'approved') {
        return `${base}; Review returned to in review`
      }
      return `${base}; Review moved to ${newLifecycle.replace('_', ' ')}`
    }
    return base
  }

  const appendMockReviewRevision = (
    review: MockVisionReview,
    {
      source,
      summaryNote,
      changeEvent,
      savedAt = new Date().toISOString(),
    }: {
      source: MockEditPlanRevisionSource
      summaryNote: string | null
      changeEvent?: Record<string, unknown>
      savedAt?: string
    },
  ): MockVisionReviewEditPlanRevision => {
    const nextNum = review.current_revision_number + 1
    const links = store.visionReviewRecordings
      .filter((l) => l.review_id === review.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    const edits = store.visionReviewProposedEdits
      .filter((e) => e.review_id === review.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    const planJson: Record<string, unknown> = {
      schema_version: '1.0',
      review_id: review.id,
      revision_number: nextNum,
      name: review.name,
      instructions: review.instructions,
      ai_review_enabled: review.ai_review_enabled,
      ai_analysis_status: review.ai_analysis_status,
      lifecycle_status: review.lifecycle_status,
      render_status: review.render_status,
      recording_ids: links.map((l) => l.recording_id),
      approval_summary: computeReviewEditSummary(edits),
      proposed_edits: edits.map((e) => ({
        id: e.id,
        recording_id: e.recording_id,
        candidate_id: e.candidate_id,
        source: e.source,
        action: e.action,
        title: e.title,
        rationale: e.rationale,
        start_seconds: e.start_seconds,
        end_seconds: e.end_seconds,
        approval_status: e.approval_status,
        alternative_group_key: e.alternative_group_key,
        is_selected_alternative: e.is_selected_alternative,
        sort_order: e.sort_order,
      })),
      saved_at: savedAt,
    }
    if (changeEvent) {
      planJson.change_event = changeEvent
    }
    const sha = computeMockSha256(planJson)
    const revision: MockVisionReviewEditPlanRevision = {
      id: nextVisionReviewPlanRevId++,
      review_id: review.id,
      revision_number: nextNum,
      sha256: sha,
      parent_sha256: review.current_revision_sha256,
      source,
      lifecycle_status: review.lifecycle_status,
      instructions_snapshot: review.instructions,
      plan_json: planJson,
      summary_note: summaryNote,
      created_at: savedAt,
    }
    store.visionReviewEditPlanRevisions.push(revision)
    review.current_revision_number = nextNum
    review.current_revision_sha256 = sha
    review.updated_at = savedAt
    return revision
  }

  const serializeMockReviewSummary = (review: MockVisionReview) => {
    const links = store.visionReviewRecordings.filter((l) => l.review_id === review.id)
    const edits = store.visionReviewProposedEdits.filter((e) => e.review_id === review.id)
    const summary = computeReviewEditSummary(edits)
    return {
      ...review,
      recording_count: links.length,
      proposed_edit_count: summary.total,
      approved_edit_count: summary.approved,
      rejected_edit_count: summary.rejected,
      pending_edit_count: summary.pending,
      approval_progress_pct: summary.approval_progress_pct,
    }
  }

  const serializeMockReviewDetail = (review: MockVisionReview) => {
    const links = store.visionReviewRecordings
      .filter((l) => l.review_id === review.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
      .map((l) => {
        const rec = store.coreRecordings.find((r) => r.id === l.recording_id)
        return {
          ...l,
          recording: rec ? buildCoreRecordingSummary(rec) : null,
        }
      })
    const edits = store.visionReviewProposedEdits
      .filter((e) => e.review_id === review.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    return {
      ...serializeMockReviewSummary(review),
      recordings: links,
      proposed_edits: edits,
      edit_summary: computeReviewEditSummary(edits),
    }
  }

  const validateMockReviewRecordingIds = (rawIds: unknown): { ids?: number[]; status?: number; detail?: string } => {
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return { status: 422, detail: 'A Review must include at least one source recording.' }
    }
    const seen = new Set<number>()
    const validated: number[] = []
    for (const raw of rawIds) {
      const rid = Number(raw)
      if (!Number.isInteger(rid) || rid < 1) {
        return { status: 422, detail: 'recording_ids must contain positive integers.' }
      }
      if (seen.has(rid)) {
        return { status: 422, detail: `Duplicate recording_id ${rid} in recording_ids.` }
      }
      seen.add(rid)
      const rec = store.coreRecordings.find((r) => r.id === rid && !r.is_deleted)
      if (!rec) {
        return { status: 404, detail: `Recording ${rid} not found.` }
      }
      if (rec.availability === 'missing' || rec.availability === 'offline') {
        return {
          status: 422,
          detail: `Recording ${rid} ('${rec.filename}') is currently ${rec.availability} and cannot be added to a review.`,
        }
      }
      validated.push(rid)
    }
    return { ids: validated }
  }

  const buildVisionCandidateResponse = (cand: MockVisionReviewCandidate) => {
    const rec = store.coreRecordings.find((r) => r.id === cand.recording_id && !r.is_deleted)
    const proj = cand.project_id ? store.coreProjects.find((p) => p.id === cand.project_id) : undefined
    const del = cand.deliverable_id ? store.coreDeliverables.find((d) => d.id === cand.deliverable_id) : undefined
    return {
      ...cand,
      recording: rec ? buildCoreRecordingSummary(rec) : null,
      project: proj ? { id: proj.id, name: proj.name, status: proj.status } : null,
      deliverable: del
        ? {
            id: del.id,
            project_id: del.project_id,
            title: del.title,
            deliverable_type: del.deliverable_type,
            lifecycle: del.lifecycle,
          }
        : null,
    }
  }

  const executeMockAnnotationSave = (
    cand: MockVisionReviewCandidate,
    body: Record<string, unknown>,
    res: MockResponse,
  ) => {
    const expectedSha =
      body.expected_sha256 === null || body.expected_sha256 === undefined
        ? null
        : typeof body.expected_sha256 === 'string'
          ? body.expected_sha256
          : ''
    if (expectedSha !== cand.current_sha256) {
      return sendJson(res, 409, {
        code: 'conflict',
        detail: 'Annotation version mismatch. Reload latest state before saving.',
        current_sha256: cand.current_sha256,
        current_revision_number: cand.current_revision_number,
        expected_sha256: expectedSha,
      })
    }

    const reviewStatus = (typeof body.review_status === 'string' ? body.review_status : 'in_review') as MockVisionReviewStatus
    if (!VALID_VR_STATUSES.has(reviewStatus)) {
      return sendJson(res, 422, { code: 'validation_error', detail: `Invalid review_status: ${reviewStatus}` })
    }
    const decision = (typeof body.decision === 'string' ? body.decision : 'candidate') as MockVisionReviewDecision
    if (!VALID_VR_DECISIONS.has(decision)) {
      return sendJson(res, 422, { code: 'validation_error', detail: `Invalid decision: ${decision}` })
    }
    const timestampMode: MockTimestampMode = body.timestamp_mode === 'clip' ? 'clip' : 'source'
    if (body.timestamp_mode !== undefined && body.timestamp_mode !== 'source' && body.timestamp_mode !== 'clip') {
      return sendJson(res, 422, { code: 'validation_error', detail: 'timestamp_mode must be source or clip.' })
    }

    const rawSegments = Array.isArray(body.segments) ? body.segments : []
    const segments: MockAnnotationSegment[] = []
    for (const item of rawSegments) {
      if (!item || typeof item !== 'object') {
        return sendJson(res, 422, { code: 'validation_error', detail: 'Each segment must be an object.' })
      }
      const s = item as Record<string, unknown>
      const segId = typeof s.segment_id === 'string' ? s.segment_id.trim() : ''
      if (!segId) {
        return sendJson(res, 422, { code: 'validation_error', detail: 'segment_id is required.' })
      }
      const action = (typeof s.action === 'string' ? s.action : 'keep') as 'keep' | 'trim' | 'remove'
      if (!VALID_SEGMENT_ACTIONS.has(action)) {
        return sendJson(res, 422, { code: 'validation_error', detail: `Invalid segment action: ${action}` })
      }
      const startSeconds = Number(s.start_seconds)
      const endSeconds = Number(s.end_seconds)
      if (!Number.isFinite(startSeconds) || startSeconds < 0 || !Number.isFinite(endSeconds) || endSeconds < 0) {
        return sendJson(res, 422, { code: 'validation_error', detail: 'Segment timestamps must be >= 0.' })
      }
      if (endSeconds < startSeconds) {
        return sendJson(res, 422, {
          code: 'validation_error',
          detail: 'end_seconds must be greater than or equal to start_seconds.',
        })
      }
      segments.push({
        segment_id: segId,
        action,
        label: typeof s.label === 'string' ? s.label : '',
        start_seconds: startSeconds,
        end_seconds: endSeconds,
        notes: typeof s.notes === 'string' ? s.notes : null,
      })
    }

    const parentSha = cand.current_sha256
    const nextRevision = cand.current_revision_number + 1
    const savedAt = new Date().toISOString()
    const summaryNote = typeof body.summary_note === 'string' ? body.summary_note.trim() || null : null
    const notes = typeof body.notes === 'string' ? body.notes : null
    const labels = Array.isArray(body.labels)
      ? body.labels.filter((l): l is string => typeof l === 'string')
      : []

    const document: MockAnnotationDocument = {
      schema_version: '1.0',
      candidate_key: cand.candidate_key,
      recording_id: cand.recording_id,
      revision_number: nextRevision,
      parent_sha256: parentSha,
      review_status: reviewStatus,
      decision,
      timestamp_mode: timestampMode,
      summary_note: summaryNote,
      notes,
      labels,
      segments,
      saved_at: savedAt,
    }
    const newSha = computeMockSha256(document)
    const backupRel = parentSha ? `backups/${cand.candidate_key}-${parentSha.slice(0, 8)}.json` : null
    const snapshotRel = `snapshots/${cand.candidate_key}-r${nextRevision}-${newSha.slice(0, 8)}.json`

    store.visionAnnotations.set(cand.candidate_key, document)
    store.visionRevisions.push({
      id: nextVisionRevisionId++,
      candidate_id: cand.id,
      revision_number: nextRevision,
      sha256: newSha,
      parent_sha256: parentSha,
      review_status: reviewStatus,
      decision,
      timestamp_mode: timestampMode,
      annotation_json: document,
      snapshot_rel_path: snapshotRel,
      backup_rel_path: backupRel,
      summary_note: summaryNote,
      created_at: savedAt,
    })

    cand.review_status = reviewStatus
    cand.decision = decision
    cand.current_revision_number = nextRevision
    cand.current_sha256 = newSha
    cand.annotation_rel_path = `annotations/${cand.candidate_key}.json`
    cand.updated_at = savedAt

    const rec = store.coreRecordings.find((r) => r.id === cand.recording_id)
    if (rec) {
      if (reviewStatus === 'approved') rec.review_status = 'reviewed'
      else if (reviewStatus === 'in_review') rec.review_status = 'in_review'
      else if (reviewStatus === 'needs_revision') rec.review_status = 'flagged'
    }

    return sendJson(res, 200, {
      candidate_key: cand.candidate_key,
      recording_id: cand.recording_id,
      revision_number: nextRevision,
      sha256: newSha,
      parent_sha256: parentSha,
      review_status: reviewStatus,
      decision,
      backup_rel_path: backupRel,
      snapshot_rel_path: snapshotRel,
      annotation: document,
      saved_at: savedAt,
    })
  }

  const sendMockMediaResponse = (
    req: MockRequest,
    res: MockResponse,
    method: string,
    filename: string,
    mediaType: string,
    syntheticSize: number,
  ) => {
    res.setHeader('X-DeveloperHub-Api-Mode', 'mock')
    if (mediaRootsConfigured <= 0) {
      return sendJson(res, 503, {
        code: 'volume_unavailable',
        detail: 'No Vision Review media roots are configured.',
      })
    }
    const rangeHeader = getHeaderValue(req, 'range')
    const parsed = parseMockByteRange(rangeHeader, syntheticSize)
    if ('error' in parsed) {
      res.setHeader('Content-Range', `bytes */${syntheticSize}`)
      return sendJson(res, 416, {
        code: 'range_not_satisfiable',
        detail: parsed.error,
      })
    }
    res.statusCode = parsed.isPartial ? 206 : 200
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Content-Type', mediaType)
    res.setHeader('Content-Length', String(parsed.contentLength))
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`)
    if (parsed.isPartial) {
      res.setHeader('Content-Range', `bytes ${parsed.start}-${parsed.end}/${syntheticSize}`)
    }
    if (method === 'HEAD' || parsed.contentLength === 0) {
      res.end()
      return
    }
    res.end('M'.repeat(Math.min(parsed.contentLength, 64)))
  }

  const buildCoreRecordingSummary = (rec: MockCoreRecording) => ({
    id: rec.id,
    game_id: rec.game_id,
    storage_volume_id: rec.storage_volume_id,
    filename: rec.filename,
    relative_path: rec.relative_path,
    duration_seconds: rec.duration_seconds,
    file_size_bytes: rec.file_size_bytes,
    availability: rec.availability,
    review_status: rec.review_status,
    file_verified: rec.file_verified,
  })

  const buildCoreProjectResponse = (project: MockCoreProject) => ({
    ...project,
    recordings: store.coreProjectRecordingLinks
      .filter((link) => link.project_id === project.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
      .map((link) => {
        const rec = store.coreRecordings.find((r) => r.id === link.recording_id)!
        return { ...link, recording: buildCoreRecordingSummary(rec) }
      })
      .filter((entry) => Boolean(entry.recording)),
    deliverables: store.coreDeliverables
      .filter((d) => d.project_id === project.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
  })

  const buildCoreProductionResponse = (prod: MockCoreProduction) => ({
    ...prod,
    jobs: store.coreProductionJobs
      .filter((j) => j.production_id === prod.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
  })

  const findDeliverable = (projectId: string, deliverableId: string) => {
    const project = store.reviewProjects.find((p) => p.id === projectId)
    if (!project) return { project: null, deliverable: null }
    const deliverable = project.deliverables.find((d) => d.id === deliverableId) ?? null
    return { project, deliverable }
  }

  const buildDeliverableFromInput = (
    projectId: string,
    body: Record<string, unknown>,
    fallbackRecordingIds: number[],
  ): MockDeliverable => {
    const now = new Date().toISOString()
    const type: MockDeliverableType = body.type === 'short' ? 'short' : 'full_video'
    const recIds = Array.isArray(body.source_recording_ids)
      ? body.source_recording_ids.map((v) => Number(v)).filter((n) => Number.isFinite(n))
      : fallbackRecordingIds
    const matchingCandidate = store.visionCandidates.find((c) => recIds.includes(c.recording_id))
    return {
      id: `DEL-${nextDeliverableNum++}`,
      project_id: projectId,
      type,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : 'Untitled deliverable',
      description: typeof body.description === 'string' ? body.description.trim() : '',
      source_recording_ids: recIds,
      primary_candidate_id:
        typeof body.primary_candidate_id === 'string' && body.primary_candidate_id
          ? body.primary_candidate_id
          : matchingCandidate?.candidate_key ?? store.visionCandidates[0]?.candidate_key ?? null,
      editing_instructions:
        typeof body.editing_instructions === 'string' ? body.editing_instructions.trim() : '',
      highlight_moment: typeof body.highlight_moment === 'string' ? body.highlight_moment.trim() : '',
      target_duration_seconds:
        body.target_duration_seconds !== null &&
        body.target_duration_seconds !== undefined &&
        body.target_duration_seconds !== ''
          ? Number(body.target_duration_seconds)
          : type === 'short'
            ? 60
            : null,
      aspect_ratio: type === 'short' ? '9:16' : '16:9',
      lifecycle: 'planned',
      review_done: false,
      active_revision_number: 1,
      last_reviewed_at: null,
      revisions: [],
      latest_render_id: null,
      publishing: null,
      created_at: now,
      updated_at: now,
      is_mock: true,
    }
  }

  return async (req, res, next) => {
    const fullUrl = req.url || '/'
    const [pathname, queryString = ''] = fullUrl.split('?')
    const method = (req.method || 'GET').toUpperCase()

    if (method === 'GET' && pathname === '/api/health') {
      const storageSummary = store.coreStorageVolumes.map((vol) => {
        const status =
          vol.access_mode === 'read_write'
            ? 'connected'
            : vol.access_mode === 'read_only'
              ? 'read_only'
              : vol.access_mode === 'permission_denied'
                ? 'permission_denied'
                : vol.volume_type === 'external' || vol.volume_type === 'nas'
                  ? 'disconnected'
                  : 'unavailable'
        return {
          volume_key: vol.volume_key,
          display_name: vol.name,
          status,
          readable: vol.access_mode === 'read_write' || vol.access_mode === 'read_only',
          writable: vol.access_mode === 'read_write',
          permission_status:
            vol.access_mode === 'permission_denied'
              ? 'denied'
              : vol.access_mode === 'read_write' || vol.access_mode === 'read_only'
                ? 'ok'
                : 'unknown',
          availability_reason: vol.unavailable_reason ?? null,
          free_bytes: vol.free_bytes ?? null,
          total_bytes: vol.total_bytes ?? null,
        }
      })
      return sendJson(res, 200, {
        status: 'ok',
        service: 'DeveloperHub API',
        environment: 'mock',
        database: {
          status: 'ok',
          dialect: 'sqlite',
          foreign_keys: true,
          journal_mode: 'wal',
          busy_timeout_ms: 5000,
        },
        storage: storageSummary,
      })
    }

    if (pathname.startsWith('/api/gamecut/')) {
      const sub = pathname.slice('/api/gamecut'.length)

      if (method === 'GET' && sub === '/api/recordings') {
        const limitParam = getQueryParam(queryString, 'limit')
        const limit = limitParam ? Math.max(0, Number(limitParam)) : store.recordings.length
        return sendJson(res, 200, {
          items: Number.isFinite(limit) ? store.recordings.slice(0, limit) : store.recordings,
        })
      }
      if (method === 'GET' && sub === '/api/projects') {
        return sendJson(res, 200, store.projects)
      }

      // Unified GameCut Core routes (/api/gamecut/games, /recordings, /projects, /deliverables, /productions, /production-jobs)
      const paginateCore = <T,>(items: T[]) => {
        const limitRaw = Number(getQueryParam(queryString, 'limit') ?? 50)
        const offsetRaw = Number(getQueryParam(queryString, 'offset') ?? 0)
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50
        const offset = Number.isFinite(offsetRaw) && offsetRaw >= 0 ? Math.floor(offsetRaw) : 0
        return {
          items: items.slice(offset, offset + limit),
          total: items.length,
          limit,
          offset,
        }
      }

      const cleanupMockGameImageIfUnshared = (assetKey: string | null) => {
        if (!assetKey) return
        const stillUsed = store.coreGames.some((g) => g.image_asset_key === assetKey)
        if (!stillUsed) {
          store.coreGameImages.delete(assetKey)
        }
      }

      if (sub === '/games') {
        if (method === 'GET') {
          const search = (getQueryParam(queryString, 'search') ?? '').trim().toLowerCase()
          const platformFilter = (getQueryParam(queryString, 'platform') ?? '').trim()
          const genreFilter = (getQueryParam(queryString, 'genre') ?? '').trim()
          const sortBy = (getQueryParam(queryString, 'sort_by') ?? 'title').trim()
          const sortDir = (getQueryParam(queryString, 'sort_dir') ?? 'asc').trim()
          const allowedSort = new Set(['id', 'slug', 'title', 'release_year', 'created_at'])
          if (!allowedSort.has(sortBy)) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Unsupported sort_by '${sortBy}'. Allowed values: created_at, id, release_year, slug, title.`,
            })
          }
          const filtered = store.coreGames
            .filter((g) => {
              if (search && !g.title.toLowerCase().includes(search) && !g.slug.toLowerCase().includes(search)) {
                return false
              }
              if (platformFilter && g.platform !== platformFilter) return false
              if (genreFilter && g.genre !== genreFilter) return false
              return true
            })
            .sort((a, b) => {
              const dir = sortDir === 'desc' ? -1 : 1
              const av = (a as Record<string, unknown>)[sortBy]
              const bv = (b as Record<string, unknown>)[sortBy]
              if (av === bv) return (a.id - b.id) * dir
              if (av === null || av === undefined) return 1
              if (bv === null || bv === undefined) return -1
              return av < bv ? -dir : dir
            })
          return sendJson(res, 200, paginateCore(filtered.map(serializeMockGame)))
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          if (!title) {
            return sendJson(res, 422, { code: 'validation_error', detail: 'title is required.' })
          }
          if (title.length > 200) {
            return sendJson(res, 422, { code: 'validation_error', detail: 'Title must be 200 characters or fewer.' })
          }
          const slugCheck = validateMockGameSlug(body.slug)
          if (!slugCheck.value) {
            return sendJson(res, 422, { code: 'validation_error', detail: slugCheck.error ?? 'Invalid slug.' })
          }
          const slug = slugCheck.value
          if (store.coreGames.some((g) => g.slug === slug)) {
            return sendJson(res, 409, { code: 'conflict', detail: `Game with slug '${slug}' already exists.` })
          }
          if (body.release_year !== undefined && body.release_year !== null) {
            const year = Number(body.release_year)
            if (!Number.isInteger(year) || year < 1950 || year > 2100) {
              return sendJson(res, 422, { code: 'validation_error', detail: 'release_year must be an integer between 1950 and 2100.' })
            }
          }
          const imageUrlCheck = validateMockGameImageUrl(body.image_url)
          if (imageUrlCheck.error) {
            return sendJson(res, 422, { code: 'validation_error', detail: imageUrlCheck.error })
          }
          let ingestedAssetKey: string | null = null
          if (imageUrlCheck.value) {
            ingestedAssetKey = generateMockGameImageKey('.webp')
            store.coreGameImages.set(ingestedAssetKey, {
              bytes: MOCK_MANAGED_WEBP_BYTES,
              mediaType: 'image/webp',
            })
          }
          const now = new Date().toISOString()
          const game: MockCoreGame = {
            id: nextCoreGameId++,
            slug,
            title,
            platform: typeof body.platform === 'string' ? body.platform.trim() || null : null,
            genre: typeof body.genre === 'string' ? body.genre.trim() || null : null,
            developer: typeof body.developer === 'string' ? body.developer.trim() || null : null,
            release_year:
              body.release_year !== undefined && body.release_year !== null
                ? Number(body.release_year)
                : null,
            description: typeof body.description === 'string' ? body.description.trim() || null : null,
            default_tags: Array.isArray(body.default_tags)
              ? body.default_tags.map((t) => String(t).trim()).filter(Boolean)
              : null,
            image_url: null,
            image_asset_key: ingestedAssetKey,
            resolved_image_url: ingestedAssetKey
              ? `/api/gamecut/games/${nextCoreGameId - 1}/image?v=${ingestedAssetKey}`
              : null,
            created_at: now,
            updated_at: now,
          }
          store.coreGames.push(game)
          return sendJson(res, 201, serializeMockGame(game))
        }
      }

      const gameImageMatch = sub.match(/^\/games\/(\d+)\/image$/)
      if (gameImageMatch) {
        const gameId = Number(gameImageMatch[1])
        const game = store.coreGames.find((g) => g.id === gameId)
        if (!game) return sendJson(res, 404, { code: 'not_found', detail: `Game ${gameId} not found.` })

        if (method === 'GET') {
          if (!game.image_asset_key) {
            return sendJson(res, 404, { code: 'not_found', detail: `Game ${gameId} has no managed image.` })
          }
          const stored = store.coreGameImages.get(game.image_asset_key)
          if (!stored) {
            return sendJson(res, 404, { code: 'not_found', detail: 'Game image file not found in storage.' })
          }
          const etag = `"${game.image_asset_key}"`
          const requestedVersion = getQueryParam(queryString, 'v')
          const cacheControl =
            requestedVersion === game.image_asset_key
              ? 'public, max-age=31536000, immutable'
              : 'public, max-age=300, must-revalidate'
          res.setHeader('X-DeveloperHub-Api-Mode', 'mock')
          res.setHeader('X-Content-Type-Options', 'nosniff')
          res.setHeader('ETag', etag)
          res.setHeader('Cache-Control', cacheControl)
          if (mockIfNoneMatchMatches(getHeaderValue(req, 'if-none-match'), etag)) {
            res.statusCode = 304
            res.end()
            return
          }
          res.statusCode = 200
          res.setHeader('Content-Type', stored.mediaType)
          res.end(stored.bytes)
          return
        }

        if (method === 'POST') {
          const contentType = getHeaderValue(req, 'content-type') ?? ''
          const rawBytes = await readRawBytes(req)
          const parsed = parseMultipartBody(rawBytes, contentType)
          if (!parsed || !parsed.file) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: 'Multipart upload must include an image file field named "file".',
            })
          }
          const lowerName = parsed.file.filename.toLowerCase()
          const dotIdx = lowerName.lastIndexOf('.')
          const ext = dotIdx >= 0 ? lowerName.slice(dotIdx) : ''
          const expectedMime = MOCK_GAME_IMAGE_EXT_MIME[ext]
          if (!expectedMime) {
            return sendJson(res, 415, {
              code: 'unsupported_media_type',
              detail: `Unsupported image format '${ext || '(none)'}'. Allowed extensions: .gif, .jpeg, .jpg, .png, .webp.`,
            })
          }
          const declaredMime = parsed.file.contentType.split(';', 1)[0].trim().toLowerCase()
          if (
            declaredMime &&
            declaredMime !== 'application/octet-stream' &&
            declaredMime !== 'binary/octet-stream' &&
            declaredMime !== expectedMime
          ) {
            return sendJson(res, 415, {
              code: 'unsupported_media_type',
              detail: `Image MIME type '${declaredMime}' does not match extension '${ext}'.`,
            })
          }
          if (parsed.file.bytes.length === 0) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: 'Uploaded image file is empty.',
            })
          }
          if (parsed.file.bytes.length > MOCK_GAME_IMAGE_MAX_BYTES) {
            return sendJson(res, 413, {
              code: 'payload_too_large',
              detail: `Game image exceeds maximum allowed size of ${MOCK_GAME_IMAGE_MAX_BYTES} bytes.`,
            })
          }
          const detected = detectMockImageFormat(parsed.file.bytes)
          const info = detected ? MOCK_GAME_IMAGE_FORMAT_INFO[detected] : undefined
          if (!info || info.mime !== expectedMime) {
            return sendJson(res, 415, {
              code: 'unsupported_media_type',
              detail: 'Uploaded file content does not match a valid JPEG, PNG, WebP, or GIF image.',
            })
          }
          const oldKey = game.image_asset_key
          const newKey = generateMockGameImageKey(info.ext)
          store.coreGameImages.set(newKey, { bytes: parsed.file.bytes, mediaType: info.mime })
          game.image_asset_key = newKey
          game.image_url = null
          game.updated_at = new Date().toISOString()
          if (oldKey && oldKey !== newKey) {
            cleanupMockGameImageIfUnshared(oldKey)
          }
          return sendJson(res, 200, serializeMockGame(game))
        }

        if (method === 'DELETE') {
          const oldKey = game.image_asset_key
          game.image_asset_key = null
          game.image_url = null
          game.updated_at = new Date().toISOString()
          cleanupMockGameImageIfUnshared(oldKey)
          return sendJson(res, 200, serializeMockGame(game))
        }
      }

      const gameIdMatch = sub.match(/^\/games\/(\d+)$/)
      if (gameIdMatch) {
        const gameId = Number(gameIdMatch[1])
        const game = store.coreGames.find((g) => g.id === gameId)
        if (!game) return sendJson(res, 404, { code: 'not_found', detail: `Game ${gameId} not found.` })

        if (method === 'GET') {
          return sendJson(res, 200, serializeMockGame(game))
        }

        if (method === 'PATCH') {
          const body = await readJson(req)
          if ('image_asset_key' in body && body.image_asset_key !== null) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: 'Managed image asset keys cannot be set directly; use the image upload endpoint.',
            })
          }
          if ('title' in body) {
            if (typeof body.title !== 'string' || !body.title.trim()) {
              return sendJson(res, 422, { code: 'validation_error', detail: "Field 'title' cannot be null or empty." })
            }
            if (body.title.trim().length > 200) {
              return sendJson(res, 422, { code: 'validation_error', detail: 'Title must be 200 characters or fewer.' })
            }
          }
          let nextSlug = game.slug
          if ('slug' in body) {
            if (body.slug === null) {
              return sendJson(res, 422, { code: 'validation_error', detail: "Field 'slug' cannot be null." })
            }
            const slugCheck = validateMockGameSlug(body.slug)
            if (!slugCheck.value) {
              return sendJson(res, 422, { code: 'validation_error', detail: slugCheck.error ?? 'Invalid slug.' })
            }
            if (store.coreGames.some((g) => g.id !== gameId && g.slug === slugCheck.value)) {
              return sendJson(res, 409, {
                code: 'conflict',
                detail: `Game with slug '${slugCheck.value}' already exists.`,
              })
            }
            nextSlug = slugCheck.value
          }
          if ('release_year' in body && body.release_year !== null) {
            const year = Number(body.release_year)
            if (!Number.isInteger(year) || year < 1950 || year > 2100) {
              return sendJson(res, 422, { code: 'validation_error', detail: 'release_year must be an integer between 1950 and 2100.' })
            }
          }
          let nextImageUrl: string | null = null
          let nextImageAssetKey = game.image_asset_key
          if ('image_url' in body) {
            const urlCheck = validateMockGameImageUrl(body.image_url)
            if (urlCheck.error) {
              return sendJson(res, 422, { code: 'validation_error', detail: urlCheck.error })
            }
            if (urlCheck.value !== null) {
              nextImageAssetKey = generateMockGameImageKey('.webp')
              store.coreGameImages.set(nextImageAssetKey, {
                bytes: MOCK_MANAGED_WEBP_BYTES,
                mediaType: 'image/webp',
              })
              nextImageUrl = null
            } else {
              nextImageUrl = null
            }
          }
          if ('image_asset_key' in body && body.image_asset_key === null) {
            nextImageAssetKey = null
          }

          const oldKey = game.image_asset_key
          if ('title' in body && typeof body.title === 'string') game.title = body.title.trim()
          game.slug = nextSlug
          if ('platform' in body) game.platform = typeof body.platform === 'string' ? body.platform.trim() || null : null
          if ('genre' in body) game.genre = typeof body.genre === 'string' ? body.genre.trim() || null : null
          if ('developer' in body) game.developer = typeof body.developer === 'string' ? body.developer.trim() || null : null
          if ('release_year' in body) game.release_year = body.release_year === null ? null : Number(body.release_year)
          if ('description' in body) game.description = typeof body.description === 'string' ? body.description.trim() || null : null
          if ('default_tags' in body) {
            game.default_tags = Array.isArray(body.default_tags)
              ? body.default_tags.map((t) => String(t).trim()).filter(Boolean)
              : null
          }
          game.image_url = nextImageUrl
          game.image_asset_key = nextImageAssetKey
          game.updated_at = new Date().toISOString()

          if (oldKey && oldKey !== nextImageAssetKey) {
            cleanupMockGameImageIfUnshared(oldKey)
          }
          return sendJson(res, 200, serializeMockGame(game))
        }

        if (method === 'DELETE') {
          const projectCount = store.coreProjects.filter((p) => p.game_id === gameId).length
          const recordingCount = store.coreRecordings.filter((r) => !r.is_deleted && r.game_id === gameId).length
          if (projectCount > 0 || recordingCount > 0) {
            return sendJson(res, 409, {
              code: 'conflict',
              detail: `Game '${game.title}' is referenced by ${projectCount} project(s) and ${recordingCount} recording(s) and cannot be deleted.`,
            })
          }
          const oldKey = game.image_asset_key
          const idx = store.coreGames.findIndex((g) => g.id === gameId)
          if (idx >= 0) store.coreGames.splice(idx, 1)
          cleanupMockGameImageIfUnshared(oldKey)
          return sendJson(res, 204)
        }
      }

      if (sub === '/storage-volumes' && method === 'GET') {
        const isOnlineParam = getQueryParam(queryString, 'is_online')
        const isDefaultParam = getQueryParam(queryString, 'is_default')
        const filtered = store.coreStorageVolumes.filter((v) => {
          if (isOnlineParam === 'true' && !v.is_online) return false
          if (isOnlineParam === 'false' && v.is_online) return false
          if (isDefaultParam === 'true' && !v.is_default) return false
          if (isDefaultParam === 'false' && v.is_default) return false
          return true
        })
        return sendJson(res, 200, paginateCore(filtered))
      }

      if (sub === '/storage-volumes/discovered' && method === 'GET') {
        const candidates = [
          {
            name: 'FieldRecorder SSD',
            mount_path: '/Volumes/FieldRecorder',
            volume_type: 'external' as const,
            access_mode: 'read_write' as const,
            is_writable: true,
            unavailable_reason: null,
            permission_guidance: null,
            host_app_hint: null,
            total_bytes: 1_000_000_000_000,
            used_bytes: 280_000_000_000,
            free_bytes: 720_000_000_000,
          },
          {
            name: 'SamsungT7 Shield',
            mount_path: '/Volumes/SamsungT7',
            volume_type: 'external' as const,
            access_mode: 'permission_denied' as const,
            is_writable: false,
            unavailable_reason: 'Permission denied when reading this volume.',
            permission_guidance:
              'macOS blocked access to this removable volume. Open System Settings → Privacy & Security → Files & Folders, enable Removable Volumes for Terminal, then refresh volumes. Full Disk Access is not required.',
            host_app_hint: 'Terminal',
            total_bytes: null,
            used_bytes: null,
            free_bytes: null,
          },
        ]
        const allItems = [
          ...store.coreStorageVolumes
            .filter((v) => v.mount_path.startsWith('/Volumes/'))
            .map((v) => ({
              name: v.name,
              mount_path: v.mount_path,
              volume_type: v.volume_type,
              access_mode: v.access_mode,
              is_writable: v.is_writable,
              unavailable_reason: v.unavailable_reason,
              permission_guidance: v.permission_guidance ?? null,
              host_app_hint: v.access_mode === 'permission_denied' ? 'Terminal' : null,
              total_bytes: v.total_bytes,
              used_bytes: v.used_bytes,
              free_bytes: v.free_bytes,
              already_registered: true,
              registered_volume_id: v.id,
            })),
          ...candidates
            .filter((c) => !store.coreStorageVolumes.some((v) => v.mount_path === c.mount_path))
            .map((c) => ({ ...c, already_registered: false, registered_volume_id: null })),
        ]
        return sendJson(res, 200, allItems)
      }

      if (sub === '/storage-volumes/register' && method === 'POST') {
        const body = await readJson(req)
        const mountPath = typeof body.mount_path === 'string' ? body.mount_path.trim() : ''
        if (!mountPath.startsWith('/Volumes/') || mountPath === '/Volumes/') {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Only eligible mounted external volumes can be registered from discovery.',
          })
        }
        const existing = store.coreStorageVolumes.find((v) => v.mount_path === mountPath)
        if (existing) {
          if (typeof body.name === 'string' && body.name.trim()) {
            existing.name = body.name.trim().slice(0, 120)
          }
          existing.updated_at = new Date().toISOString()
          return sendJson(res, 201, existing)
        }
        const isPermissionDenied = mountPath === '/Volumes/SamsungT7'
        const now = new Date().toISOString()
        const nextId = Math.max(0, ...store.coreStorageVolumes.map((v) => v.id)) + 1
        const name =
          (typeof body.name === 'string' && body.name.trim()) ||
          mountPath.split('/').pop() ||
          'External Volume'
        const newVol: MockStorageVolume = {
          id: nextId,
          name: name.slice(0, 120),
          volume_key: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `vol-${nextId}`,
          mount_path: mountPath,
          volume_type: 'external',
          is_online: true,
          is_default: false,
          mount_verified: !isPermissionDenied,
          is_approved: true,
          is_writable: !isPermissionDenied,
          access_mode: isPermissionDenied ? 'permission_denied' : 'read_write',
          unavailable_reason: isPermissionDenied ? 'Permission denied when reading this volume.' : null,
          permission_guidance: isPermissionDenied
            ? 'macOS blocked access to this removable volume. Open System Settings → Privacy & Security → Files & Folders, enable Removable Volumes for Terminal, then refresh volumes. Full Disk Access is not required.'
            : null,
          total_bytes: isPermissionDenied ? null : 1_000_000_000_000,
          used_bytes: isPermissionDenied ? null : 280_000_000_000,
          free_bytes: isPermissionDenied ? null : 720_000_000_000,
          last_scanned_at: now,
          notes:
            (typeof body.notes === 'string' && body.notes.trim()) ||
            'Explicitly registered from mounted volume discovery.',
          created_at: now,
          updated_at: now,
        }
        store.coreStorageVolumes.push(newVol)
        return sendJson(res, 201, newVol)
      }

      if (sub === '/storage-volumes/approve-folder' && method === 'POST') {
        const body = await readJson(req)
        const folderPath = typeof body.folder_path === 'string' ? body.folder_path.trim().replace(/\/+$/, '') : ''
        if (!folderPath || !folderPath.startsWith('/')) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Folder path must be an absolute path.',
          })
        }
        if (folderPath.startsWith('/System') || folderPath.startsWith('/etc') || folderPath.includes('/game_images')) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'System directories and game_images cannot be approved as recording source folders.',
          })
        }
        const existing = store.coreStorageVolumes.find((v) => v.mount_path === folderPath)
        if (existing) {
          existing.is_online = true
          existing.updated_at = new Date().toISOString()
          return sendJson(res, 201, existing)
        }
        const now = new Date().toISOString()
        const nextId = Math.max(0, ...store.coreStorageVolumes.map((v) => v.id)) + 1
        const baseName =
          (typeof body.name === 'string' && body.name.trim()) ||
          folderPath.split('/').pop() ||
          'Source Folder'
        const newVol: MockStorageVolume = {
          id: nextId,
          name: baseName.slice(0, 120),
          volume_key: `src-folder-${baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || nextId}`,
          mount_path: folderPath,
          volume_type: folderPath.startsWith('/Volumes/') ? 'external' : 'local',
          is_online: true,
          is_default: false,
          mount_verified: true,
          is_approved: true,
          is_writable: true,
          access_mode: 'read_write',
          unavailable_reason: null,
          permission_guidance: null,
          total_bytes: 500_000_000_000,
          used_bytes: 180_000_000_000,
          free_bytes: 320_000_000_000,
          last_scanned_at: now,
          notes:
            (typeof body.notes === 'string' && body.notes.trim()) ||
            'Explicitly approved source folder for zero-copy recording references.',
          created_at: now,
          updated_at: now,
        }
        store.coreStorageVolumes.push(newVol)
        return sendJson(res, 201, newVol)
      }

      const deleteVolMatch = sub.match(/^\/storage-volumes\/(\d+)$/)
      if (deleteVolMatch && method === 'DELETE') {
        const volId = Number(deleteVolMatch[1])
        const idx = store.coreStorageVolumes.findIndex((v) => v.id === volId)
        if (idx === -1) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Storage volume not found.' })
        }
        store.coreStorageVolumes.splice(idx, 1)
        // Preserve recordings when unregistering a volume.
        for (const rec of store.coreRecordings) {
          if (rec.storage_volume_id === volId) {
            rec.storage_volume_id = null
          }
        }
        res.statusCode = 204
        return res.end()
      }

      if (sub === '/recordings/picker/capabilities' && method === 'GET') {
        return sendJson(res, 200, {
          supported: true,
          platform: 'mock',
          supports_folder: true,
          supports_file: true,
          reason: null,
        })
      }

      if (sub === '/recordings/picker/folder' && method === 'POST') {
        const defaultVol = store.coreStorageVolumes.find((v) => v.is_online && v.access_mode === 'read_write')
        const mountPath = defaultVol?.mount_path ?? '/Volumes/StudioDeckMock'
        return sendJson(res, 200, {
          status: 'selected',
          selected_path: mountPath,
          display_name: defaultVol?.name ?? 'Media',
          reason: null,
        })
      }

      if (sub === '/recordings/picker/file' && method === 'POST') {
        const firstFile = store.mockStorageFiles[0]
        const vol = store.coreStorageVolumes.find((v) => v.id === firstFile?.storage_volume_id)
        const base = (vol?.mount_path ?? '/Volumes/StudioDeckMock').replace(/\/+$/, '')
        const rel = firstFile?.relative_path ?? 'captures/demo_clip.mp4'
        return sendJson(res, 200, {
          status: 'selected',
          selected_path: `${base}/${rel}`,
          display_name: rel.split('/').pop() ?? rel,
          reason: null,
        })
      }

      if (sub === '/recordings/scan-folder' && method === 'POST') {
        const body = await readJson(req)
        const rawFolder = typeof body.folder_path === 'string' ? body.folder_path.trim().replace(/\/+$/, '') : ''
        if (!rawFolder || !rawFolder.startsWith('/')) {
          return sendJson(res, 422, { code: 'validation_error', detail: 'Folder path must be absolute.' })
        }
        const matchedVol = store.coreStorageVolumes.find(
          (v) => rawFolder === v.mount_path || rawFolder.startsWith(`${v.mount_path}/`),
        )
        const folderName = rawFolder.split('/').pop() || rawFolder
        if (!matchedVol) {
          return sendJson(res, 200, {
            status: 'needs_approval',
            folder_path: rawFolder,
            folder_name: folderName,
            friendly_path: rawFolder,
            storage_volume_id: null,
            storage_volume_name: null,
            needs_approval: true,
            approval_reason:
              'This folder is outside StudioDeck registered source locations. Approve it to index videos in place without copying.',
            permission_guidance: null,
            total_count: 0,
            registered_count: 0,
            new_count: 0,
            truncated: false,
            items: [],
          })
        }
        const files = store.mockStorageFiles.filter((f) => f.storage_volume_id === matchedVol.id)
        let registeredCount = 0
        const items = files.map((f) => {
          const existing = store.coreRecordings.find(
            (r) => !r.is_deleted && r.storage_volume_id === matchedVol.id && r.relative_path === f.relative_path,
          )
          if (existing) registeredCount += 1
          const slashIdx = f.relative_path.lastIndexOf('/')
          return {
            relative_path: f.relative_path,
            relative_folder: slashIdx >= 0 ? f.relative_path.slice(0, slashIdx) : '',
            filename: f.filename,
            extension: f.extension,
            file_size_bytes: f.file_size_bytes,
            modified_at: f.modified_at,
            duration_seconds: 180,
            width: 1920,
            height: 1080,
            already_registered: Boolean(existing),
            existing_recording_id: existing?.id ?? null,
            thumbnail_token: null,
          }
        })
        const pageSize = Math.max(1, Math.min(Number(body.page_size) || 200, 500))
        const offset = typeof body.cursor === 'string' && body.cursor.includes('.')
          ? Math.max(0, Number(body.cursor.split('.')[1]) || 0)
          : 0
        const sliced = items.slice(offset, offset + pageSize)
        const nextOffset = offset + sliced.length
        const hasMore = nextOffset < items.length
        return sendJson(res, 200, {
          status: 'ok',
          folder_path: rawFolder,
          folder_name: folderName,
          friendly_path: rawFolder,
          storage_volume_id: matchedVol.id,
          storage_volume_name: matchedVol.name,
          needs_approval: false,
          approval_reason: null,
          permission_guidance: null,
          total_count: items.length,
          registered_count: registeredCount,
          new_count: items.length - registeredCount,
          page_size: pageSize,
          offset,
          returned_count: sliced.length,
          has_more: hasMore,
          next_cursor: hasMore ? `mockscan.${nextOffset}` : null,
          truncated: false,
          items: sliced,
        })
      }

      if (sub === '/recordings/storage-files' && method === 'GET') {
        const volIdParam = getQueryParam(queryString, 'storage_volume_id')
        const volId = volIdParam ? Number(volIdParam) : null
        const subpathRaw = getQueryParam(queryString, 'subpath') ?? ''
        const recursiveParam = getQueryParam(queryString, 'recursive')
        const recursive = recursiveParam === null ? true : recursiveParam.toLowerCase() !== 'false'
        const limitParam = Number(getQueryParam(queryString, 'limit') ?? '200')
        const normalizedSub = validateMockRelativePath(subpathRaw, true)
        if (normalizedSub === null) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Absolute paths and parent directory traversal are not allowed.',
          })
        }
        if (
          normalizedSub.toLowerCase() === 'game_images' ||
          normalizedSub.toLowerCase().startsWith('game_images/')
        ) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail:
              'The game_images directory is reserved for game catalogue artwork and cannot be used for video recordings.',
          })
        }
        const selectedVol =
          volId !== null
            ? store.coreStorageVolumes.find((v) => v.id === volId)
            : store.coreStorageVolumes.find((v) => v.is_default && v.is_online)
        if (volId !== null && !selectedVol) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Storage volume not found.' })
        }
        if (selectedVol && selectedVol.access_mode === 'permission_denied') {
          return sendJson(res, 503, {
            code: 'volume_unavailable',
            detail:
              selectedVol.permission_guidance ??
              `Permission denied accessing '${selectedVol.name}'.`,
          })
        }
        if (selectedVol && !selectedVol.is_online) {
          return sendJson(res, 503, {
            code: 'volume_unavailable',
            detail: `Storage volume '${selectedVol.name}' is marked offline.`,
          })
        }
        const effectiveVolId = selectedVol?.id ?? null
        const prefix = normalizedSub ? `${normalizedSub}/` : ''
        const volumeFiles = store.mockStorageFiles.filter(
          (f) =>
            (effectiveVolId === null ? true : f.storage_volume_id === effectiveVolId) &&
            !f.relative_path.toLowerCase().startsWith('game_images/'),
        )
        const scopedFiles = volumeFiles.filter((f) => (prefix ? f.relative_path.startsWith(prefix) : true))

        const dirStats = new Map<
          string,
          { name: string; relative_path: string; video_count: number; direct_video_count: number; has_subdirectories: boolean }
        >()
        for (const f of scopedFiles) {
          const rest = prefix ? f.relative_path.slice(prefix.length) : f.relative_path
          const slashIdx = rest.indexOf('/')
          if (slashIdx < 0) continue
          const childName = rest.slice(0, slashIdx)
          const childPath = normalizedSub ? `${normalizedSub}/${childName}` : childName
          const tail = rest.slice(slashIdx + 1)
          const isNested = tail.includes('/')
          const current = dirStats.get(childName) ?? {
            name: childName,
            relative_path: childPath,
            video_count: 0,
            direct_video_count: 0,
            has_subdirectories: false,
          }
          current.video_count += 1
          if (isNested) {
            current.has_subdirectories = true
          } else {
            current.direct_video_count += 1
          }
          dirStats.set(childName, current)
        }
        const directories = Array.from(dirStats.values()).sort((a, b) => a.name.localeCompare(b.name))

        const items = scopedFiles
          .filter((f) => {
            if (recursive) return true
            const rest = prefix ? f.relative_path.slice(prefix.length) : f.relative_path
            return !rest.includes('/')
          })
          .slice(0, Math.max(1, Math.min(Number.isFinite(limitParam) ? limitParam : 200, 500)))
          .map((f) => {
            const existing = store.coreRecordings.find(
              (r) =>
                !r.is_deleted &&
                r.relative_path === f.relative_path &&
                (effectiveVolId === null ? true : r.storage_volume_id === effectiveVolId),
            )
            return {
              relative_path: f.relative_path,
              filename: f.filename,
              extension: f.extension,
              media_type:
                f.extension === '.mkv'
                  ? 'video/x-matroska'
                  : f.extension === '.mov'
                    ? 'video/quicktime'
                    : f.extension === '.webm'
                      ? 'video/webm'
                      : 'video/mp4',
              file_size_bytes: f.file_size_bytes,
              modified_at: f.modified_at,
              storage_volume_id: effectiveVolId,
              already_imported: Boolean(existing),
              existing_recording_id: existing?.id ?? null,
            }
          })
        const subParts = normalizedSub ? normalizedSub.split('/').filter(Boolean) : []
        const parentSubpath =
          subParts.length === 0 ? null : subParts.length === 1 ? '' : subParts.slice(0, -1).join('/')

        return sendJson(res, 200, {
          storage_volume_id: effectiveVolId,
          volume_name: selectedVol?.name ?? 'Default media storage',
          subpath: normalizedSub || null,
          parent_subpath: parentSubpath,
          recursive,
          is_writable: selectedVol ? selectedVol.is_writable : true,
          directories,
          items,
          total: items.length,
          truncated: false,
          allowed_extensions: [...MOCK_ALLOWED_VIDEO_EXTENSIONS],
        })
      }

      if (sub === '/recordings/import' && method === 'POST') {
        const body = await readJson(req)
        const rawPaths = Array.isArray(body.relative_paths) ? body.relative_paths : []
        if (!rawPaths.length) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Select at least one recording to import.',
          })
        }
        const gameId = typeof body.game_id === 'number' ? body.game_id : null
        if (gameId !== null && !store.coreGames.some((g) => g.id === gameId)) {
          return sendJson(res, 404, { code: 'not_found', detail: `Game ${gameId} not found.` })
        }
        const volId = typeof body.storage_volume_id === 'number' ? body.storage_volume_id : null
        const selectedVol =
          volId !== null
            ? store.coreStorageVolumes.find((v) => v.id === volId)
            : store.coreStorageVolumes.find((v) => v.is_default && v.is_online)
        if (volId !== null && !selectedVol) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Storage volume not found.' })
        }
        if (selectedVol && !selectedVol.is_online) {
          return sendJson(res, 503, {
            code: 'volume_unavailable',
            detail: `Storage volume '${selectedVol.name}' is marked offline.`,
          })
        }
        const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null
        const seen = new Set<string>()
        const results: Array<Record<string, unknown>> = []
        let importedCount = 0
        let skippedCount = 0
        let errorCount = 0

        for (const entry of rawPaths) {
          const raw = typeof entry === 'string' ? entry : ''
          const normalized = validateMockRelativePath(raw, false)
          const fallbackName = raw.split('/').pop() || raw
          if (!normalized) {
            errorCount += 1
            results.push({
              relative_path: raw,
              filename: fallbackName,
              status: 'error',
              recording_id: null,
              recording: null,
              reason: 'Absolute paths and parent directory traversal are not allowed.',
            })
            continue
          }
          if (
            normalized.toLowerCase() === 'game_images' ||
            normalized.toLowerCase().startsWith('game_images/')
          ) {
            errorCount += 1
            results.push({
              relative_path: raw,
              filename: fallbackName,
              status: 'error',
              recording_id: null,
              recording: null,
              reason:
                'The game_images directory is reserved for game catalogue artwork and cannot be used for video recordings.',
            })
            continue
          }
          if (seen.has(normalized)) {
            skippedCount += 1
            results.push({
              relative_path: normalized,
              filename: normalized.split('/').pop() || normalized,
              status: 'skipped_duplicate',
              recording_id: null,
              recording: null,
              reason: 'Duplicate path in import request.',
            })
            continue
          }
          seen.add(normalized)
          const storageItem = store.mockStorageFiles.find(
            (f) =>
              f.relative_path === normalized &&
              (selectedVol ? f.storage_volume_id === selectedVol.id : true),
          )
          if (!storageItem) {
            errorCount += 1
            results.push({
              relative_path: normalized,
              filename: normalized.split('/').pop() || normalized,
              status: 'error',
              recording_id: null,
              recording: null,
              reason: `File '${normalized}' does not exist in storage.`,
            })
            continue
          }
          const dupByPath = store.coreRecordings.find(
            (r) =>
              !r.is_deleted &&
              (r.relative_path === storageItem.relative_path || r.sha256 === storageItem.sha256),
          )
          if (dupByPath) {
            skippedCount += 1
            results.push({
              relative_path: normalized,
              filename: storageItem.filename,
              status: 'skipped_duplicate',
              recording_id: dupByPath.id,
              recording: null,
              reason: `Already imported as recording #${dupByPath.id}.`,
            })
            continue
          }
          const now = new Date().toISOString()
          const id = nextCoreRecordingId++
          const versionId = nextCoreFileVersionId++
          const created: MockCoreRecording = {
            id,
            game_id: gameId,
            storage_volume_id: selectedVol?.id ?? null,
            filename: storageItem.filename,
            original_filename: storageItem.filename,
            relative_path: storageItem.relative_path,
            sha256: storageItem.sha256,
            duration_seconds: null,
            file_size_bytes: storageItem.file_size_bytes,
            availability: 'available',
            review_status: 'unreviewed',
            recorded_at: null,
            ingested_at: now,
            is_deleted: false,
            file_verified: true,
            notes,
            media_metadata: {
              id,
              recording_id: id,
              container_format: storageItem.extension.replace(/^\./, ''),
              video_codec: null,
              video_profile: null,
              width: null,
              height: null,
              fps: null,
              frame_count: null,
              bit_rate_bps: null,
              pixel_format: null,
              color_space: null,
              color_transfer: null,
              color_primaries: null,
              is_hdr: false,
              hdr_format: null,
              audio_codec: null,
              audio_sample_rate_hz: null,
              audio_channels: null,
              audio_track_count: null,
              subtitle_track_count: null,
              raw_probe_json: null,
              probed_at: null,
              created_at: now,
              updated_at: now,
            },
            file_versions: [
              {
                id: versionId,
                recording_id: id,
                storage_volume_id: selectedVol?.id ?? null,
                version_number: 1,
                role: 'source',
                relative_path: storageItem.relative_path,
                filename: storageItem.filename,
                sha256: storageItem.sha256,
                file_size_bytes: storageItem.file_size_bytes,
                duration_seconds: null,
                is_current: true,
                is_available: true,
                file_verified: true,
                notes,
                created_at: now,
                updated_at: now,
              },
            ],
            created_at: now,
            updated_at: now,
          }
          store.coreRecordings.push(created)
          importedCount += 1
          results.push({
            relative_path: normalized,
            filename: storageItem.filename,
            status: 'imported',
            recording_id: id,
            recording: created,
            reason: null,
          })
        }

        return sendJson(res, 200, {
          imported_count: importedCount,
          skipped_count: skippedCount,
          error_count: errorCount,
          results,
        })
      }

      if (sub === '/recordings/upload' && method === 'POST') {
        const contentType = getHeaderValue(req, 'content-type') ?? ''
        const rawBytes = await readRawBytes(req)
        const parsed = parseMultipartBody(rawBytes, contentType)
        if (!parsed || !parsed.file) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Multipart upload must include a video file field named "file".',
          })
        }
        const safeFilename = sanitizeMockUploadFilename(parsed.file.filename)
        if (!safeFilename) {
          return sendJson(res, 415, {
            code: 'unsupported_media_type',
            detail: `Unsupported video format. Allowed extensions: ${MOCK_ALLOWED_VIDEO_EXTENSIONS.join(', ')}.`,
          })
        }
        const fileMime = parsed.file.contentType.split(';', 1)[0].trim().toLowerCase()
        if (
          fileMime &&
          !fileMime.startsWith('video/') &&
          fileMime !== 'application/octet-stream' &&
          fileMime !== 'binary/octet-stream'
        ) {
          return sendJson(res, 415, {
            code: 'unsupported_media_type',
            detail: `Unsupported Content-Type '${fileMime}'. Expected a video/* media file.`,
          })
        }
        if (parsed.file.bytes.length === 0) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Uploaded file is empty (0 bytes).',
          })
        }
        const subdirNorm = validateMockRelativePath(parsed.fields.subdir ?? '', true)
        if (subdirNorm === null) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Upload destination folder escapes approved media storage.',
          })
        }
        if (
          subdirNorm.toLowerCase() === 'game_images' ||
          subdirNorm.toLowerCase().startsWith('game_images/')
        ) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail:
              'The game_images directory is reserved for game catalogue artwork and cannot be used for video recordings.',
          })
        }
        const gameId = parsed.fields.game_id ? Number(parsed.fields.game_id) : null
        if (gameId !== null && !store.coreGames.some((g) => g.id === gameId)) {
          return sendJson(res, 404, { code: 'not_found', detail: `Game ${gameId} not found.` })
        }
        const sha256 = computeMockBytesHash(parsed.file.bytes)
        const existingDup = store.coreRecordings.find((r) => !r.is_deleted && r.sha256 === sha256)
        if (existingDup) {
          return sendJson(res, 409, {
            code: 'conflict',
            detail: `This recording is already stored as recording #${existingDup.id} (${existingDup.filename}).`,
          })
        }
        const requestedVolId = parsed.fields.storage_volume_id
          ? Number(parsed.fields.storage_volume_id)
          : null
        const targetVol =
          requestedVolId !== null
            ? store.coreStorageVolumes.find((v) => v.id === requestedVolId)
            : store.coreStorageVolumes.find((v) => v.is_default && v.is_online)
        if (requestedVolId !== null && !targetVol) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Storage volume not found.' })
        }
        if (targetVol && targetVol.access_mode === 'permission_denied') {
          return sendJson(res, 503, {
            code: 'volume_unavailable',
            detail:
              targetVol.permission_guidance ||
              targetVol.unavailable_reason ||
              `Permission denied accessing '${targetVol.name}'. Allow Removable Volumes in macOS Privacy & Security → Files & Folders.`,
          })
        }
        if (targetVol && !targetVol.is_online) {
          return sendJson(res, 503, {
            code: 'volume_unavailable',
            detail: `Storage volume '${targetVol.name}' is offline or disconnected.`,
          })
        }
        if (targetVol && !targetVol.is_writable) {
          return sendJson(res, 503, {
            code: 'volume_unavailable',
            detail: `Storage volume '${targetVol.name}' is read-only and cannot accept uploads.`,
          })
        }
        const volId = targetVol?.id ?? null
        const relPath = subdirNorm ? `${subdirNorm}/${safeFilename}` : safeFilename
        const ext = safeFilename.slice(safeFilename.lastIndexOf('.') + 1).toLowerCase()
        const now = new Date().toISOString()
        const id = nextCoreRecordingId++
        const versionId = nextCoreFileVersionId++
        const notes = parsed.fields.notes?.trim() || null
        const created: MockCoreRecording = {
          id,
          game_id: gameId,
          storage_volume_id: volId,
          filename: safeFilename,
          original_filename: parsed.file.filename,
          relative_path: relPath,
          sha256,
          duration_seconds: null,
          file_size_bytes: parsed.file.bytes.length,
          availability: 'available',
          review_status: 'unreviewed',
          recorded_at: null,
          ingested_at: now,
          is_deleted: false,
          file_verified: true,
          notes,
          media_metadata: {
            id,
            recording_id: id,
            container_format: ext,
            video_codec: null,
            video_profile: null,
            width: null,
            height: null,
            fps: null,
            frame_count: null,
            bit_rate_bps: null,
            pixel_format: null,
            color_space: null,
            color_transfer: null,
            color_primaries: null,
            is_hdr: false,
            hdr_format: null,
            audio_codec: null,
            audio_sample_rate_hz: null,
            audio_channels: null,
            audio_track_count: null,
            subtitle_track_count: null,
            raw_probe_json: null,
            probed_at: null,
            created_at: now,
            updated_at: now,
          },
          file_versions: [
            {
              id: versionId,
              recording_id: id,
              storage_volume_id: volId,
              version_number: 1,
              role: 'source',
              relative_path: relPath,
              filename: safeFilename,
              sha256,
              file_size_bytes: parsed.file.bytes.length,
              duration_seconds: null,
              is_current: true,
              is_available: true,
              file_verified: true,
              notes,
              created_at: now,
              updated_at: now,
            },
          ],
          created_at: now,
          updated_at: now,
        }
        store.coreRecordings.push(created)
        store.mockStorageFiles.push({
          relative_path: relPath,
          filename: safeFilename,
          extension: `.${ext}`,
          file_size_bytes: parsed.file.bytes.length,
          modified_at: now,
          storage_volume_id: volId,
          sha256,
        })
        return sendJson(res, 201, created)
      }

      const serializeMockRecording = (rec: MockCoreRecording) => {
        const game = rec.game_id !== null ? store.coreGames.find((g) => g.id === rec.game_id) : null
        const vol =
          rec.storage_volume_id !== null
            ? store.coreStorageVolumes.find((v) => v.id === rec.storage_volume_id)
            : null
        const projectNames = store.coreProjectRecordingLinks
          .filter((link) => link.recording_id === rec.id)
          .map((link) => store.coreProjects.find((p) => p.id === link.project_id)?.name)
          .filter((name): name is string => Boolean(name))
        const defaultMount = vol?.mount_path ?? '/Volumes/StudioDeckMock'
        const fallbackSourcePath = `${defaultMount.replace(/\/+$/, '')}/${rec.relative_path}`
        return {
          ...rec,
          source_path: rec.source_path ?? fallbackSourcePath,
          volume_identity: rec.volume_identity ?? (vol ? `vol:${vol.volume_key}` : 'local:default'),
          file_extension:
            rec.file_extension ??
            (rec.filename.includes('.') ? rec.filename.slice(rec.filename.lastIndexOf('.')).toLowerCase() : '.mp4'),
          media_type: rec.media_type ?? 'video/mp4',
          source_mtime_ns: rec.source_mtime_ns ?? Date.parse(rec.updated_at) * 1_000_000,
          source_modified_at: rec.source_modified_at ?? rec.updated_at,
          source_device_id: rec.source_device_id ?? '16777220',
          source_inode: rec.source_inode ?? String(100000 + rec.id),
          fingerprint_status: rec.fingerprint_status ?? (rec.sha256 ? 'ready' : 'pending'),
          fingerprint_progress_pct: rec.fingerprint_progress_pct ?? (rec.sha256 ? 100 : 0),
          fingerprint_error: rec.fingerprint_error ?? null,
          last_verified_at: rec.last_verified_at ?? (rec.availability === 'available' ? rec.updated_at : null),
          workflow_status: rec.workflow_status ?? 'active',
          completed_at: rec.completed_at ?? null,
          game_title: game?.title ?? null,
          storage_volume_name: vol?.name ?? null,
          associated_project_names: Array.from(new Set(projectNames)),
        }
      }

      const relinkFileMatch = sub.match(/^\/recordings\/(\d+)\/relink-file$/)
      if (relinkFileMatch && method === 'POST') {
        const recId = Number(relinkFileMatch[1])
        const rec = store.coreRecordings.find((r) => r.id === recId && !r.is_deleted)
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        const body = await readJson(req)
        const candPath = typeof body.candidate_path === 'string' ? body.candidate_path.trim() : ''
        if (!candPath) {
          return sendJson(res, 422, { code: 'validation_error', detail: 'Candidate path is required.' })
        }
        const candFile = store.mockStorageFiles.find((f) => candPath.endsWith(`/${f.relative_path}`))
        const candHash = candFile?.sha256 ?? rec.sha256 ?? computeMockSha256({ candPath })
        if (rec.sha256 && candHash !== rec.sha256) {
          return sendJson(res, 200, {
            status: 'hash_mismatch',
            matched: false,
            reason:
              "The selected file's SHA-256 fingerprint does not match the original recording. Use Replace source video if you want a different file.",
            stored_sha256: rec.sha256,
            candidate_sha256: candHash,
            candidate_source_path: candPath,
            recording: serializeMockRecording(rec),
          })
        }
        const now = new Date().toISOString()
        rec.source_path = candPath
        rec.filename = candPath.split('/').pop() ?? rec.filename
        rec.availability = 'available'
        rec.file_verified = true
        rec.last_verified_at = now
        rec.updated_at = now
        rec.file_versions = [
          ...(rec.file_versions ?? []).map((fv) => ({ ...fv, is_current: false })),
          {
            id: Math.max(0, ...(rec.file_versions ?? []).map((fv) => Number(fv.id) || 0)) + 1,
            recording_id: rec.id,
            storage_volume_id: rec.storage_volume_id,
            version_number: (rec.file_versions?.length ?? 0) + 1,
            role: 'source',
            relative_path: rec.relative_path,
            filename: rec.filename,
            sha256: rec.sha256,
            file_size_bytes: rec.file_size_bytes,
            duration_seconds: rec.duration_seconds,
            is_current: true,
            is_available: true,
            file_verified: true,
            notes: 'Relinked (exact SHA-256 match).',
            created_at: now,
            updated_at: now,
          },
        ]
        return sendJson(res, 200, {
          status: 'relinked',
          matched: true,
          reason: 'Relinked successfully after exact SHA-256 match. Recording ID and associations preserved.',
          stored_sha256: rec.sha256,
          candidate_sha256: candHash,
          candidate_source_path: candPath,
          recording: serializeMockRecording(rec),
        })
      }

      const replaceSourceMatch = sub.match(/^\/recordings\/(\d+)\/replace-source$/)
      if (replaceSourceMatch && method === 'POST') {
        const recId = Number(replaceSourceMatch[1])
        const rec = store.coreRecordings.find((r) => r.id === recId && !r.is_deleted)
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        const body = await readJson(req)
        const candPath = typeof body.candidate_path === 'string' ? body.candidate_path.trim() : ''
        const confirmed = body.confirmed === true
        const candFile = store.mockStorageFiles.find((f) => candPath.endsWith(`/${f.relative_path}`))
        const candName = candPath.split('/').pop() ?? rec.filename
        const candSize = candFile?.file_size_bytes ?? (rec.file_size_bytes ?? 1024 * 1024) + 4096
        const candHash = candFile?.sha256 ?? computeMockSha256({ replace: candPath, recId })
        const hashesMatch = Boolean(rec.sha256 && rec.sha256 === candHash)
        const preview = {
          previous_source_path: rec.source_path ?? null,
          previous_filename: rec.filename,
          previous_file_size_bytes: rec.file_size_bytes ?? null,
          previous_sha256: rec.sha256 ?? null,
          candidate_source_path: candPath,
          candidate_filename: candName,
          candidate_file_size_bytes: candSize,
          candidate_sha256: candHash,
          hashes_match: hashesMatch,
          dependent_analysis_plans_count: 1,
          dependent_reviews_count: 0,
          dependent_projects_count: 0,
        }
        if (!confirmed) {
          return sendJson(res, 200, {
            status: hashesMatch ? 'same_file' : 'preview',
            confirmed: false,
            reason: 'Review old and new source files before confirming replacement.',
            stale_analysis_plans_marked: 0,
            preview,
            recording: null,
          })
        }
        const now = new Date().toISOString()
        rec.source_path = candPath
        rec.filename = candName
        rec.file_size_bytes = candSize
        rec.sha256 = candHash
        rec.availability = 'available'
        rec.file_verified = true
        rec.last_verified_at = now
        rec.updated_at = now
        rec.file_versions = [
          ...(rec.file_versions ?? []).map((fv) => ({ ...fv, is_current: false })),
          {
            id: Math.max(0, ...(rec.file_versions ?? []).map((fv) => Number(fv.id) || 0)) + 1,
            recording_id: rec.id,
            storage_volume_id: rec.storage_volume_id,
            version_number: (rec.file_versions?.length ?? 0) + 1,
            role: 'source',
            relative_path: candName,
            filename: candName,
            sha256: candHash,
            file_size_bytes: candSize,
            duration_seconds: rec.duration_seconds,
            is_current: true,
            is_available: true,
            file_verified: true,
            notes: 'Source video intentionally replaced.',
            created_at: now,
            updated_at: now,
          },
        ]
        return sendJson(res, 200, {
          status: 'replaced',
          confirmed: true,
          reason: 'Source video replaced and dependent analysis plans marked superseded.',
          stale_analysis_plans_marked: hashesMatch ? 0 : 1,
          preview,
          recording: serializeMockRecording(rec),
        })
      }

      if (sub === '/recordings/register' && method === 'POST') {
        const body = await readJson(req)
        const rawPaths = Array.isArray(body.relative_paths)
          ? body.relative_paths.filter((p): p is string => typeof p === 'string')
          : []
        const folderSubpath = typeof body.folder_subpath === 'string' ? body.folder_subpath : null
        const recursive = body.recursive !== false
        if (!rawPaths.length && folderSubpath === null) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'Select at least one video file or a folder to register.',
          })
        }
        const gameId = typeof body.game_id === 'number' ? body.game_id : null
        if (gameId !== null && !store.coreGames.some((g) => g.id === gameId)) {
          return sendJson(res, 404, { code: 'not_found', detail: `Game ${gameId} not found.` })
        }
        const volId = typeof body.storage_volume_id === 'number' ? body.storage_volume_id : null
        const selectedVol =
          volId !== null
            ? store.coreStorageVolumes.find((v) => v.id === volId)
            : store.coreStorageVolumes.find((v) => v.is_default && v.is_online)
        if (volId !== null && !selectedVol) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Storage volume not found.' })
        }
        if (selectedVol && (!selectedVol.is_online || selectedVol.access_mode === 'permission_denied')) {
          return sendJson(res, 503, {
            code: 'volume_unavailable',
            detail:
              selectedVol.permission_guidance ??
              selectedVol.unavailable_reason ??
              `Storage volume '${selectedVol.name}' is unavailable.`,
          })
        }
        const effectiveVolId = selectedVol?.id ?? null
        const mountBase = (selectedVol?.mount_path ?? '/Volumes/StudioDeckMock').replace(/\/+$/, '')
        const candidateSet = [...rawPaths]
        if (folderSubpath !== null) {
          const normalizedFolder = validateMockRelativePath(folderSubpath, true)
          if (normalizedFolder === null) {
            return sendJson(res, 422, { code: 'validation_error', detail: 'Invalid folder subpath.' })
          }
          const prefix = normalizedFolder ? `${normalizedFolder}/` : ''
          for (const f of store.mockStorageFiles) {
            if (effectiveVolId !== null && f.storage_volume_id !== effectiveVolId) continue
            if (prefix && !f.relative_path.startsWith(prefix)) continue
            if (!recursive) {
              const rest = prefix ? f.relative_path.slice(prefix.length) : f.relative_path
              if (rest.includes('/')) continue
            }
            candidateSet.push(f.relative_path)
          }
        }
        const waitForFingerprint = body.wait_for_fingerprint !== false
        const notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null
        const results: Array<Record<string, unknown>> = []
        const seen = new Set<string>()
        let registeredCount = 0
        let updatedCount = 0
        let skippedCount = 0
        let errorCount = 0
        const now = new Date().toISOString()
        for (const raw of candidateSet) {
          const normalized = validateMockRelativePath(raw, false)
          if (!normalized) {
            errorCount += 1
            results.push({
              relative_path: raw,
              source_path: null,
              filename: raw,
              status: 'error',
              recording_id: null,
              recording: null,
              reason: 'Invalid relative path.',
            })
            continue
          }
          if (seen.has(normalized)) {
            skippedCount += 1
            results.push({
              relative_path: normalized,
              source_path: `${mountBase}/${normalized}`,
              filename: normalized.split('/').pop() ?? normalized,
              status: 'skipped_duplicate',
              recording_id: null,
              recording: null,
              reason: 'Duplicate path in registration request.',
            })
            continue
          }
          seen.add(normalized)
          const existing = store.coreRecordings.find(
            (r) =>
              !r.is_deleted &&
              r.relative_path === normalized &&
              (effectiveVolId === null ? r.storage_volume_id === null : r.storage_volume_id === effectiveVolId),
          )
          if (existing) {
            const matchedExistingFile = store.mockStorageFiles.find(
              (f) => f.relative_path === normalized && (effectiveVolId === null || f.storage_volume_id === effectiveVolId),
            )
            existing.storage_volume_id = effectiveVolId
            existing.relative_path = normalized
            existing.source_path = `${mountBase}/${normalized}`
            if (matchedExistingFile?.file_size_bytes) {
              existing.file_size_bytes = matchedExistingFile.file_size_bytes
            }
            if (matchedExistingFile?.modified_at) {
              existing.source_modified_at = matchedExistingFile.modified_at
            }
            if (gameId !== null) existing.game_id = gameId
            if (notes !== null) existing.notes = notes
            existing.ingested_at = now
            existing.updated_at = now
            updatedCount += 1
            results.push({
              relative_path: normalized,
              source_path: existing.source_path,
              filename: existing.filename,
              status: 'updated',
              recording_id: existing.id,
              recording: serializeMockRecording(existing),
              reason: `Updated existing recording #${existing.id} metadata.`,
            })
            continue
          }
          const matchedFile = store.mockStorageFiles.find(
            (f) => f.relative_path === normalized && (effectiveVolId === null || f.storage_volume_id === effectiveVolId),
          )
          const filename = normalized.split('/').pop() ?? normalized
          const ext = filename.includes('.') ? filename.slice(filename.lastIndexOf('.')).toLowerCase() : '.mp4'
          const nextId = Math.max(0, ...store.coreRecordings.map((r) => r.id)) + 1
          const sha = matchedFile?.sha256 ?? computeMockSha256({ normalized, effectiveVolId })
          const created: MockCoreRecording = {
            id: nextId,
            game_id: gameId,
            storage_volume_id: effectiveVolId,
            filename,
            original_filename: filename,
            relative_path: normalized,
            source_path: `${mountBase}/${normalized}`,
            volume_identity: selectedVol ? `vol:${selectedVol.volume_key}` : 'local:default',
            file_extension: ext,
            media_type: ext === '.mkv' ? 'video/x-matroska' : ext === '.mov' ? 'video/quicktime' : 'video/mp4',
            sha256: sha,
            file_size_bytes: matchedFile?.file_size_bytes ?? 1024 * 1024,
            source_mtime_ns: Date.now() * 1_000_000,
            source_modified_at: matchedFile?.modified_at ?? now,
            source_device_id: '16777220',
            source_inode: String(200000 + nextId),
            fingerprint_status: waitForFingerprint ? 'ready' : 'pending',
            fingerprint_progress_pct: waitForFingerprint ? 100 : 0,
            fingerprint_error: null,
            last_verified_at: waitForFingerprint ? now : null,
            duration_seconds: waitForFingerprint ? 120 : null,
            availability: waitForFingerprint ? 'available' : 'unverified',
            review_status: 'unreviewed',
            workflow_status: 'active',
            completed_at: null,
            recorded_at: now,
            ingested_at: now,
            is_deleted: false,
            file_verified: waitForFingerprint,
            notes,
            media_metadata: null,
            file_versions: [],
            created_at: now,
            updated_at: now,
          }
          store.coreRecordings.push(created)
          registeredCount += 1
          results.push({
            relative_path: normalized,
            source_path: created.source_path,
            filename,
            status: 'registered',
            recording_id: created.id,
            recording: serializeMockRecording(created),
            reason: null,
          })
        }
        return sendJson(res, 200, {
          registered_count: registeredCount,
          updated_count: updatedCount,
          skipped_count: skippedCount,
          error_count: errorCount,
          fingerprints_queued: 0,
          results,
        })
      }

      if (sub === '/recordings/relink-batch' && method === 'POST') {
        const body = await readJson(req)
        const volId = typeof body.storage_volume_id === 'number' ? body.storage_volume_id : null
        const selectedVol =
          volId !== null
            ? store.coreStorageVolumes.find((v) => v.id === volId)
            : store.coreStorageVolumes.find((v) => v.is_default)
        const mountBase = (selectedVol?.mount_path ?? '/Volumes/StudioDeckMock').replace(/\/+$/, '')
        const relinked: Array<Record<string, unknown>> = []
        const unmatchedRecordings: Array<Record<string, unknown>> = []
        const targetIds = Array.isArray(body.recording_ids) ? new Set(body.recording_ids) : null
        for (const rec of store.coreRecordings) {
          if (rec.is_deleted) continue
          if (targetIds && !targetIds.has(rec.id)) continue
          if (!targetIds && rec.availability !== 'missing' && rec.availability !== 'changed') continue
          const matchFile = store.mockStorageFiles.find((f) => rec.sha256 && f.sha256 === rec.sha256)
          if (matchFile) {
            const prevSource = rec.source_path ?? null
            rec.relative_path = matchFile.relative_path
            rec.source_path = `${mountBase}/${matchFile.relative_path}`
            rec.availability = 'available'
            rec.file_verified = true
            rec.last_verified_at = new Date().toISOString()
            relinked.push({
              recording_id: rec.id,
              filename: rec.filename,
              previous_source_path: prevSource,
              new_source_path: rec.source_path,
              candidate_paths: [],
              reason: 'Relinked via exact unique SHA-256 match.',
            })
          } else {
            unmatchedRecordings.push({
              recording_id: rec.id,
              filename: rec.filename,
              previous_source_path: rec.source_path ?? null,
              new_source_path: null,
              candidate_paths: [],
              reason: 'No file with a matching SHA-256 hash was found in the selected folder.',
            })
          }
        }
        return sendJson(res, 200, {
          relinked,
          ambiguous: [],
          unmatched_recordings: unmatchedRecordings,
          unmatched_files: [],
        })
      }

      if (sub === '/recordings/stage' && method === 'POST') {
        const body = await readJson(req)
        const jobKey = typeof body.job_key === 'string' && body.job_key.trim() ? body.job_key.trim() : 'job'
        const ids = Array.isArray(body.recording_ids)
          ? body.recording_ids.filter((id): id is number => typeof id === 'number')
          : []
        const staged = ids
          .map((id) => store.coreRecordings.find((r) => r.id === id))
          .filter((r): r is MockCoreRecording => Boolean(r))
          .map((r) => ({
            recording_id: r.id,
            source_path: serializeMockRecording(r).source_path,
            staged_path: `backend/data/editing_workspace/${jobKey}/rec_${r.id}${r.file_extension ?? '.mp4'}`,
            file_size_bytes: r.file_size_bytes ?? 0,
            sha256: r.sha256,
            reused: false,
          }))
        return sendJson(res, 200, {
          job_key: jobKey,
          workspace_dir: `backend/data/editing_workspace/${jobKey}`,
          staged,
        })
      }

      const stageCleanupMatch = sub.match(/^\/recordings\/stage\/([^/]+)$/)
      if (stageCleanupMatch && method === 'DELETE') {
        return sendJson(res, 204)
      }

      if (sub === '/recordings/refresh-metadata' && method === 'POST') {
        const body = await readJson(req)
        const targetIds = Array.isArray(body.recording_ids)
          ? new Set(body.recording_ids.map((id: unknown) => Number(id)))
          : null
        const force = Boolean(body.force)
        const queued: number[] = []
        let skipped = 0
        const nowIso = new Date().toISOString()
        for (const rec of store.coreRecordings) {
          if (rec.is_deleted) continue
          if (targetIds && !targetIds.has(rec.id)) continue
          const meta = rec.media_metadata
          const hasAll = Boolean(
            meta?.video_codec && meta.width && meta.height && rec.duration_seconds,
          )
          if (!force && hasAll) {
            skipped += 1
            continue
          }
          if (!rec.duration_seconds) rec.duration_seconds = 120
          rec.media_metadata = meta
            ? {
                ...meta,
                video_codec: meta.video_codec || 'h264',
                width: meta.width || 1920,
                height: meta.height || 1080,
                probed_at: nowIso,
                updated_at: nowIso,
              }
            : {
                id: rec.id,
                recording_id: rec.id,
                container_format: 'mp4',
                video_codec: 'h264',
                video_profile: null,
                width: 1920,
                height: 1080,
                fps: 60,
                frame_count: null,
                bit_rate_bps: null,
                pixel_format: 'yuv420p',
                color_space: null,
                color_transfer: null,
                color_primaries: null,
                is_hdr: false,
                hdr_format: null,
                audio_codec: 'aac',
                audio_sample_rate_hz: 48000,
                audio_channels: 2,
                audio_track_count: 1,
                subtitle_track_count: 0,
                raw_probe_json: null,
                probed_at: nowIso,
                created_at: nowIso,
                updated_at: nowIso,
              }
          queued.push(rec.id)
        }
        return sendJson(res, 200, {
          ffprobe_available: true,
          queued_count: queued.length,
          skipped_count: skipped,
          recording_ids: queued,
        })
      }

      const fpStatusMatch = sub.match(/^\/recordings\/(\d+)\/fingerprint-status$/)
      if (fpStatusMatch && method === 'GET') {
        const rec = store.coreRecordings.find((r) => r.id === Number(fpStatusMatch[1]))
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        if (rec.fingerprint_status === 'pending') {
          const nowIso = new Date().toISOString()
          rec.fingerprint_status = 'ready'
          rec.fingerprint_progress_pct = 100
          rec.availability = 'available'
          rec.last_verified_at = nowIso
          rec.file_verified = true
          if (!rec.duration_seconds) rec.duration_seconds = 120
          if (!rec.media_metadata?.video_codec) {
            rec.media_metadata = rec.media_metadata
              ? {
                  ...rec.media_metadata,
                  video_codec: 'h264',
                  width: rec.media_metadata.width || 1920,
                  height: rec.media_metadata.height || 1080,
                  probed_at: nowIso,
                  updated_at: nowIso,
                }
              : {
                  id: rec.id,
                  recording_id: rec.id,
                  container_format: 'mp4',
                  video_codec: 'h264',
                  video_profile: null,
                  width: 1920,
                  height: 1080,
                  fps: 60,
                  frame_count: null,
                  bit_rate_bps: null,
                  pixel_format: 'yuv420p',
                  color_space: null,
                  color_transfer: null,
                  color_primaries: null,
                  is_hdr: false,
                  hdr_format: null,
                  audio_codec: 'aac',
                  audio_sample_rate_hz: 48000,
                  audio_channels: 2,
                  audio_track_count: 1,
                  subtitle_track_count: 0,
                  raw_probe_json: null,
                  probed_at: nowIso,
                  created_at: nowIso,
                  updated_at: nowIso,
                }
          }
        }
        return sendJson(res, 200, {
          recording_id: rec.id,
          fingerprint_status: rec.fingerprint_status ?? (rec.sha256 ? 'ready' : 'pending'),
          fingerprint_progress_pct: rec.fingerprint_progress_pct ?? (rec.sha256 ? 100 : 0),
          fingerprint_error: rec.fingerprint_error ?? null,
          sha256: rec.sha256,
          availability: rec.availability,
          last_verified_at: rec.last_verified_at ?? null,
        })
      }

      const verifyMatch = sub.match(/^\/recordings\/(\d+)\/verify$/)
      if (verifyMatch && method === 'POST') {
        const rec = store.coreRecordings.find((r) => r.id === Number(verifyMatch[1]))
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        const vol =
          rec.storage_volume_id !== null
            ? store.coreStorageVolumes.find((v) => v.id === rec.storage_volume_id)
            : null
        const now = new Date().toISOString()
        let reason: string | null = 'File verified at its registered source path.'
        let permissionDenied = false
        if (vol && vol.access_mode === 'permission_denied') {
          permissionDenied = true
          reason =
            vol.permission_guidance ??
            'Permission denied. Enable Removable Volumes in System Settings → Privacy & Security → Files & Folders.'
        } else if (vol && !vol.is_online) {
          rec.availability = 'disconnected'
          reason = `Volume '${vol.name}' is disconnected. Reconnect it to access this file.`
        } else if (rec.availability === 'missing' || rec.availability === 'changed') {
          reason =
            rec.availability === 'missing'
              ? 'File not found at its registered source path. Use Relink file if moved or renamed.'
              : 'File contents differ from the recorded SHA-256 fingerprint.'
        } else {
          rec.availability = 'available'
          rec.file_verified = true
          rec.last_verified_at = now
        }
        return sendJson(res, 200, {
          recording_id: rec.id,
          availability: rec.availability,
          fingerprint_status: rec.fingerprint_status ?? (rec.sha256 ? 'ready' : 'pending'),
          verified: rec.availability === 'available' && !permissionDenied,
          rehashed: getQueryParam(queryString, 'force_hash') === 'true',
          reason,
          permission_guidance: permissionDenied ? vol?.permission_guidance ?? null : null,
          source_path: serializeMockRecording(rec).source_path,
          stored_sha256: rec.sha256,
          computed_sha256: rec.availability === 'available' ? rec.sha256 : null,
          checked_at: now,
          recording: serializeMockRecording(rec),
        })
      }

      const relinkMatch = sub.match(/^\/recordings\/(\d+)\/relink$/)
      if (relinkMatch && method === 'POST') {
        const rec = store.coreRecordings.find((r) => r.id === Number(relinkMatch[1]))
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        const body = await readJson(req)
        const relPath = typeof body.relative_path === 'string' ? validateMockRelativePath(body.relative_path, false) : null
        if (!relPath) {
          return sendJson(res, 422, { code: 'validation_error', detail: 'Invalid relative_path.' })
        }
        const volId = typeof body.storage_volume_id === 'number' ? body.storage_volume_id : rec.storage_volume_id
        const selectedVol =
          volId !== null ? store.coreStorageVolumes.find((v) => v.id === volId) : null
        const mountBase = (selectedVol?.mount_path ?? '/Volumes/StudioDeckMock').replace(/\/+$/, '')
        const matchedFile = store.mockStorageFiles.find((f) => f.relative_path === relPath)
        const candidateHash = matchedFile?.sha256 ?? computeMockSha256({ relPath, volId })
        const now = new Date().toISOString()
        if (rec.sha256 && candidateHash !== rec.sha256) {
          if (body.register_as_new === true) {
            const nextId = Math.max(0, ...store.coreRecordings.map((r) => r.id)) + 1
            const newRec: MockCoreRecording = {
              id: nextId,
              game_id: rec.game_id,
              storage_volume_id: volId ?? null,
              filename: relPath.split('/').pop() ?? relPath,
              original_filename: relPath.split('/').pop() ?? relPath,
              relative_path: relPath,
              source_path: `${mountBase}/${relPath}`,
              volume_identity: selectedVol ? `vol:${selectedVol.volume_key}` : 'local:default',
              file_extension: relPath.includes('.') ? relPath.slice(relPath.lastIndexOf('.')).toLowerCase() : '.mp4',
              media_type: 'video/mp4',
              sha256: candidateHash,
              file_size_bytes: matchedFile?.file_size_bytes ?? 1024 * 1024,
              fingerprint_status: 'ready',
              fingerprint_progress_pct: 100,
              last_verified_at: now,
              duration_seconds: 120,
              availability: 'available',
              review_status: 'unreviewed',
              workflow_status: 'active',
              completed_at: null,
              recorded_at: now,
              ingested_at: now,
              is_deleted: false,
              file_verified: true,
              notes: null,
              media_metadata: null,
              file_versions: [],
              created_at: now,
              updated_at: now,
            }
            store.coreRecordings.push(newRec)
            return sendJson(res, 200, {
              status: 'registered_new',
              matched: false,
              reason: `Registered as separate recording #${newRec.id}.`,
              stored_sha256: rec.sha256,
              candidate_sha256: candidateHash,
              candidate_source_path: newRec.source_path,
              recording: serializeMockRecording(newRec),
            })
          }
          return sendJson(res, 200, {
            status: 'hash_mismatch',
            matched: false,
            reason: 'SHA-256 mismatch. The selected file differs from the original recording and was not relinked.',
            stored_sha256: rec.sha256,
            candidate_sha256: candidateHash,
            candidate_source_path: `${mountBase}/${relPath}`,
            recording: serializeMockRecording(rec),
          })
        }
        rec.relative_path = relPath
        rec.storage_volume_id = volId ?? null
        rec.source_path = `${mountBase}/${relPath}`
        rec.filename = relPath.split('/').pop() ?? relPath
        rec.availability = 'available'
        rec.file_verified = true
        rec.last_verified_at = now
        rec.updated_at = now
        return sendJson(res, 200, {
          status: 'relinked',
          matched: true,
          reason: 'Recording relinked to verified source file.',
          stored_sha256: rec.sha256,
          candidate_sha256: candidateHash,
          candidate_source_path: rec.source_path,
          recording: serializeMockRecording(rec),
        })
      }

      if (sub === '/recordings' && method === 'GET') {
        const gameIdParam = getQueryParam(queryString, 'game_id')
        const storageVolumeIdParam = getQueryParam(queryString, 'storage_volume_id')
        const availability = getQueryParam(queryString, 'availability')
        const reviewStatus = getQueryParam(queryString, 'review_status')
        const workflowStatus = getQueryParam(queryString, 'workflow_status')
        const attentionOnly = getQueryParam(queryString, 'attention_only') === 'true'
        const processingOnly = getQueryParam(queryString, 'processing_only') === 'true'
        const includeDeleted = getQueryParam(queryString, 'include_deleted') === 'true'
        const search = (getQueryParam(queryString, 'search') ?? '').trim().toLowerCase()
        const sortBy = (getQueryParam(queryString, 'sort_by') ?? 'created_at').trim()
        const sortDir = (getQueryParam(queryString, 'sort_dir') ?? 'desc').trim().toLowerCase()
        const filtered = store.coreRecordings
          .map(serializeMockRecording)
          .filter((rec) => {
            if (!includeDeleted && rec.is_deleted) return false
            if (gameIdParam && rec.game_id !== Number(gameIdParam)) return false
            if (storageVolumeIdParam && rec.storage_volume_id !== Number(storageVolumeIdParam)) return false
            if (availability && rec.availability !== availability) return false
            if (reviewStatus && rec.review_status !== reviewStatus) return false
            if (workflowStatus && rec.workflow_status !== workflowStatus) return false
            if (
              attentionOnly &&
              rec.availability !== 'missing' &&
              rec.availability !== 'offline' &&
              rec.availability !== 'disconnected' &&
              rec.availability !== 'changed'
            ) {
              return false
            }
            if (
              processingOnly &&
              rec.availability !== 'pending_ingest' &&
              rec.availability !== 'unverified'
            ) {
              return false
            }
            if (search) {
              const hay = [
                rec.filename,
                rec.original_filename ?? '',
                rec.relative_path,
                rec.game_title ?? '',
                ...rec.associated_project_names,
              ]
                .join(' ')
                .toLowerCase()
              if (!hay.includes(search)) return false
            }
            return true
          })
        const dir = sortDir === 'asc' ? 1 : -1
        filtered.sort((a, b) => {
          let cmp = 0
          if (sortBy === 'completed_at') {
            cmp = (a.completed_at ? Date.parse(a.completed_at) : 0) - (b.completed_at ? Date.parse(b.completed_at) : 0)
          } else if (sortBy === 'filename') {
            cmp = a.filename.localeCompare(b.filename)
          } else {
            cmp = Date.parse(a.created_at) - Date.parse(b.created_at)
          }
          return cmp !== 0 ? cmp * dir : b.id - a.id
        })
        return sendJson(res, 200, paginateCore(filtered))
      }
      const recordingActionMatch = sub.match(/^\/recordings\/(\d+)\/(complete|restore)$/)
      if (recordingActionMatch && method === 'POST') {
        const rec = store.coreRecordings.find((r) => r.id === Number(recordingActionMatch[1]))
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        const action = recordingActionMatch[2]
        const now = new Date().toISOString()
        if (action === 'complete') {
          rec.workflow_status = 'completed'
          rec.completed_at = rec.completed_at ?? now
        } else {
          rec.workflow_status = 'active'
          rec.completed_at = null
        }
        rec.updated_at = now
        return sendJson(res, 200, serializeMockRecording(rec))
      }
      const recordingIdMatch = sub.match(/^\/recordings\/(\d+)$/)
      if (recordingIdMatch && method === 'GET') {
        const rec = store.coreRecordings.find((r) => r.id === Number(recordingIdMatch[1]))
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        return sendJson(res, 200, serializeMockRecording(rec))
      }
      if (recordingIdMatch && method === 'PATCH') {
        const rec = store.coreRecordings.find((r) => r.id === Number(recordingIdMatch[1]))
        if (!rec) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        const body = await readJson(req)
        const now = new Date().toISOString()
        if (body.workflow_status === 'completed') {
          rec.workflow_status = 'completed'
          rec.completed_at = rec.completed_at ?? now
        } else if (body.workflow_status === 'active') {
          rec.workflow_status = 'active'
          rec.completed_at = null
        }
        if (
          body.review_status === 'unreviewed' ||
          body.review_status === 'in_review' ||
          body.review_status === 'reviewed' ||
          body.review_status === 'flagged' ||
          body.review_status === 'archived'
        ) {
          rec.review_status = body.review_status
        }
        if (typeof body.notes === 'string' || body.notes === null) rec.notes = body.notes
        if (typeof body.game_id === 'number' || body.game_id === null) rec.game_id = body.game_id
        rec.updated_at = now
        return sendJson(res, 200, serializeMockRecording(rec))
      }
      if (recordingIdMatch && method === 'DELETE') {
        const idx = store.coreRecordings.findIndex((r) => r.id === Number(recordingIdMatch[1]))
        if (idx === -1) return sendJson(res, 404, { code: 'not_found', detail: 'Recording not found.' })
        store.coreRecordings.splice(idx, 1)
        res.statusCode = 204
        res.end()
        return
      }

      if (sub === '/projects') {
        if (method === 'GET') {
          const gameIdParam = getQueryParam(queryString, 'game_id')
          const statusFilter = getQueryParam(queryString, 'status')
          const excludeStatus = getQueryParam(queryString, 'exclude_status')
          const search = (getQueryParam(queryString, 'search') ?? '').trim().toLowerCase()
          const sortBy = (getQueryParam(queryString, 'sort_by') ?? 'created_at').trim()
          const sortDir = (getQueryParam(queryString, 'sort_dir') ?? 'desc').trim().toLowerCase()
          const filtered = store.coreProjects.filter((p) => {
            if (gameIdParam && p.game_id !== Number(gameIdParam)) return false
            if (statusFilter && p.status !== statusFilter) return false
            if (excludeStatus && p.status === excludeStatus) return false
            if (search) {
              const gameTitle =
                p.game_id !== null ? (store.coreGames.find((g) => g.id === p.game_id)?.title ?? '') : ''
              if (
                !p.name.toLowerCase().includes(search) &&
                !(p.slug ?? '').toLowerCase().includes(search) &&
                !(p.description ?? '').toLowerCase().includes(search) &&
                !gameTitle.toLowerCase().includes(search)
              ) {
                return false
              }
            }
            return true
          })
          const dir = sortDir === 'asc' ? 1 : -1
          filtered.sort((a, b) => {
            let cmp = 0
            if (sortBy === 'name') cmp = a.name.localeCompare(b.name)
            else if (sortBy === 'status') cmp = a.status.localeCompare(b.status)
            else if (sortBy === 'completed_at') {
              const ta = a.completed_at ? Date.parse(a.completed_at) : 0
              const tb = b.completed_at ? Date.parse(b.completed_at) : 0
              cmp = ta - tb
            } else if (sortBy === 'target_publish_at') {
              const ta = a.target_publish_at ? Date.parse(a.target_publish_at) : 0
              const tb = b.target_publish_at ? Date.parse(b.target_publish_at) : 0
              cmp = ta - tb
            } else if (sortBy === 'id') cmp = a.id - b.id
            else cmp = Date.parse(a.created_at) - Date.parse(b.created_at)
            if (cmp !== 0) return cmp * dir
            return b.id - a.id
          })
          return sendJson(res, 200, paginateCore(filtered.map(buildCoreProjectResponse)))
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!name) return sendJson(res, 422, { code: 'validation_error', detail: 'Project name is required.' })
          const slug = typeof body.slug === 'string' && body.slug.trim() ? body.slug.trim() : null
          if (slug && store.coreProjects.some((p) => p.slug === slug)) {
            return sendJson(res, 409, { code: 'conflict', detail: `Project with slug '${slug}' already exists.` })
          }
          const gameId = typeof body.game_id === 'number' ? body.game_id : null
          if (gameId !== null && !store.coreGames.some((g) => g.id === gameId)) {
            return sendJson(res, 404, { code: 'not_found', detail: `Game ${gameId} not found.` })
          }
          const nextStatus = (typeof body.status === 'string' ? body.status : 'draft') as MockCoreProject['status']
          const allowedStatuses = new Set(['draft', 'active', 'on_hold', 'in_review', 'completed', 'archived'])
          if (!allowedStatuses.has(nextStatus)) {
            return sendJson(res, 422, { code: 'validation_error', detail: `Invalid project status '${nextStatus}'.` })
          }
          const now = new Date().toISOString()
          const created: MockCoreProject = {
            id: nextCoreProjectId++,
            game_id: gameId,
            name,
            slug,
            description: typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null,
            creative_direction:
              typeof body.creative_direction === 'string' && body.creative_direction.trim()
                ? body.creative_direction.trim()
                : null,
            editing_preferences:
              typeof body.editing_preferences === 'string' && body.editing_preferences.trim()
                ? body.editing_preferences.trim()
                : null,
            status: nextStatus,
            target_publish_at:
              typeof body.target_publish_at === 'string' && body.target_publish_at.trim()
                ? body.target_publish_at.trim()
                : null,
            completed_at: nextStatus === 'completed' ? now : null,
            created_at: now,
            updated_at: now,
          }
          store.coreProjects.unshift(created)
          return sendJson(res, 201, buildCoreProjectResponse(created))
        }
      }
      const coreProjectIdMatch = sub.match(/^\/projects\/(\d+)$/)
      if (coreProjectIdMatch) {
        const projectId = Number(coreProjectIdMatch[1])
        const idx = store.coreProjects.findIndex((p) => p.id === projectId)
        if (idx === -1) return sendJson(res, 404, { code: 'not_found', detail: `Project ${projectId} not found.` })
        const project = store.coreProjects[idx]
        if (method === 'GET') {
          return sendJson(res, 200, buildCoreProjectResponse(project))
        }
        if (method === 'PATCH') {
          const body = await readJson(req)
          if ('name' in body) {
            const nextName = typeof body.name === 'string' ? body.name.trim() : ''
            if (!nextName) return sendJson(res, 422, { code: 'validation_error', detail: 'Project name is required.' })
            project.name = nextName
          }
          if ('game_id' in body) {
            if (body.game_id === null) project.game_id = null
            else if (typeof body.game_id === 'number') {
              if (!store.coreGames.some((g) => g.id === body.game_id)) {
                return sendJson(res, 404, { code: 'not_found', detail: `Game ${body.game_id} not found.` })
              }
              project.game_id = body.game_id
            }
          }
          if ('slug' in body) {
            const nextSlug = typeof body.slug === 'string' && body.slug.trim() ? body.slug.trim() : null
            if (nextSlug && store.coreProjects.some((p) => p.id !== project.id && p.slug === nextSlug)) {
              return sendJson(res, 409, { code: 'conflict', detail: `Project with slug '${nextSlug}' already exists.` })
            }
            project.slug = nextSlug
          }
          if ('description' in body) {
            project.description =
              typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null
          }
          if ('creative_direction' in body) {
            project.creative_direction =
              typeof body.creative_direction === 'string' && body.creative_direction.trim()
                ? body.creative_direction.trim()
                : null
          }
          if ('editing_preferences' in body) {
            project.editing_preferences =
              typeof body.editing_preferences === 'string' && body.editing_preferences.trim()
                ? body.editing_preferences.trim()
                : null
          }
          const now = new Date().toISOString()
          if (typeof body.status === 'string') {
            const allowedStatuses = new Set(['draft', 'active', 'on_hold', 'in_review', 'completed', 'archived'])
            if (!allowedStatuses.has(body.status)) {
              return sendJson(res, 422, { code: 'validation_error', detail: `Invalid project status '${body.status}'.` })
            }
            const previousStatus = project.status
            const nextStatus = body.status as MockCoreProject['status']
            project.status = nextStatus
            if (nextStatus === 'completed') {
              if (previousStatus !== 'completed' || !project.completed_at) {
                project.completed_at = now
              }
            } else if (previousStatus === 'completed') {
              project.completed_at = null
            }
          }
          if ('target_publish_at' in body) {
            project.target_publish_at =
              typeof body.target_publish_at === 'string' && body.target_publish_at.trim()
                ? body.target_publish_at.trim()
                : null
          }
          project.updated_at = now
          return sendJson(res, 200, buildCoreProjectResponse(project))
        }
        if (method === 'DELETE') {
          store.coreProjects.splice(idx, 1)
          for (let i = store.coreProjectRecordingLinks.length - 1; i >= 0; i -= 1) {
            if (store.coreProjectRecordingLinks[i].project_id === projectId) {
              store.coreProjectRecordingLinks.splice(i, 1)
            }
          }
          for (let i = store.coreDeliverables.length - 1; i >= 0; i -= 1) {
            if (store.coreDeliverables[i].project_id === projectId) {
              store.coreDeliverables.splice(i, 1)
            }
          }
          const removedProdIds = new Set(
            store.coreProductions.filter((p) => p.project_id === projectId).map((p) => p.id),
          )
          for (let i = store.coreProductions.length - 1; i >= 0; i -= 1) {
            if (store.coreProductions[i].project_id === projectId) {
              store.coreProductions.splice(i, 1)
            }
          }
          for (let i = store.coreProductionJobs.length - 1; i >= 0; i -= 1) {
            if (removedProdIds.has(store.coreProductionJobs[i].production_id)) {
              store.coreProductionJobs.splice(i, 1)
            }
          }
          return sendJson(res, 204)
        }
      }

      const projRecsMatch = sub.match(/^\/projects\/(\d+)\/recordings$/)
      if (projRecsMatch) {
        const projectId = Number(projRecsMatch[1])
        if (!store.coreProjects.some((p) => p.id === projectId)) {
          return sendJson(res, 404, { code: 'not_found', detail: `Project ${projectId} not found.` })
        }
        if (method === 'GET') {
          return sendJson(
            res,
            200,
            store.coreProjectRecordingLinks
              .filter((l) => l.project_id === projectId)
              .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
              .map((l) => ({
                ...l,
                recording: buildCoreRecordingSummary(
                  store.coreRecordings.find((r) => r.id === l.recording_id)!,
                ),
              })),
          )
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const recordingId = Number(body.recording_id)
          const rec = store.coreRecordings.find((r) => r.id === recordingId)
          if (!rec) return sendJson(res, 404, { code: 'not_found', detail: `Recording ${recordingId} not found.` })
          if (
            store.coreProjectRecordingLinks.some(
              (l) => l.project_id === projectId && l.recording_id === recordingId,
            )
          ) {
            return sendJson(res, 409, {
              code: 'conflict',
              detail: `Recording ${recordingId} is already associated with project ${projectId}.`,
            })
          }
          const link: MockCoreProjectRecordingLink = {
            id: nextCoreProjectRecLinkId++,
            project_id: projectId,
            recording_id: recordingId,
            sort_order: typeof body.sort_order === 'number' ? body.sort_order : 0,
            role: (typeof body.role === 'string' ? body.role : 'primary') as MockCoreProjectRecordingLink['role'],
            notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
            created_at: new Date().toISOString(),
          }
          store.coreProjectRecordingLinks.push(link)
          return sendJson(res, 201, { ...link, recording: buildCoreRecordingSummary(rec) })
        }
      }
      const projRecDeleteMatch = sub.match(/^\/projects\/(\d+)\/recordings\/(\d+)$/)
      if (projRecDeleteMatch && method === 'DELETE') {
        const projectId = Number(projRecDeleteMatch[1])
        const recordingId = Number(projRecDeleteMatch[2])
        const idx = store.coreProjectRecordingLinks.findIndex(
          (l) => l.project_id === projectId && l.recording_id === recordingId,
        )
        if (idx === -1) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Project recording link not found.' })
        }
        store.coreProjectRecordingLinks.splice(idx, 1)
        return sendJson(res, 204)
      }

      const projDelsMatch = sub.match(/^\/projects\/(\d+)\/deliverables$/)
      if (projDelsMatch) {
        const projectId = Number(projDelsMatch[1])
        if (!store.coreProjects.some((p) => p.id === projectId)) {
          return sendJson(res, 404, { code: 'not_found', detail: `Project ${projectId} not found.` })
        }
        if (method === 'GET') {
          return sendJson(
            res,
            200,
            store.coreDeliverables
              .filter((d) => d.project_id === projectId)
              .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id),
          )
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          if (!title) return sendJson(res, 422, { code: 'validation_error', detail: 'Deliverable title is required.' })
          const now = new Date().toISOString()
          const created: MockCoreDeliverable = {
            id: nextCoreDeliverableId++,
            project_id: projectId,
            title,
            deliverable_type: (typeof body.deliverable_type === 'string'
              ? body.deliverable_type
              : 'full_video') as MockCoreDeliverable['deliverable_type'],
            description:
              typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null,
            editing_instructions:
              typeof body.editing_instructions === 'string' && body.editing_instructions.trim()
                ? body.editing_instructions.trim()
                : null,
            aspect_ratio: (typeof body.aspect_ratio === 'string'
              ? body.aspect_ratio
              : '16:9') as MockCoreDeliverable['aspect_ratio'],
            target_duration_seconds:
              typeof body.target_duration_seconds === 'number' ? body.target_duration_seconds : null,
            target_resolution:
              typeof body.target_resolution === 'string' && body.target_resolution.trim()
                ? body.target_resolution.trim()
                : null,
            lifecycle: (typeof body.lifecycle === 'string'
              ? body.lifecycle
              : 'planned') as MockCoreDeliverable['lifecycle'],
            review_done: Boolean(body.review_done),
            platform: typeof body.platform === 'string' && body.platform.trim() ? body.platform.trim() : 'youtube',
            sort_order: typeof body.sort_order === 'number' ? body.sort_order : 0,
            scheduled_for: typeof body.scheduled_for === 'string' ? body.scheduled_for : null,
            published_at: typeof body.published_at === 'string' ? body.published_at : null,
            external_video_id: typeof body.external_video_id === 'string' ? body.external_video_id : null,
            external_url: typeof body.external_url === 'string' ? body.external_url : null,
            created_at: now,
            updated_at: now,
          }
          store.coreDeliverables.push(created)
          return sendJson(res, 201, created)
        }
      }

      if (sub === '/deliverables') {
        if (method === 'GET') {
          const projectIdParam = getQueryParam(queryString, 'project_id')
          const lifecycle = getQueryParam(queryString, 'lifecycle')
          const delType = getQueryParam(queryString, 'deliverable_type')
          const filtered = store.coreDeliverables.filter((d) => {
            if (projectIdParam && d.project_id !== Number(projectIdParam)) return false
            if (lifecycle && d.lifecycle !== lifecycle) return false
            if (delType && d.deliverable_type !== delType) return false
            return true
          })
          return sendJson(res, 200, paginateCore(filtered))
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const projectId = Number(body.project_id)
          if (!store.coreProjects.some((p) => p.id === projectId)) {
            return sendJson(res, 404, { code: 'not_found', detail: `Project ${projectId} not found.` })
          }
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          if (!title) return sendJson(res, 422, { code: 'validation_error', detail: 'Deliverable title is required.' })
          const now = new Date().toISOString()
          const created: MockCoreDeliverable = {
            id: nextCoreDeliverableId++,
            project_id: projectId,
            title,
            deliverable_type: (typeof body.deliverable_type === 'string'
              ? body.deliverable_type
              : 'full_video') as MockCoreDeliverable['deliverable_type'],
            description:
              typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null,
            editing_instructions:
              typeof body.editing_instructions === 'string' && body.editing_instructions.trim()
                ? body.editing_instructions.trim()
                : null,
            aspect_ratio: (typeof body.aspect_ratio === 'string'
              ? body.aspect_ratio
              : '16:9') as MockCoreDeliverable['aspect_ratio'],
            target_duration_seconds:
              typeof body.target_duration_seconds === 'number' ? body.target_duration_seconds : null,
            target_resolution:
              typeof body.target_resolution === 'string' && body.target_resolution.trim()
                ? body.target_resolution.trim()
                : null,
            lifecycle: (typeof body.lifecycle === 'string'
              ? body.lifecycle
              : 'planned') as MockCoreDeliverable['lifecycle'],
            review_done: Boolean(body.review_done),
            platform: typeof body.platform === 'string' && body.platform.trim() ? body.platform.trim() : 'youtube',
            sort_order: typeof body.sort_order === 'number' ? body.sort_order : 0,
            scheduled_for: typeof body.scheduled_for === 'string' ? body.scheduled_for : null,
            published_at: typeof body.published_at === 'string' ? body.published_at : null,
            external_video_id: typeof body.external_video_id === 'string' ? body.external_video_id : null,
            external_url: typeof body.external_url === 'string' ? body.external_url : null,
            created_at: now,
            updated_at: now,
          }
          store.coreDeliverables.push(created)
          return sendJson(res, 201, created)
        }
      }
      const delHistoryMatch = sub.match(/^\/deliverables\/(\d+)\/history$/)
      if (delHistoryMatch && method === 'GET') {
        const deliverableId = Number(delHistoryMatch[1])
        const deliverable = store.coreDeliverables.find((d) => d.id === deliverableId)
        if (!deliverable) {
          return sendJson(res, 404, { code: 'not_found', detail: `Deliverable ${deliverableId} not found.` })
        }
        const entries: Array<Record<string, unknown> & { created_at: string; revision_number: number; record_type: string; id: number }> = []
        const candidatesById = new Map(
          store.visionCandidates
            .filter((c) => c.deliverable_id === deliverableId)
            .map((c) => [c.id, c]),
        )
        for (const rev of store.visionRevisions) {
          const candidate = candidatesById.get(rev.candidate_id)
          if (!candidate) continue
          entries.push({
            record_type: 'candidate_revision',
            id: rev.id,
            parent_id: candidate.id,
            candidate_id: candidate.id,
            candidate_key: candidate.candidate_key,
            candidate_title: candidate.title,
            review_id: null,
            review_name: null,
            revision_number: rev.revision_number,
            sha256: rev.sha256,
            parent_sha256: rev.parent_sha256 ?? null,
            status: rev.review_status,
            decision: rev.decision ?? null,
            source: null,
            timestamp_mode: rev.timestamp_mode ?? null,
            summary_note: rev.summary_note ?? null,
            created_at: rev.created_at,
          })
        }
        const reviewsById = new Map(
          store.visionReviews
            .filter((r) => r.deliverable_id === deliverableId)
            .map((r) => [r.id, r]),
        )
        for (const rev of store.visionReviewEditPlanRevisions) {
          const review = reviewsById.get(rev.review_id)
          if (!review) continue
          entries.push({
            record_type: 'review_edit_plan_revision',
            id: rev.id,
            parent_id: review.id,
            candidate_id: null,
            candidate_key: null,
            candidate_title: null,
            review_id: review.id,
            review_name: review.name,
            revision_number: rev.revision_number,
            sha256: rev.sha256,
            parent_sha256: rev.parent_sha256 ?? null,
            status: rev.lifecycle_status,
            decision: null,
            source: rev.source ?? null,
            timestamp_mode: null,
            summary_note: rev.summary_note ?? null,
            created_at: rev.created_at,
          })
        }
        entries.sort((a, b) => {
          const timeDiff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff
          if (b.revision_number !== a.revision_number) return b.revision_number - a.revision_number
          if (b.record_type !== a.record_type) return b.record_type.localeCompare(a.record_type)
          return b.id - a.id
        })
        return sendJson(res, 200, entries)
      }
      const delIdMatch = sub.match(/^\/deliverables\/(\d+)$/)
      if (delIdMatch) {
        const deliverableId = Number(delIdMatch[1])
        const idx = store.coreDeliverables.findIndex((d) => d.id === deliverableId)
        if (idx === -1) {
          return sendJson(res, 404, { code: 'not_found', detail: `Deliverable ${deliverableId} not found.` })
        }
        const deliverable = store.coreDeliverables[idx]
        if (method === 'GET') return sendJson(res, 200, deliverable)
        if (method === 'PATCH') {
          const body = await readJson(req)
          if ('title' in body && typeof body.title === 'string' && body.title.trim()) {
            deliverable.title = body.title.trim()
          }
          if (typeof body.deliverable_type === 'string') {
            deliverable.deliverable_type = body.deliverable_type as MockCoreDeliverable['deliverable_type']
          }
          if (typeof body.aspect_ratio === 'string') {
            deliverable.aspect_ratio = body.aspect_ratio as MockCoreDeliverable['aspect_ratio']
          }
          if (typeof body.lifecycle === 'string') {
            deliverable.lifecycle = body.lifecycle as MockCoreDeliverable['lifecycle']
          }
          if (typeof body.review_done === 'boolean') deliverable.review_done = body.review_done
          if ('description' in body) {
            deliverable.description =
              typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null
          }
          if ('editing_instructions' in body) {
            deliverable.editing_instructions =
              typeof body.editing_instructions === 'string' && body.editing_instructions.trim()
                ? body.editing_instructions.trim()
                : null
          }
          if ('target_duration_seconds' in body) {
            deliverable.target_duration_seconds =
              typeof body.target_duration_seconds === 'number' ? body.target_duration_seconds : null
          }
          if ('target_resolution' in body) {
            deliverable.target_resolution =
              typeof body.target_resolution === 'string' && body.target_resolution.trim()
                ? body.target_resolution.trim()
                : null
          }
          if (typeof body.platform === 'string' && body.platform.trim()) {
            deliverable.platform = body.platform.trim()
          }
          deliverable.updated_at = new Date().toISOString()
          return sendJson(res, 200, deliverable)
        }
        if (method === 'DELETE') {
          store.coreDeliverables.splice(idx, 1)
          return sendJson(res, 204)
        }
      }

      if (sub === '/productions') {
        if (method === 'GET') {
          const projectIdParam = getQueryParam(queryString, 'project_id')
          const delIdParam = getQueryParam(queryString, 'deliverable_id')
          const statusFilter = getQueryParam(queryString, 'status')
          const filtered = store.coreProductions.filter((p) => {
            if (projectIdParam && p.project_id !== Number(projectIdParam)) return false
            if (delIdParam && p.deliverable_id !== Number(delIdParam)) return false
            if (statusFilter && p.status !== statusFilter) return false
            return true
          })
          return sendJson(res, 200, paginateCore(filtered.map(buildCoreProductionResponse)))
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const projectId = Number(body.project_id)
          if (!store.coreProjects.some((p) => p.id === projectId)) {
            return sendJson(res, 404, { code: 'not_found', detail: `Project ${projectId} not found.` })
          }
          const deliverableId = typeof body.deliverable_id === 'number' ? body.deliverable_id : null
          if (deliverableId !== null) {
            const del = store.coreDeliverables.find((d) => d.id === deliverableId)
            if (!del) return sendJson(res, 404, { code: 'not_found', detail: `Deliverable ${deliverableId} not found.` })
            if (del.project_id !== projectId) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Deliverable ${deliverableId} does not belong to project ${projectId}.`,
              })
            }
          }
          const name = typeof body.name === 'string' ? body.name.trim() : ''
          if (!name) return sendJson(res, 422, { code: 'validation_error', detail: 'Production name is required.' })
          const maxRun = store.coreProductions
            .filter((p) => p.project_id === projectId)
            .reduce((m, p) => Math.max(m, p.run_number), 0)
          const runNumber = typeof body.run_number === 'number' ? body.run_number : maxRun + 1
          if (store.coreProductions.some((p) => p.project_id === projectId && p.run_number === runNumber)) {
            return sendJson(res, 409, {
              code: 'conflict',
              detail: `Production run_number ${runNumber} already exists for project ${projectId}.`,
            })
          }
          const now = new Date().toISOString()
          const prod: MockCoreProduction = {
            id: nextCoreProductionId++,
            project_id: projectId,
            deliverable_id: deliverableId,
            analysis_plan_id: typeof body.analysis_plan_id === 'number' ? body.analysis_plan_id : null,
            run_number: runNumber,
            name,
            status: (typeof body.status === 'string' ? body.status : 'queued') as MockCoreProduction['status'],
            progress_pct: typeof body.progress_pct === 'number' ? body.progress_pct : 0,
            output_path: typeof body.output_path === 'string' ? body.output_path : null,
            output_size_bytes: typeof body.output_size_bytes === 'number' ? body.output_size_bytes : null,
            error_message: typeof body.error_message === 'string' ? body.error_message : null,
            started_at: null,
            completed_at: null,
            created_at: now,
            updated_at: now,
          }
          store.coreProductions.unshift(prod)
          return sendJson(res, 201, buildCoreProductionResponse(prod))
        }
      }
      const prodIdMatch = sub.match(/^\/productions\/(\d+)$/)
      if (prodIdMatch) {
        const prodId = Number(prodIdMatch[1])
        const idx = store.coreProductions.findIndex((p) => p.id === prodId)
        if (idx === -1) return sendJson(res, 404, { code: 'not_found', detail: `Production ${prodId} not found.` })
        const prod = store.coreProductions[idx]
        if (method === 'GET') return sendJson(res, 200, buildCoreProductionResponse(prod))
        if (method === 'PATCH') {
          const body = await readJson(req)
          if (typeof body.name === 'string' && body.name.trim()) prod.name = body.name.trim()
          if (typeof body.status === 'string') prod.status = body.status as MockCoreProduction['status']
          if (typeof body.progress_pct === 'number') prod.progress_pct = body.progress_pct
          prod.updated_at = new Date().toISOString()
          return sendJson(res, 200, buildCoreProductionResponse(prod))
        }
        if (method === 'DELETE') {
          store.coreProductions.splice(idx, 1)
          for (let i = store.coreProductionJobs.length - 1; i >= 0; i -= 1) {
            if (store.coreProductionJobs[i].production_id === prodId) {
              store.coreProductionJobs.splice(i, 1)
            }
          }
          return sendJson(res, 204)
        }
      }
      const prodJobsCreateMatch = sub.match(/^\/productions\/(\d+)\/jobs$/)
      if (prodJobsCreateMatch && method === 'POST') {
        const prodId = Number(prodJobsCreateMatch[1])
        if (!store.coreProductions.some((p) => p.id === prodId)) {
          return sendJson(res, 404, { code: 'not_found', detail: `Production ${prodId} not found.` })
        }
        const body = await readJson(req)
        const jobKey = typeof body.job_key === 'string' ? body.job_key.trim() : ''
        if (!jobKey) return sendJson(res, 422, { code: 'validation_error', detail: 'job_key is required.' })
        if (store.coreProductionJobs.some((j) => j.production_id === prodId && j.job_key === jobKey)) {
          return sendJson(res, 409, {
            code: 'conflict',
            detail: `Job with job_key '${jobKey}' already exists for production ${prodId}.`,
          })
        }
        const now = new Date().toISOString()
        const job: MockCoreProductionJob = {
          id: nextCoreJobId++,
          production_id: prodId,
          job_key: jobKey,
          job_type: (typeof body.job_type === 'string' ? body.job_type : 'custom') as MockCoreProductionJob['job_type'],
          status: (typeof body.status === 'string' ? body.status : 'queued') as MockCoreProductionJob['status'],
          sort_order: typeof body.sort_order === 'number' ? body.sort_order : 0,
          priority: typeof body.priority === 'number' ? body.priority : 0,
          max_attempts: typeof body.max_attempts === 'number' ? body.max_attempts : 3,
          progress_pct: typeof body.progress_pct === 'number' ? body.progress_pct : 0,
          payload_json: (body.payload_json && typeof body.payload_json === 'object' ? body.payload_json : null) as Record<string, unknown> | null,
          result_json: (body.result_json && typeof body.result_json === 'object' ? body.result_json : null) as Record<string, unknown> | null,
          last_error: typeof body.last_error === 'string' ? body.last_error : null,
          started_at: null,
          completed_at: null,
          attempts: [],
          created_at: now,
          updated_at: now,
        }
        store.coreProductionJobs.push(job)
        return sendJson(res, 201, job)
      }

      if (sub === '/production-jobs' && method === 'GET') {
        const prodIdParam = getQueryParam(queryString, 'production_id')
        const statusFilter = getQueryParam(queryString, 'status')
        const jobType = getQueryParam(queryString, 'job_type')
        const filtered = store.coreProductionJobs.filter((j) => {
          if (prodIdParam && j.production_id !== Number(prodIdParam)) return false
          if (statusFilter && j.status !== statusFilter) return false
          if (jobType && j.job_type !== jobType) return false
          return true
        })
        return sendJson(res, 200, paginateCore(filtered))
      }
      const coreJobIdMatch = sub.match(/^\/production-jobs\/(\d+)$/)
      if (coreJobIdMatch) {
        const job = store.coreProductionJobs.find((j) => j.id === Number(coreJobIdMatch[1]))
        if (!job) return sendJson(res, 404, { code: 'not_found', detail: 'Production job not found.' })
        if (method === 'GET') return sendJson(res, 200, job)
        if (method === 'PATCH') {
          const body = await readJson(req)
          if (typeof body.status === 'string') job.status = body.status as MockCoreProductionJob['status']
          if (typeof body.progress_pct === 'number') job.progress_pct = body.progress_pct
          if ('last_error' in body) job.last_error = typeof body.last_error === 'string' ? body.last_error : null
          job.updated_at = new Date().toISOString()
          return sendJson(res, 200, job)
        }
      }
      if (sub === '/productions/render-profiles' && method === 'GET') {
        return sendJson(res, 200, {
          ffmpeg_available: false,
          ffprobe_available: false,
          has_libx264: false,
          has_libx265: false,
          supports_hdr_hevc: false,
          profiles: [
            {
              key: 'youtube_1080p_h264',
              label: 'YouTube 1080p (H.264 SDR)',
              description: 'Standard 1920x1080 landscape MP4 compatible everywhere.',
              width: 1920,
              height: 1080,
              aspect_ratio: '16:9',
              fps: 60,
              video_codec: 'libx264',
              audio_codec: 'aac',
              audio_bitrate: '192k',
              crf: 18,
              preset: 'medium',
              prefer_hdr: false,
              is_vertical: false,
              fit_mode: 'pad',
              available: false,
              hdr_capable: false,
            },
          ],
        })
      }
      const coreRenderMatch = sub.match(/^\/productions\/(\d+)\/render$/)
      if (coreRenderMatch && method === 'POST') {
        const prodId = Number(coreRenderMatch[1])
        const prod = store.coreProductions.find((p) => p.id === prodId)
        if (!prod) return sendJson(res, 404, { code: 'not_found', detail: 'Production not found.' })
        const body = await readJson(req)
        const now = new Date().toISOString()
        const job: MockCoreProductionJob = {
          id: nextCoreJobId++,
          production_id: prodId,
          job_key: `render-${prodId}-${nextCoreJobId}`,
          job_type: 'render',
          status: 'queued',
          sort_order: 0,
          priority: 10,
          max_attempts: 2,
          progress_pct: 0,
          payload_json: body as Record<string, unknown>,
          result_json: null,
          last_error: null,
          started_at: null,
          completed_at: null,
          attempts: [],
          created_at: now,
          updated_at: now,
        }
        store.coreProductionJobs.push(job)
        prod.status = 'queued'
        prod.progress_pct = 0
        prod.updated_at = now
        return sendJson(res, 202, job)
      }
      const coreCancelJobMatch = sub.match(/^\/production-jobs\/(\d+)\/cancel$/)
      if (coreCancelJobMatch && method === 'POST') {
        const job = store.coreProductionJobs.find((j) => j.id === Number(coreCancelJobMatch[1]))
        if (!job) return sendJson(res, 404, { code: 'not_found', detail: 'Production job not found.' })
        const now = new Date().toISOString()
        job.status = 'cancelled'
        job.completed_at = now
        job.last_error = 'Cancelled by user.'
        job.updated_at = now
        const prod = store.coreProductions.find((p) => p.id === job.production_id)
        if (prod) {
          prod.status = 'cancelled'
          prod.completed_at = now
          prod.updated_at = now
        }
        return sendJson(res, 200, job)
      }
      const coreRetryJobMatch = sub.match(/^\/production-jobs\/(\d+)\/retry$/)
      if (coreRetryJobMatch && method === 'POST') {
        const job = store.coreProductionJobs.find((j) => j.id === Number(coreRetryJobMatch[1]))
        if (!job) return sendJson(res, 404, { code: 'not_found', detail: 'Production job not found.' })
        const now = new Date().toISOString()
        job.status = 'queued'
        job.progress_pct = 0
        job.last_error = null
        job.completed_at = null
        job.updated_at = now
        const prod = store.coreProductions.find((p) => p.id === job.production_id)
        if (prod) {
          prod.status = 'queued'
          prod.progress_pct = 0
          prod.completed_at = null
          prod.error_message = null
          prod.updated_at = now
        }
        return sendJson(res, 200, job)
      }
      const coreAttemptMatch = sub.match(/^\/production-jobs\/(\d+)\/attempts$/)
      if (coreAttemptMatch && method === 'POST') {
        const job = store.coreProductionJobs.find((j) => j.id === Number(coreAttemptMatch[1]))
        if (!job) return sendJson(res, 404, { code: 'not_found', detail: 'Production job not found.' })
        const body = await readJson(req)
        const now = new Date().toISOString()
        const maxNum = job.attempts.reduce((m, a) => Math.max(m, a.attempt_number), 0)
        const attempt: MockCoreJobAttempt = {
          id: nextCoreAttemptId++,
          production_job_id: job.id,
          attempt_number: typeof body.attempt_number === 'number' ? body.attempt_number : maxNum + 1,
          status: (typeof body.status === 'string' ? body.status : 'queued') as MockCoreJobAttempt['status'],
          worker_id: typeof body.worker_id === 'string' ? body.worker_id : null,
          exit_code: typeof body.exit_code === 'number' ? body.exit_code : null,
          error_code: typeof body.error_code === 'string' ? body.error_code : null,
          error_message: typeof body.error_message === 'string' ? body.error_message : null,
          log_path: typeof body.log_path === 'string' ? body.log_path : null,
          metrics_json: (body.metrics_json && typeof body.metrics_json === 'object' ? body.metrics_json : null) as Record<string, unknown> | null,
          duration_ms: typeof body.duration_ms === 'number' ? body.duration_ms : null,
          started_at: typeof body.started_at === 'string' ? body.started_at : now,
          finished_at: typeof body.finished_at === 'string' ? body.finished_at : null,
          created_at: now,
        }
        job.attempts.push(attempt)
        return sendJson(res, 201, attempt)
      }

      // Unified Vision Review routes: /api/gamecut/vision-review/*
      if (sub.startsWith('/vision-review/')) {
        const vrSub = sub.slice('/vision-review'.length)

        // First-class VisionReview routes: /api/gamecut/vision-review/reviews*
        if (vrSub === '/reviews') {
          if (method === 'GET') {
            res.setHeader('Cache-Control', 'no-store')
            const lifecycleFilter = getQueryParam(queryString, 'lifecycle_status')
            const completedOnly = getQueryParam(queryString, 'completed_only') === 'true'
            const aiStatusFilter = getQueryParam(queryString, 'ai_analysis_status')
            const projectIdParam = getQueryParam(queryString, 'project_id')
            const searchParam = getQueryParam(queryString, 'search')?.trim().toLowerCase() ?? ''
            const limit = Math.min(200, Math.max(1, Number(getQueryParam(queryString, 'limit') ?? 50)))
            const offset = Math.max(0, Number(getQueryParam(queryString, 'offset') ?? 0))

            let items = store.visionReviews.slice()
            if (lifecycleFilter) items = items.filter((r) => r.lifecycle_status === lifecycleFilter)
            else if (completedOnly) items = items.filter((r) => COMPLETED_REVIEW_LIFECYCLES.has(r.lifecycle_status))
            if (aiStatusFilter) items = items.filter((r) => r.ai_analysis_status === aiStatusFilter)
            if (projectIdParam) items = items.filter((r) => r.project_id === Number(projectIdParam))
            if (searchParam) {
              items = items.filter((r) => {
                const proj =
                  r.project_id !== null
                    ? store.coreProjects.find((p) => p.id === r.project_id)
                    : null
                const gameTitle =
                  proj?.game_id != null
                    ? (store.coreGames.find((g) => g.id === proj.game_id)?.title ?? '')
                    : ''
                return (
                  r.name.toLowerCase().includes(searchParam) ||
                  (r.instructions ?? '').toLowerCase().includes(searchParam) ||
                  (proj?.name ?? '').toLowerCase().includes(searchParam) ||
                  gameTitle.toLowerCase().includes(searchParam) ||
                  String(r.id) === searchParam
                )
              })
            }
            items.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id)
            const total = items.length
            const page = items.slice(offset, offset + limit).map(serializeMockReviewSummary)
            return sendJson(res, 200, { items: page, total, limit, offset })
          }

          if (method === 'POST') {
            const body = await readJson(req)
            const name = typeof body.name === 'string' ? body.name.trim() : ''
            if (!name) {
              return sendJson(res, 422, { code: 'validation_error', detail: 'Review name is required.' })
            }
            if (name.length > 200) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: 'Review name must be 200 characters or fewer.',
              })
            }
            const recCheck = validateMockReviewRecordingIds(body.recording_ids)
            if (!recCheck.ids) {
              return sendJson(res, recCheck.status ?? 422, {
                code: recCheck.status === 404 ? 'not_found' : 'validation_error',
                detail: recCheck.detail,
              })
            }
            const projectId =
              typeof body.project_id === 'number' && Number.isInteger(body.project_id) ? body.project_id : null
            const deliverableId =
              typeof body.deliverable_id === 'number' && Number.isInteger(body.deliverable_id)
                ? body.deliverable_id
                : null
            if (projectId !== null && !store.coreProjects.some((p) => p.id === projectId)) {
              return sendJson(res, 404, { code: 'not_found', detail: `Project ${projectId} not found.` })
            }
            if (deliverableId !== null) {
              const del = store.coreDeliverables.find((d) => d.id === deliverableId)
              if (!del) {
                return sendJson(res, 404, {
                  code: 'not_found',
                  detail: `Deliverable ${deliverableId} not found.`,
                })
              }
              if (projectId !== null && del.project_id !== projectId) {
                return sendJson(res, 422, {
                  code: 'validation_error',
                  detail: `Deliverable ${deliverableId} does not belong to project ${projectId}.`,
                })
              }
            }

            const now = new Date().toISOString()
            const aiEnabled = Boolean(body.ai_review_enabled)
            const instructions =
              typeof body.instructions === 'string' && body.instructions.trim()
                ? body.instructions.trim()
                : null
            const created: MockVisionReview = {
              id: nextVisionReviewId++,
              name,
              instructions,
              ai_review_enabled: aiEnabled,
              ai_analysis_status: aiEnabled ? 'queued' : 'disabled',
              ai_analysis_error: null,
              lifecycle_status: aiEnabled ? 'queued_for_ai' : 'manual_review',
              project_id: projectId,
              deliverable_id: deliverableId,
              production_id: null,
              render_status: 'not_started',
              render_output_path: null,
              scheduled_upload_at:
                typeof body.scheduled_upload_at === 'string' ? body.scheduled_upload_at : null,
              current_revision_number: 0,
              current_revision_sha256: null,
              created_at: now,
              updated_at: now,
            }
            store.visionReviews.push(created)
            recCheck.ids.forEach((rid, idx) => {
              store.visionReviewRecordings.push({
                id: nextVisionReviewRecLinkId++,
                review_id: created.id,
                recording_id: rid,
                sort_order: idx,
                created_at: now,
              })
            })
            return sendJson(res, 201, serializeMockReviewDetail(created))
          }
        }

        const revEditMatch = vrSub.match(/^\/reviews\/(\d+)\/edits\/(\d+)$/)
        if (revEditMatch && method === 'PATCH') {
          const reviewId = Number(revEditMatch[1])
          const editId = Number(revEditMatch[2])
          const review = store.visionReviews.find((r) => r.id === reviewId)
          if (!review) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review ${reviewId} not found.` })
          }
          const edit = store.visionReviewProposedEdits.find(
            (e) => e.id === editId && e.review_id === reviewId,
          )
          if (!edit) {
            return sendJson(res, 404, {
              code: 'not_found',
              detail: `Proposed edit ${editId} not found in Review ${reviewId}.`,
            })
          }
          const body = await readJson(req)
          if (PROTECTED_EDIT_LIFECYCLES.has(review.lifecycle_status)) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Cannot modify proposed edits while Review is '${review.lifecycle_status}'.`,
            })
          }
          if (Object.prototype.hasOwnProperty.call(body, 'expected_sha256')) {
            const expectedSha =
              body.expected_sha256 === null || body.expected_sha256 === undefined
                ? null
                : typeof body.expected_sha256 === 'string'
                  ? body.expected_sha256
                  : ''
            if (expectedSha !== review.current_revision_sha256) {
              return sendJson(res, 409, {
                code: 'conflict',
                detail: 'Review edit-plan version mismatch. Reload the latest review state before saving.',
                current_sha256: review.current_revision_sha256,
                current_revision_number: review.current_revision_number,
                expected_sha256: expectedSha,
              })
            }
          }
          const prevRecordingId = edit.recording_id
          const prevAction = edit.action
          const prevApproval = edit.approval_status
          const prevTitle = edit.title
          const prevRationale = edit.rationale
          const prevStart = edit.start_seconds
          const prevEnd = edit.end_seconds
          const prevSelectedAlt = edit.is_selected_alternative
          const prevAltGroup = edit.alternative_group_key

          let nextRecordingId = edit.recording_id
          if (body.recording_id !== undefined && body.recording_id !== null) {
            const rid = Number(body.recording_id)
            const attached = store.visionReviewRecordings.some(
              (l) => l.review_id === reviewId && l.recording_id === rid,
            )
            if (!attached) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Recording ${rid} is not attached to Review ${reviewId}.`,
              })
            }
            nextRecordingId = rid
          } else if (body.recording_id === null) {
            nextRecordingId = null
          }
          let nextAction = edit.action
          if (typeof body.action === 'string') {
            if (!VALID_EDIT_ACTIONS.has(body.action as MockProposedEditAction)) {
              return sendJson(res, 422, { code: 'validation_error', detail: `Invalid action: ${body.action}` })
            }
            nextAction = body.action as MockProposedEditAction
          }
          let nextApproval = edit.approval_status
          if (typeof body.approval_status === 'string') {
            if (!VALID_EDIT_APPROVALS.has(body.approval_status as MockProposedEditApprovalStatus)) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Invalid approval_status: ${body.approval_status}`,
              })
            }
            nextApproval = body.approval_status as MockProposedEditApprovalStatus
          }
          let nextTitle = edit.title
          if (typeof body.title === 'string') {
            const t = body.title.trim()
            if (!t) {
              return sendJson(res, 422, { code: 'validation_error', detail: 'title cannot be empty.' })
            }
            nextTitle = t
          }
          const nextRationale =
            body.rationale !== undefined
              ? typeof body.rationale === 'string'
                ? body.rationale
                : null
              : edit.rationale
          const nextStart =
            body.start_seconds !== undefined
              ? body.start_seconds === null
                ? null
                : Number(body.start_seconds)
              : edit.start_seconds
          const nextEnd =
            body.end_seconds !== undefined
              ? body.end_seconds === null
                ? null
                : Number(body.end_seconds)
              : edit.end_seconds
          if (
            (nextStart !== null && (!Number.isFinite(nextStart) || nextStart < 0)) ||
            (nextEnd !== null && (!Number.isFinite(nextEnd) || nextEnd < 0))
          ) {
            return sendJson(res, 422, { code: 'validation_error', detail: 'Timestamps must be >= 0.' })
          }
          if (nextStart !== null && nextEnd !== null && nextEnd < nextStart) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: 'end_seconds must be greater than or equal to start_seconds.',
            })
          }
          const nextSelectedAlt =
            typeof body.is_selected_alternative === 'boolean'
              ? body.is_selected_alternative
              : edit.is_selected_alternative
          const nextAltGroup =
            body.alternative_group_key !== undefined
              ? typeof body.alternative_group_key === 'string'
                ? body.alternative_group_key
                : null
              : edit.alternative_group_key

          edit.recording_id = nextRecordingId
          edit.action = nextAction
          edit.approval_status = nextApproval
          edit.title = nextTitle
          edit.rationale = nextRationale
          edit.start_seconds = nextStart
          edit.end_seconds = nextEnd
          edit.is_selected_alternative = nextSelectedAlt
          edit.alternative_group_key = nextAltGroup

          const fieldChanged =
            nextRecordingId !== prevRecordingId ||
            nextAction !== prevAction ||
            nextApproval !== prevApproval ||
            nextTitle !== prevTitle ||
            nextRationale !== prevRationale ||
            nextStart !== prevStart ||
            nextEnd !== prevEnd ||
            nextSelectedAlt !== prevSelectedAlt ||
            nextAltGroup !== prevAltGroup
          if (!fieldChanged) {
            return sendJson(res, 200, edit)
          }

          const now = new Date().toISOString()
          edit.updated_at = now
          const reviewEdits = store.visionReviewProposedEdits.filter((e) => e.review_id === reviewId)
          const { previous: prevLc, next: nextLc } = reconcileMockReviewLifecycle(review, reviewEdits)
          syncMockRecordingsForReviewLifecycle(review, prevLc)
          const approvalChanged = nextApproval !== prevApproval
          const eventType =
            approvalChanged && nextApproval === 'pending'
              ? 'edit_reset'
              : approvalChanged && nextApproval === 'approved'
                ? 'edit_approved'
                : approvalChanged && nextApproval === 'rejected'
                  ? 'edit_rejected'
                  : 'edit_updated'
          const note = formatMockApprovalNote({
            editTitle: edit.title,
            previousApproval: prevApproval,
            newApproval: nextApproval,
            previousLifecycle: prevLc,
            newLifecycle: nextLc,
          })
          appendMockReviewRevision(review, {
            source: approvalChanged ? 'approval_update' : 'manual',
            summaryNote: note,
            savedAt: now,
            changeEvent: {
              event_type: eventType,
              edit_id: edit.id,
              edit_title: edit.title,
              previous_approval_status: prevApproval,
              new_approval_status: nextApproval,
              previous_lifecycle_status: prevLc,
              new_lifecycle_status: nextLc,
            },
          })
          return sendJson(res, 200, edit)
        }

        const revEditsMatch = vrSub.match(/^\/reviews\/(\d+)\/edits$/)
        if (revEditsMatch && method === 'POST') {
          const reviewId = Number(revEditsMatch[1])
          const review = store.visionReviews.find((r) => r.id === reviewId)
          if (!review) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review ${reviewId} not found.` })
          }
          const body = await readJson(req)
          if (PROTECTED_EDIT_LIFECYCLES.has(review.lifecycle_status)) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Cannot add proposed edits while Review is '${review.lifecycle_status}'.`,
            })
          }
          if (Object.prototype.hasOwnProperty.call(body, 'expected_sha256')) {
            const expectedSha =
              body.expected_sha256 === null || body.expected_sha256 === undefined
                ? null
                : typeof body.expected_sha256 === 'string'
                  ? body.expected_sha256
                  : ''
            if (expectedSha !== review.current_revision_sha256) {
              return sendJson(res, 409, {
                code: 'conflict',
                detail: 'Review edit-plan version mismatch. Reload the latest review state before saving.',
                current_sha256: review.current_revision_sha256,
                current_revision_number: review.current_revision_number,
                expected_sha256: expectedSha,
              })
            }
          }
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          if (!title) {
            return sendJson(res, 422, { code: 'validation_error', detail: 'Edit title is required.' })
          }
          let recordingId: number | null = null
          if (body.recording_id !== undefined && body.recording_id !== null) {
            recordingId = Number(body.recording_id)
            const attached = store.visionReviewRecordings.some(
              (l) => l.review_id === reviewId && l.recording_id === recordingId,
            )
            if (!attached) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Recording ${recordingId} is not attached to Review ${reviewId}.`,
              })
            }
          }
          const source = (typeof body.source === 'string' ? body.source : 'manual') as MockProposedEditSource
          if (!VALID_EDIT_SOURCES.has(source)) {
            return sendJson(res, 422, { code: 'validation_error', detail: `Invalid source: ${source}` })
          }
          const action = (typeof body.action === 'string' ? body.action : 'keep') as MockProposedEditAction
          if (!VALID_EDIT_ACTIONS.has(action)) {
            return sendJson(res, 422, { code: 'validation_error', detail: `Invalid action: ${action}` })
          }
          const startSec =
            body.start_seconds !== undefined && body.start_seconds !== null
              ? Number(body.start_seconds)
              : null
          const endSec =
            body.end_seconds !== undefined && body.end_seconds !== null
              ? Number(body.end_seconds)
              : null
          if (
            (startSec !== null && (!Number.isFinite(startSec) || startSec < 0)) ||
            (endSec !== null && (!Number.isFinite(endSec) || endSec < 0))
          ) {
            return sendJson(res, 422, { code: 'validation_error', detail: 'Timestamps must be >= 0.' })
          }
          if (startSec !== null && endSec !== null && endSec < startSec) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: 'end_seconds must be greater than or equal to start_seconds.',
            })
          }
          const now = new Date().toISOString()
          const existingCount = store.visionReviewProposedEdits.filter(
            (e) => e.review_id === reviewId,
          ).length
          const edit: MockVisionReviewProposedEdit = {
            id: nextVisionReviewEditId++,
            review_id: reviewId,
            recording_id: recordingId,
            candidate_id: typeof body.candidate_id === 'number' ? body.candidate_id : null,
            source,
            action,
            title,
            rationale: typeof body.rationale === 'string' && body.rationale.trim() ? body.rationale.trim() : null,
            start_seconds: startSec,
            end_seconds: endSec,
            approval_status: 'pending',
            alternative_group_key:
              typeof body.alternative_group_key === 'string' ? body.alternative_group_key : null,
            is_selected_alternative: Boolean(body.is_selected_alternative),
            sort_order: typeof body.sort_order === 'number' && body.sort_order > 0 ? body.sort_order : existingCount,
            metadata_json:
              body.metadata_json && typeof body.metadata_json === 'object'
                ? (body.metadata_json as Record<string, unknown>)
                : null,
            created_at: now,
            updated_at: now,
          }
          store.visionReviewProposedEdits.push(edit)
          const reviewEdits = store.visionReviewProposedEdits.filter((e) => e.review_id === reviewId)
          const { previous: prevLc, next: nextLc } = reconcileMockReviewLifecycle(review, reviewEdits)
          syncMockRecordingsForReviewLifecycle(review, prevLc)
          let note = `Added proposed edit '${edit.title}' (pending approval)`
          if (prevLc === 'approved' && nextLc === 'in_review') {
            note += '; Review returned to in review'
          }
          appendMockReviewRevision(review, {
            source: source === 'ai_proposal' || source === 'ai_alternative' ? 'ai_proposal' : 'manual',
            summaryNote: note,
            savedAt: now,
            changeEvent: {
              event_type: 'edit_added',
              edit_id: edit.id,
              edit_title: edit.title,
              new_approval_status: 'pending',
              previous_lifecycle_status: prevLc,
              new_lifecycle_status: nextLc,
            },
          })
          return sendJson(res, 201, edit)
        }

        const revPlanSingleMatch = vrSub.match(/^\/reviews\/(\d+)\/revisions\/(\d+)$/)
        if (revPlanSingleMatch && method === 'GET') {
          const reviewId = Number(revPlanSingleMatch[1])
          const revNum = Number(revPlanSingleMatch[2])
          const review = store.visionReviews.find((r) => r.id === reviewId)
          if (!review) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review ${reviewId} not found.` })
          }
          const found = store.visionReviewEditPlanRevisions.find(
            (r) => r.review_id === reviewId && r.revision_number === revNum,
          )
          if (!found) {
            return sendJson(res, 404, {
              code: 'not_found',
              detail: `Revision ${revNum} for Review ${reviewId} not found.`,
            })
          }
          return sendJson(res, 200, found)
        }

        const revPlansMatch = vrSub.match(/^\/reviews\/(\d+)\/revisions$/)
        if (revPlansMatch) {
          const reviewId = Number(revPlansMatch[1])
          const review = store.visionReviews.find((r) => r.id === reviewId)
          if (!review) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review ${reviewId} not found.` })
          }
          if (method === 'GET') {
            res.setHeader('Cache-Control', 'no-store')
            const list = store.visionReviewEditPlanRevisions
              .filter((r) => r.review_id === reviewId)
              .sort((a, b) => b.revision_number - a.revision_number)
            return sendJson(res, 200, list)
          }
          if (method === 'POST') {
            const body = await readJson(req)
            const expectedSha =
              body.expected_sha256 === null || body.expected_sha256 === undefined
                ? null
                : typeof body.expected_sha256 === 'string'
                  ? body.expected_sha256
                  : ''
            if (expectedSha !== review.current_revision_sha256) {
              return sendJson(res, 409, {
                code: 'conflict',
                detail: 'Review edit-plan version mismatch. Reload the latest review state before saving.',
                current_sha256: review.current_revision_sha256,
                current_revision_number: review.current_revision_number,
                expected_sha256: expectedSha,
              })
            }
            const source: MockEditPlanRevisionSource =
              body.source === 'ai_proposal' || body.source === 'approval_update'
                ? body.source
                : 'manual'
            const revision = appendMockReviewRevision(review, {
              source,
              summaryNote:
                typeof body.summary_note === 'string' ? body.summary_note.trim() || null : null,
              changeEvent: {
                event_type: 'manual_snapshot',
                previous_lifecycle_status: review.lifecycle_status,
                new_lifecycle_status: review.lifecycle_status,
              },
            })
            return sendJson(res, 201, revision)
          }
        }

        const revSingleMatch = vrSub.match(/^\/reviews\/(\d+)$/)
        if (revSingleMatch) {
          const reviewId = Number(revSingleMatch[1])
          const idx = store.visionReviews.findIndex((r) => r.id === reviewId)
          if (idx === -1) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review ${reviewId} not found.` })
          }
          const review = store.visionReviews[idx]
          if (method === 'GET') {
            res.setHeader('Cache-Control', 'no-store')
            return sendJson(res, 200, serializeMockReviewDetail(review))
          }
          if (method === 'PATCH') {
            const body = await readJson(req)
            const prevName = review.name
            const prevInstructions = review.instructions
            const prevAiEnabled = review.ai_review_enabled
            const prevLifecycle = review.lifecycle_status
            const prevScheduledAt = review.scheduled_upload_at
            const prevRecIds = store.visionReviewRecordings
              .filter((l) => l.review_id === reviewId)
              .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
              .map((l) => l.recording_id)

            if (typeof body.lifecycle_status === 'string') {
              if (!VALID_REVIEW_LIFECYCLES.has(body.lifecycle_status as MockReviewLifecycleStatus)) {
                return sendJson(res, 422, {
                  code: 'validation_error',
                  detail: `Invalid lifecycle_status: ${body.lifecycle_status}`,
                })
              }
              const nextLc = body.lifecycle_status as MockReviewLifecycleStatus
              if (RENDER_READY_LIFECYCLES.has(nextLc)) {
                const edits = store.visionReviewProposedEdits.filter((e) => e.review_id === reviewId)
                const summary = computeReviewEditSummary(edits)
                if (summary.pending > 0) {
                  return sendJson(res, 422, {
                    code: 'validation_error',
                    detail: `Cannot transition Review to '${nextLc}' while ${summary.pending} proposed edit(s) remain pending.`,
                  })
                }
              }
            }

            let recordingsChanged = false
            if (body.recording_ids !== undefined) {
              const check = validateMockReviewRecordingIds(body.recording_ids)
              if (!check.ids) {
                return sendJson(res, check.status ?? 422, {
                  code: check.status === 404 ? 'not_found' : 'validation_error',
                  detail: check.detail,
                })
              }
              recordingsChanged =
                check.ids.length !== prevRecIds.length ||
                check.ids.some((rid, i) => rid !== prevRecIds[i])
              if (recordingsChanged) {
                store.visionReviewRecordings = store.visionReviewRecordings.filter(
                  (l) => l.review_id !== reviewId,
                )
                const now = new Date().toISOString()
                check.ids.forEach((rid, i) => {
                  store.visionReviewRecordings.push({
                    id: nextVisionReviewRecLinkId++,
                    review_id: reviewId,
                    recording_id: rid,
                    sort_order: i,
                    created_at: now,
                  })
                })
              }
            }
            if (typeof body.name === 'string') {
              const trimmed = body.name.trim()
              if (!trimmed) {
                return sendJson(res, 422, { code: 'validation_error', detail: 'Review name is required.' })
              }
              review.name = trimmed
            }
            if (body.instructions !== undefined) {
              review.instructions =
                typeof body.instructions === 'string' && body.instructions.trim()
                  ? body.instructions.trim()
                  : null
            }
            if (typeof body.ai_review_enabled === 'boolean') {
              const enabled = body.ai_review_enabled
              if (enabled && !review.ai_review_enabled) {
                review.ai_analysis_status = 'queued'
                if (body.lifecycle_status === undefined && review.lifecycle_status === 'manual_review') {
                  review.lifecycle_status = 'queued_for_ai'
                }
              } else if (
                !enabled &&
                review.ai_review_enabled &&
                (review.ai_analysis_status === 'queued' || review.ai_analysis_status === 'disabled')
              ) {
                review.ai_analysis_status = 'disabled'
                if (body.lifecycle_status === undefined && review.lifecycle_status === 'queued_for_ai') {
                  review.lifecycle_status = 'manual_review'
                }
              }
              review.ai_review_enabled = enabled
            }
            if (typeof body.lifecycle_status === 'string') {
              review.lifecycle_status = body.lifecycle_status as MockReviewLifecycleStatus
            }
            if (review.lifecycle_status !== prevLifecycle) {
              syncMockRecordingsForReviewLifecycle(review, prevLifecycle)
            }
            if (body.scheduled_upload_at !== undefined) {
              review.scheduled_upload_at =
                typeof body.scheduled_upload_at === 'string' ? body.scheduled_upload_at : null
            }
            const changed =
              recordingsChanged ||
              review.name !== prevName ||
              review.instructions !== prevInstructions ||
              review.ai_review_enabled !== prevAiEnabled ||
              review.lifecycle_status !== prevLifecycle ||
              review.scheduled_upload_at !== prevScheduledAt
            if (changed) {
              appendMockReviewRevision(review, {
                source: 'manual',
                summaryNote:
                  prevLifecycle !== review.lifecycle_status
                    ? `Updated Review metadata; lifecycle ${prevLifecycle} -> ${review.lifecycle_status}`
                    : 'Updated Review metadata',
                changeEvent: {
                  event_type: 'review_updated',
                  previous_lifecycle_status: prevLifecycle,
                  new_lifecycle_status: review.lifecycle_status,
                },
              })
            } else {
              review.updated_at = new Date().toISOString()
            }
            return sendJson(res, 200, serializeMockReviewDetail(review))
          }
          if (method === 'DELETE') {
            store.visionReviews.splice(idx, 1)
            store.visionReviewRecordings = store.visionReviewRecordings.filter(
              (l) => l.review_id !== reviewId,
            )
            store.visionReviewProposedEdits = store.visionReviewProposedEdits.filter(
              (e) => e.review_id !== reviewId,
            )
            store.visionReviewEditPlanRevisions = store.visionReviewEditPlanRevisions.filter(
              (r) => r.review_id !== reviewId,
            )
            res.statusCode = 204
            res.end()
            return
          }
        }

        if (method === 'GET' && vrSub === '/state') {
          res.setHeader('Cache-Control', 'no-store')
          const projectIdParam = getQueryParam(queryString, 'project_id')
          const recordingIdParam = getQueryParam(queryString, 'recording_id')
          const projectId = projectIdParam ? Number(projectIdParam) : null
          const recordingId = recordingIdParam ? Number(recordingIdParam) : null

          const filtered = store.visionCandidates.filter((c) => {
            if (projectId !== null && c.project_id !== projectId) return false
            if (recordingId !== null && c.recording_id !== recordingId) return false
            return true
          })
          const statusCounts: Record<string, number> = {}
          for (const c of filtered) {
            statusCounts[c.review_status] = (statusCounts[c.review_status] ?? 0) + 1
          }
          const recordings = store.coreRecordings
            .filter((r) => !r.is_deleted && (recordingId === null || r.id === recordingId))
            .map((r) => buildCoreRecordingSummary(r))

          return sendJson(res, 200, {
            candidates: filtered.map((c) => buildVisionCandidateResponse(c)),
            recordings,
            status_counts: statusCounts,
            total_candidates: filtered.length,
            media_roots_configured: mediaRootsConfigured,
          })
        }

        if (vrSub === '/candidates') {
          if (method === 'GET') {
            const recordingIdParam = getQueryParam(queryString, 'recording_id')
            const projectIdParam = getQueryParam(queryString, 'project_id')
            const deliverableIdParam = getQueryParam(queryString, 'deliverable_id')
            const reviewStatusParam = getQueryParam(queryString, 'review_status')
            const decisionParam = getQueryParam(queryString, 'decision')
            const searchParam = getQueryParam(queryString, 'search')?.trim().toLowerCase() ?? ''
            const limit = Math.min(Math.max(Number(getQueryParam(queryString, 'limit') ?? 50) || 50, 1), 200)
            const offset = Math.max(Number(getQueryParam(queryString, 'offset') ?? 0) || 0, 0)

            const filtered = store.visionCandidates.filter((c) => {
              if (recordingIdParam && c.recording_id !== Number(recordingIdParam)) return false
              if (projectIdParam && c.project_id !== Number(projectIdParam)) return false
              if (deliverableIdParam && c.deliverable_id !== Number(deliverableIdParam)) return false
              if (reviewStatusParam && c.review_status !== reviewStatusParam) return false
              if (decisionParam && c.decision !== decisionParam) return false
              if (
                searchParam &&
                !c.candidate_key.toLowerCase().includes(searchParam) &&
                !c.title.toLowerCase().includes(searchParam)
              ) {
                return false
              }
              return true
            })
            return sendJson(res, 200, {
              items: filtered.slice(offset, offset + limit).map((c) => buildVisionCandidateResponse(c)),
              total: filtered.length,
              limit,
              offset,
            })
          }

          if (method === 'POST') {
            const body = await readJson(req)
            const key = typeof body.candidate_key === 'string' ? body.candidate_key.trim() : ''
            if (!key || key.includes('..') || !SAFE_CANDIDATE_KEY_RE.test(key)) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: "Invalid candidate_key. Use 1-80 alphanumeric, '.', '_', or '-' characters.",
              })
            }
            if (store.visionCandidates.some((c) => c.candidate_key === key)) {
              return sendJson(res, 409, {
                code: 'conflict',
                detail: `Vision Review candidate '${key}' already exists.`,
              })
            }
            const title = typeof body.title === 'string' ? body.title.trim() : ''
            if (!title) {
              return sendJson(res, 422, { code: 'validation_error', detail: 'title is required.' })
            }
            if (title.length > 200) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: 'title must be 200 characters or fewer.',
              })
            }
            const recordingId = Number(body.recording_id)
            if (!Number.isInteger(recordingId) || recordingId < 1) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: 'recording_id must be a positive integer.',
              })
            }
            if (!store.coreRecordings.some((r) => r.id === recordingId && !r.is_deleted)) {
              return sendJson(res, 404, { code: 'not_found', detail: `Recording ${recordingId} not found.` })
            }
            const projectId = typeof body.project_id === 'number' ? body.project_id : null
            if (projectId !== null && !store.coreProjects.some((p) => p.id === projectId)) {
              return sendJson(res, 404, { code: 'not_found', detail: `Project ${projectId} not found.` })
            }
            const deliverableId = typeof body.deliverable_id === 'number' ? body.deliverable_id : null
            if (deliverableId !== null) {
              const deliverable = store.coreDeliverables.find((d) => d.id === deliverableId)
              if (!deliverable) {
                return sendJson(res, 404, {
                  code: 'not_found',
                  detail: `Deliverable ${deliverableId} not found.`,
                })
              }
              if (projectId !== null && deliverable.project_id !== projectId) {
                return sendJson(res, 422, {
                  code: 'validation_error',
                  detail: `Deliverable ${deliverableId} does not belong to project ${projectId}.`,
                })
              }
            }
            const start =
              body.source_start_seconds !== null && body.source_start_seconds !== undefined
                ? Number(body.source_start_seconds)
                : null
            const end =
              body.source_end_seconds !== null && body.source_end_seconds !== undefined
                ? Number(body.source_end_seconds)
                : null
            if (start !== null && (!Number.isFinite(start) || start < 0)) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: 'source_start_seconds must be a non-negative number.',
              })
            }
            if (end !== null && (!Number.isFinite(end) || end < 0)) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: 'source_end_seconds must be a non-negative number.',
              })
            }
            if (start !== null && end !== null && end < start) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: 'source_end_seconds must be greater than or equal to source_start_seconds.',
              })
            }
            const clipRelPath =
              typeof body.review_clip_rel_path === 'string' && body.review_clip_rel_path.trim()
                ? body.review_clip_rel_path.trim()
                : null
            const thumbRelPath =
              typeof body.thumbnail_rel_path === 'string' && body.thumbnail_rel_path.trim()
                ? body.thumbnail_rel_path.trim()
                : null
            for (const rel of [clipRelPath, thumbRelPath]) {
              if (
                rel !== null &&
                (rel.includes('\0') || rel.includes('\\') || rel.startsWith('/') || rel.split('/').includes('..'))
              ) {
                return sendJson(res, 422, {
                  code: 'validation_error',
                  detail: "Media relative paths must be safe relative paths without '..'.",
                })
              }
            }
            const now = new Date().toISOString()
            const created: MockVisionReviewCandidate = {
              id: nextVisionCandidateId++,
              candidate_key: key,
              recording_id: recordingId,
              project_id: projectId,
              deliverable_id: deliverableId,
              gameplay_event_id: typeof body.gameplay_event_id === 'number' ? body.gameplay_event_id : null,
              title,
              summary: typeof body.summary === 'string' && body.summary.trim() ? body.summary.trim() : null,
              review_status:
                typeof body.review_status === 'string' && VALID_VR_STATUSES.has(body.review_status as MockVisionReviewStatus)
                  ? (body.review_status as MockVisionReviewStatus)
                  : 'pending',
              decision:
                typeof body.decision === 'string' && VALID_VR_DECISIONS.has(body.decision as MockVisionReviewDecision)
                  ? (body.decision as MockVisionReviewDecision)
                  : 'candidate',
              source_start_seconds: start,
              source_end_seconds: end,
              review_clip_rel_path: clipRelPath,
              thumbnail_rel_path: thumbRelPath,
              current_revision_number: 0,
              current_sha256: null,
              annotation_rel_path: null,
              created_at: now,
              updated_at: now,
            }
            store.visionCandidates.push(created)
            return sendJson(res, 201, buildVisionCandidateResponse(created))
          }
        }

        if (method === 'PUT' && vrSub === '/annotations') {
          const body = await readJson(req)
          const key = typeof body.candidate_key === 'string' ? body.candidate_key.trim() : ''
          const cand = store.visionCandidates.find((c) => c.candidate_key === key)
          if (!cand) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review candidate '${key}' not found.` })
          }
          return executeMockAnnotationSave(cand, body, res)
        }

        const candAnnotationsMatch = vrSub.match(/^\/candidates\/([^/]+)\/annotations$/)
        if (candAnnotationsMatch) {
          const key = decodeURIComponent(candAnnotationsMatch[1])
          const cand = store.visionCandidates.find((c) => c.candidate_key === key)
          if (!cand) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review candidate '${key}' not found.` })
          }
          if (method === 'GET') {
            res.setHeader('Cache-Control', 'no-store')
            const doc = store.visionAnnotations.get(key) ?? null
            return sendJson(res, 200, {
              candidate_key: cand.candidate_key,
              recording_id: cand.recording_id,
              revision_number: cand.current_revision_number,
              sha256: cand.current_sha256,
              review_status: cand.review_status,
              decision: cand.decision,
              annotation: doc,
              annotation_rel_path: doc ? cand.annotation_rel_path : null,
              persisted: doc !== null,
            })
          }
          if (method === 'PUT') {
            const body = await readJson(req)
            return executeMockAnnotationSave(cand, body, res)
          }
        }

        const candReopenMatch = vrSub.match(/^\/candidates\/([^/]+)\/reopen$/)
        if (candReopenMatch && method === 'POST') {
          const key = decodeURIComponent(candReopenMatch[1])
          const cand = store.visionCandidates.find((c) => c.candidate_key === key)
          if (!cand) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review candidate '${key}' not found.` })
          }
          const body = await readJson(req)
          const existing = store.visionAnnotations.get(key)
          return executeMockAnnotationSave(
            cand,
            {
              expected_sha256: body.expected_sha256 ?? null,
              review_status: 'in_review',
              decision: existing?.decision ?? cand.decision,
              timestamp_mode: existing?.timestamp_mode ?? 'source',
              summary_note:
                typeof body.summary_note === 'string' && body.summary_note.trim()
                  ? body.summary_note.trim()
                  : 'Reopened for review.',
              notes: existing?.notes ?? null,
              labels: existing?.labels ?? [],
              segments: existing?.segments ?? [],
            },
            res,
          )
        }

        const candRevDetailMatch = vrSub.match(/^\/candidates\/([^/]+)\/revisions\/(\d+)$/)
        if (candRevDetailMatch && method === 'GET') {
          const key = decodeURIComponent(candRevDetailMatch[1])
          const revNum = Number(candRevDetailMatch[2])
          const cand = store.visionCandidates.find((c) => c.candidate_key === key)
          if (!cand) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review candidate '${key}' not found.` })
          }
          const rev = store.visionRevisions.find(
            (r) => r.candidate_id === cand.id && r.revision_number === revNum,
          )
          if (!rev) {
            return sendJson(res, 404, {
              code: 'not_found',
              detail: `Revision ${revNum} not found for candidate '${key}'.`,
            })
          }
          return sendJson(res, 200, rev)
        }

        const candRevsMatch = vrSub.match(/^\/candidates\/([^/]+)\/revisions$/)
        if (candRevsMatch && method === 'GET') {
          const key = decodeURIComponent(candRevsMatch[1])
          const cand = store.visionCandidates.find((c) => c.candidate_key === key)
          if (!cand) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review candidate '${key}' not found.` })
          }
          const revs = store.visionRevisions
            .filter((r) => r.candidate_id === cand.id)
            .sort((a, b) => b.revision_number - a.revision_number)
          return sendJson(res, 200, revs)
        }

        const candDetailMatch = vrSub.match(/^\/candidates\/([^/]+)$/)
        if (candDetailMatch && method === 'GET') {
          const key = decodeURIComponent(candDetailMatch[1])
          const cand = store.visionCandidates.find((c) => c.candidate_key === key)
          if (!cand) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review candidate '${key}' not found.` })
          }
          return sendJson(res, 200, buildVisionCandidateResponse(cand))
        }

        const recMediaMatch = vrSub.match(/^\/media\/recordings\/(\d+)$/)
        if (recMediaMatch && (method === 'GET' || method === 'HEAD')) {
          const recId = Number(recMediaMatch[1])
          const rec = store.coreRecordings.find((r) => r.id === recId && !r.is_deleted)
          if (!rec) {
            return sendJson(res, 404, { code: 'not_found', detail: `Recording ${recId} not found.` })
          }
          return sendMockMediaResponse(req, res, method, rec.filename, 'video/mp4', 1024)
        }

        const candMediaMatch = vrSub.match(/^\/media\/candidates\/([^/]+)\/(clip|thumbnail)$/)
        if (candMediaMatch && (method === 'GET' || method === 'HEAD')) {
          const key = decodeURIComponent(candMediaMatch[1])
          const assetKind = candMediaMatch[2]
          const cand = store.visionCandidates.find((c) => c.candidate_key === key)
          if (!cand) {
            return sendJson(res, 404, { code: 'not_found', detail: `Vision Review candidate '${key}' not found.` })
          }
          if (assetKind === 'thumbnail') {
            if (!cand.thumbnail_rel_path) {
              return sendJson(res, 404, {
                code: 'not_found',
                detail: `Candidate '${key}' has no thumbnail configured.`,
              })
            }
            return sendMockMediaResponse(req, res, method, `${key}.jpg`, 'image/jpeg', 256)
          }
          // Clip falls back to linked recording when review_clip_rel_path is null.
          const rec = store.coreRecordings.find((r) => r.id === cand.recording_id && !r.is_deleted)
          if (!cand.review_clip_rel_path && !rec) {
            return sendJson(res, 404, { code: 'not_found', detail: `No media available for candidate '${key}'.` })
          }
          const filename = cand.review_clip_rel_path ? `${key}.mp4` : rec!.filename
          return sendMockMediaResponse(req, res, method, filename, 'video/mp4', 1024)
        }

        return sendJson(res, 404, {
          code: 'not_found',
          detail: `Mock Vision Review route not found: ${method} ${vrSub}`,
        })
      }

      // Mock Review Projects, Deliverables, Revisions & Re-review
      if (sub === '/api/review-projects') {
        if (method === 'GET') {
          return sendJson(res, 200, store.reviewProjects)
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          if (!title) return sendJson(res, 400, { detail: 'Project title is required.' })
          const recIds = Array.isArray(body.source_recording_ids)
            ? body.source_recording_ids.map((v) => Number(v)).filter((n) => Number.isFinite(n))
            : []
          const projectId = `RP-${nextReviewProjectNum++}`
          const now = new Date().toISOString()
          const initialList = Array.isArray(body.initial_deliverables)
            ? (body.initial_deliverables as Array<Record<string, unknown>>)
            : []
          const project: MockReviewProject = {
            id: projectId,
            title,
            description: typeof body.description === 'string' ? body.description.trim() : '',
            creative_direction:
              typeof body.creative_direction === 'string' ? body.creative_direction.trim() : '',
            editing_preferences:
              typeof body.editing_preferences === 'string' ? body.editing_preferences.trim() : '',
            source_recording_ids: recIds,
            deliverables: initialList.map((d) => buildDeliverableFromInput(projectId, d, recIds)),
            created_at: now,
            updated_at: now,
            is_mock: true,
          }
          store.reviewProjects.unshift(project)
          return sendJson(res, 201, project)
        }
      }

      const addDelMatch = sub.match(/^\/api\/review-projects\/([^/]+)\/deliverables$/)
      if (addDelMatch && method === 'POST') {
        const projectId = decodeURIComponent(addDelMatch[1])
        const project = store.reviewProjects.find((p) => p.id === projectId)
        if (!project) return sendJson(res, 404, { detail: 'Review project not found.' })
        const body = await readJson(req)
        const created = buildDeliverableFromInput(projectId, body, project.source_recording_ids)
        project.deliverables.push(created)
        project.updated_at = new Date().toISOString()
        return sendJson(res, 201, created)
      }

      const patchDelMatch = sub.match(/^\/api\/review-projects\/([^/]+)\/deliverables\/([^/]+)$/)
      if (patchDelMatch && method === 'PATCH') {
        const { project, deliverable } = findDeliverable(
          decodeURIComponent(patchDelMatch[1]),
          decodeURIComponent(patchDelMatch[2]),
        )
        if (!project || !deliverable) return sendJson(res, 404, { detail: 'Deliverable not found.' })
        const body = await readJson(req)
        if (typeof body.title === 'string' && body.title.trim()) deliverable.title = body.title.trim()
        if (typeof body.description === 'string') deliverable.description = body.description.trim()
        if (typeof body.editing_instructions === 'string') {
          deliverable.editing_instructions = body.editing_instructions.trim()
        }
        if (typeof body.highlight_moment === 'string') {
          deliverable.highlight_moment = body.highlight_moment.trim()
        }
        if ('target_duration_seconds' in body) {
          deliverable.target_duration_seconds =
            body.target_duration_seconds !== null &&
            body.target_duration_seconds !== undefined &&
            body.target_duration_seconds !== ''
              ? Number(body.target_duration_seconds)
              : null
        }
        if (Array.isArray(body.source_recording_ids)) {
          deliverable.source_recording_ids = body.source_recording_ids
            .map((v) => Number(v))
            .filter((n) => Number.isFinite(n))
        }
        if (typeof body.primary_candidate_id === 'string' || body.primary_candidate_id === null) {
          deliverable.primary_candidate_id = body.primary_candidate_id as string | null
        }
        if (typeof body.review_done === 'boolean') {
          deliverable.review_done = body.review_done
          if (body.review_done) {
            if (deliverable.lifecycle === 'planned' || deliverable.lifecycle === 'in_review') {
              deliverable.lifecycle = 'done'
            }
            deliverable.last_reviewed_at = new Date().toISOString()
          } else if (deliverable.lifecycle === 'done') {
            deliverable.lifecycle = 'in_review'
          }
        }
        if (typeof body.lifecycle === 'string') {
          deliverable.lifecycle = body.lifecycle as MockLifecycle
        }
        const now = new Date().toISOString()
        deliverable.updated_at = now
        project.updated_at = now
        return sendJson(res, 200, deliverable)
      }

      const revMatch = sub.match(/^\/api\/review-projects\/([^/]+)\/deliverables\/([^/]+)\/revisions$/)
      if (revMatch && method === 'POST') {
        const { project, deliverable } = findDeliverable(
          decodeURIComponent(revMatch[1]),
          decodeURIComponent(revMatch[2]),
        )
        if (!project || !deliverable) return sendJson(res, 404, { detail: 'Deliverable not found.' })
        const body = await readJson(req)
        const now = new Date().toISOString()
        const approve = Boolean(body.approve)
        if (approve) {
          for (const prev of deliverable.revisions) {
            if (prev.status === 'approved') prev.status = 'superseded'
          }
        }
        const revisionNumber = deliverable.revisions.length
          ? Math.max(deliverable.active_revision_number, ...deliverable.revisions.map((r) => r.revision_number)) +
            (deliverable.revisions.some((r) => r.revision_number === deliverable.active_revision_number && r.status !== 'draft') ? 1 : 0)
          : deliverable.active_revision_number
        const revision: MockRevision = {
          revision_id: `REV-${deliverable.id}-${revisionNumber}-${Date.now()}`,
          revision_number: revisionNumber,
          created_at: now,
          approved_at: approve ? now : null,
          status: approve ? 'approved' : 'draft',
          source_annotation_sha256:
            typeof body.source_annotation_sha256 === 'string'
              ? body.source_annotation_sha256
              : 'mock-legacy-sha',
          summary_note:
            typeof body.summary_note === 'string' && body.summary_note.trim()
              ? body.summary_note.trim()
              : approve
                ? `Approved revision ${revisionNumber}`
                : `Draft revision ${revisionNumber}`,
          plan: (body.plan && typeof body.plan === 'object' ? body.plan : {}) as Record<string, unknown>,
        }
        deliverable.revisions.push(revision)
        deliverable.active_revision_number = revisionNumber
        deliverable.last_reviewed_at = now
        deliverable.updated_at = now
        project.updated_at = now
        if (approve) {
          deliverable.review_done = true
          if (deliverable.lifecycle === 'planned' || deliverable.lifecycle === 'in_review') {
            deliverable.lifecycle = 'done'
          }
        } else if (deliverable.lifecycle === 'planned') {
          deliverable.lifecycle = 'in_review'
        }
        return sendJson(res, 201, revision)
      }

      const reopenMatch = sub.match(/^\/api\/review-projects\/([^/]+)\/deliverables\/([^/]+)\/reopen$/)
      if (reopenMatch && method === 'POST') {
        const { project, deliverable } = findDeliverable(
          decodeURIComponent(reopenMatch[1]),
          decodeURIComponent(reopenMatch[2]),
        )
        if (!project || !deliverable) return sendJson(res, 404, { detail: 'Deliverable not found.' })
        const maxRev = deliverable.revisions.reduce(
          (m, r) => Math.max(m, r.revision_number),
          deliverable.active_revision_number,
        )
        deliverable.active_revision_number = maxRev + 1
        deliverable.review_done = false
        deliverable.lifecycle = 'in_review'
        const now = new Date().toISOString()
        deliverable.updated_at = now
        project.updated_at = now
        return sendJson(res, 200, deliverable)
      }

      const publishMatch = sub.match(/^\/api\/review-projects\/([^/]+)\/deliverables\/([^/]+)\/publish$/)
      if (publishMatch && method === 'POST') {
        const { project, deliverable } = findDeliverable(
          decodeURIComponent(publishMatch[1]),
          decodeURIComponent(publishMatch[2]),
        )
        if (!project || !deliverable) return sendJson(res, 404, { detail: 'Deliverable not found.' })
        const body = await readJson(req)
        const now = new Date().toISOString()
        if (body.simulate_failure) {
          if (deliverable.publishing) {
            deliverable.publishing.last_error = 'Mock YouTube scheduling failed. Deliverable kept in Ready to Upload.'
            deliverable.publishing.updated_at = now
          }
          return sendJson(res, 502, {
            detail: 'Mock YouTube scheduling failed. Deliverable remains in Ready to Upload.',
          })
        }
        const pub = (body.publishing ?? {}) as Record<string, unknown>
        const publishMode = pub.publish_mode === 'immediate' ? 'immediate' : 'scheduled'
        deliverable.publishing = {
          title: typeof pub.title === 'string' && pub.title.trim() ? pub.title.trim() : deliverable.title,
          description: typeof pub.description === 'string' ? pub.description : '',
          tags: Array.isArray(pub.tags) ? pub.tags.map(String).filter(Boolean) : [],
          category: typeof pub.category === 'string' ? pub.category : 'Gaming',
          playlist: typeof pub.playlist === 'string' ? pub.playlist : '',
          thumbnail_source:
            pub.thumbnail_source === 'manual'
              ? 'manual'
              : pub.thumbnail_source === 'ai_pending'
                ? 'ai_pending'
                : 'none',
          thumbnail_data_url:
            typeof pub.thumbnail_data_url === 'string' ? pub.thumbnail_data_url : null,
          thumbnail_filename:
            typeof pub.thumbnail_filename === 'string' ? pub.thumbnail_filename : null,
          visibility:
            pub.visibility === 'public' || pub.visibility === 'unlisted' ? pub.visibility : 'private',
          publish_mode: publishMode,
          scheduled_date: typeof pub.scheduled_date === 'string' ? pub.scheduled_date : null,
          scheduled_time: typeof pub.scheduled_time === 'string' ? pub.scheduled_time : null,
          last_error: null,
          scheduled_calendar_event_id:
            typeof body.calendar_event_id === 'string' ? body.calendar_event_id : null,
          updated_at: now,
          is_mock: true,
        }
        deliverable.lifecycle = publishMode === 'immediate' ? 'published' : 'scheduled'
        deliverable.updated_at = now
        project.updated_at = now
        return sendJson(res, 200, deliverable)
      }

      // Mock Renders & Exports
      if (sub === '/api/renders') {
        if (method === 'GET') {
          return sendJson(res, 200, store.renderJobs)
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const projectId = typeof body.project_id === 'string' ? body.project_id : ''
          const deliverableId = typeof body.deliverable_id === 'string' ? body.deliverable_id : ''
          const { project, deliverable } = findDeliverable(projectId, deliverableId)
          if (!project || !deliverable) return sendJson(res, 404, { detail: 'Deliverable not found.' })
          const now = new Date().toISOString()
          const simulateFail = Boolean(body.simulate_failure)
          const slug = deliverable.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'output'
          const job: MockRenderJob = {
            id: `RND-${nextRenderNum++}`,
            project_id: projectId,
            deliverable_id: deliverableId,
            deliverable_title: deliverable.title,
            deliverable_type: deliverable.type,
            revision_number: deliverable.active_revision_number,
            status: simulateFail ? 'failed' : 'completed',
            progress_pct: simulateFail ? 48 : 100,
            output_filename: simulateFail ? null : `${slug}-r${deliverable.active_revision_number}.mp4`,
            output_duration_seconds: simulateFail ? null : deliverable.target_duration_seconds ?? 180,
            output_size_bytes: simulateFail ? null : deliverable.type === 'short' ? 88_000_000 : 412_000_000,
            output_resolution: simulateFail ? null : deliverable.type === 'short' ? '1080×1920' : '1920×1080',
            error_message: simulateFail ? 'Simulated mock render failure. Review data preserved; retry anytime.' : null,
            created_at: now,
            completed_at: simulateFail ? null : now,
            is_mock: true,
          }
          store.renderJobs.unshift(job)
          deliverable.latest_render_id = job.id
          deliverable.lifecycle = simulateFail ? 'done' : 'ready_to_upload'
          deliverable.updated_at = now
          project.updated_at = now
          return sendJson(res, 201, job)
        }
      }

      const retryMatch = sub.match(/^\/api\/renders\/([^/]+)\/retry$/)
      if (retryMatch && method === 'POST') {
        const renderId = decodeURIComponent(retryMatch[1])
        const job = store.renderJobs.find((j) => j.id === renderId)
        if (!job) return sendJson(res, 404, { detail: 'Render job not found.' })
        const { project, deliverable } = findDeliverable(job.project_id, job.deliverable_id)
        const now = new Date().toISOString()
        const slug = job.deliverable_title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'output'
        job.status = 'completed'
        job.progress_pct = 100
        job.error_message = null
        job.output_filename = `${slug}-r${job.revision_number}-retry.mp4`
        job.output_duration_seconds = deliverable?.target_duration_seconds ?? 180
        job.output_size_bytes = job.deliverable_type === 'short' ? 86_000_000 : 398_000_000
        job.output_resolution = job.deliverable_type === 'short' ? '1080×1920' : '1920×1080'
        job.completed_at = now
        if (deliverable && project) {
          deliverable.latest_render_id = job.id
          deliverable.lifecycle = 'ready_to_upload'
          deliverable.updated_at = now
          project.updated_at = now
        }
        return sendJson(res, 200, job)
      }

      if (sub === '/channel-assets' && method === 'GET') {
        const limitRaw = getQueryParam(queryString, 'limit')
        const offsetRaw = getQueryParam(queryString, 'offset')
        const limit = limitRaw ? Math.min(200, Math.max(1, Number(limitRaw))) : 50
        const offset = offsetRaw ? Math.max(0, Number(offsetRaw)) : 0
        return sendJson(res, 200, {
          items: [],
          total: 0,
          limit,
          offset,
        })
      }

      return sendJson(res, 404, { detail: `Mock GameCut route not found: ${method} ${sub}` })
    }

    // Mock YouTube Analytics routes — never fabricate live Google API data.
    if (pathname.startsWith('/api/analytics/youtube')) {
      const missingPrerequisites = [
        'YOUTUBE_OAUTH_CLIENT_ID',
        'YOUTUBE_OAUTH_CLIENT_SECRET',
        'YOUTUBE_CHANNELS_JSON (at least one channel with a refresh_token)',
      ]
      if (pathname === '/api/analytics/youtube/status' && method === 'GET') {
        return sendJson(res, 200, {
          configured: false,
          credentials_configured: false,
          channels_configured: 0,
          cache_ttl_seconds: 7200,
          missing_prerequisites: missingPrerequisites,
        })
      }
      if (pathname === '/api/analytics/youtube/channels' && method === 'GET') {
        return sendJson(res, 200, [])
      }
      if (pathname === '/api/analytics/youtube' && method === 'GET') {
        const scopeParam = getQueryParam(queryString, 'scope') ?? 'all'
        const periodParam = Number(getQueryParam(queryString, 'period_days') ?? 56)
        return sendJson(res, 200, {
          configured: false,
          scope: scopeParam,
          period_days: Number.isFinite(periodParam) && periodParam > 0 ? periodParam : 56,
          cache_ttl_seconds: 7200,
          cache_status: 'unavailable',
          is_stale: false,
          last_fetched_at: null,
          missing_prerequisites: missingPrerequisites,
          channels: [],
          error_code: 'not_configured',
          error_message:
            'YouTube OAuth credentials and channel configuration are required before live analytics can be fetched.',
        })
      }
      if (pathname === '/api/analytics/youtube/refresh' && method === 'POST') {
        const body = await readJson(req)
        const scopeParam = typeof body.scope === 'string' ? body.scope : 'all'
        const periodParam = Number(body.period_days ?? 56)
        return sendJson(res, 200, {
          configured: false,
          scope: scopeParam,
          period_days: Number.isFinite(periodParam) && periodParam > 0 ? periodParam : 56,
          cache_ttl_seconds: 7200,
          cache_status: 'unavailable',
          is_stale: false,
          last_fetched_at: null,
          missing_prerequisites: missingPrerequisites,
          channels: [],
          error_code: 'not_configured',
          error_message:
            'YouTube OAuth credentials and channel configuration are required before live analytics can be fetched.',
        })
      }
      const snapMatch = pathname.match(/^\/api\/analytics\/youtube\/channels\/([^/]+)\/snapshots$/)
      if (snapMatch && method === 'GET') {
        const key = decodeURIComponent(snapMatch[1])
        return sendJson(res, 404, {
          code: 'not_found',
          detail: `YouTube channel '${key}' not found.`,
        })
      }
      if (pathname === '/api/analytics/youtube/videos' && method === 'GET') {
        const scopeParam = getQueryParam(queryString, 'scope') ?? 'all'
        const channelKeyParam = getQueryParam(queryString, 'channel_key') ?? null
        const periodParam = Number(getQueryParam(queryString, 'period_days') ?? 28)
        const limitParam = Math.min(100, Math.max(1, Number(getQueryParam(queryString, 'limit') ?? 25)))
        const offsetParam = Math.max(0, Number(getQueryParam(queryString, 'offset') ?? 0))
        return sendJson(res, 200, {
          items: [],
          total: 0,
          limit: Number.isFinite(limitParam) ? limitParam : 25,
          offset: Number.isFinite(offsetParam) ? offsetParam : 0,
          period_days: Number.isFinite(periodParam) && periodParam > 0 ? periodParam : 28,
          cache_ttl_seconds: 7200,
          scope: scopeParam,
          channel_key: channelKeyParam,
        })
      }
      if (pathname === '/api/analytics/youtube/videos/refresh' && method === 'POST') {
        const body = await readJson(req)
        const periodParam = Number(body.period_days ?? 28)
        return sendJson(res, 200, {
          period_days: Number.isFinite(periodParam) && periodParam > 0 ? periodParam : 28,
          requested_count: 0,
          refreshed_count: 0,
          stale_count: 0,
          unavailable_count: 0,
          items: [],
        })
      }
      const videoSnapMatch = pathname.match(/^\/api\/analytics\/youtube\/videos\/([^/]+)\/snapshots$/)
      if (videoSnapMatch && method === 'GET') {
        const videoId = decodeURIComponent(videoSnapMatch[1])
        return sendJson(res, 404, {
          code: 'not_found',
          detail: `YouTube video '${videoId}' not found.`,
        })
      }
      const videoRefreshMatch = pathname.match(/^\/api\/analytics\/youtube\/videos\/([^/]+)\/refresh$/)
      if (videoRefreshMatch && method === 'POST') {
        const videoId = decodeURIComponent(videoRefreshMatch[1])
        return sendJson(res, 404, {
          code: 'not_found',
          detail: `Tracked YouTube video '${videoId}' not found.`,
        })
      }
      const singleVideoMatch = pathname.match(/^\/api\/analytics\/youtube\/videos\/([^/]+)$/)
      if (singleVideoMatch && method === 'GET') {
        const videoId = decodeURIComponent(singleVideoMatch[1])
        return sendJson(res, 404, {
          code: 'not_found',
          detail: `Tracked YouTube video '${videoId}' not found.`,
        })
      }
      return sendJson(res, 404, { detail: `Mock analytics route not found: ${method} ${pathname}` })
    }

    if (pathname.startsWith('/api/codeacademy/')) {
      const sub = pathname.slice('/api/codeacademy'.length)
      const paginate = <T,>(items: T[]) => {
        const limitRaw = getQueryParam(queryString, 'limit')
        const offsetRaw = getQueryParam(queryString, 'offset')
        const limit = limitRaw ? Math.min(200, Math.max(1, Number(limitRaw))) : 50
        const offset = offsetRaw ? Math.max(0, Number(offsetRaw)) : 0
        return {
          items: items.slice(offset, offset + limit),
          total: items.length,
          limit,
          offset,
        }
      }

      const removeRunsForContentIds = (ids: Set<number>) => {
        const removedRunIds = new Set(
          store.runs.filter((r) => ids.has(r.content_piece_id)).map((r) => r.id),
        )
        const removedWorkflowIds = new Set(
          store.workflows
            .filter((w) => removedRunIds.has(w.production_run_id))
            .map((w) => w.id),
        )
        for (let i = store.runs.length - 1; i >= 0; i--) {
          if (ids.has(store.runs[i].content_piece_id)) store.runs.splice(i, 1)
        }
        for (let i = store.workflows.length - 1; i >= 0; i--) {
          if (removedRunIds.has(store.workflows[i].production_run_id)) store.workflows.splice(i, 1)
        }
        for (let i = store.workflowActivityEvents.length - 1; i >= 0; i--) {
          if (removedWorkflowIds.has(store.workflowActivityEvents[i].workflow_instance_id)) {
            store.workflowActivityEvents.splice(i, 1)
          }
        }
      }

      if (sub === '/topics') {
        if (method === 'GET') {
          const statusFilter = getQueryParam(queryString, 'status')
          const searchFilter = getQueryParam(queryString, 'search')?.trim().toLowerCase()
          const filtered = store.topics.filter((t) => {
            if (statusFilter && t.status !== statusFilter) return false
            if (
              searchFilter &&
              !`${t.title} ${t.description ?? ''}`.toLowerCase().includes(searchFilter)
            ) {
              return false
            }
            return true
          })
          return sendJson(res, 200, paginate(filtered))
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          if (!title) {
            return sendJson(res, 422, {
              detail: [{ loc: ['body', 'title'], msg: 'Field required', type: 'missing' }],
            })
          }
          const now = new Date().toISOString()
          const description =
            typeof body.description === 'string' ? body.description.trim() || null : null
          const topic: Topic = {
            id: nextTopicId++,
            title,
            description,
            status: typeof body.status === 'string' && body.status.trim() ? body.status.trim() : 'active',
            created_at: now,
            updated_at: now,
          }
          store.topics.push(topic)
          return sendJson(res, 201, topic)
        }
      }

      const topicMatch = sub.match(/^\/topics\/(\d+)$/)
      if (topicMatch) {
        const id = Number(topicMatch[1])
        const idx = store.topics.findIndex((t) => t.id === id)
        if (idx === -1) return sendJson(res, 404, { code: 'not_found', detail: 'Topic not found' })
        if (method === 'GET') return sendJson(res, 200, store.topics[idx])
        if (method === 'PATCH') {
          const body = await readJson(req)
          if (typeof body.title === 'string' && body.title.trim()) {
            store.topics[idx].title = body.title.trim()
          }
          if ('description' in body) {
            store.topics[idx].description =
              typeof body.description === 'string' ? body.description.trim() || null : null
          }
          if (typeof body.status === 'string' && body.status.trim()) {
            store.topics[idx].status = body.status.trim()
          }
          store.topics[idx].updated_at = new Date().toISOString()
          return sendJson(res, 200, store.topics[idx])
        }
        if (method === 'DELETE') {
          store.topics.splice(idx, 1)
          const removedContentIds = new Set(
            store.content.filter((c) => c.topic_id === id).map((c) => c.id),
          )
          for (let i = store.content.length - 1; i >= 0; i--) {
            if (store.content[i].topic_id === id) store.content.splice(i, 1)
          }
          removeRunsForContentIds(removedContentIds)
          return sendJson(res, 204)
        }
      }

      if (sub === '/content-pieces') {
        if (method === 'GET') {
          const topicIdParam = getQueryParam(queryString, 'topic_id')
          const statusFilter = getQueryParam(queryString, 'status')
          const typeFilter = getQueryParam(queryString, 'content_type')
          const searchFilter = getQueryParam(queryString, 'search')?.trim().toLowerCase()
          const filtered = store.content.filter((c) => {
            if (topicIdParam && c.topic_id !== Number(topicIdParam)) return false
            if (statusFilter && c.status !== statusFilter) return false
            if (typeFilter && c.content_type !== typeFilter) return false
            if (
              searchFilter &&
              !`${c.title} ${c.description ?? ''}`.toLowerCase().includes(searchFilter)
            ) {
              return false
            }
            return true
          })
          return sendJson(res, 200, paginate(filtered))
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          const topicId = Number(body.topic_id)
          if (!title || !Number.isFinite(topicId) || topicId < 1) {
            return sendJson(res, 422, {
              detail: [{ loc: ['body', 'title'], msg: 'Title and valid topic_id are required', type: 'value_error' }],
            })
          }
          if (!store.topics.some((t) => t.id === topicId)) {
            return sendJson(res, 404, { code: 'not_found', detail: 'Topic not found' })
          }
          const now = new Date().toISOString()
          const item: Content = {
            id: nextContentId++,
            topic_id: topicId,
            title,
            description:
              typeof body.description === 'string' ? body.description.trim() || null : null,
            content_type: typeof body.content_type === 'string' ? body.content_type : 'long_form',
            target_duration_seconds:
              body.target_duration_seconds !== null &&
              body.target_duration_seconds !== undefined &&
              body.target_duration_seconds !== ''
                ? Number(body.target_duration_seconds)
                : null,
            status: typeof body.status === 'string' ? body.status : 'idea',
            created_at: now,
            updated_at: now,
          }
          store.content.push(item)
          return sendJson(res, 201, item)
        }
      }

      const contentMatch = sub.match(/^\/content-pieces\/(\d+)$/)
      if (contentMatch) {
        const id = Number(contentMatch[1])
        const idx = store.content.findIndex((c) => c.id === id)
        if (idx === -1) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Content piece not found' })
        }
        const item = store.content[idx]
        if (method === 'GET') return sendJson(res, 200, item)
        if (method === 'PATCH') {
          const body = await readJson(req)
          if (typeof body.title === 'string' && body.title.trim()) item.title = body.title.trim()
          if (body.topic_id !== undefined) {
            const nextTopicIdValue = Number(body.topic_id)
            if (!Number.isFinite(nextTopicIdValue) || nextTopicIdValue < 1) {
              return sendJson(res, 422, {
                detail: [{ loc: ['body', 'topic_id'], msg: 'Valid topic_id is required', type: 'value_error' }],
              })
            }
            if (!store.topics.some((t) => t.id === nextTopicIdValue)) {
              return sendJson(res, 404, { code: 'not_found', detail: 'Topic not found' })
            }
            item.topic_id = nextTopicIdValue
          }
          if ('description' in body) {
            item.description =
              typeof body.description === 'string' ? body.description.trim() || null : null
          }
          if (typeof body.content_type === 'string') item.content_type = body.content_type
          if ('target_duration_seconds' in body) {
            item.target_duration_seconds =
              body.target_duration_seconds !== null &&
              body.target_duration_seconds !== undefined &&
              body.target_duration_seconds !== ''
                ? Number(body.target_duration_seconds)
                : null
          }
          if (typeof body.status === 'string') item.status = body.status
          item.updated_at = new Date().toISOString()
          return sendJson(res, 200, item)
        }
        if (method === 'DELETE') {
          store.content.splice(idx, 1)
          removeRunsForContentIds(new Set([id]))
          return sendJson(res, 204)
        }
      }

      const nestedRunsMatch = sub.match(/^\/content-pieces\/(\d+)\/production-runs$/)
      if (nestedRunsMatch) {
        const pieceId = Number(nestedRunsMatch[1])
        const piece = store.content.find((c) => c.id === pieceId)
        if (!piece) {
          return sendJson(res, 404, { code: 'not_found', detail: 'Content piece not found' })
        }
        if (method === 'GET') {
          const statusFilter = getQueryParam(queryString, 'status')
          const filtered = store.runs.filter(
            (r) => r.content_piece_id === pieceId && (!statusFilter || r.status === statusFilter),
          )
          return sendJson(res, 200, paginate(filtered))
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const existing = store.runs.filter((r) => r.content_piece_id === pieceId)
          const now = new Date().toISOString()
          const nextNum = existing.reduce((max, r) => Math.max(max, r.run_number), 0) + 1
          const runNumber =
            typeof body.run_number === 'number' && body.run_number >= 1 ? body.run_number : nextNum
          if (existing.some((r) => r.run_number === runNumber)) {
            return sendJson(res, 409, {
              code: 'conflict',
              detail: `Production run #${runNumber} already exists for content piece ${pieceId}.`,
            })
          }
          const startedAt = typeof body.started_at === 'string' ? body.started_at : null
          const completedAt = typeof body.completed_at === 'string' ? body.completed_at : null
          if (startedAt && completedAt && new Date(completedAt).getTime() < new Date(startedAt).getTime()) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: 'completed_at cannot be earlier than started_at.',
            })
          }
          const run: ProductionRun = {
            id: nextRunId++,
            content_piece_id: pieceId,
            run_number: runNumber,
            status: typeof body.status === 'string' && body.status.trim() ? body.status.trim() : 'pending',
            notes: typeof body.notes === 'string' ? body.notes.trim() || null : null,
            started_at: startedAt,
            completed_at: completedAt,
            created_at: now,
          }
          store.runs.push(run)
          return sendJson(res, 201, run)
        }
      }

      const runMatch = sub.match(/^\/production-runs\/(\d+)$/)
      if (runMatch) {
        const runId = Number(runMatch[1])
        const run = store.runs.find((r) => r.id === runId)
        if (!run) return sendJson(res, 404, { code: 'not_found', detail: 'Production run not found' })
        if (method === 'GET') return sendJson(res, 200, run)
        if (method === 'PATCH') {
          const body = await readJson(req)
          const nextStarted =
            'started_at' in body
              ? typeof body.started_at === 'string'
                ? body.started_at
                : null
              : run.started_at
          const nextCompleted =
            'completed_at' in body
              ? typeof body.completed_at === 'string'
                ? body.completed_at
                : null
              : run.completed_at
          if (
            nextStarted &&
            nextCompleted &&
            new Date(nextCompleted).getTime() < new Date(nextStarted).getTime()
          ) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: 'completed_at cannot be earlier than started_at.',
            })
          }
          if (typeof body.status === 'string' && body.status.trim()) run.status = body.status.trim()
          if ('notes' in body) {
            run.notes = typeof body.notes === 'string' ? body.notes.trim() || null : null
          }
          if ('started_at' in body) run.started_at = nextStarted
          if ('completed_at' in body) run.completed_at = nextCompleted
          return sendJson(res, 200, run)
        }
      }

      if (sub === '/workflow-templates' && method === 'GET') {
        const contentType = getQueryParam(queryString, 'content_type')
        const isActiveParam = getQueryParam(queryString, 'is_active')
        const filtered = store.workflowTemplates.filter((tpl) => {
          if (contentType && tpl.content_type !== contentType) return false
          if (isActiveParam === 'true' && !tpl.is_active) return false
          if (isActiveParam === 'false' && tpl.is_active) return false
          return true
        })
        return sendJson(res, 200, paginate(filtered))
      }

      const runWorkflowMatch = sub.match(/^\/production-runs\/(\d+)\/workflow$/)
      if (runWorkflowMatch) {
        const runId = Number(runWorkflowMatch[1])
        const run = store.runs.find((r) => r.id === runId)
        if (!run) return sendJson(res, 404, { code: 'not_found', detail: 'Production run not found' })
        const existing = store.workflows.find((w) => w.production_run_id === runId)
        if (method === 'GET') {
          if (!existing) {
            return sendJson(res, 404, {
              code: 'not_found',
              detail: `No workflow instance found for production run ${runId}.`,
            })
          }
          return sendJson(res, 200, existing)
        }
        if (method === 'POST') {
          if (existing) {
            return sendJson(res, 409, {
              code: 'conflict',
              detail: `Production run ${runId} already has workflow instance ${existing.id}.`,
            })
          }
          const body = await readJson(req)
          const templateId = Number(body.template_id)
          const tpl = store.workflowTemplates.find((t) => t.id === templateId)
          if (!tpl) {
            return sendJson(res, 404, { code: 'not_found', detail: `Workflow template ${templateId} not found.` })
          }
          const now = new Date().toISOString()
          const workflowId = nextWorkflowId++
          const stageIdMap = new Map<number, number>()
          const stageInstances: MockStageInstance[] = tpl.stages
            .slice()
            .sort((a, b) => a.position - b.position || a.id - b.id)
            .map((stage) => {
              const instanceId = nextStageId++
              stageIdMap.set(stage.id, instanceId)
              return {
                id: instanceId,
                workflow_instance_id: workflowId,
                stage_key: stage.key,
                name: stage.name,
                description: stage.description,
                position: stage.position,
                execution_type: stage.execution_type,
                completion_criteria: stage.completion_criteria,
                is_required: stage.is_required,
                requires_approval: stage.requires_approval,
                status: 'pending',
                notes: null,
                created_at: now,
                updated_at: now,
                depends_on_stage_instance_ids: stage.depends_on_stage_ids
                  .map((depId) => stageIdMap.get(depId))
                  .filter((id): id is number => id !== undefined),
              }
            })
          const workflow: MockWorkflowInstance = {
            id: workflowId,
            production_run_id: runId,
            template_id: tpl.id,
            template_name: tpl.name,
            template_version: tpl.version,
            status: 'pending',
            created_at: now,
            updated_at: now,
            stage_instances: stageInstances,
          }
          store.workflows.push(workflow)
          store.workflowActivityEvents.push({
            id: nextWorkflowActivityId++,
            workflow_instance_id: workflow.id,
            stage_instance_id: null,
            event_type: 'workflow_created',
            actor_type: 'system',
            actor_name: null,
            message: `Workflow created from template '${tpl.name}' (version ${tpl.version}) with ${stageInstances.length} stage(s).`,
            created_at: now,
          })
          return sendJson(res, 201, workflow)
        }
      }

      const stagePatchMatch = sub.match(/^\/workflows\/(\d+)\/stages\/(\d+)$/)
      if (stagePatchMatch && method === 'PATCH') {
        const workflowId = Number(stagePatchMatch[1])
        const stageId = Number(stagePatchMatch[2])
        const workflow = store.workflows.find((w) => w.id === workflowId)
        if (!workflow) {
          return sendJson(res, 404, { code: 'not_found', detail: `Workflow instance ${workflowId} not found.` })
        }
        const stage = workflow.stage_instances.find((s) => s.id === stageId)
        if (!stage) {
          return sendJson(res, 404, {
            code: 'not_found',
            detail: `Stage instance ${stageId} not found in workflow ${workflowId}.`,
          })
        }
        const body = await readJson(req)
        const transitions: Record<string, string[]> = {
          pending: ['in_progress', 'skipped'],
          in_progress: ['awaiting_approval', 'completed', 'failed', 'skipped'],
          awaiting_approval: ['completed', 'in_progress', 'failed'],
          failed: ['in_progress', 'skipped'],
          skipped: ['pending', 'in_progress'],
          completed: ['in_progress'],
        }
        const previousStatus = stage.status
        const previousNotes = stage.notes
        let statusChanged = false
        let nextStatus: MockStageInstance['status'] = previousStatus
        if ('status' in body && body.status !== undefined) {
          const candidateStatus = String(body.status) as MockStageInstance['status']
          nextStatus = candidateStatus
          if (nextStatus !== stage.status) {
            if (!(transitions[stage.status] ?? []).includes(nextStatus)) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Invalid stage status transition from '${stage.status}' to '${nextStatus}'.`,
              })
            }
            if (nextStatus === 'skipped' && stage.is_required) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Required stage '${stage.stage_key}' cannot be skipped.`,
              })
            }
            if (nextStatus === 'awaiting_approval' && !stage.requires_approval) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Stage '${stage.stage_key}' does not require approval and cannot enter 'awaiting_approval'.`,
              })
            }
            if (nextStatus === 'completed') {
              if (stage.requires_approval && stage.status !== 'awaiting_approval') {
                return sendJson(res, 422, {
                  code: 'validation_error',
                  detail: `Stage '${stage.stage_key}' requires approval and must transition through 'awaiting_approval' before completion.`,
                })
              }
              const incomplete = stage.depends_on_stage_instance_ids
                .map((depId) => workflow.stage_instances.find((s) => s.id === depId))
                .filter((dep): dep is MockStageInstance => dep !== undefined && dep.status !== 'completed')
                .map((dep) => dep.stage_key)
              if (incomplete.length > 0) {
                return sendJson(res, 422, {
                  code: 'validation_error',
                  detail: `Cannot complete stage '${stage.stage_key}' while prerequisite stage(s) are incomplete: ${incomplete.join(', ')}.`,
                })
              }
            }
            stage.status = nextStatus as MockStageInstance['status']
            statusChanged = true
          }
        }
        let notesChanged = false
        if ('notes' in body) {
          const normalizedNotes = typeof body.notes === 'string' ? body.notes.trim() || null : null
          if (normalizedNotes !== previousNotes) {
            stage.notes = normalizedNotes
            notesChanged = true
          }
        }
        if (statusChanged || notesChanged) {
          const now = new Date().toISOString()
          stage.updated_at = now
          workflow.updated_at = now
          const eventType = statusChanged
            ? nextStatus === 'awaiting_approval'
              ? 'stage_approval_requested'
              : nextStatus === 'completed'
                ? 'stage_completed'
                : nextStatus === 'failed'
                  ? 'stage_failed'
                  : nextStatus === 'skipped'
                    ? 'stage_skipped'
                    : 'stage_status_changed'
            : 'stage_notes_updated'
          let defaultMsg = statusChanged
            ? `Stage '${stage.stage_key}' status changed from '${previousStatus}' to '${nextStatus}'.`
            : `Notes updated for stage '${stage.stage_key}'.`
          if (statusChanged && notesChanged) defaultMsg += ' Notes updated.'
          store.workflowActivityEvents.push({
            id: nextWorkflowActivityId++,
            workflow_instance_id: workflow.id,
            stage_instance_id: stage.id,
            event_type: eventType,
            actor_type:
              body.actor_type === 'ai' || body.actor_type === 'system' ? body.actor_type : 'human',
            actor_name: typeof body.actor_name === 'string' ? body.actor_name : null,
            message:
              typeof body.message === 'string' && body.message.trim()
                ? body.message.trim()
                : defaultMsg,
            created_at: now,
          })
        }
        return sendJson(res, 200, stage)
      }

      const workflowActivityMatch = sub.match(/^\/workflows\/(\d+)\/activity$/)
      if (workflowActivityMatch && method === 'GET') {
        const workflowId = Number(workflowActivityMatch[1])
        const workflow = store.workflows.find((w) => w.id === workflowId)
        if (!workflow) {
          return sendJson(res, 404, { code: 'not_found', detail: `Workflow instance ${workflowId} not found.` })
        }
        const events = store.workflowActivityEvents
          .filter((ev) => ev.workflow_instance_id === workflowId)
          .slice()
          .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)
        return sendJson(res, 200, paginate(events))
      }

      return sendJson(res, 404, { code: 'not_found', detail: `Mock CodeAcademy route not found: ${method} ${sub}` })
    }

    // Unified Pipeline orchestration routes: /api/pipeline/*
    if (pathname.startsWith('/api/pipeline/')) {
      const sub = pathname.slice('/api/pipeline'.length)

      const contentTypeToDeliverable = (contentType: string): { type: 'full_video' | 'short'; ratio: '16:9' | '9:16' } => {
        if (contentType === 'short') return { type: 'short', ratio: '9:16' }
        return { type: 'full_video', ratio: '16:9' }
      }

      const computeMockRollup = (stages: MockStageInstance[]): string => {
        if (stages.length === 0) return 'pending'
        const statuses = new Set(stages.map((s) => s.status))
        if (statuses.has('failed')) return 'failed'
        if (statuses.has('in_progress') || statuses.has('awaiting_approval')) return 'in_progress'
        const required = stages.filter((s) => s.is_required)
        const target = required.length > 0 ? required : stages
        const optional = stages.filter((s) => !s.is_required)
        if (
          target.every((s) => s.status === 'completed') &&
          optional.every((s) => s.status === 'completed' || s.status === 'skipped')
        ) {
          return 'completed'
        }
        if (statuses.has('completed') || statuses.has('skipped')) return 'in_progress'
        return 'pending'
      }

      const isValidHttpUrl = (value: string): boolean => {
        const trimmed = value.trim()
        return /^https?:\/\/[^\s/?#]+(?:[/?#][^\s]*)?$/i.test(trimmed)
      }

      const evaluateMockPublishBlockers = (params: {
        workflow: MockWorkflowInstance | null
        deliverable: MockCoreDeliverable | null
        review: MockVisionReview | null
        excludeStageId?: number
      }): string[] => {
        const blockers: string[] = []
        if (!params.deliverable) {
          blockers.push('No GameCut deliverable is linked to this production run.')
        }
        if (params.review) {
          const edits = store.visionReviewProposedEdits.filter((e) => e.review_id === params.review!.id)
          const summary = computeReviewEditSummary(edits)
          if (summary.pending > 0) {
            blockers.push(`Vision Review ${params.review.id} has ${summary.pending} pending edit(s).`)
          }
          if (!['approved', 'rendering', 'rendered'].includes(params.review.lifecycle_status)) {
            blockers.push(
              `Vision Review ${params.review.id} is in status '${params.review.lifecycle_status}' and must be approved before publishing.`,
            )
          }
        }
        if (params.workflow) {
          const unapproved = params.workflow.stage_instances
            .filter(
              (s) =>
                s.requires_approval &&
                s.is_required &&
                s.status !== 'completed' &&
                (params.excludeStageId === undefined || s.id !== params.excludeStageId),
            )
            .map((s) => s.stage_key)
            .sort()
          if (unapproved.length > 0) {
            blockers.push(`Required approval stage(s) not completed: ${unapproved.join(', ')}.`)
          }
        }
        return blockers
      }

      const syncMockWorkflowAndRun = (run: ProductionRun, workflow: MockWorkflowInstance) => {
        const rollup = computeMockRollup(workflow.stage_instances)
        workflow.status = rollup
        if (run.status === 'paused' || run.status === 'cancelled') return rollup
        const now = new Date().toISOString()
        run.status = rollup
        if (rollup === 'in_progress' && !run.started_at) {
          run.started_at = now
        } else if (rollup === 'completed') {
          if (!run.started_at) run.started_at = now
          if (!run.completed_at) run.completed_at = now
        }
        return rollup
      }

      const buildMockPipelineRunView = (runId: number) => {
        const run = store.runs.find((r) => r.id === runId)
        if (!run) return null
        const piece = store.content.find((c) => c.id === run.content_piece_id)
        if (!piece) return null
        const links = pipelineLinks
          .filter((l) => l.production_run_id === run.id)
          .sort((a, b) => a.id - b.id)
        const primaryLink = links.find((l) => l.role === 'primary') ?? null
        const workflow = store.workflows.find((w) => w.production_run_id === run.id) ?? null
        const project = primaryLink?.gamecut_project_id
          ? store.coreProjects.find((p) => p.id === primaryLink.gamecut_project_id) ?? null
          : null
        const deliverable = primaryLink?.gamecut_deliverable_id
          ? store.coreDeliverables.find((d) => d.id === primaryLink.gamecut_deliverable_id) ?? null
          : null
        let review = primaryLink?.vision_review_id
          ? store.visionReviews.find((r) => r.id === primaryLink.vision_review_id) ?? null
          : null
        if (!review && deliverable) {
          review =
            store.visionReviews
              .filter((r) => r.deliverable_id === deliverable.id)
              .sort((a, b) => b.id - a.id)[0] ?? null
        }
        const calendarEvents = pipelineCalendarEvents
          .filter(
            (ev) =>
              (ev.source_type === 'pipeline_run' && ev.source_id === String(run.id)) ||
              (deliverable && ev.source_type === 'deliverable' && ev.source_id === String(deliverable.id)) ||
              (review && ev.source_type === 'vision_review' && ev.source_id === String(review.id)),
          )
          .sort((a, b) => a.start_at.localeCompare(b.start_at) || a.id - b.id)

        const rollup = workflow ? computeMockRollup(workflow.stage_instances) : run.status
        const blockers = evaluateMockPublishBlockers({ workflow, deliverable, review })
        if (deliverable && deliverable.lifecycle === 'published') {
          blockers.push(`Deliverable ${deliverable.id} is already published.`)
        }
        return {
          content_piece: piece,
          production_run: run,
          workflow,
          workflow_rollup_status: rollup,
          primary_link: primaryLink,
          links,
          project: project ? buildCoreProjectResponse(project) : null,
          deliverable,
          vision_review: review ? serializeMockReviewSummary(review) : null,
          calendar_events: calendarEvents,
          can_publish: blockers.length === 0,
          publish_blockers: blockers,
        }
      }

      const initiateMatch = sub.match(/^\/content-pieces\/(\d+)\/initiate$/)
      if (initiateMatch && method === 'POST') {
        const contentPieceId = Number(initiateMatch[1])
        const piece = store.content.find((c) => c.id === contentPieceId)
        if (!piece) {
          return sendJson(res, 404, { code: 'not_found', detail: `Content piece ${contentPieceId} not found.` })
        }
        const body = await readJson(req)
        const requestedRunId = body.production_run_id != null ? Number(body.production_run_id) : null
        const requestedRunNumber = body.run_number != null ? Number(body.run_number) : null
        const requestedTemplateId = body.template_id != null ? Number(body.template_id) : null

        let run: ProductionRun | undefined
        if (requestedRunId !== null) {
          run = store.runs.find((r) => r.id === requestedRunId)
          if (!run) {
            return sendJson(res, 404, { code: 'not_found', detail: `Production run ${requestedRunId} not found.` })
          }
          if (run.content_piece_id !== piece.id) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Production run ${run.id} does not belong to content piece ${piece.id}.`,
            })
          }
          if (requestedRunNumber !== null && run.run_number !== requestedRunNumber) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Production run ${run.id} has run_number ${run.run_number}, expected ${requestedRunNumber}.`,
            })
          }
        } else if (requestedRunNumber !== null) {
          run = store.runs.find(
            (r) => r.content_piece_id === piece.id && r.run_number === requestedRunNumber,
          )
        }

        const existingPrimary = run
          ? pipelineLinks.find((l) => l.production_run_id === run!.id && l.role === 'primary')
          : undefined
        const existingWorkflow = run
          ? store.workflows.find((w) => w.production_run_id === run!.id)
          : undefined

        if (
          run &&
          existingPrimary &&
          existingWorkflow &&
          existingPrimary.gamecut_project_id !== null &&
          existingPrimary.gamecut_deliverable_id !== null &&
          store.coreProjects.some((p) => p.id === existingPrimary.gamecut_project_id) &&
          store.coreDeliverables.some((d) => d.id === existingPrimary.gamecut_deliverable_id)
        ) {
          return sendJson(res, 200, buildMockPipelineRunView(run.id))
        }

        let tpl: MockWorkflowTemplate | undefined
        if (!existingWorkflow) {
          if (requestedTemplateId !== null) {
            tpl = store.workflowTemplates.find((t) => t.id === requestedTemplateId)
            if (!tpl) {
              return sendJson(res, 404, { code: 'not_found', detail: `Workflow template ${requestedTemplateId} not found.` })
            }
            if (!tpl.is_active) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Workflow template ${requestedTemplateId} is not active.`,
              })
            }
            if (tpl.content_type !== piece.content_type) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Workflow template ${requestedTemplateId} targets content type '${tpl.content_type}', expected '${piece.content_type}'.`,
              })
            }
          } else {
            tpl = store.workflowTemplates.find(
              (t) => t.content_type === piece.content_type && t.is_active,
            )
            if (!tpl) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `No active workflow template found for content type '${piece.content_type}'.`,
              })
            }
          }
        }

        const now = new Date().toISOString()
        if (!run) {
          const maxNum = store.runs
            .filter((r) => r.content_piece_id === piece.id)
            .reduce((max, r) => Math.max(max, r.run_number), 0)
          run = {
            id: nextRunId++,
            content_piece_id: piece.id,
            run_number: requestedRunNumber ?? maxNum + 1,
            status: 'pending',
            notes: typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null,
            started_at: null,
            completed_at: null,
            created_at: now,
          }
          store.runs.push(run)
        }

        let workflow = existingWorkflow
        if (!workflow && tpl) {
          const workflowId = nextWorkflowId++
          const stageIdMap = new Map<number, number>()
          const stageInstances: MockStageInstance[] = tpl.stages
            .slice()
            .sort((a, b) => a.position - b.position || a.id - b.id)
            .map((stage) => {
              const instanceId = nextStageId++
              stageIdMap.set(stage.id, instanceId)
              return {
                id: instanceId,
                workflow_instance_id: workflowId,
                stage_key: stage.key,
                name: stage.name,
                description: stage.description,
                position: stage.position,
                execution_type: stage.execution_type,
                completion_criteria: stage.completion_criteria,
                is_required: stage.is_required,
                requires_approval: stage.requires_approval,
                status: 'pending',
                notes: null,
                created_at: now,
                updated_at: now,
                depends_on_stage_instance_ids: stage.depends_on_stage_ids
                  .map((depId) => stageIdMap.get(depId))
                  .filter((id): id is number => id !== undefined),
              }
            })
          workflow = {
            id: workflowId,
            production_run_id: run.id,
            template_id: tpl.id,
            template_name: tpl.name,
            template_version: tpl.version,
            status: 'pending',
            created_at: now,
            updated_at: now,
            stage_instances: stageInstances,
          }
          store.workflows.push(workflow)
        }

        let project = existingPrimary?.gamecut_project_id
          ? store.coreProjects.find((p) => p.id === existingPrimary.gamecut_project_id)
          : undefined
        if (!project) {
          project = {
            id: nextCoreProjectId++,
            game_id: null,
            name:
              typeof body.project_name === 'string' && body.project_name.trim()
                ? body.project_name.trim()
                : `${piece.title} (Run ${run.run_number})`,
            slug: `ca-cp${piece.id}-r${run.run_number}-run${run.id}`,
            description: piece.description ?? null,
            creative_direction: null,
            editing_preferences: null,
            status: 'draft',
            target_publish_at: typeof body.target_publish_at === 'string' ? body.target_publish_at : null,
            completed_at: null,
            created_at: now,
            updated_at: now,
          }
          store.coreProjects.push(project)
        }

        let deliverable = existingPrimary?.gamecut_deliverable_id
          ? store.coreDeliverables.find((d) => d.id === existingPrimary.gamecut_deliverable_id)
          : undefined
        if (!deliverable) {
          const mapped = contentTypeToDeliverable(piece.content_type)
          deliverable = {
            id: nextCoreDeliverableId++,
            project_id: project.id,
            title:
              typeof body.deliverable_title === 'string' && body.deliverable_title.trim()
                ? body.deliverable_title.trim()
                : piece.title,
            deliverable_type: mapped.type,
            description: piece.description ?? null,
            editing_instructions: null,
            aspect_ratio: mapped.ratio,
            target_duration_seconds: piece.target_duration_seconds ?? null,
            target_resolution: null,
            lifecycle: 'planned',
            review_done: false,
            platform: 'youtube',
            sort_order: 0,
            scheduled_for: typeof body.target_publish_at === 'string' ? body.target_publish_at : null,
            published_at: null,
            external_video_id: null,
            external_url: null,
            created_at: now,
            updated_at: now,
          }
          store.coreDeliverables.push(deliverable)
        }

        if (!existingPrimary) {
          pipelineLinks.push({
            id: nextPipelineLinkId++,
            content_piece_id: piece.id,
            production_run_id: run.id,
            gamecut_project_id: project.id,
            gamecut_deliverable_id: deliverable.id,
            gamecut_production_id: null,
            vision_review_id: null,
            role: 'primary',
            created_at: now,
            updated_at: now,
          })
        } else {
          existingPrimary.gamecut_project_id = project.id
          existingPrimary.gamecut_deliverable_id = deliverable.id
          existingPrimary.updated_at = now
        }

        if (piece.status === 'idea' || piece.status === 'planned') {
          piece.status = 'in_production'
          piece.updated_at = now
        }

        if (typeof body.schedule_start_at === 'string' && body.schedule_start_at.trim()) {
          pipelineCalendarEvents.push({
            id: nextPipelineCalendarEventId++,
            title: `Production: ${piece.title} (Run ${run.run_number})`,
            description: typeof body.notes === 'string' ? body.notes : null,
            service: 'developerhub',
            event_type: 'production',
            status: 'scheduled',
            start_at: body.schedule_start_at,
            end_at: typeof body.schedule_end_at === 'string' ? body.schedule_end_at : null,
            all_day: Boolean(body.all_day),
            timezone: typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'UTC',
            location: null,
            external_url: null,
            source_type: 'pipeline_run',
            source_id: String(run.id),
            metadata_json: { content_piece_id: piece.id, production_run_id: run.id, run_number: run.run_number },
            created_at: now,
            updated_at: now,
          })
        }

        if (typeof body.target_publish_at === 'string' && body.target_publish_at.trim()) {
          pipelineCalendarEvents.push({
            id: nextPipelineCalendarEventId++,
            title: `Publish: ${piece.title} (Run ${run.run_number})`,
            description: typeof body.notes === 'string' ? body.notes : null,
            service: 'developerhub',
            event_type: 'publishing',
            status: 'scheduled',
            start_at: body.target_publish_at,
            end_at: null,
            all_day: Boolean(body.all_day),
            timezone: typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'UTC',
            location: null,
            external_url: null,
            source_type: 'pipeline_run',
            source_id: String(run.id),
            metadata_json: { content_piece_id: piece.id, production_run_id: run.id, run_number: run.run_number },
            created_at: now,
            updated_at: now,
          })
        }

        if (workflow) {
          store.workflowActivityEvents.push({
            id: nextWorkflowActivityId++,
            workflow_instance_id: workflow.id,
            stage_instance_id: null,
            event_type: 'pipeline_initiated',
            actor_type: body.actor_type === 'ai' || body.actor_type === 'system' ? body.actor_type : 'human',
            actor_name: typeof body.actor_name === 'string' ? body.actor_name : null,
            message: `Initiated production pipeline for content piece ${piece.id} (run ${run.run_number}): project ${project.id}, deliverable ${deliverable.id}.`,
            created_at: now,
          })
        }

        return sendJson(res, 201, buildMockPipelineRunView(run.id))
      }

      const contentViewMatch = sub.match(/^\/content-pieces\/(\d+)$/)
      if (contentViewMatch && method === 'GET') {
        const contentPieceId = Number(contentViewMatch[1])
        const piece = store.content.find((c) => c.id === contentPieceId)
        if (!piece) {
          return sendJson(res, 404, { code: 'not_found', detail: `Content piece ${contentPieceId} not found.` })
        }
        const pieceRuns = store.runs
          .filter((r) => r.content_piece_id === contentPieceId)
          .sort((a, b) => a.run_number - b.run_number || a.id - b.id)
          .map((r) => buildMockPipelineRunView(r.id))
          .filter((v): v is NonNullable<typeof v> => v !== null)
        return sendJson(res, 200, {
          content_piece: piece,
          runs: pieceRuns,
          total_runs: pieceRuns.length,
        })
      }

      const runVisionMatch = sub.match(/^\/runs\/(\d+)\/vision-review$/)
      if (runVisionMatch && method === 'POST') {
        const runId = Number(runVisionMatch[1])
        const run = store.runs.find((r) => r.id === runId)
        if (!run) {
          return sendJson(res, 404, { code: 'not_found', detail: `Production run ${runId} not found.` })
        }
        const piece = store.content.find((c) => c.id === run.content_piece_id)!
        const primary = pipelineLinks.find((l) => l.production_run_id === runId && l.role === 'primary')
        if (!primary || !primary.gamecut_project_id) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: `Production run ${runId} is not linked to a GameCut project.`,
          })
        }
        if (!primary.gamecut_deliverable_id) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: `Production run ${runId} is not linked to a GameCut deliverable.`,
          })
        }
        if (primary.vision_review_id !== null) {
          return sendJson(res, 409, {
            code: 'conflict',
            detail: `Production run ${runId} already has linked Vision Review ${primary.vision_review_id}.`,
          })
        }
        const existingForDeliverable = store.visionReviews.find(
          (r) => r.deliverable_id === primary.gamecut_deliverable_id,
        )
        if (existingForDeliverable) {
          return sendJson(res, 409, {
            code: 'conflict',
            detail: `Deliverable ${primary.gamecut_deliverable_id} already has Vision Review ${existingForDeliverable.id}.`,
          })
        }
        const attached = store.coreProjectRecordingLinks.filter(
          (l) => l.project_id === primary.gamecut_project_id,
        )
        if (attached.length === 0) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: `Project ${primary.gamecut_project_id} has no attached recordings to create a Vision Review.`,
          })
        }
        const body = await readJson(req)
        const attachedIds = new Set(attached.map((l) => l.recording_id))
        let selectedIds: number[]
        if (Array.isArray(body.recording_ids) && body.recording_ids.length > 0) {
          selectedIds = body.recording_ids.map(Number)
          const invalid = selectedIds.filter((id) => !attachedIds.has(id))
          if (invalid.length > 0) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Recording(s) not attached to project ${primary.gamecut_project_id}: ${invalid.join(', ')}.`,
            })
          }
        } else {
          selectedIds = attached.map((l) => l.recording_id)
        }
        const recValidation = validateMockReviewRecordingIds(selectedIds)
        if (recValidation.status) {
          return sendJson(res, recValidation.status, {
            code: recValidation.status === 404 ? 'not_found' : 'validation_error',
            detail: recValidation.detail,
          })
        }

        const now = new Date().toISOString()
        const aiEnabled = Boolean(body.ai_review_enabled)
        const review: MockVisionReview = {
          id: nextVisionReviewId++,
          name:
            typeof body.name === 'string' && body.name.trim()
              ? body.name.trim()
              : `${piece.title} — Run ${run.run_number} Review`,
          instructions:
            typeof body.instructions === 'string' && body.instructions.trim()
              ? body.instructions.trim()
              : null,
          ai_review_enabled: aiEnabled,
          ai_analysis_status: aiEnabled ? 'queued' : 'disabled',
          ai_analysis_error: null,
          lifecycle_status: aiEnabled ? 'queued_for_ai' : 'manual_review',
          project_id: primary.gamecut_project_id,
          deliverable_id: primary.gamecut_deliverable_id,
          production_id: null,
          render_status: 'not_started',
          render_output_path: null,
          scheduled_upload_at:
            typeof body.scheduled_upload_at === 'string' ? body.scheduled_upload_at : null,
          current_revision_number: 0,
          current_revision_sha256: null,
          created_at: now,
          updated_at: now,
        }
        store.visionReviews.push(review)
        selectedIds.forEach((recId, idx) => {
          store.visionReviewRecordings.push({
            id: nextVisionReviewRecLinkId++,
            review_id: review.id,
            recording_id: recId,
            sort_order: idx,
            created_at: now,
          })
        })
        primary.vision_review_id = review.id
        primary.updated_at = now
        const proj = store.coreProjects.find((p) => p.id === primary.gamecut_project_id)
        if (proj && (proj.status === 'draft' || proj.status === 'active')) {
          proj.status = 'in_review'
          proj.updated_at = now
        }
        const deliv = store.coreDeliverables.find((d) => d.id === primary.gamecut_deliverable_id)
        if (deliv && deliv.lifecycle === 'planned') {
          deliv.lifecycle = 'in_review'
          deliv.updated_at = now
        }
        const workflow = store.workflows.find((w) => w.production_run_id === run.id)
        if (workflow) {
          store.workflowActivityEvents.push({
            id: nextWorkflowActivityId++,
            workflow_instance_id: workflow.id,
            stage_instance_id: null,
            event_type: 'vision_review_linked',
            actor_type: body.actor_type === 'ai' || body.actor_type === 'system' ? body.actor_type : 'human',
            actor_name: typeof body.actor_name === 'string' ? body.actor_name : null,
            message: `Created and linked Vision Review ${review.id} ('${review.name}') with ${selectedIds.length} recording(s).`,
            created_at: now,
          })
        }
        return sendJson(res, 201, buildMockPipelineRunView(run.id))
      }

      const runStageMatch = sub.match(/^\/runs\/(\d+)\/stages\/(\d+)$/)
      if (runStageMatch && method === 'PATCH') {
        const runId = Number(runStageMatch[1])
        const stageId = Number(runStageMatch[2])
        const run = store.runs.find((r) => r.id === runId)
        if (!run) {
          return sendJson(res, 404, { code: 'not_found', detail: `Production run ${runId} not found.` })
        }
        const workflow = store.workflows.find((w) => w.production_run_id === runId)
        if (!workflow) {
          return sendJson(res, 404, { code: 'not_found', detail: `No workflow instance found for production run ${runId}.` })
        }
        const stage = workflow.stage_instances.find((s) => s.id === stageId)
        if (!stage) {
          return sendJson(res, 404, { code: 'not_found', detail: `Stage instance ${stageId} not found in workflow ${workflow.id}.` })
        }
        const body = await readJson(req)
        const targetStatus = body.status != null ? String(body.status) as MockStageInstance['status'] : undefined
        if (stage.stage_key === 'publishing' && (targetStatus === 'in_progress' || targetStatus === 'completed')) {
          const primary = pipelineLinks.find((l) => l.production_run_id === runId && l.role === 'primary')
          const deliv = primary?.gamecut_deliverable_id
            ? store.coreDeliverables.find((d) => d.id === primary.gamecut_deliverable_id) ?? null
            : null
          const rev = primary?.vision_review_id
            ? store.visionReviews.find((r) => r.id === primary.vision_review_id) ?? null
            : null
          const blockers = evaluateMockPublishBlockers({
            workflow,
            deliverable: deliv,
            review: rev,
            excludeStageId: stage.id,
          })
          if (blockers.length > 0) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Cannot advance publishing stage: ${blockers.join(' ')}`,
            })
          }
        }
        const transitions: Record<string, string[]> = {
          pending: ['in_progress', 'skipped'],
          in_progress: ['awaiting_approval', 'completed', 'failed', 'skipped'],
          awaiting_approval: ['completed', 'in_progress', 'failed'],
          failed: ['in_progress', 'skipped'],
          skipped: ['pending', 'in_progress'],
          completed: ['in_progress'],
        }
        if (targetStatus !== undefined && targetStatus !== stage.status) {
          if (!(transitions[stage.status] ?? []).includes(targetStatus)) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Invalid stage status transition from '${stage.status}' to '${targetStatus}'.`,
            })
          }
          if (targetStatus === 'skipped' && stage.is_required) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Required stage '${stage.stage_key}' cannot be skipped.`,
            })
          }
          if (targetStatus === 'awaiting_approval' && !stage.requires_approval) {
            return sendJson(res, 422, {
              code: 'validation_error',
              detail: `Stage '${stage.stage_key}' does not require approval and cannot enter 'awaiting_approval'.`,
            })
          }
          if (targetStatus === 'completed') {
            if (stage.requires_approval && stage.status !== 'awaiting_approval') {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Stage '${stage.stage_key}' requires approval and must transition through 'awaiting_approval' before completion.`,
              })
            }
            const incomplete = stage.depends_on_stage_instance_ids
              .map((depId) => workflow.stage_instances.find((s) => s.id === depId))
              .filter((dep): dep is MockStageInstance => dep !== undefined && dep.status !== 'completed')
              .map((dep) => dep.stage_key)
            if (incomplete.length > 0) {
              return sendJson(res, 422, {
                code: 'validation_error',
                detail: `Cannot complete stage '${stage.stage_key}' while prerequisite stage(s) are incomplete: ${incomplete.join(', ')}.`,
              })
            }
          }
          stage.status = targetStatus
          stage.updated_at = new Date().toISOString()
          workflow.updated_at = stage.updated_at
        }
        if ('notes' in body) {
          stage.notes = typeof body.notes === 'string' ? body.notes.trim() || null : null
          stage.updated_at = new Date().toISOString()
        }
        syncMockWorkflowAndRun(run, workflow)
        return sendJson(res, 200, buildMockPipelineRunView(run.id))
      }

      const runPublishMatch = sub.match(/^\/runs\/(\d+)\/publish$/)
      if (runPublishMatch && method === 'POST') {
        const runId = Number(runPublishMatch[1])
        const run = store.runs.find((r) => r.id === runId)
        if (!run) {
          return sendJson(res, 404, { code: 'not_found', detail: `Production run ${runId} not found.` })
        }
        const piece = store.content.find((c) => c.id === run.content_piece_id)!
        const body = await readJson(req)
        const externalUrl = typeof body.external_url === 'string' ? body.external_url.trim() : ''
        const externalVideoId = typeof body.external_video_id === 'string' ? body.external_video_id.trim() : ''
        if (!externalUrl || !isValidHttpUrl(externalUrl)) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'external_url: URL must be a valid http:// or https:// address.',
          })
        }
        if (!externalVideoId) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: 'external_video_id is required.',
          })
        }
        const links = pipelineLinks.filter((l) => l.production_run_id === runId)
        const targetLink =
          body.deliverable_id != null
            ? links.find((l) => l.gamecut_deliverable_id === Number(body.deliverable_id))
            : links.find((l) => l.role === 'primary')
        if (!targetLink || !targetLink.gamecut_deliverable_id) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: `Production run ${runId} is not linked to a GameCut deliverable.`,
          })
        }
        const deliverable = store.coreDeliverables.find((d) => d.id === targetLink.gamecut_deliverable_id)
        if (!deliverable) {
          return sendJson(res, 404, {
            code: 'not_found',
            detail: `Deliverable ${targetLink.gamecut_deliverable_id} not found.`,
          })
        }
        if (deliverable.lifecycle === 'published') {
          return sendJson(res, 409, {
            code: 'conflict',
            detail: `Deliverable ${deliverable.id} is already published.`,
          })
        }
        const workflow = store.workflows.find((w) => w.production_run_id === runId) ?? null
        const review = targetLink.vision_review_id
          ? store.visionReviews.find((r) => r.id === targetLink.vision_review_id) ?? null
          : store.visionReviews.find((r) => r.deliverable_id === deliverable.id) ?? null
        const blockers = evaluateMockPublishBlockers({ workflow, deliverable, review })
        if (blockers.length > 0) {
          return sendJson(res, 422, {
            code: 'validation_error',
            detail: `Publishing is blocked: ${blockers.join(' ')}`,
          })
        }
        const now = new Date().toISOString()
        deliverable.lifecycle = 'published'
        deliverable.review_done = true
        deliverable.external_url = externalUrl
        deliverable.external_video_id = externalVideoId
        deliverable.published_at = typeof body.published_at === 'string' && body.published_at.trim() ? body.published_at : now
        deliverable.updated_at = now
        if (targetLink.role === 'primary') {
          piece.status = 'published'
          piece.updated_at = now
        }
        for (const ev of pipelineCalendarEvents) {
          if (
            ev.event_type === 'publishing' &&
            ev.status === 'scheduled' &&
            ev.source_type === 'pipeline_run' &&
            ev.source_id === String(runId)
          ) {
            ev.status = 'completed'
            ev.external_url = externalUrl
            ev.updated_at = now
          }
        }
        if (workflow) {
          const pubStage = workflow.stage_instances.find((s) => s.stage_key === 'publishing')
          if (pubStage && pubStage.status !== 'completed') {
            if (!pubStage.requires_approval || pubStage.status === 'awaiting_approval') {
              pubStage.status = 'completed'
              pubStage.updated_at = now
            }
          }
          syncMockWorkflowAndRun(run, workflow)
          store.workflowActivityEvents.push({
            id: nextWorkflowActivityId++,
            workflow_instance_id: workflow.id,
            stage_instance_id: null,
            event_type: 'deliverable_published',
            actor_type: body.actor_type === 'ai' || body.actor_type === 'system' ? body.actor_type : 'human',
            actor_name: typeof body.actor_name === 'string' ? body.actor_name : null,
            message: `Recorded publish for deliverable ${deliverable.id} (video '${externalVideoId}', ${externalUrl}).`,
            created_at: now,
          })
        }
        return sendJson(res, 200, buildMockPipelineRunView(run.id))
      }

      const runViewMatch = sub.match(/^\/runs\/(\d+)$/)
      if (runViewMatch && method === 'GET') {
        const view = buildMockPipelineRunView(Number(runViewMatch[1]))
        if (!view) {
          return sendJson(res, 404, { code: 'not_found', detail: `Production run ${runViewMatch[1]} not found.` })
        }
        return sendJson(res, 200, view)
      }

      if (sub === '/publishing/channels' && method === 'GET') {
        return sendJson(res, 200, {
          publishing_enabled: false,
          items: mockPublishingChannels,
          total: mockPublishingChannels.length,
        })
      }

      const readinessMatch = sub.match(/^\/deliverables\/(\d+)\/youtube\/readiness$/)
      if (readinessMatch && method === 'GET') {
        const deliverableId = Number(readinessMatch[1])
        const deliverable = store.coreDeliverables.find((d) => d.id === deliverableId)
        if (!deliverable) {
          return sendJson(res, 404, { code: 'not_found', detail: `Deliverable ${deliverableId} not found.` })
        }
        const link = pipelineLinks.find((l) => l.gamecut_deliverable_id === deliverableId) ?? null
        const workflow =
          link && link.production_run_id !== null
            ? store.workflows.find((w) => w.production_run_id === link.production_run_id) ?? null
            : null
        const review = link?.vision_review_id
          ? store.visionReviews.find((r) => r.id === link.vision_review_id) ?? null
          : store.visionReviews.find((r) => r.deliverable_id === deliverableId) ?? null
        const legacyBlockers = evaluateMockPublishBlockers({ workflow, deliverable, review })
        const activeUpload = mockYouTubeUploads.find(
          (u) =>
            u.deliverable_id === deliverableId &&
            (u.status === 'queued' || u.status === 'uploading' || u.status === 'processing'),
        )
        const blockers = [
          ...legacyBlockers.map((msg) => ({ code: 'pipeline_blocker', message: msg })),
          {
            code: 'publishing_disabled',
            message: 'Mock mode — real YouTube publishing is disabled. Connect the real backend to enqueue uploads.',
          },
        ]
        if (activeUpload) {
          blockers.push({
            code: 'active_upload_exists',
            message: `An active upload (#${String(activeUpload.id)}) already exists for this deliverable.`,
          })
        }
        return sendJson(res, 200, {
          ready: false,
          deliverable_id: deliverableId,
          deliverable_lifecycle: deliverable.lifecycle,
          channel_key: getQueryParam(queryString, 'channel_key') ?? null,
          youtube_channel_id: getQueryParam(queryString, 'youtube_channel_id')
            ? Number(getQueryParam(queryString, 'youtube_channel_id'))
            : null,
          active_upload_id: activeUpload ? Number(activeUpload.id) : null,
          checks: {
            deliverable_upload_ready: deliverable.lifecycle === 'ready_to_upload',
            review_done: Boolean(deliverable.review_done),
            production_ready: deliverable.lifecycle === 'ready_to_upload',
            approvals_complete: legacyBlockers.length === 0,
            publishing_enabled: false,
            channel_valid: false,
            source_valid: false,
            metadata_valid: true,
            no_active_upload: !activeUpload,
          },
          source: null,
          thumbnail: null,
          blockers,
          warnings: [],
        })
      }

      const deliverableUploadsMatch = sub.match(/^\/deliverables\/(\d+)\/youtube\/uploads$/)
      if (deliverableUploadsMatch && method === 'GET') {
        const deliverableId = Number(deliverableUploadsMatch[1])
        const deliverable = store.coreDeliverables.find((d) => d.id === deliverableId)
        if (!deliverable) {
          return sendJson(res, 404, { code: 'not_found', detail: `Deliverable ${deliverableId} not found.` })
        }
        const items = mockYouTubeUploads.filter((u) => u.deliverable_id === deliverableId)
        return sendJson(res, 200, {
          deliverable_id: deliverableId,
          items,
          total: items.length,
          limit: 50,
          offset: 0,
        })
      }
      if (deliverableUploadsMatch && method === 'POST') {
        void nextMockUploadId
        return sendJson(res, 403, {
          code: 'forbidden',
          detail: 'YouTube publishing is disabled in mock mode. Connect the real backend to upload.',
        })
      }

      const singleUploadMatch = sub.match(/^\/youtube\/uploads\/(\d+)$/)
      if (singleUploadMatch && method === 'GET') {
        const uploadId = Number(singleUploadMatch[1])
        const upload = mockYouTubeUploads.find((u) => u.id === uploadId)
        if (!upload) {
          return sendJson(res, 404, { code: 'not_found', detail: `YouTube upload ${uploadId} not found.` })
        }
        return sendJson(res, 200, { ...upload, job_key: null, job_status: null, job_max_attempts: 3, attempts: [] })
      }

      const retryUploadMatch = sub.match(/^\/youtube\/uploads\/(\d+)\/retry$/)
      if (retryUploadMatch && method === 'POST') {
        const uploadId = Number(retryUploadMatch[1])
        const upload = mockYouTubeUploads.find((u) => u.id === uploadId)
        if (!upload) {
          return sendJson(res, 404, { code: 'not_found', detail: `YouTube upload ${uploadId} not found.` })
        }
        return sendJson(res, 403, {
          code: 'forbidden',
          detail: 'YouTube upload retry is disabled in mock mode.',
        })
      }

      const cancelUploadMatch = sub.match(/^\/youtube\/uploads\/(\d+)\/cancel$/)
      if (cancelUploadMatch && method === 'POST') {
        const uploadId = Number(cancelUploadMatch[1])
        const upload = mockYouTubeUploads.find((u) => u.id === uploadId)
        if (!upload) {
          return sendJson(res, 404, { code: 'not_found', detail: `YouTube upload ${uploadId} not found.` })
        }
        return sendJson(res, 403, {
          code: 'forbidden',
          detail: 'YouTube upload cancel is disabled in mock mode.',
        })
      }

      return sendJson(res, 404, { code: 'not_found', detail: `Mock Pipeline route not found: ${method} ${sub}` })
    }

    next()
  }
}

export function createMockApiPlugin(): Plugin {
  const handler = createMockApiHandler()
  const attach = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use(async (rawReq, rawRes, next) => {
      await handler(rawReq as unknown as MockRequest, rawRes as unknown as MockResponse, next)
    })
  }

  return {
    name: 'developerhub-mock-api',
    configureServer: attach,
    configurePreviewServer: attach,
  }
}
