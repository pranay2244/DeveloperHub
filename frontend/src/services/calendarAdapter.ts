import type {
  BackendCalendarEvent,
  BackendCalendarEventCreate,
  BackendCalendarEventType,
  BackendCalendarEventUpdate,
  CalendarEvent,
  CalendarEventMeta,
  CalendarEventStatus,
  CalendarEventType,
  CalendarService,
} from '../types/domain'

export interface CreateCalendarEventInput {
  service: CalendarService
  title: string
  date: string
  time?: string
  allDay?: boolean
  type: CalendarEventType
  backendEventType?: BackendCalendarEventType
  status?: CalendarEventStatus
  notes?: string
  timezone?: string
  endAt?: string | null
  location?: string | null
  externalUrl?: string | null
  sourceType?: string | null
  sourceId?: string | null
  meta?: CalendarEventMeta
}

export interface UpdateCalendarEventInput extends Partial<CreateCalendarEventInput> {
  completed?: boolean
}

const BACKEND_EVENT_TYPES = new Set<BackendCalendarEventType>([
  'deadline',
  'milestone',
  'production',
  'publishing',
  'meeting',
  'reminder',
  'other',
])

const VALID_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const VALID_TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2}))?$/

export function isValidIanaTimeZone(timeZone: string | undefined | null): boolean {
  if (!timeZone || typeof timeZone !== 'string' || !timeZone.trim()) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

export function resolveBrowserTimeZone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (isValidIanaTimeZone(resolved)) return resolved
  } catch {
    // Fall back to UTC when runtime has no timezone metadata
  }
  return 'UTC'
}

function getZonedParts(
  utcMs: number,
  timeZone: string,
): { year: string; month: string; day: string; hour: string; minute: string; second: string } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(new Date(utcMs))
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '00'
  const rawHour = pick('hour')
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: rawHour === '24' ? '00' : rawHour,
    minute: pick('minute'),
    second: pick('second'),
  }
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
  const parts = getZonedParts(utcMs, timeZone)
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  )
  // Align milliseconds to avoid sub-second drift
  const wholeSecondUtcMs = Math.floor(utcMs / 1000) * 1000
  return asUtc - wholeSecondUtcMs
}

