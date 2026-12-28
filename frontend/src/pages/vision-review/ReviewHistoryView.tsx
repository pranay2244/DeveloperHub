import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, RotateCcw, Search } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import {
  DECISION_LABELS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_OPTIONS,
  isReopenableStatus,
} from '../../services/visionReviewAdapter'
import { visionReviewApi } from '../../services/visionReviewApi'
import type {
  BackendVisionReviewRevision,
  CandidateView,
} from '../../types/visionReview'

export function ReviewHistoryView({
  isMockMode,
  onOpenCandidate,
}: {
  isMockMode: boolean
  onOpenCandidate: (candidateKey: string) => void
}) {
  const [candidates, setCandidates] = useState<CandidateView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})
  const [revisionsByKey, setRevisionsByKey] = useState<Record<string, BackendVisionReviewRevision[]>>(
    {},
  )
  const [loadingRevKey, setLoadingRevKey] = useState<string | null>(null)
  const [selectedDetail, setSelectedDetail] = useState<Record<string, BackendVisionReviewRevision>>(
    {},
  )
  const [reopeningKey, setReopeningKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const loadCandidates = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const state = await visionReviewApi.getState()
      setCandidates(state.candidates)
    } catch (err) {
      setCandidates([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadCandidates()
  }, [loadCandidates])

  const loadRevisions = async (candidateKey: string) => {
    setLoadingRevKey(candidateKey)
    try {
      const list = await visionReviewApi.listRevisions(candidateKey)
      setRevisionsByKey((prev) => ({ ...prev, [candidateKey]: list }))
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setLoadingRevKey(null)
    }
  }

  const toggleExpand = async (candidateKey: string) => {
    const nextOpen = !expandedKeys[candidateKey]
    setExpandedKeys((prev) => ({ ...prev, [candidateKey]: nextOpen }))
    if (nextOpen && !revisionsByKey[candidateKey]) {
      await loadRevisions(candidateKey)
    }
  }

  const handleInspectRevision = async (candidateKey: string, revisionNumber: number) => {
    try {
      const detail = await visionReviewApi.getRevision(candidateKey, revisionNumber)
      setSelectedDetail((prev) => ({ ...prev, [`${candidateKey}:${revisionNumber}`]: detail }))
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleReopen = async (candidate: CandidateView) => {
    setReopeningKey(candidate.candidate_key)
    setFeedback(null)
    try {
      const result = await visionReviewApi.reopenCandidate(candidate.candidate_key, {
        expected_sha256: candidate.current_sha256,
        summary_note: 'Reopened from Review History',
      })
      setFeedback({
        kind: 'success',
        text: `Reopened ${candidate.candidate_key} as revision ${result.revision_number}.`,
      })
      await loadCandidates()
      await loadRevisions(candidate.candidate_key)
      setExpandedKeys((prev) => ({ ...prev, [candidate.candidate_key]: true }))
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setReopeningKey(null)
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return candidates.filter((cand) => {
      if (statusFilter !== 'all' && cand.review_status !== statusFilter) return false
      if (!q) return true
      const haystack = [
        cand.candidate_key,
        cand.title,
        cand.recording_filename,
        cand.project?.name ?? '',
        cand.deliverable?.title ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [candidates, search, statusFilter])

  return (
    <div className="page-stack">
      <PageHeader
        title="Review History"
        meta={`${filtered.length} candidate ${filtered.length === 1 ? 'record' : 'records'}${isMockMode ? ' · Mock mode' : ''} · Immutable candidate-scoped annotation revisions`}
        actions={
          <button type="button" className="btn btn-secondary" onClick={() => void loadCandidates()}>
            Refresh
          </button>
        }
      />

      <div className="inline-notice" role="status">
        <span>
          Showing candidate-scoped revisions from{' '}
          <code>/api/gamecut/vision-review/candidates/{'{candidate_key}'}/revisions</code>.
          Deliverable-level revision history is not supported by the unified backend.
        </span>
      </div>

      {error ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`inline-notice${feedback.kind === 'error' ? ' notice-error' : ''}`}
          role={feedback.kind === 'success' ? 'status' : 'alert'}
        >
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="toolbar-row">
        <div className="toolbar-left">
          <label className="search-input">
            <Search size={14} />
            <input
              placeholder="Search candidate keys, titles, recordings, or projects"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="filter-control">
          <CustomSelect
            id="history-status-filter"
            ariaLabel="Filter history by review status"
            compact
            prefixLabel="Status:"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[{ value: 'all', label: 'All statuses' }, ...REVIEW_STATUS_OPTIONS]}
          />
        </div>
      </div>

      {loading ? (
        <Panel>
          <p className="vr-note">Loading candidate review history...</p>
        </Panel>
      ) : filtered.length ? (
        <div className="gc-history-list">
          {filtered.map((candidate) => {
            const expanded = Boolean(expandedKeys[candidate.candidate_key])
            const revisions = revisionsByKey[candidate.candidate_key] ?? []

            return (
              <Panel key={candidate.candidate_key} flush>
                <div className="gc-history-head">
                  <button
                    type="button"
                    className="gc-history-toggle"
                    onClick={() => void toggleExpand(candidate.candidate_key)}
                  >
                    {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <div className="gc-history-title-wrap">
                      <div className="gc-history-title-row">
                        <span className="gc-format-tag">{candidate.candidate_key}</span>
                        <strong>{candidate.title}</strong>
                      </div>
                      <span className="list-row-meta tabular">
                        {candidate.recording_filename}
                        {candidate.project ? ` · ${candidate.project.name}` : ''}
                        {' · '}Rev {candidate.current_revision_number}
                        {candidate.current_sha256
                          ? ` · SHA ${candidate.current_sha256.slice(0, 10)}`
                          : ''}
                      </span>
                    </div>
                  </button>

                  <div className="gc-history-meta-right">
                    <span className={`vr-status-text vr-status-${candidate.review_status}`}>
                      {REVIEW_STATUS_LABELS[candidate.review_status]} ·{' '}
                      {DECISION_LABELS[candidate.decision]}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onOpenCandidate(candidate.candidate_key)}
                    >
                      Open
                    </button>
                    {isReopenableStatus(candidate.review_status) ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={reopeningKey === candidate.candidate_key}
                        onClick={() => void handleReopen(candidate)}
                      >
                        <RotateCcw size={12} />{' '}
                        {reopeningKey === candidate.candidate_key ? 'Reopening...' : 'Reopen'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {expanded ? (
                  <div className="gc-history-body">
                    <div className="gc-revisions-wrap">
                      <span className="vr-subtle-label">Candidate annotation revisions</span>
                      {loadingRevKey === candidate.candidate_key ? (
                        <p className="vr-note">Loading revisions...</p>
                      ) : revisions.length ? (
                        revisions.map((rev) => {
                          const detailKey = `${candidate.candidate_key}:${rev.revision_number}`
                          const detail = selectedDetail[detailKey]
                          return (
                            <details
                              key={rev.id}
                              className="vr-meta-disclosure"
                              onToggle={(event) => {
                                if (event.currentTarget.open && !detail) {
                                  void handleInspectRevision(
                                    candidate.candidate_key,
                                    rev.revision_number,
                                  )
                                }
                              }}
                            >
                              <summary className="tabular">
                                Rev {rev.revision_number} · {REVIEW_STATUS_LABELS[rev.review_status]} ·{' '}
                                {DECISION_LABELS[rev.decision]} ·{' '}
                                {new Date(rev.created_at).toLocaleString()}
                                {rev.summary_note ? ` · ${rev.summary_note}` : ''}
                              </summary>
                              <div className="vr-disclosure-body">
                                <pre className="vr-json-preview">
                                  {JSON.stringify(
                                    (detail ?? rev).annotation_json,
                                    null,
                                    2,
                                  )}
                                </pre>
                              </div>
                            </details>
                          )
                        })
                      ) : (
                        <p className="vr-note">
                          No immutable annotation revisions saved for this candidate yet.
                        </p>
                      )}
                    </div>
                  </div>
                ) : null}
              </Panel>
            )
          })}
        </div>
      ) : (
        <Panel>
          <EmptyState
            title="No candidate history records"
            description="Saved Vision Review candidate revisions will appear here."
          />
        </Panel>
      )}
    </div>
  )
}
