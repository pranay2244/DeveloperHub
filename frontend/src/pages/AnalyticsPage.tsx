import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Info, RefreshCw } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect } from '../components/ui/SelectControls'
import {
  BarChart,
  EmptyState,
  MetricCard,
  Panel,
  ProgressList,
  SegmentedControl,
} from '../components/ui/UiPrimitives'
import { PublishedVideosPanel } from '../components/analytics/PublishedVideosPanel'
import { analyticsApi } from '../services/analyticsApi'
import {
  analyticsRepository,
  buildCombinedSummary,
  getScopeLabel,
} from '../services/analyticsRepository'
import type {
  AnalyticsCacheStatus,
  AnalyticsFixturesBundle,
  ScopeFilter,
  YouTubeAnalyticsBundle,
  YouTubeChannelAnalytics,
  YouTubeSnapshot,
} from '../types/domain'

const PERIOD_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '28', label: '28 days' },
  { value: '56', label: '56 days' },
  { value: '90', label: '90 days' },
]

const CACHE_STATUS_LABELS: Record<AnalyticsCacheStatus, string> = {
  fresh: 'Cached (fresh)',
  refreshed: 'Live refreshed',
  stale: 'Stale cache',
  unavailable: 'Not available',
}

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString()
}

function formatWatchHours(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '—'
  return `${(minutes / 60).toFixed(1)}h`
}

function formatDurationSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—'
  const total = Math.round(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function formatSigned(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const rounded = Math.round(value)
  return rounded > 0 ? `+${rounded.toLocaleString()}` : rounded.toLocaleString()
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never'
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

export function AnalyticsPage({
  scope,
  isMockMode = false,
  onScopeChange,
}: {
  scope: ScopeFilter
  isMockMode?: boolean
  onScopeChange: (next: ScopeFilter) => void
}) {
  if (isMockMode) {
    return <MockAnalyticsView scope={scope} onScopeChange={onScopeChange} />
  }
  return <LiveYouTubeAnalyticsView scope={scope} onScopeChange={onScopeChange} />
}

function LiveYouTubeAnalyticsView({
  scope,
  onScopeChange,
}: {
  scope: ScopeFilter
  onScopeChange: (next: ScopeFilter) => void
}) {
  const [periodDays, setPeriodDays] = useState<number>(56)
  const [selectedChannelKey, setSelectedChannelKey] = useState<string>('')
  const [bundle, setBundle] = useState<YouTubeAnalyticsBundle | null>(null)
  const [snapshots, setSnapshots] = useState<YouTubeSnapshot[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [snapshotsError, setSnapshotsError] = useState('')
  const [error, setError] = useState('')

  const loadAnalytics = useCallback(
    async (options: { forceRefresh?: boolean } = {}) => {
      if (options.forceRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError('')
      try {
        const data = options.forceRefresh
          ? await analyticsApi.refreshYouTubeAnalytics({ scope, periodDays })
          : await analyticsApi.getYouTubeAnalytics({ scope, periodDays })
        setBundle(data)
        setSelectedChannelKey((prev) => {
          if (prev && data.channels.some((c) => c.channel_key === prev)) return prev
          return data.channels[0]?.channel_key ?? ''
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [scope, periodDays],
  )

  useEffect(() => {
    void loadAnalytics({ forceRefresh: false })
  }, [loadAnalytics])

  const activeChannel: YouTubeChannelAnalytics | null = useMemo(() => {
    if (!bundle || bundle.channels.length === 0) return null
    return bundle.channels.find((c) => c.channel_key === selectedChannelKey) ?? bundle.channels[0]
  }, [bundle, selectedChannelKey])

  useEffect(() => {
    if (!activeChannel || !activeChannel.fetched_at) {
      setSnapshots([])
      setSnapshotsError('')
      return
    }
    let cancelled = false
    setSnapshotsError('')
    analyticsApi
      .listChannelSnapshots(activeChannel.channel_key, { periodDays, limit: 15 })
      .then((page) => {
        if (!cancelled) setSnapshots(page.items)
      })
      .catch((err) => {
        if (!cancelled) {
          setSnapshots([])
          setSnapshotsError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      cancelled = true
    }
  }, [activeChannel?.channel_key, activeChannel?.fetched_at, periodDays])

  const headerMeta = bundle
    ? `${getScopeLabel(scope)} · Last ${periodDays} days · ${CACHE_STATUS_LABELS[bundle.cache_status]}${bundle.last_fetched_at ? ` · Updated ${formatTimestamp(bundle.last_fetched_at)}` : ''}`
    : `${getScopeLabel(scope)} · Loading YouTube Analytics...`

  return (
    <div className="page-stack">
      <PageHeader
        title="Analytics"
        meta={headerMeta}
        actions={
          <div className="row-actions">
            <SegmentedControl<ScopeFilter>
              ariaLabel="Analytics service scope"
              compact
              value={scope}
              onChange={onScopeChange}
              options={[
                { value: 'all', label: 'All Services' },
                { value: 'gamecut', label: 'GameCut' },
                { value: 'codeacademy', label: 'CodeAcademy' },
              ]}
            />
            <SegmentedControl<string>
              ariaLabel="Analytics period window"
              compact
              value={String(periodDays)}
              onChange={(next) => setPeriodDays(Number(next))}
              options={PERIOD_OPTIONS}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={loading || refreshing}
              onClick={() => void loadAnalytics({ forceRefresh: true })}
            >
              <RefreshCw size={13} className={refreshing ? 'spin' : undefined} />{' '}
              {refreshing ? 'Reloading...' : 'Reload'}
            </button>
          </div>
        }
      />

      {error ? (
        <div className="inline-notice notice-error" role="alert">
          <AlertTriangle size={14} />
          <span>Could not load YouTube Analytics: {error}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadAnalytics({ forceRefresh: false })}
          >
            Retry
          </button>
        </div>
      ) : null}

      {bundle?.is_stale ? (
        <div className="inline-notice notice-error" role="alert">
          <AlertTriangle size={14} />
          <span>
            Showing <strong>stale cached data</strong> from{' '}
            {formatTimestamp(bundle.last_fetched_at)} because the latest YouTube refresh failed
            {bundle.error_message ? `: ${bundle.error_message}` : '.'}
          </span>
        </div>
      ) : null}

      {loading && !bundle ? (
        <Panel title="YouTube Analytics" meta="Loading cached or live data">
          <p className="vr-note">Loading YouTube Analytics...</p>
        </Panel>
      ) : bundle && bundle.channels.length === 0 ? (
        <Panel
          title={bundle.configured ? 'No channels configured' : 'YouTube Analytics setup required'}
          meta={bundle.configured ? getScopeLabel(scope) : 'OAuth credentials missing'}
        >
          <EmptyState
            title={
              bundle.configured
                ? `No YouTube channels configured for ${getScopeLabel(scope)}`
                : 'Live YouTube Analytics is not configured yet'
            }
            description={
              bundle.error_message ??
              'Configure Google OAuth credentials and authorized channels on the backend to load real YouTube metrics. No illustrative values are shown in real mode.'
            }
          />
          {bundle.missing_prerequisites.length > 0 ? (
            <div className="vr-diff-section">
              <span className="vr-subtle-label">Missing backend prerequisites</span>
              <ul>
                {bundle.missing_prerequisites.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </Panel>
      ) : bundle && activeChannel ? (
        <>
          {bundle.channels.length > 1 ? (
            <Panel title="Channel selection" meta={`${bundle.channels.length} channels`}>
              <CustomSelect
                ariaLabel="Select YouTube channel"
                value={activeChannel.channel_key}
                onChange={setSelectedChannelKey}
                options={bundle.channels.map((ch) => ({
                  value: ch.channel_key,
                  label: `${ch.channel_title ?? ch.label} (${ch.service_scope})`,
                }))}
              />
            </Panel>
          ) : null}

          {activeChannel.error_code && !activeChannel.is_stale ? (
            <div className="inline-notice notice-error" role="alert">
              <AlertTriangle size={14} />
              <span>
                {activeChannel.label}: {activeChannel.error_message ?? activeChannel.error_code}
              </span>
            </div>
          ) : null}

          {activeChannel.metrics ? (
            <>
              <section className="kpi-grid kpi-grid-4">
                <MetricCard
                  label="Views"
                  value={formatNumber(activeChannel.metrics.views)}
                  meta={
                    activeChannel.period_start && activeChannel.period_end
                      ? `${activeChannel.period_start} → ${activeChannel.period_end}`
                      : `Last ${activeChannel.period_days} days`
                  }
                  accent={activeChannel.service_scope === 'codeacademy' ? 'codeacademy' : 'gamecut'}
                />
                <MetricCard
                  label="Watch time"
                  value={formatWatchHours(activeChannel.metrics.watch_time_minutes)}
                  meta={
                    activeChannel.metrics.average_view_duration_seconds !== null
                      ? `Avg duration ${formatDurationSeconds(activeChannel.metrics.average_view_duration_seconds)}`
                      : 'Average duration unavailable'
                  }
                  accent={activeChannel.service_scope === 'codeacademy' ? 'codeacademy' : 'gamecut'}
                />
                <MetricCard
                  label="Net subscribers"
                  value={formatSigned(activeChannel.metrics.net_subscribers)}
                  meta={
                    activeChannel.metrics.subscriber_count_total !== null
                      ? `${formatNumber(activeChannel.metrics.subscriber_count_total)} total subscribers`
                      : 'Total subscriber count unavailable'
                  }
                />
                <MetricCard
                  label="Channel videos"
                  value={formatNumber(activeChannel.metrics.video_count_total)}
                  meta={
                    activeChannel.metrics.total_view_count !== null
                      ? `${formatNumber(activeChannel.metrics.total_view_count)} lifetime views`
                      : 'Lifetime views unavailable'
                  }
                />
              </section>

              {activeChannel.metrics.unavailable_metrics.length > 0 ? (
                <div className="inline-notice" role="note">
                  <Info size={14} />
                  <span>
                    Unavailable from YouTube API for this channel/period:{' '}
                    {activeChannel.metrics.unavailable_metrics.join(', ')}.
                  </span>
                </div>
              ) : null}

              <div className="two-col-grid">
                <Panel
                  title="Daily views"
                  meta={`${activeChannel.channel_title ?? activeChannel.label} · ${CACHE_STATUS_LABELS[activeChannel.cache_status]}`}
                >
                  {activeChannel.daily_series.length > 0 ? (
                    <BarChart
                      data={activeChannel.daily_series.slice(-14).map((pt) => ({
                        label: pt.day.slice(5),
                        primary: pt.views ?? 0,
                      }))}
                      primaryLabel="Views"
                      primaryTone={
                        activeChannel.service_scope === 'codeacademy' ? 'codeacademy' : 'gamecut'
                      }
                    />
                  ) : (
                    <EmptyState title="No daily view data returned for this period." />
                  )}
                </Panel>

                <Panel
                  title="Daily watch time (minutes)"
                  meta={`Updated ${formatTimestamp(activeChannel.fetched_at)}`}
                >
                  {activeChannel.daily_series.length > 0 ? (
                    <BarChart
                      data={activeChannel.daily_series.slice(-14).map((pt) => ({
                        label: pt.day.slice(5),
                        primary: Math.round(pt.watch_time_minutes ?? 0),
                      }))}
                      primaryLabel="Watch min"
                      primaryTone={
                        activeChannel.service_scope === 'codeacademy' ? 'codeacademy' : 'gamecut'
                      }
                    />
                  ) : (
                    <EmptyState title="No daily watch-time data returned for this period." />
                  )}
                </Panel>
              </div>

              <Panel
                title="Historical snapshots"
                meta={`${snapshots.length} recent ${snapshots.length === 1 ? 'snapshot' : 'snapshots'} persisted`}
                flush
              >
                {snapshotsError ? (
                  <div className="inline-notice notice-error gc-inline-notice-inset" role="alert">
                    <span>Could not load historical snapshots: {snapshotsError}</span>
                  </div>
                ) : snapshots.length > 0 ? (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Fetched at</th>
                          <th>Period</th>
                          <th className="num">Views</th>
                          <th className="num">Watch time</th>
                          <th className="num">Net subs</th>
                          <th className="num">Total subs</th>
                        </tr>
                      </thead>
                      <tbody>
                        {snapshots.map((snap) => (
                          <tr key={snap.id}>
                            <td className="tabular">{formatTimestamp(snap.fetched_at)}</td>
                            <td className="tabular">
                              {snap.period_start} → {snap.period_end}
                            </td>
                            <td className="num tabular">{formatNumber(snap.views)}</td>
                            <td className="num tabular">
                              {formatWatchHours(snap.watch_time_minutes)}
                            </td>
                            <td className="num tabular">{formatSigned(snap.net_subscribers)}</td>
                            <td className="num tabular">
                              {formatNumber(snap.subscriber_count_total)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState title="No historical snapshots stored yet." />
                )}
              </Panel>
            </>
          ) : (
            <Panel title={activeChannel.label} meta={CACHE_STATUS_LABELS[activeChannel.cache_status]}>
              <EmptyState
                title="No cached analytics available yet"
                description={
                  activeChannel.error_message ??
                  'Click Reload after configuring valid YouTube OAuth credentials.'
                }
              />
            </Panel>
          )}
        </>
      ) : null}

      {bundle?.configured ? (
        <PublishedVideosPanel
          scope={scope}
          periodDays={periodDays}
          channels={bundle.channels}
        />
      ) : null}
    </div>
  )
}

function MockAnalyticsView({
  scope,
  onScopeChange,
}: {
  scope: ScopeFilter
  onScopeChange: (next: ScopeFilter) => void
}) {
  const [bundle, setBundle] = useState<AnalyticsFixturesBundle | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    analyticsRepository
      .loadBundle()
      .then((data) => {
        if (!cancelled) setBundle(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <div className="page-stack">
        <PageHeader title="Analytics" meta="Could not load analytics data" />
        <div className="inline-notice notice-error">{error}</div>
      </div>
    )
  }

  if (!bundle) {
    return (
      <div className="page-stack">
        <PageHeader title="Analytics" meta="Loading mock preview metrics..." />
      </div>
    )
  }

  const combined = buildCombinedSummary(bundle)

  return (
    <div className="page-stack">
      <PageHeader
        title="Analytics"
        meta={`${getScopeLabel(scope)} · ${bundle.gamecut.periodLabel} · Mock preview`}
        actions={
          <SegmentedControl<ScopeFilter>
            ariaLabel="Analytics service scope"
            compact
            value={scope}
            onChange={onScopeChange}
            options={[
              { value: 'all', label: 'All Services' },
              { value: 'gamecut', label: 'GameCut' },
              { value: 'codeacademy', label: 'CodeAcademy' },
            ]}
          />
        }
      />

      <div className="inline-notice" role="note">
        <Info size={14} />
        <span>
          Mock preview mode — showing illustrative local fixture data, not live YouTube API data.
          Connect the unified backend with YouTube OAuth credentials to load real analytics.
        </span>
      </div>

      {scope === 'all' ? (
        <>
          <section className="kpi-grid kpi-grid-4">
            <MetricCard
              label="Total published"
              value={combined.totalPublished}
              meta="GameCut + CodeAcademy"
            />
            <MetricCard
              label="In pipeline"
              value={combined.totalInPipeline}
              meta="Processed / produced, not yet published"
            />
            <MetricCard
              label="GameCut processed"
              value={combined.gamecut.videosProcessed}
              meta={`${combined.gamecut.videosPublished} published`}
              accent="gamecut"
            />
            <MetricCard
              label="CodeAcademy content"
              value={combined.codeacademy.contentProduced}
              meta={`${combined.codeacademy.videosPublished} published`}
              accent="codeacademy"
            />
          </section>

          <div className="two-col-grid">
            <Panel title="Publishing frequency" meta="Weekly output (mock)">
              <BarChart
                data={combined.publishingFrequency.map((pt) => ({
                  label: pt.period,
                  primary: pt.gamecut,
                  secondary: pt.codeacademy,
                }))}
                primaryLabel="GameCut"
                secondaryLabel="CodeAcademy"
                primaryTone="gamecut"
                secondaryTone="codeacademy"
              />
            </Panel>
            <Panel title="Publishing days" meta="Distribution by weekday (mock)">
              <BarChart
                data={combined.publishingDays.map((pt) => ({
                  label: pt.day,
                  primary: pt.gamecut,
                  secondary: pt.codeacademy,
                }))}
                primaryLabel="GameCut"
                secondaryLabel="CodeAcademy"
                primaryTone="gamecut"
                secondaryTone="codeacademy"
              />
            </Panel>
          </div>

          <div className="two-col-grid">
            <Panel
              title="GameCut pipeline progress"
              meta={`${combined.gamecut.videosPublished} / ${combined.gamecut.videosProcessed} published`}
            >
              <ProgressList stages={combined.gamecut.pipelineProgress} tone="gamecut" />
            </Panel>
            <Panel
              title="CodeAcademy pipeline progress"
              meta={`${combined.codeacademy.videosPublished} published`}
            >
              <ProgressList stages={combined.codeacademy.pipelineProgress} tone="codeacademy" />
            </Panel>
          </div>
        </>
      ) : null}

      {scope === 'gamecut' ? (
        <>
          <section className="kpi-grid kpi-grid-4">
            <MetricCard
              label="Videos processed"
              value={bundle.gamecut.videosProcessed}
              meta={bundle.gamecut.periodLabel}
              accent="gamecut"
            />
            <MetricCard
              label="Videos edited"
              value={bundle.gamecut.videosEdited}
              meta="Ready for review / publish"
              accent="gamecut"
            />
            <MetricCard
              label="Videos published"
              value={bundle.gamecut.videosPublished}
              meta="Completed releases"
              accent="gamecut"
            />
            <MetricCard
              label="Avg turnaround"
              value={`${bundle.gamecut.avgTurnaroundDays}d`}
              meta="Ingest to publish (mock)"
            />
          </section>

          <div className="two-col-grid">
            <Panel title="Publishing frequency" meta="GameCut weekly cadence (mock)">
              <BarChart
                data={bundle.gamecut.publishingFrequency.map((pt) => ({
                  label: pt.period,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="gamecut"
              />
            </Panel>
            <Panel title="Publishing days" meta="Releases by weekday (mock)">
              <BarChart
                data={bundle.gamecut.publishingDays.map((pt) => ({
                  label: pt.day,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="gamecut"
              />
            </Panel>
          </div>

          <Panel title="Production pipeline progress" meta="GameCut workflow stages (mock)">
            <ProgressList stages={bundle.gamecut.pipelineProgress} tone="gamecut" />
          </Panel>
        </>
      ) : null}

      {scope === 'codeacademy' ? (
        <>
          <section className="kpi-grid kpi-grid-4">
            <MetricCard
              label="Topics created"
              value={bundle.codeacademy.topicsCreated}
              meta={bundle.codeacademy.periodLabel}
              accent="codeacademy"
            />
            <MetricCard
              label="Content produced"
              value={bundle.codeacademy.contentProduced}
              meta="Scripts & recordings"
              accent="codeacademy"
            />
            <MetricCard
              label="Videos published"
              value={bundle.codeacademy.videosPublished}
              meta="Completed releases"
              accent="codeacademy"
            />
            <MetricCard
              label="Avg run duration"
              value={`${bundle.codeacademy.avgRunCompletionDays}d`}
              meta="Start to approval (mock)"
            />
          </section>

          <div className="two-col-grid">
            <Panel title="Publishing frequency" meta="CodeAcademy weekly cadence (mock)">
              <BarChart
                data={bundle.codeacademy.publishingFrequency.map((pt) => ({
                  label: pt.period,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="codeacademy"
              />
            </Panel>
            <Panel title="Publishing days" meta="Releases by weekday (mock)">
              <BarChart
                data={bundle.codeacademy.publishingDays.map((pt) => ({
                  label: pt.day,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="codeacademy"
              />
            </Panel>
          </div>

          <Panel title="Production pipeline progress" meta="CodeAcademy workflow stages (mock)">
            <ProgressList stages={bundle.codeacademy.pipelineProgress} tone="codeacademy" />
          </Panel>
        </>
      ) : null}

      <Panel title="Published Videos" meta="Mock preview — live YouTube data disabled">
        <EmptyState
          title="Per-video YouTube analytics unavailable in mock mode"
          description="Connect the real backend with YouTube OAuth credentials to load actual published-video metrics, reporting delay indicators, and daily snapshots. No live video statistics are fabricated here."
        />
      </Panel>
    </div>
  )
}
