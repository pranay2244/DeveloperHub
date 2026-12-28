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

export interface Topic {
  id: number
  title: string
  description?: string | null
  status: string
}

export interface ContentPiece {
  id: number
  topic_id: number
  title: string
  description?: string | null
  content_type: string
  target_duration_seconds?: number | null
  status: string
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

export interface WorkflowStage {
  id: number
  name: string
  status: string
}

export interface ProductionRun {
  id: number
  content_piece_id: number
  run_number: number
  status: string
  workflow_instance: {
    stages: WorkflowStage[]
  }
}

export type CalendarEventType = 'reminder' | 'deadline' | 'target'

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
}

export interface CalendarEvent {
  id: string
  service: ServiceId
  title: string
  date: string // YYYY-MM-DD
  time?: string // HH:mm optional
  type: CalendarEventType
  completed: boolean
  notes?: string
  createdAt: string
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
