import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, RefreshCw, Upload, XCircle } from 'lucide-react'
import { CustomSelect } from '../ui/SelectControls'
import { Modal, SegmentedControl } from '../ui/UiPrimitives'
import { gameCutApi } from '../../services/gameCutApi'
import { pipelineApi } from '../../services/pipelineApi'
import {
  canSubmitYouTubeUpload,
  describeReadinessCheck,
  formatChannelOptionLabel,
  hasActiveUpload,
  sanitizeAssetDisplay,
  selectPreferredThumbnailAssets,
  selectPreferredVideoAssets,
  toBackendYouTubeUploadPayload,
  validateYouTubeUploadDraft,
  YOUTUBE_CATEGORY_OPTIONS,
  YOUTUBE_PRIVACY_OPTIONS,
  type YouTubeUploadDraft,
} from '../../services/youtubePublishingAdapter'
import type { BackendChannelAsset } from '../../types/domain'
import type {
  PublishingChannel,
  PublishingReadinessChecks,
  YouTubePrivacyStatus,
  YouTubeUploadEnqueueResponse,
  YouTubeUploadReadinessResponse,
  YouTubeUploadRecord,
} from '../../types/pipeline'

const CHECK_ORDER: Array<keyof PublishingReadinessChecks> = [
  'deliverable_upload_ready',
  'review_done',
  'production_ready',
  'approvals_complete',
  'publishing_enabled',
  'channel_valid',
  'source_valid',
  'metadata_valid',
  'no_active_upload',
]

