import type {
  BackendProductionRun,
  BackendWorkflowInstance,
  BackendWorkflowStageInstance,
  CodeAcademyContentStatus,
  CodeAcademyContentType,
  CodeAcademyStageAction,
  CodeAcademyStageStatus,
  ProductionRun,
  WorkflowInstance,
  WorkflowStage,
} from '../types/domain'

export interface TopicWriteInput {
  title: string
  description?: string | null
  status?: string
}

export interface ContentPieceWriteInput {
  topic_id: number
  title: string
  description?: string | null
  content_type: CodeAcademyContentType | string
  target_duration_seconds?: number | null
  status?: CodeAcademyContentStatus | string
}

export interface ProductionRunCreateInput {
  run_number?: number | null
  status?: string
  notes?: string | null
  started_at?: string | null
  completed_at?: string | null
}

export interface ProductionRunUpdateInput {
  status?: string
  notes?: string | null
  started_at?: string | null
  completed_at?: string | null
}

export interface StageActionDescriptor {
  action: CodeAcademyStageAction
  label: string
  targetStatus: CodeAcademyStageStatus
  variant: 'primary' | 'secondary'
}

export const ALLOWED_STAGE_TRANSITIONS: Record<
  CodeAcademyStageStatus,
  ReadonlySet<CodeAcademyStageStatus>
> = {
  pending: new Set<CodeAcademyStageStatus>(['in_progress', 'skipped']),
  in_progress: new Set<CodeAcademyStageStatus>([
    'awaiting_approval',
    'completed',
    'failed',
    'skipped',
  ]),
  awaiting_approval: new Set<CodeAcademyStageStatus>(['completed', 'in_progress', 'failed']),
  failed: new Set<CodeAcademyStageStatus>(['in_progress', 'skipped']),
  skipped: new Set<CodeAcademyStageStatus>(['pending', 'in_progress']),
  completed: new Set<CodeAcademyStageStatus>(['in_progress']),
}

export function normalizeNullableText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export function normalizeTargetDuration(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isFinite(parsed) || parsed <= 0 || !Number.isInteger(parsed)) {
    throw new Error('Target duration must be a positive whole number of seconds.')
  }
  return parsed
}

export const TOPIC_STATUS_OPTIONS = ['active', 'paused', 'archived'] as const
export const CONTENT_STATUS_OPTIONS: readonly CodeAcademyContentStatus[] = [
  'idea',
  'planned',
  'in_production',
  'completed',
  'published',
  'archived',
]
export const PRODUCTION_RUN_STATUS_OPTIONS = [
  'pending',
  'in_progress',
  'completed',
  'failed',
  'cancelled',
] as const

export function withCurrentOption(baseOptions: readonly string[], current?: string | null): string[] {
  const trimmed = current?.trim()
  if (!trimmed || baseOptions.includes(trimmed)) return [...baseOptions]
  return [trimmed, ...baseOptions]
}

export interface WorkflowProgressSummary {
  total: number
  completed: number
  inProgress: number
  awaitingApproval: number
  failed: number
  skipped: number
  pending: number
  percent: number
}

export function computeWorkflowProgress(
  workflow: WorkflowInstance | null | undefined,
): WorkflowProgressSummary {
  const stages = workflow?.stages ?? []
  const total = stages.length
  let completed = 0
  let inProgress = 0
  let awaitingApproval = 0
  let failed = 0
  let skipped = 0
  let pending = 0

  for (const stage of stages) {
    if (stage.status === 'completed') completed += 1
    else if (stage.status === 'in_progress') inProgress += 1
    else if (stage.status === 'awaiting_approval') awaitingApproval += 1
    else if (stage.status === 'failed') failed += 1
    else if (stage.status === 'skipped') skipped += 1
    else pending += 1
  }

  return {
    total,
    completed,
    inProgress,
    awaitingApproval,
    failed,
    skipped,
    pending,
    percent: total > 0 ? Math.round((completed / total) * 100) : 0,
  }
}

export function normalizeIsoTimestamp(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Timestamp must be a valid ISO date/time.')
  }
  return parsed.toISOString()
}

export function toBackendProductionRunUpdatePayload(
  input: ProductionRunUpdateInput,
): ProductionRunUpdateInput {
  const payload: ProductionRunUpdateInput = {}
  if (input.status !== undefined) {
    const trimmedStatus = input.status.trim()
    if (!trimmedStatus) {
      throw new Error('Production run status cannot be empty.')
    }
    payload.status = trimmedStatus
  }
  if ('notes' in input) {
    payload.notes = normalizeNullableText(input.notes)
  }
  if ('started_at' in input) {
    payload.started_at = normalizeIsoTimestamp(input.started_at)
  }
  if ('completed_at' in input) {
    payload.completed_at = normalizeIsoTimestamp(input.completed_at)
  }
  if (payload.started_at && payload.completed_at) {
    if (new Date(payload.completed_at).getTime() < new Date(payload.started_at).getTime()) {
      throw new Error('Completed time cannot be earlier than started time.')
    }
  }
  return payload
}

export function toBackendTopicPayload(
  input: TopicWriteInput,
): { title: string; description: string | null; status?: string } {
  const payload: { title: string; description: string | null; status?: string } = {
    title: input.title.trim(),
    description: normalizeNullableText(input.description),
  }
  if (input.status !== undefined) {
    const trimmedStatus = input.status.trim()
    if (!trimmedStatus) {
      throw new Error('Topic status cannot be empty.')
    }
    payload.status = trimmedStatus
  }
  return payload
}

