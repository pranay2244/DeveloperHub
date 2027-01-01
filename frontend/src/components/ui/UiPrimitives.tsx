import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import type { PipelineStageMetric, ServiceState } from '../../types/domain'

export function MetricCard({
  label,
  value,
  meta,
  accent,
}: {
  label: string
  value: ReactNode
  meta?: string
  accent?: 'default' | 'gamecut' | 'codeacademy'
}) {
  return (
    <div className={`metric-card${accent && accent !== 'default' ? ` metric-${accent}` : ''}`}>
      <span className="metric-label">{label}</span>
      <strong className="metric-value tabular">{value}</strong>
      {meta ? <span className="metric-meta">{meta}</span> : null}
    </div>
  )
}

export function Panel({
  title,
  meta,
  action,
  flush,
  children,
}: {
  title?: string
  meta?: string
  action?: ReactNode
  flush?: boolean
  children: ReactNode
}) {
  return (
    <section className="panel">
      {title || action ? (
        <header className="panel-header">
          <div className="panel-heading">
            {title ? <h2 className="panel-title">{title}</h2> : null}
            {meta ? <span className="panel-meta">{meta}</span> : null}
          </div>
          {action ? <div className="panel-action">{action}</div> : null}
        </header>
      ) : null}
      <div className={flush ? 'panel-body flush' : 'panel-body'}>{children}</div>
    </section>
  )
}

export function LiveConnectionStatus({
  label,
  state,
}: {
  label: string
  state: ServiceState
}) {
  return (
    <span className={`live-status live-${state}`} title={`${label}: ${state}`}>
      <span className="live-dot" aria-hidden="true" />
      <span className="live-text">{label}</span>
      <span className="live-state">{state}</span>
    </span>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <div className="empty-state-block">
      <p className="empty-title">{title}</p>
      {description ? <p className="empty-desc">{description}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  )
}

export function Modal({
  title,
  subtitle,
  size = 'md',
  className,
  footer,
  onClose,
  children,
}: {
  title: string
  subtitle?: string
  size?: 'md' | 'lg'
  className?: string
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const surfaceClasses = [
    'modal-surface',
    size === 'lg' ? 'modal-surface-lg' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className={surfaceClasses}>
        <header className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p className="modal-subtitle">{subtitle}</p> : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <X size={16} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-footer">{footer}</footer> : null}
      </div>
    </div>
  )
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  compact,
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (next: T) => void
  ariaLabel: string
  compact?: boolean
}) {
  return (
    <div
      className={`segmented${compact ? ' segmented-compact' : ''}`}
      role="tablist"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`segmented-btn${active ? ' active' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export interface StackedBarPoint {
  label: string
  primary: number
  secondary?: number
}

export function BarChart({
  data,
  primaryLabel,
  secondaryLabel,
  primaryTone = 'accent',
  secondaryTone = 'codeacademy',
  height = 160,
}: {
  data: StackedBarPoint[]
  primaryLabel: string
  secondaryLabel?: string
  primaryTone?: 'accent' | 'gamecut' | 'codeacademy'
  secondaryTone?: 'accent' | 'gamecut' | 'codeacademy'
  height?: number
}) {
  const maxVal = Math.max(
    1,
    ...data.map((d) => d.primary + (d.secondary ?? 0)),
  )

  return (
    <div className="bar-chart">
      <div className="bar-chart-grid" style={{ height }}>
        {data.map((point) => {
          const total = point.primary + (point.secondary ?? 0)
          const totalPct = Math.round((total / maxVal) * 100)
          const primaryPct = total > 0 ? (point.primary / total) * 100 : 0
          const secondaryPct = total > 0 ? ((point.secondary ?? 0) / total) * 100 : 0
          return (
            <div
              key={point.label}
              className="bar-col"
              title={`${point.label}: ${primaryLabel} ${point.primary}${secondaryLabel ? `, ${secondaryLabel} ${point.secondary ?? 0}` : ''}`}
            >
              <span className="bar-value tabular">{total}</span>
              <div className="bar-track">
                <div className="bar-stack" style={{ height: `${totalPct}%` }}>
                  {secondaryLabel && (point.secondary ?? 0) > 0 ? (
                    <span
                      className={`bar-seg tone-${secondaryTone}`}
                      style={{ height: `${secondaryPct}%` }}
                    />
                  ) : null}
                  {point.primary > 0 ? (
                    <span
                      className={`bar-seg tone-${primaryTone}`}
                      style={{ height: `${primaryPct}%` }}
                    />
                  ) : null}
                </div>
              </div>
              <span className="bar-label">{point.label}</span>
            </div>
          )
        })}
      </div>
      <div className="bar-legend">
        <span className="bar-legend-item">
          <span className={`legend-swatch tone-${primaryTone}`} aria-hidden="true" />
          {primaryLabel}
        </span>
        {secondaryLabel ? (
          <span className="bar-legend-item">
            <span className={`legend-swatch tone-${secondaryTone}`} aria-hidden="true" />
            {secondaryLabel}
          </span>
        ) : null}
      </div>
    </div>
  )
}

export function ProgressList({
  stages,
  tone = 'accent',
}: {
  stages: PipelineStageMetric[]
  tone?: 'accent' | 'gamecut' | 'codeacademy'
}) {
  return (
    <div className="progress-list">
      {stages.map((stage) => {
        const pct = stage.total > 0 ? Math.round((stage.count / stage.total) * 100) : 0
        return (
          <div key={stage.label} className="progress-row">
            <div className="progress-meta">
              <span className="progress-label">{stage.label}</span>
              <span className="progress-nums tabular">
                {stage.count} / {stage.total} · {pct}%
              </span>
            </div>
            <div className="progress-track">
              <div className={`progress-fill tone-${tone}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
