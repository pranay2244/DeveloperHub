export type WorkflowStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled'

export type WorkflowStageStatus =
  | 'pending'
  | 'in_progress'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'skipped'

export interface WorkflowStage {
  id: number
  stage_key: string
  name: string
  description: string | null
  position: number
  execution_type: string
  completion_criteria: string | null
  is_required: boolean
  requires_approval: boolean
  status: WorkflowStageStatus
  notes: string | null
  depends_on_stage_instance_ids: number[]
}

export interface WorkflowInstance {
  id: number
  template_id: number | null
  template_name: string
  template_version: number
  status: WorkflowStatus
  created_at: string
  started_at: string | null
  completed_at: string | null
  stages: WorkflowStage[]
}

export interface ProductionRun {
  id: number
  content_piece_id: number
  run_number: number
  status: string
  notes: string | null
  created_at: string
  started_at: string | null
  completed_at: string | null
  workflow_instance: WorkflowInstance
}

export interface WorkflowActivityEvent {
  id: number
  workflow_instance_id: number
  stage_instance_id: number | null
  event_type: string
  actor_type: 'human' | 'ai' | 'system'
  actor_name: string | null
  message: string
  created_at: string
}
