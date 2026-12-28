import seedItems from '../data/calendarSeed.json' with { type: 'json' }
import type {
  CreateCalendarEventInput,
  UpdateCalendarEventInput,
} from './calendarAdapter.ts'
import type { CalendarEvent, ScopeFilter } from '../types/domain'

export type { CreateCalendarEventInput, UpdateCalendarEventInput }

export type CalendarMode = 'mock' | 'real'

const MOCK_STORAGE_KEY = 'developerhub.calendar.events.mock.v1'
const REAL_STORAGE_KEY = 'developerhub.calendar.events.real.v1'

export function getCalendarStorageKey(mode: CalendarMode): string {
  return mode === 'mock' ? MOCK_STORAGE_KEY : REAL_STORAGE_KEY
}

export interface CalendarRepository {
  /**
   * Mock mode seeds from calendarSeed.json inside an isolated storage key.
   * Real mode uses the unified /api/calendar/* backend endpoints via calendarApi
   * and NEVER loads illustrative seed fixtures.
   */
  list(mode?: CalendarMode): CalendarEvent[]
  create(input: CreateCalendarEventInput, mode?: CalendarMode): CalendarEvent
  update(id: string, patch: UpdateCalendarEventInput, mode?: CalendarMode): CalendarEvent | null
  remove(id: string, mode?: CalendarMode): void
}

function readStorage(mode: CalendarMode): CalendarEvent[] {
  const storageKey = getCalendarStorageKey(mode)
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) {
      if (mode === 'mock') {
        const seeded = (seedItems as CalendarEvent[]).map((item) => ({ ...item }))
        window.localStorage.setItem(storageKey, JSON.stringify(seeded))
        return seeded
      }
      return []
    }
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CalendarEvent[]) : []
  } catch {
    return mode === 'mock' ? (seedItems as CalendarEvent[]).map((item) => ({ ...item })) : []
  }
}

function writeStorage(items: CalendarEvent[], mode: CalendarMode): void {
  const storageKey = getCalendarStorageKey(mode)
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(items))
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
  return sortCalendarEvents(
    events.filter((item) => !item.completed && item.status !== 'cancelled' && item.date >= fromDate),
  ).slice(0, limit)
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
  list(mode: CalendarMode = 'real'): CalendarEvent[] {
    return sortCalendarEvents(readStorage(mode))
  },
  create(input: CreateCalendarEventInput, mode: CalendarMode = 'real'): CalendarEvent {
    const items = readStorage(mode)
    const status = input.status ?? 'scheduled'
    const created: CalendarEvent = {
      id: generateId(),
      service: input.service,
      title: input.title.trim(),
      date: input.date,
      time: input.time?.trim() || undefined,
      type: input.type,
      backendEventType: input.backendEventType,
      status,
      completed: status === 'completed',
      notes: input.notes?.trim() || undefined,
      createdAt: new Date().toISOString(),
      meta: input.meta,
    }
    const next = sortCalendarEvents([...items, created])
    writeStorage(next, mode)
    return created
  },
  update(id: string, patch: UpdateCalendarEventInput, mode: CalendarMode = 'real'): CalendarEvent | null {
    const items = readStorage(mode)
    const idx = items.findIndex((item) => item.id === id)
    if (idx === -1) return null
    const current = items[idx]
    const nextStatus =
      patch.status !== undefined
        ? patch.status
        : patch.completed !== undefined
          ? patch.completed
            ? 'completed'
            : 'scheduled'
          : (current.status ?? (current.completed ? 'completed' : 'scheduled'))
    const updated: CalendarEvent = {
      ...current,
      ...patch,
      title: patch.title !== undefined ? patch.title.trim() : current.title,
      time: patch.time !== undefined ? patch.time.trim() || undefined : current.time,
      notes: patch.notes !== undefined ? patch.notes.trim() || undefined : current.notes,
      status: nextStatus,
      completed: nextStatus === 'completed',
    }
    items[idx] = updated
    writeStorage(sortCalendarEvents(items), mode)
    return updated
  },
  remove(id: string, mode: CalendarMode = 'real'): void {
    const items = readStorage(mode).filter((item) => item.id !== id)
    writeStorage(items, mode)
  },
}
