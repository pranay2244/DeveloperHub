import { ArrowUpRight, Plus } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { EmptyState, LiveConnectionStatus, MetricCard, Panel } from '../components/ui/UiPrimitives'
import { getUpcomingEvents, todayIsoDate } from '../services/calendarRepository'
import type {
  CalendarEvent,
  ContentPiece,
  Project,
  Recording,
  RouteState,
  ServiceId,
  ServiceState,
  Topic,
} from '../types/domain'

function formatToday(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function OverviewPage({
  activeService,
  gameCutState,
  codeAcademyState,
  recordings,
  projects,
  topics,
  content,
  calendarEvents,
  onNavigate,
  onQuickCreateTopic,
  onQuickCreateContent,
  onQuickCreateReviewProject,
  onOpenCalendarCreate,
}: {
  activeService: ServiceId
  gameCutState: ServiceState
  codeAcademyState: ServiceState
  recordings: Recording[]
  projects: Project[]
  topics: Topic[]
  content: ContentPiece[]
  calendarEvents: CalendarEvent[]
  onNavigate: (next: RouteState) => void
  onQuickCreateTopic: () => void
  onQuickCreateContent: () => void
  onQuickCreateReviewProject: () => void
  onOpenCalendarCreate: () => void
}) {
  const hdrCount = recordings.filter((item) => item.hdr?.type).length
  const inProduction = content.filter((item) => item.status === 'in_production').length
  const serviceEvents = calendarEvents.filter((item) => item.service === activeService)
  const upcoming = getUpcomingEvents(serviceEvents, todayIsoDate(), 5)
  const activeServiceLabel = activeService === 'gamecut' ? 'GameCut' : 'CodeAcademy'

  const activityItems: Array<{
    id: string
    service: ServiceId
    label: string
    meta: string
    route: RouteState
  }> = [
    ...content.slice(0, 4).map((item) => ({
      id: `ca-c-${item.id}`,
      service: 'codeacademy' as const,
      label: item.title,
      meta: `${item.content_type.replace('_', ' ')} · ${item.status.replace('_', ' ')}`,
      route: { section: 'service', service: 'codeacademy', view: 'content' } as RouteState,
    })),
    ...recordings.slice(0, 4).map((item) => ({
      id: `gc-r-${item.id}`,
      service: 'gamecut' as const,
      label: item.filename,
      meta: `${item.video?.height ? `${item.video.height}p` : 'Video'} · ${item.hdr?.type || 'SDR'}${item.availability ? ` · ${item.availability}` : ''}`,
      route: { section: 'service', service: 'gamecut', view: 'recordings' } as RouteState,
    })),
  ].slice(0, 6)

  return (
    <div className="page-stack">
      <PageHeader
        title="Overview"
        meta={`${formatToday()} · Active service: ${activeServiceLabel}`}
        actions={
          activeService === 'gamecut' ? (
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
                disabled={!topics.length}
                onClick={onQuickCreateContent}
              >
                <Plus size={14} /> New Content
              </button>
            </>
          )
        }
      />

      <section className="kpi-grid kpi-grid-6" aria-label="Workspace summary metrics">
        <MetricCard
          label="Recordings"
          value={recordings.length}
          meta={`${hdrCount} HDR`}
          accent="gamecut"
        />
        <MetricCard
          label="GameCut projects"
          value={projects.length}
          meta="Active library"
          accent="gamecut"
        />
        <MetricCard
          label="Topics"
          value={topics.length}
          meta="CodeAcademy"
          accent="codeacademy"
        />
        <MetricCard
          label="Content pieces"
          value={content.length}
          meta={`${inProduction} in production`}
          accent="codeacademy"
        />
        <MetricCard
          label="Upcoming items"
          value={upcoming.length}
          meta={activeServiceLabel}
        />
        <MetricCard
          label="Services online"
          value={`${(gameCutState === 'online' ? 1 : 0) + (codeAcademyState === 'online' ? 1 : 0)} / 2`}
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
                      <span className="list-row-meta">{item.meta}</span>
                    </div>
                    <span className={`service-label tone-text-${item.service}`}>
                      {item.service === 'gamecut' ? 'GameCut' : 'CodeAcademy'}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState
                title="No activity yet"
                description="Recordings from GameCut and content pieces from CodeAcademy will appear here."
              />
            )}
          </Panel>

          <Panel title="Service status" meta="Primary APIs" flush>
            <div className="list-table">
              <div className="list-row">
                <div className="list-row-main">
                  <span className="list-row-title">GameCut API</span>
                  <span className="list-row-meta">Recordings and projects · port 8001</span>
                </div>
                <LiveConnectionStatus label="" state={gameCutState} />
              </div>
              <div className="list-row">
                <div className="list-row-main">
                  <span className="list-row-title">CodeAcademy API</span>
                  <span className="list-row-meta">Topics, content and runs · port 8000</span>
                </div>
                <LiveConnectionStatus label="" state={codeAcademyState} />
              </div>
            </div>
          </Panel>
        </div>

        <div className="col-stack">
          <Panel
            title="Upcoming reminders & deadlines"
            meta={`${activeServiceLabel} · ${upcoming.length} open`}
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
            {upcoming.length ? (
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
                        scope: activeService,
                      })
                    }
                  >
                    <div className="list-row-main">
                      <span className="list-row-title">{event.title}</span>
                      <span className="list-row-meta tabular">
                        {event.date}
                        {event.time ? ` · ${event.time}` : ''}
                        {' · '}
                        {event.type}
                      </span>
                    </div>
                    <span className={`service-label tone-text-${event.service}`}>
                      {activeServiceLabel}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState
                title={`No upcoming ${activeServiceLabel} events`}
                description={`Add a reminder, deadline, or target for ${activeServiceLabel}.`}
                action={
                  <button type="button" className="btn btn-secondary" onClick={onOpenCalendarCreate}>
                    <Plus size={14} /> Add event
                  </button>
                }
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
                      Inspect candidate clips, segments, and edit plans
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
                  disabled={!topics.length}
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
