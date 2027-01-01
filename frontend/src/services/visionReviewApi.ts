import { apiRequest, gameCutPath, type PaginatedResponse } from './apiClient.ts'
import {
  adaptCandidate,
  buildCandidateClipUrl,
  buildCandidateThumbnailUrl,
  buildRecordingMediaUrl,
} from './visionReviewAdapter.ts'
import type {
  BackendAnnotationContractSaveRequest,
  BackendAnnotationSaveRequest,
  BackendAnnotationSaveResponse,
  BackendAnnotationStateResponse,
  BackendCandidateReopenRequest,
  BackendVisionReviewCandidate,
  BackendVisionReviewCandidateCreate,
  BackendVisionReviewRevision,
  BackendVisionReviewStateResponse,
  CandidateView,
  MediaProbeResult,
  ReviewAiAnalysisStatus,
  ReviewLifecycleStatus,
  VisionReviewCreatePayload,
  VisionReviewDecision,
  VisionReviewDetail,
  VisionReviewEditPlanRevision,
  VisionReviewEditPlanRevisionCreate,
  VisionReviewProposedEdit,
  VisionReviewProposedEditCreate,
  VisionReviewProposedEditUpdate,
  VisionReviewStatus,
  VisionReviewSummary,
  VisionReviewUpdatePayload,
} from '../types/visionReview'

const VISION_BASE = '/vision-review'

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value))
    }
  }
  const encoded = query.toString()
  return encoded ? `?${encoded}` : ''
}

export interface VisionReviewStateParams {
  projectId?: number
  recordingId?: number
}

export interface ListReviewsParams {
  lifecycleStatus?: ReviewLifecycleStatus
  completedOnly?: boolean
  aiAnalysisStatus?: ReviewAiAnalysisStatus
  projectId?: number
  search?: string
  limit?: number
  offset?: number
}

export interface ListCandidatesParams {
  recordingId?: number
  projectId?: number
  deliverableId?: number
  reviewStatus?: VisionReviewStatus
  decision?: VisionReviewDecision
  search?: string
  limit?: number
  offset?: number
}

export interface AdaptedVisionReviewState {
  candidates: CandidateView[]
  recordings: BackendVisionReviewStateResponse['recordings']
  status_counts: Record<string, number>
  total_candidates: number
  media_roots_configured: number
}

/**
 * Unified Vision Review API client targeting /api/gamecut/vision-review/*.
 * Reviews are the primary editing & approval unit; legacy candidate endpoints remain supported.
 */
