import { apiRequest, type PaginatedResponse } from './apiClient.ts'
import {
  buildUtcDateRange,
  parseBackendEventId,
  resolveBrowserTimeZone,
  toBackendCreatePayload,
  toBackendUpdatePayload,
  toFrontendCalendarEvent,
  type CreateCalendarEventInput,
  type UpdateCalendarEventInput,
} from './calendarAdapter.ts'
import type {
  BackendCalendarEvent,
  BackendCalendarEventType,
  CalendarEvent,
  CalendarEventStatus,
  CalendarService,
} from '../types/domain'

const CALENDAR_BASE = '/api/calendar'
const DEFAULT_PAGE_LIMIT = 200
const MAX_PAGINATION_PAGES = 20

export interface ListCalendarEventsParams {
  startAtFrom?: string
  startAtTo?: string
  fromDate?: string | null
  toDate?: string | null
  timeZone?: string
  service?: CalendarService
  eventType?: BackendCalendarEventType
  status?: CalendarEventStatus
  sourceType?: string
  sourceId?: string
  search?: string
  limit?: number
  offset?: number
}

export interface CalendarEventListResult {
  items: CalendarEvent[]
  total: number
  limit: number
  offset: number
}

function buildListQuery(params: ListCalendarEventsParams = {}): string {
  const query = new URLSearchParams()
  const timeZone = params.timeZone ?? resolveBrowserTimeZone()
  const range =
    params.startAtFrom || params.startAtTo
      ? { startAtFrom: params.startAtFrom, startAtTo: params.startAtTo }
      : buildUtcDateRange(params.fromDate ?? null, params.toDate ?? null, timeZone)

  if (range.startAtFrom) query.set('start_at_from', range.startAtFrom)
  if (range.startAtTo) query.set('start_at_to', range.startAtTo)
  if (params.service) query.set('service', params.service)
  if (params.eventType) query.set('event_type', params.eventType)
  if (params.status) query.set('status', params.status)
  if (params.sourceType) query.set('source_type', params.sourceType)
  if (params.sourceId) query.set('source_id', params.sourceId)
  if (params.search?.trim()) query.set('search', params.search.trim())

  const limit = params.limit ?? DEFAULT_PAGE_LIMIT
  const offset = params.offset ?? 0
  query.set('limit', String(limit))
  query.set('offset', String(offset))

  const encoded = query.toString()
  return encoded ? `?${encoded}` : ''
}

export const calendarApi = {
  async listEvents(params: ListCalendarEventsParams = {}): Promise<CalendarEventListResult> {
    const response = await apiRequest<PaginatedResponse<BackendCalendarEvent>>(
      `${CALENDAR_BASE}/events${buildListQuery(params)}`,
    )
    return {
      items: response.items.map(toFrontendCalendarEvent),
      total: response.total,
      limit: response.limit,
      offset: response.offset,
    }
  },

  async listAllEvents(
    params: Omit<ListCalendarEventsParams, 'limit' | 'offset'> = {},
  ): Promise<CalendarEvent[]> {
    const collected: CalendarEvent[] = []
    let offset = 0
    for (let page = 0; page < MAX_PAGINATION_PAGES; page += 1) {
      const result = await calendarApi.listEvents({
        ...params,
        limit: DEFAULT_PAGE_LIMIT,
        offset,
      })
      collected.push(...result.items)
      if (collected.length >= result.total || result.items.length === 0) {
        break
      }
      offset += result.items.length
    }
    return collected
  },

  async getEvent(id: string | number): Promise<CalendarEvent> {
    const numericId = typeof id === 'number' ? id : parseBackendEventId(id)
    const response = await apiRequest<BackendCalendarEvent>(
      `${CALENDAR_BASE}/events/${numericId}`,
    )
    return toFrontendCalendarEvent(response)
  },

  async createEvent(
    input: CreateCalendarEventInput,
    timeZone: string = resolveBrowserTimeZone(),
  ): Promise<CalendarEvent> {
    const payload = toBackendCreatePayload(input, timeZone)
    const response = await apiRequest<BackendCalendarEvent>(`${CALENDAR_BASE}/events`, {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    return toFrontendCalendarEvent(response)
  },

  async updateEvent(
    id: string | number,
    patch: UpdateCalendarEventInput,
    existing?: CalendarEvent,
    timeZone: string = resolveBrowserTimeZone(),
  ): Promise<CalendarEvent> {
    const numericId = typeof id === 'number' ? id : parseBackendEventId(id)
    const payload = toBackendUpdatePayload(patch, existing, timeZone)
    const response = await apiRequest<BackendCalendarEvent>(
      `${CALENDAR_BASE}/events/${numericId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    )
    return toFrontendCalendarEvent(response)
  },

  async updateEventStatus(
    id: string | number,
    status: CalendarEventStatus,
  ): Promise<CalendarEvent> {
    const numericId = typeof id === 'number' ? id : parseBackendEventId(id)
    const response = await apiRequest<BackendCalendarEvent>(
      `${CALENDAR_BASE}/events/${numericId}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      },
    )
    return toFrontendCalendarEvent(response)
  },

  async deleteEvent(id: string | number): Promise<void> {
    const numericId = typeof id === 'number' ? id : parseBackendEventId(id)
    await apiRequest<void>(`${CALENDAR_BASE}/events/${numericId}`, {
      method: 'DELETE',
    })
  },

  async listSourceEvents(
    sourceType: string,
    sourceId: string,
    params: { limit?: number; offset?: number } = {},
  ): Promise<CalendarEventListResult> {
    const query = new URLSearchParams()
    query.set('limit', String(params.limit ?? DEFAULT_PAGE_LIMIT))
    query.set('offset', String(params.offset ?? 0))
    const response = await apiRequest<PaginatedResponse<BackendCalendarEvent>>(
      `${CALENDAR_BASE}/sources/${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}/events?${query.toString()}`,
    )
    return {
      items: response.items.map(toFrontendCalendarEvent),
      total: response.total,
      limit: response.limit,
      offset: response.offset,
    }
  },
}