export function toBackendContentPayload(input: ContentPieceWriteInput): {
  topic_id: number
  title: string
  description: string | null
  content_type: string
  target_duration_seconds: number | null
  status?: string
} {
  const payload: {
    topic_id: number
    title: string
    description: string | null
    content_type: string
    target_duration_seconds: number | null
    status?: string
  } = {
    topic_id: input.topic_id,
    title: input.title.trim(),
    description: normalizeNullableText(input.description),
    content_type: input.content_type,
    target_duration_seconds: normalizeTargetDuration(input.target_duration_seconds),
  }
  if (input.status !== undefined) {
    payload.status = input.status
  }
  return payload
}

export function adaptWorkflowStageInstance(
  stage: BackendWorkflowStageInstance,
): WorkflowStage {
  return {
    id: stage.id,
    workflow_instance_id: stage.workflow_instance_id,
    stage_key: stage.stage_key,
    name: stage.name,
    description: stage.description,
    position: stage.position,
    execution_type: stage.execution_type,
    completion_criteria: stage.completion_criteria,
    is_required: stage.is_required,
    requires_approval: stage.requires_approval,
    status: stage.status,
    notes: stage.notes,
    depends_on_stage_instance_ids: [...(stage.depends_on_stage_instance_ids ?? [])],
    created_at: stage.created_at,
    updated_at: stage.updated_at,
  }
}

export function adaptWorkflowInstance(instance: BackendWorkflowInstance): WorkflowInstance {
  const orderedStages = [...(instance.stage_instances ?? [])]
    .sort((a, b) => a.position - b.position || a.id - b.id)
    .map(adaptWorkflowStageInstance)

  return {
    id: instance.id,
    production_run_id: instance.production_run_id,
    template_id: instance.template_id,
    template_name: instance.template_name,
    template_version: instance.template_version,
    status: instance.status,
    created_at: instance.created_at,
    updated_at: instance.updated_at,
    stages: orderedStages,
  }
}

export function adaptProductionRun(
  run: BackendProductionRun,
  workflow: WorkflowInstance | null = null,
): ProductionRun {
  return {
    id: run.id,
    content_piece_id: run.content_piece_id,
    run_number: run.run_number,
    status: run.status,
    notes: run.notes,
    started_at: run.started_at,
    completed_at: run.completed_at,
    created_at: run.created_at,
    workflow_instance: workflow,
  }
}

/**
 * Resolves the target backend WorkflowStageInstance status for a UI action.
 * Respects `requires_approval`: stages that do not require approval transition
 * directly from `in_progress` to `completed` (backend rejects `awaiting_approval`).
 */
export function resolveStageTransitionStatus(
  action: CodeAcademyStageAction,
  stage: Pick<WorkflowStage, 'requires_approval'>,
): CodeAcademyStageStatus {
  switch (action) {
    case 'start':
      return 'in_progress'
    case 'complete':
      return stage.requires_approval ? 'awaiting_approval' : 'completed'
    case 'approve':
      return 'completed'
    case 'fail':
      return 'failed'
    case 'skip':
      return 'skipped'
  }
}

export function getIncompletePrerequisites(
  stage: WorkflowStage,
  allStages: WorkflowStage[],
): WorkflowStage[] {
  const prereqIds = stage.depends_on_stage_instance_ids ?? []
  if (!prereqIds.length) return []
  const byId = new Map(allStages.map((entry) => [entry.id, entry]))
  return prereqIds
    .map((id) => byId.get(id))
    .filter((prereq): prereq is WorkflowStage => prereq !== undefined && prereq.status !== 'completed')
}

/**
 * Returns the valid stage actions allowed from the stage's current status
 * under backend `ALLOWED_STAGE_TRANSITIONS`, `is_required`, and `requires_approval` rules.
 */
export function getAvailableStageActions(stage: WorkflowStage): StageActionDescriptor[] {
  const allowed = ALLOWED_STAGE_TRANSITIONS[stage.status] ?? new Set<CodeAcademyStageStatus>()
  const actions: StageActionDescriptor[] = []

  if (allowed.has('in_progress')) {
    const startLabel =
      stage.status === 'failed'
        ? 'Retry'
        : stage.status === 'completed' || stage.status === 'awaiting_approval'
          ? 'Reopen'
          : 'Start'
    actions.push({
      action: 'start',
      label: startLabel,
      targetStatus: 'in_progress',
      variant: 'secondary',
    })
  }

  if (stage.status === 'in_progress') {
    const targetStatus = resolveStageTransitionStatus('complete', stage)
    if (allowed.has(targetStatus)) {
      actions.push({
        action: 'complete',
        label: stage.requires_approval ? 'Request approval' : 'Complete',
        targetStatus,
        variant: 'primary',
      })
    }
  }

  if (stage.status === 'awaiting_approval' && allowed.has('completed')) {
    actions.push({
      action: 'approve',
      label: 'Approve',
      targetStatus: 'completed',
      variant: 'primary',
    })
  }

  if (allowed.has('failed')) {
    actions.push({
      action: 'fail',
      label: 'Fail',
      targetStatus: 'failed',
      variant: 'secondary',
    })
  }

  if (allowed.has('skipped') && stage.is_required === false) {
    actions.push({
      action: 'skip',
      label: 'Skip',
      targetStatus: 'skipped',
      variant: 'secondary',
    })
  }

  return actions
}
