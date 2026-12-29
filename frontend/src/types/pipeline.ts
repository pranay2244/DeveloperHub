import type {
  BackendCalendarEvent,
  BackendDeliverable,
  BackendProductionRun,
  BackendProject,
  BackendWorkflowInstance,
  CodeAcademyActorType,
  CodeAcademyStageStatus,
  ContentPiece,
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
