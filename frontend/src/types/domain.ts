export type ServiceId = 'gamecut' | 'codeacademy'
export type ScopeFilter = 'all' | ServiceId

export type GlobalPage = 'overview' | 'pipeline' | 'analytics' | 'calendar'
export type GameCutView =
  | 'dashboard'
  | 'games'
  | 'recordings'
  | 'projects'
  | 'vision-review'
  | 'review-history'
  | 'renders'
export type CodeAcademyView = 'dashboard' | 'topics' | 'content' | 'runs'

export type RouteState =
  | { section: 'global'; page: GlobalPage; scope?: ScopeFilter; runId?: string }
  | {
      section: 'service'
      service: 'gamecut'
      view: GameCutView
      reviewId?: string
      candidateId?: string
      projectId?: string
      deliverableId?: string
    }
  | { section: 'service'; service: 'codeacademy'; view: CodeAcademyView }

export type ServiceState = 'checking' | 'online' | 'offline'

export interface DatabaseHealth {
  status: 'ok' | 'error'
  dialect?: string | null
  foreign_keys?: boolean | null
  journal_mode?: string | null
  busy_timeout_ms?: number | null
  error?: string | null
}

export interface StorageVolumeHealth {
  volume_key: string
  display_name: string
  status: 'connected' | 'disconnected' | 'permission_denied' | 'read_only' | 'unavailable'
  readable: boolean
  writable: boolean
  permission_status: 'ok' | 'denied' | 'unknown'
  availability_reason?: string | null
  free_bytes?: number | null
  total_bytes?: number | null
}

export interface HealthResponse {
  status: 'ok' | 'degraded'
  service: string
  environment: string
  database: DatabaseHealth
  storage?: StorageVolumeHealth[]
}

export type CodeAcademyContentType = 'long_form' | 'short' | 'demo'
export type CodeAcademyContentStatus =
  | 'idea'
  | 'planned'
  | 'in_production'
  | 'completed'
  | 'published'
  | 'archived'
export type CodeAcademyExecutionType = 'manual' | 'automated' | 'ai_assisted'
export type CodeAcademyStageStatus =
  | 'pending'
  | 'in_progress'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'skipped'
export type CodeAcademyStageAction = 'start' | 'complete' | 'approve' | 'fail' | 'skip'
export type CodeAcademyActorType = 'human' | 'ai' | 'system'

export interface Topic {
  id: number
  title: string
  description?: string | null
  status: string
  created_at?: string
  updated_at?: string
}

export interface ContentPiece {
  id: number
  topic_id: number
  title: string
  description?: string | null
  content_type: CodeAcademyContentType | string
  target_duration_seconds?: number | null
  status: CodeAcademyContentStatus | string
  created_at?: string
  updated_at?: string
}

export type GameCutRecordingAvailability =
  | 'available'
  | 'missing'
  | 'disconnected'
  | 'changed'
  | 'unverified'
  | 'offline'
  | 'archived'
  | 'pending_ingest'
export type GameCutFingerprintStatus = 'pending' | 'in_progress' | 'ready' | 'failed'
export type GameCutRecordingReviewStatus =
  | 'unreviewed'
  | 'in_review'
  | 'reviewed'
  | 'flagged'
  | 'archived'
export type GameCutRecordingWorkflowStatus = 'active' | 'completed'
export type GameCutFileVersionRole = 'source' | 'proxy' | 'remux' | 'trimmed' | 'archive' | 'backup'
export type GameCutProjectStatus =
  | 'draft'
  | 'active'
  | 'on_hold'
  | 'in_review'
  | 'completed'
  | 'archived'
export type GameCutProjectRecordingRole =
  | 'primary'
  | 'b_roll'
  | 'audio_only'
  | 'reference'
  | 'supplemental'
export type GameCutDeliverableType = 'full_video' | 'short' | 'clip' | 'teaser' | 'compilation'
export type GameCutAspectRatio = '16:9' | '9:16' | '1:1' | '4:5'
export type GameCutDeliverableLifecycle =
  | 'planned'
  | 'in_review'
  | 'done'
  | 'rendering'
  | 'rendered'
  | 'ready_to_upload'
  | 'scheduled'
  | 'published'
  | 'archived'
