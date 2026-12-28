import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect } from '../components/ui/SelectControls'
import { EmptyState, Modal, Panel, SegmentedControl } from '../components/ui/UiPrimitives'
import {
  assertValidEventWindow,
  expandEventDates,
  formatEventEndParts,
  formatServiceLabel,
  getEventTypeLabel,
  isValidIanaTimeZone,
  localDateTimeToUtcIso,
  resolveBrowserTimeZone,
  toBackendEventType,
  toFrontendEventType,
} from '../services/calendarAdapter.ts'
import {
  filterEventsByScope,
  todayIsoDate,
  type CreateCalendarEventInput,
  type UpdateCalendarEventInput,
} from '../services/calendarRepository'
import type {
  BackendCalendarEventType,
  CalendarEvent,
  CalendarEventType,
  CalendarService,
  RouteState,
  ServiceId,
} from '../types/domain'

type CalendarView = 'month' | 'week' | 'agenda'

type FeedbackBanner = {
  kind: 'success' | 'error'
  message: string
}

type EventFormState = {
  title: string
  service: CalendarService
  date: string
  time: string
  allDay: boolean
  endDate: string
  endTime: string
  timezone: string
  typeSelect: string
  notes: string
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const EXTRA_EVENT_TYPE_LABELS: Record<string, string> = {
  production: 'Production',
  publishing: 'Publishing',
  meeting: 'Meeting',
  other: 'Other',
}

const COMMON_TIMEZONES = [
  'UTC',
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'America/Toronto',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'Australia/Sydney',
]

function toIsoDate(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function startOfWeekMonday(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const weekday = copy.getDay()
  const diff = weekday === 0 ? -6 : 1 - weekday
  copy.setDate(copy.getDate() + diff)
  return copy
}

function buildMonthCells(anchor: Date): Array<{ iso: string; day: number; inMonth: boolean }> {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
  const gridStart = startOfWeekMonday(first)
  const cells: Array<{ iso: string; day: number; inMonth: boolean }> = []
  for (let i = 0; i < 42; i++) {
    const current = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i)
    cells.push({
      iso: toIsoDate(current),
      day: current.getDate(),
      inMonth: current.getMonth() === anchor.getMonth(),
    })
  }
  return cells
}

function buildWeekCells(anchor: Date): Array<{ iso: string; label: string; day: number }> {
  const start = startOfWeekMonday(anchor)
  return WEEKDAYS.map((label, idx) => {
    const current = new Date(start.getFullYear(), start.getMonth(), start.getDate() + idx)
    return {
      iso: toIsoDate(current),
      label,
      day: current.getDate(),
    }
  })
}

export function computeMonthGridRange(isoDate: string): { fromDate: string; toDate: string } {
  const cells = buildMonthCells(parseIsoDate(isoDate))
  return {
    fromDate: cells[0].iso,
    toDate: cells[cells.length - 1].iso,
  }
}

function buildDefaultForm(service: ServiceId, presetDate: string, browserTz: string): EventFormState {
  return {
    title: '',
    service,
    date: presetDate,
    time: '',
    allDay: true,
    endDate: '',
    endTime: '',
    timezone: browserTz,
    typeSelect: 'reminder',
    notes: '',
  }
}

function buildFormFromEvent(event: CalendarEvent, browserTz: string): EventFormState {
  const typeSelect =
    event.backendEventType && event.backendEventType in EXTRA_EVENT_TYPE_LABELS
      ? event.backendEventType
      : event.type
  const isAllDay = event.allDay ?? !event.time
  const endParts = formatEventEndParts(event)
  const timezone =
    event.timezone && isValidIanaTimeZone(event.timezone) ? event.timezone : browserTz
  return {
    title: event.title,
    service: event.service,
    date: event.date,
    time: isAllDay ? '' : (event.time ?? ''),
    allDay: isAllDay,
    endDate: endParts?.date ?? '',
    endTime: isAllDay ? '' : (endParts?.time ?? ''),
    timezone,
    typeSelect,
    notes: event.notes ?? '',
  }
}

function formatEventScheduleMeta(ev: CalendarEvent, browserTz: string): string {
  const endParts = formatEventEndParts(ev)
  const isAllDay = ev.allDay ?? !ev.time
  const parts: string[] = []

  if (endParts && endParts.date > ev.date) {
    if (isAllDay) {
      parts.push(`${ev.date} → ${endParts.date} · All day`)
    } else {
      const startPart = `${ev.date}${ev.time ? ` ${ev.time}` : ''}`
      const endPart = `${endParts.date}${endParts.time ? ` ${endParts.time}` : ''}`
      parts.push(`${startPart} → ${endPart}`)
    }
  } else {
    parts.push(ev.date)
    if (isAllDay) {
      parts.push('All day')
    } else if (ev.time && endParts?.time && endParts.time !== ev.time) {
      parts.push(`${ev.time}–${endParts.time}`)
    } else if (ev.time) {
      parts.push(ev.time)
    }
  }

  if (ev.timezone && ev.timezone !== browserTz) {
    parts.push(ev.timezone)
  }
  return parts.join(' · ')
}

function formatFriendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  if (message === 'end_at cannot be earlier than start_at.') {
    return 'End date/time cannot be earlier than start date/time.'
  }
  return message
}

