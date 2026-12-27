import type { EditPlanJson } from './visionReview'

export type DeliverableType = 'full_video' | 'short'

export type DeliverableLifecycle =
  | 'planned'
  | 'in_review'
  | 'done'
  | 'rendering'
  | 'rendered'
  | 'ready_to_upload'
  | 'scheduled'
  | 'published'

export type YouTubeVisibility = 'public' | 'unlisted' | 'private'

export type PublishMode = 'immediate' | 'scheduled'

export type RenderJobStatus = 'queued' | 'rendering' | 'completed' | 'failed'

export interface EditPlanRevision {
  revision_id: string
  revision_number: number
  created_at: string
  approved_at: string | null
  status: 'draft' | 'approved' | 'superseded'
  source_annotation_sha256: string
  summary_note: string
  plan: EditPlanJson
}

export interface RenderJob {
  id: string
  project_id: string
  deliverable_id: string
  deliverable_title: string
  deliverable_type: DeliverableType
  revision_number: number
  status: RenderJobStatus
  progress_pct: number
  output_filename: string | null
  output_duration_seconds: number | null
  output_size_bytes: number | null
  output_resolution: string | null
  error_message: string | null
  created_at: string
  completed_at: string | null
  is_mock?: boolean
}

export interface PublishingDetails {
  title: string
  description: string
  tags: string[]
  category: string
  playlist: string
  thumbnail_source: 'none' | 'manual' | 'ai_pending'
  thumbnail_data_url: string | null
  thumbnail_filename: string | null
  visibility: YouTubeVisibility
  publish_mode: PublishMode
  scheduled_date: string | null // YYYY-MM-DD
  scheduled_time: string | null // HH:mm
  last_error: string | null
  scheduled_calendar_event_id: string | null
  updated_at: string
  is_mock?: boolean
}

export interface ReviewDeliverable {
  id: string
  project_id: string
  type: DeliverableType
  title: string
  description: string
  source_recording_ids: number[]
  primary_candidate_id: string | null
  editing_instructions: string
  // Short-specific fields
  highlight_moment: string
  target_duration_seconds: number | null
  aspect_ratio: '16:9' | '9:16'
  // Lifecycle & review tracking
  lifecycle: DeliverableLifecycle
  review_done: boolean
  active_revision_number: number
  last_reviewed_at: string | null
  revisions: EditPlanRevision[]
  latest_render_id: string | null
  publishing: PublishingDetails | null
  created_at: string
  updated_at: string
  is_mock?: boolean
}

export interface ReviewProject {
  id: string
  title: string
  description: string
  creative_direction: string
  editing_preferences: string
  source_recording_ids: number[]
  deliverables: ReviewDeliverable[]
  created_at: string
  updated_at: string
  is_mock?: boolean
}

export interface CreateReviewProjectInput {
  title: string
  description: string
  creative_direction?: string
  editing_preferences?: string
  source_recording_ids: number[]
  initial_deliverables?: CreateDeliverableInput[]
}

export interface CreateDeliverableInput {
  type: DeliverableType
  title: string
  description: string
  source_recording_ids: number[]
  primary_candidate_id?: string | null
  editing_instructions?: string
  highlight_moment?: string
  target_duration_seconds?: number | null
}

export interface UpdateDeliverableInput {
  title?: string
  description?: string
  source_recording_ids?: number[]
  primary_candidate_id?: string | null
  editing_instructions?: string
  highlight_moment?: string
  target_duration_seconds?: number | null
  review_done?: boolean
  lifecycle?: DeliverableLifecycle
}
