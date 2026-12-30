import { ApiError, apiRequest, codeAcademyPath, type PaginatedResponse } from './apiClient.ts'
import {
  adaptProductionRun,
  adaptWorkflowInstance,
  adaptWorkflowStageInstance,
  resolveStageTransitionStatus,
  toBackendContentPayload,
  toBackendProductionRunUpdatePayload,
  toBackendTopicPayload,
  type ContentPieceWriteInput,
  type ProductionRunCreateInput,
  type ProductionRunUpdateInput,
  type TopicWriteInput,
} from './codeAcademyAdapter.ts'
import type {
  BackendProductionRun,
  BackendWorkflowInstance,
  BackendWorkflowStageInstance,
  CodeAcademyActorType,
  CodeAcademyContentStatus,
  CodeAcademyContentType,
  CodeAcademyStageAction,
  ContentPiece,
  ProductionRun,
  Topic,
  WorkflowActivityEvent,
  WorkflowInstance,
  WorkflowStage,
  WorkflowTemplate,
} from '../types/domain'

const DEFAULT_PAGE_LIMIT = 200
const MAX_PAGINATION_PAGES = 20

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value))
    }
  }
  const encoded = query.toString()
  return encoded ? `?${encoded}` : ''
}

async function fetchAllPages<T>(
  fetchPage: (limit: number, offset: number) => Promise<PaginatedResponse<T>>,
): Promise<T[]> {
  const collected: T[] = []
  let offset = 0
  for (let page = 0; page < MAX_PAGINATION_PAGES; page += 1) {
    const result = await fetchPage(DEFAULT_PAGE_LIMIT, offset)
    collected.push(...result.items)
    if (collected.length >= result.total || result.items.length === 0) {
      break
    }
    offset += result.items.length
  }
  return collected
}

