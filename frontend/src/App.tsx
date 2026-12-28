import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { AppShell } from './components/layout/AppShell'
import { Sidebar } from './components/layout/Sidebar'
import { TopBar } from './components/layout/TopBar'
import { CustomSelect, SearchableSelect } from './components/ui/SelectControls'
import { Modal } from './components/ui/UiPrimitives'
import { AnalyticsPage } from './pages/AnalyticsPage'
import { CalendarPage, computeMonthGridRange } from './pages/CalendarPage'
import { CodeAcademyPage } from './pages/CodeAcademyPage'
import { GameCutPage } from './pages/GameCutPage'
import { OverviewPage } from './pages/OverviewPage'
import { healthApi } from './services/apiClient'
import { isStatusOnlyUpdate, toBackendStatus } from './services/calendarAdapter.ts'
import { calendarApi } from './services/calendarApi.ts'
import { codeAcademyApi } from './services/codeAcademyApi.ts'
import { gameCutApi } from './services/gameCutApi.ts'
import {
  calendarRepository,
  todayIsoDate,
  type CalendarMode,
  type CreateCalendarEventInput,
  type UpdateCalendarEventInput,
} from './services/calendarRepository'
import type {
  BackendGame,
  CalendarEvent,
  CodeAcademyStageAction,
  ContentPiece,
  HealthResponse,
  ProductionRun,
  Project,
  Recording,
  RouteState,
  ScopeFilter,
  ServiceId,
  ServiceState,
  Topic,
  WorkflowStage,
  WorkflowTemplate,
} from './types/domain'
import { formatHashRoute, parseHashRoute } from './utils/routing'

