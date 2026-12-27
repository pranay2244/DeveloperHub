import { apiRequest } from './client'
import type { ProductionRun, WorkflowActivityEvent } from '../types/production'

export function getProductionRuns(contentPieceId: number): Promise<ProductionRun[]> {
  return apiRequest<ProductionRun[]>(
    `/production-runs?content_piece_id=${contentPieceId}`,
  )
}

export function createProductionRun(
  contentPieceId: number,
  notes?: string,
): Promise<ProductionRun> {
  return apiRequest<ProductionRun>('/production-runs', {
    method: 'POST',
    body: JSON.stringify({
      content_piece_id: contentPieceId,
      notes: notes ?? null,
    }),
  })
}

export function startWorkflow(workflowId: number): Promise<unknown> {
  return apiRequest(`/workflow-execution/${workflowId}/start`, {
    method: 'POST',
  })
}

export function getWorkflowActivity(
  workflowId: number,
): Promise<WorkflowActivityEvent[]> {
  return apiRequest<WorkflowActivityEvent[]>(
    `/workflow-execution/${workflowId}/activity`,
  )
}