export interface ListTopicsParams {
  status?: string
  search?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface ListContentPiecesParams {
  topicId?: number
  contentType?: CodeAcademyContentType | string
  status?: CodeAcademyContentStatus | string
  search?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface ListWorkflowTemplatesParams {
  contentType?: CodeAcademyContentType | string
  isActive?: boolean
  search?: string
  limit?: number
  offset?: number
}

export interface TransitionStageOptions {
  actorType?: CodeAcademyActorType
  actorName?: string
  notes?: string | null
  message?: string | null
}

export const codeAcademyApi = {
  // ---------------------------------------------------------------------------
  // Topics
  // ---------------------------------------------------------------------------
  listTopics: (params: ListTopicsParams = {}) => {
    const query = buildQuery({
      status: params.status,
      search: params.search?.trim(),
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    return apiRequest<PaginatedResponse<Topic>>(codeAcademyPath(`/topics${query}`))
  },

  listAllTopics: (params: Omit<ListTopicsParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) => codeAcademyApi.listTopics({ ...params, limit, offset })),

  getTopic: (id: number) => apiRequest<Topic>(codeAcademyPath(`/topics/${id}`)),

  createTopic: (input: TopicWriteInput) =>
    apiRequest<Topic>(codeAcademyPath('/topics'), {
      method: 'POST',
      body: JSON.stringify(toBackendTopicPayload(input)),
    }),

  updateTopic: (id: number, input: TopicWriteInput) =>
    apiRequest<Topic>(codeAcademyPath(`/topics/${id}`), {
      method: 'PATCH',
      body: JSON.stringify(toBackendTopicPayload(input)),
    }),

  deleteTopic: (id: number) =>
    apiRequest<void>(codeAcademyPath(`/topics/${id}`), { method: 'DELETE' }),

  // ---------------------------------------------------------------------------
  // Content Pieces
  // ---------------------------------------------------------------------------
  listContentPieces: (params: ListContentPiecesParams = {}) => {
    const query = buildQuery({
      topic_id: params.topicId,
      content_type: params.contentType,
      status: params.status,
      search: params.search?.trim(),
      sort_by: params.sortBy,
      sort_dir: params.sortDir,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    return apiRequest<PaginatedResponse<ContentPiece>>(codeAcademyPath(`/content-pieces${query}`))
  },

  listAllContentPieces: (params: Omit<ListContentPiecesParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) =>
      codeAcademyApi.listContentPieces({ ...params, limit, offset }),
    ),

  getContentPiece: (id: number) =>
    apiRequest<ContentPiece>(codeAcademyPath(`/content-pieces/${id}`)),

  createContentPiece: (input: ContentPieceWriteInput) =>
    apiRequest<ContentPiece>(codeAcademyPath('/content-pieces'), {
      method: 'POST',
      body: JSON.stringify(toBackendContentPayload(input)),
    }),

  updateContentPiece: (id: number, input: ContentPieceWriteInput) =>
    apiRequest<ContentPiece>(codeAcademyPath(`/content-pieces/${id}`), {
      method: 'PATCH',
      body: JSON.stringify(toBackendContentPayload(input)),
    }),

  deleteContentPiece: (id: number) =>
    apiRequest<void>(codeAcademyPath(`/content-pieces/${id}`), { method: 'DELETE' }),

  // ---------------------------------------------------------------------------
  // Production Runs (nested under /content-pieces/{content_piece_id}/production-runs)
  // ---------------------------------------------------------------------------
  listProductionRuns: async (
    contentPieceId: number,
    params: { status?: string; limit?: number; offset?: number } = {},
  ): Promise<PaginatedResponse<ProductionRun>> => {
    const query = buildQuery({
      status: params.status,
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    const response = await apiRequest<PaginatedResponse<BackendProductionRun>>(
      codeAcademyPath(`/content-pieces/${contentPieceId}/production-runs${query}`),
    )
    return {
      ...response,
      items: response.items.map((run) => adaptProductionRun(run, null)),
    }
  },

  listAllProductionRuns: (contentPieceId: number, status?: string) =>
    fetchAllPages((limit, offset) =>
      codeAcademyApi.listProductionRuns(contentPieceId, { status, limit, offset }),
    ),

  getProductionRun: async (productionRunId: number): Promise<ProductionRun> => {
    const run = await apiRequest<BackendProductionRun>(
      codeAcademyPath(`/production-runs/${productionRunId}`),
    )
    return adaptProductionRun(run, null)
  },

  createProductionRun: async (
    contentPieceId: number,
    input: ProductionRunCreateInput = {},
  ): Promise<ProductionRun> => {
    const run = await apiRequest<BackendProductionRun>(
      codeAcademyPath(`/content-pieces/${contentPieceId}/production-runs`),
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    )
    return adaptProductionRun(run, null)
  },

  updateProductionRun: async (
    productionRunId: number,
    input: ProductionRunUpdateInput,
  ): Promise<ProductionRun> => {
    const payload = toBackendProductionRunUpdatePayload(input)
    const run = await apiRequest<BackendProductionRun>(
      codeAcademyPath(`/production-runs/${productionRunId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    )
    return adaptProductionRun(run, null)
  },

  // ---------------------------------------------------------------------------
  // Workflow Templates & Instances
  // ---------------------------------------------------------------------------
  listWorkflowTemplates: (params: ListWorkflowTemplatesParams = {}) => {
    const query = buildQuery({
      content_type: params.contentType,
      is_active: params.isActive,
      search: params.search?.trim(),
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    return apiRequest<PaginatedResponse<WorkflowTemplate>>(
      codeAcademyPath(`/workflow-templates${query}`),
    )
  },

  listAllWorkflowTemplates: (params: Omit<ListWorkflowTemplatesParams, 'limit' | 'offset'> = {}) =>
    fetchAllPages((limit, offset) =>
      codeAcademyApi.listWorkflowTemplates({ ...params, limit, offset }),
    ),

  /**
   * Retrieves the workflow instance for a production run.
   * Returns `null` when the backend responds 404 (no workflow created yet),
   * never fabricating stages or auto-creating a workflow.
   */
  getWorkflowForRun: async (productionRunId: number): Promise<WorkflowInstance | null> => {
    try {
      const instance = await apiRequest<BackendWorkflowInstance>(
        codeAcademyPath(`/production-runs/${productionRunId}/workflow`),
      )
      return adaptWorkflowInstance(instance)
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return null
      }
      throw err
    }
  },

  createWorkflowForRun: async (
    productionRunId: number,
    templateId: number,
  ): Promise<WorkflowInstance> => {
    const instance = await apiRequest<BackendWorkflowInstance>(
      codeAcademyPath(`/production-runs/${productionRunId}/workflow`),
      {
        method: 'POST',
        body: JSON.stringify({ template_id: templateId }),
      },
    )
    return adaptWorkflowInstance(instance)
  },

  transitionStage: async (
    workflowInstanceId: number,
    stage: Pick<WorkflowStage, 'id' | 'requires_approval'>,
    action: CodeAcademyStageAction,
    options: TransitionStageOptions = {},
  ): Promise<WorkflowStage> => {
    const status = resolveStageTransitionStatus(action, stage)
    const body: Record<string, unknown> = {
      status,
      actor_type: options.actorType ?? 'human',
      actor_name: options.actorName ?? 'Local user',
    }
    if (options.notes !== undefined) body.notes = options.notes
    if (options.message !== undefined && options.message !== null) body.message = options.message

    const updated = await apiRequest<BackendWorkflowStageInstance>(
      codeAcademyPath(`/workflows/${workflowInstanceId}/stages/${stage.id}`),
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    )
    return adaptWorkflowStageInstance(updated)
  },

  updateStageNotes: async (
    workflowInstanceId: number,
    stageId: number,
    notes: string | null,
    options: Omit<TransitionStageOptions, 'notes'> = {},
  ): Promise<WorkflowStage> => {
    const body: Record<string, unknown> = {
      notes: typeof notes === 'string' ? notes.trim() || null : null,
      actor_type: options.actorType ?? 'human',
      actor_name: options.actorName ?? 'Local user',
    }
    if (options.message !== undefined && options.message !== null) body.message = options.message

    const updated = await apiRequest<BackendWorkflowStageInstance>(
      codeAcademyPath(`/workflows/${workflowInstanceId}/stages/${stageId}`),
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    )
    return adaptWorkflowStageInstance(updated)
  },

  listWorkflowActivity: (
    workflowInstanceId: number,
    params: { limit?: number; offset?: number } = {},
  ) => {
    const query = buildQuery({
      limit: params.limit ?? DEFAULT_PAGE_LIMIT,
      offset: params.offset ?? 0,
    })
    return apiRequest<PaginatedResponse<WorkflowActivityEvent>>(
      codeAcademyPath(`/workflows/${workflowInstanceId}/activity${query}`),
    )
  },

  listAllWorkflowActivity: (workflowInstanceId: number) =>
    fetchAllPages((limit, offset) =>
      codeAcademyApi.listWorkflowActivity(workflowInstanceId, { limit, offset }),
    ),
}
