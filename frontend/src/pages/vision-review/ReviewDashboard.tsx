import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Film, Plus, Search, Sparkles } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import {
  DECISION_LABELS,
  REVIEW_AI_STATUS_LABELS,
  REVIEW_LIFECYCLE_LABELS,
  REVIEW_STATUS_LABELS,
  getReviewAiStatusTone,
  getReviewLifecycleTone,
} from '../../services/visionReviewAdapter'
import type {
  CandidateView,
  ReviewAiAnalysisStatus,
  ReviewLifecycleStatus,
  VisionReviewSummary,
} from '../../types/visionReview'

const LIFECYCLE_FILTER_OPTIONS: Array<{ value: 'all' | ReviewLifecycleStatus; label: string }> = [
  { value: 'all', label: 'All lifecycle statuses' },
  { value: 'queued_for_ai', label: 'Queued for AI' },
  { value: 'manual_review', label: 'Manual review' },
  { value: 'in_review', label: 'In review' },
  { value: 'approved', label: 'Approved' },
  { value: 'draft', label: 'Draft' },
  { value: 'archived', label: 'Archived' },
]

const AI_FILTER_OPTIONS: Array<{ value: 'all' | ReviewAiAnalysisStatus; label: string }> = [
  { value: 'all', label: 'All AI statuses' },
  { value: 'queued', label: 'AI queued' },
  { value: 'disabled', label: 'AI disabled' },
  { value: 'running', label: 'AI running' },
  { value: 'completed', label: 'AI complete' },
  { value: 'failed', label: 'AI failed' },
]