export function CalendarPage({
  events,
  activeService,
  isMockMode = false,
  isLoading = false,
  error = '',
  onRetry,
  onRefresh,
  onGetEvent,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  onRangeChange,
  initialCreateOpen,
  onConsumedInitialCreate,
  onNavigate,
}: {
  events: CalendarEvent[]
  activeService: ServiceId
  isMockMode?: boolean
  isLoading?: boolean
  error?: string
  onRetry?: () => void
  onRefresh?: () => void
  onGetEvent?: (id: string) => Promise<CalendarEvent | null>
  onCreateEvent: (input: CreateCalendarEventInput) => string | Promise<string>
  onUpdateEvent: (id: string, patch: UpdateCalendarEventInput) => void | Promise<void>
  onDeleteEvent: (id: string) => void | Promise<void>
  onRangeChange?: (fromDate: string | null, toDate: string | null) => void
  initialCreateOpen?: boolean
  onConsumedInitialCreate?: () => void
  onNavigate?: (next: RouteState) => void
}) {
  const browserTz = useMemo(() => resolveBrowserTimeZone(), [])
  const [view, setView] = useState<CalendarView>('month')
  const [anchor, setAnchor] = useState<Date>(() => parseIsoDate(todayIsoDate()))
  const [modalOpen, setModalOpen] = useState(Boolean(initialCreateOpen))
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isLoadingEventDetail, setIsLoadingEventDetail] = useState(false)
  const [modalError, setModalError] = useState('')
  const [feedback, setFeedback] = useState<FeedbackBanner | null>(null)
  const [busyEventIds, setBusyEventIds] = useState<Set<string>>(() => new Set())
  const [form, setForm] = useState<EventFormState>(() =>
    buildDefaultForm(activeService, todayIsoDate(), browserTz),
  )
  const editFetchSeqRef = useRef(0)
  const formDirtyRef = useRef(false)

  useEffect(() => {
    if (!initialCreateOpen) return
    editFetchSeqRef.current += 1
    formDirtyRef.current = false
    setEditing(null)
    setIsLoadingEventDetail(false)
    setModalError('')
    setForm(buildDefaultForm(activeService, todayIsoDate(), browserTz))
    setModalOpen(true)
    onConsumedInitialCreate?.()
  }, [initialCreateOpen, activeService, browserTz, onConsumedInitialCreate])

  const today = todayIsoDate()
  const activeServiceLabel = activeService === 'gamecut' ? 'GameCut' : 'CodeAcademy'
  const filteredEvents = useMemo(
    () => filterEventsByScope(events, activeService),
    [events, activeService],
  )

  const monthCells = useMemo(() => buildMonthCells(anchor), [anchor])
  const weekCells = useMemo(() => buildWeekCells(anchor), [anchor])

  const visibleRange = useMemo(() => {
    if (view === 'agenda') return { fromDate: null, toDate: null }
    if (view === 'week') {
      return { fromDate: weekCells[0].iso, toDate: weekCells[weekCells.length - 1].iso }
    }
    return { fromDate: monthCells[0].iso, toDate: monthCells[monthCells.length - 1].iso }
  }, [view, monthCells, weekCells])

  useEffect(() => {
    onRangeChange?.(visibleRange.fromDate, visibleRange.toDate)
  }, [onRangeChange, visibleRange.fromDate, visibleRange.toDate])

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const ev of filteredEvents) {
      const spannedDates = expandEventDates(ev)
      for (const isoDate of spannedDates) {
        const list = map.get(isoDate) ?? []
        list.push(ev)
        map.set(isoDate, list)
      }
    }
    return map
  }, [filteredEvents])

  const updateForm = (patch: Partial<EventFormState>) => {
    formDirtyRef.current = true
    setForm((prev) => ({ ...prev, ...patch }))
  }

  const openCreate = (presetDate?: string) => {
    editFetchSeqRef.current += 1
    formDirtyRef.current = false
    setEditing(null)
    setIsLoadingEventDetail(false)
    setModalError('')
    setForm(buildDefaultForm(activeService, presetDate || today, browserTz))
    setModalOpen(true)
  }

  const openEdit = (event: CalendarEvent) => {
    const seq = editFetchSeqRef.current + 1
    editFetchSeqRef.current = seq
    formDirtyRef.current = false
    setEditing(event)
    setModalError('')
    setForm(buildFormFromEvent(event, browserTz))
    setModalOpen(true)

    if (!onGetEvent) {
      setIsLoadingEventDetail(false)
      return
    }
    setIsLoadingEventDetail(true)
    void onGetEvent(event.id)
      .then((fresh) => {
        if (seq !== editFetchSeqRef.current) return
        if (!fresh) {
          setModalError('This event no longer exists. Refreshing calendar data.')
          onRefresh?.()
          return
        }
        setEditing(fresh)
        if (!formDirtyRef.current) {
          setForm(buildFormFromEvent(fresh, browserTz))
        }
      })
      .catch((err) => {
        if (seq !== editFetchSeqRef.current) return
        const message = formatFriendlyError(err)
        setModalError(`Could not refresh latest event details: ${message}`)
        if (typeof err === 'object' && err !== null && 'status' in err && err.status === 404) {
          onRefresh?.()
        }
      })
      .finally(() => {
        if (seq === editFetchSeqRef.current) {
          setIsLoadingEventDetail(false)
        }
      })
  }

  const closeModal = () => {
    if (isSubmitting) return
    editFetchSeqRef.current += 1
    setIsLoadingEventDetail(false)
    setModalOpen(false)
  }

  const resolveFormType = (): {
    type: CalendarEventType
    backendEventType: BackendCalendarEventType
  } => {
    if (form.typeSelect in EXTRA_EVENT_TYPE_LABELS) {
      const backendEventType = form.typeSelect as BackendCalendarEventType
      return {
        type: toFrontendEventType(backendEventType),
        backendEventType,
      }
    }
    const type = form.typeSelect as CalendarEventType
    return {
      type,
      backendEventType: toBackendEventType(type),
    }
  }

  const buildValidatedWindow = (): {
    startTime: string | undefined
    endAt: string | null
    timezone: string
  } => {
    const cleanTitle = form.title.trim()
    if (!cleanTitle) {
      throw new Error('Title is required.')
    }
    if (!form.date) {
      throw new Error('Start date is required.')
    }
    const timezone = form.timezone.trim() || browserTz
    if (!isValidIanaTimeZone(timezone)) {
      throw new Error(`Invalid IANA timezone identifier: '${timezone}'.`)
    }
    const startTime = form.allDay ? undefined : form.time.trim() || undefined
    if (!form.allDay && !startTime) {
      throw new Error('Enter a start time or mark the event as all-day.')
    }

    const startAtIso = localDateTimeToUtcIso(form.date, startTime, timezone)
    let endAt: string | null = null
    const rawEndDate = form.endDate.trim()
    const rawEndTime = form.allDay ? '' : form.endTime.trim()
    if (rawEndDate || rawEndTime) {
      const effectiveEndDate = rawEndDate || form.date
      const effectiveEndTime = form.allDay ? '23:59:59' : rawEndTime || '23:59:59'
      endAt = localDateTimeToUtcIso(effectiveEndDate, effectiveEndTime, timezone)
      assertValidEventWindow(startAtIso, endAt)
    }

    return { startTime, endAt, timezone }
  }

  const submitForm = async () => {
    if (isSubmitting) return
    setIsSubmitting(true)
    setModalError('')
    try {
      const { startTime, endAt, timezone } = buildValidatedWindow()
      const { type, backendEventType } = resolveFormType()
      const cleanTitle = form.title.trim()
      if (editing) {
        await onUpdateEvent(editing.id, {
          title: cleanTitle,
          service: form.service,
          date: form.date,
          time: startTime ?? '',
          allDay: form.allDay,
          endAt,
          timezone,
          type,
          backendEventType,
          notes: form.notes,
        })
        setFeedback({ kind: 'success', message: `Updated "${cleanTitle}".` })
      } else {
        await onCreateEvent({
          title: cleanTitle,
          service: form.service,
          date: form.date,
          time: startTime,
          allDay: form.allDay,
          endAt,
          timezone,
          type,
          backendEventType,
          notes: form.notes || undefined,
        })
        setFeedback({ kind: 'success', message: `Created "${cleanTitle}".` })
      }
      editFetchSeqRef.current += 1
      setIsLoadingEventDetail(false)
      setModalOpen(false)
    } catch (err) {
      setModalError(formatFriendlyError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  const runModalAction = async (
    action: () => void | Promise<void>,
    successMessage: string,
  ) => {
    if (isSubmitting) return
    setIsSubmitting(true)
    setModalError('')
    try {
      await action()
      setFeedback({ kind: 'success', message: successMessage })
      editFetchSeqRef.current += 1
      setIsLoadingEventDetail(false)
      setModalOpen(false)
    } catch (err) {
      setModalError(formatFriendlyError(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  const runRowAction = async (
    eventId: string,
    action: () => void | Promise<void>,
    successMessage: string,
  ) => {
    if (busyEventIds.has(eventId)) return
    setBusyEventIds((prev) => {
      const next = new Set(prev)
      next.add(eventId)
      return next
    })
    setFeedback(null)
    try {
      await action()
      setFeedback({ kind: 'success', message: successMessage })
    } catch (err) {
      setFeedback({ kind: 'error', message: formatFriendlyError(err) })
    } finally {
      setBusyEventIds((prev) => {
        const next = new Set(prev)
        next.delete(eventId)
        return next
      })
    }
  }

  const shiftAnchor = (direction: -1 | 1) => {
    setAnchor((prev) => {
      if (view === 'week') {
        return new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + direction * 7)
      }
      return new Date(prev.getFullYear(), prev.getMonth() + direction, 1)
    })
  }

  const periodLabel = useMemo(() => {
    if (view === 'week') {
      return `${weekCells[0].iso} – ${weekCells[6].iso}`
    }
    return anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  }, [anchor, view, weekCells])

  const serviceOptions = useMemo(() => {
    const base = [
      { value: 'gamecut', label: 'GameCut' },
      { value: 'codeacademy', label: 'CodeAcademy' },
    ]
    if (editing?.service === 'developerhub' || form.service === 'developerhub') {
      return [...base, { value: 'developerhub', label: 'DeveloperHub' }]
    }
    return base
  }, [editing, form.service])

  const typeOptions = useMemo(() => {
    const base = [
      { value: 'reminder', label: 'Reminder' },
      { value: 'deadline', label: 'Deadline' },
      { value: 'target', label: 'Target' },
    ]
    const extraKey =
      editing?.backendEventType && editing.backendEventType in EXTRA_EVENT_TYPE_LABELS
        ? editing.backendEventType
        : form.typeSelect in EXTRA_EVENT_TYPE_LABELS
          ? form.typeSelect
          : null
    if (extraKey) {
      return [...base, { value: extraKey, label: EXTRA_EVENT_TYPE_LABELS[extraKey] }]
    }
    return base
  }, [editing, form.typeSelect])

  const timezoneOptions = useMemo(() => {
    const unique = new Set<string>([browserTz, ...COMMON_TIMEZONES])
    if (editing?.timezone && isValidIanaTimeZone(editing.timezone)) {
      unique.add(editing.timezone)
    }
    if (form.timezone && isValidIanaTimeZone(form.timezone)) {
      unique.add(form.timezone)
    }
    return [...unique].map((tz) => ({
      value: tz,
      label: tz === browserTz ? `${tz} (local)` : tz,
    }))
  }, [browserTz, editing?.timezone, form.timezone])

  const isEditingCancelled = editing?.status === 'cancelled'
  const statusClass = (ev: CalendarEvent) => {
    if (ev.status === 'cancelled') return ' cancelled'
    if (ev.completed) return ' done'
    return ''
  }

  return (
    <div className="page-stack">
      <PageHeader
        title="Calendar"
        meta={`${activeServiceLabel} · ${filteredEvents.length} ${filteredEvents.length === 1 ? 'event' : 'events'}${isLoading ? ' · Loading…' : ''}${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <div className="row-actions">
            {onRefresh ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isLoading}
                onClick={onRefresh}
              >
                <RefreshCw size={14} /> Refresh
              </button>
            ) : null}
            <button type="button" className="btn btn-primary" onClick={() => openCreate()}>
              <Plus size={14} /> New event
            </button>
          </div>
        }
      />

      {error ? (
        <div className="inline-notice notice-error" role="alert">
          <span>Could not load calendar events: {error}</span>
          {onRetry ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`inline-notice${feedback.kind === 'error' ? ' notice-error' : ' gc-notice-ok'}`}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss notification"
            onClick={() => setFeedback(null)}
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {!isMockMode && !isLoading && !error && filteredEvents.length === 0 && view !== 'agenda' ? (
        <div className="inline-notice" role="status">
          <span>
            No {activeServiceLabel} calendar events found. Click <strong>+ New event</strong> or any
            date cell to add one.
          </span>
        </div>
      ) : null}

      <div className="toolbar-row">
        <div className="toolbar-left">
          <span className={`service-label tone-text-${activeService}`}>
            Showing {activeServiceLabel} events
          </span>
        </div>
        <div className="toolbar-right">
          {view !== 'agenda' ? (
            <div className="cal-nav">
              <button
                type="button"
                className="icon-btn"
                onClick={() => shiftAnchor(-1)}
                aria-label="Previous period"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="cal-period tabular">{periodLabel}</span>
              <button
                type="button"
                className="icon-btn"
                onClick={() => shiftAnchor(1)}
                aria-label="Next period"
              >
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setAnchor(parseIsoDate(today))}
              >
                Today
              </button>
            </div>
          ) : null}
          <SegmentedControl<CalendarView>
            ariaLabel="Calendar view mode"
            compact
            value={view}
            onChange={setView}
            options={[
              { value: 'month', label: 'Month' },
              { value: 'week', label: 'Week' },
              { value: 'agenda', label: 'Agenda' },
            ]}
          />
        </div>
      </div>

      {isLoading && filteredEvents.length === 0 ? (
        <Panel flush>
          <EmptyState
            title="Loading calendar events…"
            description={`Fetching ${activeServiceLabel} schedule from DeveloperHub.`}
          />
        </Panel>
      ) : null}

      {!(isLoading && filteredEvents.length === 0) && view === 'month' ? (
        <Panel flush>
          <div className="cal-weekdays">
            {WEEKDAYS.map((day) => (
              <div key={day} className="cal-weekday">
                {day}
              </div>
            ))}
          </div>
          <div className="cal-month-grid">
            {monthCells.map((cell) => {
              const items = eventsByDate.get(cell.iso) ?? []
              return (
                <div
                  key={cell.iso}
                  className={`cal-cell${cell.inMonth ? '' : ' out-month'}${cell.iso === today ? ' is-today' : ''}`}
                >
                  <div className="cal-cell-head">
                    <span className="cal-day-num tabular">{cell.day}</span>
                    <button
                      type="button"
                      className="cal-add-btn"
                      aria-label={`Add event on ${cell.iso}`}
                      onClick={() => openCreate(cell.iso)}
                    >
                      +
                    </button>
                  </div>
                  <div className="cal-cell-events">
                    {items.slice(0, 3).map((ev) => (
                      <button
                        key={`${ev.id}-${cell.iso}`}
                        type="button"
                        className={`cal-event-item svc-${ev.service}${statusClass(ev)}`}
                        onClick={() => openEdit(ev)}
                      >
                        <span className="cal-event-title">{ev.title}</span>
                      </button>
                    ))}
                    {items.length > 3 ? (
                      <span className="cal-more tabular">+{items.length - 3} more</span>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        </Panel>
      ) : null}

      {!(isLoading && filteredEvents.length === 0) && view === 'week' ? (
        <Panel flush>
          <div className="cal-week-grid">
            {weekCells.map((cell) => {
              const items = eventsByDate.get(cell.iso) ?? []
              return (
                <div
                  key={cell.iso}
                  className={`cal-week-col${cell.iso === today ? ' is-today' : ''}`}
                >
                  <div className="cal-week-head">
                    <span className="cal-week-label">
                      {cell.label} <strong className="tabular">{cell.day}</strong>
                    </span>
                    <button
                      type="button"
                      className="cal-add-btn"
                      aria-label={`Add event on ${cell.iso}`}
                      onClick={() => openCreate(cell.iso)}
                    >
                      +
                    </button>
                  </div>
                  <div className="cal-week-list">
                    {items.length ? (
                      items.map((ev) => {
                        const isAllDay = ev.allDay ?? !ev.time
                        const endParts = formatEventEndParts(ev)
                        return (
                          <button
                            key={`${ev.id}-${cell.iso}`}
                            type="button"
                            className={`cal-week-event svc-${ev.service}${statusClass(ev)}`}
                            onClick={() => openEdit(ev)}
                          >
                            <span className="cal-event-title">{ev.title}</span>
                            <span className="cal-event-meta tabular">
                              {isAllDay
                                ? 'All day · '
                                : ev.time
                                  ? `${ev.time}${endParts?.date === ev.date && endParts?.time && endParts.time !== ev.time ? `–${endParts.time}` : ''} · `
                                  : ''}
                              {getEventTypeLabel(ev)}
                              {ev.timezone && ev.timezone !== browserTz ? ` · ${ev.timezone}` : ''}
                              {ev.status === 'cancelled' ? ' · cancelled' : ''}
                            </span>
                          </button>
                        )
                      })
                    ) : (
                      <span className="cal-empty-slot">—</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </Panel>
      ) : null}

      {!(isLoading && filteredEvents.length === 0) && view === 'agenda' ? (
        <Panel title="Agenda" meta={`${filteredEvents.length} events`} flush>
          {filteredEvents.length ? (
            <div className="list-table">
              {filteredEvents.map((ev) => {
                const isRowBusy = busyEventIds.has(ev.id)
                return (
                  <div
                    key={ev.id}
                    className={`list-row${ev.completed || ev.status === 'cancelled' ? ' row-completed' : ''}`}
                  >
                    <button
                      type="button"
                      className={`check-btn${ev.completed ? ' checked' : ''}`}
                      aria-label={ev.completed ? 'Mark incomplete' : 'Mark complete'}
                      disabled={isRowBusy}
                      onClick={() =>
                        void runRowAction(
                          ev.id,
                          () =>
                            onUpdateEvent(ev.id, {
                              status: ev.completed ? 'scheduled' : 'completed',
                              completed: !ev.completed,
                            }),
                          ev.completed
                            ? `Marked "${ev.title}" open.`
                            : `Marked "${ev.title}" complete.`,
                        )
                      }
                    >
                      {ev.completed ? <Check size={12} /> : null}
                    </button>
                    <div className="list-row-main">
                      <span className="list-row-title">{ev.title}</span>
                      <span className="list-row-meta tabular">
                        {formatEventScheduleMeta(ev, browserTz)}
                        {' · '}
                        {getEventTypeLabel(ev)}
                        {ev.status === 'cancelled' ? ' · cancelled' : ''}
                        {' · '}
                        <span className={`tone-text-${ev.service}`}>
                          {formatServiceLabel(ev.service)}
                        </span>
                        {ev.notes ? ` · ${ev.notes}` : ''}
                      </span>
                    </div>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Edit ${ev.title}`}
                        disabled={isRowBusy}
                        onClick={() => openEdit(ev)}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        aria-label={`Delete ${ev.title}`}
                        disabled={isRowBusy}
                        onClick={() =>
                          void runRowAction(
                            ev.id,
                            () => onDeleteEvent(ev.id),
                            `Deleted "${ev.title}".`,
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : error ? (
            <EmptyState
              title="Unable to load calendar events"
              description={error}
              action={
                onRetry ? (
                  <button type="button" className="btn btn-secondary" onClick={onRetry}>
                    Retry
                  </button>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              title={`No ${activeServiceLabel} calendar events`}
              description={`Create a reminder, deadline, or target for ${activeServiceLabel}.`}
              action={
                <button type="button" className="btn btn-primary" onClick={() => openCreate()}>
                  <Plus size={14} /> New event
                </button>
              }
            />
          )}
        </Panel>
      ) : null}

      {modalOpen ? (
        <Modal
          title={editing ? 'Edit calendar event' : 'New calendar event'}
          subtitle={
            isLoadingEventDetail
              ? 'Syncing latest event details…'
              : editing?.meta?.linkedEntityType === 'gamecut_deliverable'
                ? `Linked GameCut video · ${editing.meta.publishingStatus || 'scheduled'}${editing.meta.isMock ? ' · Mock' : ''}`
                : isMockMode
                  ? 'Mock mode event (stored in isolated mock storage).'
                  : `Saved to DeveloperHub calendar for ${formatServiceLabel(form.service)}.`
          }
          onClose={closeModal}
        >
          {modalError ? (
            <div className="inline-notice notice-error" role="alert">
              <span>{modalError}</span>
            </div>
          ) : null}
          {editing?.meta?.linkedEntityType === 'gamecut_deliverable' ? (
            <div className="gc-cal-linked">
              {editing.meta.thumbnailDataUrl ? (
                <img
                  className="gc-cal-thumb"
                  src={editing.meta.thumbnailDataUrl}
                  alt={editing.title}
                />
              ) : null}
              <div className="gc-cal-linked-copy">
                <div className="gc-history-title-row">
                  <span
                    className={`gc-format-tag${editing.meta.deliverableType === 'short' ? ' is-short' : ''}`}
                  >
                    {editing.meta.deliverableType === 'short' ? '9:16 Short' : '16:9 Full'}
                  </span>
                  <span className="vr-status-text gc-status-ready">
                    {editing.meta.publishingStatus || 'scheduled'}
                  </span>
                </div>
                <span className="list-row-meta">
                  {editing.meta.reviewProjectTitle || 'Review Project'} · Visibility:{' '}
                  {editing.meta.visibility || 'private'}
                </span>
                {onNavigate ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm gc-stage-btn"
                    onClick={() => {
                      closeModal()
                      onNavigate({
                        section: 'service',
                        service: 'gamecut',
                        view: 'review-history',
                      })
                    }}
                  >
                    Open in Review History
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>Title</span>
              <input
                value={form.title}
                disabled={isSubmitting}
                placeholder="e.g. Publish editing breakdown"
                onChange={(e) => updateForm({ title: e.target.value })}
              />
            </label>
            <div className="form-field">
              <span>Service</span>
              <CustomSelect
                id="calendar-service-select"
                ariaLabel="Select service"
                value={form.service}
                disabled={isSubmitting}
                onChange={(next) => updateForm({ service: next as CalendarService })}
                options={serviceOptions}
              />
            </div>
            <div className="form-field">
              <span>Type</span>
              <CustomSelect
                id="calendar-type-select"
                ariaLabel="Select event type"
                value={form.typeSelect}
                disabled={isSubmitting}
                onChange={(next) => updateForm({ typeSelect: next })}
                options={typeOptions}
              />
            </div>
            <label className="gc-checkbox-line form-span-2">
              <input
                type="checkbox"
                checked={form.allDay}
                disabled={isSubmitting}
                onChange={(e) => {
                  const nextAllDay = e.target.checked
                  updateForm({
                    allDay: nextAllDay,
                    time: nextAllDay ? '' : form.time || '09:00',
                    endTime: nextAllDay ? '' : form.endTime,
                  })
                }}
              />
              <span>All-day event</span>
            </label>
            <label className="form-field">
              <span>Start date</span>
              <input
                type="date"
                value={form.date}
                disabled={isSubmitting}
                onChange={(e) => updateForm({ date: e.target.value })}
              />
            </label>
            <label className="form-field">
              <span>{form.allDay ? 'Start time (all-day)' : 'Start time'}</span>
              <input
                type="time"
                value={form.allDay ? '' : form.time}
                disabled={isSubmitting || form.allDay}
                onChange={(e) => updateForm({ time: e.target.value })}
              />
            </label>
            <label className="form-field">
              <span>End date (optional)</span>
              <input
                type="date"
                value={form.endDate}
                min={form.date || undefined}
                disabled={isSubmitting}
                onChange={(e) => updateForm({ endDate: e.target.value })}
              />
            </label>
            <label className="form-field">
              <span>{form.allDay ? 'End time (all-day)' : 'End time (optional)'}</span>
              <input
                type="time"
                value={form.allDay ? '' : form.endTime}
                disabled={isSubmitting || form.allDay}
                onChange={(e) => updateForm({ endTime: e.target.value })}
              />
            </label>
            <div className="form-field form-span-2">
              <span>Timezone</span>
              <CustomSelect
                id="calendar-timezone-select"
                ariaLabel="Select timezone"
                value={form.timezone}
                disabled={isSubmitting}
                onChange={(next) => updateForm({ timezone: next })}
                options={timezoneOptions}
              />
            </div>
            <label className="form-field form-span-2">
              <span>Notes (optional)</span>
              <textarea
                rows={3}
                value={form.notes}
                disabled={isSubmitting}
                onChange={(e) => updateForm({ notes: e.target.value })}
              />
            </label>
          </div>
          <div className="modal-actions">
            {editing ? (
              <>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={isSubmitting}
                  onClick={() =>
                    void runModalAction(
                      () => onDeleteEvent(editing.id),
                      `Deleted "${editing.title}".`,
                    )
                  }
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isSubmitting}
                  onClick={() =>
                    void runModalAction(
                      () =>
                        onUpdateEvent(editing.id, {
                          status: editing.completed ? 'scheduled' : 'completed',
                          completed: !editing.completed,
                        }),
                      editing.completed
                        ? `Marked "${editing.title}" open.`
                        : `Marked "${editing.title}" complete.`,
                    )
                  }
                >
                  {editing.completed ? 'Mark open' : 'Mark complete'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isSubmitting}
                  onClick={() =>
                    void runModalAction(
                      () =>
                        onUpdateEvent(editing.id, {
                          status: isEditingCancelled ? 'scheduled' : 'cancelled',
                          completed: false,
                        }),
                      isEditingCancelled
                        ? `Restored "${editing.title}".`
                        : `Cancelled "${editing.title}".`,
                    )
                  }
                >
                  {isEditingCancelled ? 'Restore event' : 'Cancel event'}
                </button>
              </>
            ) : null}
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isSubmitting}
              onClick={closeModal}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isSubmitting || !form.title.trim() || !form.date}
              onClick={() => void submitForm()}
            >
              {isSubmitting ? 'Saving…' : editing ? 'Save changes' : 'Create event'}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
