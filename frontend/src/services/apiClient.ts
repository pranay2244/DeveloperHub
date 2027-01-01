import type { HealthResponse } from '../types/domain'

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
  data?: Record<string, unknown>
}

export class ApiError extends Error {
  status: number
  code?: string
  detail?: ApiErrorDetail
  errors?: string[]
  data?: Record<string, unknown>

  constructor(status: number, message: string, options?: ApiErrorOptions) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = options?.code
    this.detail = options?.detail
    this.errors = options?.errors
    this.data = options?.data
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
  if (dbStatus !== 'ok' && dbStatus !== 'error') return false
  if (candidate.storage !== undefined && !Array.isArray(candidate.storage)) return false
  return true
}

export function buildApiErrorFromPayload(status: number, payload: unknown): ApiError {
  let message = `Request failed (${status})`
  let code: string | undefined
  let detail: ApiErrorDetail | undefined
  let errors: string[] | undefined
  let data: Record<string, unknown> | undefined

  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const record = payload as {
      code?: unknown
      detail?: unknown
      error?: unknown
      errors?: unknown
    }
    data = payload as Record<string, unknown>
    if (typeof record.code === 'string' && record.code.trim()) {
      code = record.code.trim()
    }

    if (isValidationDetailArray(record.detail)) {
      detail = record.detail
      errors = record.detail.map(formatValidationIssue)
      message = errors.join('; ')
    } else if (typeof record.detail === 'string' && record.detail.trim()) {
      detail = record.detail
      message = record.detail
    } else if (Array.isArray(record.errors) && record.errors.length > 0) {
      errors = record.errors.map((entry) =>
        typeof entry === 'string' ? entry : formatValidationIssue(entry as ValidationErrorDetail),
      )
      message = errors.join(' ')
    } else if (typeof record.error === 'string' && record.error.trim()) {
      detail = record.error
      message = record.error
    } else if (record.detail && typeof record.detail === 'object' && !Array.isArray(record.detail)) {
      detail = record.detail as Record<string, unknown>
      message = JSON.stringify(record.detail)
    }
  }

  return new ApiError(status, message, { code, detail, errors, data })
}

async function buildApiError(response: Response): Promise<ApiError> {
  let payload: unknown = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  return buildApiErrorFromPayload(response.status, payload)
}

const inFlightGetRequests = new Map<string, Promise<unknown>>()

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData
  const headers = isFormData
    ? { ...init?.headers }
    : { 'Content-Type': 'application/json', ...init?.headers }
  const response = await fetch(path, {
    ...init,
    headers,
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
export const pipelinePath = (path: string) => `/api/pipeline${path}`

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
