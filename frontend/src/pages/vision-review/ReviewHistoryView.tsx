import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  FolderKanban,
  RotateCcw,
  Search,
  Sparkles,
  Video,
  X,
} from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import {
  PROJECT_STATUS_LABELS,
  filterHistoryProjects,
  filterHistoryReviews,
  formatAvailabilityMeta,
  sortCompletedProjects,
} from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import {
  REVIEW_AI_STATUS_LABELS,
  REVIEW_LIFECYCLE_LABELS,
  getReviewAiStatusTone,
  getReviewLifecycleTone,
} from '../../services/visionReviewAdapter'
import { visionReviewApi } from '../../services/visionReviewApi'
import type { BackendGame, Project, Recording } from '../../types/domain'
import type { VisionReviewEditPlanRevision, VisionReviewSummary } from '../../types/visionReview'

type HistoryFilterTab = 'all' | 'projects' | 'recordings' | 'reviews'

const HISTORY_PAGE_SIZE = 25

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

function formatRecordingDuration(seconds?: number): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null
  const totalSec = Math.round(seconds)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

export function ReviewHistoryView({
  isMockMode,
  games,
  refreshSignal,
  onEnsureGames,
  onOpenProject,
  onProjectStatusChanged,
  onRecordingStatusChanged,
  onOpenRecordings,
  onOpenReview,
}: {
  isMockMode: boolean
  games: BackendGame[]
  refreshSignal?: number
  onEnsureGames?: () => Promise<void>
  onOpenProject?: (projectId: number) => void
  onProjectStatusChanged?: () => void
  onRecordingStatusChanged?: () => void
  onOpenRecordings?: () => void
  onOpenReview: (reviewId: number) => void
}) {
  const [activeTab, setActiveTab] = useState<HistoryFilterTab>('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim())
    }, 200)
    return () => window.clearTimeout(timer)
  }, [search])

  // Completed projects history (server-side paginated & filtered)
  const [completedProjects, setCompletedProjects] = useState<Project[]>([])
  const [projectsTotal, setProjectsTotal] = useState(0)
  const [projectsOffset, setProjectsOffset] = useState(0)
  const [projectsLoading, setProjectsLoading] = useState(true)
  const [projectsError, setProjectsError] = useState('')
  const [reopeningProjectId, setReopeningProjectId] = useState<number | null>(null)

  // Completed recordings history (server-side paginated & filtered)
  const [completedRecordings, setCompletedRecordings] = useState<Recording[]>([])
  const [recordingsTotal, setRecordingsTotal] = useState(0)
  const [recordingsOffset, setRecordingsOffset] = useState(0)
  const [recordingsLoading, setRecordingsLoading] = useState(true)
  const [recordingsError, setRecordingsError] = useState('')
  const [restoringRecordingId, setRestoringRecordingId] = useState<number | null>(null)

  // Completed reviews history (server-side paginated & filtered)
  const [reviews, setReviews] = useState<VisionReviewSummary[]>([])
  const [reviewsTotal, setReviewsTotal] = useState(0)
  const [reviewsOffset, setReviewsOffset] = useState(0)
  const [reviewsLoading, setReviewsLoading] = useState(true)
  const [reviewsError, setReviewsError] = useState('')
  const [reopeningReviewId, setReopeningReviewId] = useState<number | null>(null)
  const [expandedReviewIds, setExpandedReviewIds] = useState<Record<number, boolean>>({})
  const [planRevsByReviewId, setPlanRevsByReviewId] = useState<
    Record<number, VisionReviewEditPlanRevision[]>
  >({})
  const [planRevLoadingId, setPlanRevLoadingId] = useState<number | null>(null)
  const [planRevErrorsById, setPlanRevErrorsById] = useState<Record<number, string>>({})
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  const gameTitleById = useMemo(() => {
    const map = new Map<number, string>()
    for (const game of games) {
      map.set(game.id, game.title)
    }
    return map
  }, [games])

  // Reset offsets when search query changes
  useEffect(() => {
    setProjectsOffset(0)
    setRecordingsOffset(0)
    setReviewsOffset(0)
  }, [debouncedSearch])

  const loadCompletedProjects = useCallback(async () => {
    setProjectsLoading(true)
    setProjectsError('')
    try {
      if (onEnsureGames) {
        await onEnsureGames()
      }
      const page = await gameCutApi.listProjects({
        status: 'completed',
        sortBy: 'completed_at',
        sortDir: 'desc',
        search: debouncedSearch || undefined,
        limit: HISTORY_PAGE_SIZE,
        offset: projectsOffset,
      })
      setCompletedProjects(sortCompletedProjects(page.items))
      setProjectsTotal(page.total)
    } catch (err) {
      setCompletedProjects([])
      setProjectsTotal(0)
      setProjectsError(err instanceof Error ? err.message : String(err))
    } finally {
      setProjectsLoading(false)
    }
  }, [onEnsureGames, debouncedSearch, projectsOffset])

  const loadCompletedRecordings = useCallback(async () => {
    setRecordingsLoading(true)
    setRecordingsError('')
    try {
      const page = await gameCutApi.listRecordings({
        workflowStatus: 'completed',
        sortBy: 'completed_at',
        sortDir: 'desc',
        search: debouncedSearch || undefined,
        limit: HISTORY_PAGE_SIZE,
        offset: recordingsOffset,
      })
      setCompletedRecordings(page.items)
      setRecordingsTotal(page.total)
    } catch (err) {
      setCompletedRecordings([])
      setRecordingsTotal(0)
      setRecordingsError(err instanceof Error ? err.message : String(err))
    } finally {
      setRecordingsLoading(false)
    }
  }, [debouncedSearch, recordingsOffset])

  const loadReviews = useCallback(async () => {
    setReviewsLoading(true)
    setReviewsError('')
    try {
      const page = await visionReviewApi.listReviews({
        completedOnly: true,
        search: debouncedSearch || undefined,
        limit: HISTORY_PAGE_SIZE,
        offset: reviewsOffset,
      })
      setReviews(page.items)
      setReviewsTotal(page.total)
    } catch (err) {
      setReviews([])
      setReviewsTotal(0)
      setReviewsError(err instanceof Error ? err.message : String(err))
    } finally {
      setReviewsLoading(false)
    }
  }, [debouncedSearch, reviewsOffset])

  const loadAll = useCallback(async () => {
    await Promise.allSettled([
      loadCompletedProjects(),
      loadCompletedRecordings(),
      loadReviews(),
    ])
  }, [loadCompletedProjects, loadCompletedRecordings, loadReviews])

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
      setProjectsTotal((prev) => Math.max(0, prev - 1))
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

  const handleRestoreRecording = async (recording: Recording) => {
    setRestoringRecordingId(recording.id)
    setFeedback(null)
    try {
      await gameCutApi.restoreRecording(recording.id)
      setCompletedRecordings((prev) => prev.filter((item) => item.id !== recording.id))
      setRecordingsTotal((prev) => Math.max(0, prev - 1))
      onRecordingStatusChanged?.()
      setFeedback({
        kind: 'success',
        text: `Restored "${recording.filename}" back to active Recordings.`,
      })
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setRestoringRecordingId(null)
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

  const handleReopenReview = async (review: VisionReviewSummary) => {
    setReopeningReviewId(review.id)
    setFeedback(null)
    try {
      await visionReviewApi.updateReview(review.id, { lifecycle_status: 'in_review' })
      setReviews((prev) => prev.filter((item) => item.id !== review.id))
      setReviewsTotal((prev) => Math.max(0, prev - 1))
      await loadCompletedRecordings()
      onRecordingStatusChanged?.()
      setFeedback({
        kind: 'success',
        text: `Reopened review "${review.name}" and returned it to active Vision Review.`,
      })
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setReopeningReviewId(null)
    }
  }

  const isSearchPending = search.trim() !== debouncedSearch

  const filteredProjects = useMemo(
    () => (isSearchPending ? filterHistoryProjects(enrichedProjects, search) : enrichedProjects),
    [enrichedProjects, isSearchPending, search],
  )

  const filteredReviews = useMemo(
    () => (isSearchPending ? filterHistoryReviews(reviews, search) : reviews),
    [reviews, isSearchPending, search],
  )

  const showProjectsSection = activeTab === 'all' || activeTab === 'projects'
  const showRecordingsSection = activeTab === 'all' || activeTab === 'recordings'
  const showReviewsSection = activeTab === 'all' || activeTab === 'reviews'
  const totalCount = projectsTotal + recordingsTotal + reviewsTotal
  const hasSearch = search.trim().length > 0

  const headerMeta = `${projectsTotal} completed ${projectsTotal === 1 ? 'project' : 'projects'} · ${recordingsTotal} completed ${recordingsTotal === 1 ? 'recording' : 'recordings'} · ${reviewsTotal} completed ${reviewsTotal === 1 ? 'review' : 'reviews'}${isMockMode ? ' · Mock mode' : ''}`

  return (
    <div className="page-stack">
      <PageHeader
        title="History"
        meta={headerMeta}
        actions={
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {onOpenRecordings ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onOpenRecordings}
              >
                <ArrowLeft size={14} /> Back to Videos
              </button>
            ) : null}
            <button type="button" className="btn btn-secondary" onClick={() => void loadAll()}>
              Refresh
            </button>
          </div>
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

      {recordingsError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>Could not load completed recordings: {recordingsError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadCompletedRecordings()}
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
            <span className="uh-tab-count">{projectsTotal}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'recordings'}
            className={`uh-tab${activeTab === 'recordings' ? ' active' : ''}`}
            onClick={() => setActiveTab('recordings')}
          >
            <Video size={13} aria-hidden="true" />
            <span>Recordings</span>
            <span className="uh-tab-count">{recordingsTotal}</span>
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
            <span className="uh-tab-count">{reviewsTotal}</span>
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
                : activeTab === 'recordings'
                  ? 'Search completed recordings, game, project...'
                  : activeTab === 'reviews'
                    ? 'Search reviews, project, #id...'
                    : 'Search projects, recordings, and reviews...'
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
      !recordingsLoading &&
      !reviewsLoading &&
      !projectsError &&
      !recordingsError &&
      !reviewsError &&
      projectsTotal === 0 &&
      recordingsTotal === 0 &&
      reviewsTotal === 0 ? (
        <Panel>
          <EmptyState
            title={hasSearch ? 'No matching history items' : 'No history yet'}
            description={
              hasSearch
                ? 'Try a different project name, recording filename, game title, or review identifier.'
                : 'Completed projects, completed recordings, and completed Vision Reviews will appear here.'
            }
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
          {projectsTotal > HISTORY_PAGE_SIZE ? (
            <div className="uh-pagination">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={projectsOffset === 0 || projectsLoading}
                onClick={() => setProjectsOffset((prev) => Math.max(0, prev - HISTORY_PAGE_SIZE))}
              >
                Previous
              </button>
              <span className="uh-pagination-meta tabular">
                {projectsOffset + 1}–{Math.min(projectsOffset + completedProjects.length, projectsTotal)} of {projectsTotal}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={projectsOffset + HISTORY_PAGE_SIZE >= projectsTotal || projectsLoading}
                onClick={() => setProjectsOffset((prev) => prev + HISTORY_PAGE_SIZE)}
              >
                Next
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {/* Completed Recordings section */}
      {showRecordingsSection &&
      (recordingsLoading || completedRecordings.length > 0 || activeTab === 'recordings') ? (
        <>
          <div className="vr-section-heading">
            <h2>Completed recordings</h2>
            <span>Manually completed recordings — restore anytime without affecting media files</span>
          </div>

          {recordingsLoading ? (
            <Panel>
              <p className="vr-note">Loading completed recordings...</p>
            </Panel>
          ) : completedRecordings.length ? (
            <Panel flush>
              {completedRecordings.map((recording) => {
                const gameLabel =
                  recording.game_title ||
                  (recording.game_id != null ? gameTitleById.get(recording.game_id) ?? null : null)
                const durationLabel = formatRecordingDuration(recording.duration_seconds)
                const resolutionLabel =
                  recording.video?.width && recording.video?.height
                    ? `${recording.video.width} × ${recording.video.height}`
                    : null
                const codecLabel = recording.video?.codec || null
                const hdrLabel = recording.hdr?.type || null
                const metaParts: string[] = []
                if (gameLabel) metaParts.push(gameLabel)
                if (recording.associated_project_names?.length) {
                  metaParts.push(`Project: ${recording.associated_project_names.join(', ')}`)
                }
                metaParts.push(`Completed ${formatCompletedDate(recording.completed_at)}`)
                if (durationLabel) metaParts.push(durationLabel)
                if (resolutionLabel) metaParts.push(resolutionLabel)
                if (codecLabel) metaParts.push(codecLabel)
                if (recording.storage_volume_name) metaParts.push(recording.storage_volume_name)

                return (
                  <div key={recording.id} className="uh-project-row">
                    <div className="uh-project-main">
                      <div className="uh-project-title-line">
                        <span className="uh-type-indicator uh-type-recording">
                          <Video size={11} aria-hidden="true" /> Recording
                        </span>
                        <span className="uh-project-title">{recording.filename}</span>
                        {(() => {
                          const avail = formatAvailabilityMeta(recording.availability)
                          const badgeClass =
                            avail.tone === 'ok'
                              ? 'is-ready'
                              : avail.tone === 'warn'
                                ? 'is-warn'
                                : avail.tone === 'danger'
                                  ? 'is-error'
                                  : 'is-neutral'
                          return (
                            <span
                              className={`ingest-access-badge ${badgeClass}`}
                              title={avail.hint}
                            >
                              {avail.label}
                            </span>
                          )
                        })()}
                        {hdrLabel ? <span className="vr-pill vr-pill-ok">{hdrLabel}</span> : null}
                      </div>
                      {recording.original_filename &&
                      recording.original_filename !== recording.filename ? (
                        <span className="uh-project-meta">Original: {recording.original_filename}</span>
                      ) : null}
                      <span className="uh-project-meta tabular">{metaParts.join(' · ')}</span>
                    </div>
                    <div className="uh-project-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={restoringRecordingId === recording.id}
                        onClick={() => void handleRestoreRecording(recording)}
                      >
                        <RotateCcw size={12} />{' '}
                        {restoringRecordingId === recording.id
                          ? 'Restoring...'
                          : 'Restore to Recordings'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </Panel>
          ) : (
            <Panel>
              <EmptyState
                title={
                  hasSearch ? 'No matching completed recordings' : 'No completed recordings yet'
                }
                description={
                  hasSearch
                    ? 'Try a different filename, game title, project name, or clear your search.'
                    : 'Mark a recording as Completed in Recordings to move it here without touching its files.'
                }
              />
            </Panel>
          )}
          {recordingsTotal > HISTORY_PAGE_SIZE ? (
            <div className="uh-pagination">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={recordingsOffset === 0 || recordingsLoading}
                onClick={() =>
                  setRecordingsOffset((prev) => Math.max(0, prev - HISTORY_PAGE_SIZE))
                }
              >
                Previous
              </button>
              <span className="uh-pagination-meta tabular">
                {recordingsOffset + 1}–{Math.min(recordingsOffset + completedRecordings.length, recordingsTotal)} of {recordingsTotal}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={recordingsOffset + HISTORY_PAGE_SIZE >= recordingsTotal || recordingsLoading}
                onClick={() => setRecordingsOffset((prev) => prev + HISTORY_PAGE_SIZE)}
              >
                Next
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {/* Review edit-plan history section */}
      {showReviewsSection &&
      (reviewsLoading || reviews.length > 0 || activeTab === 'reviews') ? (
        <>
          <div className="vr-section-heading">
            <h2>Completed reviews</h2>
            <span>Approved, rendered, and archived reviews — open revisions or reopen anytime</span>
          </div>

          {reviewsLoading ? (
            <Panel>
              <p className="vr-note">Loading completed reviews...</p>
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
                        {review.lifecycle_status === 'approved' ||
                        review.lifecycle_status === 'archived' ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={reopeningReviewId === review.id}
                            onClick={() => void handleReopenReview(review)}
                          >
                            <RotateCcw size={12} />{' '}
                            {reopeningReviewId === review.id ? 'Reopening...' : 'Reopen'}
                          </button>
                        ) : null}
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
                  hasSearch && reviews.length > 0
                    ? 'No matching completed reviews'
                    : 'No completed reviews yet'
                }
                description={
                  hasSearch && reviews.length > 0
                    ? 'Try a different review name, instruction keyword, or #id.'
                    : 'When a Vision Review is approved, rendered, or archived, it moves here along with its linked recordings.'
                }
              />
            </Panel>
          )}
          {reviewsTotal > HISTORY_PAGE_SIZE ? (
            <div className="uh-pagination">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={reviewsOffset === 0 || reviewsLoading}
                onClick={() => setReviewsOffset((prev) => Math.max(0, prev - HISTORY_PAGE_SIZE))}
              >
                Previous
              </button>
              <span className="uh-pagination-meta tabular">
                {reviewsOffset + 1}–{Math.min(reviewsOffset + reviews.length, reviewsTotal)} of {reviewsTotal}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={reviewsOffset + HISTORY_PAGE_SIZE >= reviewsTotal || reviewsLoading}
                onClick={() => setReviewsOffset((prev) => prev + HISTORY_PAGE_SIZE)}
              >
                Next
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
