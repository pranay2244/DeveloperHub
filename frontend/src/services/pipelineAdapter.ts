import {
  adaptWorkflowInstance,
  adaptWorkflowStageInstance,
  computeWorkflowProgress,
  getAvailableStageActions,
  getIncompletePrerequisites,
  type StageActionDescriptor,
  type WorkflowProgressSummary,
} from './codeAcademyAdapter.ts'
import type {
  BackendWorkflowStageInstance,
  CodeAcademyStageStatus,
  ContentPiece,
  WorkflowStage,
} from '../types/domain'
import type {
  PipelineInitiateInput,
  PipelinePublishInput,
  PipelineRunView,
  PipelineStageUpdateInput,
  PipelineVisionReviewCreateInput,
} from '../types/pipeline'

export function validateExternalPublishUrl(raw: string): string {
  const cleaned = raw.trim()
  if (!cleaned) {
    throw new Error('Published URL is required.')
  }
  let parsed: URL
  try {
    parsed = new URL(cleaned)
  } catch {
    throw new Error('Published URL must be a valid http:// or https:// address.')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw new Error('Published URL must be a valid http:// or https:// address.')
  }
  return cleaned
}

export function isSafeExternalLink(url: string | null | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url.trim())
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname)
  } catch {
    return false
  }
}

export function normalizeOptionalText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export function toBackendInitiatePayload(
  input: PipelineInitiateInput = {},
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  if (input.production_run_id !== undefined && input.production_run_id !== null) {
    payload.production_run_id = input.production_run_id
  }
  if (input.run_number !== undefined && input.run_number !== null) {
    payload.run_number = input.run_number
  }
  if (input.template_id !== undefined && input.template_id !== null) {
    payload.template_id = input.template_id
  }
  const projectName = normalizeOptionalText(input.project_name)
  if (projectName) payload.project_name = projectName
  const deliverableTitle = normalizeOptionalText(input.deliverable_title)
  if (deliverableTitle) payload.deliverable_title = deliverableTitle
  const notes = normalizeOptionalText(input.notes)
  if (notes) payload.notes = notes
  if (input.target_publish_at) payload.target_publish_at = input.target_publish_at
  if (input.schedule_start_at) payload.schedule_start_at = input.schedule_start_at
  if (input.schedule_end_at) payload.schedule_end_at = input.schedule_end_at
  if (input.all_day !== undefined) payload.all_day = input.all_day
  if (input.timezone) payload.timezone = input.timezone
  if (input.actor_type) payload.actor_type = input.actor_type
  const actorName = normalizeOptionalText(input.actor_name)
  if (actorName) payload.actor_name = actorName
  return payload
}

export function toBackendVisionReviewPayload(
  input: PipelineVisionReviewCreateInput = {},
): Record<string, unknown> {
  const payload: Record<string, unknown> = {}
  const name = normalizeOptionalText(input.name)
  if (name) payload.name = name
  const instructions = normalizeOptionalText(input.instructions)
  if (instructions) payload.instructions = instructions
  if (input.ai_review_enabled !== undefined) {
    payload.ai_review_enabled = input.ai_review_enabled
  }
  if (input.recording_ids && input.recording_ids.length > 0) {
    payload.recording_ids = [...input.recording_ids]
  }
  if (input.scheduled_upload_at) {
    payload.scheduled_upload_at = input.scheduled_upload_at
  }
  if (input.actor_type) payload.actor_type = input.actor_type
  const actorName = normalizeOptionalText(input.actor_name)
  if (actorName) payload.actor_name = actorName
  return payload
}

export function toBackendStageUpdatePayload(
  input: PipelineStageUpdateInput,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    actor_type: input.actor_type ?? 'human',
    actor_name: normalizeOptionalText(input.actor_name) ?? 'Local user',
  }
  if (input.status !== undefined) payload.status = input.status
  if ('notes' in input) payload.notes = normalizeOptionalText(input.notes)
  const message = normalizeOptionalText(input.message)
  if (message) payload.message = message
  return payload
}

export function toBackendPublishPayload(input: PipelinePublishInput): Record<string, unknown> {
  const externalUrl = validateExternalPublishUrl(input.external_url)
  const externalVideoId = input.external_video_id.trim()
  if (!externalVideoId) {
    throw new Error('External video ID is required.')
  }
  const payload: Record<string, unknown> = {
    external_url: externalUrl,
    external_video_id: externalVideoId,
    actor_type: input.actor_type ?? 'human',
    actor_name: normalizeOptionalText(input.actor_name) ?? 'Local user',
  }
  if (input.published_at) payload.published_at = input.published_at
  if (input.deliverable_id !== undefined && input.deliverable_id !== null) {
    payload.deliverable_id = input.deliverable_id
  }
  const notes = normalizeOptionalText(input.notes)
  if (notes) payload.notes = notes
  return payload
}

export function formatPipelineStatus(status: string | null | undefined): string {
  if (!status) return 'Unknown'
  return status
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

export function getPipelineStatusClass(status: string | null | undefined): string {
  switch (status) {
    case 'completed':
    case 'published':
    case 'approved':
    case 'rendered':
      return 'run-status-completed'
    case 'in_progress':
    case 'in_review':
    case 'in_production':
    case 'rendering':
      return 'run-status-in_progress'
    case 'awaiting_approval':
    case 'paused':
    case 'queued_for_ai':
      return 'run-status-awaiting_approval'
    case 'failed':
    case 'cancelled':
      return 'run-status-failed'
    case 'skipped':
    case 'archived':
      return 'run-status-skipped'
    default:
      return 'run-status-pending'
  }
}

export function getStageStatusLabel(status: CodeAcademyStageStatus): string {
  switch (status) {
    case 'awaiting_approval':
      return 'Awaiting approval'
    case 'in_progress':
      return 'In progress'
    case 'completed':
      return 'Completed'
    case 'failed':
      return 'Failed'
    case 'skipped':
      return 'Skipped'
    default:
      return 'Pending'
  }
}

export function computePipelineRunProgress(view: PipelineRunView): WorkflowProgressSummary {
  if (!view.workflow) {
    return {
      total: 0,
      completed: 0,
      inProgress: 0,
      awaitingApproval: 0,
      failed: 0,
      skipped: 0,
      pending: 0,
      percent: 0,
    }
  }
  return computeWorkflowProgress(adaptWorkflowInstance(view.workflow))
}

export function isContentPieceEligibleToInitiate(piece: ContentPiece): boolean {
  return piece.status !== 'archived'
}

export function getPipelineStageActions(stage: BackendWorkflowStageInstance): StageActionDescriptor[] {
  return getAvailableStageActions(adaptWorkflowStageInstance(stage))
}

export function getPipelineIncompletePrerequisites(
  stage: BackendWorkflowStageInstance,
  allStages: BackendWorkflowStageInstance[],
): WorkflowStage[] {
  return getIncompletePrerequisites(
    adaptWorkflowStageInstance(stage),
    allStages.map(adaptWorkflowStageInstance),
  )
}
