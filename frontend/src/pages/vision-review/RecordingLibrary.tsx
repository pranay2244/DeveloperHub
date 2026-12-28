import { useMemo, useState } from 'react'
import { Check, Film, Plus, Search, Upload } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import {
  LIFECYCLE_LABELS,
  getLifecycleTone,
  getProjectProgress,
  isActiveDeliverable,
} from '../../services/productionApi'
import {
  DECISION_LABELS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_OPTIONS,
  isSafeMediaUrl,
} from '../../services/visionReviewAdapter'
import { formatSeconds } from '../../services/visionReviewApi'
import type { Recording } from '../../types/domain'
import type {
  DeliverableType,
  ReviewDeliverable,
  ReviewProject,
} from '../../types/production'
import type { AnnotationDraft, CandidateView } from '../../types/visionReview'

export function RecordingLibrary({
  candidates,
  drafts,
  recordings,
  reviewProjects,
  statusCounts,
  mediaRootsConfigured,
  isMockMode,
  notice,
  onDismissNotice,
  onCreateCandidate,
  onNewReview,
  onAddDeliverable,
  onToggleDeliverableDone,
  onOpenDeliverable,
  onPrepareUpload,
  onSelectCandidate,
}: {
  candidates: CandidateView[]
  drafts: Record<string, AnnotationDraft>
  recordings: Recording[]
  reviewProjects: ReviewProject[]
  statusCounts: Record<string, number>
  mediaRootsConfigured: number
  isMockMode: boolean
  notice?: { kind: 'success' | 'error'; text: string } | null
  onDismissNotice?: () => void
  onCreateCandidate: () => void
  onNewReview: () => void
  onAddDeliverable: (project: ReviewProject, type: DeliverableType) => void
  onToggleDeliverableDone: (projectId: string, deliverable: ReviewDeliverable) => Promise<void>
  onOpenDeliverable: (project: ReviewProject, deliverable: ReviewDeliverable) => void
  onPrepareUpload: (project: ReviewProject, deliverable: ReviewDeliverable) => void
  onSelectCandidate: (candidateKey: string) => void
}) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({})

  const recordingById = useMemo(() => {
    const map = new Map<number, Recording>()
    for (const rec of recordings) map.set(rec.id, rec)
    return map
  }, [recordings])

  const pendingCount = statusCounts.pending ?? 0
  const approvedCount = statusCounts.approved ?? 0

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return candidates.filter((candidate) => {
      const draft = drafts[candidate.candidate_key]
      const status = draft?.review_status ?? candidate.review_status
      if (statusFilter !== 'all' && status !== statusFilter) {
        return false
      }
      if (!q) return true
      const labels = (draft?.labels ?? []).join(' ')
      const haystack = [
        candidate.candidate_key,
        candidate.title,
        candidate.summary ?? '',
        candidate.recording_filename,
        candidate.project?.name ?? '',
        candidate.deliverable?.title ?? '',
        labels,
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [candidates, drafts, search, statusFilter])

  return (
    <div className="page-stack">
      <PageHeader
        title="Vision Review"
        meta={`${candidates.length} ${candidates.length === 1 ? 'candidate' : 'candidates'} · ${pendingCount} pending · ${approvedCount} approved${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <>
            {isMockMode ? (
              <button type="button" className="btn btn-secondary" onClick={onNewReview}>
                <Plus size={14} /> New Review
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-primary"
              aria-label="Create Vision Review candidate"
              onClick={onCreateCandidate}
            >
              <Plus size={14} /> New candidate
            </button>
          </>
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
            No media storage roots are configured on the backend. Thumbnails and video streaming
            will be unavailable until media roots are configured; candidate annotations and
            revision history remain operational.
          </span>
        </div>
      ) : null}

      {isMockMode && reviewProjects.length ? (
        <section className="gc-projects-stack" aria-label="Review Projects">
          {reviewProjects.map((project) => {
            const progress = getProjectProgress(project)
            const activeDeliverables = project.deliverables.filter(isActiveDeliverable)
            const recNames = project.source_recording_ids
              .map((id) => recordingById.get(id)?.filename ?? `Recording #${id}`)
              .join(', ')

            return (
              <Panel
                key={project.id}
                flush
                title={project.title}
                meta={`${progress.done}/${progress.total} done · ${recNames || 'No recordings'}`}
                action={
                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onAddDeliverable(project, 'full_video')}
                    >
                      <Plus size={12} /> Full video
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onAddDeliverable(project, 'short')}
                    >
                      <Plus size={12} /> Short
                    </button>
                  </div>
                }
              >
                <div className="gc-project-top">
                  {project.description ? (
                    <p className="gc-project-desc">{project.description}</p>
                  ) : null}
                  <div className="gc-progress-inline">
                    <div className="progress-track">
                      <div
                        className="progress-fill tone-gamecut"
                        style={{ width: `${progress.pct}%` }}
                      />
                    </div>
                    <span className="tabular gc-progress-text">
                      {progress.pct}% review done
                      {progress.scheduledOrPublished > 0
                        ? ` · ${progress.scheduledOrPublished} scheduled/published`
                        : ''}
                    </span>
                  </div>
                </div>

                {activeDeliverables.length ? (
                  <div className="list-table">
                    {activeDeliverables.map((del) => {
                      const tone = getLifecycleTone(del.lifecycle)
                      return (
                        <div
                          key={del.id}
                          className={`list-row gc-del-row${del.type === 'short' ? ' is-short' : ''}`}
                        >
                          <button
                            type="button"
                            className={`check-btn${del.review_done ? ' checked' : ''}`}
                            aria-label={`Mark ${del.title} review ${del.review_done ? 'incomplete' : 'done'}`}
                            title="Toggle review Done status for this deliverable only"
                            onClick={() => void onToggleDeliverableDone(project.id, del)}
                          >
                            {del.review_done ? <Check size={12} /> : null}
                          </button>

                          <div className="list-row-main">
                            <div className="gc-history-title-row">
                              <span
                                className={`gc-format-tag${del.type === 'short' ? ' is-short' : ''}`}
                              >
                                {del.type === 'short' ? '9:16 Short' : '16:9 Full'}
                              </span>
                              <span className="list-row-title">{del.title}</span>
                            </div>
                            <span className="list-row-meta tabular">
                              Rev {del.active_revision_number}
                              {del.target_duration_seconds
                                ? ` · Target ${del.target_duration_seconds}s`
                                : ''}
                              {del.highlight_moment ? ` · ${del.highlight_moment}` : ''}
                            </span>
                          </div>

                          <div className="row-actions">
                            <span className={`gc-lifecycle gc-lc-${tone}`}>
                              {LIFECYCLE_LABELS[del.lifecycle]}
                            </span>
                            {del.lifecycle === 'ready_to_upload' ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => onPrepareUpload(project, del)}
                              >
                                <Upload size={12} /> Prepare upload
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => onOpenDeliverable(project, del)}
                            >
                              Review
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <EmptyState
                    title="No active deliverables"
                    description="All deliverables in this project are scheduled/published (see Review History), or add a new Full Video or Short."
                  />
                )}
              </Panel>
            )
          })}
        </section>
      ) : null}

      <div className="vr-library-heading">
        <h2>Review candidates</h2>
        <span>Click any candidate card to inspect annotations, revisions, and timeline</span>
      </div>

      <div className="toolbar-row">
        <div className="toolbar-left">
          <label className="search-input">
            <Search size={14} />
            <input
              placeholder="Search titles, candidate keys, recordings, or projects"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="filter-control">
          <CustomSelect
            id="vision-status-filter"
            ariaLabel="Filter candidates by review status"
            compact
            prefixLabel="Status:"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[{ value: 'all', label: 'All statuses' }, ...REVIEW_STATUS_OPTIONS]}
          />
        </div>
      </div>

      {filtered.length ? (
        <div className="vr-library-grid">
          {filtered.map((candidate) => {
            const draft = drafts[candidate.candidate_key]
            const status = draft?.review_status ?? candidate.review_status
            const decision = draft?.decision ?? candidate.decision
            const hasDraft = Boolean(draft)
            const rec = recordingById.get(candidate.recording_id)
            const showThumb =
              mediaRootsConfigured > 0 &&
              isSafeMediaUrl(candidate.thumbnail_url) &&
              !brokenThumbs[candidate.candidate_key]

            return (
              <button
                key={candidate.candidate_key}
                type="button"
                className="vr-card"
                onClick={() => onSelectCandidate(candidate.candidate_key)}
              >
                <div className="vr-thumb">
                  {showThumb ? (
                    <img
                      src={candidate.thumbnail_url!}
                      alt={candidate.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenThumbs((prev) => ({
                          ...prev,
                          [candidate.candidate_key]: true,
                        }))
                      }
                    />
                  ) : (
                    <div className="vr-thumb-fallback" aria-hidden="true">
                      <Film size={20} />
                      <span>{candidate.candidate_key}</span>
                    </div>
                  )}
                  <span className="vr-thumb-duration tabular">
                    {formatSeconds(candidate.window_duration_seconds)}
                  </span>
                </div>

                <div className="vr-card-body">
                  <div className="vr-card-title-row">
                    <span className="vr-card-title">{candidate.title}</span>
                  </div>
                  <div className="vr-card-meta tabular">
                    {candidate.candidate_key}
                    {' · '}
                    {candidate.recording_filename}
                    {rec?.video?.height ? ` · ${rec.video.height}p` : ''}
                    {rec?.hdr?.type ? ` · ${rec.hdr.type}` : ''}
                    {candidate.current_revision_number > 0
                      ? ` · Rev ${candidate.current_revision_number}`
                      : ''}
                  </div>
                  <div className="vr-card-status-row">
                    <span className={`vr-status-text vr-status-${status}`}>
                      {REVIEW_STATUS_LABELS[status]} · {DECISION_LABELS[decision]}
                    </span>
                    {hasDraft ? <span className="vr-draft-flag">Unsaved draft</span> : null}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      ) : (
        <Panel>
          <EmptyState
            title={candidates.length ? 'No matching candidates' : 'No review candidates loaded'}
            description={
              candidates.length
                ? 'Try clearing your search or switching the status filter.'
                : 'Create a candidate from an existing GameCut recording to start reviewing.'
            }
            action={
              candidates.length ? undefined : (
                <button type="button" className="btn btn-primary" onClick={onCreateCandidate}>
                  <Plus size={14} /> New candidate
                </button>
              )
            }
          />
        </Panel>
      )}
    </div>
  )
}
