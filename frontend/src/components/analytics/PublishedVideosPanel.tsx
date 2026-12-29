import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, BarChart3, ExternalLink, Info, RefreshCw } from 'lucide-react'
import { CustomSelect } from '../ui/SelectControls'
import { BarChart, EmptyState, Modal, Panel } from '../ui/UiPrimitives'
import { analyticsApi } from '../../services/analyticsApi'
import {
  formatNullableDurationSeconds,
  formatNullableNumber,
  formatNullableSigned,
  formatNullableWatchHours,
  getVideoCacheStatusLabel,
  getVideoDataStatusClass,
  getVideoDataStatusLabel,
  getVideoDisplayTitle,
  getVideoPublicationLabel,
  isSafeYouTubeUrl,
  shouldShowReportingDelayNotice,
} from '../../services/videoAnalyticsAdapter'
import type {
  ScopeFilter,
  YouTubeChannelAnalytics,
  YouTubeVideoAnalytics,
  YouTubeVideoAnalyticsPage,
  YouTubeVideoDailySnapshot,
} from '../../types/domain'

const PAGE_SIZE = 10

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Never'
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

export function PublishedVideosPanel({
  scope,
  periodDays,
  channels,
}: {
  scope: ScopeFilter
  periodDays: number
  channels: YouTubeChannelAnalytics[]
}) {
  const [channelFilter, setChannelFilter] = useState<string>('')
  const [publishedOnly, setPublishedOnly] = useState<boolean>(false)
  const [publishedAfter, setPublishedAfter] = useState<string>('')
  const [publishedBefore, setPublishedBefore] = useState<string>('')
  const [offset, setOffset] = useState<number>(0)

  const [page, setPage] = useState<YouTubeVideoAnalyticsPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [batchRefreshing, setBatchRefreshing] = useState(false)
  const [refreshingVideoId, setRefreshingVideoId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [snapshotVideo, setSnapshotVideo] = useState<YouTubeVideoAnalytics | null>(null)
  const [snapshots, setSnapshots] = useState<YouTubeVideoDailySnapshot[]>([])
  const [snapshotsLoading, setSnapshotsLoading] = useState(false)
  const [snapshotsError, setSnapshotsError] = useState('')

  // Reset pagination & stale channel filter when scope changes.
  useEffect(() => {
    setOffset(0)
    setChannelFilter((prev) => {
      if (!prev) return ''
      return channels.some((c) => c.channel_key === prev) ? prev : ''
    })
  }, [scope, channels])

  const loadVideos = useCallback(async () => {
    if (publishedAfter && publishedBefore && publishedAfter > publishedBefore) {
      setError('Published-after date must be on or before published-before date.')
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await analyticsApi.listYouTubeVideos({
        scope,
        channelKey: channelFilter || null,
        periodDays,
        publishedAfter: publishedAfter || null,
        publishedBefore: publishedBefore || null,
        publishedOnly,
        limit: PAGE_SIZE,
        offset,
      })
      setPage(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [channelFilter, offset, periodDays, publishedAfter, publishedBefore, publishedOnly, scope])

  useEffect(() => {
    void loadVideos()
  }, [loadVideos])

  const handleBatchRefresh = async () => {
    if (batchRefreshing) return
    setBatchRefreshing(true)
    setError('')
    setNotice('')
    try {
      const summary = await analyticsApi.refreshYouTubeVideosBatch({
        scope,
        channel_key: channelFilter || null,
        period_days: periodDays,
        include_daily: true,
        max_videos: 50,
      })
      setNotice(
        `Refreshed ${summary.refreshed_count} of ${summary.requested_count} video(s) (${summary.stale_count} stale, ${summary.unavailable_count} unavailable).`,
      )
      await loadVideos()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBatchRefreshing(false)
    }
  }

  const handleSingleRefresh = async (video: YouTubeVideoAnalytics) => {
    if (refreshingVideoId !== null) return
    setRefreshingVideoId(video.video_id)
    setError('')
    setNotice('')
    try {
      const updated = await analyticsApi.refreshYouTubeVideo(video.video_id, {
        channelKey: video.channel.channel_key,
        periodDays,
        includeDaily: true,
      })
      setPage((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.video_id === updated.video_id &&
                item.channel.channel_key === updated.channel.channel_key
                  ? updated
                  : item,
              ),
            }
          : prev,
      )
      setNotice(`Updated analytics for "${getVideoDisplayTitle(updated)}".`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setRefreshingVideoId(null)
    }
  }

  const handleOpenSnapshots = async (video: YouTubeVideoAnalytics) => {
    setSnapshotVideo(video)
    setSnapshots([])
    setSnapshotsError('')
    setSnapshotsLoading(true)
    try {
      const res = await analyticsApi.listYouTubeVideoSnapshots(video.video_id, {
        channelKey: video.channel.channel_key,
        limit: 90,
      })
      setSnapshots(res.items)
    } catch (err) {
      setSnapshotsError(err instanceof Error ? err.message : String(err))
    } finally {
      setSnapshotsLoading(false)
    }
  }

  const items = page?.items ?? []
  const total = page?.total ?? 0
  const hasPrev = offset > 0
  const hasNext = offset + PAGE_SIZE < total
  const anyDelayed = items.some((v) => shouldShowReportingDelayNotice(v))

  return (
    <Panel
      title="Published Videos"
      meta={
        loading && !page
          ? 'Loading per-video analytics…'
          : `${total} tracked ${total === 1 ? 'video' : 'videos'} · Last ${periodDays} days`
      }
      action={
        <div className="row-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading || batchRefreshing}
            onClick={() => void handleBatchRefresh()}
          >
            <RefreshCw size={13} className={batchRefreshing ? 'spin' : undefined} />
            <span>{batchRefreshing ? 'Refreshing…' : 'Refresh videos'}</span>
          </button>
        </div>
      }
    >
      <div className="gc-modal-stack">
        <div className="form-grid">
          <div className="form-field">
            <span>Channel filter</span>
            <CustomSelect
              id="video-analytics-channel-filter"
              ariaLabel="Filter published videos by channel"
              value={channelFilter}
              onChange={(next) => {
                setChannelFilter(next)
                setOffset(0)
              }}
              options={[
                { value: '', label: 'All channels' },
                ...channels.map((ch) => ({
                  value: ch.channel_key,
                  label: `${ch.channel_title ?? ch.label} (${ch.service_scope})`,
                })),
              ]}
            />
          </div>

          <label className="form-field">
            <span>Published after</span>
            <input
              type="date"
              value={publishedAfter}
              onChange={(event) => {
                setPublishedAfter(event.target.value)
                setOffset(0)
              }}
            />
          </label>

          <label className="form-field">
            <span>Published before</span>
            <input
              type="date"
              value={publishedBefore}
              onChange={(event) => {
                setPublishedBefore(event.target.value)
                setOffset(0)
              }}
            />
          </label>

          <label className="gc-checkbox-row" style={{ alignSelf: 'end', paddingBottom: 8 }}>
            <input
              type="checkbox"
              checked={publishedOnly}
              onChange={(event) => {
                setPublishedOnly(event.target.checked)
                setOffset(0)
              }}
            />
            <span>Publicly published only</span>
          </label>
        </div>

        <div className="inline-notice" role="note">
          <Info size={14} />
          <span>
            YouTube Analytics reporting can lag 24–72 hours for newly uploaded videos. Unavailable
            metrics are shown as <strong>—</strong>, never as 0.
            {anyDelayed ? ' One or more videos below currently indicate a reporting delay.' : ''}
          </span>
        </div>

        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertTriangle size={14} />
            <span>Could not load per-video analytics: {error}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void loadVideos()}
            >
              Retry
            </button>
          </div>
        ) : null}

        {notice ? (
          <div className="inline-notice" role="status">
            <Info size={14} />
            <span>{notice}</span>
          </div>
        ) : null}

        {loading && !page ? (
          <p className="vr-note">Loading tracked videos…</p>
        ) : items.length === 0 ? (
          <EmptyState
            title="No tracked YouTube videos yet"
            description="Videos linked to confirmed Deliverables and YouTube uploads will appear here once synced."
          />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Video</th>
                  <th>Visibility</th>
                  <th>Status &amp; freshness</th>
                  <th className="num">Views</th>
                  <th className="num">Watch time</th>
                  <th className="num">Avg dur.</th>
                  <th className="num">Likes</th>
                  <th className="num">Comments</th>
                  <th className="num">Net subs</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((video) => {
                  const pubBadge = getVideoPublicationLabel(video)
                  const safeUrl = isSafeYouTubeUrl(video.youtube_url) ? video.youtube_url : null
                  const delayed = shouldShowReportingDelayNotice(video)
                  const isRefreshingThis = refreshingVideoId === video.video_id
                  return (
                    <tr key={`${video.channel.channel_key}-${video.video_id}`}>
                      <td>
                        <div>
                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="pipeline-external-link"
                            >
                              <strong>{getVideoDisplayTitle(video)}</strong>
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <strong>{getVideoDisplayTitle(video)}</strong>
                          )}
                        </div>
                        <div className="pipeline-cell-meta">
                          <span className="pipeline-mono">{video.video_id}</span>
                          {' · '}
                          {video.channel.channel_title ?? video.channel.label}
                          {video.deliverable
                            ? ` · Deliverable #${video.deliverable.id} (${video.deliverable.lifecycle})`
                            : ''}
                        </div>
                        {video.error_message ? (
                          <div className="pipeline-cell-meta" style={{ color: 'var(--warn)' }}>
                            {video.error_message}
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <span className={`run-status-badge ${pubBadge.className}`}>
                          {pubBadge.label}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`run-status-badge ${getVideoDataStatusClass(video.data_status)}`}
                        >
                          {getVideoDataStatusLabel(video.data_status)}
                        </span>
                        <div className="pipeline-cell-meta">
                          {getVideoCacheStatusLabel(video.cache_status)}
                          {video.is_stale ? ' · Stale' : ''}
                          {delayed ? ' · Delay likely' : ''}
                        </div>
                        <div className="pipeline-cell-meta tabular">
                          Updated {formatTimestamp(video.last_updated ?? video.fetched_at)}
                        </div>
                      </td>
                      <td className="num tabular">{formatNullableNumber(video.metrics?.views)}</td>
                      <td className="num tabular">
                        {formatNullableWatchHours(video.metrics?.watch_time_minutes)}
                      </td>
                      <td className="num tabular">
                        {formatNullableDurationSeconds(video.metrics?.average_view_duration_seconds)}
                      </td>
                      <td className="num tabular">{formatNullableNumber(video.metrics?.likes)}</td>
                      <td className="num tabular">
                        {formatNullableNumber(video.metrics?.comments)}
                      </td>
                      <td className="num tabular">
                        {formatNullableSigned(video.metrics?.net_subscribers)}
                      </td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isRefreshingThis || refreshingVideoId !== null}
                            onClick={() => void handleSingleRefresh(video)}
                          >
                            <RefreshCw size={12} className={isRefreshingThis ? 'spin' : undefined} />
                            <span>Refresh</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => void handleOpenSnapshots(video)}
                          >
                            <BarChart3 size={12} />
                            <span>History</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > PAGE_SIZE ? (
          <div className="row-actions" style={{ justifyContent: 'space-between' }}>
            <span className="pipeline-cell-meta tabular">
              Showing {offset + 1}–{Math.min(offset + items.length, total)} of {total}
            </span>
            <div className="row-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!hasPrev || loading}
                onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              >
                Previous
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!hasNext || loading}
                onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {snapshotVideo ? (
        <Modal
          title={getVideoDisplayTitle(snapshotVideo)}
          subtitle={`Daily analytics history · ${snapshotVideo.video_id} · ${snapshotVideo.channel.label}`}
          onClose={() => setSnapshotVideo(null)}
        >
          <div className="gc-modal-stack">
            {shouldShowReportingDelayNotice(snapshotVideo) || snapshotVideo.freshness_note ? (
              <div className="inline-notice" role="note">
                <Info size={14} />
                <span>
                  {snapshotVideo.freshness_note ??
                    'YouTube Analytics reporting may lag 24–72 hours for recent dates.'}
                </span>
              </div>
            ) : null}

            {snapshotsError ? (
              <div className="inline-notice notice-error" role="alert">
                <AlertTriangle size={14} />
                <span>Could not load daily snapshots: {snapshotsError}</span>
              </div>
            ) : snapshotsLoading ? (
              <p className="vr-note">Loading daily snapshots…</p>
            ) : snapshots.length === 0 ? (
              <EmptyState
                title="No daily snapshots available"
                description="Refresh this video after YouTube reports daily metrics to build historical trend data."
              />
            ) : (
              <>
                <BarChart
                  data={[...snapshots]
                    .sort((a, b) => a.report_date.localeCompare(b.report_date))
                    .slice(-14)
                    .map((pt) => ({
                      label: pt.report_date.slice(5),
                      primary: pt.views ?? 0,
                    }))}
                  primaryLabel="Daily views"
                  primaryTone={
                    snapshotVideo.channel.service_scope === 'codeacademy'
                      ? 'codeacademy'
                      : 'gamecut'
                  }
                />
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th className="num">Views</th>
                        <th className="num">Watch time</th>
                        <th className="num">Avg dur.</th>
                        <th className="num">Likes</th>
                        <th className="num">Comments</th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshots.map((snap) => (
                        <tr key={snap.id}>
                          <td className="tabular">{snap.report_date}</td>
                          <td className="num tabular">{formatNullableNumber(snap.views)}</td>
                          <td className="num tabular">
                            {formatNullableWatchHours(snap.watch_time_minutes)}
                          </td>
                          <td className="num tabular">
                            {formatNullableDurationSeconds(snap.average_view_duration_seconds)}
                          </td>
                          <td className="num tabular">{formatNullableNumber(snap.likes)}</td>
                          <td className="num tabular">{formatNullableNumber(snap.comments)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div className="modal-actions">
              <div className="modal-actions-spacer" />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSnapshotVideo(null)}
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </Panel>
  )
}
