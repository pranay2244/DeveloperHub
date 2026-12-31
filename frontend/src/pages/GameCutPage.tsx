import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Eye, Film, FileJson, FolderOpen, History, Pencil, Plus, Trash2, Upload, Video } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { EmptyState, MetricCard, Modal, Panel } from '../components/ui/UiPrimitives'
import { ApiError } from '../services/apiClient'
import type { CreateCalendarEventInput } from '../services/calendarRepository'
import { PROJECT_STATUS_LABELS } from '../services/gameCutAdapter'
import { gameCutApi } from '../services/gameCutApi'
import { LIFECYCLE_LABELS, getProjectProgress, productionApi } from '../services/productionApi'
import { shouldLoadGameCutProductionData } from '../utils/routeDataRequirements'
import type {
  BackendGame,
  GameCutView,
  Project,
  Recording,
  RouteState,
  ServiceState,
} from '../types/domain'
import type {
  CreateDeliverableInput,
  CreateReviewProjectInput,
  PublishMode,
  RenderJob,
  ReviewDeliverable,
  ReviewProject,
  YouTubeVisibility,
} from '../types/production'
import {
  ProductionsCoreView,
  ProjectDetailModal,
  ProjectFormModal,
  RecordingDetailModal,
} from './gamecut/GameCutCoreModals'
import { GamesCatalogView } from './gamecut/GamesCatalogView'
import { RecordingIngestModal, type RecordingIngestTab } from './gamecut/RecordingIngestModal'
import { NewReviewModal } from './vision-review/NewReviewModal'
import { PublishingWizardModal } from './vision-review/PublishingWizardModal'
import { RendersExportsView } from './vision-review/RendersExportsView'
import { ReviewHistoryView } from './vision-review/ReviewHistoryView'
import { VisionReviewWorkspace } from './vision-review/VisionReviewWorkspace'

function formatDuration(seconds?: number): string {
  if (!seconds) return '—'
  return `${Math.round(seconds / 60)} min`
}

function formatSize(bytes?: number): string {
  if (!bytes) return '—'
  return `${(bytes / 1_073_741_824).toFixed(1)} GB`
}

