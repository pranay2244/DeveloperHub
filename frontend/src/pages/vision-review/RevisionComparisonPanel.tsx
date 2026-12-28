import { useMemo, useState } from 'react'
import { Check, History, Minus, Pencil, Plus } from 'lucide-react'
import { SegmentedControl } from '../../components/ui/UiPrimitives'
import {
  DECISION_LABELS,
  REVIEW_STATUS_LABELS,
  compareRevisionSnapshots,
  formatSeconds,
} from '../../services/visionReviewAdapter'
import type { BackendAnnotationDocument, RevisionSnapshot } from '../../types/visionReview'

type ViewMode = 'compare' | 'snapshot'

function formatDiffValue(field: string, value: string | number | null): string {
  if (value === null || value === '') return '—'
  if ((field === 'start_seconds' || field === 'end_seconds') && typeof value === 'number') {
    return formatSeconds(value)
  }
  return String(value)
}

export function RevisionComparisonPanel({
  historical,
  current,
  isCurrentRevision = false,
  rawJson,
  compareTargetOptions,
  activeCompareTarget,
  onCompareTargetChange,
}: {
  historical: RevisionSnapshot
  current: RevisionSnapshot | null
  isCurrentRevision?: boolean
  rawJson: BackendAnnotationDocument
  compareTargetOptions?: Array<{ value: string; label: string }>
  activeCompareTarget?: string
  onCompareTargetChange?: (next: string) => void
}) {
  const canCompare = Boolean(current) && (!isCurrentRevision || Boolean(current?.is_draft))
  const [viewMode, setViewMode] = useState<ViewMode>(canCompare ? 'compare' : 'snapshot')

  const effectiveMode: ViewMode = canCompare ? viewMode : 'snapshot'

  const comparison = useMemo(() => {
    if (!current) return null
    return compareRevisionSnapshots(historical, current)
  }, [historical, current])

  return (
    <div className="vr-rev-detail" data-readonly="true">
      <div
        className={`vr-rev-hist-banner${isCurrentRevision ? ' is-current' : ''}`}
        role="note"
      >
        <History size={13} />
        <span>
          {isCurrentRevision ? (
            <>
              <strong>Current saved revision ({historical.label})</strong> — read-only snapshot.
            </>
          ) : (
            <>
              <strong>Historical snapshot ({historical.label})</strong> — read-only. Viewing this
              does not overwrite your current working annotation.
            </>
          )}
        </span>
      </div>

      <div className="vr-rev-detail-meta">
        <span>
          Status:{' '}
          <strong className={`vr-status-text vr-status-${historical.review_status}`}>
            {REVIEW_STATUS_LABELS[historical.review_status]}
          </strong>
        </span>
        <span>
          Decision: <strong>{DECISION_LABELS[historical.decision]}</strong>
        </span>
        <span>
          Coords: <code>{historical.timestamp_mode}</code>
        </span>
        {historical.created_at ? (
          <span className="tabular">{new Date(historical.created_at).toLocaleString()}</span>
        ) : null}
        {historical.author ? <span>Author: {historical.author}</span> : null}
        {historical.sha256 ? (
          <span className="vr-rev-mono">SHA {historical.sha256.slice(0, 12)}</span>
        ) : null}
        {historical.parent_sha256 ? (
          <span className="vr-rev-mono">Parent {historical.parent_sha256.slice(0, 10)}</span>
        ) : null}
      </div>

      {historical.summary_note ? (
        <p className="vr-rev-summary-note">{historical.summary_note}</p>
      ) : null}

      {canCompare ? (
        <div className="vr-rev-controls">
          <SegmentedControl<ViewMode>
            ariaLabel="Revision inspection mode"
            compact
            value={effectiveMode}
            onChange={setViewMode}
            options={[
              { value: 'compare', label: 'Compare' },
              { value: 'snapshot', label: 'Snapshot' },
            ]}
          />
          {effectiveMode === 'compare' &&
          compareTargetOptions &&
          compareTargetOptions.length > 1 &&
          activeCompareTarget &&
          onCompareTargetChange ? (
            <SegmentedControl<string>
              ariaLabel="Compare against target"
              compact
              value={activeCompareTarget}
              onChange={onCompareTargetChange}
              options={compareTargetOptions}
            />
          ) : null}
        </div>
      ) : null}

      {effectiveMode === 'compare' && comparison ? (
        <div className="vr-diff-wrap" aria-label={`Comparison between ${comparison.base.label} and ${comparison.target.label}`}>
          <div className="vr-diff-header">
            <span className="vr-subtle-label">
              {comparison.base.label} → {comparison.target.label}
            </span>
            <div className="vr-diff-counts tabular">
              {comparison.summary.added_segments > 0 ? (
                <span className="vr-diff-chip is-added">
                  +{comparison.summary.added_segments} added
                </span>
              ) : null}
              {comparison.summary.removed_segments > 0 ? (
                <span className="vr-diff-chip is-removed">
                  −{comparison.summary.removed_segments} removed
                </span>
              ) : null}
              {comparison.summary.modified_segments > 0 ? (
                <span className="vr-diff-chip is-modified">
                  ~{comparison.summary.modified_segments} modified
                </span>
              ) : null}
              {comparison.summary.metadata_changes > 0 ? (
                <span className="vr-diff-chip is-meta">
                  {comparison.summary.metadata_changes} status/meta
                </span>
              ) : null}
            </div>
          </div>

          {!comparison.summary.has_changes ? (
            <div className="vr-diff-empty">
              <Check size={13} /> No differences between {comparison.base.label} and{' '}
              {comparison.target.label}.
            </div>
          ) : (
            <>
              {comparison.metadata_changes.length > 0 ? (
                <div className="vr-diff-section">
                  <span className="vr-subtle-label">Status & metadata changes</span>
                  <div className="vr-diff-meta-list">
                    {comparison.metadata_changes.map((change) => (
                      <div key={change.field} className="vr-diff-meta-row">
                        <span className="vr-diff-field">{change.label}</span>
                        <span className="vr-diff-before">{change.before ?? '—'}</span>
                        <span className="vr-diff-arrow" aria-hidden="true">
                          →
                        </span>
                        <span className="vr-diff-after">{change.after ?? '—'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {comparison.added_labels.length > 0 || comparison.removed_labels.length > 0 ? (
                <div className="vr-diff-section">
                  <span className="vr-subtle-label">Label changes</span>
                  <div className="vr-diff-labels">
                    {comparison.removed_labels.map((lbl) => (
                      <span key={`rm-${lbl}`} className="vr-diff-chip is-removed">
                        − {lbl}
                      </span>
                    ))}
                    {comparison.added_labels.map((lbl) => (
                      <span key={`add-${lbl}`} className="vr-diff-chip is-added">
                        + {lbl}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {comparison.segment_diffs.some((d) => d.kind !== 'unchanged') ? (
                <div className="vr-diff-section">
                  <span className="vr-subtle-label">Segment changes</span>
                  <div className="vr-diff-seg-list">
                    {comparison.segment_diffs
                      .filter((d) => d.kind !== 'unchanged')
                      .map((diff) => {
                        const seg = diff.after ?? diff.before
                        return (
                          <div
                            key={diff.segment_id}
                            className={`vr-diff-seg is-${diff.kind}`}
                          >
                            <div className="vr-diff-seg-head">
                              <span className="vr-diff-seg-kind">
                                {diff.kind === 'added' ? (
                                  <Plus size={11} />
                                ) : diff.kind === 'removed' ? (
                                  <Minus size={11} />
                                ) : (
                                  <Pencil size={11} />
                                )}
                                {diff.kind}
                              </span>
                              <code className="vr-seg-id">{diff.segment_id}</code>
                              {seg ? (
                                <span className="vr-rev-meta tabular">
                                  {seg.action.toUpperCase()} · {formatSeconds(seg.start_seconds)}–
                                  {formatSeconds(seg.end_seconds)}
                                </span>
                              ) : null}
                            </div>

                            {diff.kind === 'added' && diff.after ? (
                              <div className="vr-diff-seg-body">
                                <span>{diff.after.label || '(no label)'}</span>
                                {diff.after.notes ? (
                                  <span className="vr-diff-note">{diff.after.notes}</span>
                                ) : null}
                              </div>
                            ) : null}

                            {diff.kind === 'removed' && diff.before ? (
                              <div className="vr-diff-seg-body">
                                <span>{diff.before.label || '(no label)'}</span>
                                {diff.before.notes ? (
                                  <span className="vr-diff-note">{diff.before.notes}</span>
                                ) : null}
                              </div>
                            ) : null}

                            {diff.kind === 'modified' ? (
                              <div className="vr-diff-seg-body">
                                {diff.changes.map((chg) => (
                                  <div key={chg.field} className="vr-diff-meta-row">
                                    <span className="vr-diff-field">{chg.label}</span>
                                    <span className="vr-diff-before tabular">
                                      {formatDiffValue(chg.field, chg.before)}
                                    </span>
                                    <span className="vr-diff-arrow" aria-hidden="true">
                                      →
                                    </span>
                                    <span className="vr-diff-after tabular">
                                      {formatDiffValue(chg.field, chg.after)}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                  </div>
                </div>
              ) : null}

              {comparison.summary.unchanged_segments > 0 ? (
                <p className="vr-note tabular">
                  {comparison.summary.unchanged_segments}{' '}
                  {comparison.summary.unchanged_segments === 1 ? 'segment' : 'segments'} unchanged.
                </p>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div className="vr-snapshot-body">
          {historical.labels.length > 0 ? (
            <div className="vr-diff-labels">
              {historical.labels.map((lbl) => (
                <span key={lbl} className="gc-format-tag">
                  {lbl}
                </span>
              ))}
            </div>
          ) : null}

          {historical.notes ? (
            <div className="vr-diff-section">
              <span className="vr-subtle-label">Notes</span>
              <p className="vr-rev-summary-note">{historical.notes}</p>
            </div>
          ) : null}

          <div className="vr-diff-section">
            <span className="vr-subtle-label">
              Segments ({historical.segments.length})
            </span>
            {historical.segments.length ? (
              <div className="vr-diff-seg-list">
                {historical.segments.map((seg) => (
                  <div key={seg.segment_id} className="vr-diff-seg">
                    <div className="vr-diff-seg-head">
                      <code className="vr-seg-id">{seg.segment_id}</code>
                      <span className="vr-rev-meta tabular">
                        {seg.action.toUpperCase()} · {formatSeconds(seg.start_seconds)}–
                        {formatSeconds(seg.end_seconds)}
                      </span>
                    </div>
                    {seg.label || seg.notes ? (
                      <div className="vr-diff-seg-body">
                        {seg.label ? <span>{seg.label}</span> : null}
                        {seg.notes ? <span className="vr-diff-note">{seg.notes}</span> : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="vr-note">No segments recorded in this revision.</p>
            )}
          </div>

          <details className="vr-meta-disclosure">
            <summary>Raw annotation JSON</summary>
            <div className="vr-disclosure-body">
              <pre className="vr-json-preview" aria-label="Historical revision annotation JSON">
                {JSON.stringify(rawJson, null, 2)}
              </pre>
            </div>
          </details>
        </div>
      )}
    </div>
  )
}
