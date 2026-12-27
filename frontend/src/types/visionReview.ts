export type ReviewStatus = 'provisional' | 'reviewed' | 'verified'
export type TimestampMode = 'source' | 'clip_local'
export type SegmentDecision = 'keep' | 'trim' | 'remove'
export type EditPlanCreationMode = 'ai_generate' | 'modify_existing' | 'manual'

export interface EvidenceDimension {
  status: string
  supports_label: boolean | null
  observations: string[]
  evidence_refs: string[]
  context_needed: boolean
}

export interface VisionEvent {
  event_id: string
  source_label: string
  event_label: string | null
  alternative_labels: string[]
  subcategory: string | null
  hypothesis_only: boolean
  annotation_status: ReviewStatus
  source_relative_start_seconds: number | null
  source_relative_end_seconds: number | null
  boundaries_status: string
  confidence: number | null
  visual_evidence: EvidenceDimension
  audio_dialogue_evidence: EvidenceDimension
  uncertainty_notes: string[]
  reviewer_notes: string
}

export interface VisionReviewHistoryItem {
  reviewer_id: string
  reviewed_at: string
  status: ReviewStatus
  change_summary: string
}

export interface VisionAnnotation {
  annotation_status: ReviewStatus
  provisional_source_label: string
  confidence: number | null
  uncertainty_notes: string[]
  reviewer_notes: string
  events: VisionEvent[]
  review_history: VisionReviewHistoryItem[]
  [key: string]: unknown
}

export interface VisionCandidate {
  candidate_id: string
  recording_id: number
  recording_number: number | null
  recording_filename: string
  position: number
  previous_candidate_id: string | null
  next_candidate_id: string | null
  review_clip_offset_seconds: number
  review_clip_url: string
  thumbnail_url?: string | null
  source_interval: {
    start_seconds: number
    end_seconds_exclusive: number
  }
  provisional_category: string
  annotation: VisionAnnotation
}

export interface VisionReviewStateResponse {
  sha256: string
  event_labels: string[]
  candidates: VisionCandidate[]
}

export interface SaveAnnotationPayload {
  expected_sha256: string
  candidate_id: string
  candidate: VisionAnnotation
  timestamp_mode: TimestampMode
}

export interface SaveAnnotationResponse {
  candidate: VisionAnnotation
  sha256: string
  backup_path: string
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
  candidate_id: string
  source_annotation_sha256: string
  creation_mode: EditPlanCreationMode
  instruction_source: 'manual' | 'natural_language'
  timestamp_reference: TimestampMode
  approval_status: 'draft' | 'approved'
  approved_at: string | null
  summary: {
    kept_segments: number
    trimmed_segments: number
    removed_segments: number
    original_duration_seconds: number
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
