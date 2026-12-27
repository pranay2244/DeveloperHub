import type { ContentPiece, ProductionRun, Project, Recording, Topic } from '../types/domain'

export class ApiError extends Error {
  status: number
  errors?: string[]

  constructor(status: number, message: string, errors?: string[]) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.errors = errors
  }
}

const inFlightGetRequests = new Map<string, Promise<unknown>>()

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) {
    let message = `Request failed (${response.status})`
    let errors: string[] | undefined
    try {
      const payload = (await response.json()) as {
        detail?: string
        error?: string
        errors?: string[]
      }
      if (Array.isArray(payload.errors) && payload.errors.length) {
        errors = payload.errors
        message = payload.errors.join(' ')
      } else {
        message = payload.detail || payload.error || message
      }
    } catch {
      // Keep status fallback message
    }
    throw new ApiError(response.status, message, errors)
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

export const gameCutApi = {
  health: () => apiRequest<{ status: string; mode?: string }>(gameCutPath('/health')),
  listRecordings: (limit = 100) =>
    apiRequest<{ items: Recording[] }>(gameCutPath(`/api/recordings?limit=${limit}`)),
  listProjects: () => apiRequest<Project[]>(gameCutPath('/api/projects')),
}

export const codeAcademyApi = {
  health: () => apiRequest<{ status: string; mode?: string }>(codeAcademyPath('/health')),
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
