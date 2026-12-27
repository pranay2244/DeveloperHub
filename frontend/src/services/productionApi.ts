import { apiRequest, gameCutPath } from './apiClient'
import type {
  CreateDeliverableInput,
  CreateReviewProjectInput,
  DeliverableLifecycle,
  EditPlanRevision,
  PublishingDetails,
  RenderJob,
  ReviewDeliverable,
  ReviewProject,
  UpdateDeliverableInput,
} from '../types/production'
import type { EditPlanJson } from '../types/visionReview'

/**
 * GameCut Review Projects, Revisions, Renders, and Publishing API client.
 * Uses the central /api/gamecut proxy path with zero hardcoded hosts or ports.
 *
 * NOTE: In Google AI Studio mock mode, /frontend/dev/mockApiPlugin.ts serves these
 * routes in memory (clearly tagged is_mock: true). In local real mode, wire matching
 * FastAPI endpoints into the existing GameCut backend on port 8001 as documented in
 * /docs/gamecut-production-workflow.md.
 */
export const productionApi = {
  listProjects: () => apiRequest<ReviewProject[]>(gameCutPath('/api/review-projects')),

  createProject: (input: CreateReviewProjectInput) =>
    apiRequest<ReviewProject>(gameCutPath('/api/review-projects'), {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  addDeliverable: (projectId: string, input: CreateDeliverableInput) =>
    apiRequest<ReviewDeliverable>(
      gameCutPath(`/api/review-projects/${encodeURIComponent(projectId)}/deliverables`),
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    ),

  updateDeliverable: (projectId: string, deliverableId: string, input: UpdateDeliverableInput) =>
    apiRequest<ReviewDeliverable>(
      gameCutPath(
        `/api/review-projects/${encodeURIComponent(projectId)}/deliverables/${encodeURIComponent(deliverableId)}`,
      ),
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    ),

  saveRevision: (
    projectId: string,
    deliverableId: string,
    input: {
      plan: EditPlanJson
      source_annotation_sha256: string
      summary_note?: string
      approve: boolean
    },
  ) =>
    apiRequest<EditPlanRevision>(
      gameCutPath(
        `/api/review-projects/${encodeURIComponent(projectId)}/deliverables/${encodeURIComponent(deliverableId)}/revisions`,
      ),
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    ),

  reopenForReview: (projectId: string, deliverableId: string, reason?: string) =>
    apiRequest<ReviewDeliverable>(
      gameCutPath(
        `/api/review-projects/${encodeURIComponent(projectId)}/deliverables/${encodeURIComponent(deliverableId)}/reopen`,
      ),
      {
        method: 'POST',
        body: JSON.stringify({ reason: reason ?? '' }),
      },
    ),

  listRenders: () => apiRequest<RenderJob[]>(gameCutPath('/api/renders')),

  createRender: (input: {
    project_id: string
    deliverable_id: string
    simulate_failure?: boolean
  }) =>
    apiRequest<RenderJob>(gameCutPath('/api/renders'), {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  retryRender: (renderId: string) =>
    apiRequest<RenderJob>(gameCutPath(`/api/renders/${encodeURIComponent(renderId)}/retry`), {
      method: 'POST',
    }),

  publishDeliverable: (
    projectId: string,
    deliverableId: string,
    input: {
      publishing: Omit<PublishingDetails, 'updated_at' | 'last_error' | 'scheduled_calendar_event_id' | 'is_mock'>
      calendar_event_id?: string | null
      simulate_failure?: boolean
    },
  ) =>
    apiRequest<ReviewDeliverable>(
      gameCutPath(
        `/api/review-projects/${encodeURIComponent(projectId)}/deliverables/${encodeURIComponent(deliverableId)}/publish`,
      ),
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    ),
}

export const LIFECYCLE_LABELS: Record<DeliverableLifecycle, string> = {
  planned: 'Planned',
  in_review: 'In Review',
  done: 'Done',
  rendering: 'Rendering',
  rendered: 'Rendered',
  ready_to_upload: 'Ready to Upload',
  scheduled: 'Scheduled',
  published: 'Published',
}

export function getLifecycleTone(
  lifecycle: DeliverableLifecycle,
): 'muted' | 'warn' | 'info' | 'ok' | 'accent' {
  switch (lifecycle) {
    case 'planned':
      return 'muted'
    case 'in_review':
      return 'warn'
    case 'done':
      return 'accent'
    case 'rendering':
      return 'info'
    case 'rendered':
      return 'info'
    case 'ready_to_upload':
      return 'ok'
    case 'scheduled':
      return 'info'
    case 'published':
      return 'ok'
  }
}

export function getProjectProgress(project: ReviewProject): {
  done: number
  total: number
  readyToUpload: number
  scheduledOrPublished: number
  pct: number
} {
  const total = project.deliverables.length
  const done = project.deliverables.filter((d) => d.review_done).length
  const readyToUpload = project.deliverables.filter((d) => d.lifecycle === 'ready_to_upload').length
  const scheduledOrPublished = project.deliverables.filter(
    (d) => d.lifecycle === 'scheduled' || d.lifecycle === 'published',
  ).length
  const pct = total > 0 ? Math.round((done / total) * 100) : 0
  return { done, total, readyToUpload, scheduledOrPublished, pct }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes)) return '—'
  if (bytes >= 1_073_741_824) return `${(bytes / 1_073_741_824).toFixed(2)} GB`
  return `${Math.round(bytes / 1_048_576)} MB`
}

export function isActiveDeliverable(deliverable: ReviewDeliverable): boolean {
  return deliverable.lifecycle !== 'scheduled' && deliverable.lifecycle !== 'published'
}