export function ReviewDashboard({
  reviews,
  legacyCandidates,
  mediaRootsConfigured,
  isMockMode,
  notice,
  onDismissNotice,
  onNewReview,
  onOpenReview,
  onOpenLegacyCandidate,
}: {
  reviews: VisionReviewSummary[]
  legacyCandidates: CandidateView[]
  mediaRootsConfigured: number
  isMockMode: boolean
  notice?: { kind: 'success' | 'error'; text: string } | null
  onDismissNotice?: () => void
  onNewReview: () => void
  onOpenReview: (reviewId: number) => void
  onOpenLegacyCandidate: (candidateKey: string) => void
}) {
  const [search, setSearch] = useState('')
  const [lifecycleFilter, setLifecycleFilter] = useState<'all' | ReviewLifecycleStatus>('all')
  const [aiFilter, setAiFilter] = useState<'all' | ReviewAiAnalysisStatus>('all')
  const [showLegacy, setShowLegacy] = useState(false)

  const queuedCount = reviews.filter((r) => r.ai_analysis_status === 'queued').length
  const totalEdits = reviews.reduce((sum, r) => sum + r.proposed_edit_count, 0)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return reviews.filter((review) => {
      if (lifecycleFilter !== 'all' && review.lifecycle_status !== lifecycleFilter) return false
      if (aiFilter !== 'all' && review.ai_analysis_status !== aiFilter) return false
      if (!q) return true
      return `${review.name} ${review.instructions ?? ''} #${review.id}`.toLowerCase().includes(q)
    })
  }, [reviews, search, lifecycleFilter, aiFilter])

  return (
    <div className="page-stack">
      <PageHeader
        title="Vision Review"
        meta={`${reviews.length} ${reviews.length === 1 ? 'review' : 'reviews'} · ${queuedCount} queued for AI · ${totalEdits} proposed ${totalEdits === 1 ? 'edit' : 'edits'}${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <button
            type="button"
            className="btn btn-primary"
            aria-label="Create new Review"
            onClick={onNewReview}
          >
            <Plus size={14} /> New Review
          </button>
        }
      />

      {notice ? (
        <div
          className={`inline-notice${notice.kind === 'error' ? ' notice-error' : ' gc-notice-ok'}`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
        >
          <span>{notice.text}</span>
          {onDismissNotice ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onDismissNotice}>
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}

      {mediaRootsConfigured <= 0 ? (
        <div className="inline-notice" role="status">
          <span>
            No media storage roots are configured on the backend. Video playback will be unavailable
            until media roots are configured; Reviews, proposed edits, and edit-plan revisions remain
            operational.
          </span>
        </div>
      ) : null}

      <div className="toolbar-row">
        <div className="toolbar-left">
          <label className="search-input">
            <Search size={14} />
            <input
              placeholder="Search Reviews by name or instructions"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="row-actions">
          <div className="filter-control">
            <CustomSelect
              id="vr-review-lifecycle-filter"
              ariaLabel="Filter reviews by lifecycle status"
              compact
              prefixLabel="Status:"
              value={lifecycleFilter}
              onChange={(next) => setLifecycleFilter(next as 'all' | ReviewLifecycleStatus)}
              options={LIFECYCLE_FILTER_OPTIONS}
            />
          </div>
          <div className="filter-control">
            <CustomSelect
              id="vr-review-ai-filter"
              ariaLabel="Filter reviews by AI analysis status"
              compact
              prefixLabel="AI:"
              value={aiFilter}
              onChange={(next) => setAiFilter(next as 'all' | ReviewAiAnalysisStatus)}
              options={AI_FILTER_OPTIONS}
            />
          </div>
        </div>
      </div>

      {filtered.length ? (
        <div className="vr-review-grid">
          {filtered.map((review) => {
            const lcTone = getReviewLifecycleTone(review.lifecycle_status)
            const aiTone = getReviewAiStatusTone(review.ai_analysis_status)

            return (
              <button
                key={review.id}
                type="button"
                className="vr-review-card"
                onClick={() => onOpenReview(review.id)}
              >
                <div className="vr-review-card-top">
                  <span className="vr-review-card-id tabular">Review #{review.id}</span>
                  <div className="vr-review-badges">
                    <span className={`vr-pill vr-pill-${aiTone}`}>
                      {review.ai_analysis_status === 'queued' ? <Sparkles size={11} /> : null}
                      {REVIEW_AI_STATUS_LABELS[review.ai_analysis_status]}
                    </span>
                    <span className={`vr-pill vr-pill-${lcTone}`}>
                      {REVIEW_LIFECYCLE_LABELS[review.lifecycle_status]}
                    </span>
                  </div>
                </div>

                <div className="vr-review-card-title">{review.name}</div>
                {review.instructions ? (
                  <p className="vr-review-card-desc">{review.instructions}</p>
                ) : (
                  <p className="vr-review-card-desc vr-muted">No editing instructions added yet.</p>
                )}

                <div className="vr-review-card-stats tabular">
                  <span>
                    <Film size={12} className="inline-icon" /> {review.recording_count}{' '}
                    {review.recording_count === 1 ? 'video' : 'videos'}
                  </span>
                  <span>
                    {review.proposed_edit_count}{' '}
                    {review.proposed_edit_count === 1 ? 'proposed edit' : 'proposed edits'}
                  </span>
                  {review.current_revision_number > 0 ? (
                    <span>Rev {review.current_revision_number}</span>
                  ) : null}
                </div>

                <div className="vr-approval-bar-wrap">
                  <div className="progress-track">
                    <div
                      className="progress-fill tone-gamecut"
                      style={{ width: `${review.approval_progress_pct}%` }}
                    />
                  </div>
                  <div className="vr-approval-meta tabular">
                    <span>{review.approval_progress_pct}% approved</span>
                    <span>
                      {review.approved_edit_count} ok · {review.pending_edit_count} pending ·{' '}
                      {review.rejected_edit_count} rejected
                    </span>
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      ) : (
        <Panel>
          <EmptyState
            title={reviews.length ? 'No matching Reviews' : 'No Reviews created yet'}
            description={
              reviews.length
                ? 'Try clearing your search or adjusting the lifecycle or AI status filters.'
                : 'Create a Review from one or more GameCut recordings to manage proposed edits, approvals, and edit-plan revisions.'
            }
            action={
              reviews.length ? undefined : (
                <button type="button" className="btn btn-primary" onClick={onNewReview}>
                  <Plus size={14} /> New Review
                </button>
              )
            }
          />
        </Panel>
      )}

      {legacyCandidates.length > 0 ? (
        <Panel flush>
          <button
            type="button"
            className="vr-legacy-toggle"
            onClick={() => setShowLegacy((prev) => !prev)}
          >
            {showLegacy ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            <span className="vr-legacy-toggle-title">
              Legacy candidate records ({legacyCandidates.length})
            </span>
            <span className="vr-legacy-toggle-meta">
              Read-only archive of lower-level candidate annotations
            </span>
          </button>
          {showLegacy ? (
            <div className="list-table">
              {legacyCandidates.map((cand) => (
                <button
                  key={cand.candidate_key}
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() => onOpenLegacyCandidate(cand.candidate_key)}
                >
                  <div className="list-row-main">
                    <div className="gc-history-title-row">
                      <span className="gc-format-tag">{cand.candidate_key}</span>
                      <span className="list-row-title">{cand.title}</span>
                    </div>
                    <span className="list-row-meta tabular">
                      {cand.recording_filename}
                      {cand.current_revision_number > 0
                        ? ` · Rev ${cand.current_revision_number}`
                        : ''}
                    </span>
                  </div>
                  <span className={`vr-status-text vr-status-${cand.review_status}`}>
                    {REVIEW_STATUS_LABELS[cand.review_status]} · {DECISION_LABELS[cand.decision]}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </Panel>
      ) : null}
    </div>
  )
}
