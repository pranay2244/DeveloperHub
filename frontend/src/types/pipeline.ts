import type {
  BackendCalendarEvent,
  BackendDeliverable,
  BackendProductionRun,
  BackendProject,
  BackendWorkflowInstance,
  CodeAcademyActorType,
  CodeAcademyStageStatus,
  ContentPiece,
  YouTubeChannelServiceScope,
} from './domain'
import type { VisionReviewSummary } from './visionReview'

export type PipelineLinkRole = 'primary' | 'derived_short' | 'teaser'

export interface PipelineLink {
  id: number
  content_piece_id: number
  production_run_id: number | null
  gamecut_project_id: number | null
  gamecut_deliverable_id: number | null
  gamecut_production_id: number | null
  vision_review_id: number | null
  role: PipelineLinkRole
  created_at: string
  updated_at: string
}

export interface PipelineRunView {
  content_piece: ContentPiece
  production_run: BackendProductionRun
  workflow: BackendWorkflowInstance | null
  workflow_rollup_status: string
  primary_link: PipelineLink | null
  links: PipelineLink[]
  project: BackendProject | null
  deliverable: BackendDeliverable | null
  vision_review: VisionReviewSummary | null
  calendar_events: BackendCalendarEvent[]
  can_publish: boolean
  publish_blockers: string[]
}

export interface PipelineContentPieceView {
  content_piece: ContentPiece
  runs: PipelineRunView[]
  total_runs: number
}

export interface PipelineInitiateInput {
  production_run_id?: number | null
  run_number?: number | null
  template_id?: number | null
  project_name?: string | null
  deliverable_title?: string | null
  notes?: string | null
  target_publish_at?: string | null
  schedule_start_at?: string | null
  schedule_end_at?: string | null
  all_day?: boolean
  timezone?: string
  actor_type?: CodeAcademyActorType
  actor_name?: string | null
}

export interface PipelineVisionReviewCreateInput {
  name?: string | null
  instructions?: string | null
  ai_review_enabled?: boolean
  recording_ids?: number[] | null
  scheduled_upload_at?: string | null
  actor_type?: CodeAcademyActorType
  actor_name?: string | null
}

export interface PipelineStageUpdateInput {
  status?: CodeAcademyStageStatus
  notes?: string | null
  actor_type?: CodeAcademyActorType
  actor_name?: string | null
  message?: string | null
}

export interface PipelinePublishInput {
  external_url: string
  external_video_id: string
  published_at?: string | null
  deliverable_id?: number | null
  notes?: string | null
  actor_type?: CodeAcademyActorType
  actor_name?: string | null
}

// ---------------------------------------------------------------------------
// YouTube publishing API types (aligned with backend schemas/publishing.py)
// ---------------------------------------------------------------------------

export type YouTubeUploadStatus =
  | 'queued'
  | 'uploading'
  | 'processing'
  | 'uploaded'
  | 'scheduled'
  | 'published'
  | 'failed'
  | 'cancelled'

export type YouTubePrivacyStatus = 'private' | 'unlisted' | 'public'

export type YouTubeThumbnailStatus =
  | 'none'
  | 'pending'
  | 'uploading'
  | 'uploaded'
  | 'failed'
  | 'skipped'

export interface PublishingChannel {
  id: number
  channel_key: string
  label: string
  service_scope: YouTubeChannelServiceScope
  youtube_channel_id: string | null
  channel_title: string | null
  custom_url: string | null
  credentials_ready: boolean
  publishing_enabled: boolean
  allowed_for_publishing: boolean
  unavailable_reason: string | null
}

export interface PublishingChannelListResponse {
  publishing_enabled: boolean
  items: PublishingChannel[]
  total: number
}

export interface PublishingIssue {
  code: string
  message: string
}

export interface PublishingSourceSummary {
  asset_id: number | null
  filename: string
  mime_type: string | null
  size_bytes: number | null
  sha256: string | null
  source_kind: 'channel_asset' | 'production_output'
}

export interface PublishingAssetSummary {
  asset_id: number
  filename: string | null
  mime_type: string | null
  status: string
}

