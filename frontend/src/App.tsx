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
import { PipelinePage } from './pages/PipelinePage'
import { healthApi } from './services/apiClient'
import { analyticsApi } from './services/analyticsApi.ts'
import { isStatusOnlyUpdate, toBackendStatus } from './services/calendarAdapter.ts'
import { calendarApi } from './services/calendarApi.ts'
import {
  CONTENT_STATUS_OPTIONS,
  TOPIC_STATUS_OPTIONS,
  withCurrentOption,
  type ProductionRunUpdateInput,
} from './services/codeAcademyAdapter.ts'
import { codeAcademyApi } from './services/codeAcademyApi.ts'
import { gameCutApi } from './services/gameCutApi.ts'
import type { CodeAcademyRunSummary, OverviewSlice } from './services/overviewAdapter.ts'
import { visionReviewApi, type AdaptedVisionReviewState } from './services/visionReviewApi.ts'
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
  WorkflowActivityEvent,
  WorkflowStage,
  WorkflowTemplate,
  YouTubeAnalyticsBundle,
} from './types/domain'
import type { VisionReviewSummary } from './types/visionReview'
import { createResourceCoordinator } from './services/workspaceFetchController'
import {
  formatRoute,
  legacyHashToCleanPath,
  parseRoute,
  resolveInitialLocation,
} from './utils/routing'

