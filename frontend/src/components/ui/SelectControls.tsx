import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { filterSelectOptions, type SelectOption } from './selectUtils'

export type { SelectOption }

function useOutsideClose(
  ref: React.RefObject<HTMLDivElement | null>,
  open: boolean,
  onClose: () => void,
) {
  useEffect(() => {
    if (!open) return
    const onMouseDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClose()
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [ref, open, onClose])
}

function nextEnabledIndex(options: SelectOption[], start: number, step: 1 | -1): number {
  if (!options.length) return -1
  let idx = start
  for (let i = 0; i < options.length; i++) {
    idx = (idx + step + options.length) % options.length
    if (!options[idx].disabled) return idx
  }
  return -1
}

/**
 * Custom-styled accessible select control for small fixed option lists
 * (e.g. content type, status filters, calendar service/type).
 * Reusable across CodeAcademy, GameCut, and shared workspace views.
 */
export function CustomSelect({
  options,
  value,
  onChange,
  placeholder = 'Select an option',
  ariaLabel,
  id,
  disabled,
  compact,
  prefixLabel,
}: {
  options: SelectOption[]
  value: string
  onChange: (next: string) => void
  placeholder?: string
  ariaLabel?: string
  id?: string
  disabled?: boolean
  compact?: boolean
  prefixLabel?: string
}) {
  const generatedId = useId()
  const listboxId = `${id || generatedId}-listbox`
  const containerRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  )

  useOutsideClose(containerRef, open, () => setOpen(false))

  useEffect(() => {
    if (!open) return
    const selectedIndex = options.findIndex((opt) => opt.value === value && !opt.disabled)
    const fallback = options.findIndex((opt) => !opt.disabled)
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : fallback)
  }, [open, options, value])

  useEffect(() => {
    if (open && activeIndex >= 0) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, activeIndex])

  const commitSelection = (option: SelectOption) => {
    if (option.disabled) return
    onChange(option.value)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled) return
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        setOpen(true)
      }
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) => nextEnabledIndex(options, prev < 0 ? -1 : prev, 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) => nextEnabledIndex(options, prev < 0 ? 0 : prev, -1))
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(nextEnabledIndex(options, -1, 1))
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(nextEnabledIndex(options, 0, -1))
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (activeIndex >= 0 && options[activeIndex]) {
        commitSelection(options[activeIndex])
      }
    }
  }

  const activeOptionId =
    open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined

  return (
    <div
      ref={containerRef}
      className={`cselect${compact ? ' cselect-compact' : ''}${open ? ' is-open' : ''}`}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        className="cselect-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={ariaLabel}
        aria-activedescendant={activeOptionId}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="cselect-value">
          {prefixLabel ? <span className="cselect-prefix">{prefixLabel}</span> : null}
          <span className={selected ? 'cselect-label' : 'cselect-placeholder'}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown size={14} className={`cselect-chevron${open ? ' rotated' : ''}`} aria-hidden="true" />
      </button>

      {open ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className="cselect-menu"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value
            const isActive = idx === activeIndex
            return (
              <button
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                ref={(el) => {
                  optionRefs.current[idx] = el
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled}
                tabIndex={-1}
                className={`cselect-option${isSelected ? ' selected' : ''}${isActive ? ' active' : ''}`}
                onMouseEnter={() => {
                  if (!opt.disabled) setActiveIndex(idx)
                }}
                onClick={() => commitSelection(opt)}
              >
                <span className="cselect-option-copy">
                  <span className="cselect-option-label">{opt.label}</span>
                  {opt.description ? (
                    <span className="cselect-option-desc">{opt.description}</span>
                  ) : null}
                </span>
                {isSelected ? <Check size={13} className="cselect-check" aria-hidden="true" /> : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Custom-styled accessible searchable combobox for growing lists
 * (e.g. CodeAcademy topics, GameCut projects/recordings).
 */
export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = 'Select an option',
  searchPlaceholder = 'Search...',
  emptyMessage = 'No matching options',
  noOptionsMessage,
  allowClear = false,
  clearLabel = 'Clear selection',
  ariaLabel,
  id,
  disabled,
}: {
  options: SelectOption[]
  value: string
  onChange: (next: string) => void
  placeholder?: string
  searchPlaceholder?: string
  emptyMessage?: string
  noOptionsMessage?: string
  allowClear?: boolean
  clearLabel?: string
  ariaLabel?: string
  id?: string
  disabled?: boolean
}) {
  const generatedId = useId()
  const listboxId = `${id || generatedId}-listbox`
  const containerRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  )

  const filtered = useMemo(() => filterSelectOptions(options, query), [options, query])

  useOutsideClose(containerRef, open, () => {
    setOpen(false)
    setQuery('')
  })

  useEffect(() => {
    if (!open) return
    const selectedIndex = filtered.findIndex((opt) => opt.value === value && !opt.disabled)
    const fallback = filtered.findIndex((opt) => !opt.disabled)
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : fallback)
  }, [open, filtered, value])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      searchRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (open && activeIndex >= 0) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, activeIndex])

  const closeMenu = () => {
    setOpen(false)
    setQuery('')
    triggerRef.current?.focus()
  }

  const commitSelection = (option: SelectOption) => {
    if (option.disabled) return
    onChange(option.value)
    closeMenu()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled) return
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        setOpen(true)
      }
      return
    }

    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      setQuery('')
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((prev) => nextEnabledIndex(filtered, prev < 0 ? -1 : prev, 1))
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((prev) => nextEnabledIndex(filtered, prev < 0 ? 0 : prev, -1))
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(nextEnabledIndex(filtered, -1, 1))
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(nextEnabledIndex(filtered, 0, -1))
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (activeIndex >= 0 && filtered[activeIndex]) {
        commitSelection(filtered[activeIndex])
      }
    }
  }

  const activeOptionId =
    open && activeIndex >= 0 ? `${listboxId}-opt-${activeIndex}` : undefined

  const showClearButton = allowClear && Boolean(selected && selected.value !== '') && !disabled
  const resolvedEmptyMessage =
    options.length === 0 && !query.trim() ? (noOptionsMessage ?? emptyMessage) : emptyMessage

  return (
    <div
      ref={containerRef}
      className={`cselect${open ? ' is-open' : ''}`}
      onKeyDown={handleKeyDown}
    >
      <div className={`cselect-trigger-wrap${showClearButton ? ' has-clear' : ''}`}>
        <button
          ref={triggerRef}
          id={id}
          type="button"
          disabled={disabled}
          className="cselect-trigger"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-label={ariaLabel}
          onClick={() => {
            if (open) {
              setOpen(false)
              setQuery('')
            } else {
              setOpen(true)
            }
          }}
        >
          <span className="cselect-value">
            <span className={selected ? 'cselect-label' : 'cselect-placeholder'}>
              {selected ? selected.label : placeholder}
            </span>
          </span>
          <ChevronDown size={14} className={`cselect-chevron${open ? ' rotated' : ''}`} aria-hidden="true" />
        </button>
        {showClearButton ? (
          <button
            type="button"
            className="cselect-trigger-clear"
            aria-label={clearLabel}
            onClick={() => {
              onChange('')
              setQuery('')
              setOpen(false)
              triggerRef.current?.focus()
            }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {open ? (
        <div className="cselect-menu cselect-menu-searchable">
          <div className="cselect-search-row">
            <Search size={13} className="cselect-search-icon" aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query ? (
              <button
                type="button"
                className="cselect-clear-btn"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('')
                  searchRef.current?.focus()
                }}
              >
                <X size={12} />
              </button>
            ) : null}
          </div>

          <div id={listboxId} role="listbox" aria-label={ariaLabel} className="cselect-options">
            {filtered.length ? (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value
                const isActive = idx === activeIndex
                return (
                  <button
                    key={opt.value}
                    id={`${listboxId}-opt-${idx}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    tabIndex={-1}
                    className={`cselect-option${isSelected ? ' selected' : ''}${isActive ? ' active' : ''}`}
                    onMouseEnter={() => {
                      if (!opt.disabled) setActiveIndex(idx)
                    }}
                    onClick={() => commitSelection(opt)}
                  >
                    <span className="cselect-option-copy">
                      <span className="cselect-option-label">{opt.label}</span>
                      {opt.description ? (
                        <span className="cselect-option-desc">{opt.description}</span>
                      ) : null}
                    </span>
                    {isSelected ? <Check size={13} className="cselect-check" aria-hidden="true" /> : null}
                  </button>
                )
              })
            ) : (
              <div className="cselect-empty">{resolvedEmptyMessage}</div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