function parseLocalDate(dateStr: string): { year: number; month: number; day: number } {
  const match = VALID_DATE_RE.exec(dateStr.trim())
  if (!match) {
    throw new Error(`Invalid calendar date "${dateStr}". Expected YYYY-MM-DD.`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${dateStr}".`)
  }
  return { year, month, day }
}

function parseLocalTime(timeStr: string | undefined): {
  hour: number
  minute: number
  second: number
} {
  if (!timeStr || !timeStr.trim()) return { hour: 0, minute: 0, second: 0 }
  const match = VALID_TIME_RE.exec(timeStr.trim())
  if (!match) {
    throw new Error(`Invalid calendar time "${timeStr}". Expected HH:mm or HH:mm:ss.`)
  }
  const hour = Number(match[1])
  const minute = Number(match[2])
  const second = match[3] ? Number(match[3]) : 0
  if (hour > 23 || minute > 59 || second > 59) {
    throw new Error(`Invalid calendar time "${timeStr}".`)
  }
  return { hour, minute, second }
}

/**
 * Converts a wall-clock date/time in a specific IANA timezone to a UTC ISO string
 * (`YYYY-MM-DDTHH:mm:ssZ`). Uses two-pass offset resolution so DST transitions
 * preserve the intended local calendar time.
 */
export function localDateTimeToUtcIso(
  dateStr: string,
  timeStr: string | undefined,
  timeZone: string,
): string {
  if (!isValidIanaTimeZone(timeZone)) {
    throw new Error(`Invalid IANA timezone "${timeZone}".`)
  }
  const { year, month, day } = parseLocalDate(dateStr)
  const { hour, minute, second } = parseLocalTime(timeStr)

  const wallClockAsUtc = Date.UTC(year, month - 1, day, hour, minute, second)
  const firstOffset = getTimeZoneOffsetMs(wallClockAsUtc, timeZone)
  let candidateUtc = wallClockAsUtc - firstOffset
  const secondOffset = getTimeZoneOffsetMs(candidateUtc, timeZone)
  if (secondOffset !== firstOffset) {
    candidateUtc = wallClockAsUtc - secondOffset
  }
  return new Date(candidateUtc).toISOString().replace(/\.000Z$/, 'Z')
}

/**
 * Converts a backend UTC ISO timestamp into wall-clock `YYYY-MM-DD` and `HH:mm`
 * inside the specified IANA timezone.
 */
export function utcIsoToLocalParts(
  utcIso: string,
  timeZone?: string | null,
): { date: string; time: string } {
  const instant = new Date(utcIso)
  if (Number.isNaN(instant.getTime())) {
    throw new Error(`Invalid UTC timestamp "${utcIso}".`)
  }
  const tz = isValidIanaTimeZone(timeZone) ? (timeZone as string) : resolveBrowserTimeZone()
  const parts = getZonedParts(instant.getTime(), tz)
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

/**
 * Builds inclusive UTC query boundaries covering local calendar days
 * `[fromDate, toDate]` in the given IANA timezone.
 */
export function buildUtcDateRange(
  fromDate: string | null,
  toDate: string | null,
  timeZone: string = resolveBrowserTimeZone(),
): { startAtFrom?: string; startAtTo?: string } {
  const result: { startAtFrom?: string; startAtTo?: string } = {}
  if (fromDate) {
    result.startAtFrom = localDateTimeToUtcIso(fromDate, '00:00:00', timeZone)
  }
  if (toDate) {
    const endStart = new Date(localDateTimeToUtcIso(toDate, '23:59:59', timeZone))
    endStart.setUTCMilliseconds(999)
    result.startAtTo = endStart.toISOString()
  }
  return result
}

export function toBackendEventType(
  type: CalendarEventType,
  explicitBackendType?: BackendCalendarEventType,
): BackendCalendarEventType {
  if (explicitBackendType && BACKEND_EVENT_TYPES.has(explicitBackendType)) {
    return explicitBackendType
  }
  if (type === 'target') return 'milestone'
  if (type === 'deadline') return 'deadline'
  return 'reminder'
}

export function toFrontendEventType(backendType: BackendCalendarEventType): CalendarEventType {
  if (backendType === 'milestone') return 'target'
  if (backendType === 'deadline') return 'deadline'
  return 'reminder'
}

export function toBackendStatus(
  input: { status?: CalendarEventStatus; completed?: boolean },
  fallback: CalendarEventStatus = 'scheduled',
): CalendarEventStatus {
  if (input.status) return input.status
  if (input.completed === true) return 'completed'
  if (input.completed === false) return 'scheduled'
  return fallback
}

export function formatServiceLabel(service: CalendarService): string {
  if (service === 'gamecut') return 'GameCut'
  if (service === 'codeacademy') return 'CodeAcademy'
  return 'DeveloperHub'
}

export function getEventTypeLabel(event: Pick<CalendarEvent, 'type' | 'backendEventType'>): string {
  if (event.backendEventType === 'milestone') return 'target'
  return event.backendEventType ?? event.type
}

export function parseBackendEventId(id: string): number {
  const trimmed = id.trim()
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid backend calendar event id "${id}".`)
  }
  const numeric = Number(trimmed)
  if (!Number.isSafeInteger(numeric) || numeric < 1) {
    throw new Error(`Invalid backend calendar event id "${id}".`)
  }
  return numeric
}

export function toFrontendCalendarEvent(backend: BackendCalendarEvent): CalendarEvent {
  const effectiveTz = isValidIanaTimeZone(backend.timezone)
    ? backend.timezone
    : resolveBrowserTimeZone()
  const local = utcIsoToLocalParts(backend.start_at, effectiveTz)
  const meta =
    backend.metadata_json && typeof backend.metadata_json === 'object'
      ? (backend.metadata_json as CalendarEventMeta)
      : undefined

  return {
    id: String(backend.id),
    service: backend.service,
    title: backend.title,
    date: local.date,
    time: backend.all_day ? undefined : local.time,
    type: toFrontendEventType(backend.event_type),
    backendEventType: backend.event_type,
    status: backend.status,
    completed: backend.status === 'completed',
    notes: backend.description ?? undefined,
    createdAt: backend.created_at,
    updatedAt: backend.updated_at,
    timezone: effectiveTz,
    allDay: backend.all_day,
    endAt: backend.end_at,
    location: backend.location,
    externalUrl: backend.external_url,
    sourceType: backend.source_type,
    sourceId: backend.source_id,
    meta,
  }
}

export function assertValidEventWindow(
  startAtIso: string,
  endAtIso: string | null | undefined,
): void {
  if (endAtIso === null || endAtIso === undefined) return
  const startMs = new Date(startAtIso).getTime()
  const endMs = new Date(endAtIso).getTime()
  if (Number.isNaN(startMs)) {
    throw new Error(`Invalid start timestamp "${startAtIso}".`)
  }
  if (Number.isNaN(endMs)) {
    throw new Error(`Invalid end timestamp "${endAtIso}".`)
  }
  if (endMs < startMs) {
    throw new Error('end_at cannot be earlier than start_at.')
  }
}

export function formatEventEndParts(
  event: Pick<CalendarEvent, 'endAt' | 'timezone' | 'allDay'>,
): { date: string; time: string } | null {
  if (!event.endAt) return null
  try {
    const parts = utcIsoToLocalParts(event.endAt, event.timezone)
    return {
      date: parts.date,
      time: event.allDay ? '' : parts.time,
    }
  } catch {
    return null
  }
}

function addDaysToIsoDate(dateStr: string, days: number): string {
  const { year, month, day } = parseLocalDate(dateStr)
  const dt = new Date(Date.UTC(year, month - 1, day + days))
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * Returns every local calendar date (`YYYY-MM-DD`) spanned by an event inside its
 * own IANA timezone so Month/Week grids mirror backend interval-overlap queries
 * without UTC date shifts.
 */
export function expandEventDates(
  event: Pick<CalendarEvent, 'date' | 'endAt' | 'timezone' | 'allDay'>,
  maxDays = 62,
): string[] {
  const startDate = event.date
  const endParts = formatEventEndParts(event)
  if (!endParts || endParts.date <= startDate) return [startDate]

  const dates: string[] = [startDate]
  let current = startDate
  for (let i = 1; i < maxDays; i += 1) {
    current = addDaysToIsoDate(startDate, i)
    if (current > endParts.date) break
    dates.push(current)
  }
  return dates
}

export function toBackendCreatePayload(
  input: CreateCalendarEventInput,
  defaultTimeZone: string = resolveBrowserTimeZone(),
): BackendCalendarEventCreate {
  const cleanTitle = input.title.trim()
  if (!cleanTitle) {
    throw new Error("Field 'title' cannot be empty.")
  }
  if (input.timezone !== undefined && !isValidIanaTimeZone(input.timezone)) {
    throw new Error(`Invalid IANA timezone identifier: '${input.timezone}'.`)
  }
  const timezone = input.timezone ?? defaultTimeZone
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
  const description = input.notes !== undefined ? input.notes.trim() || null : null

  const linkedType =
    input.sourceType ??
    (input.meta?.linkedEntityType === 'gamecut_deliverable' ? 'gamecut_deliverable' : null)
  const linkedId =
    input.sourceId ??
    (input.meta?.linkedEntityType === 'gamecut_deliverable' && input.meta.linkedEntityId
      ? String(input.meta.linkedEntityId)
      : null)
  const hasSourcePair = Boolean(linkedType && linkedId)

  const payload: BackendCalendarEventCreate = {
    title: cleanTitle,
    description,
    service: input.service,
    event_type: toBackendEventType(input.type, input.backendEventType),
    status: toBackendStatus(input, 'scheduled'),
    start_at: startAt,
    all_day: allDay,
    timezone,
  }

  if (input.endAt !== undefined) payload.end_at = input.endAt
  if (input.location !== undefined) payload.location = input.location
  if (input.externalUrl !== undefined) payload.external_url = input.externalUrl
  if (hasSourcePair) {
    payload.source_type = linkedType
    payload.source_id = linkedId
  }
  if (input.meta !== undefined) {
    payload.metadata_json = input.meta as Record<string, unknown>
  }

  return payload
}

export function toBackendUpdatePayload(
  patch: UpdateCalendarEventInput,
  existing?: CalendarEvent,
  defaultTimeZone: string = resolveBrowserTimeZone(),
): BackendCalendarEventUpdate {
  const payload: BackendCalendarEventUpdate = {}
  if (patch.timezone !== undefined && !isValidIanaTimeZone(patch.timezone)) {
    throw new Error(`Invalid IANA timezone identifier: '${patch.timezone}'.`)
  }
  const effectiveTz =
    patch.timezone ??
    (existing?.timezone && isValidIanaTimeZone(existing.timezone)
      ? existing.timezone
      : defaultTimeZone)

  if (patch.title !== undefined) {
    const cleanTitle = patch.title.trim()
    if (!cleanTitle) {
      throw new Error("Field 'title' cannot be empty.")
    }
    payload.title = cleanTitle
  }
  if (patch.service !== undefined) payload.service = patch.service

  if (patch.backendEventType !== undefined) {
    payload.event_type = patch.backendEventType
  } else if (patch.type !== undefined) {
    // Preserve non-mapped backend event types (production/publishing/meeting/other)
    // when the form submits the same fallback frontend type.
    if (
      existing?.backendEventType &&
      toFrontendEventType(existing.backendEventType) === patch.type
    ) {
      payload.event_type = existing.backendEventType
    } else {
      payload.event_type = toBackendEventType(patch.type)
    }
  }

  if (patch.notes !== undefined) {
    payload.description = patch.notes.trim() || null
  }

  const scheduleChanged =
    patch.date !== undefined ||
    patch.time !== undefined ||
    patch.allDay !== undefined ||
    patch.timezone !== undefined
  let effectiveStartAt: string | undefined = existing?.date
    ? localDateTimeToUtcIso(
        existing.date,
        existing.allDay ? undefined : existing.time,
        existing.timezone && isValidIanaTimeZone(existing.timezone)
          ? existing.timezone
          : defaultTimeZone,
      )
    : undefined

  if (scheduleChanged) {
    const nextDate = patch.date ?? existing?.date
    if (!nextDate) {
      throw new Error('Cannot update event time without a valid date.')
    }
    const rawNextTime =
      patch.time !== undefined ? patch.time.trim() || undefined : existing?.time?.trim() || undefined
    let nextAllDay: boolean
    let nextEffectiveTime: string | undefined
    if (patch.allDay === true) {
      nextAllDay = true
      nextEffectiveTime = undefined
    } else if (patch.allDay === false) {
      if (!rawNextTime) {
        throw new Error('Start time is required for timed events.')
      }
      nextAllDay = false
      nextEffectiveTime = rawNextTime
    } else {
      nextAllDay = !rawNextTime
      nextEffectiveTime = rawNextTime
    }
    const nextStartAt = localDateTimeToUtcIso(nextDate, nextEffectiveTime, effectiveTz)
    payload.start_at = nextStartAt
    payload.all_day = nextAllDay
    payload.timezone = effectiveTz
    effectiveStartAt = nextStartAt

    // Prevent stale end_at from preceding the moved start_at
    if (patch.endAt === undefined && existing?.endAt) {
      if (new Date(existing.endAt).getTime() < new Date(nextStartAt).getTime()) {
        payload.end_at = null
      }
    }
  }

  if (patch.endAt !== undefined) {
    if (patch.endAt !== null && effectiveStartAt) {
      assertValidEventWindow(effectiveStartAt, patch.endAt)
    }
    payload.end_at = patch.endAt
  }
  if (patch.location !== undefined) payload.location = patch.location
  if (patch.externalUrl !== undefined) payload.external_url = patch.externalUrl
  if (patch.meta !== undefined) {
    payload.metadata_json = patch.meta as Record<string, unknown>
  }

  if (patch.status !== undefined || patch.completed !== undefined) {
    payload.status = toBackendStatus(patch, existing?.status ?? 'scheduled')
  }

  return payload
}

export function isStatusOnlyUpdate(patch: UpdateCalendarEventInput): boolean {
  const keys = Object.keys(patch).filter(
    (key) => patch[key as keyof UpdateCalendarEventInput] !== undefined,
  )
  return keys.length > 0 && keys.every((key) => key === 'status' || key === 'completed')
}
