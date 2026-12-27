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
import { formatSeconds, resolveVisionMediaUrl } from '../../services/visionReviewApi'
import type { Recording } from '../../types/domain'
import type {
  DeliverableType,
  ReviewDeliverable,
  ReviewProject,
} from '../../types/production'
import type { VisionAnnotation, VisionCandidate } from '../../types/visionReview'

export function RecordingLibrary({
  candidates,
  drafts,
  recordings,
  reviewProjects,
  isMockMode,
  pendingProjectsBackend,
  onNewReview,
  onAddDeliverable,
  onToggleDeliverableDone,
  onOpenDeliverable,
  onPrepareUpload,
  onSelectCandidate,
}: {
  candidates: VisionCandidate[]
  drafts: Record<string, VisionAnnotation>
  recordings: Recording[]
  reviewProjects: ReviewProject[]
  isMockMode: boolean
  pendingProjectsBackend: boolean
  onNewReview: () => void
  onAddDeliverable: (project: ReviewProject, type: DeliverableType) => void
  onToggleDeliverableDone: (projectId: string, deliverable: ReviewDeliverable) => Promise<void>
  onOpenDeliverable: (project: ReviewProject, deliverable: ReviewDeliverable) => void
  onPrepareUpload: (project: ReviewProject, deliverable: ReviewDeliverable) => void
  onSelectCandidate: (candidateId: string) => void
}) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const recordingById = useMemo(() => {
    const map = new Map<number, Recording>()
    for (const rec of recordings) map.set(rec.id, rec)
    return map
  }, [recordings])

  const counts = useMemo(() => {
    let provisional = 0
    let reviewed = 0
    let verified = 0
    for (const candidate of candidates) {
      const status = (drafts[candidate.candidate_id] ?? candidate.annotation).annotation_status
      if (status === 'verified') verified += 1
      else if (status === 'reviewed') reviewed += 1
      else provisional += 1
    }
    return { provisional, reviewed, verified }
  }, [candidates, drafts])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return candidates.filter((candidate) => {
      const annotation = drafts[candidate.candidate_id] ?? candidate.annotation
      if (statusFilter !== 'all' && annotation.annotation_status !== statusFilter) {
        return false
      }
      if (!q) return true
      const labels = annotation.events
        .map((ev) => `${ev.event_label || ''} ${ev.source_label || ''}`)
        .join(' ')
      const haystack =
        `${candidate.recording_filename} ${candidate.candidate_id} ${candidate.provisional_category} ${labels}`.toLowerCase()
      return haystack.includes(q)
    })
  }, [candidates, drafts, search, statusFilter])

  return (
    <div className="page-stack">
      <PageHeader
        title="Vision Review"
        meta={`${reviewProjects.length} review ${reviewProjects.length === 1 ? 'project' : 'projects'} · ${candidates.length} recordings · ${counts.provisional} pending · ${counts.verified} verified${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <button type="button" className="btn btn-primary" onClick={onNewReview}>
            <Plus size={14} /> New Review
          </button>
        }
      />

      {pendingProjectsBackend ? (
        <div className="inline-notice" role="status">
          <span>
            Review Projects backend unavailable — GameCut has not implemented{' '}
            <code>/api/review-projects</code> yet. No mock data is shown in real mode. Individual
            recording review below remains active via <code>/api/vision-review/*</code>.
          </span>
        </div>
      ) : null}

      {reviewProjects.length ? (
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
      ) : !pendingProjectsBackend ? (
        <Panel>
          <EmptyState
            title="No review projects yet"
            description="Create a Review Project to group recordings and plan multiple full-length videos and YouTube Shorts."
            action={
              <button type="button" className="btn btn-primary" onClick={onNewReview}>
                <Plus size={14} /> New Review
              </button>
            }
          />
        </Panel>
      ) : null}

      <div className="vr-library-heading">
        <h2>Source recordings</h2>
        <span>Click any recording card to inspect and edit segments directly</span>
      </div>

      <div className="toolbar-row">
        <div className="toolbar-left">
          <label className="search-input">
            <Search size={14} />
            <input
              placeholder="Search recordings, IDs, or labels"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="filter-control">
          <CustomSelect
            id="vision-status-filter"
            ariaLabel="Filter recordings by review status"
            compact
            prefixLabel="Status:"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'provisional', label: 'Provisional' },
              { value: 'reviewed', label: 'Reviewed' },
              { value: 'verified', label: 'Verified' },
            ]}
          />
        </div>
      </div>

      {filtered.length ? (
        <div className="vr-library-grid">
          {filtered.map((candidate) => {
            const annotation = drafts[candidate.candidate_id] ?? candidate.annotation
            const hasDraft = Boolean(drafts[candidate.candidate_id])
            const rec = recordingById.get(candidate.recording_id)
            const windowDuration =
              candidate.source_interval.end_seconds_exclusive -
              candidate.source_interval.start_seconds
            const posterUrl = candidate.thumbnail_url
              ? resolveVisionMediaUrl(candidate.thumbnail_url)
              : null

            return (
              <button
                key={candidate.candidate_id}
                type="button"
                className="vr-card"
                onClick={() => onSelectCandidate(candidate.candidate_id)}
              >
                <div className="vr-thumb">
                  {posterUrl ? (
                    <img
                      src={posterUrl}
                      alt={candidate.recording_filename}
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="vr-thumb-fallback" aria-hidden="true">
                      <Film size={20} />
                      <span>{candidate.candidate_id}</span>
                    </div>
                  )}
                  <span className="vr-thumb-duration tabular">
                    {formatSeconds(windowDuration)}
                  </span>
                </div>

                <div className="vr-card-body">
                  <div className="vr-card-title-row">
                    <span className="vr-card-title">{candidate.recording_filename}</span>
                  </div>
                  <div className="vr-card-meta tabular">
                    {candidate.candidate_id}
                    {' · '}
                    {rec?.video?.height ? `${rec.video.height}p` : candidate.provisional_category}
                    {rec?.hdr?.type ? ` · ${rec.hdr.type}` : ''}
                    {' · '}
                    {annotation.events.length}{' '}
                    {annotation.events.length === 1 ? 'segment' : 'segments'}
                  </div>
                  <div className="vr-card-status-row">
                    <span className={`vr-status-text vr-status-${annotation.annotation_status}`}>
                      {annotation.annotation_status}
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
            title={candidates.length ? 'No matching recordings' : 'No review candidates loaded'}
            description={
              candidates.length
                ? 'Try clearing your search or switching the status filter.'
                : 'GameCut has no Vision Review candidates available right now.'
            }
          />
        </Panel>
      )}
    </div>
  )
}
