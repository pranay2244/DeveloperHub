import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  CheckCircle2,
  Eye,
  Film,
  FileJson,
  HardDrive,
  History,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Replace,
  Search,
  Trash2,
  Upload,
  Video,
} from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect, SearchableSelect } from '../components/ui/SelectControls'
import { buildGameSelectOptions } from '../components/ui/selectUtils'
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
  StorageVolumeHealth,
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
import { RecordingIngestModal, type RecordingIngestSource } from './gamecut/RecordingIngestModal'
import {
  RecordingRelinkReplaceModal,
  type RelinkReplaceMode,
} from './gamecut/RecordingRelinkReplaceModal'
import { SourceLocationsPanel } from './gamecut/SourceLocationsPanel'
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
  storageHealth,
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
  storageHealth?: StorageVolumeHealth[]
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
  const [ingestModal, setIngestModal] = useState<{ open: boolean; source: RecordingIngestSource }>({
    open: false,
    source: 'device',
  })
  const [sourceLocationsOpen, setSourceLocationsOpen] = useState(false)
  const [rowRelinkTarget, setRowRelinkTarget] = useState<{
    recording: Recording
    mode: RelinkReplaceMode
  } | null>(null)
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
  const [recordingsFeedback, setRecordingsFeedback] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const [selectedRecordingIds, setSelectedRecordingIds] = useState<Set<number>>(() => new Set())
  const [bulkCompleting, setBulkCompleting] = useState(false)
  const [refreshingMetadata, setRefreshingMetadata] = useState(false)
  const [editGameTargets, setEditGameTargets] = useState<Recording[] | null>(null)
  const [editGameValue, setEditGameValue] = useState('')
  const [savingEditGame, setSavingEditGame] = useState(false)
  const [editGameError, setEditGameError] = useState('')
  const [recordingsToDelete, setRecordingsToDelete] = useState<Recording[] | null>(null)
  const [deletingRecording, setDeletingRecording] = useState(false)
  const [recordingDeleteError, setRecordingDeleteError] = useState('')
  const bgPollTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (bgPollTimerRef.current !== null) {
        window.clearTimeout(bgPollTimerRef.current)
        bgPollTimerRef.current = null
      }
    }
  }, [])

  const scheduleBackgroundVerifyPoll = useCallback(
    (recordingIds: number[]) => {
      if (bgPollTimerRef.current !== null) {
        window.clearTimeout(bgPollTimerRef.current)
        bgPollTimerRef.current = null
      }
      const uniqueIds = Array.from(new Set(recordingIds))
      if (uniqueIds.length === 0) return
      let pending = uniqueIds
      const pollOnce = async () => {
        const nextPending: number[] = []
        for (const recId of pending) {
          try {
            const st = await gameCutApi.getRecordingFingerprintStatus(recId)
            if (st.fingerprint_status === 'pending' || st.fingerprint_status === 'in_progress') {
              nextPending.push(recId)
            }
          } catch {
            // Stop polling this item if it was deleted or unreachable.
          }
        }
        // Refresh each tick so fast ffprobe metadata (codec/resolution/duration) shows up before large SHA-256 hashes finish.
        await refreshRecordings()
        pending = nextPending
        if (pending.length > 0) {
          bgPollTimerRef.current = window.setTimeout(() => void pollOnce(), 1500)
        } else {
          bgPollTimerRef.current = null
        }
      }
      bgPollTimerRef.current = window.setTimeout(() => void pollOnce(), 1000)
    },
    [refreshRecordings],
  )

  const handleIngestSuccess = useCallback(
    async (pendingFingerprintIds?: number[]) => {
      await refreshRecordings()
      if (view !== 'recordings') {
        onNavigate({ section: 'service', service: 'gamecut', view: 'recordings' })
      }
      const count = pendingFingerprintIds?.length ?? 0
      if (count > 0) {
        setRecordingsFeedback({
          kind: 'success',
          text: `Added ${count} ${count === 1 ? 'recording' : 'recordings'} — verifying and populating metadata in the background.`,
        })
        scheduleBackgroundVerifyPoll(pendingFingerprintIds!)
      }
    },
    [onNavigate, refreshRecordings, scheduleBackgroundVerifyPoll, view],
  )

  const handleSaveEditGame = async () => {
    if (!editGameTargets || editGameTargets.length === 0) return
    const nextGameId = editGameValue ? Number(editGameValue) : null
    if (nextGameId !== null && !Number.isFinite(nextGameId)) return
    setSavingEditGame(true)
    setEditGameError('')
    try {
      const failed: string[] = []
      let updatedCount = 0
      for (const rec of editGameTargets) {
        try {
          await gameCutApi.updateRecording(rec.id, { game_id: nextGameId })
          updatedCount += 1
        } catch (err) {
          failed.push(err instanceof Error ? err.message : String(err))
        }
      }
      await refreshRecordings()
      if (failed.length > 0) {
        setEditGameError(`Updated ${updatedCount}; ${failed.length} failed (${failed[0]}).`)
      } else {
        const gameLabel =
          nextGameId !== null
            ? gameTitleById.get(nextGameId) ?? `Game #${nextGameId}`
            : 'No game'
        setEditGameTargets(null)
        setRecordingsFeedback({
          kind: 'success',
          text: `Updated game to "${gameLabel}" for ${updatedCount} ${updatedCount === 1 ? 'recording' : 'recordings'}.`,
        })
      }
    } finally {
      setSavingEditGame(false)
    }
  }
  const [recordingFilter, setRecordingFilter] = useState<
    | 'all_active'
    | 'unverified'
    | 'processing'
    | 'attention'
    | 'missing'
    | 'disconnected'
    | 'changed'
  >('all_active')
  const [recordingSort, setRecordingSort] = useState<{
    key: 'filename' | 'game' | 'duration' | 'resolution' | 'codec' | 'size' | 'modified' | 'availability'
    dir: 'asc' | 'desc'
  } | null>(null)
  const [recordingGameFilter, setRecordingGameFilter] = useState<string>('')
  const [recordingSearch, setRecordingSearch] = useState<string>('')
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
    const activeRecordings = recordings.filter(
      (rec) => (rec.workflow_status ?? 'active') === 'active' && rec.review_status !== 'archived',
    )
    const query = recordingSearch.trim().toLowerCase()
    const visibleRecordings = activeRecordings
      .filter((rec) => {
        if (recordingFilter === 'unverified' && rec.availability !== 'unverified') return false
        if (
          recordingFilter === 'processing' &&
          rec.availability !== 'pending_ingest' &&
          rec.fingerprint_status !== 'in_progress' &&
          rec.fingerprint_status !== 'pending'
        ) {
          return false
        }
        if (
          recordingFilter === 'attention' &&
          rec.availability !== 'missing' &&
          rec.availability !== 'offline' &&
          rec.availability !== 'disconnected' &&
          rec.availability !== 'changed'
        ) {
          return false
        }
        if (recordingFilter === 'missing' && rec.availability !== 'missing') return false
        if (recordingFilter === 'disconnected' && rec.availability !== 'disconnected') return false
        if (recordingFilter === 'changed' && rec.availability !== 'changed') return false
        if (recordingGameFilter && String(rec.game_id ?? '') !== recordingGameFilter) return false
        if (query) {
          const gameTitle =
            rec.game_id != null ? gameTitleById.get(rec.game_id) ?? rec.game_title ?? '' : ''
          const haystack = [
            rec.filename,
            rec.original_filename ?? '',
            rec.storage_volume_name ?? '',
            gameTitle,
            ...(rec.associated_project_names ?? []),
          ]
            .join(' ')
            .toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      })
      .sort((a, b) => {
        if (recordingSort) {
          const mul = recordingSort.dir === 'asc' ? 1 : -1
          let cmp = 0
          switch (recordingSort.key) {
            case 'filename':
              cmp = a.filename.localeCompare(b.filename, undefined, {
                numeric: true,
                sensitivity: 'base',
              })
              break
            case 'game': {
              const aGame =
                a.game_id != null ? gameTitleById.get(a.game_id) ?? a.game_title ?? '' : a.game_title ?? ''
              const bGame =
                b.game_id != null ? gameTitleById.get(b.game_id) ?? b.game_title ?? '' : b.game_title ?? ''
              cmp = aGame.localeCompare(bGame, undefined, { numeric: true, sensitivity: 'base' })
              break
            }
            case 'duration':
              cmp = (a.duration_seconds ?? 0) - (b.duration_seconds ?? 0)
              break
            case 'resolution': {
              const aPx = (a.video?.width ?? 0) * (a.video?.height ?? 0)
              const bPx = (b.video?.width ?? 0) * (b.video?.height ?? 0)
              cmp = aPx - bPx
              break
            }
            case 'codec':
              cmp = (a.video?.codec ?? '').localeCompare(b.video?.codec ?? '', undefined, {
                sensitivity: 'base',
              })
              break
            case 'size':
              cmp = (a.file_size_bytes ?? 0) - (b.file_size_bytes ?? 0)
              break
            case 'modified': {
              const aTime = Date.parse(a.source_modified_at ?? a.updated_at ?? a.created_at ?? '') || 0
              const bTime = Date.parse(b.source_modified_at ?? b.updated_at ?? b.created_at ?? '') || 0
              cmp = aTime - bTime
              break
            }
            case 'availability':
              cmp = (a.availability ?? '').localeCompare(b.availability ?? '', undefined, {
                sensitivity: 'base',
              })
              break
          }
          if (cmp !== 0) return cmp * mul
        }
        const aCreated = Date.parse(a.created_at ?? '') || 0
        const bCreated = Date.parse(b.created_at ?? '') || 0
        return bCreated - aCreated || b.id - a.id
      })
    const toggleRecordingSort = (
      key: 'filename' | 'game' | 'duration' | 'resolution' | 'codec' | 'size' | 'modified' | 'availability',
    ) => {
      const defaultDir: 'asc' | 'desc' =
        key === 'duration' || key === 'resolution' || key === 'size' || key === 'modified'
          ? 'desc'
          : 'asc'
      setRecordingSort((prev) => {
        if (!prev || prev.key !== key) return { key, dir: defaultDir }
        return { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      })
    }
    const renderSortHeader = (
      key: 'filename' | 'game' | 'duration' | 'resolution' | 'codec' | 'size' | 'modified' | 'availability',
      label: string,
      alignRight = false,
    ) => {
      const active = recordingSort?.key === key
      const ariaSort = active
        ? recordingSort.dir === 'asc'
          ? 'ascending'
          : 'descending'
        : 'none'
      return (
        <th className={alignRight ? 'num' : undefined} aria-sort={ariaSort}>
          <button
            type="button"
            onClick={() => toggleRecordingSort(key)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              background: 'transparent',
              border: 'none',
              padding: 0,
              color: active ? 'var(--text)' : 'inherit',
              font: 'inherit',
              fontWeight: 'inherit',
              textTransform: 'inherit',
              letterSpacing: 'inherit',
              cursor: 'pointer',
              justifyContent: alignRight ? 'flex-end' : 'flex-start',
            }}
            title={`Sort by ${label}`}
          >
            <span>{label}</span>
            {active ? (
              recordingSort.dir === 'asc' ? (
                <ArrowUp size={12} aria-hidden="true" />
              ) : (
                <ArrowDown size={12} aria-hidden="true" />
              )
            ) : (
              <ArrowUpDown size={11} aria-hidden="true" style={{ opacity: 0.45 }} />
            )}
          </button>
        </th>
      )
    }
    const activeHdrCount = activeRecordings.filter((rec) => Boolean(rec.hdr?.type)).length
    const unverifiedCount = activeRecordings.filter(
      (rec) => rec.availability === 'unverified',
    ).length
    const processingCount = activeRecordings.filter(
      (rec) =>
        rec.availability === 'pending_ingest' ||
        rec.fingerprint_status === 'in_progress' ||
        rec.fingerprint_status === 'pending',
    ).length
    const missingCount = activeRecordings.filter((rec) => rec.availability === 'missing').length
    const disconnectedCount = activeRecordings.filter(
      (rec) => rec.availability === 'disconnected',
    ).length
    const changedCount = activeRecordings.filter((rec) => rec.availability === 'changed').length
    const attentionCount = activeRecordings.filter(
      (rec) =>
        rec.availability === 'missing' ||
        rec.availability === 'offline' ||
        rec.availability === 'disconnected' ||
        rec.availability === 'changed',
    ).length
    const gameFilterOptions = [
      { value: '', label: 'All games' },
      ...buildGameSelectOptions(games),
    ]

    const formatTechStatus = (availability?: string): { label: string; className: string } => {
      switch (availability) {
        case 'available':
          return { label: 'Available', className: 'is-ready' }
        case 'unverified':
          return { label: 'Unverified', className: 'is-neutral' }
        case 'pending_ingest':
          return { label: 'Processing', className: 'is-warn' }
        case 'disconnected':
          return { label: 'Disconnected', className: 'is-warn' }
        case 'offline':
          return { label: 'Offline', className: 'is-warn' }
        case 'changed':
          return { label: 'Changed', className: 'is-error' }
        case 'missing':
          return { label: 'Missing', className: 'is-error' }
        default:
          return { label: availability || 'Unknown', className: 'is-neutral' }
      }
    }

    const selectedVisibleRecordings = visibleRecordings.filter((rec) =>
      selectedRecordingIds.has(rec.id),
    )
    const selectedActiveRecordings = activeRecordings.filter((rec) =>
      selectedRecordingIds.has(rec.id),
    )
    const singleSelectedRecording =
      selectedActiveRecordings.length === 1 ? selectedActiveRecordings[0] : null
    const allVisibleSelected =
      visibleRecordings.length > 0 &&
      selectedVisibleRecordings.length === visibleRecordings.length
    const someVisibleSelected =
      selectedVisibleRecordings.length > 0 && !allVisibleSelected

    const toggleRecordingSelection = (recordingId: number) => {
      setSelectedRecordingIds((prev) => {
        const next = new Set(prev)
        if (next.has(recordingId)) next.delete(recordingId)
        else next.add(recordingId)
        return next
      })
    }

    const toggleSelectAllVisible = () => {
      setSelectedRecordingIds((prev) => {
        const next = new Set(prev)
        if (allVisibleSelected) {
          for (const rec of visibleRecordings) next.delete(rec.id)
        } else {
          for (const rec of visibleRecordings) next.add(rec.id)
        }
        return next
      })
    }

    const handleBulkCompleteRecordings = async () => {
      const targets = selectedActiveRecordings
      if (targets.length === 0) return
      setBulkCompleting(true)
      setRecordingsFeedback(null)
      const succeededIds: number[] = []
      const errors: string[] = []
      try {
        for (const rec of targets) {
          try {
            await gameCutApi.completeRecording(rec.id)
            succeededIds.push(rec.id)
          } catch (err) {
            errors.push(`${rec.filename}: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        if (succeededIds.length > 0) {
          setSelectedRecordingIds((prev) => {
            const next = new Set(prev)
            for (const id of succeededIds) next.delete(id)
            return next
          })
          setLocalHistoryRefresh((prev) => prev + 1)
          await refreshRecordings()
        }
        if (errors.length > 0) {
          setRecordingsFeedback({
            kind: 'error',
            text: `Marked ${succeededIds.length} completed; ${errors.length} failed (${errors[0]}).`,
          })
        } else {
          setRecordingsFeedback({
            kind: 'success',
            text: `Marked ${succeededIds.length} ${succeededIds.length === 1 ? 'recording' : 'recordings'} as completed and moved to History.`,
          })
        }
      } finally {
        setBulkCompleting(false)
      }
    }

    const handleRefreshSelectedMetadata = async () => {
      if (selectedActiveRecordings.length === 0) return
      setRefreshingMetadata(true)
      try {
        const res = await gameCutApi.refreshRecordingMetadata({
          recordingIds: selectedActiveRecordings.map((r) => r.id),
        })
        if (!res.ffprobe_available) {
          setRecordingsFeedback({
            kind: 'error',
            text: 'ffprobe is not installed or not found on PATH, so codec metadata could not be read.',
          })
          return
        }
        if (res.queued_count === 0) {
          setRecordingsFeedback({
            kind: 'success',
            text: 'Selected recordings already have codec, resolution, and duration metadata.',
          })
          return
        }
        setRecordingsFeedback({
          kind: 'success',
          text: `Refreshing codec & metadata for ${res.queued_count} ${res.queued_count === 1 ? 'recording' : 'recordings'} in the background.`,
        })
        window.setTimeout(() => void refreshRecordings(), 1200)
        window.setTimeout(() => void refreshRecordings(), 3500)
      } catch (err) {
        setRecordingsFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        })
      } finally {
        setRefreshingMetadata(false)
      }
    }

    const handleConfirmDeleteRecordings = async () => {
      const targets = recordingsToDelete
      if (!targets || targets.length === 0) return
      setDeletingRecording(true)
      setRecordingDeleteError('')
      const deletedIds: number[] = []
      const errors: string[] = []
      try {
        for (const rec of targets) {
          try {
            await gameCutApi.deleteRecording(rec.id)
            deletedIds.push(rec.id)
          } catch (err) {
            errors.push(`${rec.filename}: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        if (deletedIds.length > 0) {
          setSelectedRecordingIds((prev) => {
            const next = new Set(prev)
            for (const id of deletedIds) next.delete(id)
            return next
          })
          if (selectedRecordingId !== null && deletedIds.includes(selectedRecordingId)) {
            setSelectedRecordingId(null)
          }
          await refreshRecordings()
        }
        if (errors.length > 0) {
          setRecordingDeleteError(
            `Removed ${deletedIds.length}; ${errors.length} failed (${errors[0]}).`,
          )
        } else {
          setRecordingsToDelete(null)
          setRecordingsFeedback({
            kind: 'success',
            text: `Removed ${deletedIds.length} ${deletedIds.length === 1 ? 'recording' : 'recordings'} from Recordings. Original files on disk were not deleted.`,
          })
        }
      } finally {
        setDeletingRecording(false)
      }
    }

    const formatFileModified = (iso?: string | null): string => {
      if (!iso) return '—'
      const parsed = new Date(iso)
      if (!Number.isFinite(parsed.getTime())) return '—'
      return new Intl.DateTimeFormat(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }).format(parsed)
    }

    return (
      <div className="page-stack">
        <PageHeader
          title="Recordings"
          meta={`GameCut · ${activeRecordings.length} active · ${activeHdrCount} HDR${attentionCount ? ` · ${attentionCount} need attention` : ''}`}
          actions={
            <>
              {storageHealth && storageHealth.length > 0 ? (() => {
                const issues = storageHealth.filter(
                  (s) => s.status === 'disconnected' || s.status === 'permission_denied' || s.status === 'unavailable',
                )
                const label =
                  issues.length > 0
                    ? `${issues.length} storage issue${issues.length === 1 ? '' : 's'}`
                    : `${storageHealth.length} location${storageHealth.length === 1 ? '' : 's'} online`
                return (
                  <button
                    type="button"
                    className={`btn btn-secondary btn-sm${issues.length > 0 ? ' gc-storage-warn' : ''}`}
                    title="View and manage source storage locations"
                    onClick={() => setSourceLocationsOpen(true)}
                  >
                    <HardDrive size={13} /> {label}
                  </button>
                )
              })() : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setSourceLocationsOpen(true)}
                >
                  <HardDrive size={14} /> Source locations
                </button>
              )}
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
                onClick={() => setIngestModal({ open: true, source: 'device' })}
              >
                <Plus size={14} /> Add Videos
              </button>
            </>
          }
        />

        {recordingsFeedback ? (
          <div
            className={`inline-notice${recordingsFeedback.kind === 'error' ? ' notice-error' : ' gc-notice-ok'}`}
            role={recordingsFeedback.kind === 'error' ? 'alert' : 'status'}
          >
            <span>{recordingsFeedback.text}</span>
            {recordingsFeedback.kind === 'success' ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  onNavigate({ section: 'service', service: 'gamecut', view: 'review-history' })
                }
              >
                <History size={13} /> Open History
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="rec-filter-bar">
          <div className="rec-filter-selects">
            <CustomSelect
              value={recordingFilter}
              options={[
                { value: 'all_active', label: `Active (${activeRecordings.length})` },
                { value: 'unverified', label: `Unverified (${unverifiedCount})` },
                { value: 'processing', label: `Processing (${processingCount})` },
                { value: 'attention', label: `Needs attention (${attentionCount})` },
                { value: 'missing', label: `Missing (${missingCount})` },
                { value: 'disconnected', label: `Disconnected (${disconnectedCount})` },
                { value: 'changed', label: `Changed (${changedCount})` },
              ]}
              onChange={(val) =>
                setRecordingFilter(
                  val as
                    | 'all_active'
                    | 'unverified'
                    | 'processing'
                    | 'attention'
                    | 'missing'
                    | 'disconnected'
                    | 'changed',
                )
              }
            />
            <SearchableSelect
              value={recordingGameFilter}
              options={gameFilterOptions}
              placeholder="All games"
              searchPlaceholder="Filter by game…"
              allowClear
              onChange={setRecordingGameFilter}
            />
          </div>
          <label className="uh-search-wrap">
            <Search size={14} className="uh-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="uh-search-input"
              aria-label="Search active recordings"
              placeholder="Search filename or game…"
              value={recordingSearch}
              onChange={(e) => setRecordingSearch(e.target.value)}
            />
          </label>
        </div>

        {selectedActiveRecordings.length > 0 ? (
          <div
            role="region"
            aria-label="Selected recording actions"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
              padding: '8px 12px',
              borderRadius: 10,
              border: '1px solid var(--border-strong)',
              background: 'var(--bg-elevated, rgba(255,255,255,0.04))',
            }}
          >
            <span style={{ fontSize: 13, color: 'var(--text)', fontWeight: 500 }}>
              {selectedActiveRecordings.length} selected
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={bulkCompleting || deletingRecording || !singleSelectedRecording}
                title={
                  singleSelectedRecording
                    ? 'View recording details'
                    : 'Select exactly one recording'
                }
                onClick={() =>
                  singleSelectedRecording && setSelectedRecordingId(singleSelectedRecording.id)
                }
              >
                <Eye size={13} /> View
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={bulkCompleting || deletingRecording}
                title="Assign or change game for selected recordings"
                onClick={() => {
                  setEditGameError('')
                  setEditGameValue(
                    singleSelectedRecording?.game_id != null
                      ? String(singleSelectedRecording.game_id)
                      : '',
                  )
                  setEditGameTargets(selectedActiveRecordings)
                }}
              >
                <Pencil size={13} /> Edit
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={bulkCompleting || deletingRecording || !singleSelectedRecording}
                title={
                  singleSelectedRecording
                    ? 'Relink original recording (exact SHA-256 match)'
                    : 'Select exactly one recording'
                }
                onClick={() =>
                  singleSelectedRecording &&
                  setRowRelinkTarget({ recording: singleSelectedRecording, mode: 'relink' })
                }
              >
                <Link2 size={13} /> Relink
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={bulkCompleting || deletingRecording || !singleSelectedRecording}
                title={
                  singleSelectedRecording
                    ? 'Replace source video'
                    : 'Select exactly one recording'
                }
                onClick={() =>
                  singleSelectedRecording &&
                  setRowRelinkTarget({ recording: singleSelectedRecording, mode: 'replace' })
                }
              >
                <Replace size={13} /> Replace
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={bulkCompleting || deletingRecording || refreshingMetadata}
                title="Probe missing codec, resolution, and duration via ffprobe"
                onClick={() => void handleRefreshSelectedMetadata()}
              >
                <RefreshCw size={13} />{' '}
                {refreshingMetadata ? 'Refreshing…' : 'Refresh metadata'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={bulkCompleting || deletingRecording || refreshingMetadata}
                onClick={() => void handleBulkCompleteRecordings()}
              >
                <CheckCircle2 size={13} />{' '}
                {bulkCompleting ? 'Completing…' : 'Mark Completed'}
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={bulkCompleting || deletingRecording}
                onClick={() => {
                  setRecordingDeleteError('')
                  setRecordingsToDelete(selectedActiveRecordings)
                }}
              >
                <Trash2 size={13} /> Delete
              </button>
            </div>
          </div>
        ) : null}

        <Panel flush>
          {visibleRecordings.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 38 }}>
                      <input
                        type="checkbox"
                        aria-label="Select all visible recordings"
                        checked={allVisibleSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someVisibleSelected
                        }}
                        onChange={toggleSelectAllVisible}
                      />
                    </th>
                    {renderSortHeader('filename', 'Filename')}
                    {renderSortHeader('game', 'Game')}
                    {renderSortHeader('duration', 'Duration', true)}
                    {renderSortHeader('resolution', 'Resolution')}
                    {renderSortHeader('codec', 'Codec')}
                    {renderSortHeader('size', 'Size', true)}
                    {renderSortHeader('modified', 'Modified')}
                    {renderSortHeader('availability', 'Availability')}
                  </tr>
                </thead>
                <tbody>
                  {visibleRecordings.map((rec) => {
                    const tech = formatTechStatus(rec.availability)
                    const isSelected = selectedRecordingIds.has(rec.id)
                    const gameLabel =
                      rec.game_id != null
                        ? gameTitleById.get(rec.game_id) ?? rec.game_title ?? '—'
                        : rec.game_title ?? '—'
                    return (
                      <tr
                        key={rec.id}
                        style={
                          isSelected ? { background: 'rgba(59, 130, 246, 0.08)' } : undefined
                        }
                      >
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${rec.filename}`}
                            checked={isSelected}
                            onChange={() => toggleRecordingSelection(rec.id)}
                          />
                        </td>
                        <td className="cell-strong">
                          <button
                            type="button"
                            onClick={() => setSelectedRecordingId(rec.id)}
                            style={{
                              background: 'transparent',
                              border: 'none',
                              padding: 0,
                              color: 'var(--text)',
                              font: 'inherit',
                              fontWeight: 600,
                              textAlign: 'left',
                              cursor: 'pointer',
                              textDecoration: 'underline',
                              textDecorationColor: 'rgba(255,255,255,0.22)',
                              textUnderlineOffset: 3,
                            }}
                            title="Open video details"
                          >
                            {rec.filename}
                          </button>
                        </td>
                        <td className="muted-cell">{gameLabel}</td>
                        <td className="num tabular">{formatDuration(rec.duration_seconds)}</td>
                        <td className="tabular">
                          {rec.video?.width && rec.video?.height
                            ? `${rec.video.width} × ${rec.video.height}`
                            : '—'}
                        </td>
                        <td>
                          {rec.video?.codec ||
                            (rec.availability === 'unverified' ||
                            rec.fingerprint_status === 'pending' ||
                            rec.fingerprint_status === 'in_progress'
                              ? 'Pending…'
                              : '—')}
                        </td>
                        <td className="num tabular">{formatSize(rec.file_size_bytes)}</td>
                        <td className="muted-cell tabular">
                          {formatFileModified(rec.source_modified_at)}
                        </td>
                        <td>
                          <span className={`ingest-access-badge ${tech.className}`}>{tech.label}</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title={
                activeRecordings.length > 0
                  ? 'No recordings match these filters'
                  : 'No active recordings'
              }
              description={
                activeRecordings.length > 0
                  ? 'Clear search or switch filters to see active recordings.'
                  : 'Click Add Videos to reference existing recordings in place without copying files.'
              }
            />
          )}
        </Panel>

        {selectedRecordingId !== null ? (
          <RecordingDetailModal
            recordingId={selectedRecordingId}
            gameTitleById={gameTitleById}
            games={games}
            onUpdated={refreshRecordings}
            onDelete={(rec) => {
              setSelectedRecordingId(null)
              setRecordingDeleteError('')
              setRecordingsToDelete([rec])
            }}
            onClose={() => setSelectedRecordingId(null)}
          />
        ) : null}
        {editGameTargets && editGameTargets.length > 0 ? (
          <Modal
            title={
              editGameTargets.length === 1
                ? 'Edit recording game'
                : `Edit game for ${editGameTargets.length} recordings`
            }
            subtitle={
              editGameTargets.length === 1
                ? `Choose which game "${editGameTargets[0].filename}" belongs to.`
                : `Assign a game to all ${editGameTargets.length} selected recordings.`
            }
            onClose={() => {
              if (!savingEditGame) setEditGameTargets(null)
            }}
          >
            <div className="gc-modal-stack">
              {editGameError ? (
                <div className="inline-notice notice-error" role="alert">
                  <span>{editGameError}</span>
                </div>
              ) : null}
              <div className="form-field">
                <span>Game</span>
                <SearchableSelect
                  value={editGameValue}
                  options={[
                    { value: '', label: 'No game' },
                    ...buildGameSelectOptions(games),
                  ]}
                  placeholder="No game"
                  searchPlaceholder="Search games…"
                  onChange={setEditGameValue}
                />
              </div>
            </div>
            <div className="modal-actions">
              <div className="modal-actions-spacer" />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savingEditGame}
                onClick={() => setEditGameTargets(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingEditGame}
                onClick={() => void handleSaveEditGame()}
              >
                {savingEditGame ? 'Saving…' : 'Save'}
              </button>
            </div>
          </Modal>
        ) : null}
        {recordingsToDelete && recordingsToDelete.length > 0 ? (
          <Modal
            title={
              recordingsToDelete.length === 1
                ? 'Delete recording'
                : `Delete ${recordingsToDelete.length} recordings`
            }
            subtitle={
              recordingsToDelete.length === 1
                ? `Remove "${recordingsToDelete[0].filename}" from StudioDeck?`
                : `Remove ${recordingsToDelete.length} selected recordings from StudioDeck?`
            }
            onClose={() => {
              if (!deletingRecording) setRecordingsToDelete(null)
            }}
          >
            <div className="gc-modal-stack">
              {recordingDeleteError ? (
                <div className="inline-notice notice-error" role="alert">
                  <span>{recordingDeleteError}</span>
                </div>
              ) : null}
              <p className="body-copy">
                This removes the selected{' '}
                {recordingsToDelete.length === 1 ? 'recording entry' : 'recording entries'} from
                StudioDeck&apos;s catalogue. Original video files on your drive will{' '}
                <strong>not</strong> be deleted.
              </p>
            </div>
            <div className="modal-actions">
              <div className="modal-actions-spacer" />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={deletingRecording}
                onClick={() => setRecordingsToDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deletingRecording}
                onClick={() => void handleConfirmDeleteRecordings()}
              >
                {deletingRecording
                  ? 'Deleting…'
                  : recordingsToDelete.length === 1
                    ? 'Delete recording'
                    : `Delete ${recordingsToDelete.length} recordings`}
              </button>
            </div>
          </Modal>
        ) : null}
        {ingestModal.open ? (
          <RecordingIngestModal
            initialSource={ingestModal.source}
            games={games}
            onSuccess={handleIngestSuccess}
            onClose={() => setIngestModal((prev) => ({ ...prev, open: false }))}
          />
        ) : null}
        {sourceLocationsOpen ? (
          <SourceLocationsPanel
            onClose={() => setSourceLocationsOpen(false)}
            onChanged={refreshRecordings}
          />
        ) : null}
        {rowRelinkTarget ? (
          <RecordingRelinkReplaceModal
            recording={rowRelinkTarget.recording}
            initialMode={rowRelinkTarget.mode}
            onUpdated={refreshRecordings}
            onClose={() => setRowRelinkTarget(null)}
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
          onRecordingsChanged={() => void refreshRecordings()}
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
          onRecordingStatusChanged={() => {
            void refreshRecordings()
          }}
          onOpenRecordings={() =>
            onNavigate({
              section: 'service',
              service: 'gamecut',
              view: 'recordings',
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
      title: 'Add recordings',
      description: 'Upload captures from this device or index existing videos from mounted storage.',
      statusLabel: 'Active',
      statusTone: 'ready' as const,
      actionLabel: 'Add recordings',
      onAction: () => setIngestModal({ open: true, source: 'device' }),
      icon: Plus,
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
              onClick={() => setIngestModal({ open: true, source: 'device' })}
            >
              <Plus size={14} /> Add recordings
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
                      {rec.video?.codec ||
                        (rec.availability === 'unverified' ||
                        rec.fingerprint_status === 'pending' ||
                        rec.fingerprint_status === 'in_progress'
                          ? 'Pending…'
                          : '—')}{' '}
                      · {rec.hdr?.type || 'SDR'}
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
          games={games}
          onUpdated={refreshRecordings}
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
          initialSource={ingestModal.source}
          games={games}
          onSuccess={handleIngestSuccess}
          onClose={() => setIngestModal((prev) => ({ ...prev, open: false }))}
        />
      ) : null}
      {renderPublishingModal}
    </div>
  )
}
