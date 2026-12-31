import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  FolderKanban,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import {
  PROJECT_STATUS_LABELS,
  filterHistoryProjects,
  filterHistoryReviews,
  sortCompletedProjects,
} from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import {
  DECISION_LABELS,
  REVIEW_AI_STATUS_LABELS,
  REVIEW_LIFECYCLE_LABELS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_OPTIONS,
  annotationStateToSnapshot,
  getReviewAiStatusTone,
  getReviewLifecycleTone,
  getRevisionAuthor,
  isReopenableStatus,
  revisionToSnapshot,
} from '../../services/visionReviewAdapter'
import { visionReviewApi } from '../../services/visionReviewApi'
import type { BackendGame, Project } from '../../types/domain'
import type {
  BackendAnnotationStateResponse,
  BackendVisionReviewRevision,
  CandidateView,
  VisionReviewEditPlanRevision,
  VisionReviewSummary,
} from '../../types/visionReview'
import { RevisionComparisonPanel } from './RevisionComparisonPanel'

type HistoryFilterTab = 'all' | 'projects' | 'reviews'

function formatCompletedDate(iso?: string | null): string {
  if (!iso) return 'Completion date unavailable'
  const parsed = new Date(iso)
  if (!Number.isFinite(parsed.getTime())) return iso
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed)
}