function readInitialRoute(): RouteState {
  if (typeof window === 'undefined') return { section: 'global', page: 'overview' }
  return resolveInitialLocation(
    window.location.pathname,
    window.location.search,
    window.location.hash,
  ).route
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
  const [recordingsError, setRecordingsError] = useState('')
  const [recordingsLoading, setRecordingsLoading] = useState(false)
  const [recordingsLoaded, setRecordingsLoaded] = useState(false)
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0)
  const [recordingsUpdatedAt, setRecordingsUpdatedAt] = useState<string | null>(null)
  const [games, setGames] = useState<BackendGame[]>([])
  const [gamesLoading, setGamesLoading] = useState(false)
  const [gamesError, setGamesError] = useState('')
  const [projects, setProjects] = useState<Project[]>([])
  const [projectsError, setProjectsError] = useState('')
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [projectsUpdatedAt, setProjectsUpdatedAt] = useState<string | null>(null)
  const [topics, setTopics] = useState<Topic[]>([])
  const [content, setContent] = useState<ContentPiece[]>([])
  const [topicsError, setTopicsError] = useState('')
  const [contentError, setContentError] = useState('')
  const [topicsLoading, setTopicsLoading] = useState(false)
  const [contentLoading, setContentLoading] = useState(false)
  const codeAcademyLoading = topicsLoading || contentLoading
  const [codeAcademyUpdatedAt, setCodeAcademyUpdatedAt] = useState<string | null>(null)
  const [visionStateSlice, setVisionStateSlice] = useState<OverviewSlice<AdaptedVisionReviewState>>({
    data: null,
    loading: false,
    error: '',
    updatedAt: null,
  })
  const [reviewsSlice, setReviewsSlice] = useState<
    OverviewSlice<{ items: VisionReviewSummary[]; total: number }>
  >({
    data: null,
    loading: false,
    error: '',
    updatedAt: null,
  })
  const [youtubeSlice, setYoutubeSlice] = useState<OverviewSlice<YouTubeAnalyticsBundle>>({
    data: null,
    loading: false,
    error: '',
    updatedAt: null,
  })
  const [runSummarySlice, setRunSummarySlice] = useState<OverviewSlice<CodeAcademyRunSummary>>({
    data: null,
    loading: false,
    error: '',
    updatedAt: null,
  })
  const overviewExtrasSeqRef = useRef(0)
  const overviewExtrasLoadedRef = useRef(false)
  const overviewRunsSeqRef = useRef(0)
  const lastOverviewRunsSigRef = useRef('')
  const gamesCacheRef = useRef<BackendGame[]>([])
  const gamesFetchSeqRef = useRef(0)
  const recordingsFetchSeqRef = useRef(0)
  const projectsFetchSeqRef = useRef(0)
  const topicsFetchSeqRef = useRef(0)
  const contentFetchSeqRef = useRef(0)
  const routeRef = useRef<RouteState>(route)
  routeRef.current = route
  const routeKey = formatRoute(route)
  const isOverviewPage = route.section === 'global' && route.page === 'overview'
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([])
  const [calendarLoading, setCalendarLoading] = useState(false)
  const [calendarError, setCalendarError] = useState('')
  const [calendarRange, setCalendarRange] = useState<{
    fromDate: string | null
    toDate: string | null
  }>(() => computeMonthGridRange(todayIsoDate()))
  const calendarFetchSeqRef = useRef(0)
  const calendarLoadedKeyRef = useRef<string | null>(null)
  const isCalendarPage = route.section === 'global' && route.page === 'calendar'
  const effectiveCalendarRange = useMemo(
    () => (isCalendarPage ? calendarRange : { fromDate: null, toDate: null }),
    [isCalendarPage, calendarRange],
  )
  const effectiveCalendarRangeRef = useRef(effectiveCalendarRange)
  effectiveCalendarRangeRef.current = effectiveCalendarRange

  const backendState: ServiceState = !healthChecked
    ? 'checking'
    : backendHealth?.status === 'ok' && backendHealth.database.status === 'ok'
      ? 'online'
      : 'offline'
  const gameCutState: ServiceState = backendState
  const codeAcademyState: ServiceState = backendState
  const isGameCutMockMode = isMockMode
  const calendarMode: CalendarMode = isMockMode ? 'mock' : 'real'
  const calendarModeRef = useRef<CalendarMode>(calendarMode)
  calendarModeRef.current = calendarMode
  const healthResolved = healthChecked

  const [selectedContentId, setSelectedContentId] = useState<number | null>(null)
  const [runs, setRuns] = useState<ProductionRun[]>([])
  const [runsLoading, setRunsLoading] = useState(false)
  const [runsError, setRunsError] = useState('')
  const [runsActionError, setRunsActionError] = useState('')
  const [workflowTemplates, setWorkflowTemplates] = useState<WorkflowTemplate[]>([])
  const [workflowTemplatesError, setWorkflowTemplatesError] = useState('')
  const [workflowActivity, setWorkflowActivity] = useState<WorkflowActivityEvent[]>([])
  const [workflowActivityLoading, setWorkflowActivityLoading] = useState(false)
  const [workflowActivityError, setWorkflowActivityError] = useState('')
  const [creatingRun, setCreatingRun] = useState(false)
  const [updatingRun, setUpdatingRun] = useState(false)
  const [creatingWorkflow, setCreatingWorkflow] = useState(false)
  const [updatingStageId, setUpdatingStageId] = useState<number | null>(null)
  const runsFetchSeqRef = useRef(0)
  const activityFetchSeqRef = useRef(0)

  const [modal, setModal] = useState<'topic' | 'content' | null>(null)
  const [editingTopic, setEditingTopic] = useState<Topic | null>(null)
  const [editingContent, setEditingContent] = useState<ContentPiece | null>(null)
  const [topicToDelete, setTopicToDelete] = useState<Topic | null>(null)
  const [contentToDelete, setContentToDelete] = useState<ContentPiece | null>(null)
  const [savingTopic, setSavingTopic] = useState(false)
  const [savingContent, setSavingContent] = useState(false)
  const [deletingTopic, setDeletingTopic] = useState(false)
  const [deletingContent, setDeletingContent] = useState(false)
  const [topicModalError, setTopicModalError] = useState('')
  const [contentModalError, setContentModalError] = useState('')

  const [topicForm, setTopicForm] = useState({ title: '', description: '', status: 'active' })
  const [contentForm, setContentForm] = useState({
    title: '',
    description: '',
    topic_id: '',
    content_type: 'long_form',
    target_duration_seconds: '',
    status: 'idea',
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
      const targetPath = formatRoute(next)
      const currentPath = `${window.location.pathname}${window.location.search}`
      if (currentPath !== targetPath || window.location.hash) {
        window.history.pushState(null, '', targetPath)
      }
    }
  }, [])

  useEffect(() => {
    const applyRouteState = (parsed: RouteState) => {
      setRoute(parsed)
      if (parsed.section === 'service') {
        setActiveService(parsed.service)
      } else if (parsed.page === 'analytics' && parsed.scope) {
        setAnalyticsScope(parsed.scope)
      } else if (parsed.page === 'calendar' && (parsed.scope === 'gamecut' || parsed.scope === 'codeacademy')) {
        setActiveService(parsed.scope)
      }
    }

    // Translate any legacy #/... bookmark on initial load without adding a history entry.
    const initial = resolveInitialLocation(
      window.location.pathname,
      window.location.search,
      window.location.hash,
    )
    if (initial.replacePath) {
      window.history.replaceState(null, '', initial.replacePath)
    }

    const onPopState = () => {
      const migrated = legacyHashToCleanPath(window.location.hash)
      if (migrated) {
        window.history.replaceState(null, '', migrated)
        applyRouteState(parseRoute(migrated))
        return
      }
      applyRouteState(parseRoute(window.location.pathname, window.location.search))
    }

    const onHashChange = () => {
      const migrated = legacyHashToCleanPath(window.location.hash)
      if (migrated) {
        window.history.replaceState(null, '', migrated)
        applyRouteState(parseRoute(migrated))
      }
    }

    window.addEventListener('popstate', onPopState)
    window.addEventListener('hashchange', onHashChange)
    return () => {
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('hashchange', onHashChange)
    }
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

  const loadOverviewVisionReview = useCallback(async () => {
    const seq = overviewExtrasSeqRef.current + 1
    overviewExtrasSeqRef.current = seq
    setVisionStateSlice((prev) => ({ ...prev, loading: true, error: '' }))
    setReviewsSlice((prev) => ({ ...prev, loading: true, error: '' }))
    const [stateResult, reviewsResult] = await Promise.allSettled([
      visionReviewApi.getState(),
      visionReviewApi.listReviews({ limit: 200 }),
    ])
    if (seq !== overviewExtrasSeqRef.current) return
    const now = new Date().toISOString()
    if (stateResult.status === 'fulfilled') {
      setVisionStateSlice({ data: stateResult.value, loading: false, error: '', updatedAt: now })
    } else {
      const reason = stateResult.reason
      setVisionStateSlice((prev) => ({
        ...prev,
        loading: false,
        error: reason instanceof Error ? reason.message : 'Could not load Vision Review state.',
      }))
    }
    if (reviewsResult.status === 'fulfilled') {
      setReviewsSlice({ data: reviewsResult.value, loading: false, error: '', updatedAt: now })
    } else {
      const reason = reviewsResult.reason
      setReviewsSlice((prev) => ({
        ...prev,
        loading: false,
        error: reason instanceof Error ? reason.message : 'Could not load Vision Reviews.',
      }))
    }
  }, [])

  const loadOverviewYouTube = useCallback(async () => {
    setYoutubeSlice((prev) => ({ ...prev, loading: true, error: '' }))
    try {
      const bundle = await analyticsApi.getYouTubeAnalytics({ scope: 'all', periodDays: 56 })
      setYoutubeSlice({
        data: bundle,
        loading: false,
        error: '',
        updatedAt: new Date().toISOString(),
      })
    } catch (err) {
      setYoutubeSlice((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'Could not load YouTube Analytics.',
      }))
    }
  }, [])

  const loadOverviewRunSummary = useCallback(async (pieces: ContentPiece[]) => {
    const seq = overviewRunsSeqRef.current + 1
    overviewRunsSeqRef.current = seq
    if (!pieces.length) {
      setRunSummarySlice({
        data: {
          totalRuns: 0,
          statusCounts: {},
          checkedContentCount: 0,
          totalContentCount: 0,
          failedContentCount: 0,
          isPartial: false,
        },
        loading: false,
        error: '',
        updatedAt: new Date().toISOString(),
      })
      return
    }
    const MAX_RUN_SCAN_PIECES = 25
    const subset = pieces.slice(0, MAX_RUN_SCAN_PIECES)
    setRunSummarySlice((prev) => ({ ...prev, loading: true, error: '' }))
    const results = await Promise.allSettled(
      subset.map((piece) => codeAcademyApi.listAllProductionRuns(piece.id)),
    )
    if (seq !== overviewRunsSeqRef.current) return
    const statusCounts: Record<string, number> = {}
    let totalRuns = 0
    let failedContentCount = 0
    for (const res of results) {
      if (res.status === 'fulfilled') {
        totalRuns += res.value.length
        for (const run of res.value) {
          const key = (run.status || 'unknown').trim()
          statusCounts[key] = (statusCounts[key] ?? 0) + 1
        }
      } else {
        failedContentCount += 1
      }
    }
    if (failedContentCount === results.length && results.length > 0) {
      setRunSummarySlice((prev) => ({
        ...prev,
        loading: false,
        error: 'Could not load production runs from CodeAcademy.',
      }))
      return
    }
    setRunSummarySlice({
      data: {
        totalRuns,
        statusCounts,
        checkedContentCount: subset.length,
        totalContentCount: pieces.length,
        failedContentCount,
        isPartial: pieces.length > subset.length,
      },
      loading: false,
      error: '',
      updatedAt: new Date().toISOString(),
    })
  }, [])

  const loadOverviewExtras = useCallback(async (): Promise<boolean> => {
    overviewExtrasLoadedRef.current = true
    const results = await Promise.allSettled([loadOverviewVisionReview(), loadOverviewYouTube()])
    return results.every((r) => r.status === 'fulfilled')
  }, [loadOverviewVisionReview, loadOverviewYouTube])

  const loadHealth = useCallback(async (): Promise<boolean> => {
    try {
      const { health, isMockMode: mockHeader } = await healthApi.check()
      const isHealthy = health.status === 'ok' && health.database.status === 'ok'
      setBackendHealth(health)
      setIsMockMode(mockHeader)
      setHealthChecked(true)
      if (!isHealthy) {
        setError(
          health.database.error
            ? `Backend database health check failed (${health.database.error}).`
            : 'Backend database health check reported a degraded state.',
        )
      }
      return isHealthy
    } catch {
      setBackendHealth(null)
      setIsMockMode(false)
      setHealthChecked(true)
      return false
    }
  }, [])

  const loadGames = useCallback(async (): Promise<boolean> => {
    const seq = gamesFetchSeqRef.current + 1
    gamesFetchSeqRef.current = seq
    setGamesLoading(true)
    try {
      const list = await gameCutApi.listAllGames()
      if (seq !== gamesFetchSeqRef.current) return false
      gamesCacheRef.current = list
      setGames(list)
      setGamesError('')
      return true
    } catch (err) {
      if (seq !== gamesFetchSeqRef.current) return false
      setGamesError(err instanceof Error ? err.message : 'Could not load GameCut games.')
      return false
    } finally {
      if (seq === gamesFetchSeqRef.current) {
        setGamesLoading(false)
      }
    }
  }, [])

  const loadRecordings = useCallback(async (): Promise<boolean> => {
    const seq = recordingsFetchSeqRef.current + 1
    recordingsFetchSeqRef.current = seq
    setRecordingsLoading(true)
    try {
      const list = await gameCutApi.listAllRecordings()
      if (seq !== recordingsFetchSeqRef.current) return false
      setRecordings(list)
      setRecordingsLoaded(true)
      setRecordingsError('')
      setRecordingsUpdatedAt(new Date().toISOString())
      return true
    } catch (err) {
      if (seq !== recordingsFetchSeqRef.current) return false
      setRecordingsError(err instanceof Error ? err.message : 'Could not load GameCut recordings.')
      return false
    } finally {
      if (seq === recordingsFetchSeqRef.current) {
        setRecordingsLoading(false)
      }
    }
  }, [])

  const loadProjects = useCallback(async (): Promise<boolean> => {
    const seq = projectsFetchSeqRef.current + 1
    projectsFetchSeqRef.current = seq
    setProjectsLoading(true)
    const gameTitleById = new Map<number, string>()
    for (const game of gamesCacheRef.current) {
      gameTitleById.set(game.id, game.title)
    }
    try {
      const projectList = await gameCutApi.listAllProjects(
        { excludeStatus: 'completed' },
        gameTitleById,
      )
      if (seq !== projectsFetchSeqRef.current) return false
      setProjects(projectList)
      setProjectsError('')
      setProjectsUpdatedAt(new Date().toISOString())
      return true
    } catch (err) {
      if (seq !== projectsFetchSeqRef.current) return false
      setProjectsError(err instanceof Error ? err.message : 'Could not load GameCut projects.')
      return false
    } finally {
      if (seq === projectsFetchSeqRef.current) {
        setProjectsLoading(false)
      }
    }
  }, [])

  const loadTopics = useCallback(async (): Promise<boolean> => {
    const seq = topicsFetchSeqRef.current + 1
    topicsFetchSeqRef.current = seq
    setTopicsLoading(true)
    try {
      const list = await codeAcademyApi.listAllTopics()
      if (seq !== topicsFetchSeqRef.current) return false
      setTopics(list)
      setTopicsError('')
      setCodeAcademyUpdatedAt(new Date().toISOString())
      return true
    } catch (err) {
      if (seq !== topicsFetchSeqRef.current) return false
      setTopicsError(err instanceof Error ? err.message : 'Could not load topics.')
      return false
    } finally {
      if (seq === topicsFetchSeqRef.current) {
        setTopicsLoading(false)
      }
    }
  }, [])

  const loadContent = useCallback(async (): Promise<boolean> => {
    const seq = contentFetchSeqRef.current + 1
    contentFetchSeqRef.current = seq
    setContentLoading(true)
    try {
      const list = await codeAcademyApi.listAllContentPieces()
      if (seq !== contentFetchSeqRef.current) return false
      setContent(list)
      setContentError('')
      setCodeAcademyUpdatedAt(new Date().toISOString())
      setSelectedContentId((prev) =>
        prev !== null && list.some((item) => item.id === prev) ? prev : null,
      )
      return true
    } catch (err) {
      if (seq !== contentFetchSeqRef.current) return false
      setContentError(err instanceof Error ? err.message : 'Could not load content pieces.')
      return false
    } finally {
      if (seq === contentFetchSeqRef.current) {
        setContentLoading(false)
      }
    }
  }, [])

  const loadCalendarEvents = useCallback(
    async (
      mode: CalendarMode,
      range: { fromDate: string | null; toDate: string | null },
    ): Promise<boolean> => {
      const key = `${mode}:${range.fromDate ?? ''}:${range.toDate ?? ''}`
      if (mode === 'mock') {
        calendarFetchSeqRef.current += 1
        calendarLoadedKeyRef.current = key
        setCalendarLoading(false)
        setCalendarError('')
        setCalendarEvents(calendarRepository.list('mock'))
        return true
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
        if (seq !== calendarFetchSeqRef.current) return false
        calendarLoadedKeyRef.current = key
        setCalendarEvents(items)
        setCalendarError('')
        return true
      } catch (err) {
        if (seq !== calendarFetchSeqRef.current) return false
        calendarLoadedKeyRef.current = null
        setCalendarError(err instanceof Error ? err.message : 'Could not load calendar events.')
        return false
      } finally {
        if (seq === calendarFetchSeqRef.current) {
          setCalendarLoading(false)
        }
      }
    },
    [],
  )

  const coordinator = useMemo(
    () =>
      createResourceCoordinator({
        health: loadHealth,
        games: loadGames,
        recordings: loadRecordings,
        projects: loadProjects,
        topics: loadTopics,
        content: loadContent,
        calendar: () => loadCalendarEvents(calendarModeRef.current, effectiveCalendarRangeRef.current),
        overviewExtras: loadOverviewExtras,
        overviewRuns: async () => true,
      }),
    [
      loadHealth,
      loadGames,
      loadRecordings,
      loadProjects,
      loadTopics,
      loadContent,
      loadCalendarEvents,
      loadOverviewExtras,
    ],
  )

  // Global startup: check only genuinely global service health/mode once.
  useEffect(() => {
    void loadHealth()
  }, [loadHealth])

  // Route-scoped lazy loading: fetch only missing resources required by the active route.
  useEffect(() => {
    void coordinator.ensureRoute(routeRef.current)
  }, [coordinator, routeKey])

  const refreshActiveRoute = useCallback(async () => {
    setIsRefreshing(true)
    setError('')
    const current = routeRef.current
    if (current.section === 'global' && current.page === 'overview') {
      lastOverviewRunsSigRef.current = ''
    }
    if (
      current.section === 'service' &&
      current.service === 'gamecut' &&
      current.view === 'review-history'
    ) {
      setHistoryRefreshSignal((prev) => prev + 1)
    }
    try {
      await coordinator.ensureRoute(current, { force: true, includeHealth: true })
    } finally {
      setIsRefreshing(false)
    }
  }, [coordinator])

  const refreshGamesOnly = useCallback(async () => {
    await coordinator.refreshResource('games')
    // Invalidate projects so navigating to Projects refreshes game titles without fetching them now.
    coordinator.invalidate('projects')
  }, [coordinator])

  const refreshRecordingsOnly = useCallback(async () => {
    await coordinator.refreshResource('recordings')
  }, [coordinator])

  const ensureGamesLoaded = useCallback(async () => {
    if (!coordinator.isLoaded('games')) {
      await coordinator.refreshResource('games')
    }
  }, [coordinator])

  const ensureRecordingsLoaded = useCallback(async () => {
    if (!coordinator.isLoaded('recordings')) {
      await coordinator.refreshResource('recordings')
    }
  }, [coordinator])

  const invalidateProjects = useCallback(() => {
    coordinator.invalidate('projects')
  }, [coordinator])

  const refreshProjectsOnly = useCallback(async () => {
    if (!coordinator.isLoaded('games')) {
      await coordinator.refreshResource('games')
    }
    await coordinator.refreshResource('projects')
  }, [coordinator])

  const refreshContentOnly = useCallback(async () => {
    lastOverviewRunsSigRef.current = ''
    await coordinator.refreshResource('content')
  }, [coordinator])

  const refreshCodeAcademy = useCallback(async () => {
    lastOverviewRunsSigRef.current = ''
    await Promise.allSettled([
      coordinator.refreshResource('topics'),
      coordinator.refreshResource('content'),
    ])
  }, [coordinator])

  useEffect(() => {
    if (!isOverviewPage || overviewExtrasLoadedRef.current) return
    void loadOverviewExtras()
  }, [isOverviewPage, loadOverviewExtras])

  useEffect(() => {
    if (!isOverviewPage || !healthResolved || contentLoading || contentError) return
    const sig = content.map((item) => `${item.id}:${item.updated_at ?? ''}`).join('|')
    if (lastOverviewRunsSigRef.current === sig) return
    lastOverviewRunsSigRef.current = sig
    void loadOverviewRunSummary(content)
  }, [isOverviewPage, healthResolved, contentLoading, contentError, content, loadOverviewRunSummary])

  const handleRefreshOverview = useCallback(async () => {
    await refreshActiveRoute()
  }, [refreshActiveRoute])

  useEffect(() => {
    if (!healthResolved || (!isCalendarPage && !isOverviewPage)) return
    const key = `${calendarMode}:${effectiveCalendarRange.fromDate ?? ''}:${effectiveCalendarRange.toDate ?? ''}`
    if (calendarLoadedKeyRef.current === key) return
    void loadCalendarEvents(calendarMode, effectiveCalendarRange)
  }, [
    healthResolved,
    isCalendarPage,
    isOverviewPage,
    calendarMode,
    effectiveCalendarRange,
    loadCalendarEvents,
  ])

  const clearSelectedRunsState = useCallback(() => {
    runsFetchSeqRef.current += 1
    activityFetchSeqRef.current += 1
    setSelectedContentId(null)
    setRuns([])
    setRunsError('')
    setRunsActionError('')
    setWorkflowActivity([])
    setWorkflowActivityError('')
  }, [])

  const openNewTopic = () => {
    setEditingTopic(null)
    setTopicForm({ title: '', description: '', status: 'active' })
    setTopicModalError('')
    setModal('topic')
  }

  const openEditTopic = (topic: Topic) => {
    setEditingTopic(topic)
    setTopicForm({
      title: topic.title,
      description: topic.description || '',
      status: topic.status || 'active',
    })
    setTopicModalError('')
    setModal('topic')
  }

  const saveTopic = async () => {
    if (savingTopic) return
    const trimmedTitle = topicForm.title.trim()
    if (!trimmedTitle) {
      setTopicModalError('Topic title is required.')
      return
    }
    setSavingTopic(true)
    setTopicModalError('')
    try {
      const payload = {
        title: trimmedTitle,
        description: topicForm.description.trim() || null,
        status: topicForm.status.trim() || 'active',
      }
      if (editingTopic) {
        await codeAcademyApi.updateTopic(editingTopic.id, payload)
      } else {
        await codeAcademyApi.createTopic(payload)
      }
      setModal(null)
      await coordinator.refreshResource('topics')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setTopicModalError(message)
      setError(message)
    } finally {
      setSavingTopic(false)
    }
  }

  const confirmDeleteTopic = async () => {
    if (!topicToDelete || deletingTopic) return
    const targetId = topicToDelete.id
    const clearsSelected =
      selectedContentId !== null &&
      content.some((piece) => piece.id === selectedContentId && piece.topic_id === targetId)
    setDeletingTopic(true)
    setError('')
    try {
      await codeAcademyApi.deleteTopic(targetId)
      setTopicToDelete(null)
      if (clearsSelected) {
        clearSelectedRunsState()
      }
      await refreshCodeAcademy()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingTopic(false)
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
      status: 'idea',
    })
    setContentModalError('')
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
      status: piece.status || 'idea',
    })
    setContentModalError('')
    setModal('content')
  }

  const saveContent = async () => {
    if (savingContent) return
    const trimmedTitle = contentForm.title.trim()
    const topicIdNum = Number(contentForm.topic_id)
    if (!trimmedTitle) {
      setContentModalError('Content title is required.')
      return
    }
    if (!Number.isInteger(topicIdNum) || topicIdNum < 1) {
      setContentModalError('Please choose a valid topic.')
      return
    }
    const rawDuration = contentForm.target_duration_seconds.trim()
    let parsedDuration: number | null = null
    if (rawDuration) {
      const value = Number(rawDuration)
      if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
        setContentModalError('Target duration must be a positive whole number of seconds.')
        return
      }
      parsedDuration = value
    }

    setSavingContent(true)
    setContentModalError('')
    try {
      const payload = {
        title: trimmedTitle,
        description: contentForm.description.trim() || null,
        topic_id: topicIdNum,
        content_type: contentForm.content_type,
        target_duration_seconds: parsedDuration,
        status: contentForm.status,
      }
      if (editingContent) {
        await codeAcademyApi.updateContentPiece(editingContent.id, payload)
      } else {
        await codeAcademyApi.createContentPiece(payload)
      }
      setModal(null)
      await refreshContentOnly()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setContentModalError(message)
      setError(message)
    } finally {
      setSavingContent(false)
    }
  }

  const confirmDeleteContent = async () => {
    if (!contentToDelete || deletingContent) return
    const targetId = contentToDelete.id
    setDeletingContent(true)
    setError('')
    try {
      await codeAcademyApi.deleteContentPiece(targetId)
      setContentToDelete(null)
      if (selectedContentId === targetId) {
        clearSelectedRunsState()
      }
      await refreshContentOnly()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeletingContent(false)
    }
  }

  const loadWorkflowActivity = useCallback(async (workflowInstanceId: number) => {
    const seq = activityFetchSeqRef.current + 1
    activityFetchSeqRef.current = seq
    setWorkflowActivityLoading(true)
    setWorkflowActivityError('')
    try {
      const events = await codeAcademyApi.listAllWorkflowActivity(workflowInstanceId)
      if (seq !== activityFetchSeqRef.current) return
      setWorkflowActivity(events)
    } catch (err) {
      if (seq !== activityFetchSeqRef.current) return
      setWorkflowActivity([])
      setWorkflowActivityError(
        err instanceof Error ? err.message : 'Could not load workflow activity.',
      )
    } finally {
      if (seq === activityFetchSeqRef.current) {
        setWorkflowActivityLoading(false)
      }
    }
  }, [])

  const loadRuns = async (contentId: number) => {
    const seq = runsFetchSeqRef.current + 1
    runsFetchSeqRef.current = seq
    setSelectedContentId(contentId)
    setRunsLoading(true)
    setRunsError('')
    setWorkflowTemplatesError('')
    try {
      const [runListResult, templatesResult] = await Promise.allSettled([
        codeAcademyApi.listAllProductionRuns(contentId),
        codeAcademyApi.listAllWorkflowTemplates({ isActive: true }),
      ])
      if (runListResult.status === 'rejected') {
        throw runListResult.reason
      }
      const runsWithWorkflows = await Promise.all(
        runListResult.value.map(async (run) => {
          const workflow = await codeAcademyApi.getWorkflowForRun(run.id)
          return { ...run, workflow_instance: workflow }
        }),
      )
      if (seq !== runsFetchSeqRef.current) return
      if (templatesResult.status === 'fulfilled') {
        setWorkflowTemplates(templatesResult.value)
        setWorkflowTemplatesError('')
      } else {
        setWorkflowTemplates([])
        const tplErr = templatesResult.reason
        setWorkflowTemplatesError(
          tplErr instanceof Error ? tplErr.message : 'Could not load workflow templates.',
        )
      }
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

  const createRun = async (contentId: number, options?: { navigateToRuns?: boolean }) => {
    if (creatingRun) return
    setCreatingRun(true)
    setRunsActionError('')
    setError('')
    try {
      await codeAcademyApi.createProductionRun(contentId)
      if (options?.navigateToRuns) {
        navigate({ section: 'service', service: 'codeacademy', view: 'runs' })
      }
      await loadRuns(contentId)
      await refreshContentOnly()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setRunsActionError(message)
      setError(message)
    } finally {
      setCreatingRun(false)
    }
  }

  const handleUpdateRun = async (runId: number, input: ProductionRunUpdateInput) => {
    if (updatingRun) return
    setUpdatingRun(true)
    setRunsActionError('')
    setError('')
    try {
      const updated = await codeAcademyApi.updateProductionRun(runId, input)
      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId ? { ...updated, workflow_instance: run.workflow_instance } : run,
        ),
      )
      if (selectedContentId !== null) {
        await loadRuns(selectedContentId)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setRunsActionError(message)
      setError(message)
      throw err
    } finally {
      setUpdatingRun(false)
    }
  }

  const handleCreateWorkflow = async (runId: number, templateId: number) => {
    if (selectedContentId === null || creatingWorkflow) return
    setCreatingWorkflow(true)
    setRunsActionError('')
    setError('')
    try {
      const created = await codeAcademyApi.createWorkflowForRun(runId, templateId)
      setRuns((prev) =>
        prev.map((run) =>
          run.id === runId ? { ...run, workflow_instance: created } : run,
        ),
      )
      await loadWorkflowActivity(created.id)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setRunsActionError(message)
      setError(message)
    } finally {
      setCreatingWorkflow(false)
    }
  }

  const handleStageAction = async (
    workflowInstanceId: number,
    stage: WorkflowStage,
    action: CodeAcademyStageAction,
  ) => {
    if (selectedContentId === null || updatingStageId !== null) return
    setUpdatingStageId(stage.id)
    setRunsActionError('')
    setError('')
    try {
      await codeAcademyApi.transitionStage(workflowInstanceId, stage, action)
      await loadRuns(selectedContentId)
      await loadWorkflowActivity(workflowInstanceId)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setRunsActionError(message)
      setError(message)
    } finally {
      setUpdatingStageId(null)
    }
  }

  const handleUpdateStageNotes = async (
    workflowInstanceId: number,
    stageId: number,
    notes: string | null,
  ) => {
    if (selectedContentId === null || updatingStageId !== null) return
    setUpdatingStageId(stageId)
    setRunsActionError('')
    setError('')
    try {
      await codeAcademyApi.updateStageNotes(workflowInstanceId, stageId, notes)
      await loadRuns(selectedContentId)
      await loadWorkflowActivity(workflowInstanceId)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setRunsActionError(message)
      setError(message)
      throw err
    } finally {
      setUpdatingStageId(null)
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
          onRefresh={() => void refreshActiveRoute()}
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
          isMockMode={isMockMode}
          gameCutState={gameCutState}
          codeAcademyState={codeAcademyState}
          isRefreshing={isRefreshing}
          recordings={recordings}
          recordingsError={recordingsError}
          recordingsLoading={recordingsLoading}
          recordingsUpdatedAt={recordingsUpdatedAt}
          projects={projects}
          projectsError={projectsError}
          projectsLoading={projectsLoading}
          projectsUpdatedAt={projectsUpdatedAt}
          topics={topics}
          topicsError={topicsError}
          topicsLoading={topicsLoading}
          content={content}
          contentError={contentError}
          contentLoading={contentLoading}
          codeAcademyUpdatedAt={codeAcademyUpdatedAt}
          calendarEvents={calendarEvents}
          calendarLoading={calendarLoading}
          calendarError={calendarError}
          visionStateSlice={visionStateSlice}
          reviewsSlice={reviewsSlice}
          youtubeSlice={youtubeSlice}
          runSummarySlice={runSummarySlice}
          onRefresh={() => void handleRefreshOverview()}
          onRetryVisionReview={() => void loadOverviewVisionReview()}
          onRetryYouTube={() => void loadOverviewYouTube()}
          onRetryRuns={() => void loadOverviewRunSummary(content)}
          onRetryCalendar={() => void loadCalendarEvents(calendarMode, effectiveCalendarRange)}
          onNavigate={navigate}
          onQuickCreateTopic={openNewTopic}
          onQuickCreateContent={openNewContent}
          onQuickCreateReviewProject={handleQuickCreateReviewProject}
          onOpenCalendarCreate={handleOpenCalendarCreate}
        />
      ) : null}

      {route.section === 'global' && route.page === 'pipeline' ? (
        <PipelinePage
          selectedRunId={route.runId}
          content={content}
          contentLoading={contentLoading}
          contentError={contentError}
          isMockMode={isMockMode}
          onRetryData={() => void refreshContentOnly()}
          onRefreshWorkspace={refreshContentOnly}
          onNavigate={navigate}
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
          recordingsLoaded={recordingsLoaded}
          games={games}
          gamesLoading={gamesLoading}
          gamesError={gamesError}
          projects={projects}
          historyRefreshSignal={historyRefreshSignal}
          gameCutState={gameCutState}
          isMockMode={isGameCutMockMode}
          storageHealth={backendHealth?.storage}
          initialNewProjectOpen={openNewProjectModal}
          onConsumedInitialNewProject={consumeInitialNewProject}
          onRefreshWorkspace={refreshActiveRoute}
          onRefreshGames={refreshGamesOnly}
          onRefreshRecordings={refreshRecordingsOnly}
          onRefreshProjects={refreshProjectsOnly}
          onEnsureGames={ensureGamesLoaded}
          onEnsureRecordings={ensureRecordingsLoaded}
          onInvalidateProjects={invalidateProjects}
          onCreateCalendarEvent={handleCreateEvent}
          onNavigate={navigate}
        />
      ) : null}

      {route.section === 'service' && route.service === 'codeacademy' ? (
        <CodeAcademyPage
          view={route.view}
          topics={topics}
          content={content}
          isLoadingData={codeAcademyLoading}
          topicsError={topicsError}
          contentError={contentError}
          selectedContentId={selectedContentId}
          runs={runs}
          isLoadingRuns={runsLoading}
          runsError={runsError}
          runsActionError={runsActionError}
          workflowTemplates={workflowTemplates}
          workflowTemplatesError={workflowTemplatesError}
          workflowActivity={workflowActivity}
          isLoadingWorkflowActivity={workflowActivityLoading}
          workflowActivityError={workflowActivityError}
          isCreatingRun={creatingRun}
          isUpdatingRun={updatingRun}
          isCreatingWorkflow={creatingWorkflow}
          updatingStageId={updatingStageId}
          onNavigate={navigate}
          onRetryData={() => void refreshCodeAcademy()}
          onNewTopic={openNewTopic}
          onEditTopic={openEditTopic}
          onDeleteTopic={setTopicToDelete}
          onNewContent={openNewContent}
          onEditContent={openEditContent}
          onDeleteContent={setContentToDelete}
          onLoadRuns={(id) => void loadRuns(id)}
          onCreateRun={(id, options) => void createRun(id, options)}
          onUpdateRun={handleUpdateRun}
          onCreateWorkflow={(runId, templateId) => void handleCreateWorkflow(runId, templateId)}
          onStageAction={(workflowId, stage, action) =>
            void handleStageAction(workflowId, stage, action)
          }
          onUpdateStageNotes={handleUpdateStageNotes}
          onLoadWorkflowActivity={loadWorkflowActivity}
          onDismissRunsActionError={() => setRunsActionError('')}
          onClearSelectedRun={clearSelectedRunsState}
        />
      ) : null}

      {modal === 'topic' ? (
        <Modal
          title={editingTopic ? 'Edit topic' : 'New topic'}
          onClose={() => {
            if (!savingTopic) setModal(null)
          }}
        >
          {topicModalError ? (
            <div className="inline-notice notice-error" role="alert">
              <span>{topicModalError}</span>
            </div>
          ) : null}
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>Title</span>
              <input
                value={topicForm.title}
                onChange={(e) => setTopicForm({ ...topicForm, title: e.target.value })}
              />
            </label>
            <div className="form-field form-span-2">
              <span>Status</span>
              <CustomSelect
                id="topic-status-select"
                ariaLabel="Select topic status"
                value={topicForm.status}
                onChange={(next) => setTopicForm({ ...topicForm, status: next })}
                options={withCurrentOption(TOPIC_STATUS_OPTIONS, editingTopic?.status).map(
                  (status) => ({
                    value: status,
                    label: status.replace('_', ' '),
                  }),
                )}
              />
            </div>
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
            <button
              type="button"
              className="btn btn-secondary"
              disabled={savingTopic}
              onClick={() => setModal(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!topicForm.title.trim() || savingTopic}
              onClick={() => void saveTopic()}
            >
              {savingTopic ? 'Saving…' : 'Save topic'}
            </button>
          </div>
        </Modal>
      ) : null}

      {modal === 'content' ? (
        <Modal
          title={editingContent ? 'Edit content' : 'New content'}
          onClose={() => {
            if (!savingContent) setModal(null)
          }}
        >
          {contentModalError ? (
            <div className="inline-notice notice-error" role="alert">
              <span>{contentModalError}</span>
            </div>
          ) : null}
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
            <div className="form-field">
              <span>Status</span>
              <CustomSelect
                id="content-status-select"
                ariaLabel="Select content status"
                value={contentForm.status}
                onChange={(next) => setContentForm({ ...contentForm, status: next })}
                options={CONTENT_STATUS_OPTIONS.map((status) => ({
                  value: status,
                  label: status.replace('_', ' '),
                }))}
              />
            </div>
            <label className="form-field">
              <span>Target duration (seconds)</span>
              <input
                type="number"
                min={1}
                step={1}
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
            <button
              type="button"
              className="btn btn-secondary"
              disabled={savingContent}
              onClick={() => setModal(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!contentForm.title.trim() || !contentForm.topic_id || savingContent}
              onClick={() => void saveContent()}
            >
              {savingContent ? 'Saving…' : 'Save content'}
            </button>
          </div>
        </Modal>
      ) : null}

      {topicToDelete ? (
        <Modal
          title="Delete topic"
          subtitle={`Remove "${topicToDelete.title}" and any associated content pieces?`}
          onClose={() => {
            if (!deletingTopic) setTopicToDelete(null)
          }}
        >
          <p className="body-copy">This action removes the topic through the CodeAcademy API.</p>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={deletingTopic}
              onClick={() => setTopicToDelete(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={deletingTopic}
              onClick={() => void confirmDeleteTopic()}
            >
              {deletingTopic ? 'Deleting…' : 'Delete topic'}
            </button>
          </div>
        </Modal>
      ) : null}

      {contentToDelete ? (
        <Modal
          title="Delete content piece"
          subtitle={`Remove "${contentToDelete.title}" and any associated production runs?`}
          onClose={() => {
            if (!deletingContent) setContentToDelete(null)
          }}
        >
          <p className="body-copy">
            This action removes the content piece through the CodeAcademy API.
          </p>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={deletingContent}
              onClick={() => setContentToDelete(null)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={deletingContent}
              onClick={() => void confirmDeleteContent()}
            >
              {deletingContent ? 'Deleting…' : 'Delete content'}
            </button>
          </div>
        </Modal>
      ) : null}
    </AppShell>
  )
}
