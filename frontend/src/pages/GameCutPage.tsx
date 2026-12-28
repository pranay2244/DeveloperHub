import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Eye, Film, FileJson, History, Plus, Upload, Video } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { EmptyState, MetricCard, Modal, Panel } from '../components/ui/UiPrimitives'
import { ApiError } from '../services/apiClient'
import type { CreateCalendarEventInput } from '../services/calendarRepository'
import { LIFECYCLE_LABELS, getProjectProgress, productionApi } from '../services/productionApi'
import type { GameCutView, Project, Recording, RouteState, ServiceState } from '../types/domain'
import type {
  CreateDeliverableInput,
  CreateReviewProjectInput,
  PublishMode,
  RenderJob,
  ReviewDeliverable,
  ReviewProject,
  YouTubeVisibility,
} from '../types/production'
import type { EditPlanJson } from '../types/visionReview'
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
  selectedCandidateId,
  selectedProjectId,
  selectedDeliverableId,
  recordings,
  projects,
  gameCutState,
  isMockMode,
  initialNewProjectOpen,
  onConsumedInitialNewProject,
  onCreateCalendarEvent,
  onNavigate,
}: {
  view: GameCutView
  selectedCandidateId?: string
  selectedProjectId?: string
  selectedDeliverableId?: string
  recordings: Recording[]
  projects: Project[]
  gameCutState: ServiceState
  isMockMode: boolean
  initialNewProjectOpen?: boolean
  onConsumedInitialNewProject?: () => void
  onCreateCalendarEvent: (input: CreateCalendarEventInput) => string | Promise<string>
  onNavigate: (next: RouteState) => void
}) {
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(Boolean(initialNewProjectOpen))
  const [reviewProjects, setReviewProjects] = useState<ReviewProject[]>([])
  const [renders, setRenders] = useState<RenderJob[]>([])
  const [projectsPending, setProjectsPending] = useState(false)
  const [rendersPending, setRendersPending] = useState(false)
  const [productionError, setProductionError] = useState('')
  const [publishingTarget, setPublishingTarget] = useState<{
    project: ReviewProject
    deliverable: ReviewDeliverable
  } | null>(null)
  const isMockModeRef = useRef(isMockMode)
  isMockModeRef.current = isMockMode

  useEffect(() => {
    if (!initialNewProjectOpen) return
    setNewProjectModalOpen(true)
    onConsumedInitialNewProject?.()
  }, [initialNewProjectOpen, onConsumedInitialNewProject])

  const loadProductionData = useCallback(async () => {
    setProductionError('')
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
        setProjectsPending(!isMockModeRef.current)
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
        setRendersPending(!isMockModeRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (gameCutState !== 'online') return
    void loadProductionData()
  }, [gameCutState, loadProductionData])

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

  const handleSaveRevision = async (
    projectId: string,
    deliverableId: string,
    input: {
      plan: EditPlanJson
      source_annotation_sha256: string
      summary_note?: string
      approve: boolean
    },
  ) => {
    await productionApi.saveRevision(projectId, deliverableId, input)
    await loadProductionData()
  }

  const handleReopenDeliverable = async (projectId: string, deliverableId: string) => {
    const reopened = await productionApi.reopenForReview(projectId, deliverableId)
    await loadProductionData()
    onNavigate({
      section: 'service',
      service: 'gamecut',
      view: 'vision-review',
      candidateId: reopened.primary_candidate_id ?? undefined,
      projectId,
      deliverableId,
    })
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

  const openDeliverableInStudio = (project: ReviewProject, deliverable: ReviewDeliverable) => {
    onNavigate({
      section: 'service',
      service: 'gamecut',
      view: 'vision-review',
      candidateId: deliverable.primary_candidate_id ?? undefined,
      projectId: project.id,
      deliverableId: deliverable.id,
    })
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
                className="btn btn-primary"
                onClick={() => setImportModalOpen(true)}
              >
                <Upload size={14} /> Import / Upload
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

        {importModalOpen ? <ImportPendingModal onClose={() => setImportModalOpen(false)} /> : null}
      </div>
    )
  }

  if (view === 'projects') {
    return (
      <div className="page-stack">
        <PageHeader
          title="Projects"
          meta={`GameCut · ${projects.length} library projects · ${reviewProjects.length} review ${reviewProjects.length === 1 ? 'project' : 'projects'}${isMockMode ? ' · Mock mode' : ''}`}
          actions={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setNewProjectModalOpen(true)}
            >
              <Plus size={14} /> New Project
            </button>
          }
        />

        {projectsPending ? (
          <div className="inline-notice" role="status">
            <span>
              Review Project endpoints (<code>GET/POST /api/review-projects</code>) are not yet
              implemented on the connected GameCut backend. No mock data is shown in real mode. See{' '}
              <code>docs/gamecut-production-workflow.md</code>.
            </span>
          </div>
        ) : null}

        {productionError ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{productionError}</span>
          </div>
        ) : null}

        {reviewProjects.length ? (
          <Panel title="Review projects" meta={`${reviewProjects.length} active`} flush>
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

        <Panel title="GameCut library projects" meta={`${projects.length} total`} flush>
          {projects.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Game</th>
                    <th>Description</th>
                    <th className="num">Recordings</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((proj) => (
                    <tr key={proj.id}>
                      <td className="cell-strong">{proj.name}</td>
                      <td>{proj.game_title || '—'}</td>
                      <td className="muted-cell">{proj.description || 'No description'}</td>
                      <td className="num tabular">{proj.recordings_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No projects found"
              description="Create a Review Project to group recordings for videos and Shorts, or add projects in GameCut."
              action={
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setNewProjectModalOpen(true)}
                >
                  <Plus size={14} /> New Project
                </button>
              }
            />
          )}
        </Panel>

        {newProjectModalOpen ? (
          <NewReviewModal
            recordings={recordings}
            isMockMode={isMockMode}
            backendUnavailable={projectsPending}
            onClose={() => setNewProjectModalOpen(false)}
            onCreate={handleCreateProject}
          />
        ) : null}
      </div>
    )
  }

  if (view === 'vision-review') {
    return (
      <>
        <VisionReviewWorkspace
          selectedCandidateId={selectedCandidateId}
          selectedProjectId={selectedProjectId}
          selectedDeliverableId={selectedDeliverableId}
          recordings={recordings}
          reviewProjects={reviewProjects}
          isMockMode={isMockMode}
          pendingProjectsBackend={projectsPending}
          onCreateProject={handleCreateProject}
          onAddDeliverable={handleAddDeliverable}
          onToggleDeliverableDone={handleToggleDeliverableDone}
          onSaveRevision={handleSaveRevision}
          onPrepareUpload={(project, deliverable) => setPublishingTarget({ project, deliverable })}
          onSelectTarget={(target) =>
            onNavigate({
              section: 'service',
              service: 'gamecut',
              view: 'vision-review',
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
    return (
      <ReviewHistoryView
        projects={reviewProjects}
        recordings={recordings}
        renders={renders}
        isMockMode={isMockMode}
        pendingBackend={projectsPending}
        onReopenDeliverable={handleReopenDeliverable}
        onOpenDeliverable={openDeliverableInStudio}
      />
    )
  }

  if (view === 'renders') {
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
      statusLabel: 'Pending API',
      statusTone: 'pending' as const,
      actionLabel: 'View details',
      onAction: () => setImportModalOpen(true),
      icon: Upload,
    },
    {
      step: 2,
      title: 'Review projects & deliverables',
      description: 'Group recordings and plan independent Full Videos and 9:16 Shorts.',
      statusLabel: projectsPending ? 'Pending API' : isMockMode ? 'Mock active' : 'Active',
      statusTone: projectsPending ? ('pending' as const) : ('ready' as const),
      actionLabel: 'Open Vision Review',
      onAction: () =>
        onNavigate({ section: 'service', service: 'gamecut', view: 'vision-review' }),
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
      title: 'Render & export videos',
      description: 'Render approved edit plans, retry failures, and export final outputs.',
      statusLabel: rendersPending ? 'Pending API' : isMockMode ? 'Mock active' : 'Active',
      statusTone: rendersPending ? ('pending' as const) : ('ready' as const),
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
              onClick={() => setImportModalOpen(true)}
            >
              <Upload size={14} /> Import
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
        <MetricCard label="Review projects" value={reviewProjects.length} accent="gamecut" />
        <MetricCard label="Ready to Upload" value={readyToUploadItems.length} accent="gamecut" />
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
                <div key={rec.id} className="list-row">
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
                </div>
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
                <div key={proj.id} className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">{proj.name}</span>
                    <span className="list-row-meta">
                      {proj.game_title || 'Game'} · {proj.description || 'No description'}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    <Film size={11} className="inline-icon" /> {proj.recordings_count}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="No projects found." />
          )}
        </Panel>
      </div>

      {importModalOpen ? <ImportPendingModal onClose={() => setImportModalOpen(false)} /> : null}
      {renderPublishingModal}
    </div>
  )
}

function ImportPendingModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Import / Upload recordings"
      subtitle="Pending GameCut backend endpoint"
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        <p className="body-copy">
          The current GameCut FastAPI client only exposes <code>GET /api/recordings</code> and{' '}
          <code>GET /api/projects</code> (plus <code>/api/vision-review/*</code>). No upload or
          filesystem-import endpoint is wired yet, so this UI does not simulate uploads.
        </p>
        <p className="vr-note">
          Once GameCut adds an import/upload endpoint (for example, registering a local capture path
          or accepting multipart media), this dialog can submit directly to it and refresh the
          recordings library.
        </p>
      </div>
      <div className="modal-actions">
        <div className="modal-actions-spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}
