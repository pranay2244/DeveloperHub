
import { apiRequest } from './client'
import type {
  ContentPiece,
  ContentPieceCreate,
  ContentPieceUpdate,
  ContentStatus,
  ContentType,
} from '../types/content'

interface ContentFilters {
  topic_id?: number
  content_type?: ContentType
  status?: ContentStatus
  offset?: number
  limit?: number
}

export function getContentPieces(
  filters: ContentFilters = {},
): Promise<ContentPiece[]> {
  const params = new URLSearchParams()

  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined) {
      params.set(key, String(value))
    }
  })

  const query = params.toString()
  return apiRequest<ContentPiece[]>(
    `/content${query ? `?${query}` : ''}`,
  )
}

export function getContentPiece(id: number): Promise<ContentPiece> {
  return apiRequest<ContentPiece>(`/content/${id}`)
}

export function createContentPiece(
  data: ContentPieceCreate,
): Promise<ContentPiece> {
  return apiRequest<ContentPiece>('/content', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateContentPiece(
  id: number,
  data: ContentPieceUpdate,
): Promise<ContentPiece> {
  return apiRequest<ContentPiece>(`/content/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

export function deleteContentPiece(id: number): Promise<void> {
  return apiRequest<void>(`/content/${id}`, {
    method: 'DELETE',
  })
}
