import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react'
import {
  buildIsoFromLocalDateTime,
  formatLocalDateTimeParts,
  getLocalTimezoneLabel,
} from '../../services/gameCutAdapter'

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

export interface DateTimePickerProps {
  id?: string
  ariaLabel?: string
  value: string | null | undefined
  onChange: (nextIsoUtc: string | null) => void
  placeholder?: string
  disabled?: boolean
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

function formatTriggerDisplay(iso: string | null | undefined): string {
  if (!iso) return ''
  const parsed = new Date(iso)
  if (!Number.isFinite(parsed.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed)
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function DateTimePicker({
  id,
  ariaLabel = 'Choose date and time',
  value,
  onChange,
  placeholder = 'Select date and time...',
  disabled = false,
}: DateTimePickerProps) {
  const generatedId = useId()
  const triggerId = id ?? generatedId
  const popoverId = `${triggerId}-popover`
  const containerRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  const [open, setOpen] = useState(false)

  const selectedParts = useMemo(() => formatLocalDateTimeParts(value), [value])
  const timezoneLabel = useMemo(() => getLocalTimezoneLabel(), [])

  const initialAnchor = useMemo(() => {
    if (selectedParts) return selectedParts
    const now = new Date()
    return {
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
      hour: now.getHours(),
      minute: now.getMinutes(),
    }
  }, [selectedParts])

  const [viewYear, setViewYear] = useState(initialAnchor.year)
  const [viewMonth, setViewMonth] = useState(initialAnchor.month)
  const [focusedDay, setFocusedDay] = useState(initialAnchor.day)
  const [hour, setHour] = useState(initialAnchor.hour)
  const [minute, setMinute] = useState(initialAnchor.minute)

  useEffect(() => {
    if (!open) return
    const anchor = selectedParts ?? {
      year: new Date().getFullYear(),
      month: new Date().getMonth(),
      day: new Date().getDate(),
      hour: 12,
      minute: 0,
    }
    setViewYear(anchor.year)
    setViewMonth(anchor.month)
    setFocusedDay(anchor.day)
    setHour(anchor.hour)
    setMinute(anchor.minute)
  }, [open, selectedParts])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [open])

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay()
  const totalDays = daysInMonth(viewYear, viewMonth)
  const today = new Date()

  const commitDateTime = (nextYear: number, nextMonth: number, nextDay: number, nextHour: number, nextMinute: number) => {
    const safeHour = Math.max(0, Math.min(23, Number.isFinite(nextHour) ? nextHour : 0))
    const safeMinute = Math.max(0, Math.min(59, Number.isFinite(nextMinute) ? nextMinute : 0))
    const iso = buildIsoFromLocalDateTime({
      year: nextYear,
      month: nextMonth,
      day: nextDay,
      hour: safeHour,
      minute: safeMinute,
    })
    onChange(iso)
  }

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1)
      setViewMonth(11)
    } else {
      setViewMonth((m) => m - 1)
    }
    setFocusedDay(1)
  }

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1)
      setViewMonth(0)
    } else {
      setViewMonth((m) => m + 1)
    }
    setFocusedDay(1)
  }

  const handleDaySelect = (day: number) => {
    setFocusedDay(day)
    commitDateTime(viewYear, viewMonth, day, hour, minute)
  }

  const handleHourChange = (nextRaw: string) => {
    const parsed = Number(nextRaw)
    if (!Number.isInteger(parsed)) return
    const clamped = Math.max(0, Math.min(23, parsed))
    setHour(clamped)
    if (selectedParts) {
      commitDateTime(selectedParts.year, selectedParts.month, selectedParts.day, clamped, minute)
    }
  }

  const handleMinuteChange = (nextRaw: string) => {
    const parsed = Number(nextRaw)
    if (!Number.isInteger(parsed)) return
    const clamped = Math.max(0, Math.min(59, parsed))
    setMinute(clamped)
    if (selectedParts) {
      commitDateTime(selectedParts.year, selectedParts.month, selectedParts.day, hour, clamped)
    }
  }

  const handlePickToday = () => {
    const now = new Date()
    const y = now.getFullYear()
    const m = now.getMonth()
    const d = now.getDate()
    setViewYear(y)
    setViewMonth(m)
    setFocusedDay(d)
    commitDateTime(y, m, d, hour, minute)
  }

  const handleClear = () => {
    onChange(null)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let delta = 0
    if (event.key === 'ArrowRight') delta = 1
    else if (event.key === 'ArrowLeft') delta = -1
    else if (event.key === 'ArrowDown') delta = 7
    else if (event.key === 'ArrowUp') delta = -7
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handleDaySelect(Math.min(focusedDay, totalDays))
      return
    } else {
      return
    }
    event.preventDefault()
    const targetDate = new Date(viewYear, viewMonth, focusedDay + delta)
    setViewYear(targetDate.getFullYear())
    setViewMonth(targetDate.getMonth())
    setFocusedDay(targetDate.getDate())
  }

  const displayText = formatTriggerDisplay(value)

  return (
    <div ref={containerRef} className="dtp-root">
      <div className="dtp-trigger-row">
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          className={`dtp-trigger${displayText ? ' has-value' : ''}${open ? ' open' : ''}`}
          aria-label={ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? popoverId : undefined}
          disabled={disabled}
          onClick={() => setOpen((prev) => !prev)}
        >
          <Calendar size={14} className="dtp-icon" aria-hidden="true" />
          <span className="dtp-trigger-text tabular">{displayText || placeholder}</span>
        </button>
        {displayText && !disabled ? (
          <button
            type="button"
            className="dtp-clear-btn"
            aria-label="Clear target publish time"
            onClick={handleClear}
          >
            <X size={13} />
          </button>
        ) : null}
      </div>

      <span className="dtp-timezone-hint">{timezoneLabel}</span>

      {open ? (
        <div
          id={popoverId}
          role="dialog"
          aria-label={ariaLabel}
          className="dtp-popover"
        >
          <div className="dtp-cal-header">
            <button
              type="button"
              className="dtp-nav-btn"
              aria-label="Previous month"
              onClick={goPrevMonth}
            >
              <ChevronLeft size={14} />
            </button>
            <span className="dtp-month-label">
              {MONTHS[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              className="dtp-nav-btn"
              aria-label="Next month"
              onClick={goNextMonth}
            >
              <ChevronRight size={14} />
            </button>
          </div>

          <div className="dtp-weekdays" aria-hidden="true">
            {WEEKDAYS.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>

          <div
            className="dtp-days-grid"
            role="grid"
            aria-label={`${MONTHS[viewMonth]} ${viewYear}`}
            onKeyDown={handleGridKeyDown}
          >
            {Array.from({ length: firstWeekday }).map((_, idx) => (
              <span key={`empty-${idx}`} className="dtp-day-empty" aria-hidden="true" />
            ))}
            {Array.from({ length: totalDays }).map((_, idx) => {
              const day = idx + 1
              const isSelected =
                selectedParts !== null &&
                selectedParts.year === viewYear &&
                selectedParts.month === viewMonth &&
                selectedParts.day === day
              const isToday =
                today.getFullYear() === viewYear &&
                today.getMonth() === viewMonth &&
                today.getDate() === day
              const isFocused = focusedDay === day
              return (
                <button
                  key={day}
                  type="button"
                  tabIndex={isFocused ? 0 : -1}
                  className={`dtp-day${isSelected ? ' selected' : ''}${isToday ? ' today' : ''}`}
                  aria-label={`${MONTHS[viewMonth]} ${day}, ${viewYear}`}
                  aria-pressed={isSelected}
                  onClick={() => handleDaySelect(day)}
                >
                  {day}
                </button>
              )
            })}
          </div>

          <div className="dtp-time-row">
            <span className="dtp-time-label">
              <Clock size={12} aria-hidden="true" /> Time
            </span>
            <div className="dtp-time-inputs">
              <label className="dtp-time-field">
                <span className="sr-only">Hour (0-23)</span>
                <select
                  aria-label="Hour"
                  value={hour}
                  onChange={(e) => handleHourChange(e.target.value)}
                >
                  {Array.from({ length: 24 }).map((_, h) => (
                    <option key={h} value={h}>
                      {pad2(h)}
                    </option>
                  ))}
                </select>
                <ChevronDown size={12} className="dtp-time-chevron" aria-hidden="true" />
              </label>
              <span className="dtp-time-sep" aria-hidden="true">
                :
              </span>
              <label className="dtp-time-field">
                <span className="sr-only">Minute (0-59)</span>
                <select
                  aria-label="Minute"
                  value={minute}
                  onChange={(e) => handleMinuteChange(e.target.value)}
                >
                  {Array.from({ length: 60 }).map((_, m) => (
                    <option key={m} value={m}>
                      {pad2(m)}
                    </option>
                  ))}
                </select>
                <ChevronDown size={12} className="dtp-time-chevron" aria-hidden="true" />
              </label>
            </div>
          </div>

          <div className="dtp-footer">
            <button type="button" className="text-btn" onClick={handlePickToday}>
              Today
            </button>
            <div className="dtp-footer-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleClear}>
                Clear
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  setOpen(false)
                  triggerRef.current?.focus()
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
