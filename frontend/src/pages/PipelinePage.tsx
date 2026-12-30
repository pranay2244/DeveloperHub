import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Calendar as CalendarIcon,
  CheckCircle2,
  ExternalLink,
  Eye,
  FolderKanban,
  GitBranch,
  Play,
  RefreshCw,
  Rocket,
  Search,
} from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect } from '../components/ui/SelectControls'
import { EmptyState, MetricCard, Modal, Panel } from '../components/ui/UiPrimitives'
import { YouTubeUploadsStatusPanel } from '../components/publishing/YouTubeUploadsStatusPanel'
import {
  computePipelineRunProgress,
  formatPipelineStatus,
  getPipelineIncompletePrerequisites,
  getPipelineStageActions,
  getPipelineStatusClass,
  getStageStatusLabel,
  isContentPieceEligibleToInitiate,
  isSafeExternalLink,
  validateExternalPublishUrl,
} from '../services/pipelineAdapter'
import { pipelineApi } from '../services/pipelineApi'
import type {
  BackendWorkflowStageInstance,
  CodeAcademyStageStatus,
  ContentPiece,
  RouteState,
} from '../types/domain'
import type { PipelineContentPieceView, PipelineRunView } from '../types/pipeline'

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All statuses' },
  { value: 'no_run', label: 'No run yet' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'awaiting_approval', label: 'Awaiting approval' },
  { value: 'ready_to_publish', label: 'Ready to publish' },
  { value: 'published', label: 'Published' },
  { value: 'failed', label: 'Failed' },
]

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—'
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function toIsoUtcOrNull(localValue: string): string | null {
  const trimmed = localValue.trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Please enter a valid date and time.')
  }
  return parsed.toISOString()
}

function formatRunRowStatus(run: PipelineRunView | null): { label: string; className: string } {
  if (!run) {
    return { label: 'Not started', className: 'run-status-pending' }
  }
  if (run.deliverable?.lifecycle === 'published' || run.content_piece.status === 'published') {
    return { label: 'Published', className: 'run-status-completed' }
  }
  const rollup = run.workflow_rollup_status || run.production_run.status
  return {
    label: formatPipelineStatus(rollup),
    className: getPipelineStatusClass(rollup),
  }
}

function isRunPublished(view: PipelineRunView): boolean {
  return (
    view.deliverable?.lifecycle === 'published' ||
    Boolean(view.deliverable?.published_at) ||
    view.content_piece.status === 'published'
  )
}

function getStageActionButtonClass(targetStatus: CodeAcademyStageStatus): string {
  if (targetStatus === 'completed') return 'btn btn-primary btn-sm'
  if (targetStatus === 'failed') return 'btn btn-danger btn-sm'
  return 'btn btn-secondary btn-sm'
}

interface InitiateModalState {
  piece: ContentPiece
  projectName: string
  deliverableTitle: string
  notes: string
  targetPublishAt: string
  scheduleStartAt: string
  scheduleEndAt: string
  timezone: string
}

export function PipelinePage({
  selectedRunId,
  content,
  contentLoading,
  contentError,
  isMockMode,
  onRetryData,
  onRefreshWorkspace,
  onNavigate,
}: {
  selectedRunId?: string
  content: ContentPiece[]
  contentLoading: boolean
  contentError: string
  isMockMode: boolean
  onRetryData: () => void
  onRefreshWorkspace: () => Promise<void>
  onNavigate: (next: RouteState) => void
}) {
  if (selectedRunId !== undefined) {
    return (
      <PipelineRunDetailView
        rawRunId={selectedRunId}
        isMockMode={isMockMode}
        onBack={() => onNavigate({ section: 'global', page: 'pipeline' })}
        onNavigate={onNavigate}
        onRefreshWorkspace={onRefreshWorkspace}
      />
    )
  }

  return (
    <PipelineOverviewView
      content={content}
      contentLoading={contentLoading}
      contentError={contentError}
      isMockMode={isMockMode}
      onRetryData={onRetryData}
      onRefreshWorkspace={onRefreshWorkspace}
      onNavigate={onNavigate}
    />
  )
}