function readInitialRoute(): RouteState {
  if (typeof window === 'undefined') return { section: 'global', page: 'overview' }
  return parseHashRoute(window.location.hash)
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(readInitialRoute)
  const [activeService, setActiveService] = useState<ServiceId>(() => {
    const initial = readInitialRoute()
    if (initial.section === 'service') return initial.service
    if (initial.scope === 'codeacademy') return 'codeacademy'
    return 'gamecut'
  })
  const [analyticsScope, setAnalyticsScope] = useState<ScopeFilter>(() => {
    const initial = readInitialRoute()
    if (initial.section === 'global' && initial.page === 'analytics' && initial.scope) {
      return initial.scope
    }
    return 'all'
  })
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [openCalendarCreate, setOpenCalendarCreate] = useState(false)
  const [openNewProjectModal, setOpenNewProjectModal] = useState(false)

  const [backendHealth, setBackendHealth] = useState<HealthResponse | null>(null)
  const [healthChecked, setHealthChecked] = useState(false)
  const [isMockMode, setIsMockMode] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState('')

  const [recordings, setRecordings] = useState<Recording[]>([])
  const [games, setGames] = useState<BackendGame[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [content, setContent] = useState<ContentPiece[]>([])
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([])
  const [calendarLoading, setCalendarLoading] = useState(false)
  const [calendarError, setCalendarError] = useState('')
  const [calendarRange, setCalendarRange] = useState<{
    fromDate: string | null
    toDate: string | null
  }>(() => computeMonthGridRange(todayIsoDate()))
  const [calendarRefreshKey, setCalendarRefreshKey] = useState(0)
  const calendarFetchSeqRef = useRef(0)
  const isCalendarPage = route.section === 'global' && route.page === 'calendar'
  const effectiveCalendarRange = useMemo(
    () => (isCalendarPage ? calendarRange : { fromDate: null, toDate: null }),
    [isCalendarPage, calendarRange],
  )

  const backendState: ServiceState = !healthChecked
    ? 'checking'
    : backendHealth?.status === 'ok' && backendHealth.database.status === 'ok'
      ? 'online'
      : 'offline'
  const gameCutState: ServiceState = backendState
  const codeAcademyState: ServiceState = backendState
  const isGameCutMockMode = isMockMode
  const calendarMode: CalendarMode = isMockMode ? 'mock' : 'real'
  const healthResolved = healthChecked

  const [selectedContentId, setSelectedContentId] = useState<number | null>(null)
  const [runs, setRuns] = useState<ProductionRun[]>([])
  const [runsLoading, setRunsLoading] = useState(false)
  const [runsError, setRunsError] = useState('')
  const [workflowTemplates, setWorkflowTemplates] = useState<WorkflowTemplate[]>([])
  const [creatingWorkflow, setCreatingWorkflow] = useState(false)
  const runsFetchSeqRef = useRef(0)

  const [modal, setModal] = useState<'topic' | 'content' | null>(null)
  const [editingTopic, setEditingTopic] = useState<Topic | null>(null)
  const [editingContent, setEditingContent] = useState<ContentPiece | null>(null)
  const [topicToDelete, setTopicToDelete] = useState<Topic | null>(null)
  const [contentToDelete, setContentToDelete] = useState<ContentPiece | null>(null)

  const [topicForm, setTopicForm] = useState({ title: '', description: '' })
  const [contentForm, setContentForm] = useState({
    title: '',
    description: '',
    topic_id: '',
    content_type: 'long_form',
    target_duration_seconds: '',
  })

  const navigate = useCallback((next: RouteState) => {
    setRoute(next)
    if (next.section === 'service') {
      setActiveService(next.service)
    } else if (next.page === 'analytics' && next.scope) {
      setAnalyticsScope(next.scope)
    } else if (next.page === 'calendar' && (next.scope === 'gamecut' || next.scope === 'codeacademy')) {
      setActiveService(next.scope)
    }
    if (typeof window !== 'undefined') {
      const targetHash = formatHashRoute(next)
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash
      }
    }
  }, [])

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute(window.location.hash)
      setRoute(parsed)
      if (parsed.section === 'service') {
        setActiveService(parsed.service)
      } else if (parsed.page === 'analytics' && parsed.scope) {
        setAnalyticsScope(parsed.scope)
      } else if (parsed.page === 'calendar' && (parsed.scope === 'gamecut' || parsed.scope === 'codeacademy')) {
        setActiveService(parsed.scope)
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const handleSelectService = useCallback(
    (service: ServiceId) => {
      setActiveService(service)
      if (route.section === 'global' && route.page === 'calendar') {
        navigate({ section: 'global', page: 'calendar', scope: service })
        return
      }
      if (route.section === 'global' && route.page === 'analytics') {
        setAnalyticsScope(service)
        navigate({ section: 'global', page: 'analytics', scope: service })
        return
      }
      if (route.section === 'service') {
        navigate({ section: 'service', service, view: 'dashboard' })
      }
    },
    [route, navigate],
  )

  const refresh = useCallback(async () => {
    setIsRefreshing(true)
    setError('')
    try {
      const [healthResult, recordingsResult, gamesResult, topicsResult, contentResult] =
        await Promise.allSettled([
          healthApi.check(),
          gameCutApi.listAllRecordings(),
          gameCutApi.listAllGames(),
          codeAcademyApi.listAllTopics(),
          codeAcademyApi.listAllContentPieces(),
        ])

      const gameTitleById = new Map<number, string>()
      if (gamesResult.status === 'fulfilled') {
        setGames(gamesResult.value)
        for (const game of gamesResult.value) {
          gameTitleById.set(game.id, game.title)
        }
      }

      let projectsFailed = false
      try {
        const projectList = await gameCutApi.listAllProjects({}, gameTitleById)
        setProjects(projectList)
      } catch {
        projectsFailed = true
      }

      let degradedMessage = ''
      if (healthResult.status === 'fulfilled') {
        const { health, isMockMode: mockHeader } = healthResult.value
        const isHealthy = health.status === 'ok' && health.database.status === 'ok'
        setBackendHealth(health)
        setIsMockMode(mockHeader)
        setHealthChecked(true)
        if (!isHealthy) {
          degradedMessage = health.database.error
            ? `Backend database health check failed (${health.database.error}).`
            : 'Backend database health check reported a degraded state.'
        }
      } else {
        setBackendHealth(null)
        setIsMockMode(false)
        setHealthChecked(true)
      }

      if (recordingsResult.status === 'fulfilled') setRecordings(recordingsResult.value)
      if (topicsResult.status === 'fulfilled') setTopics(topicsResult.value)
      if (contentResult.status === 'fulfilled') setContent(contentResult.value)

      if (degradedMessage) {
        setError(degradedMessage)
      } else if (
        projectsFailed ||
        recordingsResult.status === 'rejected' ||
        gamesResult.status === 'rejected' ||
        topicsResult.status === 'rejected' ||
        contentResult.status === 'rejected'
      ) {
        setError('Some module data could not be loaded. Check the backend services.')
      }
      setCalendarRefreshKey((prev) => prev + 1)
    } finally {
      setIsRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const loadCalendarEvents = useCallback(
    async (
      mode: CalendarMode,
      range: { fromDate: string | null; toDate: string | null },
    ) => {
      if (mode === 'mock') {
        calendarFetchSeqRef.current += 1
        setCalendarLoading(false)
        setCalendarError('')
        setCalendarEvents(calendarRepository.list('mock'))
        return
      }
      const seq = calendarFetchSeqRef.current + 1
      calendarFetchSeqRef.current = seq
      setCalendarLoading(true)
      setCalendarError('')
      try {
        const items = await calendarApi.listAllEvents({
          fromDate: range.fromDate,
          toDate: range.toDate,
        })
        if (seq !== calendarFetchSeqRef.current) return
        setCalendarEvents(items)
        setCalendarError('')
      } catch (err) {
        if (seq !== calendarFetchSeqRef.current) return
        setCalendarError(err instanceof Error ? err.message : 'Could not load calendar events.')
      } finally {
        if (seq === calendarFetchSeqRef.current) {
          setCalendarLoading(false)
        }
      }
    },
    [],
  )

  useEffect(() => {
    if (!healthResolved) return
    void loadCalendarEvents(calendarMode, effectiveCalendarRange)
  }, [healthResolved, calendarMode, effectiveCalendarRange, calendarRefreshKey, loadCalendarEvents])

  const openNewTopic = () => {
    setEditingTopic(null)
    setTopicForm({ title: '', description: '' })
    setModal('topic')
  }

  const openEditTopic = (topic: Topic) => {
    setEditingTopic(topic)
    setTopicForm({ title: topic.title, description: topic.description || '' })
    setModal('topic')
  }

  const saveTopic = async () => {
    try {
      const payload = {
        title: topicForm.title.trim(),
        description: topicForm.description.trim() || null,
      }
      if (editingTopic) {
        await codeAcademyApi.updateTopic(editingTopic.id, payload)
      } else {
        await codeAcademyApi.createTopic(payload)
      }
      setModal(null)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const confirmDeleteTopic = async () => {
    if (!topicToDelete) return
    try {
      await codeAcademyApi.deleteTopic(topicToDelete.id)
      setTopicToDelete(null)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const openNewContent = () => {
    setEditingContent(null)
    setContentForm({
      title: '',
      description: '',
      topic_id: String(topics[0]?.id || ''),
      content_type: 'long_form',
      target_duration_seconds: '',
    })
    setModal('content')
  }

  const openEditContent = (piece: ContentPiece) => {
    setEditingContent(piece)
    setContentForm({
      title: piece.title,
      description: piece.description || '',
      topic_id: String(piece.topic_id),
      content_type: piece.content_type,
      target_duration_seconds: piece.target_duration_seconds
        ? String(piece.target_duration_seconds)
        : '',
    })
    setModal('content')
  }

  const saveContent = async () => {
    try {
      const payload = {
        title: contentForm.title.trim(),
        description: contentForm.description.trim() || null,
        topic_id: Number(contentForm.topic_id),
        content_type: contentForm.content_type,
        target_duration_seconds: contentForm.target_duration_seconds.trim()
          ? Number(contentForm.target_duration_seconds)
          : null,
      }
      if (editingContent) {
        await codeAcademyApi.updateContentPiece(editingContent.id, payload)
      } else {
        await codeAcademyApi.createContentPiece(payload)
      }
      setModal(null)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const confirmDeleteContent = async () => {
    if (!contentToDelete) return
    const targetId = contentToDelete.id
    try {
      await codeAcademyApi.deleteContentPiece(targetId)
      setContentToDelete(null)
      if (selectedContentId === targetId) {
        runsFetchSeqRef.current += 1
        setSelectedContentId(null)
        setRuns([])
        setRunsError('')
      }
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const loadRuns = async (contentId: number) => {
    const seq = runsFetchSeqRef.current + 1
    runsFetchSeqRef.current = seq
    setSelectedContentId(contentId)
    setRunsLoading(true)
    setRunsError('')
    try {
      const [runList, templatesResult] = await Promise.all([
        codeAcademyApi.listAllProductionRuns(contentId),
        codeAcademyApi.listAllWorkflowTemplates({ isActive: true }).catch(() => [] as WorkflowTemplate[]),
      ])
      const runsWithWorkflows = await Promise.all(
        runList.map(async (run) => {
          const workflow = await codeAcademyApi.getWorkflowForRun(run.id)
          return { ...run, workflow_instance: workflow }
        }),
      )
      if (seq !== runsFetchSeqRef.current) return
      setWorkflowTemplates(templatesResult)
      setRuns(runsWithWorkflows)
    } catch (err) {
      if (seq !== runsFetchSeqRef.current) return
      const message = err instanceof Error ? err.message : String(err)
      setRunsError(message)
      setError(message)
    } finally {
      if (seq === runsFetchSeqRef.current) {
        setRunsLoading(false)
      }
    }
  }

  const createRun = async (contentId: number) => {
    try {
      await codeAcademyApi.createProductionRun(contentId)
      await loadRuns(contentId)
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCreateWorkflow = async (runId: number, templateId: number) => {
    if (selectedContentId === null || creatingWorkflow) return
    setCreatingWorkflow(true)
    setError('')
    try {
      const created = await codeAcademyApi.createWorkflowForRun(runId, templateId)
      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId ? { ...run, workflow_instance: created } : run,
        ),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreatingWorkflow(false)
    }
  }

  const handleStageAction = async (
    workflowInstanceId: number,
    stage: WorkflowStage,
    action: CodeAcademyStageAction,
  ) => {
    if (selectedContentId === null) return
    setError('')
    try {
      await codeAcademyApi.transitionStage(workflowInstanceId, stage, action)
      await loadRuns(selectedContentId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleCalendarRangeChange = useCallback(
    (fromDate: string | null, toDate: string | null) => {
      setCalendarRange((prev) =>
        prev.fromDate === fromDate && prev.toDate === toDate ? prev : { fromDate, toDate },
      )
    },
    [],
  )

  const handleGetEvent = useCallback(
    async (id: string): Promise<CalendarEvent | null> => {
      if (calendarMode === 'mock') {
        return calendarRepository.get(id, 'mock')
      }
      return calendarApi.getEvent(id)
    },
    [calendarMode],
  )

  const handleCreateEvent = useCallback(
    async (input: CreateCalendarEventInput): Promise<string> => {
      if (calendarMode === 'mock') {
        const created = calendarRepository.create(input, 'mock')
        setCalendarEvents(calendarRepository.list('mock'))
        return created.id
      }
      const created = await calendarApi.createEvent(input)
      await loadCalendarEvents('real', effectiveCalendarRange)
      return created.id
    },
    [calendarMode, effectiveCalendarRange, loadCalendarEvents],
  )

  const handleUpdateEvent = useCallback(
    async (id: string, patch: UpdateCalendarEventInput): Promise<void> => {
      if (calendarMode === 'mock') {
        const updated = calendarRepository.update(id, patch, 'mock')
        if (!updated) {
          throw new Error(`Calendar event "${id}" was not found.`)
        }
        setCalendarEvents(calendarRepository.list('mock'))
        return
      }
      const existing = calendarEvents.find((event) => event.id === id)
      if (isStatusOnlyUpdate(patch)) {
        const nextStatus = toBackendStatus(patch, existing?.status ?? 'scheduled')
        await calendarApi.updateEventStatus(id, nextStatus)
      } else {
        await calendarApi.updateEvent(id, patch, existing)
      }
      await loadCalendarEvents('real', effectiveCalendarRange)
    },
    [calendarMode, calendarEvents, effectiveCalendarRange, loadCalendarEvents],
  )

  const handleDeleteEvent = useCallback(
    async (id: string): Promise<void> => {
      if (calendarMode === 'mock') {
        calendarRepository.remove(id, 'mock')
        setCalendarEvents(calendarRepository.list('mock'))
        return
      }
      await calendarApi.deleteEvent(id)
      await loadCalendarEvents('real', effectiveCalendarRange)
    },
    [calendarMode, effectiveCalendarRange, loadCalendarEvents],
  )

  const handleAnalyticsScopeChange = (next: ScopeFilter) => {
    setAnalyticsScope(next)
    navigate({ section: 'global', page: 'analytics', scope: next })
  }

  const handleOpenCalendarCreate = () => {
    setOpenCalendarCreate(true)
    navigate({ section: 'global', page: 'calendar', scope: activeService })
  }

  const handleQuickCreateReviewProject = () => {
    setOpenNewProjectModal(true)
    navigate({ section: 'service', service: 'gamecut', view: 'projects' })
  }

  const consumeInitialCalendarCreate = useCallback(() => {
    setOpenCalendarCreate(false)
  }, [])

  const consumeInitialNewProject = useCallback(() => {
    setOpenNewProjectModal(false)
  }, [])

  return (
    <AppShell
      topBar={
        <TopBar
          activeService={activeService}
          onSelectService={handleSelectService}
          gameCutState={gameCutState}
          codeAcademyState={codeAcademyState}
          isRefreshing={isRefreshing}
          onRefresh={() => void refresh()}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onGoHome={() => navigate({ section: 'global', page: 'overview' })}
        />
      }
      sidebar={
        <Sidebar
          activeService={activeService}
          route={route}
          onNavigate={navigate}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />
      }
    >
      {error ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss error"
            onClick={() => setError('')}
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {route.section === 'global' && route.page === 'overview' ? (
        <OverviewPage
          activeService={activeService}
          gameCutState={gameCutState}
          codeAcademyState={codeAcademyState}
          recordings={recordings}
          projects={projects}
          topics={topics}
          content={content}
          calendarEvents={calendarEvents}
          onNavigate={navigate}
          onQuickCreateTopic={openNewTopic}
          onQuickCreateContent={openNewContent}
          onQuickCreateReviewProject={handleQuickCreateReviewProject}
          onOpenCalendarCreate={handleOpenCalendarCreate}
        />
      ) : null}

      {route.section === 'global' && route.page === 'analytics' ? (
        <AnalyticsPage
          scope={analyticsScope}
          isMockMode={isMockMode}
          onScopeChange={handleAnalyticsScopeChange}
        />
      ) : null}

      {route.section === 'global' && route.page === 'calendar' ? (
        <CalendarPage
          events={calendarEvents}
          activeService={activeService}
          isMockMode={calendarMode === 'mock'}
          isLoading={calendarLoading}
          error={calendarError}
          onRetry={() => void loadCalendarEvents(calendarMode, effectiveCalendarRange)}
          onRefresh={() => void loadCalendarEvents(calendarMode, effectiveCalendarRange)}
          onGetEvent={handleGetEvent}
          onCreateEvent={handleCreateEvent}
          onUpdateEvent={handleUpdateEvent}
          onDeleteEvent={handleDeleteEvent}
          onRangeChange={handleCalendarRangeChange}
          initialCreateOpen={openCalendarCreate}
          onConsumedInitialCreate={consumeInitialCalendarCreate}
          onNavigate={navigate}
        />
      ) : null}

      {route.section === 'service' && route.service === 'gamecut' ? (
        <GameCutPage
          view={route.view}
          selectedReviewId={route.reviewId}
          selectedCandidateId={route.candidateId}
          selectedProjectId={route.projectId}
          selectedDeliverableId={route.deliverableId}
          recordings={recordings}
          games={games}
          projects={projects}
          gameCutState={gameCutState}
          isMockMode={isGameCutMockMode}
          initialNewProjectOpen={openNewProjectModal}
          onConsumedInitialNewProject={consumeInitialNewProject}
          onRefreshWorkspace={refresh}
          onCreateCalendarEvent={handleCreateEvent}
          onNavigate={navigate}
        />
      ) : null}

      {route.section === 'service' && route.service === 'codeacademy' ? (
        <CodeAcademyPage
          view={route.view}
          topics={topics}
          content={content}
          selectedContentId={selectedContentId}
          runs={runs}
          isLoadingRuns={runsLoading}
          runsError={runsError}
          workflowTemplates={workflowTemplates}
          isCreatingWorkflow={creatingWorkflow}
          onNavigate={navigate}
          onNewTopic={openNewTopic}
          onEditTopic={openEditTopic}
          onDeleteTopic={setTopicToDelete}
          onNewContent={openNewContent}
          onEditContent={openEditContent}
          onDeleteContent={setContentToDelete}
          onLoadRuns={(id) => void loadRuns(id)}
          onCreateRun={(id) => void createRun(id)}
          onCreateWorkflow={(runId, templateId) => void handleCreateWorkflow(runId, templateId)}
          onStageAction={(workflowId, stage, action) =>
            void handleStageAction(workflowId, stage, action)
          }
          onClearSelectedRun={() => {
            runsFetchSeqRef.current += 1
            setSelectedContentId(null)
            setRuns([])
            setRunsError('')
          }}
        />
      ) : null}

      {modal === 'topic' ? (
        <Modal
          title={editingTopic ? 'Edit topic' : 'New topic'}
          onClose={() => setModal(null)}
        >
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>Title</span>
              <input
                value={topicForm.title}
                onChange={(e) => setTopicForm({ ...topicForm, title: e.target.value })}
              />
            </label>
            <label className="form-field form-span-2">
              <span>Description</span>
              <textarea
                rows={3}
                value={topicForm.description}
                onChange={(e) => setTopicForm({ ...topicForm, description: e.target.value })}
              />
            </label>
          </div>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!topicForm.title.trim()}
              onClick={() => void saveTopic()}
            >
              Save topic
            </button>
          </div>
        </Modal>
      ) : null}

      {modal === 'content' ? (
        <Modal
          title={editingContent ? 'Edit content' : 'New content'}
          onClose={() => setModal(null)}
        >
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>Title</span>
              <input
                value={contentForm.title}
                onChange={(e) => setContentForm({ ...contentForm, title: e.target.value })}
              />
            </label>
            <div className="form-field">
              <span>Topic</span>
              <SearchableSelect
                id="content-topic-select"
                ariaLabel="Select topic"
                value={contentForm.topic_id}
                onChange={(next) => setContentForm({ ...contentForm, topic_id: next })}
                placeholder="Choose a topic"
                searchPlaceholder="Search topics..."
                emptyMessage="No matching topics"
                options={topics.map((topic) => ({
                  value: String(topic.id),
                  label: topic.title,
                  description: topic.description || undefined,
                }))}
              />
            </div>
            <div className="form-field">
              <span>Type</span>
              <CustomSelect
                id="content-type-select"
                ariaLabel="Select content type"
                value={contentForm.content_type}
                onChange={(next) => setContentForm({ ...contentForm, content_type: next })}
                options={[
                  { value: 'long_form', label: 'Long form' },
                  { value: 'short', label: 'Short' },
                  { value: 'demo', label: 'Demo' },
                ]}
              />
            </div>
            <label className="form-field form-span-2">
              <span>Target duration (seconds)</span>
              <input
                type="number"
                value={contentForm.target_duration_seconds}
                onChange={(e) =>
                  setContentForm({ ...contentForm, target_duration_seconds: e.target.value })
                }
              />
            </label>
            <label className="form-field form-span-2">
              <span>Description</span>
              <textarea
                rows={3}
                value={contentForm.description}
                onChange={(e) => setContentForm({ ...contentForm, description: e.target.value })}
              />
            </label>
          </div>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!contentForm.title.trim() || !contentForm.topic_id}
              onClick={() => void saveContent()}
            >
              Save content
            </button>
          </div>
        </Modal>
      ) : null}

      {topicToDelete ? (
        <Modal
          title="Delete topic"
          subtitle={`Remove "${topicToDelete.title}" and any associated content pieces?`}
          onClose={() => setTopicToDelete(null)}
        >
          <p className="body-copy">This action removes the topic through the CodeAcademy API.</p>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setTopicToDelete(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void confirmDeleteTopic()}
            >
              Delete topic
            </button>
          </div>
        </Modal>
      ) : null}

      {contentToDelete ? (
        <Modal
          title="Delete content piece"
          subtitle={`Remove "${contentToDelete.title}" and any associated production runs?`}
          onClose={() => setContentToDelete(null)}
        >
          <p className="body-copy">
            This action removes the content piece through the CodeAcademy API.
          </p>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setContentToDelete(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => void confirmDeleteContent()}
            >
              Delete content
            </button>
          </div>
        </Modal>
      ) : null}
    </AppShell>
  )
}