export const visionReviewApi = {
  listReviews: (params: ListReviewsParams = {}): Promise<PaginatedResponse<VisionReviewSummary>> => {
    const query = buildQuery({
      lifecycle_status: params.lifecycleStatus,
      completed_only: params.completedOnly ? 'true' : undefined,
      ai_analysis_status: params.aiAnalysisStatus,
      project_id: params.projectId,
      search: params.search?.trim(),
      limit: params.limit,
      offset: params.offset,
    })
    return apiRequest<PaginatedResponse<VisionReviewSummary>>(
      gameCutPath(`${VISION_BASE}/reviews${query}`),
      { cache: 'no-store' },
    )
  },

  getReview: (reviewId: number): Promise<VisionReviewDetail> =>
    apiRequest<VisionReviewDetail>(gameCutPath(`${VISION_BASE}/reviews/${reviewId}`), {
      cache: 'no-store',
    }),

  createReview: (payload: VisionReviewCreatePayload): Promise<VisionReviewDetail> =>
    apiRequest<VisionReviewDetail>(gameCutPath(`${VISION_BASE}/reviews`), {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateReview: (
    reviewId: number,
    payload: VisionReviewUpdatePayload,
  ): Promise<VisionReviewDetail> =>
    apiRequest<VisionReviewDetail>(gameCutPath(`${VISION_BASE}/reviews/${reviewId}`), {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  enqueueAiAnalysis: (reviewId: number): Promise<VisionReviewDetail> =>
    apiRequest<VisionReviewDetail>(gameCutPath(`${VISION_BASE}/reviews/${reviewId}/analyze`), {
      method: 'POST',
    }),

  deleteReview: (reviewId: number): Promise<void> =>
    apiRequest<void>(gameCutPath(`${VISION_BASE}/reviews/${reviewId}`), {
      method: 'DELETE',
    }),

  addProposedEdit: (
    reviewId: number,
    payload: VisionReviewProposedEditCreate,
  ): Promise<VisionReviewProposedEdit> =>
    apiRequest<VisionReviewProposedEdit>(gameCutPath(`${VISION_BASE}/reviews/${reviewId}/edits`), {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProposedEdit: (
    reviewId: number,
    editId: number,
    payload: VisionReviewProposedEditUpdate,
  ): Promise<VisionReviewProposedEdit> =>
    apiRequest<VisionReviewProposedEdit>(
      gameCutPath(`${VISION_BASE}/reviews/${reviewId}/edits/${editId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),

  listReviewRevisions: (reviewId: number): Promise<VisionReviewEditPlanRevision[]> =>
    apiRequest<VisionReviewEditPlanRevision[]>(
      gameCutPath(`${VISION_BASE}/reviews/${reviewId}/revisions`),
      { cache: 'no-store' },
    ),

  getReviewRevision: (
    reviewId: number,
    revisionNumber: number,
  ): Promise<VisionReviewEditPlanRevision> =>
    apiRequest<VisionReviewEditPlanRevision>(
      gameCutPath(`${VISION_BASE}/reviews/${reviewId}/revisions/${revisionNumber}`),
      { cache: 'no-store' },
    ),

  saveReviewRevision: (
    reviewId: number,
    payload: VisionReviewEditPlanRevisionCreate,
  ): Promise<VisionReviewEditPlanRevision> =>
    apiRequest<VisionReviewEditPlanRevision>(
      gameCutPath(`${VISION_BASE}/reviews/${reviewId}/revisions`),
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  getState: async (params: VisionReviewStateParams = {}): Promise<AdaptedVisionReviewState> => {
    const query = buildQuery({
      project_id: params.projectId,
      recording_id: params.recordingId,
    })
    const raw = await apiRequest<BackendVisionReviewStateResponse>(
      gameCutPath(`${VISION_BASE}/state${query}`),
      { cache: 'no-store' },
    )
    const recordingById = new Map(raw.recordings.map((rec) => [rec.id, rec]))
    return {
      candidates: raw.candidates.map((cand) =>
        adaptCandidate(cand, recordingById.get(cand.recording_id) ?? null),
      ),
      recordings: raw.recordings,
      status_counts: raw.status_counts ?? {},
      total_candidates: raw.total_candidates,
      media_roots_configured: raw.media_roots_configured,
    }
  },

  listCandidates: async (
    params: ListCandidatesParams = {},
  ): Promise<PaginatedResponse<CandidateView>> => {
    const query = buildQuery({
      recording_id: params.recordingId,
      project_id: params.projectId,
      deliverable_id: params.deliverableId,
      review_status: params.reviewStatus,
      decision: params.decision,
      search: params.search?.trim(),
      limit: params.limit,
      offset: params.offset,
    })
    const raw = await apiRequest<PaginatedResponse<BackendVisionReviewCandidate>>(
      gameCutPath(`${VISION_BASE}/candidates${query}`),
    )
    return {
      ...raw,
      items: raw.items.map((cand) => adaptCandidate(cand)),
    }
  },

  getCandidate: async (candidateKey: string): Promise<CandidateView> => {
    const encoded = encodeURIComponent(candidateKey)
    const raw = await apiRequest<BackendVisionReviewCandidate>(
      gameCutPath(`${VISION_BASE}/candidates/${encoded}`),
    )
    return adaptCandidate(raw)
  },

  createCandidate: async (payload: BackendVisionReviewCandidateCreate): Promise<CandidateView> => {
    const created = await apiRequest<BackendVisionReviewCandidate>(
      gameCutPath(`${VISION_BASE}/candidates`),
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )
    return adaptCandidate(created)
  },

  getAnnotationState: (candidateKey: string) => {
    const encoded = encodeURIComponent(candidateKey)
    return apiRequest<BackendAnnotationStateResponse>(
      gameCutPath(`${VISION_BASE}/candidates/${encoded}/annotations`),
      { cache: 'no-store' },
    )
  },

  saveAnnotation: (payload: BackendAnnotationContractSaveRequest) =>
    apiRequest<BackendAnnotationSaveResponse>(gameCutPath(`${VISION_BASE}/annotations`), {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  saveCandidateAnnotation: (candidateKey: string, payload: BackendAnnotationSaveRequest) => {
    const encoded = encodeURIComponent(candidateKey)
    return apiRequest<BackendAnnotationSaveResponse>(
      gameCutPath(`${VISION_BASE}/candidates/${encoded}/annotations`),
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    )
  },

  reopenCandidate: (candidateKey: string, payload: BackendCandidateReopenRequest) => {
    const encoded = encodeURIComponent(candidateKey)
    return apiRequest<BackendAnnotationSaveResponse>(
      gameCutPath(`${VISION_BASE}/candidates/${encoded}/reopen`),
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    )
  },

  listRevisions: (candidateKey: string) => {
    const encoded = encodeURIComponent(candidateKey)
    return apiRequest<BackendVisionReviewRevision[]>(
      gameCutPath(`${VISION_BASE}/candidates/${encoded}/revisions`),
      { cache: 'no-store' },
    )
  },

  getRevision: (candidateKey: string, revisionNumber: number) => {
    const encoded = encodeURIComponent(candidateKey)
    return apiRequest<BackendVisionReviewRevision>(
      gameCutPath(`${VISION_BASE}/candidates/${encoded}/revisions/${revisionNumber}`),
    )
  },

  probeMedia: async (url: string): Promise<MediaProbeResult> => {
    try {
      const response = await fetch(url, { method: 'HEAD', cache: 'no-store' })
      const acceptRanges = response.headers.get('accept-ranges')
      const rawLength = response.headers.get('content-length')
      const contentLength = rawLength !== null && /^\d+$/.test(rawLength) ? Number(rawLength) : null
      const contentType = response.headers.get('content-type')
      if (response.ok) {
        return {
          ok: true,
          status: response.status,
          acceptRanges,
          contentLength,
          contentType,
          message: acceptRanges === 'bytes' ? 'Stream ready (Range supported).' : 'Stream ready.',
        }
      }
      let message = `Media unavailable (HTTP ${response.status}).`
      if (response.status === 503) {
        message = 'Media storage root is not configured or volume is offline (503).'
      } else if (response.status === 404) {
        message = 'Media file was not found in approved backend media roots (404).'
      } else if (response.status === 416) {
        message = 'Requested byte range could not be satisfied (416).'
      }
      return {
        ok: false,
        status: response.status,
        acceptRanges,
        contentLength,
        contentType,
        message,
      }
    } catch {
      return {
        ok: false,
        status: 0,
        acceptRanges: null,
        contentLength: null,
        contentType: null,
        message: 'Could not reach the backend media endpoint.',
      }
    }
  },
}

export { buildCandidateClipUrl, buildCandidateThumbnailUrl, buildRecordingMediaUrl }
export {
  buildCandidateEditPlan,
  cloneDraft,
  computeReviewApprovalProgress,
  formatClock,
  formatSeconds,
  fromDisplayTime,
  parseClockToSeconds,
  parseManualInstructions,
  segmentsToEditPlanSegments,
  serializeSegmentsToManualInstructions,
  toBackendCreateReviewPayload,
  toDisplayTime,
  validateAnnotationDraft,
  validateCreateReviewInput,
} from './visionReviewAdapter.ts'