function PipelineOverviewView({
  content,
  contentLoading,
  contentError,
  isMockMode,
  onRetryData,
  onRefreshWorkspace,
  onNavigate,
}: {
  content: ContentPiece[]
  contentLoading: boolean
  contentError: string
  isMockMode: boolean
  onRetryData: () => void
  onRefreshWorkspace: () => Promise<void>
  onNavigate: (next: RouteState) => void
}) {
  const [viewsByContentId, setViewsByContentId] = useState<Record<number, PipelineContentPieceView>>({})
  const [errorsByContentId, setErrorsByContentId] = useState<Record<number, string>>({})
  const [loadingPipelines, setLoadingPipelines] = useState(false)
  const [overviewError, setOverviewError] = useState('')
  const [actionError, setActionError] = useState('')
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [initiatingPieceId, setInitiatingPieceId] = useState<number | null>(null)
  const [initiateModal, setInitiateModal] = useState<InitiateModalState | null>(null)
  const [initiateModalError, setInitiateModalError] = useState('')
  const fetchSeqRef = useRef(0)

  const contentSignature = useMemo(
    () => content.map((piece) => `${piece.id}:${piece.updated_at ?? ''}:${piece.status}`).join('|'),
    [content],
  )

  const loadPipelines = useCallback(async (pieces: ContentPiece[]) => {
    const seq = fetchSeqRef.current + 1
    fetchSeqRef.current = seq

    if (!pieces.length) {
      setViewsByContentId({})
      setErrorsByContentId({})
      setOverviewError('')
      setLoadingPipelines(false)
      setLastUpdatedAt(new Date().toISOString())
      return
    }

    setLoadingPipelines(true)
    setOverviewError('')

    const results = await Promise.allSettled(
      pieces.map(async (piece) => ({
        id: piece.id,
        view: await pipelineApi.getContentPiecePipeline(piece.id),
      })),
    )

    if (seq !== fetchSeqRef.current) return

    const nextViews: Record<number, PipelineContentPieceView> = {}
    const nextErrors: Record<number, string> = {}
    let failedCount = 0

    for (let index = 0; index < results.length; index += 1) {
      const piece = pieces[index]
      const res = results[index]
      if (res.status === 'fulfilled') {
        nextViews[piece.id] = res.value.view
      } else {
        failedCount += 1
        nextErrors[piece.id] =
          res.reason instanceof Error ? res.reason.message : 'Could not load pipeline status.'
      }
    }

    setViewsByContentId(nextViews)
    setErrorsByContentId(nextErrors)
    setLastUpdatedAt(new Date().toISOString())
    setLoadingPipelines(false)

    if (failedCount === pieces.length && pieces.length > 0) {
      setOverviewError('Could not load pipeline data from the backend.')
    } else if (failedCount > 0) {
      setOverviewError(
        `Pipeline data could not be loaded for ${failedCount} content ${failedCount === 1 ? 'piece' : 'pieces'}.`,
      )
    }
  }, [])

  useEffect(() => {
    if (contentLoading || contentError) return
    void loadPipelines(content)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentSignature, contentLoading, contentError, loadPipelines])

  const handleRefresh = async () => {
    setActionError('')
    await onRefreshWorkspace()
    if (!contentError) {
      await loadPipelines(content)
    }
  }

  const openInitiateModal = (piece: ContentPiece) => {
    setActionError('')
    setInitiateModalError('')
    setInitiateModal({
      piece,
      projectName: piece.title,
      deliverableTitle: piece.title,
      notes: '',
      targetPublishAt: '',
      scheduleStartAt: '',
      scheduleEndAt: '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    })
  }

  const handleConfirmInitiate = async () => {
    if (!initiateModal || initiatingPieceId !== null) return
    const { piece } = initiateModal
    let targetPublishAt: string | null = null
    let scheduleStartAt: string | null = null
    let scheduleEndAt: string | null = null
    try {
      targetPublishAt = toIsoUtcOrNull(initiateModal.targetPublishAt)
      scheduleStartAt = toIsoUtcOrNull(initiateModal.scheduleStartAt)
      scheduleEndAt = toIsoUtcOrNull(initiateModal.scheduleEndAt)
    } catch (err) {
      setInitiateModalError(err instanceof Error ? err.message : 'Invalid schedule timestamp.')
      return
    }

    if (scheduleStartAt && scheduleEndAt && new Date(scheduleEndAt) <= new Date(scheduleStartAt)) {
      setInitiateModalError('Schedule end time must be after start time.')
      return
    }

    setInitiatingPieceId(piece.id)
    setInitiateModalError('')
    setActionError('')
    try {
      const created = await pipelineApi.initiate(piece.id, {
        project_name: initiateModal.projectName,
        deliverable_title: initiateModal.deliverableTitle,
        notes: initiateModal.notes,
        target_publish_at: targetPublishAt,
        schedule_start_at: scheduleStartAt,
        schedule_end_at: scheduleEndAt,
        timezone: initiateModal.timezone || 'UTC',
        actor_type: 'human',
        actor_name: 'Local user',
      })
      setInitiateModal(null)
      void onRefreshWorkspace()
      onNavigate({
        section: 'global',
        page: 'pipeline',
        runId: String(created.production_run.id),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not initiate production.'
      setInitiateModalError(message)
      setActionError(message)
    } finally {
      setInitiatingPieceId(null)
    }
  }

  const allRuns = useMemo(
    () => Object.values(viewsByContentId).flatMap((entry) => entry.runs),
    [viewsByContentId],
  )

  const metrics = useMemo(() => {
    const failedAll = Boolean(contentError) || (content.length > 0 && overviewError && allRuns.length === 0 && Object.keys(viewsByContentId).length === 0)
    if (failedAll) {
      return {
        contentCount: '—',
        runsCount: '—',
        readyCount: '—',
        publishedCount: '—',
      }
    }
    const readyCount = allRuns.filter((run) => run.can_publish && !isRunPublished(run)).length
    const publishedCount = allRuns.filter((run) => isRunPublished(run)).length
    return {
      contentCount: content.length,
      runsCount: Object.keys(viewsByContentId).length === 0 && loadingPipelines ? '…' : allRuns.length,
      readyCount: Object.keys(viewsByContentId).length === 0 && loadingPipelines ? '…' : readyCount,
      publishedCount: Object.keys(viewsByContentId).length === 0 && loadingPipelines ? '…' : publishedCount,
    }
  }, [allRuns, content.length, contentError, loadingPipelines, overviewError, viewsByContentId])

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows: Array<{
      piece: ContentPiece
      run: PipelineRunView | null
      loadError: string
    }> = []

    for (const piece of content) {
      const pieceView = viewsByContentId[piece.id]
      const loadError = errorsByContentId[piece.id] ?? ''
      const runs = pieceView?.runs ?? []

      if (runs.length === 0) {
        rows.push({ piece, run: null, loadError })
      } else {
        for (const run of runs) {
          rows.push({ piece, run, loadError })
        }
      }
    }

    return rows.filter(({ piece, run }) => {
      if (statusFilter !== 'all') {
        if (statusFilter === 'no_run' && run !== null) return false
        if (statusFilter === 'in_progress') {
          if (!run || !['in_progress', 'in_production'].includes(run.workflow_rollup_status)) return false
        }
        if (statusFilter === 'awaiting_approval') {
          if (!run || run.workflow_rollup_status !== 'awaiting_approval') return false
        }
        if (statusFilter === 'ready_to_publish') {
          if (!run || !run.can_publish || isRunPublished(run)) return false
        }
        if (statusFilter === 'published') {
          if (!run || !isRunPublished(run)) return false
        }
        if (statusFilter === 'failed') {
          if (!run || run.workflow_rollup_status !== 'failed') return false
        }
      }

      if (!q) return true
      const haystack = [
        piece.title,
        piece.content_type,
        piece.status,
        run ? `run #${run.production_run.run_number}` : '',
        run?.project?.name ?? '',
        run?.deliverable?.title ?? '',
        run?.vision_review?.name ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [content, errorsByContentId, search, statusFilter, viewsByContentId])

  const metaParts = ['Cross-module content production orchestration']
  if (lastUpdatedAt) {
    metaParts.push(`Updated ${formatTimestamp(lastUpdatedAt)}`)
  }
  if (isMockMode) {
    metaParts.push('Mock data mode')
  }

  return (
    <div className="page-stack">
      <PageHeader
        title="Pipeline"
        meta={metaParts.join(' · ')}
        actions={
          <>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={contentLoading || loadingPipelines}
              onClick={() => void handleRefresh()}
            >
              <RefreshCw size={14} className={contentLoading || loadingPipelines ? 'spin' : undefined} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onNavigate({ section: 'service', service: 'codeacademy', view: 'content' })}
            >
              <span>Manage Content</span>
            </button>
          </>
        }
      />

      {isMockMode ? (
        <div className="inline-notice" role="status">
          <span>
            Running in isolated mock mode. Pipeline links, runs, and publishing actions stay in
            memory and do not modify real backend records.
          </span>
        </div>
      ) : null}

      {contentError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{contentError}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryData}>
            Retry
          </button>
        </div>
      ) : null}

      {overviewError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{overviewError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loadingPipelines}
            onClick={() => void loadPipelines(content)}
          >
            Retry
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{actionError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setActionError('')}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="kpi-grid kpi-grid-4">
        <MetricCard
          label="Content pieces"
          value={metrics.contentCount}
          meta="Tracked in CodeAcademy"
          accent="codeacademy"
        />
        <MetricCard
          label="Production runs"
          value={metrics.runsCount}
          meta="Linked pipeline runs"
        />
        <MetricCard
          label="Ready to publish"
          value={metrics.readyCount}
          meta="All publish gates clear"
          accent="gamecut"
        />
        <MetricCard
          label="Published"
          value={metrics.publishedCount}
          meta="Completed delivery"
        />
      </div>

      <Panel
        title="Production pipeline"
        meta={`${filteredRows.length} ${filteredRows.length === 1 ? 'row' : 'rows'}`}
        flush
        action={
          <div className="toolbar-row pipeline-toolbar">
            <label className="search-input">
              <Search size={14} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search content, project, deliverable…"
                aria-label="Search pipeline"
              />
            </label>
            <div className="pipeline-filter-select">
              <CustomSelect
                id="pipeline-status-filter"
                ariaLabel="Filter by pipeline status"
                value={statusFilter}
                onChange={setStatusFilter}
                options={STATUS_FILTER_OPTIONS}
              />
            </div>
          </div>
        }
      >
        {contentLoading && content.length === 0 ? (
          <EmptyState
            title="Loading content pieces…"
            description="Fetching CodeAcademy records and linked production runs."
          />
        ) : contentError && content.length === 0 ? (
          <EmptyState
            title="Pipeline unavailable"
            description="Could not load CodeAcademy content pieces from the backend."
            action={
              <button type="button" className="btn btn-primary" onClick={onRetryData}>
                Retry
              </button>
            }
          />
        ) : content.length === 0 ? (
          <EmptyState
            title="No content pieces yet"
            description="Create a ContentPiece in CodeAcademy before initiating a production pipeline run."
            action={
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  onNavigate({ section: 'service', service: 'codeacademy', view: 'content' })
                }
              >
                Open CodeAcademy Content
              </button>
            }
          />
        ) : loadingPipelines && Object.keys(viewsByContentId).length === 0 ? (
          <EmptyState
            title="Loading pipeline runs…"
            description="Checking workflow instances, GameCut links, and Vision Review status."
          />
        ) : filteredRows.length === 0 ? (
          <EmptyState
            title="No matching pipeline rows"
            description="Adjust your search or status filter to view other content pieces and runs."
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearch('')
                  setStatusFilter('all')
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <div className="table-scroll">
            <table className="data-table pipeline-table">
              <thead>
                <tr>
                  <th>Content &amp; run</th>
                  <th>Workflow status</th>
                  <th>Progress</th>
                  <th>GameCut project</th>
                  <th>Primary deliverable</th>
                  <th>Vision Review</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map(({ piece, run, loadError }) => {
                  const statusInfo = formatRunRowStatus(run)
                  const progress = run ? computePipelineRunProgress(run) : null
                  const eligible = isContentPieceEligibleToInitiate(piece)
                  const isBusy = initiatingPieceId === piece.id
                  const rowKey = run ? `${piece.id}-run-${run.production_run.id}` : `${piece.id}-none`

                  return (
                    <tr key={rowKey}>
                      <td>
                        <div className="pipeline-cell-primary">
                          <strong>{piece.title}</strong>
                          <span className="pipeline-cell-meta">
                            {formatPipelineStatus(piece.content_type)}
                            {run ? ` · Run #${run.production_run.run_number}` : ` · ${formatPipelineStatus(piece.status)}`}
                          </span>
                          {loadError ? (
                            <span className="pipeline-inline-error">{loadError}</span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <span className={`run-status-badge ${statusInfo.className}`}>
                          {statusInfo.label}
                        </span>
                        {run && run.can_publish && !isRunPublished(run) ? (
                          <div className="pipeline-cell-meta pipeline-ready-hint">Ready to publish</div>
                        ) : null}
                      </td>
                      <td>
                        {progress && progress.total > 0 ? (
                          <div className="pipeline-progress-cell">
                            <div className="progress-track">
                              <div
                                className="progress-fill tone-accent"
                                style={{ width: `${progress.percent}%` }}
                              />
                            </div>
                            <span className="tabular pipeline-cell-meta">
                              {progress.completed}/{progress.total} · {progress.percent}%
                            </span>
                          </div>
                        ) : (
                          <span className="pipeline-cell-meta">—</span>
                        )}
                      </td>
                      <td>
                        {run?.project ? (
                          <div className="pipeline-cell-primary">
                            <span>{run.project.name}</span>
                            <span className="pipeline-cell-meta">
                              {formatPipelineStatus(run.project.status)}
                            </span>
                          </div>
                        ) : (
                          <span className="pipeline-cell-meta">Not linked</span>
                        )}
                      </td>
                      <td>
                        {run?.deliverable ? (
                          <div className="pipeline-cell-primary">
                            <span>{run.deliverable.title}</span>
                            <span className="pipeline-cell-meta">
                              {formatPipelineStatus(run.deliverable.deliverable_type)} ·{' '}
                              {run.deliverable.aspect_ratio} ·{' '}
                              {formatPipelineStatus(run.deliverable.lifecycle)}
                            </span>
                          </div>
                        ) : (
                          <span className="pipeline-cell-meta">—</span>
                        )}
                      </td>
                      <td>
                        {run?.vision_review ? (
                          <div className="pipeline-cell-primary">
                            <span
                              className={`run-status-badge ${getPipelineStatusClass(run.vision_review.lifecycle_status)}`}
                            >
                              {formatPipelineStatus(run.vision_review.lifecycle_status)}
                            </span>
                            <span className="pipeline-cell-meta">
                              {run.vision_review.pending_edit_count} pending edits
                            </span>
                          </div>
                        ) : (
                          <span className="pipeline-cell-meta">Not created</span>
                        )}
                      </td>
                      <td>
                        <div className="row-actions">
                          {run ? (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() =>
                                onNavigate({
                                  section: 'global',
                                  page: 'pipeline',
                                  runId: String(run.production_run.id),
                                })
                              }
                            >
                              Open run
                            </button>
                          ) : null}
                          {!run && eligible ? (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={initiatingPieceId !== null}
                              onClick={() => openInitiateModal(piece)}
                            >
                              <GitBranch size={13} />
                              <span>{isBusy ? 'Initiating…' : 'Initiate run'}</span>
                            </button>
                          ) : null}
                          {!run && !eligible ? (
                            <span className="pipeline-cell-meta">Archived</span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {initiateModal ? (
        <Modal
          title="Initiate production run"
          subtitle={`Creates a ProductionRun, workflow instance, GameCut project, primary deliverable, and PipelineLink for "${initiateModal.piece.title}".`}
          onClose={() => {
            if (initiatingPieceId === null) setInitiateModal(null)
          }}
        >
          {initiateModalError ? (
            <div className="inline-notice notice-error" role="alert">
              <span>{initiateModalError}</span>
            </div>
          ) : null}
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>GameCut project name</span>
              <input
                value={initiateModal.projectName}
                onChange={(event) =>
                  setInitiateModal({ ...initiateModal, projectName: event.target.value })
                }
                placeholder={initiateModal.piece.title}
              />
            </label>
            <label className="form-field form-span-2">
              <span>Primary deliverable title</span>
              <input
                value={initiateModal.deliverableTitle}
                onChange={(event) =>
                  setInitiateModal({ ...initiateModal, deliverableTitle: event.target.value })
                }
                placeholder={initiateModal.piece.title}
              />
            </label>
            <label className="form-field">
              <span>Target publish time (optional)</span>
              <input
                type="datetime-local"
                value={initiateModal.targetPublishAt}
                onChange={(event) =>
                  setInitiateModal({ ...initiateModal, targetPublishAt: event.target.value })
                }
              />
            </label>
            <label className="form-field">
              <span>Timezone</span>
              <input
                value={initiateModal.timezone}
                onChange={(event) =>
                  setInitiateModal({ ...initiateModal, timezone: event.target.value })
                }
                placeholder="UTC"
              />
            </label>
            <label className="form-field">
              <span>Calendar start (optional)</span>
              <input
                type="datetime-local"
                value={initiateModal.scheduleStartAt}
                onChange={(event) =>
                  setInitiateModal({ ...initiateModal, scheduleStartAt: event.target.value })
                }
              />
            </label>
            <label className="form-field">
              <span>Calendar end (optional)</span>
              <input
                type="datetime-local"
                value={initiateModal.scheduleEndAt}
                onChange={(event) =>
                  setInitiateModal({ ...initiateModal, scheduleEndAt: event.target.value })
                }
              />
            </label>
            <label className="form-field form-span-2">
              <span>Notes (optional)</span>
              <textarea
                rows={2}
                value={initiateModal.notes}
                onChange={(event) =>
                  setInitiateModal({ ...initiateModal, notes: event.target.value })
                }
                placeholder="Production context or run goals"
              />
            </label>
          </div>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={initiatingPieceId !== null}
              onClick={() => setInitiateModal(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={initiatingPieceId !== null}
              onClick={() => void handleConfirmInitiate()}
            >
              {initiatingPieceId !== null ? 'Initiating…' : 'Initiate production'}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

function PipelineRunDetailView({
  rawRunId,
  isMockMode,
  onBack,
  onNavigate,
  onRefreshWorkspace,
}: {
  rawRunId: string
  isMockMode: boolean
  onBack: () => void
  onNavigate: (next: RouteState) => void
  onRefreshWorkspace: () => Promise<void>
}) {
  const numericRunId = useMemo(() => {
    if (!/^\d+$/.test(rawRunId.trim())) return null
    const parsed = Number(rawRunId.trim())
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }, [rawRunId])

  const [runView, setRunView] = useState<PipelineRunView | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [updatingStageId, setUpdatingStageId] = useState<number | null>(null)

  const [reviewModalOpen, setReviewModalOpen] = useState(false)
  const [reviewName, setReviewName] = useState('')
  const [reviewInstructions, setReviewInstructions] = useState('')
  const [reviewAiEnabled, setReviewAiEnabled] = useState(false)
  const [creatingReview, setCreatingReview] = useState(false)
  const [reviewModalError, setReviewModalError] = useState('')

  const [publishModalOpen, setPublishModalOpen] = useState(false)
  const [publishUrl, setPublishUrl] = useState('')
  const [publishVideoId, setPublishVideoId] = useState('')
  const [publishAt, setPublishAt] = useState('')
  const [publishNotes, setPublishNotes] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [publishModalError, setPublishModalError] = useState('')

  const fetchSeqRef = useRef(0)

  const loadRun = useCallback(async (id: number) => {
    const seq = fetchSeqRef.current + 1
    fetchSeqRef.current = seq
    setLoading(true)
    setLoadError('')
    try {
      const data = await pipelineApi.getRun(id)
      if (seq !== fetchSeqRef.current) return
      setRunView(data)
    } catch (err) {
      if (seq !== fetchSeqRef.current) return
      setLoadError(err instanceof Error ? err.message : 'Could not load production run.')
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (numericRunId === null) {
      setRunView(null)
      setLoadError(`Invalid production run ID "${rawRunId}".`)
      setLoading(false)
      return
    }
    void loadRun(numericRunId)
  }, [numericRunId, rawRunId, loadRun])

  const handleStageTransition = async (
    stage: BackendWorkflowStageInstance,
    targetStatus: CodeAcademyStageStatus,
  ) => {
    if (!runView || updatingStageId !== null) return
    setUpdatingStageId(stage.id)
    setActionError('')
    try {
      const updated = await pipelineApi.updateStage(runView.production_run.id, stage.id, {
        status: targetStatus,
        actor_type: 'human',
        actor_name: 'Local user',
      })
      setRunView(updated)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Stage transition failed.')
    } finally {
      setUpdatingStageId(null)
    }
  }

  const openVisionReviewModal = () => {
    if (!runView) return
    setReviewModalError('')
    setReviewName(`${runView.content_piece.title} — Review`)
    setReviewInstructions('')
    setReviewAiEnabled(false)
    setReviewModalOpen(true)
  }

  const handleCreateVisionReview = async () => {
    if (!runView || creatingReview) return
    setCreatingReview(true)
    setReviewModalError('')
    setActionError('')
    try {
      const updated = await pipelineApi.createVisionReview(runView.production_run.id, {
        name: reviewName,
        instructions: reviewInstructions,
        ai_review_enabled: reviewAiEnabled,
        actor_type: 'human',
        actor_name: 'Local user',
      })
      setRunView(updated)
      setReviewModalOpen(false)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create Vision Review.'
      setReviewModalError(message)
      setActionError(message)
    } finally {
      setCreatingReview(false)
    }
  }

  const openPublishModal = () => {
    setPublishModalError('')
    setPublishUrl('')
    setPublishVideoId('')
    setPublishAt('')
    setPublishNotes('')
    setPublishModalOpen(true)
  }

  const handleConfirmPublish = async () => {
    if (!runView || publishing) return
    let validatedUrl: string
    let normalizedPublishedAt: string | null
    try {
      validatedUrl = validateExternalPublishUrl(publishUrl)
      if (!publishVideoId.trim()) {
        throw new Error('External video ID is required.')
      }
      normalizedPublishedAt = toIsoUtcOrNull(publishAt)
    } catch (err) {
      setPublishModalError(err instanceof Error ? err.message : 'Invalid publish details.')
      return
    }

    setPublishing(true)
    setPublishModalError('')
    setActionError('')
    try {
      const updated = await pipelineApi.publishRun(runView.production_run.id, {
        external_url: validatedUrl,
        external_video_id: publishVideoId.trim(),
        published_at: normalizedPublishedAt,
        deliverable_id: runView.deliverable?.id ?? null,
        notes: publishNotes,
        actor_type: 'human',
        actor_name: 'Local user',
      })
      setRunView(updated)
      setPublishModalOpen(false)
      void onRefreshWorkspace()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Publishing failed.'
      setPublishModalError(message)
      setActionError(message)
    } finally {
      setPublishing(false)
    }
  }

  if (loading && !runView) {
    return (
      <div className="page-stack">
        <PageHeader
          title="Production run"
          meta="Loading pipeline projection…"
          actions={
            <button type="button" className="btn btn-secondary" onClick={onBack}>
              <ArrowLeft size={14} />
              <span>Back to Pipeline</span>
            </button>
          }
        />
        <Panel>
          <EmptyState
            title="Loading production run…"
            description="Fetching workflow stages, GameCut project, Vision Review, and Calendar events."
          />
        </Panel>
      </div>
    )
  }

  if (loadError && !runView) {
    return (
      <div className="page-stack">
        <PageHeader
          title="Production run"
          meta="Unable to load run"
          actions={
            <button type="button" className="btn btn-secondary" onClick={onBack}>
              <ArrowLeft size={14} />
              <span>Back to Pipeline</span>
            </button>
          }
        />
        <Panel>
          <EmptyState
            title="Could not load production run"
            description={loadError}
            action={
              numericRunId !== null ? (
                <button type="button" className="btn btn-primary" onClick={() => void loadRun(numericRunId)}>
                  Retry
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={onBack}>
                  Back to Pipeline
                </button>
              )
            }
          />
        </Panel>
      </div>
    )
  }

  if (!runView) return null

  const progress = computePipelineRunProgress(runView)
  const published = isRunPublished(runView)
  const sortedStages = [...(runView.workflow?.stage_instances ?? [])].sort(
    (a, b) => a.position - b.position,
  )
  const recordingCount = runView.project?.recordings?.length ?? 0

  return (
    <div className="page-stack">
      <PageHeader
        title={`${runView.content_piece.title} · Run #${runView.production_run.run_number}`}
        meta={`Run status: ${formatPipelineStatus(runView.production_run.status)} · Workflow: ${formatPipelineStatus(runView.workflow_rollup_status)}${isMockMode ? ' · Mock data mode' : ''}`}
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={onBack}>
              <ArrowLeft size={14} />
              <span>Pipeline</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={loading}
              onClick={() => void loadRun(runView.production_run.id)}
            >
              <RefreshCw size={14} className={loading ? 'spin' : undefined} />
              <span>Refresh</span>
            </button>
            {runView.can_publish && !published ? (
              <button type="button" className="btn btn-primary" onClick={openPublishModal}>
                <Rocket size={14} />
                <span>Mark Published</span>
              </button>
            ) : null}
          </>
        }
      />

      {loadError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{loadError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadRun(runView.production_run.id)}
          >
            Retry
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{actionError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setActionError('')}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="kpi-grid kpi-grid-4">
        <MetricCard
          label="Run status"
          value={formatPipelineStatus(runView.production_run.status)}
          meta={`Content status: ${formatPipelineStatus(runView.content_piece.status)}`}
          accent="codeacademy"
        />
        <MetricCard
          label="Workflow progress"
          value={`${progress.percent}%`}
          meta={`${progress.completed} of ${progress.total} stages completed`}
        />
        <MetricCard
          label="Vision Review"
          value={
            runView.vision_review
              ? formatPipelineStatus(runView.vision_review.lifecycle_status)
              : 'Not linked'
          }
          meta={
            runView.vision_review
              ? `${runView.vision_review.pending_edit_count} pending edits`
              : `${recordingCount} project ${recordingCount === 1 ? 'recording' : 'recordings'}`
          }
          accent="gamecut"
        />
        <MetricCard
          label="Publishing"
          value={published ? 'Published' : runView.can_publish ? 'Ready' : 'Blocked'}
          meta={
            published
              ? runView.deliverable?.external_video_id ?? 'Recorded'
              : `${runView.publish_blockers.length} ${runView.publish_blockers.length === 1 ? 'blocker' : 'blockers'}`
          }
        />
      </div>

      <Panel
        title="Workflow stages"
        meta={
          runView.workflow
            ? `${runView.workflow.template_name} (v${runView.workflow.template_version}) · ${progress.completed}/${progress.total} completed`
            : 'No workflow instance linked'
        }
      >
        {sortedStages.length === 0 ? (
          <EmptyState
            title="No workflow stages available"
            description="This production run does not have an attached workflow instance yet."
          />
        ) : (
          <div className="pipeline-stage-list">
            {sortedStages.map((stage) => {
              const actions = getPipelineStageActions(stage)
              const incompletePrereqs = getPipelineIncompletePrerequisites(stage, sortedStages)
              const isStageBusy = updatingStageId === stage.id
              return (
                <article
                  key={stage.id}
                  className={`pipeline-stage-row pipeline-stage-${stage.status}`}
                >
                  <div className="pipeline-stage-main">
                    <div className="pipeline-stage-header">
                      <span className="pipeline-stage-pos tabular">#{stage.position}</span>
                      <strong className="pipeline-stage-title">{stage.name}</strong>
                      <span className={`run-status-badge ${getPipelineStatusClass(stage.status)}`}>
                        {getStageStatusLabel(stage.status)}
                      </span>
                      <span className="pipeline-stage-tag">{stage.stage_key}</span>
                      {stage.requires_approval ? (
                        <span className="pipeline-stage-tag pipeline-tag-approval">
                          Requires approval
                        </span>
                      ) : null}
                      {!stage.is_required ? (
                        <span className="pipeline-stage-tag">Optional</span>
                      ) : null}
                    </div>
                    {stage.description ? (
                      <p className="pipeline-stage-desc">{stage.description}</p>
                    ) : null}
                    <div className="pipeline-stage-meta">
                      <span>Execution: {formatPipelineStatus(stage.execution_type)}</span>
                      {stage.completion_criteria ? (
                        <span>Criteria: {stage.completion_criteria}</span>
                      ) : null}
                    </div>
                    {incompletePrereqs.length > 0 && stage.status !== 'completed' && stage.status !== 'skipped' ? (
                      <p className="pipeline-stage-prereq">
                        Waiting on prerequisites: {incompletePrereqs.map((p) => p.name).join(', ')}
                      </p>
                    ) : null}
                    {stage.notes ? (
                      <p className="pipeline-stage-notes">Notes: {stage.notes}</p>
                    ) : null}
                  </div>
                  <div className="pipeline-stage-actions">
                    {actions.length === 0 ? (
                      <span className="pipeline-cell-meta">Terminal</span>
                    ) : (
                      actions.map((action) => (
                        <button
                          key={`${stage.id}-${action.action}`}
                          type="button"
                          className={getStageActionButtonClass(action.targetStatus)}
                          disabled={updatingStageId !== null}
                          onClick={() => void handleStageTransition(stage, action.targetStatus)}
                        >
                          {isStageBusy ? 'Updating…' : action.label}
                        </button>
                      ))
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </Panel>

      <div className="two-col-grid">
        <Panel
          title="Content piece & run"
          meta={`Content ID #${runView.content_piece.id} · Run ID #${runView.production_run.id}`}
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onNavigate({ section: 'service', service: 'codeacademy', view: 'content' })
              }
            >
              Open CodeAcademy
            </button>
          }
        >
          <dl className="pipeline-kv-list">
            <div>
              <dt>Title</dt>
              <dd>{runView.content_piece.title}</dd>
            </div>
            <div>
              <dt>Type</dt>
              <dd>{formatPipelineStatus(runView.content_piece.content_type)}</dd>
            </div>
            <div>
              <dt>Content status</dt>
              <dd>
                <span className={`run-status-badge ${getPipelineStatusClass(runView.content_piece.status)}`}>
                  {formatPipelineStatus(runView.content_piece.status)}
                </span>
              </dd>
            </div>
            <div>
              <dt>Run started</dt>
              <dd>{formatTimestamp(runView.production_run.started_at)}</dd>
            </div>
            <div>
              <dt>Run completed</dt>
              <dd>{formatTimestamp(runView.production_run.completed_at)}</dd>
            </div>
            {runView.production_run.notes ? (
              <div>
                <dt>Run notes</dt>
                <dd>{runView.production_run.notes}</dd>
              </div>
            ) : null}
          </dl>
        </Panel>

        <Panel
          title="GameCut project & deliverable"
          meta={runView.project ? `Project ID #${runView.project.id}` : 'Unlinked'}
          action={
            runView.project ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  onNavigate({
                    section: 'service',
                    service: 'gamecut',
                    view: 'projects',
                    projectId: String(runView.project?.id),
                    deliverableId: runView.deliverable ? String(runView.deliverable.id) : undefined,
                  })
                }
              >
                <FolderKanban size={13} />
                <span>Open in GameCut</span>
              </button>
            ) : null
          }
        >
          {runView.project ? (
            <dl className="pipeline-kv-list">
              <div>
                <dt>Project</dt>
                <dd>{runView.project.name}</dd>
              </div>
              <div>
                <dt>Project status</dt>
                <dd>
                  <span className={`run-status-badge ${getPipelineStatusClass(runView.project.status)}`}>
                    {formatPipelineStatus(runView.project.status)}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Attached recordings</dt>
                <dd className="tabular">{recordingCount}</dd>
              </div>
              {runView.deliverable ? (
                <>
                  <div>
                    <dt>Primary deliverable</dt>
                    <dd>{runView.deliverable.title}</dd>
                  </div>
                  <div>
                    <dt>Format</dt>
                    <dd>
                      {formatPipelineStatus(runView.deliverable.deliverable_type)} ·{' '}
                      {runView.deliverable.aspect_ratio}
                    </dd>
                  </div>
                  <div>
                    <dt>Lifecycle</dt>
                    <dd>
                      <span
                        className={`run-status-badge ${getPipelineStatusClass(runView.deliverable.lifecycle)}`}
                      >
                        {formatPipelineStatus(runView.deliverable.lifecycle)}
                      </span>
                    </dd>
                  </div>
                </>
              ) : null}
            </dl>
          ) : (
            <EmptyState
              title="No GameCut project linked"
              description="This run does not have a linked GameCut project record."
            />
          )}
        </Panel>

        <Panel
          title="Vision Review"
          meta={
            runView.vision_review
              ? `Review ID #${runView.vision_review.id}`
              : 'No review linked yet'
          }
          action={
            runView.vision_review ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  onNavigate({
                    section: 'service',
                    service: 'gamecut',
                    view: 'vision-review',
                    reviewId: String(runView.vision_review?.id),
                  })
                }
              >
                <Eye size={13} />
                <span>Open Review</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={creatingReview}
                onClick={openVisionReviewModal}
              >
                <Play size={13} />
                <span>Create Vision Review</span>
              </button>
            )
          }
        >
          {runView.vision_review ? (
            <dl className="pipeline-kv-list">
              <div>
                <dt>Name</dt>
                <dd>{runView.vision_review.name}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <span
                    className={`run-status-badge ${getPipelineStatusClass(runView.vision_review.lifecycle_status)}`}
                  >
                    {formatPipelineStatus(runView.vision_review.lifecycle_status)}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Pending edits</dt>
                <dd className="tabular">{runView.vision_review.pending_edit_count}</dd>
              </div>
              <div>
                <dt>Approved / Total edits</dt>
                <dd className="tabular">
                  {runView.vision_review.approved_edit_count} / {runView.vision_review.proposed_edit_count}
                  {' · '}
                  {Math.round(runView.vision_review.approval_progress_pct)}%
                </dd>
              </div>
              <div>
                <dt>Recordings</dt>
                <dd className="tabular">{runView.vision_review.recording_count}</dd>
              </div>
            </dl>
          ) : (
            <div className="pipeline-empty-inline">
              <p className="pipeline-stage-desc">
                Link a Vision Review to inspect footage and approve edits before publishing.
              </p>
              {recordingCount === 0 ? (
                <div className="inline-notice" role="status">
                  <AlertTriangle size={14} />
                  <span>
                    The linked GameCut project currently has 0 attached recordings. Attach at least
                    one recording in GameCut Projects before creating a Vision Review.
                  </span>
                </div>
              ) : null}
            </div>
          )}
        </Panel>

        <Panel
          title="Linked calendar events"
          meta={`${runView.calendar_events.length} ${runView.calendar_events.length === 1 ? 'event' : 'events'}`}
          action={
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onNavigate({ section: 'global', page: 'calendar' })}
            >
              <CalendarIcon size={13} />
              <span>Open Calendar</span>
            </button>
          }
        >
          {runView.calendar_events.length === 0 ? (
            <EmptyState
              title="No calendar events linked"
              description="Schedule dates during initiation or from the workspace Calendar."
            />
          ) : (
            <div className="pipeline-event-list">
              {runView.calendar_events.map((event) => (
                <div key={event.id} className="pipeline-event-item">
                  <div className="pipeline-event-head">
                    <strong>{event.title}</strong>
                    <span className={`run-status-badge ${getPipelineStatusClass(event.status)}`}>
                      {formatPipelineStatus(event.status)}
                    </span>
                  </div>
                  <div className="pipeline-cell-meta">
                    {formatPipelineStatus(event.event_type)} · {formatTimestamp(event.start_at)}
                    {event.end_at ? ` – ${formatTimestamp(event.end_at)}` : ''}
                  </div>
                  {isSafeExternalLink(event.external_url) ? (
                    <a
                      href={event.external_url ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pipeline-external-link"
                    >
                      <span>Open link</span>
                      <ExternalLink size={12} />
                    </a>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title="Publishing"
        meta={published ? 'Completed' : runView.can_publish ? 'All gates clear' : 'Blocked'}
        action={
          !published ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!runView.can_publish || publishing}
              onClick={openPublishModal}
            >
              <Rocket size={14} />
              <span>Mark Published</span>
            </button>
          ) : null
        }
      >
        {published ? (
          <div className="pipeline-published-box">
            <div className="pipeline-published-head">
              <CheckCircle2 size={18} />
              <strong>Production run published</strong>
            </div>
            <dl className="pipeline-kv-list">
              <div>
                <dt>Published at</dt>
                <dd>{formatTimestamp(runView.deliverable?.published_at)}</dd>
              </div>
              <div>
                <dt>External video ID</dt>
                <dd className="pipeline-mono">{runView.deliverable?.external_video_id ?? '—'}</dd>
              </div>
              <div>
                <dt>Published URL</dt>
                <dd>
                  {isSafeExternalLink(runView.deliverable?.external_url) ? (
                    <a
                      href={runView.deliverable?.external_url ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pipeline-external-link"
                    >
                      <span>{runView.deliverable?.external_url}</span>
                      <ExternalLink size={12} />
                    </a>
                  ) : (
                    runView.deliverable?.external_url ?? '—'
                  )}
                </dd>
              </div>
            </dl>
          </div>
        ) : runView.can_publish ? (
          <p className="pipeline-stage-desc">
            All backend publishing prerequisites are satisfied. Record the published URL and
            external video ID to finalize the deliverable, content piece, workflow, and linked
            calendar events.
          </p>
        ) : (
          <div className="pipeline-blockers">
            <p className="pipeline-stage-desc">
              Resolve the following blockers before publishing this production run:
            </p>
            <ul className="pipeline-blocker-list">
              {runView.publish_blockers.map((blocker) => (
                <li key={blocker}>
                  <AlertTriangle size={14} />
                  <span>{blocker}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>

      {runView.deliverable ? (
        <YouTubeUploadsStatusPanel
          deliverableId={runView.deliverable.id}
          projectId={runView.project?.id ?? null}
          defaultTitle={runView.deliverable.title}
          defaultDescription={runView.project?.description ?? ''}
          isMockMode={isMockMode}
          onUploadChanged={() => {
            void loadRun(runView.production_run.id)
            void onRefreshWorkspace()
          }}
        />
      ) : null}

      {reviewModalOpen ? (
        <Modal
          title="Create Vision Review"
          subtitle="Creates a Vision Review linked to the project's attached recordings and primary deliverable."
          onClose={() => {
            if (!creatingReview) setReviewModalOpen(false)
          }}
        >
          {reviewModalError ? (
            <div className="inline-notice notice-error" role="alert">
              <span>{reviewModalError}</span>
            </div>
          ) : null}
          {recordingCount === 0 ? (
            <div className="inline-notice" role="status">
              <AlertTriangle size={14} />
              <span>
                This project has 0 attached recordings. The backend will reject creation with a
                validation error until recordings are attached in GameCut Projects.
              </span>
            </div>
          ) : null}
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>Review name</span>
              <input
                value={reviewName}
                onChange={(event) => setReviewName(event.target.value)}
                placeholder="Review name"
              />
            </label>
            <label className="form-field form-span-2">
              <span>Instructions (optional)</span>
              <textarea
                rows={3}
                value={reviewInstructions}
                onChange={(event) => setReviewInstructions(event.target.value)}
                placeholder="Guidance for manual or future automated review"
              />
            </label>
            <label className="gc-checkbox-row form-span-2">
              <input
                type="checkbox"
                checked={reviewAiEnabled}
                onChange={(event) => setReviewAiEnabled(event.target.checked)}
              />
              <span>Queue for AI review when local model is available</span>
            </label>
          </div>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={creatingReview}
              onClick={() => setReviewModalOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={creatingReview}
              onClick={() => void handleCreateVisionReview()}
            >
              {creatingReview ? 'Creating…' : 'Create Vision Review'}
            </button>
          </div>
        </Modal>
      ) : null}

      {publishModalOpen ? (
        <Modal
          title="Mark production run published"
          subtitle="Records the published destination URL and video ID on the backend."
          onClose={() => {
            if (!publishing) setPublishModalOpen(false)
          }}
        >
          {publishModalError ? (
            <div className="inline-notice notice-error" role="alert">
              <span>{publishModalError}</span>
            </div>
          ) : null}
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>Published URL</span>
              <input
                type="url"
                value={publishUrl}
                onChange={(event) => setPublishUrl(event.target.value)}
                placeholder="https://youtube.com/watch?v=..."
              />
            </label>
            <label className="form-field">
              <span>External video ID</span>
              <input
                value={publishVideoId}
                onChange={(event) => setPublishVideoId(event.target.value)}
                placeholder="e.g. dQw4w9WgXcQ"
              />
            </label>
            <label className="form-field">
              <span>Published at (optional)</span>
              <input
                type="datetime-local"
                value={publishAt}
                onChange={(event) => setPublishAt(event.target.value)}
              />
            </label>
            <label className="form-field form-span-2">
              <span>Notes (optional)</span>
              <textarea
                rows={2}
                value={publishNotes}
                onChange={(event) => setPublishNotes(event.target.value)}
                placeholder="Optional release note"
              />
            </label>
          </div>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={publishing}
              onClick={() => setPublishModalOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!publishUrl.trim() || !publishVideoId.trim() || publishing}
              onClick={() => void handleConfirmPublish()}
            >
              {publishing ? 'Publishing…' : 'Confirm Published'}
            </button>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
