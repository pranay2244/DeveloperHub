import seedItems from '../data/calendarSeed.json'
import type { CalendarEvent, CalendarEventType, ScopeFilter, ServiceId } from '../types/domain'

const STORAGE_KEY = 'developerhub.calendar.events.v1'

export interface CreateCalendarEventInput {
  service: ServiceId
  title: string
  date: string
  time?: string
  type: CalendarEventType
  notes?: string
  meta?: CalendarEvent['meta']
}

export interface UpdateCalendarEventInput extends Partial<CreateCalendarEventInput> {
  completed?: boolean
}

export interface CalendarRepository {
  /**
   * TODO(unified-db): Replace localStorage persistence with REST calls to the
   * shared `calendar_events` table (e.g. GET/POST /api/workspace/calendar-events)
   * once GameCut and CodeAcademy share a unified database.
   */
  list(): CalendarEvent[]
  create(input: CreateCalendarEventInput): CalendarEvent
  update(id: string, patch: UpdateCalendarEventInput): CalendarEvent | null
  remove(id: string): void
}

function readStorage(): CalendarEvent[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      const seeded = (seedItems as CalendarEvent[]).map((item) => ({ ...item }))
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded))
      return seeded
    }
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CalendarEvent[]) : []
  } catch {
    return (seedItems as CalendarEvent[]).map((item) => ({ ...item }))
  }
}

function writeStorage(items: CalendarEvent[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items))
  } catch {
    // Ignore storage quota or sandbox errors gracefully
  }
}

export function sortCalendarEvents(events: CalendarEvent[]): CalendarEvent[] {
  return [...events].sort((a, b) => {
    const dateCompare = a.date.localeCompare(b.date)
    if (dateCompare !== 0) return dateCompare
    return (a.time ?? '23:59').localeCompare(b.time ?? '23:59')
  })
}

export function filterEventsByScope(events: CalendarEvent[], scope: ScopeFilter): CalendarEvent[] {
  if (scope === 'all') return sortCalendarEvents(events)
  return sortCalendarEvents(events.filter((item) => item.service === scope))
}

export function getUpcomingEvents(events: CalendarEvent[], fromDate: string, limit = 5): CalendarEvent[] {
  return sortCalendarEvents(events.filter((item) => !item.completed && item.date >= fromDate)).slice(0, limit)
}

export function todayIsoDate(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `evt-${crypto.randomUUID()}`
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export const calendarRepository: CalendarRepository = {
  list(): CalendarEvent[] {
    return sortCalendarEvents(readStorage())
  },
  create(input: CreateCalendarEventInput): CalendarEvent {
    const items = readStorage()
    const created: CalendarEvent = {
      id: generateId(),
      service: input.service,
      title: input.title.trim(),
      date: input.date,
      time: input.time?.trim() || undefined,
      type: input.type,
      completed: false,
      notes: input.notes?.trim() || undefined,
      createdAt: new Date().toISOString(),
      meta: input.meta,
    }
    const next = sortCalendarEvents([...items, created])
    writeStorage(next)
    return created
  },
  update(id: string, patch: UpdateCalendarEventInput): CalendarEvent | null {
    const items = readStorage()
    const idx = items.findIndex((item) => item.id === id)
    if (idx === -1) return null
    const updated: CalendarEvent = {
      ...items[idx],
      ...patch,
      title: patch.title !== undefined ? patch.title.trim() : items[idx].title,
      time: patch.time !== undefined ? patch.time.trim() || undefined : items[idx].time,
      notes: patch.notes !== undefined ? patch.notes.trim() || undefined : items[idx].notes,
    }
    items[idx] = updated
    writeStorage(sortCalendarEvents(items))
    return updated
  },
  remove(id: string): void {
    const items = readStorage().filter((item) => item.id !== id)
    writeStorage(items)
  },
}
