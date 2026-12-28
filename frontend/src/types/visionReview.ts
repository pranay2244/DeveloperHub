import type { BackendRecordingSummary } from './domain'

export type VisionReviewStatus =
  | 'pending'
  | 'in_review'
  | 'approved'
  | 'rejected'
  | 'needs_revision'

export type VisionReviewDecision = 'candidate' | 'keep' | 'trim' | 'remove'
export type SegmentDecision = 'keep' | 'trim' | 'remove'
export type TimestampMode = 'source' | 'clip'
export type MediaAssetKind = 'clip' | 'thumbnail'
export type EditPlanCreationMode = 'ai_generate' | 'modify_existing' | 'manual'

export interface BackendAnnotationSegment {
  segment_id: string
  action: SegmentDecision
  label: string
  start_seconds: number
  end_seconds: number
  notes: string | null
}

export interface LinkedProjectSummary {
  id: number
  name: string
  status: string
}

export interface LinkedDeliverableSummary {
  id: number
  project_id: number
  title: string
  deliverable_type: string
  lifecycle: string
}

export interface BackendVisionReviewCandidate {
  id: number
  candidate_key: string
  recording_id: number
  project_id: number | null
  deliverable_id: number | null
  gameplay_event_id: number | null
  title: string
  summary: string | null
  review_status: VisionReviewStatus
  decision: VisionReviewDecision
  source_start_seconds: number | null
  source_end_seconds: number | null
  review_clip_rel_path: string | null
  thumbnail_rel_path: string | null
  current_revision_number: number
  current_sha256: string | null
  annotation_rel_path: string | null
  recording: BackendRecordingSummary | null
  project: LinkedProjectSummary | null
  deliverable: LinkedDeliverableSummary | null
  created_at: string
  updated_at: string
}

export interface BackendVisionReviewCandidateCreate {
  candidate_key: string
  recording_id: number
  project_id?: number | null
  deliverable_id?: number | null
  gameplay_event_id?: number | null
  title: string
  summary?: string | null
  review_status?: VisionReviewStatus
  decision?: VisionReviewDecision
  source_start_seconds?: number | null
  source_end_seconds?: number | null
  review_clip_rel_path?: string | null
  thumbnail_rel_path?: string | null
}

export interface CandidateCreateFormInput {
  candidate_key: string
  recording_id: number | string | null
  project_id?: number | string | null
  deliverable_id?: number | string | null
  gameplay_event_id?: number | string | null
  title: string
  summary?: string | null
  review_status?: VisionReviewStatus
  decision?: VisionReviewDecision
  source_start_seconds?: number | string | null
  source_end_seconds?: number | string | null
  review_clip_rel_path?: string | null
  thumbnail_rel_path?: string | null
}

export interface BackendVisionReviewStateResponse {
  candidates: BackendVisionReviewCandidate[]
  recordings: BackendRecordingSummary[]
  status_counts: Record<string, number>
  total_candidates: number
  media_roots_configured: number
}

export interface BackendAnnotationDocument {
  schema_version?: string
  candidate_key?: string
  recording_id?: number
  revision_number?: number
  parent_sha256?: string | null
  review_status?: VisionReviewStatus
  decision?: VisionReviewDecision
  timestamp_mode?: TimestampMode
  summary_note?: string | null
  notes?: string | null
  labels?: string[]
  segments?: BackendAnnotationSegment[]
  saved_at?: string
  [key: string]: unknown
}

export interface BackendAnnotationStateResponse {
  candidate_key: string
  recording_id: number
  revision_number: number
  sha256: string | null
  review_status: VisionReviewStatus
  decision: VisionReviewDecision
  annotation: BackendAnnotationDocument | null
  annotation_rel_path: string | null
  persisted: boolean
}

export interface BackendAnnotationSaveRequest {
  expected_sha256: string | null
  review_status: VisionReviewStatus
  decision: VisionReviewDecision
  timestamp_mode: TimestampMode
  summary_note: string | null
  notes: string | null
  labels: string[]
  segments: BackendAnnotationSegment[]
}

export interface BackendAnnotationContractSaveRequest extends BackendAnnotationSaveRequest {
  candidate_key: string
}

export interface BackendCandidateReopenRequest {
  expected_sha256: string | null
  summary_note?: string | null
}

export interface BackendAnnotationSaveResponse {
  candidate_key: string
  recording_id: number
  revision_number: number
  sha256: string
  parent_sha256: string | null
  review_status: VisionReviewStatus
  decision: VisionReviewDecision
  backup_rel_path: string | null
  snapshot_rel_path: string | null
  annotation: BackendAnnotationDocument
  saved_at: string
}

export interface BackendVisionReviewRevision {
  id: number
  candidate_id: number
  revision_number: number
  sha256: string
  parent_sha256: string | null
  review_status: VisionReviewStatus
  decision: VisionReviewDecision
  timestamp_mode: TimestampMode
  annotation_json: BackendAnnotationDocument
  snapshot_rel_path: string | null
  backup_rel_path: string | null
  summary_note: string | null
  created_at: string
}

export interface RevisionConflictInfo {
  message: string
  current_sha256: string | null
  current_revision_number: number | null
  expected_sha256: string | null
}

/**
 * UI-adapted view of a backend Vision Review candidate.
 * Never fabricates missing backend fields (e.g. recording_number, provisional_category).
 * Uses safe HTTP media endpoints rather than exposing relative or local filesystem paths.
 */
export interface CandidateView extends BackendVisionReviewCandidate {
  recording_filename: string
  clip_url: string
  thumbnail_url: string | null
  recording_media_url: string
  clip_offset_seconds: number
  has_dedicated_clip: boolean
  window_start_seconds: number
  window_end_seconds: number | null
  window_duration_seconds: number | null
}

/**
 * Normalized in-editor annotation draft.
 * Segment timestamps are held internally in source coordinates while editing on the
 * timeline, and converted cleanly to/from `timestamp_mode` (`source` | `clip`) when
 * loading from or saving to the backend.
 */
export interface AnnotationDraft {
  candidate_key: string
  review_status: VisionReviewStatus
  decision: VisionReviewDecision
  timestamp_mode: TimestampMode
  summary_note: string
  notes: string
  labels: string[]
  segments: BackendAnnotationSegment[]
}

export interface MediaProbeResult {
  ok: boolean
  status: number
  acceptRanges: string | null
  contentLength: number | null
  contentType: string | null
  message: string
}

export interface EditPlanSegment {
  segment_id: string
  source_event_id: string
  action: SegmentDecision
  label: string
  source_start_seconds: number | null
  source_end_seconds: number | null
  duration_seconds: number | null
  notes: string
  order: number
}

export interface ManualInstructionParseIssue {
  lineNumber: number
  rawLine: string
  message: string
}

export interface EditPlanJson {
  schema_version: '1.0'
  plan_id: string
  recording_id: number
  recording_filename: string
  candidate_key: string
  source_annotation_sha256: string | null
  creation_mode: EditPlanCreationMode
  instruction_source: 'manual' | 'natural_language'
  timestamp_reference: TimestampMode
  approval_status: 'draft' | 'approved'
  approved_at: string | null
  summary: {
    kept_segments: number
    trimmed_segments: number
    removed_segments: number
    original_duration_seconds: number | null
    kept_duration_seconds: number
  }
  manual_instructions_text: string
  ai_metadata: {
    enabled: false
    model: null
    status: 'pending_local_model'
    instructions_text: string
  }
  segments: EditPlanSegment[]
}
