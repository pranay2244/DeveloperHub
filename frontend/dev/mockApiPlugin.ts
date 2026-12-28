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

type EvidenceDimension = {
  status: string
  supports_label: boolean | null
  observations: string[]
  evidence_refs: string[]
  context_needed: boolean
}

type VisionEvent = {
  event_id: string
  source_label: string
  event_label: string | null
  alternative_labels: string[]
  subcategory: string | null
  hypothesis_only: boolean
  annotation_status: string
  source_relative_start_seconds: number | null
  source_relative_end_seconds: number | null
  boundaries_status: string
  confidence: number | null
  visual_evidence: EvidenceDimension
  audio_dialogue_evidence: EvidenceDimension
  uncertainty_notes: string[]
  reviewer_notes: string
}

type VisionReviewHistoryItem = {
  reviewer_id: string
  reviewed_at: string
  status: string
  change_summary: string
}

type VisionCandidate = {
  candidate_id: string
  recording_id: number
  recording_number: number | null
  recording_filename: string
  position: number
  previous_candidate_id: string | null
  next_candidate_id: string | null
  review_clip_offset_seconds: number
  review_clip_url: string
  source_interval: { start_seconds: number; end_seconds_exclusive: number }
  provisional_category: string
  annotation: {
    annotation_status: string
    provisional_source_label: string
    confidence: number | null
    uncertainty_notes: string[]
    reviewer_notes: string
    events: VisionEvent[]
    review_history: VisionReviewHistoryItem[]
  }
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

export type MockRequest = {
  method?: string
  url?: string
  on: (event: string, listener: (chunk?: unknown) => void) => void
}

export type MockResponse = {
  statusCode: number
  setHeader: (name: string, value: string) => void
  end: (body?: string) => void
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

function blankEvidence(): EvidenceDimension {
  return {
    status: 'not_assessed',
    supports_label: null,
    observations: [],
    evidence_refs: [],
    context_needed: false,
  }
}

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

  const visionState: {
    sha256: string
    event_labels: string[]
    candidates: VisionCandidate[]
  } = {
    sha256: 'mock-rev-1',
    event_labels: ['combat', 'boss_fight', 'exploration', 'dialogue', 'menu', 'downtime'],
    candidates: [
      {
        candidate_id: 'MOCK-C001',
        recording_id: 1,
        recording_number: 1,
        recording_filename: 'mock-session-01.mp4',
        position: 1,
        previous_candidate_id: null,
        next_candidate_id: 'MOCK-C002',
        review_clip_offset_seconds: 10,
        review_clip_url: '/media/mock-session-01.mp4',
        source_interval: { start_seconds: 12, end_seconds_exclusive: 56 },
        provisional_category: 'combat',
        annotation: {
          annotation_status: 'provisional',
          provisional_source_label: 'mock opening encounter',
          confidence: 0.65,
          uncertainty_notes: ['Mock candidate for UI preview only; no local video attached.'],
          reviewer_notes: 'Trim idle inventory check in the middle segment.',
          events: [
            {
              event_id: 'MOCK-C001-E01',
              source_label: 'opening-action',
              event_label: 'combat',
              alternative_labels: ['exploration'],
              subcategory: null,
              hypothesis_only: false,
              annotation_status: 'provisional',
              source_relative_start_seconds: 12,
              source_relative_end_seconds: 28,
              boundaries_status: 'provisional',
              confidence: 0.72,
              visual_evidence: blankEvidence(),
              audio_dialogue_evidence: blankEvidence(),
              uncertainty_notes: [],
              reviewer_notes: 'Clean opening sequence.',
            },
            {
              event_id: 'MOCK-C001-E02',
              source_label: 'inventory-pause',
              event_label: 'menu',
              alternative_labels: ['downtime'],
              subcategory: null,
              hypothesis_only: true,
              annotation_status: 'provisional',
              source_relative_start_seconds: 28,
              source_relative_end_seconds: 39,
              boundaries_status: 'provisional',
              confidence: 0.5,
              visual_evidence: blankEvidence(),
              audio_dialogue_evidence: blankEvidence(),
              uncertainty_notes: [],
              reviewer_notes: 'Candidate to remove in final cut.',
            },
            {
              event_id: 'MOCK-C001-E03',
              source_label: 'final-push',
              event_label: 'boss_fight',
              alternative_labels: ['combat'],
              subcategory: null,
              hypothesis_only: false,
              annotation_status: 'provisional',
              source_relative_start_seconds: 39,
              source_relative_end_seconds: 56,
              boundaries_status: 'provisional',
              confidence: 0.85,
              visual_evidence: blankEvidence(),
              audio_dialogue_evidence: blankEvidence(),
              uncertainty_notes: [],
              reviewer_notes: 'Strong climax segment.',
            },
          ],
          review_history: [],
        },
      },
      {
        candidate_id: 'MOCK-C002',
        recording_id: 2,
        recording_number: 2,
        recording_filename: 'mock-session-02.mp4',
        position: 2,
        previous_candidate_id: 'MOCK-C001',
        next_candidate_id: 'MOCK-C003',
        review_clip_offset_seconds: 0,
        review_clip_url: '/media/mock-session-02.mp4',
        source_interval: { start_seconds: 40, end_seconds_exclusive: 82 },
        provisional_category: 'dialogue',
        annotation: {
          annotation_status: 'reviewed',
          provisional_source_label: 'mock story cutscene',
          confidence: 0.8,
          uncertainty_notes: [],
          reviewer_notes: 'Verified dialogue cue transitions.',
          events: [
            {
              event_id: 'MOCK-C002-E01',
              source_label: 'npc-briefing',
              event_label: 'dialogue',
              alternative_labels: [],
              subcategory: null,
              hypothesis_only: false,
              annotation_status: 'reviewed',
              source_relative_start_seconds: 40,
              source_relative_end_seconds: 64,
              boundaries_status: 'reviewed',
              confidence: 0.82,
              visual_evidence: blankEvidence(),
              audio_dialogue_evidence: blankEvidence(),
              uncertainty_notes: [],
              reviewer_notes: '',
            },
            {
              event_id: 'MOCK-C002-E02',
              source_label: 'corridor-walk',
              event_label: 'exploration',
              alternative_labels: ['downtime'],
              subcategory: null,
              hypothesis_only: false,
              annotation_status: 'reviewed',
              source_relative_start_seconds: 64,
              source_relative_end_seconds: 82,
              boundaries_status: 'reviewed',
              confidence: 0.74,
              visual_evidence: blankEvidence(),
              audio_dialogue_evidence: blankEvidence(),
              uncertainty_notes: [],
              reviewer_notes: '',
            },
          ],
          review_history: [],
        },
      },
      {
        candidate_id: 'MOCK-C003',
        recording_id: 3,
        recording_number: 3,
        recording_filename: 'mock-boss-run-03.mp4',
        position: 3,
        previous_candidate_id: 'MOCK-C002',
        next_candidate_id: null,
        review_clip_offset_seconds: 5,
        review_clip_url: '/media/mock-boss-run-03.mp4',
        source_interval: { start_seconds: 120, end_seconds_exclusive: 168 },
        provisional_category: 'boss_fight',
        annotation: {
          annotation_status: 'verified',
          provisional_source_label: 'mock boss victory',
          confidence: 0.96,
          uncertainty_notes: [],
          reviewer_notes: 'Approved for highlight reel.',
          events: [
            {
              event_id: 'MOCK-C003-E01',
              source_label: 'phase-two-finish',
              event_label: 'boss_fight',
              alternative_labels: [],
              subcategory: null,
              hypothesis_only: false,
              annotation_status: 'verified',
              source_relative_start_seconds: 120,
              source_relative_end_seconds: 168,
              boundaries_status: 'verified',
              confidence: 0.96,
              visual_evidence: blankEvidence(),
              audio_dialogue_evidence: blankEvidence(),
              uncertainty_notes: [],
              reviewer_notes: 'Clean victory finish.',
            },
          ],
          review_history: [],
        },
      },
    ],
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
    recordings,
    projects,
    visionState,
    reviewProjects,
    renderJobs,
  }
}

/**
 * Isolated in-memory mock handler for Google AI Studio preview mode (API_MODE=mock).
 * Mirrors the unified DeveloperHub FastAPI contracts. Never imported by src/ or mounted in real mode.
 */
export function createMockApiHandler(): MockMiddleware {
  const store = createInitialMockStore()
  let nextTopicId = store.topics.length + 1
  let nextContentId = store.content.length + 1
  let nextRunId = 1
  let nextWorkflowId = 1
  let nextStageId = 1
  let visionRevision = 1
  let nextReviewProjectNum = 102
  let nextDeliverableNum = 104
  let nextRenderNum = 1003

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
    const matchingCandidate = store.visionState.candidates.find((c) => recIds.includes(c.recording_id))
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
          : matchingCandidate?.candidate_id ?? store.visionState.candidates[0]?.candidate_id ?? null,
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

      // Vision Review routes hosted under the single GameCut backend prefix
      if (sub.startsWith('/api/vision-review/')) {
        const vrSub = sub.slice('/api/vision-review'.length)
        if (method === 'GET' && vrSub === '/state') {
          return sendJson(res, 200, store.visionState)
        }
        if (method === 'PUT' && vrSub === '/annotations') {
          const body = await readJson(req)
          if (body.expected_sha256 !== store.visionState.sha256) {
            return sendJson(res, 409, {
              error: 'Annotation file changed outside this session (mock conflict).',
            })
          }
          const candidateId = typeof body.candidate_id === 'string' ? body.candidate_id : ''
          const candidate = store.visionState.candidates.find((c) => c.candidate_id === candidateId)
          if (!candidate) {
            return sendJson(res, 404, { error: `Candidate not found: ${candidateId}` })
          }
          if (body.candidate && typeof body.candidate === 'object') {
            candidate.annotation = body.candidate as VisionCandidate['annotation']
          }
          visionRevision += 1
          store.visionState.sha256 = `mock-rev-${visionRevision}`
          return sendJson(res, 200, {
            candidate: candidate.annotation,
            sha256: store.visionState.sha256,
            backup_path: `in-memory://mock-backup-${visionRevision}.json`,
          })
        }
        if (method === 'GET' && vrSub.startsWith('/media/')) {
          return sendJson(res, 404, {
            error: 'Mock video media is not available in AI Studio preview mode.',
          })
        }
        return sendJson(res, 404, { error: `Mock Vision Review route not found: ${method} ${vrSub}` })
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
              : store.visionState.sha256,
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

      return sendJson(res, 404, { detail: `Mock GameCut route not found: ${method} ${sub}` })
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
        for (let i = store.runs.length - 1; i >= 0; i--) {
          if (ids.has(store.runs[i].content_piece_id)) store.runs.splice(i, 1)
        }
        for (let i = store.workflows.length - 1; i >= 0; i--) {
          if (removedRunIds.has(store.workflows[i].production_run_id)) store.workflows.splice(i, 1)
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
          if (body.topic_id !== undefined) item.topic_id = Number(body.topic_id)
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
          const run: ProductionRun = {
            id: nextRunId++,
            content_piece_id: pieceId,
            run_number: runNumber,
            status: typeof body.status === 'string' && body.status.trim() ? body.status.trim() : 'pending',
            notes: typeof body.notes === 'string' ? body.notes.trim() || null : null,
            started_at: typeof body.started_at === 'string' ? body.started_at : null,
            completed_at: typeof body.completed_at === 'string' ? body.completed_at : null,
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
          if (typeof body.status === 'string' && body.status.trim()) run.status = body.status.trim()
          if ('notes' in body) {
            run.notes = typeof body.notes === 'string' ? body.notes.trim() || null : null
          }
          if ('started_at' in body) {
            run.started_at = typeof body.started_at === 'string' ? body.started_at : null
          }
          if ('completed_at' in body) {
            run.completed_at = typeof body.completed_at === 'string' ? body.completed_at : null
          }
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
        if ('status' in body && body.status !== undefined) {
          const nextStatus = String(body.status)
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
          }
        }
        if ('notes' in body) {
          stage.notes = typeof body.notes === 'string' ? body.notes.trim() || null : null
        }
        stage.updated_at = new Date().toISOString()
        workflow.updated_at = stage.updated_at
        return sendJson(res, 200, stage)
      }

      return sendJson(res, 404, { code: 'not_found', detail: `Mock CodeAcademy route not found: ${method} ${sub}` })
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
