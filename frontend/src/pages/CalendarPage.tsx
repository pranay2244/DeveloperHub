import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect } from '../components/ui/SelectControls'
import { EmptyState, Modal, Panel, SegmentedControl } from '../components/ui/UiPrimitives'
import {
  filterEventsByScope,
  todayIsoDate,
  type CreateCalendarEventInput,
  type UpdateCalendarEventInput,
} from '../services/calendarRepository'
import type {
  CalendarEvent,
  CalendarEventType,
  RouteState,
  ServiceId,
} from '../types/domain'

type CalendarView = 'month' | 'week' | 'agenda'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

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

export function CalendarPage({
  events,
  activeService,
  isMockMode = false,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  initialCreateOpen,
  onConsumedInitialCreate,
  onNavigate,
}: {
  events: CalendarEvent[]
  activeService: ServiceId
  isMockMode?: boolean
  onCreateEvent: (input: CreateCalendarEventInput) => void
  onUpdateEvent: (id: string, patch: UpdateCalendarEventInput) => void
  onDeleteEvent: (id: string) => void
  initialCreateOpen?: boolean
  onConsumedInitialCreate?: () => void
  onNavigate?: (next: RouteState) => void
}) {
  const [view, setView] = useState<CalendarView>('month')
  const [anchor, setAnchor] = useState<Date>(() => parseIsoDate(todayIsoDate()))
  const [modalOpen, setModalOpen] = useState(Boolean(initialCreateOpen))
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [form, setForm] = useState<{
    title: string
    service: ServiceId
    date: string
    time: string
    type: CalendarEventType
    notes: string
  }>(() => ({
    title: '',
    service: activeService,
    date: todayIsoDate(),
    time: '',
    type: 'reminder',
    notes: '',
  }))

  useEffect(() => {
    if (!initialCreateOpen) return
    setEditing(null)
    setForm({
      title: '',
      service: activeService,
      date: todayIsoDate(),
      time: '',
      type: 'reminder',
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
    setForm({
      title: '',
      service: activeService,
      date: presetDate || today,
      time: '',
      type: 'reminder',
      notes: '',
    })
    setModalOpen(true)
  }

  const openEdit = (event: CalendarEvent) => {
    setEditing(event)
    setForm({
      title: event.title,
      service: event.service,
      date: event.date,
      time: event.time ?? '',
      type: event.type,
      notes: event.notes ?? '',
    })
    setModalOpen(true)
  }

  const submitForm = () => {
    if (!form.title.trim() || !form.date) return
    if (editing) {
      onUpdateEvent(editing.id, {
        title: form.title,
        service: form.service,
        date: form.date,
        time: form.time || undefined,
        type: form.type,
        notes: form.notes || undefined,
      })
    } else {
      onCreateEvent({
        title: form.title,
        service: form.service,
        date: form.date,
        time: form.time || undefined,
        type: form.type,
        notes: form.notes || undefined,
      })
    }
    setModalOpen(false)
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
      const cells = buildWeekCells(anchor)
      return `${cells[0].iso} – ${cells[6].iso}`
    }
    return anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  }, [anchor, view])

  const monthCells = useMemo(() => buildMonthCells(anchor), [anchor])
  const weekCells = useMemo(() => buildWeekCells(anchor), [anchor])

  return (
    <div className="page-stack">
      <PageHeader
        title="Calendar"
        meta={`${activeServiceLabel} · ${filteredEvents.length} ${filteredEvents.length === 1 ? 'event' : 'events'}${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => openCreate()}>
            <Plus size={14} /> New event
          </button>
        }
      />

      {!isMockMode && filteredEvents.length === 0 && view !== 'agenda' ? (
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
                        className={`cal-event-item svc-${ev.service}${ev.completed ? ' done' : ''}`}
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
                          className={`cal-week-event svc-${ev.service}${ev.completed ? ' done' : ''}`}
                          onClick={() => openEdit(ev)}
                        >
                          <span className="cal-event-title">{ev.title}</span>
                          <span className="cal-event-meta tabular">
                            {ev.time ? `${ev.time} · ` : ''}
                            {ev.type}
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
                <div key={ev.id} className={`list-row${ev.completed ? ' row-completed' : ''}`}>
                  <button
                    type="button"
                    className={`check-btn${ev.completed ? ' checked' : ''}`}
                    aria-label={ev.completed ? 'Mark incomplete' : 'Mark complete'}
                    onClick={() => onUpdateEvent(ev.id, { completed: !ev.completed })}
                  >
                    {ev.completed ? <Check size={12} /> : null}
                  </button>
                  <div className="list-row-main">
                    <span className="list-row-title">{ev.title}</span>
                    <span className="list-row-meta tabular">
                      {ev.date}
                      {ev.time ? ` · ${ev.time}` : ''}
                      {' · '}
                      {ev.type}
                      {' · '}
                      <span className={`tone-text-${ev.service}`}>
                        {ev.service === 'gamecut' ? 'GameCut' : 'CodeAcademy'}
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
                      onClick={() => onDeleteEvent(ev.id)}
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
                : `Saved for ${activeServiceLabel} locally until a backend calendar endpoint is connected.`
          }
          onClose={() => setModalOpen(false)}
        >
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
                onChange={(next) => setForm({ ...form, service: next as ServiceId })}
                options={[
                  { value: 'gamecut', label: 'GameCut' },
                  { value: 'codeacademy', label: 'CodeAcademy' },
                ]}
              />
            </div>
            <div className="form-field">
              <span>Type</span>
              <CustomSelect
                id="calendar-type-select"
                ariaLabel="Select event type"
                value={form.type}
                onChange={(next) => setForm({ ...form, type: next as CalendarEventType })}
                options={[
                  { value: 'reminder', label: 'Reminder' },
                  { value: 'deadline', label: 'Deadline' },
                  { value: 'target', label: 'Target' },
                ]}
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
                  onClick={() => {
                    onDeleteEvent(editing.id)
                    setModalOpen(false)
                  }}
                >
                  Delete
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    onUpdateEvent(editing.id, { completed: !editing.completed })
                    setModalOpen(false)
                  }}
                >
                  {editing.completed ? 'Mark open' : 'Mark complete'}
                </button>
              </>
            ) : null}
            <div className="modal-actions-spacer" />
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!form.title.trim() || !form.date}
              onClick={submitForm}
            >
              {editing ? 'Save changes' : 'Create event'}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
