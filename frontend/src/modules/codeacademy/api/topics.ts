
import { apiRequest } from './client'
import type { Topic } from '../types/topics'

export interface TopicCreate {
  title: string
  description: string | null
}

export interface TopicUpdate {
  title?: string
  description?: string | null
  status?: string
}

export function getTopics(): Promise<Topic[]> {
  return apiRequest<Topic[]>('/topics')
}

export function createTopic(data: TopicCreate): Promise<Topic> {
  return apiRequest<Topic>('/topics', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function updateTopic(
  id: number,
  data: TopicUpdate,
): Promise<Topic> {
  return apiRequest<Topic>(`/topics/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  })
}

export function deleteTopic(id: number): Promise<void> {
  return apiRequest<void>(`/topics/${id}`, {
    method: 'DELETE',
  })
}
