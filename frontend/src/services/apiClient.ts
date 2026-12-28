import type {
  ContentPiece,
  HealthResponse,
  ProductionRun,
  Project,
  Recording,
  Topic,
} from '../types/domain'

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  limit: number
  offset: number
}

export interface ValidationErrorDetail {
  loc?: Array<string | number>
  msg: string
  type?: string
  input?: unknown
}

export type ApiErrorDetail = string | ValidationErrorDetail[] | Record<string, unknown>

export interface ApiErrorOptions {
  code?: string
  detail?: ApiErrorDetail
  errors?: string[]
}

export class ApiError extends Error {
  status: number
  code?: string
  detail?: ApiErrorDetail
  errors?: string[]

  constructor(status: number, message: string, options?: ApiErrorOptions) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = options?.code
    this.detail = options?.detail
    this.errors = options?.errors
  }
}

export interface HealthCheckResult {
  health: HealthResponse
  isMockMode: boolean
  httpStatus: number
}

const VALIDATION_LOC_PREFIXES = new Set(['body', 'query', 'path', 'header', 'cookie'])

function formatValidationIssue(issue: ValidationErrorDetail): string {
  const msg = typeof issue.msg === 'string' && issue.msg.trim() ? issue.msg.trim() : 'Invalid value'
  if (!Array.isArray(issue.loc) || issue.loc.length === 0) return msg
  const loc =
    issue.loc.length > 1 && VALIDATION_LOC_PREFIXES.has(String(issue.loc[0]))
      ? issue.loc.slice(1)
      : issue.loc
  const fieldPath = loc.map(String).filter(Boolean).join('.')
  return fieldPath ? `${fieldPath}: ${msg}` : msg
}

function isValidationDetailArray(value: unknown): value is ValidationErrorDetail[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => entry !== null && typeof entry === 'object' && 'msg' in entry)
  )
}

function isHealthResponse(value: unknown): value is HealthResponse {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  if (candidate.status !== 'ok' && candidate.status !== 'degraded') return false
  if (typeof candidate.service !== 'string' || typeof candidate.environment !== 'string') {
    return false
  }
  const db = candidate.database
  if (!db || typeof db !== 'object') return false
  const dbStatus = (db as Record<string, unknown>).status
  return dbStatus === 'ok' || dbStatus === 'error'
}

async function buildApiError(response: Response): Promise<ApiError> {
  let message = `Request failed (${response.status})`
  let code: string | undefined
  let detail: ApiErrorDetail | undefined
  let errors: string[] | undefined

  try {
    const payload = (await response.json()) as {
      code?: unknown
      detail?: unknown
      error?: unknown
      errors?: unknown
    }
    if (typeof payload.code === 'string' && payload.code.trim()) {
      code = payload.code.trim()
    }

    if (isValidationDetailArray(payload.detail)) {
      detail = payload.detail
      errors = payload.detail.map(formatValidationIssue)
      message = errors.join('; ')
    } else if (typeof payload.detail === 'string' && payload.detail.trim()) {
      detail = payload.detail
      message = payload.detail
    } else if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      errors = payload.errors.map((entry) =>
        typeof entry === 'string' ? entry : formatValidationIssue(entry as ValidationErrorDetail),
      )
      message = errors.join(' ')
    } else if (typeof payload.error === 'string' && payload.error.trim()) {
      detail = payload.error
      message = payload.error
    } else if (payload.detail && typeof payload.detail === 'object' && !Array.isArray(payload.detail)) {
      detail = payload.detail as Record<string, unknown>
      message = JSON.stringify(payload.detail)
    }
  } catch {
    // Keep status fallback message
  }

  return new ApiError(response.status, message, { code, detail, errors })
}

const inFlightGetRequests = new Map<string, Promise<unknown>>()

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) {
    throw await buildApiError(response)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const canDedupe = method === 'GET' && !init?.signal
  if (!canDedupe) {
    return fetchJson<T>(path, init)
  }

  const existing = inFlightGetRequests.get(path)
  if (existing) {
    return existing as Promise<T>
  }

  const request = fetchJson<T>(path, init).finally(() => {
    inFlightGetRequests.delete(path)
  })
  inFlightGetRequests.set(path, request)
  return request
}

export const gameCutPath = (path: string) => `/api/gamecut${path}`
export const codeAcademyPath = (path: string) => `/api/codeacademy${path}`

let inFlightHealthCheck: Promise<HealthCheckResult> | null = null

export const healthApi = {
  get: () => apiRequest<HealthResponse>('/api/health'),
  check: (): Promise<HealthCheckResult> => {
    if (inFlightHealthCheck) return inFlightHealthCheck
    const request = (async (): Promise<HealthCheckResult> => {
      const response = await fetch('/api/health', {
        headers: { 'Content-Type': 'application/json' },
      })
      const isMockMode = response.headers.get('x-developerhub-api-mode') === 'mock'
      if (response.ok || response.status === 503) {
        let payload: unknown = null
        try {
          payload = await response.json()
        } catch {
          payload = null
        }
        if (isHealthResponse(payload)) {
          return { health: payload, isMockMode, httpStatus: response.status }
        }
      }
      throw await buildApiError(response)
    })().finally(() => {
      inFlightHealthCheck = null
    })
    inFlightHealthCheck = request
    return request
  },
}

export const gameCutApi = {
  listRecordings: (limit = 100) =>
    apiRequest<{ items: Recording[] }>(gameCutPath(`/api/recordings?limit=${limit}`)),
  listProjects: () => apiRequest<Project[]>(gameCutPath('/api/projects')),
}

export const codeAcademyApi = {
  listTopics: (limit = 100) => apiRequest<Topic[]>(codeAcademyPath(`/topics?limit=${limit}`)),
  createTopic: (input: { title: string; description: string | null }) =>
    apiRequest<Topic>(codeAcademyPath('/topics'), {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateTopic: (id: number, input: { title: string; description: string | null }) =>
    apiRequest<Topic>(codeAcademyPath(`/topics/${id}`), {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteTopic: (id: number) =>
    apiRequest<void>(codeAcademyPath(`/topics/${id}`), { method: 'DELETE' }),

  listContent: (limit = 100) =>
    apiRequest<ContentPiece[]>(codeAcademyPath(`/content?limit=${limit}`)),
  createContent: (input: {
    title: string
    description: string
    topic_id: number
    content_type: string
    target_duration_seconds: number | null
  }) =>
    apiRequest<ContentPiece>(codeAcademyPath('/content'), {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateContent: (
    id: number,
    input: {
      title: string
      description: string
      topic_id: number
      content_type: string
      target_duration_seconds: number | null
    },
  ) =>
    apiRequest<ContentPiece>(codeAcademyPath(`/content/${id}`), {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  listProductionRuns: (contentPieceId: number) =>
    apiRequest<ProductionRun[]>(
      codeAcademyPath(`/production-runs?content_piece_id=${contentPieceId}`),
    ),
  createProductionRun: (contentPieceId: number) =>
    apiRequest<ProductionRun>(codeAcademyPath('/production-runs'), {
      method: 'POST',
      body: JSON.stringify({ content_piece_id: contentPieceId }),
    }),
  transitionStage: (stageId: number, action: 'start' | 'complete' | 'approve') =>
    apiRequest<{ id: number; name: string; status: string }>(
      codeAcademyPath(`/workflow-execution/stages/${stageId}/${action}`),
      {
        method: 'POST',
        body: JSON.stringify({ actor_type: 'human', actor_name: 'Local user' }),
      },
    ),
}