export type GameCutProductionStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'
export type GameCutJobType =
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
export type GameCutJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'skipped'
export type GameCutJobAttemptStatus =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
export type GameCutVolumeType = 'local' | 'external' | 'nas' | 'cloud' | 'archive' | 'other'
export type StorageVolumeAccessMode =
  | 'read_write'
  | 'read_only'
  | 'permission_denied'
  | 'unavailable'
export type RecordingImportItemStatus = 'imported' | 'skipped_duplicate' | 'error'

export interface BackendStorageVolume {
  id: number
  name: string
  volume_key: string
  mount_path: string
  volume_type: GameCutVolumeType
  is_online: boolean
  is_default: boolean
  mount_verified: boolean
  is_approved?: boolean
  is_writable?: boolean
  access_mode?: StorageVolumeAccessMode
  unavailable_reason?: string | null
  permission_guidance?: string | null
  total_bytes: number | null
  used_bytes?: number | null
  free_bytes: number | null
  last_scanned_at: string | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface DiscoveredStorageVolume {
  name: string
  mount_path: string
  volume_type: GameCutVolumeType
  access_mode: StorageVolumeAccessMode
  is_writable: boolean
  unavailable_reason: string | null
  permission_guidance: string | null
  host_app_hint: string | null
  total_bytes: number | null
  used_bytes: number | null
  free_bytes: number | null
  already_registered: boolean
  registered_volume_id: number | null
}

export interface StorageVolumeRegisterRequest {
  mount_path: string
  name?: string | null
  notes?: string | null
}

export interface StorageDirectory {
  name: string
  relative_path: string
  video_count: number
  direct_video_count: number
  has_subdirectories: boolean
}

export interface StorageMediaFile {
  relative_path: string
  filename: string
  extension: string
  media_type?: string | null
  file_size_bytes: number
  modified_at: string
  storage_volume_id: number | null
  already_imported: boolean
  existing_recording_id: number | null
}

export interface StorageFileListResponse {
  storage_volume_id: number | null
  volume_name: string
  subpath: string | null
  parent_subpath?: string | null
  recursive?: boolean
  is_writable?: boolean
  directories?: StorageDirectory[]
  items: StorageMediaFile[]
  total: number
  truncated: boolean
  allowed_extensions: string[]
}

export interface RecordingImportRequest {
  storage_volume_id?: number | null
  game_id?: number | null
  relative_paths: string[]
  notes?: string | null
  probe_metadata?: boolean
}

export interface RecordingImportItemResult {
  relative_path: string
  filename: string
  status: RecordingImportItemStatus
  recording_id: number | null
  recording: Recording | null
  reason: string | null
}

export interface RecordingImportResponse {
  imported_count: number
  skipped_count: number
  error_count: number
  results: RecordingImportItemResult[]
}

export type RecordingRegisterItemStatus = 'registered' | 'updated' | 'skipped_duplicate' | 'error'

export interface RecordingRegisterRequest {
  storage_volume_id?: number | null
  game_id?: number | null
  relative_paths?: string[]
  folder_subpath?: string | null
  recursive?: boolean
  notes?: string | null
  probe_metadata?: boolean
  wait_for_fingerprint?: boolean
}

export interface RecordingRegisterItemResult {
  relative_path: string
  source_path: string | null
  filename: string
  status: RecordingRegisterItemStatus
  recording_id: number | null
  recording: Recording | null
  reason: string | null
}

export interface RecordingRegisterResponse {
  registered_count: number
  updated_count?: number
  skipped_count: number
  error_count: number
  fingerprints_queued: number
  results: RecordingRegisterItemResult[]
}

export interface RecordingFingerprintStatusResponse {
  recording_id: number
  fingerprint_status: GameCutFingerprintStatus
  fingerprint_progress_pct: number | null
  fingerprint_error: string | null
  sha256: string | null
  availability: GameCutRecordingAvailability
  last_verified_at: string | null
}

export interface RecordingVerifyResponse {
  recording_id: number
  availability: GameCutRecordingAvailability
  fingerprint_status: GameCutFingerprintStatus
  verified: boolean
  rehashed: boolean
  reason: string
  permission_guidance: string | null
  source_path: string | null
  stored_sha256: string | null
  computed_sha256: string | null
  checked_at: string
  recording: Recording
}

export interface RecordingRelinkRequest {
  storage_volume_id?: number | null
  relative_path: string
  register_as_new?: boolean
  game_id?: number | null
  notes?: string | null
}

export type RecordingRelinkStatus = 'relinked' | 'registered_new' | 'hash_mismatch'

export interface RecordingRelinkResponse {
  status: RecordingRelinkStatus
  matched: boolean
  reason: string
  stored_sha256: string | null
  candidate_sha256: string | null
  candidate_source_path: string
  recording: Recording | null
}

export interface RecordingBatchRelinkRequest {
  storage_volume_id?: number | null
  folder_subpath?: string | null
  recursive?: boolean
  recording_ids?: number[] | null
}

export interface RecordingBatchRelinkItem {
  recording_id: number
  filename: string
  previous_source_path: string | null
  new_source_path: string | null
  candidate_paths: string[]
  reason: string
}

export interface RecordingBatchRelinkResponse {
  relinked: RecordingBatchRelinkItem[]
  ambiguous: RecordingBatchRelinkItem[]
  unmatched_recordings: RecordingBatchRelinkItem[]
  unmatched_files: string[]
}

export interface RecordingStageRequest {
  job_key: string
  recording_ids: number[]
  reuse_existing?: boolean
}

export interface StagedRecordingAsset {
  recording_id: number
  source_path: string
  staged_path: string
  file_size_bytes: number
  sha256: string | null
  reused: boolean
}

export interface RecordingStageResponse {
  job_key: string
  workspace_dir: string
  staged: StagedRecordingAsset[]
}

export interface UploadProgressInfo {
  loaded: number
  total: number
  percent: number
}

export interface UploadRecordingInput {
  file: File
  storage_volume_id?: number | null
  game_id?: number | null
  subdir?: string | null
  notes?: string | null
  probe_metadata?: boolean
  onProgress?: (progress: UploadProgressInfo) => void
  signal?: AbortSignal
}

export interface BackendGame {
  id: number
  slug: string
  title: string
  platform: string | null
  genre: string | null
  developer: string | null
  release_year: number | null
  description: string | null
  default_tags: string[] | null
  image_url?: string | null
  image_asset_key?: string | null
  resolved_image_url?: string | null
  created_at: string
  updated_at: string
}

export interface BackendMediaMetadata {
  id: number
  recording_id: number
  container_format: string | null
  video_codec: string | null
  video_profile: string | null
  width: number | null
  height: number | null
  resolution_label?: string | null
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

export interface BackendRecordingFileVersion {
  id: number
  recording_id: number
  storage_volume_id: number | null
  version_number: number
  role: GameCutFileVersionRole
  relative_path: string
  filename: string
  sha256: string | null
  file_size_bytes: number | null
  duration_seconds: number | null
  is_current: boolean
  is_available: boolean
  file_verified: boolean
  notes: string | null
  created_at: string
  updated_at: string
}

export interface BackendRecordingSummary {
  id: number
  game_id: number | null
  storage_volume_id: number | null
  filename: string
  relative_path: string
  duration_seconds: number | null
  file_size_bytes: number | null
  availability: GameCutRecordingAvailability
  review_status: GameCutRecordingReviewStatus
  workflow_status?: GameCutRecordingWorkflowStatus
  completed_at?: string | null
  file_verified: boolean
}

export interface BackendRecording {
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
  fingerprint_status?: GameCutFingerprintStatus
  fingerprint_progress_pct?: number
  fingerprint_error?: string | null
  last_verified_at?: string | null
  duration_seconds: number | null
  availability: GameCutRecordingAvailability
  review_status: GameCutRecordingReviewStatus
  workflow_status?: GameCutRecordingWorkflowStatus
  completed_at?: string | null
  recorded_at: string | null
  ingested_at: string | null
  is_deleted: boolean
  file_verified: boolean
  notes: string | null
  game_title?: string | null
  storage_volume_name?: string | null
  associated_project_names?: string[]
  media_metadata: BackendMediaMetadata | null
  file_versions: BackendRecordingFileVersion[]
  created_at: string
  updated_at: string
}

export interface BackendDeliverable {
  id: number
  project_id: number
  title: string
  deliverable_type: GameCutDeliverableType
  description: string | null
  editing_instructions: string | null
  aspect_ratio: GameCutAspectRatio
  target_duration_seconds: number | null
  target_resolution: string | null
  lifecycle: GameCutDeliverableLifecycle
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

export type DeliverableHistoryRecordType = 'candidate_revision' | 'review_edit_plan_revision'

export interface BackendDeliverableHistoryEntry {
  record_type: DeliverableHistoryRecordType
  id: number
  parent_id: number
  candidate_id: number | null
  candidate_key: string | null
  candidate_title: string | null
  review_id: number | null
  review_name: string | null
  revision_number: number
  sha256: string
  parent_sha256: string | null
  status: string
  decision: string | null
  source: string | null
  timestamp_mode: string | null
  summary_note: string | null
  created_at: string
}

export interface BackendProjectRecording {
  id: number
  project_id: number
  recording_id: number
  sort_order: number
  role: GameCutProjectRecordingRole
  notes: string | null
  created_at: string
  recording: BackendRecordingSummary
}

export interface BackendProject {
  id: number
  game_id: number | null
  name: string
  slug: string | null
  description: string | null
  creative_direction: string | null
  editing_preferences: string | null
  status: GameCutProjectStatus
  target_publish_at: string | null
  completed_at: string | null
  recordings: BackendProjectRecording[]
  deliverables: BackendDeliverable[]
  created_at: string
  updated_at: string
}

export interface BackendProductionJobAttempt {
  id: number
  production_job_id: number
  attempt_number: number
  status: GameCutJobAttemptStatus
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

export interface BackendProductionJob {
  id: number
  production_id: number
  job_key: string
  job_type: GameCutJobType
  status: GameCutJobStatus
  sort_order: number
  priority: number
  max_attempts: number
  progress_pct: number
  payload_json: Record<string, unknown> | null
  result_json: Record<string, unknown> | null
  last_error: string | null
  started_at: string | null
  completed_at: string | null
  attempts: BackendProductionJobAttempt[]
  created_at: string
  updated_at: string
}

export interface BackendProduction {
  id: number
  project_id: number
  deliverable_id: number | null
  analysis_plan_id: number | null
  run_number: number
  name: string
  status: GameCutProductionStatus
  progress_pct: number
  output_path: string | null
  output_size_bytes: number | null
  error_message: string | null
  started_at: string | null
  completed_at: string | null
  jobs: BackendProductionJob[]
  created_at: string
  updated_at: string
}

export interface Recording {
  id: number
  filename: string
  duration_seconds?: number
  file_size_bytes?: number
  availability?: string
  video?: {
    width?: number
    height?: number
    resolution_label?: string
    codec?: string
  }
  hdr?: {
    type?: string
  }
  game_id?: number | null
  storage_volume_id?: number | null
  original_filename?: string | null
  relative_path?: string
  source_path?: string | null
  volume_identity?: string | null
  file_extension?: string | null
  media_type?: string | null
  sha256?: string | null
  source_mtime_ns?: number | null
  source_modified_at?: string | null
  source_device_id?: string | null
  source_inode?: string | null
  fingerprint_status?: GameCutFingerprintStatus
  fingerprint_progress_pct?: number
  fingerprint_error?: string | null
  last_verified_at?: string | null
  review_status?: GameCutRecordingReviewStatus
  workflow_status?: GameCutRecordingWorkflowStatus
  completed_at?: string | null
  recorded_at?: string | null
  ingested_at?: string | null
  is_deleted?: boolean
  file_verified?: boolean
  notes?: string | null
  game_title?: string | null
  storage_volume_name?: string | null
  associated_project_names?: string[]
  media_metadata?: BackendMediaMetadata | null
  file_versions?: BackendRecordingFileVersion[]
  created_at?: string
  updated_at?: string
}

export interface Project {
  id: number
  name: string
  description?: string
  game_title?: string
  recordings_count: number
  game_id?: number | null
  slug?: string | null
  creative_direction?: string | null
  editing_preferences?: string | null
  status?: GameCutProjectStatus
  target_publish_at?: string | null
  completed_at?: string | null
  recordings?: BackendProjectRecording[]
  deliverables?: BackendDeliverable[]
  created_at?: string
  updated_at?: string
}

export interface WorkflowTemplateStage {
  id: number
  template_id: number
  key: string
  name: string
  description: string | null
  position: number
  execution_type: CodeAcademyExecutionType
  completion_criteria: string | null
  is_required: boolean
  requires_approval: boolean
  depends_on_stage_ids: number[]
}

export interface WorkflowTemplate {
  id: number
  name: string
  description: string | null
  content_type: CodeAcademyContentType
  version: number
  is_active: boolean
  created_at: string
  updated_at: string
  stages: WorkflowTemplateStage[]
}

export interface BackendWorkflowStageInstance {
  id: number
  workflow_instance_id: number
  stage_key: string
  name: string
  description: string | null
  position: number
  execution_type: CodeAcademyExecutionType
  completion_criteria: string | null
  is_required: boolean
  requires_approval: boolean
  status: CodeAcademyStageStatus
  notes: string | null
  created_at: string
  updated_at: string
  depends_on_stage_instance_ids: number[]
}

export interface BackendWorkflowInstance {
  id: number
  production_run_id: number
  template_id: number | null
  template_name: string
  template_version: number
  status: string
  created_at: string
  updated_at: string
  stage_instances: BackendWorkflowStageInstance[]
}

export interface BackendProductionRun {
  id: number
  content_piece_id: number
  status: string
  run_number: number
  notes: string | null
  started_at: string | null
  completed_at: string | null
  created_at: string
}

export interface WorkflowStage {
  id: number
  workflow_instance_id?: number
  stage_key?: string
  name: string
  description?: string | null
  position?: number
  execution_type?: CodeAcademyExecutionType
  completion_criteria?: string | null
  is_required?: boolean
  requires_approval?: boolean
  status: CodeAcademyStageStatus
  notes?: string | null
  depends_on_stage_instance_ids?: number[]
  created_at?: string
  updated_at?: string
}

export interface WorkflowInstance {
  id: number
  production_run_id: number
  template_id: number | null
  template_name: string
  template_version: number
  status: string
  created_at?: string
  updated_at?: string
  stages: WorkflowStage[]
}

export interface ProductionRun {
  id: number
  content_piece_id: number
  run_number: number
  status: string
  notes?: string | null
  started_at?: string | null
  completed_at?: string | null
  created_at?: string
  workflow_instance: WorkflowInstance | null
}

export interface WorkflowActivityEvent {
  id: number
  workflow_instance_id: number
  stage_instance_id: number | null
  event_type: string
  actor_type: CodeAcademyActorType
  actor_name: string | null
  message: string
  created_at: string
}

export type CalendarService = ServiceId | 'developerhub'
export type BackendCalendarEventType =
  | 'deadline'
  | 'milestone'
  | 'production'
  | 'publishing'
  | 'meeting'
  | 'reminder'
  | 'other'
export type CalendarEventStatus = 'scheduled' | 'completed' | 'cancelled'

export type CalendarEventType = 'reminder' | 'deadline' | 'target'

export interface BackendCalendarEvent {
  id: number
  title: string
  description: string | null
  service: CalendarService
  event_type: BackendCalendarEventType
  status: CalendarEventStatus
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

export interface BackendCalendarEventCreate {
  title: string
  description?: string | null
  service: CalendarService
  event_type: BackendCalendarEventType
  status?: CalendarEventStatus
  start_at: string
  end_at?: string | null
  all_day?: boolean
  timezone?: string
  location?: string | null
  external_url?: string | null
  source_type?: string | null
  source_id?: string | null
  metadata_json?: Record<string, unknown> | null
}

export interface BackendCalendarEventUpdate {
  title?: string
  description?: string | null
  service?: CalendarService
  event_type?: BackendCalendarEventType
  status?: CalendarEventStatus
  start_at?: string
  end_at?: string | null
  all_day?: boolean
  timezone?: string
  location?: string | null
  external_url?: string | null
  source_type?: string | null
  source_id?: string | null
  metadata_json?: Record<string, unknown> | null
}

export interface CalendarEventMeta {
  linkedEntityType?: 'gamecut_deliverable'
  linkedEntityId?: string
  reviewProjectId?: string
  reviewProjectTitle?: string
  deliverableType?: 'full_video' | 'short'
  publishingStatus?: 'scheduled' | 'published'
  visibility?: 'public' | 'unlisted' | 'private'
  thumbnailDataUrl?: string | null
  isMock?: boolean
  [key: string]: unknown
}

export interface CalendarEvent {
  id: string
  service: CalendarService
  title: string
  date: string // YYYY-MM-DD in event's IANA timezone
  time?: string // HH:mm optional (omitted when all-day)
  type: CalendarEventType
  backendEventType?: BackendCalendarEventType
  status?: CalendarEventStatus
  completed: boolean
  notes?: string
  createdAt: string
  updatedAt?: string
  timezone?: string
  allDay?: boolean
  endAt?: string | null
  location?: string | null
  externalUrl?: string | null
  sourceType?: string | null
  sourceId?: string | null
  meta?: CalendarEventMeta
}

export interface PipelineStageMetric {
  label: string
  count: number
  total: number
}

export interface FrequencyPoint {
  period: string
  count: number
}

export interface WeekdayPublishingPoint {
  day: string
  count: number
}

export interface GameCutAnalytics {
  service: 'gamecut'
  periodLabel: string
  videosProcessed: number
  videosEdited: number
  videosPublished: number
  avgTurnaroundDays: number
  publishingFrequency: FrequencyPoint[]
  publishingDays: WeekdayPublishingPoint[]
  pipelineProgress: PipelineStageMetric[]
}

export interface CodeAcademyAnalytics {
  service: 'codeacademy'
  periodLabel: string
  topicsCreated: number
  contentProduced: number
  videosPublished: number
  avgRunCompletionDays: number
  publishingFrequency: FrequencyPoint[]
  publishingDays: WeekdayPublishingPoint[]
  pipelineProgress: PipelineStageMetric[]
}

export interface AnalyticsFixturesBundle {
  schemaVersion: number
  isIllustrativeFixture: boolean
  sourceNote: string
  generatedAt: string
  gamecut: GameCutAnalytics
  codeacademy: CodeAcademyAnalytics
}

export type AnalyticsCacheStatus = 'fresh' | 'refreshed' | 'stale' | 'unavailable'
export type YouTubeChannelServiceScope = 'gamecut' | 'codeacademy' | 'shared'

export interface YouTubeAnalyticsStatus {
  configured: boolean
  credentials_configured: boolean
  channels_configured: number
  cache_ttl_seconds: number
  missing_prerequisites: string[]
}

export interface YouTubeChannelSummary {
  id: number | null
  channel_key: string
  label: string
  service_scope: YouTubeChannelServiceScope
  youtube_channel_id: string | null
  channel_title: string | null
  custom_url: string | null
  credentials_ready: boolean
  last_fetched_at: string | null
  last_attempt_at: string | null
  last_error_code: string | null
  last_error_message: string | null
}

export interface YouTubeDailyMetricPoint {
  day: string
  views: number | null
  watch_time_minutes: number | null
  average_view_duration_seconds: number | null
  subscribers_gained: number | null
  subscribers_lost: number | null
}

export interface YouTubeChannelMetrics {
  views: number | null
  watch_time_minutes: number | null
  average_view_duration_seconds: number | null
  subscribers_gained: number | null
  subscribers_lost: number | null
  net_subscribers: number | null
  subscriber_count_total: number | null
  video_count_total: number | null
  total_view_count: number | null
  unavailable_metrics: string[]
}

export interface YouTubeChannelAnalytics {
  channel_key: string
  label: string
  service_scope: YouTubeChannelServiceScope
  youtube_channel_id: string | null
  channel_title: string | null
  custom_url: string | null
  period_days: number
  period_start: string | null
  period_end: string | null
  cache_status: AnalyticsCacheStatus
  is_stale: boolean
  fetched_at: string | null
  next_refresh_at: string | null
  source: string
  metrics: YouTubeChannelMetrics | null
  daily_series: YouTubeDailyMetricPoint[]
  error_code: string | null
  error_message: string | null
}

export interface YouTubeAnalyticsBundle {
  configured: boolean
  scope: ScopeFilter
  period_days: number
  cache_ttl_seconds: number
  cache_status: AnalyticsCacheStatus
  is_stale: boolean
  last_fetched_at: string | null
  missing_prerequisites: string[]
  channels: YouTubeChannelAnalytics[]
  error_code: string | null
  error_message: string | null
}

export interface YouTubeSnapshot {
  id: number
  channel_id: number
  period_days: number
  period_start: string
  period_end: string
  views: number | null
  watch_time_minutes: number | null
  average_view_duration_seconds: number | null
  subscribers_gained: number | null
  subscribers_lost: number | null
  net_subscribers: number | null
  subscriber_count_total: number | null
  video_count_total: number | null
  total_view_count: number | null
  metrics_json: Record<string, unknown>
  fetched_at: string
}

export interface YouTubeSnapshotPage {
  channel_key: string
  items: YouTubeSnapshot[]
  total: number
  limit: number
  offset: number
}

export type ChannelAssetType =
  | 'thumbnail'
  | 'video'
  | 'short_video'
  | 'audio'
  | 'subtitle'
  | 'overlay'
  | 'banner'
  | 'metadata_pack'
  | 'other'

export type ChannelAssetSource = 'generated' | 'uploaded' | 'extracted' | 'ai_pending' | 'external'
export type ChannelAssetStatus = 'draft' | 'ready' | 'approved' | 'published' | 'archived'

export interface BackendChannelAsset {
  id: number
  project_id: number | null
  deliverable_id: number | null
  production_id: number | null
  asset_type: ChannelAssetType
  platform: string
  label: string
  filename: string | null
  mime_type: string | null
  file_size_bytes: number | null
  width: number | null
  height: number | null
  sha256: string | null
  source: ChannelAssetSource
  is_primary: boolean
  status: ChannelAssetStatus
  metadata_json: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

export type VideoAnalyticsDataStatus = 'available' | 'delayed' | 'partial' | 'unavailable'

export interface YouTubeVideoDeliverableLink {
  id: number
  project_id: number
  title: string
  deliverable_type: string
  lifecycle: string
  published_at: string | null
}

export interface YouTubeVideoChannelIdentity {
  channel_key: string
  label: string
  service_scope: YouTubeChannelServiceScope
  youtube_channel_id: string | null
  channel_title: string | null
}

export interface YouTubeVideoMetrics {
  views: number | null
  watch_time_minutes: number | null
  average_view_duration_seconds: number | null
  likes: number | null
  comments: number | null
  subscribers_gained: number | null
  subscribers_lost: number | null
  net_subscribers: number | null
  unavailable_metrics: string[]
}

export interface YouTubeVideoStatusInfo {
  title: string | null
  privacy_status: string | null
  upload_status: string | null
  processing_status: string | null
  rejection_reason: string | null
  processing_failure_reason: string | null
  published_at: string | null
  publish_at: string | null
  view_count: number | null
  like_count: number | null
  comment_count: number | null
}

export interface YouTubeVideoAnalytics {
  video_id: string
  youtube_url: string
  deliverable: YouTubeVideoDeliverableLink | null
  channel: YouTubeVideoChannelIdentity
  upload_record_status: string | null
  is_published: boolean
  period_days: number
  period_start: string | null
  period_end: string | null
  cache_status: AnalyticsCacheStatus
  is_stale: boolean
  analytics_available: boolean
  data_status: VideoAnalyticsDataStatus
  data_delay_likely: boolean
  freshness_note: string | null
  fetched_at: string | null
  last_updated: string | null
  next_refresh_at: string | null
  source: string
  metrics: YouTubeVideoMetrics | null
  video_status: YouTubeVideoStatusInfo | null
  error_code: string | null
  error_message: string | null
}

export interface YouTubeVideoAnalyticsPage {
  items: YouTubeVideoAnalytics[]
  total: number
  limit: number
  offset: number
  period_days: number
  cache_ttl_seconds: number
  scope: ScopeFilter
  channel_key: string | null
}

export interface YouTubeVideoDailySnapshot {
  id: number
  channel_id: number
  video_id: string
  report_date: string
  views: number | null
  watch_time_minutes: number | null
  average_view_duration_seconds: number | null
  likes: number | null
  comments: number | null
  subscribers_gained: number | null
  subscribers_lost: number | null
  metrics_json: Record<string, unknown>
  fetched_at: string
  updated_at: string
}

export interface YouTubeVideoSnapshotPage {
  video_id: string
  channel_key: string
  items: YouTubeVideoDailySnapshot[]
  total: number
  limit: number
  offset: number
}

export interface YouTubeVideoBatchRefreshRequest {
  video_ids?: string[] | null
  channel_key?: string | null
  scope?: ScopeFilter
  period_days?: number
  include_daily?: boolean
  max_videos?: number
}

export interface YouTubeVideoBatchRefreshResponse {
  period_days: number
  requested_count: number
  refreshed_count: number
  stale_count: number
  unavailable_count: number
  items: YouTubeVideoAnalytics[]
}

export interface SourceFolderApproveRequest {
  folder_path: string
  name?: string | null
  notes?: string | null
}

export interface NativePickerCapabilities {
  supported: boolean
  platform: string
  supports_folder: boolean
  supports_file: boolean
  reason?: string | null
}

export interface NativePickerResult {
  status: 'selected' | 'cancelled' | 'unavailable' | 'permission_denied'
  selected_path?: string | null
  display_name?: string | null
  reason?: string | null
}

export interface ScannedVideoItem {
  relative_path: string
  relative_folder: string
  filename: string
  extension: string
  file_size_bytes: number
  modified_at: string
  duration_seconds?: number | null
  width?: number | null
  height?: number | null
  already_registered: boolean
  existing_recording_id?: number | null
  thumbnail_token?: string | null
}

export interface ScanFolderResponse {
  status: 'ok' | 'needs_approval' | 'permission_denied' | 'unavailable'
  folder_path: string
  folder_name: string
  friendly_path: string
  storage_volume_id?: number | null
  storage_volume_name?: string | null
  needs_approval: boolean
  approval_reason?: string | null
  permission_guidance?: string | null
  total_count: number
  registered_count: number
  new_count: number
  page_size?: number
  offset?: number
  returned_count?: number
  has_more?: boolean
  next_cursor?: string | null
  truncated: boolean
  items: ScannedVideoItem[]
}

export interface RenderProfileInfo {
  key: string
  label: string
  description: string
  width: number
  height: number
  aspect_ratio: string
  fps: number
  video_codec: string
  audio_codec: string
  audio_bitrate: string
  crf: number
  preset: string
  prefer_hdr: boolean
  is_vertical: boolean
  fit_mode: 'pad' | 'crop' | string
  available: boolean
  hdr_capable: boolean
}

export interface RenderProfilesResponse {
  ffmpeg_available: boolean
  ffprobe_available: boolean
  has_libx264: boolean
  has_libx265: boolean
  supports_hdr_hevc: boolean
  profiles: RenderProfileInfo[]
}

export interface RenderStartRequest {
  profile?: string | null
  analysis_plan_id?: number | null
  vision_review_id?: number | null
  profile_overrides?: Record<string, unknown> | null
  output_extension?: string
  cleanup_workspace?: boolean
  force_rerender?: boolean
  priority?: number
  max_attempts?: number
}

export interface RecordingReplaceSourcePreview {
  previous_source_path?: string | null
  previous_filename: string
  previous_file_size_bytes?: number | null
  previous_sha256?: string | null
  candidate_source_path: string
  candidate_filename: string
  candidate_file_size_bytes: number
  candidate_sha256: string
  hashes_match: boolean
  dependent_analysis_plans_count: number
  dependent_reviews_count: number
  dependent_projects_count: number
}

export interface RecordingReplaceSourceResponse {
  status: 'preview' | 'replaced' | 'same_file'
  confirmed: boolean
  reason: string
  stale_analysis_plans_marked: number
  preview: RecordingReplaceSourcePreview
  recording?: Recording | null
}
