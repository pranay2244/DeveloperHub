import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ExternalLink,
  Info,
  RefreshCw,
  RotateCcw,
  Upload,
  XCircle,
} from 'lucide-react'
import { EmptyState, Modal, Panel } from '../ui/UiPrimitives'
import { YouTubeUploadWizardModal } from './YouTubeUploadWizardModal'
import { pipelineApi } from '../../services/pipelineApi'
import { isSafeExternalLink } from '../../services/pipelineAdapter'
import {
  canCancelUpload,
  canRetryUpload,
  formatUploadProgressText,
  getThumbnailStatusLabel,
  getUploadStatusClass,
  getUploadStatusLabel,
  hasActiveUpload,
  isTransferCompleteOnly,
} from '../../services/youtubePublishingAdapter'
import type {
  YouTubeUploadDetailResponse,
  YouTubeUploadRecord,
} from '../../types/pipeline'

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

export function YouTubeUploadsStatusPanel({
  deliverableId,
  projectId,
  defaultTitle,
  defaultDescription,
  isMockMode,
  onUploadChanged,
}: {
  deliverableId: number
  projectId: number | null
  defaultTitle: string
  defaultDescription?: string
  isMockMode: boolean
  onUploadChanged?: () => void
}) {
  const [uploads, setUploads] = useState<YouTubeUploadRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState('')
  const [busyUploadId, setBusyUploadId] = useState<number | null>(null)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<YouTubeUploadRecord | null>(null)
  const [detailTarget, setDetailTarget] = useState<YouTubeUploadDetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const loadUploads = useCallback(async () => {
    setError('')
    try {
      const page = await pipelineApi.listDeliverableYouTubeUploads(deliverableId, { limit: 50 })
      setUploads(page.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [deliverableId])

  useEffect(() => {
    setLoading(true)
    void loadUploads()
  }, [loadUploads])

  const activeExists = useMemo(() => hasActiveUpload(uploads), [uploads])

  // Poll gently while any upload is queued, uploading, or processing.
  useEffect(() => {
    if (!activeExists || isMockMode) return
    const interval = window.setInterval(() => {
      void loadUploads()
    }, 5000)
    return () => window.clearInterval(interval)
  }, [activeExists, isMockMode, loadUploads])

  const handleRetry = async (upload: YouTubeUploadRecord) => {
    if (!canRetryUpload(upload) || busyUploadId !== null) return
    setBusyUploadId(upload.id)
    setActionError('')
    setActionNotice('')
    try {
      await pipelineApi.retryYouTubeUpload(upload.id, {
        actor_type: 'human',
        actor_name: 'Local user',
      })
      setActionNotice(`Retry queued for upload #${upload.id}.`)
      await loadUploads()
      onUploadChanged?.()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyUploadId(null)
    }
  }

  const handleConfirmCancel = async () => {
    if (!cancelTarget || busyUploadId !== null) return
    setBusyUploadId(cancelTarget.id)
    setActionError('')
    setActionNotice('')
    try {
      const res = await pipelineApi.cancelYouTubeUpload(cancelTarget.id, {
        actor_type: 'human',
        actor_name: 'Local user',
      })
      setActionNotice(res.message)
      setCancelTarget(null)
      await loadUploads()
      onUploadChanged?.()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyUploadId(null)
    }
  }

  const handleOpenDetail = async (uploadId: number) => {
    setDetailLoading(true)
    setActionError('')
    try {
      const detail = await pipelineApi.getYouTubeUpload(uploadId)
      setDetailTarget(detail)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setDetailLoading(false)
    }
  }

  return (
    <Panel
      title="YouTube uploads"
      meta={
        loading
          ? 'Loading upload ledger…'
          : uploads.length === 0
            ? 'No uploads yet'
            : `${uploads.length} ${uploads.length === 1 ? 'upload' : 'uploads'}${activeExists ? ' · Active' : ''}`
      }
      action={
        <div className="row-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading}
            onClick={() => void loadUploads()}
          >
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={activeExists}
            title={
              activeExists
                ? 'An upload is already active for this deliverable.'
                : 'Open the YouTube upload wizard'
            }
            onClick={() => setWizardOpen(true)}
          >
            <Upload size={13} />
            <span>{activeExists ? 'Upload in progress' : 'Upload to YouTube'}</span>
          </button>
        </div>
      }
    >
      {error ? (
        <div className="inline-notice notice-error" role="alert">
          <AlertTriangle size={14} />
          <span>Could not load YouTube uploads: {error}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadUploads()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div className="inline-notice notice-error" role="alert">
          <AlertTriangle size={14} />
          <span>{actionError}</span>
        </div>
      ) : null}

      {actionNotice ? (
        <div className="inline-notice" role="status">
          <Info size={14} />
          <span>{actionNotice}</span>
        </div>
      ) : null}

      {loading && uploads.length === 0 ? (
        <p className="vr-note">Loading upload history…</p>
      ) : uploads.length === 0 ? (
        <EmptyState
          title="No YouTube uploads queued"
          description="Use Upload to YouTube to check backend readiness, select a channel and assets, and queue a human-triggered upload job."
        />
      ) : (
        <div className="pipeline-event-list">
          {uploads.map((upload) => {
            const transferOnly = isTransferCompleteOnly(upload)
            const safeUrl = isSafeExternalLink(upload.youtube_url) ? upload.youtube_url : null
            const isBusy = busyUploadId === upload.id
            return (
              <div key={upload.id} className="pipeline-event-item">
                <div className="pipeline-event-head">
                  <div>
                    <strong>{upload.title}</strong>
                    <div className="pipeline-cell-meta">
                      Upload #{upload.id}
                      {upload.channel_key ? ` · ${upload.channel_key}` : ''} ·{' '}
                      {upload.privacy_status} · Thumbnail:{' '}
                      {getThumbnailStatusLabel(upload.thumbnail_status)}
                    </div>
                  </div>
                  <span className={`run-status-badge ${getUploadStatusClass(upload.status)}`}>
                    {getUploadStatusLabel(upload.status)}
                  </span>
                </div>

                {upload.status === 'uploading' ||
                upload.status === 'queued' ||
                upload.status === 'processing' ? (
                  <div className="gc-modal-stack">
                    <div className="progress-track" aria-label={`Upload #${upload.id} progress`}>
                      <div
                        className="progress-fill"
                        style={{
                          width: `${Math.max(0, Math.min(100, upload.progress_pct))}%`,
                        }}
                      />
                    </div>
                    <div className="pipeline-cell-meta tabular">
                      {formatUploadProgressText(upload)}
                      {upload.last_heartbeat_at
                        ? ` · Heartbeat ${formatTimestamp(upload.last_heartbeat_at)}`
                        : ''}
                    </div>
                  </div>
                ) : (
                  <div className="pipeline-cell-meta tabular">
                    {formatUploadProgressText(upload)} · Created {formatTimestamp(upload.created_at)}
                    {upload.youtube_processing_status
                      ? ` · Processing: ${upload.youtube_processing_status}`
                      : ''}
                    {upload.youtube_privacy_status
                      ? ` · Remote privacy: ${upload.youtube_privacy_status}`
                      : ''}
                  </div>
                )}

                {transferOnly ? (
                  <div className="inline-notice" role="status">
                    <Info size={14} />
                    <span>
                      File transfer completed, but this video is not publicly published yet. Wait
                      for YouTube processing and verify visibility before treating it as live.
                    </span>
                  </div>
                ) : null}

                {upload.last_error_message ? (
                  <div className="inline-notice notice-error" role="alert">
                    <AlertTriangle size={14} />
                    <span>
                      {upload.last_error_message}
                      {upload.last_error_retryable === false ? ' (non-retryable)' : ''}
                    </span>
                  </div>
                ) : null}

                {upload.thumbnail_error_message ? (
                  <div className="inline-notice" role="status">
                    <AlertTriangle size={14} />
                    <span>Thumbnail issue: {upload.thumbnail_error_message}</span>
                  </div>
                ) : null}

                <div className="row-actions">
                  {safeUrl ? (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="pipeline-external-link"
                    >
                      <span>Open on YouTube</span>
                      <ExternalLink size={12} />
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={detailLoading}
                    onClick={() => void handleOpenDetail(upload.id)}
                  >
                    Attempts ({upload.retry_count + 1})
                  </button>
                  {canRetryUpload(upload) ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={isBusy || busyUploadId !== null}
                      onClick={() => void handleRetry(upload)}
                    >
                      <RotateCcw size={12} />
                      <span>{isBusy ? 'Retrying…' : 'Retry'}</span>
                    </button>
                  ) : null}
                  {canCancelUpload(upload) ? (
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={isBusy || busyUploadId !== null}
                      onClick={() => setCancelTarget(upload)}
                    >
                      <XCircle size={12} />
                      <span>Cancel</span>
                    </button>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {wizardOpen ? (
        <YouTubeUploadWizardModal
          deliverableId={deliverableId}
          projectId={projectId}
          defaultTitle={defaultTitle}
          defaultDescription={defaultDescription}
          existingUploads={uploads}
          isMockMode={isMockMode}
          onClose={() => setWizardOpen(false)}
          onEnqueued={(result) => {
            setActionNotice(
              result.queued
                ? `YouTube upload #${result.upload.id} queued for background execution.`
                : `Existing YouTube upload #${result.upload.id} returned (idempotent replay).`,
            )
            void loadUploads()
            onUploadChanged?.()
          }}
        />
      ) : null}

      {cancelTarget ? (
        <Modal
          title={`Cancel upload #${cancelTarget.id}?`}
          subtitle="Stops local background upload tracking."
          onClose={() => {
            if (busyUploadId === null) setCancelTarget(null)
          }}
        >
          <p className="vr-note">
            Cancelling stops the local upload ledger record and queued job. If YouTube already
            received part of the video, it is <strong>not</strong> automatically deleted from
            YouTube.
          </p>
          <div className="modal-actions">
            <div className="modal-actions-spacer" />
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busyUploadId !== null}
              onClick={() => setCancelTarget(null)}
            >
              Keep upload
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busyUploadId !== null}
              onClick={() => void handleConfirmCancel()}
            >
              {busyUploadId === cancelTarget.id ? 'Cancelling…' : 'Cancel upload locally'}
            </button>
          </div>
        </Modal>
      ) : null}

      {detailTarget ? (
        <Modal
          title={`Upload #${detailTarget.id} details`}
          subtitle={`${getUploadStatusLabel(detailTarget.status)} · ${detailTarget.source_filename}`}
          onClose={() => setDetailTarget(null)}
        >
          <div className="gc-modal-stack">
            <dl className="pipeline-kv-list">
              <div>
                <dt>Upload key</dt>
                <dd className="pipeline-mono">{detailTarget.upload_key}</dd>
              </div>
              <div>
                <dt>Job status</dt>
                <dd>{detailTarget.job_status ?? '—'}</dd>
              </div>
              <div>
                <dt>Max attempts</dt>
                <dd className="tabular">{detailTarget.job_max_attempts ?? '—'}</dd>
              </div>
              <div>
                <dt>Privacy (requested / remote)</dt>
                <dd>
                  {detailTarget.privacy_status} / {detailTarget.youtube_privacy_status ?? '—'}
                </dd>
              </div>
              <div>
                <dt>YouTube video ID</dt>
                <dd className="pipeline-mono">{detailTarget.youtube_video_id ?? '—'}</dd>
              </div>
              <div>
                <dt>Scheduled publish</dt>
                <dd>{formatTimestamp(detailTarget.publish_at)}</dd>
              </div>
            </dl>

            {detailTarget.attempts.length === 0 ? (
              <EmptyState title="No worker attempts recorded yet." />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Status</th>
                      <th>Started</th>
                      <th>Finished</th>
                      <th>Error</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailTarget.attempts.map((attempt) => (
                      <tr key={attempt.id}>
                        <td className="tabular">{attempt.attempt_number}</td>
                        <td>{attempt.status}</td>
                        <td className="tabular">{formatTimestamp(attempt.started_at)}</td>
                        <td className="tabular">{formatTimestamp(attempt.finished_at)}</td>
                        <td>{attempt.error_message ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="modal-actions">
              <div className="modal-actions-spacer" />
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDetailTarget(null)}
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
