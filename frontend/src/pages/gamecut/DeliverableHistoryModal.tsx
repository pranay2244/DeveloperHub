import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { EmptyState, Modal } from '../../components/ui/UiPrimitives'
import { gameCutApi } from '../../services/gameCutApi'
import {
  DECISION_LABELS,
  REVIEW_LIFECYCLE_LABELS,
  REVIEW_STATUS_LABELS,
} from '../../services/visionReviewAdapter'
import type { BackendDeliverable, BackendDeliverableHistoryEntry } from '../../types/domain'
import type {
  ReviewLifecycleStatus,
  VisionReviewDecision,
  VisionReviewStatus,
} from '../../types/visionReview'

const PLAN_SOURCE_LABELS: Record<string, string> = {
  manual: 'Manual',
  ai_proposal: 'AI proposal',
  approval_update: 'Approval update',
}

function formatStatusLabel(entry: BackendDeliverableHistoryEntry): string {
  if (entry.record_type === 'candidate_revision') {
    return REVIEW_STATUS_LABELS[entry.status as VisionReviewStatus] ?? entry.status
  }
  return (
    REVIEW_LIFECYCLE_LABELS[entry.status as ReviewLifecycleStatus] ?? entry.status
  )
}

function formatDecisionLabel(decision: string | null): string | null {
  if (!decision) return null
  return DECISION_LABELS[decision as VisionReviewDecision] ?? decision
}

export function DeliverableHistoryModal({
  deliverable,
  onOpenCandidate,
  onOpenReview,
  onClose,
}: {
  deliverable: BackendDeliverable
  onOpenCandidate?: (candidateKey: string) => void
  onOpenReview?: (reviewId: number) => void
  onClose: () => void
}) {
  const [entries, setEntries] = useState<BackendDeliverableHistoryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadHistory = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const items = await gameCutApi.getDeliverableHistory(deliverable.id)
      setEntries(items)
    } catch (err) {
      setEntries([])
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [deliverable.id])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  const candidateCount = entries.filter((e) => e.record_type === 'candidate_revision').length
  const reviewCount = entries.filter((e) => e.record_type === 'review_edit_plan_revision').length

  return (
    <Modal
      title={`Revision history: ${deliverable.title}`}
      subtitle={`Unified chronological timeline of linked candidate and review edit-plan revisions (Deliverable #${deliverable.id}).`}
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        <div className="vr-manual-head">
          <span className="vr-subtle-label tabular">
            {loading
              ? 'Loading revision history...'
              : `${entries.length} ${entries.length === 1 ? 'revision' : 'revisions'} · ${candidateCount} candidate · ${reviewCount} edit plan`}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading}
            onClick={() => void loadHistory()}
          >
            <RefreshCw size={12} /> Refresh
          </button>
        </div>

        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>Could not load deliverable history: {error}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadHistory()}
            >
              Retry
            </button>
          </div>
        ) : null}

        {loading ? (
          <p className="vr-note">Loading chronological revision history...</p>
        ) : entries.length > 0 ? (
          <div className="vr-rev-list" aria-label="Deliverable revision history timeline">
            {entries.map((entry) => {
              const isCandidate = entry.record_type === 'candidate_revision'
              const decisionLabel = formatDecisionLabel(entry.decision)
              const sourceLabel = entry.source
                ? PLAN_SOURCE_LABELS[entry.source] ?? entry.source
                : null

              return (
                <div
                  key={`${entry.record_type}-${entry.id}`}
                  className="vr-rev-row"
                  data-record-type={entry.record_type}
                >
                  <div className="vr-rev-top">
                    <span className="vr-rev-title-group">
                      <span
                        className={`vr-rev-badge ${isCandidate ? 'is-historical' : 'is-current'}`}
                      >
                        {isCandidate ? 'Candidate revision' : 'Review edit plan'}
                      </span>
                      <strong>Rev {entry.revision_number}</strong>
                      <span className="list-row-title">
                        {isCandidate
                          ? `${entry.candidate_key ?? `Candidate #${entry.parent_id}`}${entry.candidate_title ? ` · ${entry.candidate_title}` : ''}`
                          : entry.review_name ?? `Review #${entry.parent_id}`}
                      </span>
                    </span>
                    <span className="vr-status-text">
                      {formatStatusLabel(entry)}
                      {decisionLabel ? ` · ${decisionLabel}` : ''}
                    </span>
                  </div>

                  <span className="vr-rev-meta tabular">
                    {new Date(entry.created_at).toLocaleString()}
                    {entry.timestamp_mode ? ` · ${entry.timestamp_mode}` : ''}
                    {sourceLabel ? ` · ${sourceLabel}` : ''}
                    {entry.sha256 ? ` · SHA ${entry.sha256.slice(0, 10)}` : ''}
                    {entry.parent_sha256 ? ` · parent ${entry.parent_sha256.slice(0, 8)}` : ''}
                  </span>

                  {entry.summary_note ? (
                    <span className="list-row-meta">{entry.summary_note}</span>
                  ) : null}

                  <div className="row-actions">
                    {isCandidate && entry.candidate_key && onOpenCandidate ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onOpenCandidate(entry.candidate_key!)}
                      >
                        <ExternalLink size={12} /> Open candidate
                      </button>
                    ) : null}
                    {!isCandidate && entry.review_id !== null && onOpenReview ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onOpenReview(entry.review_id!)}
                      >
                        <ExternalLink size={12} /> Open review
                      </button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        ) : !error ? (
          <EmptyState
            title="No revision history yet"
            description="Candidate annotation revisions and Vision Review edit-plan revisions linked to this deliverable will appear here chronologically."
          />
        ) : null}
      </div>

      <div className="modal-actions">
        <div className="modal-actions-spacer" />
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}