export function YouTubeUploadWizardModal({
  deliverableId,
  projectId,
  defaultTitle,
  defaultDescription,
  existingUploads,
  isMockMode,
  onClose,
  onEnqueued,
}: {
  deliverableId: number
  projectId: number | null
  defaultTitle: string
  defaultDescription?: string
  existingUploads: YouTubeUploadRecord[]
  isMockMode: boolean
  onClose: () => void
  onEnqueued: (result: YouTubeUploadEnqueueResponse) => void
}) {
  const [channels, setChannels] = useState<PublishingChannel[]>([])
  const [publishingEnabled, setPublishingEnabled] = useState<boolean>(true)
  const [assets, setAssets] = useState<BackendChannelAsset[]>([])
  const [channelsLoading, setChannelsLoading] = useState(true)
  const [channelsError, setChannelsError] = useState('')
  const [assetsError, setAssetsError] = useState('')

  const [selectedChannelKey, setSelectedChannelKey] = useState<string>('')
  const [sourceAssetId, setSourceAssetId] = useState<string>('')
  const [thumbnailAssetId, setThumbnailAssetId] = useState<string>('')
  const [title, setTitle] = useState(defaultTitle.slice(0, 100))
  const [description, setDescription] = useState(defaultDescription ?? '')
  const [tagsRaw, setTagsRaw] = useState('')
  const [categoryId, setCategoryId] = useState('20')
  const [privacyStatus, setPrivacyStatus] = useState<YouTubePrivacyStatus>('private')
  const [madeForKids, setMadeForKids] = useState(false)
  const [publishAtLocal, setPublishAtLocal] = useState('')

  const [readiness, setReadiness] = useState<YouTubeUploadReadinessResponse | null>(null)
  const [readinessLoading, setReadinessLoading] = useState(false)
  const [readinessError, setReadinessError] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const selectedChannel = useMemo(
    () => channels.find((c) => c.channel_key === selectedChannelKey) ?? null,
    [channels, selectedChannelKey],
  )

  const videoAssets = useMemo(() => selectPreferredVideoAssets(assets), [assets])
  const thumbnailAssets = useMemo(() => selectPreferredThumbnailAssets(assets), [assets])

  useEffect(() => {
    let cancelled = false
    setChannelsLoading(true)
    setChannelsError('')
    pipelineApi
      .listPublishingChannels()
      .then((res) => {
        if (cancelled) return
        setPublishingEnabled(res.publishing_enabled)
        setChannels(res.items)
        const preferred =
          res.items.find(
            (c) => c.publishing_enabled && c.allowed_for_publishing && c.credentials_ready,
          ) ?? res.items[0]
        if (preferred) {
          setSelectedChannelKey((prev) => prev || preferred.channel_key)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setChannelsError(err instanceof Error ? err.message : String(err))
        }
      })
      .finally(() => {
        if (!cancelled) setChannelsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setAssetsError('')
    const query = projectId ? { project_id: projectId, limit: 100 } : { deliverable_id: deliverableId, limit: 100 }
    gameCutApi
      .listChannelAssets(query)
      .then((res) => {
        if (cancelled) return
        setAssets(res.items)
        const primaryVideo =
          res.items.find(
            (a) =>
              (a.asset_type === 'video' || a.asset_type === 'short_video') &&
              a.status !== 'archived' &&
              a.deliverable_id === deliverableId &&
              a.is_primary,
          ) ??
          res.items.find(
            (a) =>
              (a.asset_type === 'video' || a.asset_type === 'short_video') &&
              a.status !== 'archived' &&
              a.deliverable_id === deliverableId,
          )
        if (primaryVideo) {
          setSourceAssetId((prev) => prev || String(primaryVideo.id))
        }
        const primaryThumb = res.items.find(
          (a) =>
            a.asset_type === 'thumbnail' &&
            a.status !== 'archived' &&
            a.deliverable_id === deliverableId &&
            a.is_primary,
        )
        if (primaryThumb) {
          setThumbnailAssetId((prev) => prev || String(primaryThumb.id))
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setAssetsError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      cancelled = true
    }
  }, [deliverableId, projectId])

  const publishAtIso = useMemo(() => {
    if (privacyStatus !== 'private' || !publishAtLocal.trim()) return null
    const parsed = new Date(publishAtLocal)
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
  }, [privacyStatus, publishAtLocal])

  const runReadinessCheck = useCallback(async () => {
    setReadinessLoading(true)
    setReadinessError('')
    try {
      const result = await pipelineApi.getYouTubeReadiness(deliverableId, {
        youtube_channel_id: selectedChannel?.id ?? null,
        channel_key: selectedChannel?.channel_key ?? (selectedChannelKey || null),
        source_asset_id: sourceAssetId ? Number(sourceAssetId) : null,
        thumbnail_asset_id: thumbnailAssetId ? Number(thumbnailAssetId) : null,
        title: title.trim() || null,
        privacy_status: privacyStatus,
        publish_at: publishAtIso,
      })
      setReadiness(result)
    } catch (err) {
      setReadiness(null)
      setReadinessError(err instanceof Error ? err.message : String(err))
    } finally {
      setReadinessLoading(false)
    }
  }, [
    deliverableId,
    privacyStatus,
    publishAtIso,
    selectedChannel?.channel_key,
    selectedChannel?.id,
    selectedChannelKey,
    sourceAssetId,
    thumbnailAssetId,
    title,
  ])

  useEffect(() => {
    if (channelsLoading) return
    const timer = window.setTimeout(() => {
      void runReadinessCheck()
    }, 250)
    return () => window.clearTimeout(timer)
  }, [channelsLoading, runReadinessCheck])

  const draft: YouTubeUploadDraft = useMemo(
    () => ({
      youtube_channel_id: selectedChannel?.id ?? null,
      channel_key: selectedChannel?.channel_key ?? (selectedChannelKey || null),
      source_asset_id: sourceAssetId ? Number(sourceAssetId) : null,
      thumbnail_asset_id: thumbnailAssetId ? Number(thumbnailAssetId) : null,
      title,
      description,
      tagsRaw,
      category_id: categoryId,
      privacy_status: privacyStatus,
      self_declared_made_for_kids: madeForKids,
      publish_at: publishAtIso,
    }),
    [
      categoryId,
      description,
      madeForKids,
      privacyStatus,
      publishAtIso,
      selectedChannel?.channel_key,
      selectedChannel?.id,
      selectedChannelKey,
      sourceAssetId,
      tagsRaw,
      thumbnailAssetId,
      title,
    ],
  )

  const draftErrors = useMemo(() => validateYouTubeUploadDraft(draft), [draft])
  const activeUploadExists = useMemo(() => hasActiveUpload(existingUploads), [existingUploads])
  const canSubmit =
    !submitting &&
    !readinessLoading &&
    canSubmitYouTubeUpload({
      readiness,
      uploads: existingUploads,
      draft,
      channel: selectedChannel,
    })

  const handleSubmit = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    setSubmitError('')
    try {
      const payload = toBackendYouTubeUploadPayload(draft)
      const result = await pipelineApi.createYouTubeUpload(deliverableId, payload)
      onEnqueued(result)
      onClose()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err))
      void runReadinessCheck()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="Upload to YouTube"
      subtitle={`Deliverable #${deliverableId} · Human-triggered resumable upload`}
      onClose={() => {
        if (!submitting) onClose()
      }}
    >
      <div className="gc-modal-stack">
        {isMockMode ? (
          <div className="inline-notice" role="status">
            <Info size={14} />
            <span>
              Mock mode — live YouTube uploads are disabled. Switch to real backend mode to enqueue
              an upload job.
            </span>
          </div>
        ) : !publishingEnabled && !channelsLoading ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertTriangle size={14} />
            <span>
              YouTube publishing is currently disabled on the backend. Enable it in backend
              configuration before enqueueing uploads.
            </span>
          </div>
        ) : null}

        {activeUploadExists ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertTriangle size={14} />
            <span>
              An upload is already active for this deliverable. Wait for it to finish or cancel it
              before starting another upload.
            </span>
          </div>
        ) : null}

        {channelsError ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertTriangle size={14} />
            <span>Could not load YouTube channels: {channelsError}</span>
          </div>
        ) : null}

        {assetsError ? (
          <div className="inline-notice" role="status">
            <Info size={14} />
            <span>Could not load channel assets: {assetsError}. Backend default render will be used if available.</span>
          </div>
        ) : null}

        {submitError ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertTriangle size={14} />
            <span>{submitError}</span>
          </div>
        ) : null}

        <div className="form-grid">
          <div className="form-field form-span-2">
            <span>YouTube channel</span>
            {channelsLoading ? (
              <span className="pipeline-cell-meta">Loading configured channels…</span>
            ) : channels.length === 0 ? (
              <span className="pipeline-cell-meta">
                No YouTube channels configured on the backend.
              </span>
            ) : (
              <CustomSelect
                id="yt-upload-channel"
                ariaLabel="YouTube channel"
                value={selectedChannelKey}
                onChange={setSelectedChannelKey}
                options={channels.map((ch) => ({
                  value: ch.channel_key,
                  label: formatChannelOptionLabel(ch),
                }))}
              />
            )}
            {selectedChannel?.unavailable_reason ? (
              <span className="pipeline-cell-meta">{selectedChannel.unavailable_reason}</span>
            ) : null}
          </div>

          <div className="form-field">
            <span>Video asset</span>
            <CustomSelect
              id="yt-upload-source-asset"
              ariaLabel="Video asset"
              value={sourceAssetId}
              onChange={setSourceAssetId}
              options={[
                { value: '', label: 'Use deliverable rendered output' },
                ...videoAssets.map((asset) => ({
                  value: String(asset.id),
                  label: sanitizeAssetDisplay(asset),
                })),
              ]}
            />
          </div>

          <div className="form-field">
            <span>Thumbnail asset (optional)</span>
            <CustomSelect
              id="yt-upload-thumbnail-asset"
              ariaLabel="Thumbnail asset"
              value={thumbnailAssetId}
              onChange={setThumbnailAssetId}
              options={[
                { value: '', label: 'No custom thumbnail' },
                ...thumbnailAssets.map((asset) => ({
                  value: String(asset.id),
                  label: sanitizeAssetDisplay(asset),
                })),
              ]}
            />
          </div>

          <label className="form-field form-span-2">
            <span>Title ({title.trim().length}/100)</span>
            <input
              value={title}
              maxLength={100}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Video title for YouTube"
            />
          </label>

          <label className="form-field form-span-2">
            <span>Description ({description.length}/5000)</span>
            <textarea
              rows={3}
              maxLength={5000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Video description"
            />
          </label>

          <label className="form-field">
            <span>Tags (comma-separated)</span>
            <input
              value={tagsRaw}
              onChange={(event) => setTagsRaw(event.target.value)}
              placeholder="gaming, highlights, walkthrough"
            />
          </label>

          <div className="form-field">
            <span>Category</span>
            <CustomSelect
              id="yt-upload-category"
              ariaLabel="YouTube category"
              value={categoryId}
              onChange={setCategoryId}
              options={YOUTUBE_CATEGORY_OPTIONS}
            />
          </div>

          <div className="form-field form-span-2">
            <span>Privacy status</span>
            <SegmentedControl<YouTubePrivacyStatus>
              ariaLabel="YouTube privacy status"
              compact
              value={privacyStatus}
              onChange={(next) => {
                setPrivacyStatus(next)
                if (next !== 'private') setPublishAtLocal('')
              }}
              options={YOUTUBE_PRIVACY_OPTIONS}
            />
          </div>

          {privacyStatus === 'private' ? (
            <label className="form-field form-span-2">
              <span>Schedule publish time (optional, requires Private)</span>
              <input
                type="datetime-local"
                value={publishAtLocal}
                onChange={(event) => setPublishAtLocal(event.target.value)}
              />
            </label>
          ) : null}

          <label className="gc-checkbox-row form-span-2">
            <input
              type="checkbox"
              checked={madeForKids}
              onChange={(event) => setMadeForKids(event.target.checked)}
            />
            <span>Made for kids (YouTube COPPA self-declaration)</span>
          </label>
        </div>

        <div className="pipeline-blockers">
          <div className="gc-stage-top">
            <strong>
              Backend readiness checks{' '}
              {readinessLoading ? '(checking…)' : readiness?.ready ? '— Ready' : '— Blocked'}
            </strong>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={readinessLoading}
              onClick={() => void runReadinessCheck()}
            >
              <RefreshCw size={12} className={readinessLoading ? 'spin' : undefined} />
              <span>Re-check</span>
            </button>
          </div>

          {readinessError ? (
            <div className="inline-notice notice-error" role="alert">
              <AlertTriangle size={14} />
              <span>Readiness check failed: {readinessError}</span>
            </div>
          ) : null}

          {readiness ? (
            <>
              <div className="pipeline-kv-list">
                {CHECK_ORDER.map((key) => {
                  const ok = readiness.checks[key]
                  return (
                    <div key={key}>
                      <dt>{describeReadinessCheck(key)}</dt>
                      <dd style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {ok ? (
                          <CheckCircle2 size={13} color="var(--ok)" />
                        ) : (
                          <XCircle size={13} color="var(--bad, var(--warn))" />
                        )}
                        <span>{ok ? 'Pass' : 'Fail'}</span>
                      </dd>
                    </div>
                  )
                })}
              </div>

              {readiness.blockers.length > 0 ? (
                <ul className="pipeline-blocker-list" aria-label="Publishing blockers">
                  {readiness.blockers.map((blocker) => (
                    <li key={`${blocker.code}-${blocker.message}`}>
                      <AlertTriangle size={14} />
                      <span>{blocker.message}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {readiness.warnings.length > 0 ? (
                <div className="inline-notice" role="status">
                  <Info size={14} />
                  <span>{readiness.warnings.map((w) => w.message).join(' ')}</span>
                </div>
              ) : null}

              {readiness.source ? (
                <p className="pipeline-cell-meta">
                  Source: {readiness.source.filename}
                  {readiness.source.source_kind === 'channel_asset'
                    ? ' (channel asset)'
                    : ' (rendered output)'}
                </p>
              ) : null}
            </>
          ) : null}

          {draftErrors.length > 0 ? (
            <ul className="pipeline-blocker-list" aria-label="Metadata validation issues">
              {draftErrors.map((err) => (
                <li key={err}>
                  <AlertTriangle size={14} />
                  <span>{err}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <p className="vr-note">
          Uploads run asynchronously via the local background worker and remain human-triggered. A
          completed file transfer does not mark the video publicly published until YouTube confirms
          public visibility.
        </p>

        <div className="modal-actions">
          <div className="modal-actions-spacer" />
          <button
            type="button"
            className="btn btn-secondary"
            disabled={submitting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
          >
            <Upload size={14} />
            <span>{submitting ? 'Queueing upload…' : 'Queue YouTube upload'}</span>
          </button>
        </div>
      </div>
    </Modal>
  )
}
