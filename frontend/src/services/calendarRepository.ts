import seedItems from '../data/calendarSeed.json' with { type: 'json' }
import {
  assertValidEventWindow,
  isValidIanaTimeZone,
  localDateTimeToUtcIso,
  resolveBrowserTimeZone,
  type CreateCalendarEventInput,
  type UpdateCalendarEventInput,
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
  get(id: string, mode?: CalendarMode): CalendarEvent | null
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
  get(id: string, mode: CalendarMode = 'real'): CalendarEvent | null {
    return readStorage(mode).find((item) => item.id === id) ?? null
  },
  create(input: CreateCalendarEventInput, mode: CalendarMode = 'real'): CalendarEvent {
    const cleanTitle = input.title.trim()
    if (!cleanTitle) {
      throw new Error("Field 'title' cannot be empty.")
    }
    if (input.timezone !== undefined && !isValidIanaTimeZone(input.timezone)) {
      throw new Error(`Invalid IANA timezone identifier: '${input.timezone}'.`)
    }
    const timezone = input.timezone ?? resolveBrowserTimeZone()
    const rawTime = input.time?.trim() || undefined
    let allDay: boolean
    let effectiveTime: string | undefined
    if (input.allDay === true) {
      allDay = true
      effectiveTime = undefined
    } else if (input.allDay === false) {
      if (!rawTime) {
        throw new Error('Start time is required for timed events.')
      }
      allDay = false
      effectiveTime = rawTime
    } else {
      allDay = !rawTime
      effectiveTime = rawTime
    }
    const startAt = localDateTimeToUtcIso(input.date, effectiveTime, timezone)
    assertValidEventWindow(startAt, input.endAt)

    const items = readStorage(mode)
    const status = input.status ?? 'scheduled'
    const created: CalendarEvent = {
      id: generateId(),
      service: input.service,
      title: cleanTitle,
      date: input.date,
      time: effectiveTime,
      allDay,
      timezone,
      endAt: input.endAt ?? null,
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
    if (patch.title !== undefined && !patch.title.trim()) {
      throw new Error("Field 'title' cannot be empty.")
    }
    if (patch.timezone !== undefined && !isValidIanaTimeZone(patch.timezone)) {
      throw new Error(`Invalid IANA timezone identifier: '${patch.timezone}'.`)
    }
    const nextTz =
      patch.timezone ??
      (current.timezone && isValidIanaTimeZone(current.timezone)
        ? current.timezone
        : resolveBrowserTimeZone())
    const nextDate = patch.date ?? current.date
    const rawNextTime =
      patch.time !== undefined ? patch.time.trim() || undefined : current.time?.trim() || undefined
    let nextAllDay: boolean
    let nextTime: string | undefined
    if (patch.allDay === true) {
      nextAllDay = true
      nextTime = undefined
    } else if (patch.allDay === false) {
      if (!rawNextTime) {
        throw new Error('Start time is required for timed events.')
      }
      nextAllDay = false
      nextTime = rawNextTime
    } else if (patch.time !== undefined) {
      nextAllDay = !rawNextTime
      nextTime = rawNextTime
    } else {
      nextAllDay = current.allDay ?? !rawNextTime
      nextTime = nextAllDay ? undefined : rawNextTime
    }

    const scheduleOrEndChanged =
      patch.date !== undefined ||
      patch.time !== undefined ||
      patch.allDay !== undefined ||
      patch.timezone !== undefined ||
      patch.endAt !== undefined
    let nextEndAt = patch.endAt !== undefined ? patch.endAt : current.endAt
    if (scheduleOrEndChanged) {
      const nextStartAt = localDateTimeToUtcIso(nextDate, nextTime, nextTz)
      if (patch.endAt !== undefined && patch.endAt !== null) {
        assertValidEventWindow(nextStartAt, patch.endAt)
      } else if (patch.endAt === undefined && current.endAt) {
        if (new Date(current.endAt).getTime() < new Date(nextStartAt).getTime()) {
          nextEndAt = null
        }
      }
    }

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
      date: nextDate,
      time: nextTime,
      allDay: nextAllDay,
      timezone: nextTz,
      endAt: nextEndAt,
      notes: patch.notes !== undefined ? patch.notes.trim() || undefined : current.notes,
      status: nextStatus,
      completed: nextStatus === 'completed',
      updatedAt: new Date().toISOString(),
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