export function ReviewHistoryView({
  isMockMode,
  games,
  refreshSignal,
  onEnsureGames,
  onOpenProject,
  onProjectStatusChanged,
  onOpenReview,
  onOpenCandidate,
}: {
  isMockMode: boolean
  games: BackendGame[]
  refreshSignal?: number
  onEnsureGames?: () => Promise<void>
  onOpenProject?: (projectId: number) => void
  onProjectStatusChanged?: () => void
  onOpenReview: (reviewId: number) => void
  onOpenCandidate: (candidateKey: string) => void
}) {
  const [activeTab, setActiveTab] = useState<HistoryFilterTab>('all')
  const [search, setSearch] = useState('')

  // Completed projects history
  const [completedProjects, setCompletedProjects] = useState<Project[]>([])
  const [projectsLoading, setProjectsLoading] = useState(true)
  const [projectsError, setProjectsError] = useState('')
  const [reopeningProjectId, setReopeningProjectId] = useState<number | null>(null)

  // Primary review history: edit-plan revisions
  const [reviews, setReviews] = useState<VisionReviewSummary[]>([])
  const [reviewsLoading, setReviewsLoading] = useState(true)
  const [reviewsError, setReviewsError] = useState('')
  const [expandedReviewIds, setExpandedReviewIds] = useState<Record<number, boolean>>({})
  const [planRevsByReviewId, setPlanRevsByReviewId] = useState<
    Record<number, VisionReviewEditPlanRevision[]>
  >({})
  const [planRevLoadingId, setPlanRevLoadingId] = useState<number | null>(null)
  const [planRevErrorsById, setPlanRevErrorsById] = useState<Record<number, string>>({})

  // Secondary review history: legacy candidate-scoped annotation revisions
  const [showLegacy, setShowLegacy] = useState(false)
  const [candidates, setCandidates] = useState<CandidateView[]>([])
  const [legacyLoading, setLegacyLoading] = useState(true)
  const [legacyError, setLegacyError] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})
  const [revisionsByKey, setRevisionsByKey] = useState<Record<string, BackendVisionReviewRevision[]>>(
    {},
  )
  const [revisionErrorsByKey, setRevisionErrorsByKey] = useState<Record<string, string>>({})
  const [loadingRevKey, setLoadingRevKey] = useState<string | null>(null)
  const [currentStateByKey, setCurrentStateByKey] = useState<
    Record<string, BackendAnnotationStateResponse>
  >({})
  const [selectedDetail, setSelectedDetail] = useState<Record<string, BackendVisionReviewRevision>>(
    {},
  )
  const [loadingDetailKey, setLoadingDetailKey] = useState<string | null>(null)
  const [detailErrorsByKey, setDetailErrorsByKey] = useState<Record<string, string>>({})
  const [reopeningKey, setReopeningKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const gameTitleById = useMemo(() => {
    const map = new Map<number, string>()
    for (const game of games) {
      map.set(game.id, game.title)
    }
    return map
  }, [games])

  const loadCompletedProjects = useCallback(async () => {
    setProjectsLoading(true)
    setProjectsError('')
    try {
      if (onEnsureGames) {
        await onEnsureGames()
      }
      const list = await gameCutApi.listAllProjects({
        status: 'completed',
        sortBy: 'completed_at',
        sortDir: 'desc',
      })
      setCompletedProjects(sortCompletedProjects(list))
    } catch (err) {
      setCompletedProjects([])
      setProjectsError(err instanceof Error ? err.message : String(err))
    } finally {
      setProjectsLoading(false)
    }
  }, [onEnsureGames])

  const loadReviews = useCallback(async () => {
    setReviewsLoading(true)
    setLegacyLoading(true)
    setReviewsError('')
    setLegacyError('')

    const [reviewsRes, stateRes] = await Promise.allSettled([
      visionReviewApi.listReviews({ limit: 200 }),
      visionReviewApi.getState(),
    ])

    if (reviewsRes.status === 'fulfilled') {
      setReviews(reviewsRes.value.items)
    } else {
      setReviews([])
      setReviewsError(
        reviewsRes.reason instanceof Error ? reviewsRes.reason.message : String(reviewsRes.reason),
      )
    }
    setReviewsLoading(false)

    if (stateRes.status === 'fulfilled') {
      setCandidates(stateRes.value.candidates)
    } else {
      setCandidates([])
      setLegacyError(
        stateRes.reason instanceof Error ? stateRes.reason.message : String(stateRes.reason),
      )
    }
    setLegacyLoading(false)
  }, [])

  const loadAll = useCallback(async () => {
    await Promise.allSettled([loadCompletedProjects(), loadReviews()])
  }, [loadCompletedProjects, loadReviews])

  useEffect(() => {
    void loadAll()
  }, [loadAll, refreshSignal])

  // Enrich completed projects with cached game titles without refetching projects.
  const enrichedProjects = useMemo(
    () =>
      completedProjects.map((project) => ({
        ...project,
        game_title:
          project.game_id !== null && project.game_id !== undefined
            ? gameTitleById.get(project.game_id) ?? project.game_title
            : project.game_title,
      })),
    [completedProjects, gameTitleById],
  )

  const handleReopenProject = async (project: Project) => {
    setReopeningProjectId(project.id)
    setFeedback(null)
    try {
      await gameCutApi.updateProject(project.id, { status: 'active' }, gameTitleById)
      setCompletedProjects((prev) => prev.filter((item) => item.id !== project.id))
      onProjectStatusChanged?.()
      setFeedback({
        kind: 'success',
        text: `Reopened "${project.name}" and returned it to active Projects.`,
      })
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setReopeningProjectId(null)
    }
  }

  const loadPlanRevisions = async (reviewId: number) => {
    setPlanRevLoadingId(reviewId)
    setPlanRevErrorsById((prev) => {
      const next = { ...prev }
      delete next[reviewId]
      return next
    })
    try {
      const list = await visionReviewApi.listReviewRevisions(reviewId)
      setPlanRevsByReviewId((prev) => ({ ...prev, [reviewId]: list }))
    } catch (err) {
      setPlanRevErrorsById((prev) => ({
        ...prev,
        [reviewId]: err instanceof Error ? err.message : String(err),
      }))
    } finally {
      setPlanRevLoadingId(null)
    }
  }

  const toggleReviewExpand = async (reviewId: number) => {
    const nextOpen = !expandedReviewIds[reviewId]
    setExpandedReviewIds((prev) => ({ ...prev, [reviewId]: nextOpen }))
    if (nextOpen && !planRevsByReviewId[reviewId]) {
      await loadPlanRevisions(reviewId)
    }
  }

  const loadLegacyRevisions = async (candidateKey: string) => {
    setLoadingRevKey(candidateKey)
    setRevisionErrorsByKey((prev) => {
      const next = { ...prev }
      delete next[candidateKey]
      return next
    })
    try {
      const [list, currentState] = await Promise.all([
        visionReviewApi.listRevisions(candidateKey),
        visionReviewApi.getAnnotationState(candidateKey),
      ])
      setRevisionsByKey((prev) => ({ ...prev, [candidateKey]: list }))
      setCurrentStateByKey((prev) => ({ ...prev, [candidateKey]: currentState }))
    } catch (err) {
      setRevisionErrorsByKey((prev) => ({
        ...prev,
        [candidateKey]: err instanceof Error ? err.message : String(err),
      }))
    } finally {
      setLoadingRevKey(null)
    }
  }

  const toggleCandidateExpand = async (candidateKey: string) => {
    const nextOpen = !expandedKeys[candidateKey]
    setExpandedKeys((prev) => ({ ...prev, [candidateKey]: nextOpen }))
    if (nextOpen && !revisionsByKey[candidateKey]) {
      await loadLegacyRevisions(candidateKey)
    }
  }

  const handleInspectLegacyRevision = async (candidateKey: string, revisionNumber: number) => {
    const detailKey = `${candidateKey}:${revisionNumber}`
    setLoadingDetailKey(detailKey)
    setDetailErrorsByKey((prev) => {
      const next = { ...prev }
      delete next[detailKey]
      return next
    })
    try {
      const detail = await visionReviewApi.getRevision(candidateKey, revisionNumber)
      setSelectedDetail((prev) => ({ ...prev, [detailKey]: detail }))
    } catch (err) {
      setDetailErrorsByKey((prev) => ({
        ...prev,
        [detailKey]: err instanceof Error ? err.message : String(err),
      }))
    } finally {
      setLoadingDetailKey(null)
    }
  }

  const handleReopenLegacy = async (candidate: CandidateView) => {
    setReopeningKey(candidate.candidate_key)
    setFeedback(null)
    try {
      const result = await visionReviewApi.reopenCandidate(candidate.candidate_key, {
        expected_sha256: candidate.current_sha256,
        summary_note: 'Reopened from History',
      })
      setFeedback({
        kind: 'success',
        text: `Reopened ${candidate.candidate_key} as revision ${result.revision_number}.`,
      })
      await loadReviews()
      await loadLegacyRevisions(candidate.candidate_key)
      setExpandedKeys((prev) => ({ ...prev, [candidate.candidate_key]: true }))
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setReopeningKey(null)
    }
  }

  const filteredProjects = useMemo(
    () => filterHistoryProjects(enrichedProjects, search),
    [enrichedProjects, search],
  )

  const filteredReviews = useMemo(
    () => filterHistoryReviews(reviews, search),
    [reviews, search],
  )

  const filteredCandidates = useMemo(() => {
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

  const showProjectsSection = activeTab === 'all' || activeTab === 'projects'
  const showReviewsSection = activeTab === 'all' || activeTab === 'reviews'
  const totalCount = completedProjects.length + reviews.length
  const hasSearch = search.trim().length > 0

  const headerMeta = `${completedProjects.length} completed ${completedProjects.length === 1 ? 'project' : 'projects'} · ${reviews.length} ${reviews.length === 1 ? 'review' : 'reviews'}${isMockMode ? ' · Mock mode' : ''}`

  return (
    <div className="page-stack">
      <PageHeader
        title="History"
        meta={headerMeta}
        actions={
          <button type="button" className="btn btn-secondary" onClick={() => void loadAll()}>
            Refresh
          </button>
        }
      />

      {projectsError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>Could not load completed projects: {projectsError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadCompletedProjects()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {reviewsError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>Could not load Reviews: {reviewsError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadReviews()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`inline-notice${feedback.kind === 'error' ? ' notice-error' : ' gc-notice-ok'}`}
          role={feedback.kind === 'success' ? 'status' : 'alert'}
        >
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="uh-toolbar">
        <div className="uh-tabs" role="tablist" aria-label="History filter">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'all'}
            className={`uh-tab${activeTab === 'all' ? ' active' : ''}`}
            onClick={() => setActiveTab('all')}
          >
            <span>All</span>
            <span className="uh-tab-count">{totalCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'projects'}
            className={`uh-tab${activeTab === 'projects' ? ' active' : ''}`}
            onClick={() => setActiveTab('projects')}
          >
            <FolderKanban size={13} aria-hidden="true" />
            <span>Projects</span>
            <span className="uh-tab-count">{completedProjects.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reviews'}
            className={`uh-tab${activeTab === 'reviews' ? ' active' : ''}`}
            onClick={() => setActiveTab('reviews')}
          >
            <Eye size={13} aria-hidden="true" />
            <span>Reviews</span>
            <span className="uh-tab-count">{reviews.length}</span>
          </button>
        </div>

        <label className="uh-search-wrap">
          <Search size={14} className="uh-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="uh-search-input"
            aria-label="Search history"
            placeholder={
              activeTab === 'projects'
                ? 'Search completed projects, game, slug...'
                : activeTab === 'reviews'
                  ? 'Search reviews, instructions, #id...'
                  : 'Search completed projects and reviews...'
            }
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {hasSearch ? (
            <button
              type="button"
              className="uh-search-clear"
              aria-label="Clear history search"
              onClick={() => setSearch('')}
            >
              <X size={13} />
            </button>
          ) : null}
        </label>
      </div>

      {/* All-empty state when there is no history at all */}
      {activeTab === 'all' &&
      !projectsLoading &&
      !reviewsLoading &&
      !projectsError &&
      !reviewsError &&
      completedProjects.length === 0 &&
      reviews.length === 0 ? (
        <Panel>
          <EmptyState
            title="No history yet"
            description="Completed projects and Vision Review edit-plan histories will appear here once recorded."
          />
        </Panel>
      ) : null}

      {/* Completed Projects section */}
      {showProjectsSection &&
      (projectsLoading || completedProjects.length > 0 || activeTab === 'projects') ? (
        <>
          <div className="vr-section-heading">
            <h2>Completed projects</h2>
            <span>Manually completed GameCut projects — open details or reopen anytime</span>
          </div>

          {projectsLoading ? (
            <Panel>
              <p className="vr-note">Loading completed projects...</p>
            </Panel>
          ) : filteredProjects.length ? (
            <Panel flush>
              {filteredProjects.map((project) => (
                <div key={project.id} className="uh-project-row">
                  <div className="uh-project-main">
                    <div className="uh-project-title-line">
                      <span className="uh-type-indicator uh-type-project">
                        <FolderKanban size={11} aria-hidden="true" /> Project
                      </span>
                      <span className="uh-project-title">{project.name}</span>
                      <span className="vr-pill vr-pill-ok">
                        {PROJECT_STATUS_LABELS[project.status ?? 'completed']}
                      </span>
                    </div>
                    <span className="uh-project-meta tabular">
                      {project.game_title ? `${project.game_title} · ` : ''}
                      Completed {formatCompletedDate(project.completed_at)}
                      {project.slug ? ` · ${project.slug}` : ''}
                      {' · '}
                      {project.recordings_count}{' '}
                      {project.recordings_count === 1 ? 'recording' : 'recordings'} ·{' '}
                      {project.deliverables?.length ?? 0}{' '}
                      {(project.deliverables?.length ?? 0) === 1 ? 'deliverable' : 'deliverables'}
                    </span>
                    {project.description ? (
                      <span className="uh-project-desc">{project.description}</span>
                    ) : null}
                  </div>
                  <div className="uh-project-actions">
                    {onOpenProject ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onOpenProject(project.id)}
                      >
                        Open
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={reopeningProjectId === project.id}
                      onClick={() => void handleReopenProject(project)}
                    >
                      <RotateCcw size={12} />{' '}
                      {reopeningProjectId === project.id ? 'Reopening...' : 'Reopen project'}
                    </button>
                  </div>
                </div>
              ))}
            </Panel>
          ) : (
            <Panel>
              <EmptyState
                title={
                  hasSearch && completedProjects.length > 0
                    ? 'No matching completed projects'
                    : 'No completed projects yet'
                }
                description={
                  hasSearch && completedProjects.length > 0
                    ? 'Try a different project name, game title, slug, or clear your search.'
                    : 'Mark a project as Completed to move it out of the active Projects list and into History.'
                }
              />
            </Panel>
          )}
        </>
      ) : null}

      {/* Review edit-plan history section */}
      {showReviewsSection &&
      (reviewsLoading || reviews.length > 0 || activeTab === 'reviews') ? (
        <>
          <div className="vr-section-heading">
            <h2>Review edit-plan revisions</h2>
            <span>Immutable snapshots saved from Vision Review workspaces</span>
          </div>

          {reviewsLoading ? (
            <Panel>
              <p className="vr-note">Loading Review edit-plan history...</p>
            </Panel>
          ) : filteredReviews.length ? (
            <div className="gc-history-list">
              {filteredReviews.map((review) => {
                const expanded = Boolean(expandedReviewIds[review.id])
                const revs = planRevsByReviewId[review.id] ?? []
                const revErr = planRevErrorsById[review.id]
                const lcTone = getReviewLifecycleTone(review.lifecycle_status)
                const aiTone = getReviewAiStatusTone(review.ai_analysis_status)

                return (
                  <Panel key={review.id} flush>
                    <div className="gc-history-head">
                      <button
                        type="button"
                        className="gc-history-toggle"
                        onClick={() => void toggleReviewExpand(review.id)}
                      >
                        {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                        <div className="gc-history-title-wrap">
                          <div className="gc-history-title-row">
                            <span className="uh-type-indicator uh-type-review">
                              <Eye size={11} aria-hidden="true" /> Review
                            </span>
                            <span className="gc-format-tag">#{review.id}</span>
                            <strong>{review.name}</strong>
                          </div>
                          <span className="list-row-meta tabular">
                            {review.recording_count}{' '}
                            {review.recording_count === 1 ? 'video' : 'videos'} ·{' '}
                            {review.proposed_edit_count} edits ({review.approval_progress_pct}%
                            approved) · Rev {review.current_revision_number}
                            {review.current_revision_sha256
                              ? ` · SHA ${review.current_revision_sha256.slice(0, 10)}`
                              : ''}
                          </span>
                        </div>
                      </button>

                      <div className="gc-history-meta-right">
                        <span className={`vr-pill vr-pill-${aiTone}`}>
                          {review.ai_analysis_status === 'queued' ? <Sparkles size={11} /> : null}
                          {REVIEW_AI_STATUS_LABELS[review.ai_analysis_status]}
                        </span>
                        <span className={`vr-pill vr-pill-${lcTone}`}>
                          {REVIEW_LIFECYCLE_LABELS[review.lifecycle_status]}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onOpenReview(review.id)}
                        >
                          Open
                        </button>
                      </div>
                    </div>

                    {expanded ? (
                      <div className="gc-history-body">
                        <div className="gc-revisions-wrap">
                          <div className="vr-manual-head">
                            <span className="vr-subtle-label">
                              Immutable edit-plan revisions (read-only)
                            </span>
                            <button
                              type="button"
                              className="text-btn"
                              disabled={planRevLoadingId === review.id}
                              onClick={() => void loadPlanRevisions(review.id)}
                            >
                              Refresh
                            </button>
                          </div>

                          {revErr ? (
                            <div className="inline-notice notice-error" role="alert">
                              <span>Could not load revisions: {revErr}</span>
                            </div>
                          ) : null}

                          {planRevLoadingId === review.id ? (
                            <p className="vr-note">Loading revisions...</p>
                          ) : revs.length ? (
                            revs.map((rev) => {
                              const isCurrent =
                                rev.revision_number === review.current_revision_number
                              const planEdits = Array.isArray(rev.plan_json?.proposed_edits)
                                ? rev.plan_json.proposed_edits
                                : []
                              return (
                                <details key={rev.id} className="vr-meta-disclosure">
                                  <summary className="tabular">
                                    <span className="vr-rev-title-group">
                                      <strong>Rev {rev.revision_number}</strong>
                                      <span
                                        className={`vr-rev-badge ${isCurrent ? 'is-current' : 'is-historical'}`}
                                      >
                                        {isCurrent ? 'Current' : 'Historical'}
                                      </span>
                                    </span>
                                    {' · '}
                                    {REVIEW_LIFECYCLE_LABELS[rev.lifecycle_status]} ·{' '}
                                    {planEdits.length} {planEdits.length === 1 ? 'edit' : 'edits'} ·{' '}
                                    <Clock size={11} className="inline-icon" />{' '}
                                    {new Date(rev.created_at).toLocaleString()}
                                    {rev.summary_note ? ` · ${rev.summary_note}` : ''}
                                  </summary>
                                  <div className="vr-disclosure-body">
                                    <div className="vr-note tabular">
                                      SHA {rev.sha256.slice(0, 12)}
                                      {rev.parent_sha256
                                        ? ` · Parent ${rev.parent_sha256.slice(0, 12)}`
                                        : ''}
                                    </div>
                                    {rev.instructions_snapshot ? (
                                      <p className="vr-note">
                                        Instructions: {rev.instructions_snapshot}
                                      </p>
                                    ) : null}
                                    <pre className="vr-json-box">
                                      {JSON.stringify(rev.plan_json, null, 2)}
                                    </pre>
                                  </div>
                                </details>
                              )
                            })
                          ) : !revErr ? (
                            <p className="vr-note">
                              No edit-plan revisions saved for this Review yet.
                            </p>
                          ) : null}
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
                title={
                  hasSearch && reviews.length > 0 ? 'No matching reviews' : 'No Reviews found'
                }
                description={
                  hasSearch && reviews.length > 0
                    ? 'Try a different review name, instruction keyword, or #id.'
                    : 'Create a Review in Vision Review and save an edit-plan revision to see immutable history here.'
                }
              />
            </Panel>
          )}
        </>
      ) : null}

      {/* Secondary section: Legacy candidate annotation revisions */}
      {showReviewsSection ? (
        <Panel flush>
          <button
            type="button"
            className="vr-legacy-toggle"
            onClick={() => setShowLegacy((prev) => !prev)}
          >
            {showLegacy ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            <span className="vr-legacy-toggle-title">
              Legacy candidate annotation revisions ({candidates.length})
            </span>
            <span className="vr-legacy-toggle-meta">
              Secondary archive of lower-level candidate annotations
            </span>
          </button>

          {showLegacy ? (
            <div className="vr-legacy-body">
              {legacyError ? (
                <div className="inline-notice notice-error" role="alert">
                  <span>Could not load legacy candidates: {legacyError}</span>
                </div>
              ) : null}

              <div className="toolbar-row">
                <div className="filter-control">
                  <CustomSelect
                    id="history-status-filter"
                    ariaLabel="Filter legacy candidates by review status"
                    compact
                    prefixLabel="Status:"
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[{ value: 'all', label: 'All statuses' }, ...REVIEW_STATUS_OPTIONS]}
                  />
                </div>
              </div>

              {legacyLoading ? (
                <p className="vr-note">Loading legacy candidate history...</p>
              ) : filteredCandidates.length ? (
                <div className="gc-history-list">
                  {filteredCandidates.map((candidate) => {
                    const expanded = Boolean(expandedKeys[candidate.candidate_key])
                    const revisions = revisionsByKey[candidate.candidate_key] ?? []
                    const revErr = revisionErrorsByKey[candidate.candidate_key]
                    const currentAnnState = currentStateByKey[candidate.candidate_key]
                    const currentSnapshot = currentAnnState
                      ? annotationStateToSnapshot(currentAnnState, candidate.clip_offset_seconds)
                      : null

                    return (
                      <Panel key={candidate.candidate_key} flush>
                        <div className="gc-history-head">
                          <button
                            type="button"
                            className="gc-history-toggle"
                            onClick={() => void toggleCandidateExpand(candidate.candidate_key)}
                          >
                            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            <div className="gc-history-title-wrap">
                              <div className="gc-history-title-row">
                                <span className="gc-format-tag">{candidate.candidate_key}</span>
                                <strong>{candidate.title}</strong>
                              </div>
                              <span className="list-row-meta tabular">
                                {candidate.recording_filename}
                                {' · '}Rev {candidate.current_revision_number}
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
                                onClick={() => void handleReopenLegacy(candidate)}
                              >
                                <RotateCcw size={12} />{' '}
                                {reopeningKey === candidate.candidate_key
                                  ? 'Reopening...'
                                  : 'Reopen'}
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {expanded ? (
                          <div className="gc-history-body">
                            <div className="gc-revisions-wrap">
                              {revErr ? (
                                <div className="inline-notice notice-error" role="alert">
                                  <span>Could not load revisions: {revErr}</span>
                                </div>
                              ) : null}

                              {loadingRevKey === candidate.candidate_key ? (
                                <p className="vr-note">Loading revisions...</p>
                              ) : revisions.length ? (
                                revisions.map((rev) => {
                                  const detailKey = `${candidate.candidate_key}:${rev.revision_number}`
                                  const detail = selectedDetail[detailKey]
                                  const resolved = detail ?? rev
                                  const detailErr = detailErrorsByKey[detailKey]
                                  const author = getRevisionAuthor(resolved.annotation_json)
                                  const isCurrent =
                                    rev.revision_number === candidate.current_revision_number ||
                                    (Boolean(candidate.current_sha256) &&
                                      rev.sha256 === candidate.current_sha256)
                                  const historicalSnapshot = revisionToSnapshot(
                                    resolved,
                                    candidate.clip_offset_seconds,
                                  )

                                  return (
                                    <details
                                      key={rev.id}
                                      className="vr-meta-disclosure"
                                      onToggle={(event) => {
                                        if (event.currentTarget.open && !detail) {
                                          void handleInspectLegacyRevision(
                                            candidate.candidate_key,
                                            rev.revision_number,
                                          )
                                        }
                                      }}
                                    >
                                      <summary className="tabular">
                                        <span className="vr-rev-title-group">
                                          <strong>Rev {rev.revision_number}</strong>
                                          <span
                                            className={`vr-rev-badge ${isCurrent ? 'is-current' : 'is-historical'}`}
                                          >
                                            {isCurrent ? 'Current' : 'Historical'}
                                          </span>
                                        </span>
                                        {' · '}
                                        {REVIEW_STATUS_LABELS[rev.review_status]} ·{' '}
                                        {DECISION_LABELS[rev.decision]} ·{' '}
                                        {new Date(rev.created_at).toLocaleString()}
                                        {author ? ` · ${author}` : ''}
                                        {rev.summary_note ? ` · ${rev.summary_note}` : ''}
                                      </summary>
                                      <div className="vr-disclosure-body">
                                        {detailErr ? (
                                          <div className="inline-notice notice-error" role="alert">
                                            <span>Could not load revision details: {detailErr}</span>
                                          </div>
                                        ) : null}
                                        {loadingDetailKey === detailKey ? (
                                          <p className="vr-note">Loading revision snapshot...</p>
                                        ) : (
                                          <RevisionComparisonPanel
                                            historical={historicalSnapshot}
                                            current={currentSnapshot}
                                            isCurrentRevision={isCurrent}
                                            rawJson={resolved.annotation_json}
                                          />
                                        )}
                                      </div>
                                    </details>
                                  )
                                })
                              ) : !revErr ? (
                                <p className="vr-note">
                                  No immutable annotation revisions saved for this candidate yet.
                                </p>
                              ) : null}
                            </div>
                          </div>
                        ) : null}
                      </Panel>
                    )
                  })}
                </div>
              ) : (
                <p className="vr-note">No legacy candidate history records.</p>
              )}
            </div>
          ) : null}
        </Panel>
      ) : null}
    </div>
  )
}
