import { ArrowUpRight, Plus, RefreshCw } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { EmptyState, LiveConnectionStatus, MetricCard, Panel } from '../components/ui/UiPrimitives'
import { getUpcomingEvents, todayIsoDate } from '../services/calendarRepository'
import {
  buildOverviewActivity,
  computeCodeAcademyStats,
  computeGameCutStats,
  computeVisionReviewStats,
  computeYouTubeSummary,
  formatCalendarScope,
  getLatestTimestamp,
  type CodeAcademyRunSummary,
  type OverviewSlice,
} from '../services/overviewAdapter.ts'
import type { AdaptedVisionReviewState } from '../services/visionReviewApi'
import type {
  CalendarEvent,
  ContentPiece,
  Project,
  Recording,
  RouteState,
  ServiceId,
  ServiceState,
  Topic,
  YouTubeAnalyticsBundle,
} from '../types/domain'
import type { VisionReviewSummary } from '../types/visionReview'

function formatToday(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatUpdatedAt(iso: string | null | undefined): string {
  if (!iso) return 'Not yet loaded'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function formatNumber(value: number | null): string {
  if (value === null) return '—'
  return value.toLocaleString()
}

function formatWatchTime(minutes: number | null): string {
  if (minutes === null) return '—'
  if (minutes >= 60) {
    return `${(minutes / 60).toFixed(1)}h`
  }
  return `${Math.round(minutes)}m`
}

function summarizeCountMap(map: Record<string, number>, maxEntries = 4): string {
  const entries = Object.entries(map)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxEntries)
  if (!entries.length) return 'None'
  return entries.map(([key, count]) => `${count} ${key.replace(/_/g, ' ')}`).join(' · ')
}

export function OverviewPage({
  activeService,
  isMockMode = false,
  gameCutState,
  codeAcademyState,
  isRefreshing = false,
  recordings,
  recordingsError = '',
  recordingsLoading = false,
  recordingsUpdatedAt = null,
  projects,
  projectsError = '',
  projectsLoading = false,
  projectsUpdatedAt = null,
  topics,
  topicsError = '',
  topicsLoading = false,
  content,
  contentError = '',
  contentLoading = false,
  codeAcademyUpdatedAt = null,
  calendarEvents,
  calendarLoading = false,
  calendarError = '',
  visionStateSlice,
  reviewsSlice,
  youtubeSlice,
  runSummarySlice,
  onRefresh,
  onRetryVisionReview,
  onRetryYouTube,
  onRetryRuns,
  onRetryCalendar,
  onNavigate,
  onQuickCreateTopic,
  onQuickCreateContent,
  onQuickCreateReviewProject,
  onOpenCalendarCreate,
}: {
  activeService: ServiceId
  isMockMode?: boolean
  gameCutState: ServiceState
  codeAcademyState: ServiceState
  isRefreshing?: boolean
  recordings: Recording[]
  recordingsError?: string
  recordingsLoading?: boolean
  recordingsUpdatedAt?: string | null
  projects: Project[]
  projectsError?: string
  projectsLoading?: boolean
  projectsUpdatedAt?: string | null
  topics: Topic[]
  topicsError?: string
  topicsLoading?: boolean
  content: ContentPiece[]
  contentError?: string
  contentLoading?: boolean
  codeAcademyUpdatedAt?: string | null
  calendarEvents: CalendarEvent[]
  calendarLoading?: boolean
  calendarError?: string
  visionStateSlice?: OverviewSlice<AdaptedVisionReviewState>
  reviewsSlice?: OverviewSlice<{ items: VisionReviewSummary[]; total: number }>
  youtubeSlice?: OverviewSlice<YouTubeAnalyticsBundle>
  runSummarySlice?: OverviewSlice<CodeAcademyRunSummary>
  onRefresh?: () => void
  onRetryVisionReview?: () => void
  onRetryYouTube?: () => void
  onRetryRuns?: () => void
  onRetryCalendar?: () => void
  onNavigate: (next: RouteState) => void
  onQuickCreateTopic: () => void
  onQuickCreateContent: () => void
  onQuickCreateReviewProject: () => void
  onOpenCalendarCreate: () => void
}) {
  const activeServiceLabel = activeService === 'gamecut' ? 'GameCut' : 'CodeAcademy'

  const recordingsAvailable = !recordingsError && !(recordingsLoading && !recordingsUpdatedAt)
  const projectsAvailable = !projectsError && !(projectsLoading && !projectsUpdatedAt)
  const topicsAvailable = !topicsError && !(topicsLoading && !codeAcademyUpdatedAt)
  const contentAvailable = !contentError && !(contentLoading && !codeAcademyUpdatedAt)
  const calendarAvailable = !calendarError && !calendarLoading

  const gameCutStats = computeGameCutStats(
    recordingsAvailable ? recordings : null,
    projectsAvailable ? projects : null,
  )
  const visionStats = computeVisionReviewStats(
    visionStateSlice?.data ?? null,
    reviewsSlice?.data ?? null,
  )
  const codeAcademyStats = computeCodeAcademyStats(
    topicsAvailable ? topics : null,
    contentAvailable ? content : null,
    runSummarySlice?.data ?? null,
  )
  const youtubeSummary = computeYouTubeSummary(youtubeSlice?.data ?? null)

  const upcoming = calendarAvailable ? getUpcomingEvents(calendarEvents, todayIsoDate(), 6) : []

  const activityItems = buildOverviewActivity({
    recordings: recordingsAvailable ? recordings : null,
    projects: projectsAvailable ? projects : null,
    reviews: reviewsSlice?.data?.items ?? null,
    candidates: visionStateSlice?.data?.candidates ?? null,
    content: contentAvailable ? content : null,
    topics: topicsAvailable ? topics : null,
    limit: 8,
  })

  const lastUpdated = getLatestTimestamp([
    recordingsUpdatedAt,
    projectsUpdatedAt,
    codeAcademyUpdatedAt,
    visionStateSlice?.updatedAt,
    reviewsSlice?.updatedAt,
    youtubeSlice?.updatedAt,
    runSummarySlice?.updatedAt,
  ])

  const servicesOnlineCount =
    (gameCutState === 'online' ? 1 : 0) + (codeAcademyState === 'online' ? 1 : 0)

  const visionLoading = Boolean(visionStateSlice?.loading || reviewsSlice?.loading)
  const visionHasError = Boolean(visionStateSlice?.error || reviewsSlice?.error)
  const visionErrorText = [visionStateSlice?.error, reviewsSlice?.error].filter(Boolean).join(' · ')
  const visionAnyData = Boolean(visionStateSlice?.data || reviewsSlice?.data)

  const pendingVisionCount =
    visionStats !== null
      ? visionStats.activeReviewsCount + visionStats.pendingCandidates
      : null

  const headerMetaParts = [formatToday(), `Active service: ${activeServiceLabel}`]
  if (lastUpdated) {
    headerMetaParts.push(`Updated ${formatUpdatedAt(lastUpdated)}`)
  }
  if (isMockMode) {
    headerMetaParts.push('Mock preview data')
  }

  return (
    <div className="page-stack">
      <PageHeader
        title="Overview"
        meta={headerMetaParts.join(' · ')}
        actions={
          <>
            {onRefresh ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isRefreshing}
                onClick={onRefresh}
              >
                <RefreshCw size={14} /> {isRefreshing ? 'Refreshing…' : 'Refresh'}
              </button>
            ) : null}
            {activeService === 'gamecut' ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={onOpenCalendarCreate}>
                  <Plus size={14} /> Reminder
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onQuickCreateReviewProject}
                >
                  <Plus size={14} /> New Review Project
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={onOpenCalendarCreate}>
                  <Plus size={14} /> Reminder
                </button>
                <button type="button" className="btn btn-secondary" onClick={onQuickCreateTopic}>
                  <Plus size={14} /> New Topic
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!topicsAvailable || !topics.length}
                  onClick={onQuickCreateContent}
                >
                  <Plus size={14} /> New Content
                </button>
              </>
            )}
          </>
        }
      />

      <section className="kpi-grid kpi-grid-6" aria-label="Workspace summary metrics">
        <MetricCard
          label="Recordings"
          value={recordingsAvailable ? recordings.length : '—'}
          meta={
            recordingsError
              ? 'Unavailable'
              : !recordingsAvailable
                ? 'Loading…'
                : `${gameCutStats?.hdrCount ?? 0} HDR · ${gameCutStats?.verifiedCount ?? 0} verified`
          }
          accent="gamecut"
        />
        <MetricCard
          label="GameCut projects"
          value={projectsAvailable ? projects.length : '—'}
          meta={
            projectsError
              ? 'Unavailable'
              : !projectsAvailable
                ? 'Loading…'
                : `${gameCutStats?.totalDeliverables ?? 0} deliverables`
          }
          accent="gamecut"
        />
        <MetricCard
          label="Vision Review"
          value={pendingVisionCount ?? '—'}
          meta={
            visionHasError && !visionAnyData
              ? 'Unavailable'
              : visionLoading && !visionAnyData
                ? 'Loading…'
                : reviewsSlice?.data
                  ? `${visionStats?.activeReviewsCount ?? 0} active reviews · ${visionStats?.pendingEditsTotal ?? 0} pending edits`
                  : reviewsSlice?.error
                    ? 'Reviews unavailable'
                    : `${visionStats?.pendingCandidates ?? 0} pending candidates`
          }
          accent="gamecut"
        />
        <MetricCard
          label="CodeAcademy"
          value={contentAvailable ? content.length : '—'}
          meta={
            contentError
              ? 'Unavailable'
              : !contentAvailable
                ? 'Loading…'
                : `${topicsAvailable ? topics.length : '—'} topics · ${codeAcademyStats?.inProductionCount ?? 0} in production`
          }
          accent="codeacademy"
        />
        <MetricCard
          label="Upcoming events"
          value={calendarAvailable ? upcoming.length : '—'}
          meta={
            calendarError
              ? 'Unavailable'
              : calendarLoading
                ? 'Loading…'
                : 'All services'
          }
        />
        <MetricCard
          label="Services online"
          value={
            gameCutState === 'checking' && codeAcademyState === 'checking'
              ? 'Checking'
              : `${servicesOnlineCount} / 2`
          }
          meta="GameCut · CodeAcademy"
        />
      </section>

      <div className="two-col-grid">
        <div className="col-stack">
          <Panel
            title="Recent activity"
            meta={`${activityItems.length} items`}
            flush
            action={
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onNavigate({ section: 'global', page: 'analytics', scope: activeService })
                }
              >
                Analytics <ArrowUpRight size={13} />
              </button>
            }
          >
            {activityItems.length ? (
              <div className="list-table">
                {activityItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="list-row list-row-clickable"
                    onClick={() => onNavigate(item.route)}
                  >
                    <div className="list-row-main">
                      <span className="list-row-title">{item.label}</span>
                      <span className="list-row-meta">
                        {item.meta}
                        {item.timestamp ? ` · ${formatUpdatedAt(item.timestamp)}` : ''}
                      </span>
                    </div>
                    <span className={`service-label tone-text-${item.service}`}>
                      {item.service === 'gamecut' ? 'GameCut' : 'CodeAcademy'}
                    </span>
                  </button>
                ))}
              </div>
            ) : recordingsLoading || projectsLoading || topicsLoading || contentLoading || visionLoading ? (
              <EmptyState
                title="Loading recent activity"
                description="Collecting latest records across DeveloperHub modules."
              />
            ) : recordingsError || projectsError || topicsError || contentError || visionHasError ? (
              <EmptyState
                title="Activity unavailable"
                description="One or more module APIs could not be reached. Retry to load recent activity."
                action={
                  onRefresh ? (
                    <button type="button" className="btn btn-secondary" onClick={onRefresh}>
                      <RefreshCw size={14} /> Retry
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <EmptyState
                title="No activity yet"
                description="Recordings, projects, reviews, topics, and content pieces will appear here as they are created."
              />
            )}
          </Panel>

          <Panel
            title="GameCut status summary"
            meta={
              recordingsError || projectsError
                ? 'Partial / unavailable'
                : gameCutStats
                  ? `${gameCutStats.totalRecordings} recordings · ${gameCutStats.totalProjects} projects`
                  : 'Loading…'
            }
            flush
            action={
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onNavigate({ section: 'service', service: 'gamecut', view: 'dashboard' })
                }
              >
                Open GameCut <ArrowUpRight size={13} />
              </button>
            }
          >
            {recordingsError && projectsError ? (
              <EmptyState
                title="GameCut data unavailable"
                description={`${recordingsError} · ${projectsError}`}
                action={
                  onRefresh ? (
                    <button type="button" className="btn btn-secondary" onClick={onRefresh}>
                      <RefreshCw size={14} /> Retry
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="list-table">
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'gamecut', view: 'recordings' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Recordings library</span>
                    <span className="list-row-meta">
                      {recordingsError
                        ? `Unavailable: ${recordingsError}`
                        : !recordingsAvailable
                          ? 'Loading recordings…'
                          : `${gameCutStats?.availableCount ?? 0} available · ${gameCutStats?.hdrCount ?? 0} HDR · ${gameCutStats?.verifiedCount ?? 0} verified${(gameCutStats?.missingOrOfflineCount ?? 0) > 0 ? ` · ${gameCutStats?.missingOrOfflineCount} missing/offline` : ''}`}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {recordingsAvailable ? recordings.length : '—'}
                  </span>
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'gamecut', view: 'projects' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Projects & deliverables</span>
                    <span className="list-row-meta">
                      {projectsError
                        ? `Unavailable: ${projectsError}`
                        : !projectsAvailable
                          ? 'Loading projects…'
                          : `${summarizeCountMap(gameCutStats?.projectStatusCounts ?? {})} · ${gameCutStats?.publishedDeliverables ?? 0}/${gameCutStats?.totalDeliverables ?? 0} deliverables published`}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {projectsAvailable ? projects.length : '—'}
                  </span>
                </button>
              </div>
            )}
          </Panel>

          <Panel
            title="CodeAcademy production progress"
            meta={
              topicsError || contentError
                ? 'Partial / unavailable'
                : codeAcademyStats
                  ? `${codeAcademyStats.totalContent} pieces · ${codeAcademyStats.totalTopics} topics`
                  : 'Loading…'
            }
            flush
            action={
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onNavigate({ section: 'service', service: 'codeacademy', view: 'runs' })
                }
              >
                Open runs <ArrowUpRight size={13} />
              </button>
            }
          >
            {topicsError && contentError ? (
              <EmptyState
                title="CodeAcademy data unavailable"
                description={`${topicsError} · ${contentError}`}
                action={
                  onRefresh ? (
                    <button type="button" className="btn btn-secondary" onClick={onRefresh}>
                      <RefreshCw size={14} /> Retry
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="list-table">
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'codeacademy', view: 'topics' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Topics</span>
                    <span className="list-row-meta">
                      {topicsError
                        ? `Unavailable: ${topicsError}`
                        : !topicsAvailable
                          ? 'Loading topics…'
                          : `${codeAcademyStats?.activeTopics ?? 0} active of ${codeAcademyStats?.totalTopics ?? 0}`}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {topicsAvailable ? topics.length : '—'}
                  </span>
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'codeacademy', view: 'content' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Content pipeline</span>
                    <span className="list-row-meta">
                      {contentError
                        ? `Unavailable: ${contentError}`
                        : !contentAvailable
                          ? 'Loading content…'
                          : summarizeCountMap(codeAcademyStats?.contentStatusCounts ?? {})}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {contentAvailable ? content.length : '—'}
                  </span>
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'codeacademy', view: 'runs' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Production runs</span>
                    <span className="list-row-meta">
                      {runSummarySlice?.error
                        ? `Unavailable: ${runSummarySlice.error}`
                        : runSummarySlice?.loading && !runSummarySlice.data
                          ? 'Checking production runs…'
                          : runSummarySlice?.data
                            ? `${summarizeCountMap(runSummarySlice.data.statusCounts)}${
                                runSummarySlice.data.isPartial
                                  ? ` (first ${runSummarySlice.data.checkedContentCount} of ${runSummarySlice.data.totalContentCount} pieces)`
                                  : ''
                              }${
                                runSummarySlice.data.failedContentCount > 0
                                  ? ` · ${runSummarySlice.data.failedContentCount} failed to load`
                                  : ''
                              }`
                            : 'Open Runs to inspect workflows'}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {runSummarySlice?.data ? runSummarySlice.data.totalRuns : '—'}
                  </span>
                </button>
                {runSummarySlice?.error && onRetryRuns ? (
                  <div className="list-row">
                    <span className="list-row-meta">Could not aggregate production runs.</span>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryRuns}>
                      Retry
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </Panel>

          <Panel title="Service status" meta="Primary APIs" flush>
            <div className="list-table">
              <div className="list-row">
                <div className="list-row-main">
                  <span className="list-row-title">GameCut API</span>
                  <span className="list-row-meta">
                    Recordings, projects, Vision Review · port 8001
                  </span>
                </div>
                <LiveConnectionStatus label="" state={gameCutState} />
              </div>
              <div className="list-row">
                <div className="list-row-main">
                  <span className="list-row-title">CodeAcademy API</span>
                  <span className="list-row-meta">
                    Topics, content, runs & workflows · port 8000
                  </span>
                </div>
                <LiveConnectionStatus label="" state={codeAcademyState} />
              </div>
            </div>
          </Panel>
        </div>

        <div className="col-stack">
          <Panel
            title="Upcoming reminders & deadlines"
            meta={
              calendarError
                ? 'Unavailable'
                : calendarLoading
                  ? 'Loading…'
                  : `${upcoming.length} upcoming`
            }
            flush
            action={
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onNavigate({ section: 'global', page: 'calendar', scope: activeService })
                }
              >
                Open calendar <ArrowUpRight size={13} />
              </button>
            }
          >
            {calendarLoading && !calendarEvents.length ? (
              <EmptyState
                title="Loading calendar events"
                description="Fetching upcoming reminders and deadlines."
              />
            ) : calendarError ? (
              <EmptyState
                title="Calendar unavailable"
                description={calendarError}
                action={
                  onRetryCalendar ? (
                    <button type="button" className="btn btn-secondary" onClick={onRetryCalendar}>
                      <RefreshCw size={14} /> Retry
                    </button>
                  ) : undefined
                }
              />
            ) : upcoming.length ? (
              <div className="list-table">
                {upcoming.map((event) => (
                  <button
                    key={event.id}
                    type="button"
                    className="list-row list-row-clickable"
                    onClick={() =>
                      onNavigate({
                        section: 'global',
                        page: 'calendar',
                        scope:
                          event.service === 'gamecut' || event.service === 'codeacademy'
                            ? event.service
                            : undefined,
                      })
                    }
                  >
                    <div className="list-row-main">
                      <span className="list-row-title">{event.title}</span>
                      <span className="list-row-meta tabular">
                        {event.date}
                        {event.time ? ` · ${event.time}` : ' · All day'}
                        {' · '}
                        {event.type}
                      </span>
                    </div>
                    <span className={`service-label tone-text-${event.service}`}>
                      {formatCalendarScope(event)}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState
                title="No upcoming events"
                description="Add a reminder, deadline, or publishing target to keep track of upcoming work."
                action={
                  <button type="button" className="btn btn-secondary" onClick={onOpenCalendarCreate}>
                    <Plus size={14} /> Add event
                  </button>
                }
              />
            )}
          </Panel>

          <Panel
            title="Vision Review pending work"
            meta={
              visionHasError && !visionAnyData
                ? 'Unavailable'
                : visionStats
                  ? `${visionStats.totalReviews} reviews · ${visionStats.totalCandidates} candidates`
                  : 'Loading…'
            }
            flush
            action={
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onNavigate({ section: 'service', service: 'gamecut', view: 'vision-review' })
                }
              >
                Open review <ArrowUpRight size={13} />
              </button>
            }
          >
            {visionLoading && !visionAnyData ? (
              <EmptyState
                title="Loading Vision Review queue"
                description="Checking active reviews and legacy candidates."
              />
            ) : visionHasError && !visionAnyData ? (
              <EmptyState
                title="Vision Review unavailable"
                description={visionErrorText}
                action={
                  onRetryVisionReview ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={onRetryVisionReview}
                    >
                      <RefreshCw size={14} /> Retry
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <div className="list-table">
                {visionHasError ? (
                  <div className="list-row" role="alert">
                    <span className="list-row-meta">Partial data: {visionErrorText}</span>
                    {onRetryVisionReview ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={onRetryVisionReview}
                      >
                        Retry
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <div className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">Reviews status</span>
                    <span className="list-row-meta">
                      {reviewsSlice?.data
                        ? `${summarizeCountMap(visionStats?.reviewLifecycleCounts ?? {})}${(visionStats?.aiActiveReviews ?? 0) > 0 ? ` · ${visionStats?.aiActiveReviews} AI queued/running` : ''}${visionStats?.reviewsTruncated ? ' (first 200 shown)' : ''}`
                        : 'Unavailable'}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {reviewsSlice?.data ? visionStats?.totalReviews ?? 0 : '—'}
                  </span>
                </div>

                <div className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">Legacy candidates</span>
                    <span className="list-row-meta">
                      {visionStateSlice?.data
                        ? summarizeCountMap(visionStats?.candidateStatusCounts ?? {})
                        : 'Unavailable'}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {visionStateSlice?.data ? visionStats?.totalCandidates ?? 0 : '—'}
                  </span>
                </div>

                {visionStats?.pendingReviews.map((review) => (
                  <button
                    key={`pending-rev-${review.id}`}
                    type="button"
                    className="list-row list-row-clickable"
                    onClick={() =>
                      onNavigate({
                        section: 'service',
                        service: 'gamecut',
                        view: 'vision-review',
                        reviewId: String(review.id),
                      })
                    }
                  >
                    <div className="list-row-main">
                      <span className="list-row-title">{review.name}</span>
                      <span className="list-row-meta">
                        Review · {review.lifecycle_status.replace(/_/g, ' ')} ·{' '}
                        {review.pending_edit_count} pending edit
                        {review.pending_edit_count === 1 ? '' : 's'}
                      </span>
                    </div>
                    <ArrowUpRight size={14} className="muted-icon" />
                  </button>
                ))}

                {!visionStats?.pendingReviews.length &&
                  visionStats?.pendingCandidateItems.map((cand) => (
                    <button
                      key={`pending-cand-${cand.candidate_key}`}
                      type="button"
                      className="list-row list-row-clickable"
                      onClick={() =>
                        onNavigate({
                          section: 'service',
                          service: 'gamecut',
                          view: 'vision-review',
                          candidateId: cand.candidate_key,
                        })
                      }
                    >
                      <div className="list-row-main">
                        <span className="list-row-title">{cand.title}</span>
                        <span className="list-row-meta">
                          Candidate · {cand.review_status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <ArrowUpRight size={14} className="muted-icon" />
                    </button>
                  ))}

                {visionStats &&
                !visionStats.pendingReviews.length &&
                !visionStats.pendingCandidateItems.length &&
                !visionHasError ? (
                  <EmptyState
                    title="No pending review work"
                    description="All Vision Review items are resolved or none have been created yet."
                  />
                ) : null}
              </div>
            )}
          </Panel>

          <Panel
            title="YouTube Analytics"
            meta={
              youtubeSlice?.error
                ? 'Unavailable'
                : youtubeSummary
                  ? `${youtubeSummary.periodDays}-day cached window · ${youtubeSummary.cacheStatus}`
                  : 'Loading…'
            }
            flush
            action={
              <button
                type="button"
                className="text-btn"
                onClick={() =>
                  onNavigate({ section: 'global', page: 'analytics', scope: activeService })
                }
              >
                Open analytics <ArrowUpRight size={13} />
              </button>
            }
          >
            {youtubeSlice?.loading && !youtubeSummary ? (
              <EmptyState
                title="Loading YouTube Analytics"
                description="Checking cached YouTube Analytics summary."
              />
            ) : youtubeSlice?.error ? (
              <EmptyState
                title="YouTube Analytics unavailable"
                description={youtubeSlice.error}
                action={
                  onRetryYouTube ? (
                    <button type="button" className="btn btn-secondary" onClick={onRetryYouTube}>
                      <RefreshCw size={14} /> Retry
                    </button>
                  ) : undefined
                }
              />
            ) : youtubeSummary && !youtubeSummary.configured ? (
              <EmptyState
                title="YouTube Analytics setup required"
                description={
                  youtubeSummary.missingPrerequisites.length
                    ? `Missing prerequisites: ${youtubeSummary.missingPrerequisites.join(', ')}.`
                    : youtubeSummary.errorMessage ||
                      'Configure YouTube OAuth credentials and channel IDs on the backend to enable analytics.'
                }
              />
            ) : youtubeSummary ? (
              <div className="list-table">
                <div className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">Views ({youtubeSummary.periodDays}d)</span>
                    <span className="list-row-meta">
                      {youtubeSummary.channelsWithMetrics}/{youtubeSummary.channelCount} channels
                      cached
                      {youtubeSummary.isStale ? ' · Stale cache' : ''}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {formatNumber(youtubeSummary.totalViews)}
                  </span>
                </div>
                <div className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">Watch time</span>
                    <span className="list-row-meta">
                      Last fetched {formatUpdatedAt(youtubeSummary.lastFetchedAt)}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {formatWatchTime(youtubeSummary.totalWatchTimeMinutes)}
                  </span>
                </div>
                <div className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">Net subscribers</span>
                    <span className="list-row-meta">
                      {youtubeSummary.errorMessage || 'Cached channel total'}
                    </span>
                  </div>
                  <span className="row-meta-right tabular">
                    {formatNumber(youtubeSummary.totalNetSubscribers)}
                  </span>
                </div>
              </div>
            ) : (
              <EmptyState
                title="No cached YouTube Analytics"
                description="Open Analytics to check channel configuration and refresh cached data."
              />
            )}
          </Panel>

          <Panel title="Quick workflows" meta={activeServiceLabel} flush>
            {activeService === 'gamecut' ? (
              <div className="list-table">
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={onQuickCreateReviewProject}
                >
                  <div className="list-row-main">
                    <span className="list-row-title">New Review Project</span>
                    <span className="list-row-meta">
                      Group recordings for full-length videos and Shorts
                    </span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'gamecut', view: 'vision-review' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Vision Review</span>
                    <span className="list-row-meta">
                      Inspect reviews, candidates, and edit plans
                    </span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'gamecut', view: 'recordings' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">GameCut recordings</span>
                    <span className="list-row-meta">Browse library metadata and HDR captures</span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'gamecut', view: 'projects' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Projects</span>
                    <span className="list-row-meta">
                      Manage GameCut projects and review bundles
                    </span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
              </div>
            ) : (
              <div className="list-table">
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={onQuickCreateTopic}
                >
                  <div className="list-row-main">
                    <span className="list-row-title">New Topic</span>
                    <span className="list-row-meta">Add a new idea to the topic backlog</span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  disabled={!topicsAvailable || !topics.length}
                  onClick={onQuickCreateContent}
                >
                  <div className="list-row-main">
                    <span className="list-row-title">New Content</span>
                    <span className="list-row-meta">
                      Create a long-form video, short, or demo piece
                    </span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'codeacademy', view: 'topics' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">CodeAcademy topics</span>
                    <span className="list-row-meta">Manage educational topic backlog</span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
                <button
                  type="button"
                  className="list-row list-row-clickable"
                  onClick={() =>
                    onNavigate({ section: 'service', service: 'codeacademy', view: 'runs' })
                  }
                >
                  <div className="list-row-main">
                    <span className="list-row-title">Production runs</span>
                    <span className="list-row-meta">
                      Start, complete, and approve workflow stages
                    </span>
                  </div>
                  <ArrowUpRight size={14} className="muted-icon" />
                </button>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}
