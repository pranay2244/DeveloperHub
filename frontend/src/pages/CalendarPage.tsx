import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect } from '../components/ui/SelectControls'
import { EmptyState, Modal, Panel, SegmentedControl } from '../components/ui/UiPrimitives'
import {
  formatServiceLabel,
  getEventTypeLabel,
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

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const EXTRA_EVENT_TYPE_LABELS: Record<string, string> = {
  production: 'Production',
  publishing: 'Publishing',
  meeting: 'Meeting',
  other: 'Other',
}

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

export function CalendarPage({
  events,
  activeService,
  isMockMode = false,
  isLoading = false,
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
  onCreateEvent: (input: CreateCalendarEventInput) => string | Promise<string>
  onUpdateEvent: (id: string, patch: UpdateCalendarEventInput) => void | Promise<void>
  onDeleteEvent: (id: string) => void | Promise<void>
  onRangeChange?: (fromDate: string | null, toDate: string | null) => void
  initialCreateOpen?: boolean
  onConsumedInitialCreate?: () => void
  onNavigate?: (next: RouteState) => void
}) {
  const [view, setView] = useState<CalendarView>('month')
  const [anchor, setAnchor] = useState<Date>(() => parseIsoDate(todayIsoDate()))
  const [modalOpen, setModalOpen] = useState(Boolean(initialCreateOpen))
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [modalError, setModalError] = useState('')
  const [form, setForm] = useState<{
    title: string
    service: CalendarService
    date: string
    time: string
    typeSelect: string
    notes: string
  }>(() => ({
    title: '',
    service: activeService,
    date: todayIsoDate(),
    time: '',
    typeSelect: 'reminder',
    notes: '',
  }))

  useEffect(() => {
    if (!initialCreateOpen) return
    setEditing(null)
    setModalError('')
    setForm({
      title: '',
      service: activeService,
      date: todayIsoDate(),
      time: '',
      typeSelect: 'reminder',
      notes: '',
    })
    setModalOpen(true)
    onConsumedInitialCreate?.()
  }, [initialCreateOpen, activeService, onConsumedInitialCreate])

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
      const list = map.get(ev.date) ?? []
      list.push(ev)
      map.set(ev.date, list)
    }
    return map
  }, [filteredEvents])

  const openCreate = (presetDate?: string) => {
    setEditing(null)
    setModalError('')
    setForm({
      title: '',
      service: activeService,
      date: presetDate || today,
      time: '',
      typeSelect: 'reminder',
      notes: '',
    })
    setModalOpen(true)
  }

  const openEdit = (event: CalendarEvent) => {
    setEditing(event)
    setModalError('')
    const typeSelect =
      event.backendEventType && event.backendEventType in EXTRA_EVENT_TYPE_LABELS
        ? event.backendEventType
        : event.type
    setForm({
      title: event.title,
      service: event.service,
      date: event.date,
      time: event.time ?? '',
      typeSelect,
      notes: event.notes ?? '',
    })
    setModalOpen(true)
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

  const submitForm = async () => {
    if (!form.title.trim() || !form.date || isSubmitting) return
    setIsSubmitting(true)
    setModalError('')
    try {
      const { type, backendEventType } = resolveFormType()
      if (editing) {
        await onUpdateEvent(editing.id, {
          title: form.title,
          service: form.service,
          date: form.date,
          time: form.time,
          type,
          backendEventType,
          notes: form.notes,
        })
      } else {
        await onCreateEvent({
          title: form.title,
          service: form.service,
          date: form.date,
          time: form.time || undefined,
          type,
          backendEventType,
          notes: form.notes || undefined,
        })
      }
      setModalOpen(false)
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsSubmitting(false)
    }
  }

  const runModalAction = async (action: () => void | Promise<void>) => {
    if (isSubmitting) return
    setIsSubmitting(true)
    setModalError('')
    try {
      await action()
      setModalOpen(false)
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err))
    } finally {
      setIsSubmitting(false)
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
          <button type="button" className="btn btn-primary" onClick={() => openCreate()}>
            <Plus size={14} /> New event
          </button>
        }
      />

      {!isMockMode && !isLoading && filteredEvents.length === 0 && view !== 'agenda' ? (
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

      {view === 'month' ? (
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
                        key={ev.id}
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

      {view === 'week' ? (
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
                      items.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          className={`cal-week-event svc-${ev.service}${statusClass(ev)}`}
                          onClick={() => openEdit(ev)}
                        >
                          <span className="cal-event-title">{ev.title}</span>
                          <span className="cal-event-meta tabular">
                            {ev.time ? `${ev.time} · ` : ''}
                            {getEventTypeLabel(ev)}
                            {ev.status === 'cancelled' ? ' · cancelled' : ''}
                          </span>
                        </button>
                      ))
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

      {view === 'agenda' ? (
        <Panel title="Agenda" meta={`${filteredEvents.length} events`} flush>
          {filteredEvents.length ? (
            <div className="list-table">
              {filteredEvents.map((ev) => (
                <div
                  key={ev.id}
                  className={`list-row${ev.completed || ev.status === 'cancelled' ? ' row-completed' : ''}`}
                >
                  <button
                    type="button"
                    className={`check-btn${ev.completed ? ' checked' : ''}`}
                    aria-label={ev.completed ? 'Mark incomplete' : 'Mark complete'}
                    onClick={() =>
                      void onUpdateEvent(ev.id, {
                        status: ev.completed ? 'scheduled' : 'completed',
                        completed: !ev.completed,
                      })
                    }
                  >
                    {ev.completed ? <Check size={12} /> : null}
                  </button>
                  <div className="list-row-main">
                    <span className="list-row-title">{ev.title}</span>
                    <span className="list-row-meta tabular">
                      {ev.date}
                      {ev.time ? ` · ${ev.time}` : ''}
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
                      onClick={() => openEdit(ev)}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label={`Delete ${ev.title}`}
                      onClick={() => void onDeleteEvent(ev.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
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
            editing?.meta?.linkedEntityType === 'gamecut_deliverable'
              ? `Linked GameCut video · ${editing.meta.publishingStatus || 'scheduled'}${editing.meta.isMock ? ' · Mock' : ''}`
              : isMockMode
                ? 'Mock mode event (stored in isolated mock storage).'
                : `Saved to DeveloperHub calendar for ${formatServiceLabel(form.service)}.`
          }
          onClose={() => {
            if (!isSubmitting) setModalOpen(false)
          }}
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
                      setModalOpen(false)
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
                placeholder="e.g. Publish editing breakdown"
                onChange={(e) => setForm({ ...form, title: e.target.value })}
              />
            </label>
            <div className="form-field">
              <span>Service</span>
              <CustomSelect
                id="calendar-service-select"
                ariaLabel="Select service"
                value={form.service}
                onChange={(next) => setForm({ ...form, service: next as CalendarService })}
                options={serviceOptions}
              />
            </div>
            <div className="form-field">
              <span>Type</span>
              <CustomSelect
                id="calendar-type-select"
                ariaLabel="Select event type"
                value={form.typeSelect}
                onChange={(next) => setForm({ ...form, typeSelect: next })}
                options={typeOptions}
              />
            </div>
            <label className="form-field">
              <span>Date</span>
              <input
                type="date"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </label>
            <label className="form-field">
              <span>Time (optional)</span>
              <input
                type="time"
                value={form.time}
                onChange={(e) => setForm({ ...form, time: e.target.value })}
              />
            </label>
            <label className="form-field form-span-2">
              <span>Notes (optional)</span>
              <textarea
                rows={3}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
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
                  onClick={() => void runModalAction(() => onDeleteEvent(editing.id))}
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isSubmitting}
                  onClick={() =>
                    void runModalAction(() =>
                      onUpdateEvent(editing.id, {
                        status: editing.completed ? 'scheduled' : 'completed',
                        completed: !editing.completed,
                      }),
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
                    void runModalAction(() =>
                      onUpdateEvent(editing.id, {
                        status: isEditingCancelled ? 'scheduled' : 'cancelled',
                        completed: false,
                      }),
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
              onClick={() => setModalOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isSubmitting || !form.title.trim() || !form.date}
              onClick={() => void submitForm()}
            >
              {editing ? 'Save changes' : 'Create event'}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