export function GameCutPage({
  view,
  selectedReviewId,
  selectedCandidateId,
  selectedProjectId,
  selectedDeliverableId,
  recordings,
  recordingsLoaded = true,
  games,
  gamesLoading,
  gamesError,
  projects,
  historyRefreshSignal,
  gameCutState,
  isMockMode,
  initialNewProjectOpen,
  onConsumedInitialNewProject,
  onRefreshWorkspace,
  onRefreshGames,
  onRefreshRecordings,
  onRefreshProjects,
  onEnsureGames,
  onEnsureRecordings,
  onInvalidateProjects,
  onCreateCalendarEvent,
  onNavigate,
}: {
  view: GameCutView
  selectedReviewId?: string
  selectedCandidateId?: string
  selectedProjectId?: string
  selectedDeliverableId?: string
  recordings: Recording[]
  recordingsLoaded?: boolean
  games: BackendGame[]
  gamesLoading?: boolean
  gamesError?: string
  projects: Project[]
  historyRefreshSignal?: number
  gameCutState: ServiceState
  isMockMode: boolean
  initialNewProjectOpen?: boolean
  onConsumedInitialNewProject?: () => void
  onRefreshWorkspace: () => Promise<void>
  onRefreshGames?: () => Promise<void>
  onRefreshRecordings?: () => Promise<void>
  onRefreshProjects?: () => Promise<void>
  onEnsureGames?: () => Promise<void>
  onEnsureRecordings?: () => Promise<void>
  onInvalidateProjects?: () => void
  onCreateCalendarEvent: (input: CreateCalendarEventInput) => string | Promise<string>
  onNavigate: (next: RouteState) => void
}) {
  const refreshGames = onRefreshGames ?? onRefreshWorkspace
  const refreshRecordings = onRefreshRecordings ?? onRefreshWorkspace
  const refreshProjects = onRefreshProjects ?? onRefreshWorkspace
  const [ingestModal, setIngestModal] = useState<{ open: boolean; tab: RecordingIngestTab }>({
    open: false,
    tab: 'upload',
  })
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false)
  const [coreProjectFormTarget, setCoreProjectFormTarget] = useState<{
    open: boolean
    project: Project | null
  }>({ open: false, project: null })
  const [selectedCoreProjectId, setSelectedCoreProjectId] = useState<number | null>(null)
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null)
  const [coreDeleteError, setCoreDeleteError] = useState('')
  const [deletingProject, setDeletingProject] = useState(false)
  const [projectsFeedback, setProjectsFeedback] = useState<string | null>(null)
  const [localHistoryRefresh, setLocalHistoryRefresh] = useState(0)
  const [selectedRecordingId, setSelectedRecordingId] = useState<number | null>(null)

  const [reviewProjects, setReviewProjects] = useState<ReviewProject[]>([])
  const [renders, setRenders] = useState<RenderJob[]>([])
  const [projectsPending, setProjectsPending] = useState(!isMockMode)
  const [rendersPending, setRendersPending] = useState(!isMockMode)
  const [productionError, setProductionError] = useState('')
  const [publishingTarget, setPublishingTarget] = useState<{
    project: ReviewProject
    deliverable: ReviewDeliverable
  } | null>(null)
  const isMockModeRef = useRef(isMockMode)
  isMockModeRef.current = isMockMode
  const productionLoadedMockRef = useRef(false)

  const gameTitleById = useMemo(() => {
    const map = new Map<number, string>()
    for (const game of games) {
      map.set(game.id, game.title)
    }
    return map
  }, [games])

  useEffect(() => {
    if (!initialNewProjectOpen) return
    setCoreProjectFormTarget({ open: true, project: null })
    onConsumedInitialNewProject?.()
  }, [initialNewProjectOpen, onConsumedInitialNewProject])

  const loadProductionData = useCallback(async () => {
    setProductionError('')
    if (!isMockModeRef.current) {
      // Legacy Vision Review /api/review-projects and /api/renders do not exist on unified backend.
      setReviewProjects([])
      setRenders([])
      setProjectsPending(true)
      setRendersPending(true)
      return
    }
    const [projectsRes, rendersRes] = await Promise.allSettled([
      productionApi.listProjects(),
      productionApi.listRenders(),
    ])

    if (projectsRes.status === 'fulfilled') {
      setReviewProjects(projectsRes.value)
      setProjectsPending(false)
    } else {
      setReviewProjects([])
      const err = projectsRes.reason
      if (err instanceof ApiError && err.status === 404) {
        setProjectsPending(true)
      } else {
        setProjectsPending(false)
        setProductionError(err instanceof Error ? err.message : String(err))
      }
    }

    if (rendersRes.status === 'fulfilled') {
      setRenders(rendersRes.value)
      setRendersPending(false)
    } else {
      setRenders([])
      const err = rendersRes.reason
      if (err instanceof ApiError && err.status === 404) {
        setRendersPending(true)
      } else {
        setRendersPending(false)
      }
    }
  }, [])

  useEffect(() => {
    if (!isMockMode) {
      productionLoadedMockRef.current = false
    }
    if (gameCutState !== 'online') return
    if (!shouldLoadGameCutProductionData(view, isMockMode)) return
    if (productionLoadedMockRef.current) return
    productionLoadedMockRef.current = true
    void loadProductionData()
  }, [gameCutState, isMockMode, view, loadProductionData])

  const handleConfirmDeleteProject = async () => {
    if (!projectToDelete) return
    setDeletingProject(true)
    setCoreDeleteError('')
    try {
      await gameCutApi.deleteProject(projectToDelete.id)
      const deletedId = projectToDelete.id
      setProjectToDelete(null)
      if (selectedCoreProjectId === deletedId) {
        setSelectedCoreProjectId(null)
      }
      if (view === 'review-history') {
        onInvalidateProjects?.()
        setLocalHistoryRefresh((prev) => prev + 1)
      } else {
        await refreshProjects()
      }
    } catch (err) {
      setCoreDeleteError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingProject(false)
    }
  }

  const totalDeliverablesCount = useMemo(
    () => projects.reduce((sum, proj) => sum + (proj.deliverables?.length ?? 0), 0),
    [projects],
  )

  const pendingBackend = projectsPending || rendersPending

  const hdrCount = recordings.filter((item) => item.hdr?.type).length

  const readyToUploadItems: Array<{ project: ReviewProject; deliverable: ReviewDeliverable }> = []
  for (const project of reviewProjects) {
    for (const deliverable of project.deliverables) {
      if (deliverable.lifecycle === 'ready_to_upload') {
        readyToUploadItems.push({ project, deliverable })
      }
    }
  }

  const handleCreateProject = async (input: CreateReviewProjectInput) => {
    await productionApi.createProject(input)
    await loadProductionData()
  }

  const handleAddDeliverable = async (projectId: string, input: CreateDeliverableInput) => {
    await productionApi.addDeliverable(projectId, input)
    await loadProductionData()
  }

  const handleToggleDeliverableDone = async (
    projectId: string,
    deliverable: ReviewDeliverable,
  ) => {
    await productionApi.updateDeliverable(projectId, deliverable.id, {
      review_done: !deliverable.review_done,
    })
    await loadProductionData()
  }


  const handleTriggerRender = async (input: {
    project_id: string
    deliverable_id: string
    simulate_failure?: boolean
  }) => {
    await productionApi.createRender(input)
    await loadProductionData()
  }

  const handleRetryRender = async (renderId: string) => {
    await productionApi.retryRender(renderId)
    await loadProductionData()
  }

  const handleConfirmPublish = async (
    project: ReviewProject,
    deliverable: ReviewDeliverable,
    payload: {
      title: string
      description: string
      tags: string[]
      category: string
      playlist: string
      thumbnail_source: 'none' | 'manual' | 'ai_pending'
      thumbnail_data_url: string | null
      thumbnail_filename: string | null
      visibility: YouTubeVisibility
      publish_mode: PublishMode
      scheduled_date: string | null
      scheduled_time: string | null
      simulate_failure: boolean
    },
  ) => {
    // Call backend first so a scheduling failure never creates an orphaned Calendar event.
    await productionApi.publishDeliverable(project.id, deliverable.id, {
      publishing: {
        title: payload.title,
        description: payload.description,
        tags: payload.tags,
        category: payload.category,
        playlist: payload.playlist,
        thumbnail_source: payload.thumbnail_source,
        thumbnail_data_url: payload.thumbnail_data_url,
        thumbnail_filename: payload.thumbnail_filename,
        visibility: payload.visibility,
        publish_mode: payload.publish_mode,
        scheduled_date: payload.scheduled_date,
        scheduled_time: payload.scheduled_time,
      },
      simulate_failure: payload.simulate_failure,
    })

    if (payload.scheduled_date) {
      onCreateCalendarEvent({
        service: 'gamecut',
        title: payload.title,
        date: payload.scheduled_date,
        time: payload.scheduled_time ?? undefined,
        type: 'target',
        notes: `${deliverable.type === 'short' ? 'YouTube Short (9:16)' : 'Full-length Video (16:9)'} · ${payload.visibility}`,
        meta: {
          linkedEntityType: 'gamecut_deliverable',
          linkedEntityId: deliverable.id,
          reviewProjectId: project.id,
          reviewProjectTitle: project.title,
          deliverableType: deliverable.type,
          publishingStatus: payload.publish_mode === 'immediate' ? 'published' : 'scheduled',
          visibility: payload.visibility,
          thumbnailDataUrl: payload.thumbnail_data_url,
          isMock: isMockMode,
        },
      })
    }

    await loadProductionData()
  }


  const renderPublishingModal = publishingTarget ? (
    <PublishingWizardModal
      project={publishingTarget.project}
      deliverable={publishingTarget.deliverable}
      isMockMode={isMockMode}
      onClose={() => setPublishingTarget(null)}
      onConfirm={(payload) =>
        handleConfirmPublish(publishingTarget.project, publishingTarget.deliverable, payload)
      }
    />
  ) : null

  if (view === 'games') {
    return (
      <GamesCatalogView
        games={games}
        loading={Boolean(gamesLoading)}
        error={gamesError ?? ''}
        isMockMode={isMockMode}
        onRetry={refreshGames}
        onRefresh={refreshGames}
      />
    )
  }

  if (view === 'recordings') {
    return (
      <div className="page-stack">
        <PageHeader
          title="Recordings"
          meta={`GameCut · ${recordings.length} files · ${hdrCount} HDR`}
          actions={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  onNavigate({ section: 'service', service: 'gamecut', view: 'vision-review' })
                }
              >
                <Eye size={14} /> Vision Review
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setIngestModal({ open: true, tab: 'import' })}
              >
                <FolderOpen size={14} /> Import
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setIngestModal({ open: true, tab: 'upload' })}
              >
                <Upload size={14} /> Upload
              </button>
            </>
          }
        />
        <Panel flush>
          {recordings.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Filename</th>
                    <th>Resolution</th>
                    <th>Codec</th>
                    <th>Range</th>
                    <th className="num">Duration</th>
                    <th className="num">Size</th>
                    <th>Availability</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {recordings.map((rec) => (
                    <tr key={rec.id}>
                      <td className="cell-strong">{rec.filename}</td>
                      <td className="tabular">
                        {rec.video?.width || '—'} × {rec.video?.height || '—'}
                      </td>
                      <td>{rec.video?.codec || 'Unknown'}</td>
                      <td>{rec.hdr?.type || 'SDR'}</td>
                      <td className="num tabular">{formatDuration(rec.duration_seconds)}</td>
                      <td className="num tabular">{formatSize(rec.file_size_bytes)}</td>
                      <td className="muted-cell">{rec.availability || 'Unknown'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setSelectedRecordingId(rec.id)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No recordings found"
              description="Recordings indexed by GameCut will appear in this library table."
            />
          )}
        </Panel>

        {selectedRecordingId !== null ? (
          <RecordingDetailModal
            recordingId={selectedRecordingId}
            gameTitleById={gameTitleById}
            onClose={() => setSelectedRecordingId(null)}
          />
        ) : null}
        {ingestModal.open ? (
          <RecordingIngestModal
            initialTab={ingestModal.tab}
            games={games}
            onSuccess={refreshRecordings}
            onClose={() => setIngestModal((prev) => ({ ...prev, open: false }))}
          />
        ) : null}
      </div>
    )
  }

  if (view === 'projects') {
    return (
      <div className="page-stack">
        <PageHeader
          title="Projects"
          meta={`GameCut · ${projects.length} ${projects.length === 1 ? 'project' : 'projects'}${isMockMode && reviewProjects.length ? ` · ${reviewProjects.length} review ${reviewProjects.length === 1 ? 'project' : 'projects'}` : ''}${isMockMode ? ' · Mock mode' : ''}`}
          actions={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setCoreProjectFormTarget({ open: true, project: null })}
            >
              <Plus size={14} /> New Project
            </button>
          }
        />

        {productionError ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{productionError}</span>
          </div>
        ) : null}

        {projectsFeedback ? (
          <div className="inline-notice gc-notice-ok" role="status">
            <span>{projectsFeedback}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onNavigate({ section: 'service', service: 'gamecut', view: 'review-history' })
              }
            >
              Open History
            </button>
          </div>
        ) : null}

        {isMockMode && reviewProjects.length ? (
          <Panel title="Review projects (Mock Vision Review)" meta={`${reviewProjects.length} active`} flush>
            <div className="list-table">
              {reviewProjects.map((rp) => {
                const progress = getProjectProgress(rp)
                return (
                  <button
                    key={rp.id}
                    type="button"
                    className="list-row list-row-clickable"
                    onClick={() =>
                      onNavigate({
                        section: 'service',
                        service: 'gamecut',
                        view: 'vision-review',
                      })
                    }
                  >
                    <div className="list-row-main">
                      <span className="list-row-title">{rp.title}</span>
                      <span className="list-row-meta tabular">
                        {rp.source_recording_ids.length} source{' '}
                        {rp.source_recording_ids.length === 1 ? 'recording' : 'recordings'} ·{' '}
                        {progress.done}/{progress.total} deliverables done
                        {rp.description ? ` · ${rp.description}` : ''}
                      </span>
                    </div>
                    <span className="row-meta-right tabular">{progress.pct}%</span>
                  </button>
                )
              })}
            </div>
          </Panel>
        ) : null}

        <Panel title="GameCut projects" meta={`${projects.length} total`} flush>
          {projects.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Game</th>
                    <th>Status</th>
                    <th>Description</th>
                    <th className="num">Recordings</th>
                    <th className="num">Deliverables</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((proj) => (
                    <tr key={proj.id}>
                      <td className="cell-strong">
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => setSelectedCoreProjectId(proj.id)}
                        >
                          {proj.name}
                        </button>
                      </td>
                      <td>{proj.game_title || '—'}</td>
                      <td className="muted-cell">
                        {proj.status ? PROJECT_STATUS_LABELS[proj.status] : '—'}
                      </td>
                      <td className="muted-cell">{proj.description || 'No description'}</td>
                      <td className="num tabular">{proj.recordings_count}</td>
                      <td className="num tabular">{proj.deliverables?.length ?? 0}</td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            aria-label={`Edit ${proj.name}`}
                            onClick={() => setCoreProjectFormTarget({ open: true, project: proj })}
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            aria-label={`Delete ${proj.name}`}
                            onClick={() => {
                              setCoreDeleteError('')
                              setProjectToDelete(proj)
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No active projects"
              description="Create a GameCut project to organize recordings, deliverables, and production runs. Completed projects live in History."
              action={
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setCoreProjectFormTarget({ open: true, project: null })}
                  >
                    <Plus size={14} /> New Project
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      onNavigate({ section: 'service', service: 'gamecut', view: 'review-history' })
                    }
                  >
                    <History size={14} /> View History
                  </button>
                </div>
              }
            />
          )}
        </Panel>

        {coreProjectFormTarget.open ? (
          <ProjectFormModal
            project={coreProjectFormTarget.project}
            games={games}
            recordings={recordings}
            recordingsLoaded={recordingsLoaded}
            onEnsureRecordings={onEnsureRecordings}
            gameTitleById={gameTitleById}
            onOpenGames={() => {
              setCoreProjectFormTarget({ open: false, project: null })
              onNavigate({ section: 'service', service: 'gamecut', view: 'games' })
            }}
            onClose={() => setCoreProjectFormTarget({ open: false, project: null })}
            onSaved={async (saved) => {
              if (saved.status === 'completed') {
                setProjectsFeedback(`Moved "${saved.name}" to History.`)
              } else {
                setProjectsFeedback(null)
              }
              await refreshProjects()
            }}
          />
        ) : null}

        {selectedCoreProjectId !== null ? (
          <ProjectDetailModal
            projectId={selectedCoreProjectId}
            recordings={recordings}
            recordingsLoaded={recordingsLoaded}
            onEnsureRecordings={onEnsureRecordings}
            gameTitleById={gameTitleById}
            onEditProject={(proj) => {
              setSelectedCoreProjectId(null)
              setCoreProjectFormTarget({ open: true, project: proj })
            }}
            onDeleteProject={(proj) => {
              setCoreDeleteError('')
              setProjectToDelete(proj)
            }}
            onOpenCandidate={(candidateKey) =>
              onNavigate({
                section: 'service',
                service: 'gamecut',
                view: 'vision-review',
                candidateId: candidateKey,
              })
            }
            onOpenReview={(reviewId) =>
              onNavigate({
                section: 'service',
                service: 'gamecut',
                view: 'vision-review',
                reviewId: String(reviewId),
              })
            }
            onChanged={refreshProjects}
            onClose={() => setSelectedCoreProjectId(null)}
          />
        ) : null}

        {projectToDelete ? (
          <Modal
            title="Delete project"
            subtitle={`Remove "${projectToDelete.name}" and its linked deliverables and production runs?`}
            onClose={() => setProjectToDelete(null)}
          >
            <div className="gc-modal-stack">
              {coreDeleteError ? (
                <div className="inline-notice notice-error" role="alert">
                  <span>{coreDeleteError}</span>
                </div>
              ) : null}
              <p className="body-copy">
                This removes the project record via <code>DELETE /api/gamecut/projects/{projectToDelete.id}</code>.
                Linked recordings remain in the recordings library.
              </p>
            </div>
            <div className="modal-actions">
              <div className="modal-actions-spacer" />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={deletingProject}
                onClick={() => setProjectToDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deletingProject}
                onClick={() => void handleConfirmDeleteProject()}
              >
                {deletingProject ? 'Deleting...' : 'Delete project'}
              </button>
            </div>
          </Modal>
        ) : null}

        {newProjectModalOpen ? (
          <NewReviewModal
            recordings={recordings}
            isMockMode={isMockMode}
            onClose={() => setNewProjectModalOpen(false)}
            onCreated={(created) =>
              onNavigate({
                section: 'service',
                service: 'gamecut',
                view: 'vision-review',
                reviewId: String(created.id),
              })
            }
          />
        ) : null}
      </div>
    )
  }

  if (view === 'vision-review') {
    return (
      <>
        <VisionReviewWorkspace
          selectedReviewId={selectedReviewId}
          selectedCandidateId={selectedCandidateId}
          selectedProjectId={selectedProjectId}
          selectedDeliverableId={selectedDeliverableId}
          recordings={recordings}
          projects={projects}
          reviewProjects={reviewProjects}
          isMockMode={isMockMode}
          pendingProjectsBackend={projectsPending}
          onCreateProject={handleCreateProject}
          onAddDeliverable={handleAddDeliverable}
          onToggleDeliverableDone={handleToggleDeliverableDone}
          onPrepareUpload={(project, deliverable) => setPublishingTarget({ project, deliverable })}
          onSelectTarget={(target) =>
            onNavigate({
              section: 'service',
              service: 'gamecut',
              view: 'vision-review',
              reviewId: target.reviewId,
              candidateId: target.candidateId,
              projectId: target.projectId,
              deliverableId: target.deliverableId,
            })
          }
        />
        {renderPublishingModal}
      </>
    )
  }

  if (view === 'review-history') {
    const combinedRefreshSignal = (historyRefreshSignal ?? 0) + localHistoryRefresh
    return (
      <>
        <ReviewHistoryView
          isMockMode={isMockMode}
          games={games}
          refreshSignal={combinedRefreshSignal}
          onEnsureGames={onEnsureGames}
          onOpenProject={(projectId) => setSelectedCoreProjectId(projectId)}
          onProjectStatusChanged={() => {
            onInvalidateProjects?.()
          }}
          onOpenReview={(reviewId) =>
            onNavigate({
              section: 'service',
              service: 'gamecut',
              view: 'vision-review',
              reviewId: String(reviewId),
            })
          }
          onOpenCandidate={(candidateKey) =>
            onNavigate({
              section: 'service',
              service: 'gamecut',
              view: 'vision-review',
              candidateId: candidateKey,
            })
          }
        />

        {selectedCoreProjectId !== null ? (
          <ProjectDetailModal
            projectId={selectedCoreProjectId}
            recordings={recordings}
            recordingsLoaded={recordingsLoaded}
            onEnsureRecordings={onEnsureRecordings}
            gameTitleById={gameTitleById}
            onEditProject={(proj) => {
              setSelectedCoreProjectId(null)
              setCoreProjectFormTarget({ open: true, project: proj })
            }}
            onDeleteProject={(proj) => {
              setCoreDeleteError('')
              setProjectToDelete(proj)
            }}
            onOpenCandidate={(candidateKey) =>
              onNavigate({
                section: 'service',
                service: 'gamecut',
                view: 'vision-review',
                candidateId: candidateKey,
              })
            }
            onOpenReview={(reviewId) =>
              onNavigate({
                section: 'service',
                service: 'gamecut',
                view: 'vision-review',
                reviewId: String(reviewId),
              })
            }
            onChanged={async () => {
              onInvalidateProjects?.()
              setLocalHistoryRefresh((prev) => prev + 1)
            }}
            onClose={() => setSelectedCoreProjectId(null)}
          />
        ) : null}

        {coreProjectFormTarget.open ? (
          <ProjectFormModal
            project={coreProjectFormTarget.project}
            games={games}
            recordings={recordings}
            recordingsLoaded={recordingsLoaded}
            onEnsureRecordings={onEnsureRecordings}
            gameTitleById={gameTitleById}
            onOpenGames={() => {
              setCoreProjectFormTarget({ open: false, project: null })
              onNavigate({ section: 'service', service: 'gamecut', view: 'games' })
            }}
            onClose={() => setCoreProjectFormTarget({ open: false, project: null })}
            onSaved={async () => {
              onInvalidateProjects?.()
              setLocalHistoryRefresh((prev) => prev + 1)
            }}
          />
        ) : null}

        {projectToDelete ? (
          <Modal
            title="Delete project"
            subtitle={`Remove "${projectToDelete.name}" and its linked deliverables and production runs?`}
            onClose={() => setProjectToDelete(null)}
          >
            <div className="gc-modal-stack">
              {coreDeleteError ? (
                <div className="inline-notice notice-error" role="alert">
                  <span>{coreDeleteError}</span>
                </div>
              ) : null}
              <p className="body-copy">
                This removes the project record via{' '}
                <code>DELETE /api/gamecut/projects/{projectToDelete.id}</code>. Linked recordings
                remain in the recordings library.
              </p>
            </div>
            <div className="modal-actions">
              <div className="modal-actions-spacer" />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={deletingProject}
                onClick={() => setProjectToDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deletingProject}
                onClick={() => void handleConfirmDeleteProject()}
              >
                {deletingProject ? 'Deleting...' : 'Delete project'}
              </button>
            </div>
          </Modal>
        ) : null}
      </>
    )
  }

  if (view === 'renders') {
    if (!isMockMode) {
      return <ProductionsCoreView projects={projects} isMockMode={false} />
    }
    return (
      <RendersExportsView
        projects={reviewProjects}
        renders={renders}
        isMockMode={isMockMode}
        pendingBackend={rendersPending}
        onTriggerRender={handleTriggerRender}
        onRetryRender={handleRetryRender}
      />
    )
  }

  const workflowStages = [
    {
      step: 1,
      title: 'Import / Upload recordings',
      description: 'Add raw captures into GameCut media storage and index metadata.',
      statusLabel: 'Active',
      statusTone: 'ready' as const,
      actionLabel: 'Import / Upload',
      onAction: () => setIngestModal({ open: true, tab: 'upload' }),
      icon: Upload,
    },
    {
      step: 2,
      title: 'Projects & deliverables',
      description: 'Group recordings and plan independent Full Videos and 9:16 Shorts.',
      statusLabel: isMockMode ? 'Mock active' : 'Active',
      statusTone: 'ready' as const,
      actionLabel: 'Open Projects',
      onAction: () =>
        onNavigate({ section: 'service', service: 'gamecut', view: 'projects' }),
      icon: Eye,
    },
    {
      step: 3,
      title: 'Edit plans & review history',
      description: 'Create manual or NL edit briefs and preserve approved revisions.',
      statusLabel: pendingBackend ? 'Pending API' : 'Active',
      statusTone: pendingBackend ? ('pending' as const) : ('ready' as const),
      actionLabel: 'Open History',
      onAction: () =>
        onNavigate({ section: 'service', service: 'gamecut', view: 'review-history' }),
      icon: History,
    },
    {
      step: 4,
      title: 'Production runs & renders',
      description: 'Track production metadata jobs; FFmpeg rendering and export are pending.',
      statusLabel: isMockMode ? 'Mock active' : 'Metadata only',
      statusTone: isMockMode ? ('ready' as const) : ('pending' as const),
      actionLabel: 'Open Renders',
      onAction: () => onNavigate({ section: 'service', service: 'gamecut', view: 'renders' }),
      icon: Video,
    },
  ]

  return (
    <div className="page-stack">
      <PageHeader
        title="GameCut"
        meta={`Review projects, editing, rendering, and YouTube upload preparation${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setIngestModal({ open: true, tab: 'import' })}
            >
              <FolderOpen size={14} /> Import
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setIngestModal({ open: true, tab: 'upload' })}
            >
              <Upload size={14} /> Upload
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                onNavigate({ section: 'service', service: 'gamecut', view: 'vision-review' })
              }
            >
              <FileJson size={14} /> Vision Review
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                onNavigate({ section: 'global', page: 'analytics', scope: 'gamecut' })
              }
            >
              Analytics <ArrowUpRight size={14} />
            </button>
          </>
        }
      />

      <section className="kpi-grid kpi-grid-4">
        <MetricCard label="Recordings" value={recordings.length} accent="gamecut" />
        <MetricCard label="Projects" value={projects.length} accent="gamecut" />
        <MetricCard
          label={isMockMode ? 'Ready to Upload' : 'Deliverables'}
          value={isMockMode ? readyToUploadItems.length : totalDeliverablesCount}
          accent="gamecut"
        />
        <MetricCard label="HDR captures" value={hdrCount} accent="gamecut" />
      </section>

      {readyToUploadItems.length ? (
        <Panel
          title="Ready to Upload"
          meta={`${readyToUploadItems.length} rendered ${readyToUploadItems.length === 1 ? 'deliverable' : 'deliverables'}`}
          flush
        >
          <div className="list-table">
            {readyToUploadItems.map(({ project, deliverable }) => (
              <div
                key={deliverable.id}
                className={`list-row gc-del-row${deliverable.type === 'short' ? ' is-short' : ''}`}
              >
                <div className="list-row-main">
                  <div className="gc-history-title-row">
                    <span
                      className={`gc-format-tag${deliverable.type === 'short' ? ' is-short' : ''}`}
                    >
                      {deliverable.type === 'short' ? '9:16 Short' : '16:9 Full'}
                    </span>
                    <span className="list-row-title">{deliverable.title}</span>
                  </div>
                  <span className="list-row-meta tabular">
                    {project.title} · Rev {deliverable.active_revision_number} ·{' '}
                    {LIFECYCLE_LABELS[deliverable.lifecycle]}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setPublishingTarget({ project, deliverable })}
                >
                  <Upload size={12} /> Prepare upload
                </button>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel title="Production workflow" meta="4 operational stages">
        <div className="gc-workflow-grid gc-workflow-grid-4">
          {workflowStages.map((stage) => {
            const Icon = stage.icon
            return (
              <div key={stage.step} className="gc-stage-card">
                <div className="gc-stage-top">
                  <span className="gc-stage-num tabular">
                    <Icon size={13} /> Stage {stage.step}
                  </span>
                  <span className={`vr-status-text gc-status-${stage.statusTone}`}>
                    {stage.statusLabel}
                  </span>
                </div>
                <strong className="gc-stage-title">{stage.title}</strong>
                <p className="gc-stage-desc">{stage.description}</p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm gc-stage-btn"
                  onClick={stage.onAction}
                >
                  {stage.actionLabel}
                </button>
              </div>
            )
          })}
        </div>
      </Panel>

      <div className="two-col-grid">
        <Panel
          title="Recent recordings"
          meta={`${recordings.length} total`}
          flush
          action={
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                onNavigate({ section: 'service', service: 'gamecut', view: 'recordings' })
              }
            >
              View all <ArrowUpRight size={13} />
            </button>
          }
        >
          {recordings.length ? (
            <div className="list-table">
              {recordings.slice(0, 6).map((rec) => (
                <button
                  key={rec.id}
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() => setSelectedRecordingId(rec.id)}
                >
                  <div className="list-row-main">
                    <span className="list-row-title">{rec.filename}</span>
                    <span className="list-row-meta tabular">
                      {rec.video?.width || '—'} × {rec.video?.height || '—'} ·{' '}
                      {rec.video?.codec || 'Unknown'} · {rec.hdr?.type || 'SDR'}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {formatDuration(rec.duration_seconds)}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState title="No recordings found." />
          )}
        </Panel>

        <Panel
          title="GameCut projects"
          meta={`${projects.length} total`}
          flush
          action={
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                onNavigate({ section: 'service', service: 'gamecut', view: 'projects' })
              }
            >
              View all <ArrowUpRight size={13} />
            </button>
          }
        >
          {projects.length ? (
            <div className="list-table">
              {projects.map((proj) => (
                <button
                  key={proj.id}
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() => setSelectedCoreProjectId(proj.id)}
                >
                  <div className="list-row-main">
                    <span className="list-row-title">{proj.name}</span>
                    <span className="list-row-meta">
                      {proj.game_title || '—'}
                      {proj.status ? ` · ${PROJECT_STATUS_LABELS[proj.status]}` : ''}
                      {proj.description ? ` · ${proj.description}` : ''}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    <Film size={11} className="inline-icon" /> {proj.recordings_count}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState title="No projects found." />
          )}
        </Panel>
      </div>

      {selectedRecordingId !== null ? (
        <RecordingDetailModal
          recordingId={selectedRecordingId}
          gameTitleById={gameTitleById}
          onClose={() => setSelectedRecordingId(null)}
        />
      ) : null}
      {selectedCoreProjectId !== null ? (
        <ProjectDetailModal
          projectId={selectedCoreProjectId}
          recordings={recordings}
          recordingsLoaded={recordingsLoaded}
          onEnsureRecordings={onEnsureRecordings}
          gameTitleById={gameTitleById}
          onEditProject={(proj) => {
            setSelectedCoreProjectId(null)
            setCoreProjectFormTarget({ open: true, project: proj })
          }}
          onDeleteProject={(proj) => {
            setCoreDeleteError('')
            setProjectToDelete(proj)
          }}
          onOpenCandidate={(candidateKey) =>
            onNavigate({
              section: 'service',
              service: 'gamecut',
              view: 'vision-review',
              candidateId: candidateKey,
            })
          }
          onOpenReview={(reviewId) =>
            onNavigate({
              section: 'service',
              service: 'gamecut',
              view: 'vision-review',
              reviewId: String(reviewId),
            })
          }
          onChanged={refreshProjects}
          onClose={() => setSelectedCoreProjectId(null)}
        />
      ) : null}
      {coreProjectFormTarget.open ? (
        <ProjectFormModal
          project={coreProjectFormTarget.project}
          games={games}
          recordings={recordings}
          recordingsLoaded={recordingsLoaded}
          onEnsureRecordings={onEnsureRecordings}
          gameTitleById={gameTitleById}
          onOpenGames={() => {
            setCoreProjectFormTarget({ open: false, project: null })
            onNavigate({ section: 'service', service: 'gamecut', view: 'games' })
          }}
          onClose={() => setCoreProjectFormTarget({ open: false, project: null })}
          onSaved={async () => {
            await refreshProjects()
          }}
        />
      ) : null}
      {projectToDelete ? (
        <Modal
          title="Delete project"
          subtitle={`Remove "${projectToDelete.name}" and its linked deliverables and production runs?`}
          onClose={() => setProjectToDelete(null)}
        >
          <div className="gc-modal-stack">
            {coreDeleteError ? (
              <div className="inline-notice notice-error" role="alert">
                <span>{coreDeleteError}</span>
              </div>
            ) : null}
            <p className="body-copy">
              This removes the project record via <code>DELETE /api/gamecut/projects/{projectToDelete.id}</code>.
              Linked recordings remain in the recordings library.
            </p>
          </div>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={deletingProject}
              onClick={() => setProjectToDelete(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={deletingProject}
              onClick={() => void handleConfirmDeleteProject()}
            >
              {deletingProject ? 'Deleting...' : 'Delete project'}
            </button>
          </div>
        </Modal>
      ) : null}
      {ingestModal.open ? (
        <RecordingIngestModal
          initialTab={ingestModal.tab}
          games={games}
          onSuccess={refreshRecordings}
          onClose={() => setIngestModal((prev) => ({ ...prev, open: false }))}
        />
      ) : null}
      {renderPublishingModal}
    </div>
  )
}