export interface PublishingReadinessChecks {
  deliverable_upload_ready: boolean
  review_done: boolean
  production_ready: boolean
  approvals_complete: boolean
  publishing_enabled: boolean
  channel_valid: boolean
  source_valid: boolean
  metadata_valid: boolean
  no_active_upload: boolean
}

export interface YouTubeUploadReadinessResponse {
  ready: boolean
  deliverable_id: number
  deliverable_lifecycle: string
  channel_key: string | null
  youtube_channel_id: number | null
  active_upload_id: number | null
  checks: PublishingReadinessChecks
  source: PublishingSourceSummary | null
  thumbnail: PublishingAssetSummary | null
  blockers: PublishingIssue[]
  warnings: PublishingIssue[]
}

export interface YouTubeUploadCreateInput {
  youtube_channel_id?: number | null
  channel_key?: string | null
  source_asset_id?: number | null
  thumbnail_asset_id?: number | null
  title: string
  description?: string
  tags?: string[]
  category_id?: string
  privacy_status?: YouTubePrivacyStatus
  self_declared_made_for_kids?: boolean
  publish_at?: string | null
  default_language?: string | null
  idempotency_key?: string | null
  max_attempts?: number
  actor_type?: CodeAcademyActorType
  actor_name?: string | null
}

export interface YouTubeUploadActionInput {
  actor_type?: CodeAcademyActorType
  actor_name?: string | null
  reason?: string | null
}

export interface YouTubeUploadAttemptSummary {
  id: number
  attempt_number: number
  status: string
  error_code: string | null
  error_message: string | null
  duration_ms: number | null
  started_at: string
  finished_at: string | null
}

export interface YouTubeUploadRecord {
  id: number
  upload_key: string
  deliverable_id: number
  production_job_id: number | null
  youtube_channel_id: number
  channel_key: string | null
  source_asset_id: number | null
  thumbnail_asset_id: number | null
  source_filename: string
  source_sha256: string
  source_size_bytes: number
  source_mime_type: string

  title: string
  description: string
  tags: string[]
  category_id: string
  privacy_status: YouTubePrivacyStatus
  self_declared_made_for_kids: boolean
  publish_at: string | null
  default_language: string | null

  status: YouTubeUploadStatus
  bytes_uploaded: number
  total_bytes: number
  progress_pct: number
  last_heartbeat_at: string | null
  has_resumable_session: boolean

  youtube_video_id: string | null
  youtube_url: string | null
  youtube_upload_status: string | null
  youtube_processing_status: string | null
  youtube_privacy_status: string | null
  youtube_rejection_reason: string | null
  youtube_processing_failure_reason: string | null
  youtube_processing_parts_processed: number | null
  youtube_processing_parts_total: number | null
  youtube_published_at: string | null

  thumbnail_status: YouTubeThumbnailStatus
  thumbnail_error_code: string | null
  thumbnail_error_message: string | null

  last_error_code: string | null
  last_error_message: string | null
  last_error_retryable: boolean | null

  idempotency_key: string
  retry_count: number
  can_retry: boolean
  can_cancel: boolean
  last_attempt_at: string | null
  started_at: string | null
  uploaded_at: string | null
  completed_at: string | null
  cancelled_at: string | null
  created_at: string
  updated_at: string
}

export interface YouTubeUploadDetailResponse extends YouTubeUploadRecord {
  job_key: string | null
  job_status: string | null
  job_max_attempts: number | null
  attempts: YouTubeUploadAttemptSummary[]
}

export interface YouTubeUploadListResponse {
  deliverable_id: number
  items: YouTubeUploadRecord[]
  total: number
  limit: number
  offset: number
}

export interface YouTubeUploadEnqueueResponse {
  upload: YouTubeUploadRecord
  job_id: number | null
  job_key: string | null
  job_status: string | null
  queued: boolean
}

export interface YouTubeUploadCancelResponse {
  upload: YouTubeUploadRecord
  remote_video_deleted: boolean
  message: string
}
