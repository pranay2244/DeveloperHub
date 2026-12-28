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

export interface RevisionFieldChange<T = string | number | null> {
  field: string
  label: string
  before: T
  after: T
}

export interface RevisionSegmentDiff {
  segment_id: string
  kind: 'added' | 'removed' | 'modified' | 'unchanged'
  before: BackendAnnotationSegment | null
  after: BackendAnnotationSegment | null
  changes: RevisionFieldChange[]
}

export interface RevisionSnapshot {
  label: string
  revision_number: number | null
  sha256: string | null
  parent_sha256: string | null
  created_at: string | null
  author: string | null
  review_status: VisionReviewStatus
  decision: VisionReviewDecision
  timestamp_mode: TimestampMode
  summary_note: string | null
  notes: string | null
  labels: string[]
  segments: BackendAnnotationSegment[]
  is_draft: boolean
}

export interface RevisionComparisonSummary {
  has_changes: boolean
  metadata_changes: number
  added_labels: number
  removed_labels: number
  added_segments: number
  removed_segments: number
  modified_segments: number
  unchanged_segments: number
}

export interface RevisionComparison {
  base: RevisionSnapshot
  target: RevisionSnapshot
  metadata_changes: RevisionFieldChange<string | null>[]
  added_labels: string[]
  removed_labels: string[]
  segment_diffs: RevisionSegmentDiff[]
  summary: RevisionComparisonSummary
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

export type ReviewAiAnalysisStatus = 'disabled' | 'queued' | 'running' | 'completed' | 'failed'
export type ReviewLifecycleStatus =
  | 'draft'
  | 'queued_for_ai'
  | 'manual_review'
  | 'in_review'
  | 'approved'
  | 'rendering'
  | 'rendered'
  | 'failed'
  | 'archived'
export type ReviewRenderStatus = 'not_started' | 'queued' | 'rendering' | 'completed' | 'failed'
export type ProposedEditSource = 'manual' | 'ai_proposal' | 'ai_alternative'
export type ProposedEditAction =
  | 'keep'
  | 'trim'
  | 'remove'
  | 'cut'
  | 'highlight'
  | 'reorder'
  | 'custom'
export type ProposedEditApprovalStatus = 'pending' | 'approved' | 'rejected'
export type EditPlanRevisionSource = 'manual' | 'ai_proposal' | 'approval_update'

export interface VisionReviewRecordingLink {
  id: number
  review_id: number
  recording_id: number
  sort_order: number
  created_at: string
  recording: BackendRecordingSummary
}

export interface VisionReviewProposedEdit {
  id: number
  review_id: number
  recording_id: number | null
  candidate_id: number | null
  source: ProposedEditSource
  action: ProposedEditAction
  title: string
  rationale: string | null
  start_seconds: number | null
  end_seconds: number | null
  approval_status: ProposedEditApprovalStatus
  alternative_group_key: string | null
  is_selected_alternative: boolean
  sort_order: number
  metadata_json: Record<string, unknown> | null
  created_at: string
  updated_at: string
}

export interface VisionReviewProposedEditCreate {
  recording_id?: number | null
  candidate_id?: number | null
  source?: ProposedEditSource
  action?: ProposedEditAction
  title: string
  rationale?: string | null
  start_seconds?: number | null
  end_seconds?: number | null
  alternative_group_key?: string | null
  is_selected_alternative?: boolean
  sort_order?: number
  metadata_json?: Record<string, unknown> | null
  expected_sha256?: string | null
}

export interface VisionReviewProposedEditUpdate {
  recording_id?: number | null
  action?: ProposedEditAction
  title?: string
  rationale?: string | null
  start_seconds?: number | null
  end_seconds?: number | null
  approval_status?: ProposedEditApprovalStatus
  alternative_group_key?: string | null
  is_selected_alternative?: boolean
  sort_order?: number
  metadata_json?: Record<string, unknown> | null
  expected_sha256?: string | null
}

export interface VisionReviewEditSummary {
  total: number
  pending: number
  approved: number
  rejected: number
  approval_progress_pct: number
}

export interface VisionReviewEditPlanRevision {
  id: number
  review_id: number
  revision_number: number
  sha256: string
  parent_sha256: string | null
  source: EditPlanRevisionSource
  lifecycle_status: ReviewLifecycleStatus
  instructions_snapshot: string | null
  plan_json: Record<string, unknown>
  summary_note: string | null
  created_at: string
}

export interface VisionReviewEditPlanRevisionCreate {
  expected_sha256: string | null
  source?: EditPlanRevisionSource
  summary_note?: string | null
}

export interface VisionReviewCreateInput {
  name: string
  recording_ids: number[]
  ai_review_enabled: boolean
  instructions?: string | null
  project_id?: number | null
  deliverable_id?: number | null
  scheduled_upload_at?: string | null
}

export interface VisionReviewCreatePayload {
  name: string
  recording_ids: number[]
  ai_review_enabled: boolean
  instructions?: string | null
  project_id?: number | null
  deliverable_id?: number | null
  scheduled_upload_at?: string | null
}

export interface VisionReviewUpdatePayload {
  name?: string
  instructions?: string | null
  ai_review_enabled?: boolean
  lifecycle_status?: ReviewLifecycleStatus
  project_id?: number | null
  deliverable_id?: number | null
  scheduled_upload_at?: string | null
  recording_ids?: number[]
}

export interface VisionReviewSummary {
  id: number
  name: string
  instructions: string | null
  ai_review_enabled: boolean
  ai_analysis_status: ReviewAiAnalysisStatus
  ai_analysis_error: string | null
  lifecycle_status: ReviewLifecycleStatus
  project_id: number | null
  deliverable_id: number | null
  production_id: number | null
  render_status: ReviewRenderStatus
  render_output_path: string | null
  scheduled_upload_at: string | null
  current_revision_number: number
  current_revision_sha256: string | null
  recording_count: number
  proposed_edit_count: number
  approved_edit_count: number
  rejected_edit_count: number
  pending_edit_count: number
  approval_progress_pct: number
  created_at: string
  updated_at: string
}

export interface VisionReviewDetail extends VisionReviewSummary {
  recordings: VisionReviewRecordingLink[]
  proposed_edits: VisionReviewProposedEdit[]
  edit_summary: VisionReviewEditSummary
}
