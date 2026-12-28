export type ServiceId = 'gamecut' | 'codeacademy'
export type ScopeFilter = 'all' | ServiceId

export type GlobalPage = 'overview' | 'analytics' | 'calendar'
export type GameCutView =
  | 'dashboard'
  | 'recordings'
  | 'projects'
  | 'vision-review'
  | 'review-history'
  | 'renders'
export type CodeAcademyView = 'dashboard' | 'topics' | 'content' | 'runs'

export type RouteState =
  | { section: 'global'; page: GlobalPage; scope?: ScopeFilter }
  | {
      section: 'service'
      service: 'gamecut'
      view: GameCutView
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

export interface HealthResponse {
  status: 'ok' | 'degraded'
  service: string
  environment: string
  database: DatabaseHealth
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

export interface Recording {
  id: number
  filename: string
  duration_seconds?: number
  file_size_bytes?: number
  availability?: string
  video?: {
    width?: number
    height?: number
    codec?: string
  }
  hdr?: {
    type?: string
  }
}

export interface Project {
  id: number
  name: string
  description?: string
  game_title?: string
  recordings_count: number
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
