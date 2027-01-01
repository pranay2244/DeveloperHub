import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Film,
  History,
  Link2,
  Pencil,
  Play,
  Plus,
  Replace,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlink,
  X,
} from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { DateTimePicker } from '../../components/ui/DateTimePicker'
import { RecordingRelinkReplaceModal, type RelinkReplaceMode } from './RecordingRelinkReplaceModal'
import { CustomSelect, SearchableSelect } from '../../components/ui/SelectControls'
import { buildGameSelectOptions } from '../../components/ui/selectUtils'
import { EmptyState, Modal, Panel } from '../../components/ui/UiPrimitives'
import {
  CORE_DELIVERABLE_TYPE_LABELS,
  CORE_LIFECYCLE_LABELS,
  JOB_STATUS_LABELS,
  JOB_TYPE_LABELS,
  PRODUCTION_STATUS_LABELS,
  PROJECT_STATUS_DESCRIPTIONS,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_OPTIONS,
  formatAvailabilityMeta,
  formatRecordingDuration,
  formatRecordingSize,
  getCoreLifecycleTone,
  getProductionStatusTone,
  slugifyProjectName,
  validateProjectSlug,
} from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import { visionReviewApi } from '../../services/visionReviewApi'
import type { VisionReviewSummary } from '../../types/visionReview'
import { DeliverableHistoryModal } from './DeliverableHistoryModal'
import type {
  BackendChannelAsset,
  BackendDeliverable,
  BackendGame,
  BackendProduction,
  BackendProductionJob,
  BackendStorageVolume,
  GameCutAspectRatio,
  RenderProfilesResponse,
  GameCutDeliverableLifecycle,
  GameCutDeliverableType,
  GameCutJobStatus,
  GameCutJobType,
  GameCutProjectRecordingRole,
  GameCutProjectStatus,
  Project,
  Recording,
  RecordingRelinkResponse,
  RecordingVerifyResponse,
} from '../../types/domain'

const formatDuration = formatRecordingDuration
const formatSize = formatRecordingSize

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—'
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

export function RecordingDetailModal({
  recordingId,
  gameTitleById,
  games,
  onUpdated,
  onDelete,
  onClose,
}: {
  recordingId: number
  gameTitleById: ReadonlyMap<number, string>
  games?: BackendGame[]
  onUpdated?: () => Promise<void> | void
  onDelete?: (recording: Recording) => void
  onClose: () => void
}) {
  const [recording, setRecording] = useState<Recording | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copiedPath, setCopiedPath] = useState(false)

  // Verify state
  const [verifying, setVerifying] = useState(false)
  const [verifyResult, setVerifyResult] = useState<RecordingVerifyResponse | null>(null)

  // Relink state
  const [relinkOpen, setRelinkOpen] = useState(false)
  const [volumes, setVolumes] = useState<BackendStorageVolume[]>([])
  const [relinkVolumeId, setRelinkVolumeId] = useState<string>('')
  const [relinkRelativePath, setRelinkRelativePath] = useState<string>('')
  const [relinking, setRelinking] = useState(false)
  const [relinkResult, setRelinkResult] = useState<RecordingRelinkResponse | null>(null)
  const [relinkError, setRelinkError] = useState('')
  const [relinkReplaceModal, setRelinkReplaceModal] = useState<RelinkReplaceMode | null>(null)
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [gameDraftId, setGameDraftId] = useState('')
  const [savingGame, setSavingGame] = useState(false)
  const [gameSaved, setGameSaved] = useState(false)

  const gameOptions = useMemo(
    () => [
      { value: '', label: 'No game' },
      ...buildGameSelectOptions(games ?? []),
    ],
    [games],
  )

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    setVerifyResult(null)
    setRelinkResult(null)
    setRelinkError('')
    setGameSaved(false)
    gameCutApi
      .getRecording(recordingId)
      .then((data) => {
        if (!active) return
        setRecording(data)
        setGameDraftId(data.game_id != null ? String(data.game_id) : '')
        setRelinkVolumeId(data.storage_volume_id ? String(data.storage_volume_id) : '')
        setRelinkRelativePath(data.relative_path || '')
      })
      .catch((err) => {
        if (!active) return
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [recordingId])

  useEffect(() => {
    if (!relinkOpen || volumes.length > 0) return
    let active = true
    gameCutApi
      .listAllStorageVolumes()
      .then((items) => {
        if (!active) return
        setVolumes(items)
        setRelinkVolumeId((current) => current || (items[0] ? String(items[0].id) : ''))
      })
      .catch(() => {
        // Ignore silent volume load errors; user sees error on submit.
      })
    return () => {
      active = false
    }
  }, [relinkOpen, volumes.length])

  const handleCopyPath = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedPath(true)
      window.setTimeout(() => setCopiedPath(false), 1800)
    } catch {
      setCopiedPath(false)
    }
  }

  const handleVerify = async (forceHash = false) => {
    if (!recording) return
    setVerifying(true)
    setError('')
    try {
      const result = await gameCutApi.verifyRecording(recording.id, { forceHash })
      setVerifyResult(result)
      setRecording(result.recording)
      await onUpdated?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setVerifying(false)
    }
  }

  const handleRelink = async (registerAsNew = false) => {
    if (!recording || !relinkRelativePath.trim()) {
      setRelinkError('Enter the relative path to the candidate file on the selected volume.')
      return
    }
    setRelinking(true)
    setRelinkError('')
    try {
      const res = await gameCutApi.relinkRecording(recording.id, {
        storage_volume_id: relinkVolumeId ? Number(relinkVolumeId) : null,
        relative_path: relinkRelativePath.trim(),
        register_as_new: registerAsNew,
      })
      setRelinkResult(res)
      if (res.status === 'relinked' && res.recording) {
        setRecording(res.recording)
        await onUpdated?.()
      } else if (res.status === 'registered_new') {
        await onUpdated?.()
      }
    } catch (err) {
      setRelinkError(err instanceof Error ? err.message : String(err))
    } finally {
      setRelinking(false)
    }
  }

  const handleSaveGame = async () => {
    if (!recording) return
    const nextGameId = gameDraftId ? Number(gameDraftId) : null
    if (nextGameId !== null && !Number.isFinite(nextGameId)) return
    setSavingGame(true)
    setGameSaved(false)
    setError('')
    try {
      const updated = await gameCutApi.updateRecording(recording.id, { game_id: nextGameId })
      setRecording(updated)
      setGameDraftId(updated.game_id != null ? String(updated.game_id) : '')
      setGameSaved(true)
      await onUpdated?.()
      window.setTimeout(() => setGameSaved(false), 1800)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingGame(false)
    }
  }

  const handleWorkflowToggle = async () => {
    if (!recording) return
    setUpdatingStatus(true)
    setError('')
    try {
      const updated =
        (recording.workflow_status ?? 'active') === 'completed'
          ? await gameCutApi.restoreRecording(recording.id)
          : await gameCutApi.completeRecording(recording.id)
      setRecording(updated)
      await onUpdated?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setUpdatingStatus(false)
    }
  }

  const meta = recording?.media_metadata ?? null
  const gameTitle =
    recording?.game_id !== null && recording?.game_id !== undefined
      ? gameTitleById.get(recording.game_id) ?? recording.game_title ?? undefined
      : recording?.game_title ?? undefined
  const availMeta = formatAvailabilityMeta(recording?.availability)

  return (
    <Modal
      title={recording ? recording.filename : `Recording #${recordingId}`}
      subtitle="Source-referenced recording details & identity verification"
      size="lg"
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        {loading ? <p className="vr-note">Loading recording details...</p> : null}
        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        {recording ? (
          <>
            <div
              className={`inline-notice${
                availMeta.tone === 'danger' ? ' notice-error' : ''
              }`}
              role="status"
            >
              <span>
                <strong>{availMeta.label}:</strong>{' '}
                {verifyResult?.permission_guidance || verifyResult?.reason || availMeta.hint}
              </span>
            </div>

            <div
              className="rec-detail-status-row"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={updatingStatus}
                onClick={() => void handleWorkflowToggle()}
              >
                {(recording.workflow_status ?? 'active') === 'completed' ? (
                  <>
                    <RotateCcw size={13} /> Restore to Videos
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={13} /> Mark done (send to History)
                  </>
                )}
              </button>
              {onDelete ? (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={updatingStatus}
                  title="Remove recording from StudioDeck (keeps original file on disk)"
                  onClick={() => onDelete(recording)}
                >
                  <Trash2 size={13} /> Delete
                </button>
              ) : null}
            </div>

            <div className="rec-detail-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={verifying}
                onClick={() => void handleVerify(false)}
                title="Re-check that the original file is still present and matches its saved size and modified time"
              >
                <ShieldCheck size={13} /> {verifying ? 'Re-verifying…' : 'Re-verify file'}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={verifying}
                onClick={() => void handleVerify(true)}
                title="Recompute streaming SHA-256 hash against the file on disk"
              >
                Re-hash SHA-256
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setRelinkReplaceModal('relink')}
              >
                <Link2 size={13} /> Relink original
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setRelinkReplaceModal('replace')}
              >
                <Replace size={13} /> Replace source video
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setRelinkOpen((prev) => !prev)
                  setRelinkResult(null)
                  setRelinkError('')
                }}
              >
                {relinkOpen ? 'Hide volume path' : 'Manual path'}
              </button>
            </div>
            {relinkReplaceModal ? (
              <RecordingRelinkReplaceModal
                recording={recording}
                initialMode={relinkReplaceModal}
                onUpdated={async (updated) => {
                  if (updated) setRecording(updated)
                  await onUpdated?.()
                }}
                onClose={() => setRelinkReplaceModal(null)}
              />
            ) : null}

            {relinkOpen ? (
              <div className="rec-relink-panel">
                <span className="vr-subtle-label">Relink moved or renamed source file</span>
                <p className="vr-note">
                  Relinking succeeds only when the selected file matches this recording&apos;s SHA-256
                  fingerprint. Existing project links and game associations are preserved.
                </p>
                <div className="rec-relink-grid">
                  <div className="form-field">
                    <label htmlFor="relink-volume">Source volume</label>
                    <CustomSelect
                      id="relink-volume"
                      value={relinkVolumeId}
                      options={volumes.map((v) => ({
                        value: String(v.id),
                        label: `${v.name} (${v.mount_path})`,
                      }))}
                      onChange={setRelinkVolumeId}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="relink-path">Relative path on volume</label>
                    <input
                      id="relink-path"
                      type="text"
                      value={relinkRelativePath}
                      placeholder="captures/renamed-file.mp4"
                      onChange={(e) => setRelinkRelativePath(e.target.value)}
                    />
                  </div>
                </div>
                {relinkError ? (
                  <div className="inline-notice notice-error" role="alert">
                    <span>{relinkError}</span>
                  </div>
                ) : null}
                {relinkResult ? (
                  <div
                    className={`inline-notice${
                      relinkResult.status === 'hash_mismatch' ? ' notice-error' : ''
                    }`}
                    role="status"
                  >
                    <span>{relinkResult.reason}</span>
                  </div>
                ) : null}
                <div className="rec-detail-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={relinking || !relinkRelativePath.trim()}
                    onClick={() => void handleRelink(false)}
                  >
                    {relinking ? 'Checking SHA-256…' : 'Verify & relink'}
                  </button>
                  {relinkResult?.status === 'hash_mismatch' ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={relinking}
                      onClick={() => void handleRelink(true)}
                    >
                      Register as new recording
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="gc-history-facts">
              <div>
                <span className="vr-subtle-label">Availability</span>
                <p>{availMeta.label}</p>
              </div>
              <div>
                <span className="vr-subtle-label">Workflow status</span>
                <p>{recording.workflow_status === 'completed' ? 'Completed' : 'Active'}</p>
              </div>
              <div>
                <span className="vr-subtle-label">Game</span>
                {games ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                    <div style={{ flex: 1, minWidth: 140 }}>
                      <SearchableSelect
                        value={gameDraftId}
                        options={gameOptions}
                        placeholder="No game"
                        searchPlaceholder="Search games…"
                        onChange={(val) => {
                          setGameDraftId(val)
                          setGameSaved(false)
                        }}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={
                        savingGame ||
                        gameDraftId === (recording.game_id != null ? String(recording.game_id) : '')
                      }
                      onClick={() => void handleSaveGame()}
                    >
                      {savingGame ? 'Saving…' : gameSaved ? 'Saved' : 'Save'}
                    </button>
                  </div>
                ) : (
                  <p>{gameTitle || (recording.game_id ? `Game #${recording.game_id}` : '—')}</p>
                )}
              </div>
              <div>
                <span className="vr-subtle-label">Projects</span>
                <p>
                  {recording.associated_project_names?.length
                    ? recording.associated_project_names.join(', ')
                    : '—'}
                </p>
              </div>
              <div>
                <span className="vr-subtle-label">Source volume</span>
                <p>{recording.storage_volume_name || recording.volume_identity || '—'}</p>
              </div>
              <div>
                <span className="vr-subtle-label">Duration</span>
                <p className="tabular">{formatDuration(recording.duration_seconds)}</p>
              </div>
              <div>
                <span className="vr-subtle-label">File size</span>
                <p className="tabular">{formatSize(recording.file_size_bytes)}</p>
              </div>
            </div>

            <div className="form-grid">
              <div className="form-field form-span-2">
                <span>Canonical source path</span>
                <div className="rec-path-row">
                  <p className="rec-path-text">
                    {recording.source_path || recording.relative_path || '—'}
                  </p>
                  {recording.source_path || recording.relative_path ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        void handleCopyPath(recording.source_path || recording.relative_path || '')
                      }
                    >
                      {copiedPath ? <Check size={12} /> : <Copy size={12} />}{' '}
                      {copiedPath ? 'Copied' : 'Copy path'}
                    </button>
                  ) : null}
                </div>
              </div>
              <div className="form-field">
                <span>Relative path</span>
                <p className="vr-note tabular">{recording.relative_path || '—'}</p>
              </div>
              <div className="form-field">
                <span>Volume identity</span>
                <p className="vr-note tabular">{recording.volume_identity || '—'}</p>
              </div>
              <div className="form-field">
                <span>Original filename</span>
                <p className="vr-note">{recording.original_filename || '—'}</p>
              </div>
              <div className="form-field">
                <span>Fingerprint status</span>
                <p className="vr-note tabular">
                  {recording.fingerprint_status || 'pending'}
                  {typeof recording.fingerprint_progress_pct === 'number'
                    ? ` (${recording.fingerprint_progress_pct}%)`
                    : ''}
                  {recording.fingerprint_error ? ` · ${recording.fingerprint_error}` : ''}
                </p>
              </div>
              <div className="form-field form-span-2">
                <span>SHA-256 fingerprint</span>
                <p className="vr-note tabular">{recording.sha256 || 'Not computed yet'}</p>
              </div>
              <div className="form-field">
                <span>File identity (device / inode)</span>
                <p className="vr-note tabular">
                  {recording.source_device_id || '—'} / {recording.source_inode || '—'}
                </p>
              </div>
              <div className="form-field">
                <span>Source modified / last verified</span>
                <p className="vr-note tabular">
                  {formatDateTime(recording.source_modified_at)} ·{' '}
                  {formatDateTime(recording.last_verified_at)}
                </p>
              </div>
            </div>

            {meta ? (
              <details className="vr-meta-disclosure" open>
                <summary>Media metadata</summary>
                <div className="vr-disclosure-body">
                  <div className="gc-history-facts">
                    <div>
                      <span className="vr-subtle-label">Container</span>
                      <p>{meta.container_format || '—'}</p>
                    </div>
                    <div>
                      <span className="vr-subtle-label">Video</span>
                      <p className="tabular">
                        {meta.width && meta.height
                          ? meta.resolution_label && meta.resolution_label !== `${meta.width} × ${meta.height}`
                            ? `${meta.resolution_label} (${meta.width} × ${meta.height})`
                            : `${meta.width} × ${meta.height}`
                          : meta.resolution_label || '—'}
                        {meta.fps ? ` · ${meta.fps} fps` : ''}
                      </p>
                    </div>
                    <div>
                      <span className="vr-subtle-label">Codec</span>
                      <p>
                        {meta.video_codec || '—'}
                        {meta.video_profile ? ` (${meta.video_profile})` : ''}
                      </p>
                    </div>
                    <div>
                      <span className="vr-subtle-label">Dynamic range</span>
                      <p>{meta.hdr_format || (meta.is_hdr ? 'HDR' : 'SDR')}</p>
                    </div>
                    <div>
                      <span className="vr-subtle-label">Audio</span>
                      <p className="tabular">
                        {meta.audio_codec || '—'}
                        {meta.audio_channels ? ` · ${meta.audio_channels}ch` : ''}
                        {meta.audio_sample_rate_hz ? ` · ${meta.audio_sample_rate_hz} Hz` : ''}
                      </p>
                    </div>
                    <div>
                      <span className="vr-subtle-label">Probed at</span>
                      <p className="tabular">{formatDateTime(meta.probed_at)}</p>
                    </div>
                  </div>
                  {!meta.probed_at ? (
                    <p className="vr-note">
                      Detailed technical metadata is unavailable for this file (for example,{' '}
                      <code>ffprobe</code> was unavailable during ingest or analysis has not run
                      yet).
                    </p>
                  ) : null}
                </div>
              </details>
            ) : (
              <p className="vr-note">No probed media metadata recorded for this file.</p>
            )}

            {recording.file_versions && recording.file_versions.length ? (
              <details className="vr-meta-disclosure">
                <summary>File versions ({recording.file_versions.length})</summary>
                <div className="vr-disclosure-body">
                  <div className="list-table">
                    {recording.file_versions.map((ver) => (
                      <div key={ver.id} className="list-row">
                        <div className="list-row-main">
                          <span className="list-row-title">
                            v{ver.version_number} · {ver.filename}
                          </span>
                          <span className="list-row-meta tabular">
                            {ver.role} · {ver.relative_path} · {formatSize(ver.file_size_bytes)}
                            {ver.is_current ? ' · current' : ''}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </details>
            ) : null}

            {recording.notes ? (
              <div className="form-field">
                <span>Notes</span>
                <p className="body-copy">{recording.notes}</p>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="modal-actions">
        <div className="modal-actions-spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}

export function ProjectFormModal({
  project,
  games,
  recordings,
  recordingsLoaded = true,
  onEnsureRecordings,
  gameTitleById,
  onOpenGames,
  onClose,
  onSaved,
}: {
  project: Project | null
  games: BackendGame[]
  recordings: Recording[]
  recordingsLoaded?: boolean
  onEnsureRecordings?: () => Promise<void>
  gameTitleById: ReadonlyMap<number, string>
  onOpenGames?: () => void
  onClose: () => void
  onSaved: (saved: Project) => Promise<void>
}) {
  const [name, setName] = useState(project?.name ?? '')
  const [gameId, setGameId] = useState(
    project?.game_id !== null && project?.game_id !== undefined ? String(project.game_id) : '',
  )
  const [slug, setSlug] = useState(project?.slug ?? '')
  const [slugTouched, setSlugTouched] = useState(Boolean(project))
  const [status, setStatus] = useState<GameCutProjectStatus>(project?.status ?? 'draft')
  const [targetPublishAt, setTargetPublishAt] = useState<string | null>(
    project?.target_publish_at ?? null,
  )
  const [description, setDescription] = useState(project?.description ?? '')
  const [creativeDirection, setCreativeDirection] = useState(project?.creative_direction ?? '')
  const [editingPreferences, setEditingPreferences] = useState(project?.editing_preferences ?? '')
  const [selectedRecIds, setSelectedRecIds] = useState<number[]>([])
  const [loadingRecs, setLoadingRecs] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const gameOptions = useMemo(() => buildGameSelectOptions(games), [games])

  const statusOptions = useMemo(() => {
    const allowed: GameCutProjectStatus[] = [...PROJECT_STATUS_OPTIONS]
    // Preserve an existing record's legacy/internal status (e.g. in_review) when editing,
    // without exposing Archived as a selectable option for new or active workflows.
    if (project?.status && project.status !== 'archived' && !allowed.includes(project.status)) {
      allowed.splice(2, 0, project.status)
    }
    return allowed.map((key) => ({ value: key, label: PROJECT_STATUS_LABELS[key] }))
  }, [project?.status])

  const handleNameChange = (nextName: string) => {
    setName(nextName)
    if (!project && !slugTouched) {
      setSlug(slugifyProjectName(nextName))
    }
  }

  const handleLoadRecordings = async () => {
    if (!onEnsureRecordings || loadingRecs) return
    setLoadingRecs(true)
    try {
      await onEnsureRecordings()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingRecs(false)
    }
  }

  const toggleRecording = (id: number) => {
    setSelectedRecIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleSubmit = async () => {
    if (!name.trim()) return
    const normalizedSlug = slug.trim()
    const slugError = validateProjectSlug(normalizedSlug)
    if (slugError) {
      setError(slugError)
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const payload = {
        name: name.trim(),
        game_id: gameId ? Number(gameId) : null,
        slug: normalizedSlug || null,
        status,
        target_publish_at: targetPublishAt,
        description: description.trim() || null,
        creative_direction: creativeDirection.trim() || null,
        editing_preferences: editingPreferences.trim() || null,
      }
      const saved = project
        ? await gameCutApi.updateProject(project.id, payload, gameTitleById)
        : await gameCutApi.createProject(payload, gameTitleById)

      if (!project && selectedRecIds.length > 0) {
        const attachResults = await Promise.allSettled(
          selectedRecIds.map((recId, idx) =>
            gameCutApi.attachProjectRecording(saved.id, {
              recording_id: recId,
              sort_order: idx,
              role: 'primary',
            }),
          ),
        )
        const failed = attachResults.filter((r) => r.status === 'rejected').length
        if (failed > 0) {
          await onSaved(saved)
          setError(`Project saved, but ${failed} recording link(s) could not be attached.`)
          return
        }
      }

      await onSaved(saved)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title={project ? 'Edit project' : 'New project'}
      subtitle="Unified GameCut Core · /api/gamecut/projects"
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <div className="form-grid">
          <label className="form-field form-span-2">
            <span>Project name</span>
            <input
              value={name}
              placeholder="e.g. Boss Rush Breakdown"
              onChange={(e) => handleNameChange(e.target.value)}
            />
          </label>
          <div className="form-field">
            <span>Game (optional)</span>
            <SearchableSelect
              id="gc-project-game"
              ariaLabel="Select game"
              value={gameId}
              onChange={setGameId}
              options={gameOptions}
              placeholder="None linked"
              searchPlaceholder="Search games by title, platform, genre..."
              emptyMessage="No games match your search."
              noOptionsMessage="No games in catalogue yet."
              allowClear
              clearLabel="Clear linked game"
            />
            {games.length === 0 ? (
              <span className="gc-field-hint">
                No games in catalogue yet.{' '}
                {onOpenGames ? (
                  <button type="button" className="text-btn" onClick={onOpenGames}>
                    Open Games catalogue
                  </button>
                ) : null}
              </span>
            ) : null}
          </div>
          <div className="form-field">
            <span>Status</span>
            <CustomSelect
              id="gc-project-status"
              ariaLabel="Select project status"
              value={status}
              onChange={(next) => setStatus(next as GameCutProjectStatus)}
              options={statusOptions}
            />
            <span className="gc-field-hint" id="gc-project-status-hint">
              {PROJECT_STATUS_DESCRIPTIONS[status]}
            </span>
          </div>
          <div className="form-field form-span-2">
            <span>Target publish time (optional)</span>
            <DateTimePicker
              id="gc-project-target-publish"
              ariaLabel="Target publish time"
              value={targetPublishAt}
              onChange={setTargetPublishAt}
              placeholder="Choose publish date & time..."
            />
          </div>
        </div>

        <label className="form-field">
          <span>Description (optional)</span>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        <div className="form-grid">
          <label className="form-field">
            <span>Creative direction (optional)</span>
            <input
              value={creativeDirection}
              placeholder="e.g. Fast-paced opening hook"
              onChange={(e) => setCreativeDirection(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span>Editing preferences (optional)</span>
            <input
              value={editingPreferences}
              placeholder="e.g. Trim idle menus"
              onChange={(e) => setEditingPreferences(e.target.value)}
            />
          </label>
        </div>

        <details className="gc-advanced-details">
          <summary className="gc-advanced-summary">
            Advanced
            {slug ? <span className="gc-advanced-preview mono">{slug}</span> : null}
          </summary>
          <div className="gc-advanced-body">
            <label className="form-field">
              <span>Slug (optional)</span>
              <input
                value={slug}
                placeholder="boss-rush-breakdown"
                onChange={(e) => {
                  setSlugTouched(true)
                  setSlug(e.target.value)
                }}
              />
              <span className="gc-field-hint">
                URL-safe identifier used by pipeline links. Auto-generated from the project name on
                create; preserved when renaming.
              </span>
            </label>
          </div>
        </details>

        {!project ? (
          recordings.length > 0 ? (
            <div className="form-field">
              <span>Attach recordings ({selectedRecIds.length} selected, optional)</span>
              <div className="gc-rec-picker gc-rec-picker-sm" role="group" aria-label="Attach recordings">
                {recordings.map((rec) => {
                  const selected = selectedRecIds.includes(rec.id)
                  return (
                    <button
                      key={rec.id}
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      className={`gc-rec-option${selected ? ' selected' : ''}`}
                      onClick={() => toggleRecording(rec.id)}
                    >
                      <span className={`check-btn${selected ? ' checked' : ''}`} aria-hidden="true">
                        {selected ? <Check size={11} /> : null}
                      </span>
                      <span className="gc-rec-option-main">
                        <strong>{rec.filename}</strong>
                        <small className="tabular">
                          {rec.video?.width && rec.video?.height
                            ? `${rec.video.width}×${rec.video.height}`
                            : 'Resolution unknown'}{' '}
                          · {rec.availability || 'unknown'}
                        </small>
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : !recordingsLoaded && onEnsureRecordings ? (
            <div className="gc-lazy-recordings">
              <span className="gc-field-hint">
                Recordings are loaded on demand to keep the Projects view fast.
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loadingRecs}
                onClick={() => void handleLoadRecordings()}
              >
                {loadingRecs ? 'Loading recordings...' : 'Load recordings to attach'}
              </button>
            </div>
          ) : null
        ) : null}

        <div className="modal-actions">
          <div className="modal-actions-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={submitting || !name.trim()}
            onClick={() => void handleSubmit()}
          >
            {submitting ? 'Saving...' : project ? 'Save project' : 'Create project'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function ProjectDetailModal({
  projectId,
  recordings,
  recordingsLoaded = true,
  onEnsureRecordings,
  gameTitleById,
  onEditProject,
  onDeleteProject,
  onOpenCandidate,
  onOpenReview,
  onChanged,
  onClose,
}: {
  projectId: number
  recordings: Recording[]
  recordingsLoaded?: boolean
  onEnsureRecordings?: () => Promise<void>
  gameTitleById: ReadonlyMap<number, string>
  onEditProject: (project: Project) => void
  onDeleteProject: (project: Project) => void
  onOpenCandidate?: (candidateKey: string) => void
  onOpenReview?: (reviewId: number) => void
  onChanged: () => Promise<void>
  onClose: () => void
}) {
  const [project, setProject] = useState<Project | null>(null)
  const [historyDeliverable, setHistoryDeliverable] = useState<BackendDeliverable | null>(null)
  const [productions, setProductions] = useState<BackendProduction[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const [attachRecId, setAttachRecId] = useState('')
  const [attachRole, setAttachRole] = useState<GameCutProjectRecordingRole>('primary')
  const [loadingRecs, setLoadingRecs] = useState(false)

  const [deliverableFormOpen, setDeliverableFormOpen] = useState(false)
  const [editingDeliverable, setEditingDeliverable] = useState<BackendDeliverable | null>(null)
  const [delForm, setDelForm] = useState({
    title: '',
    deliverable_type: 'full_video' as GameCutDeliverableType,
    aspect_ratio: '16:9' as GameCutAspectRatio,
    target_duration_seconds: '',
    target_resolution: '',
    lifecycle: 'planned' as GameCutDeliverableLifecycle,
    platform: 'youtube',
    editing_instructions: '',
    description: '',
  })

  const [productionName, setProductionName] = useState('')
  const [productionDeliverableId, setProductionDeliverableId] = useState('')
  const [jobFormByProd, setJobFormByProd] = useState<
    Record<number, { job_key: string; job_type: GameCutJobType }>
  >({})

  const loadDetails = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [proj, prods] = await Promise.all([
        gameCutApi.getProject(projectId, gameTitleById),
        gameCutApi.listAllProductions({ projectId }),
      ])
      setProject(proj)
      setProductions(prods)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [projectId, gameTitleById])

  useEffect(() => {
    void loadDetails()
  }, [loadDetails])

  const attachedIds = useMemo(
    () => new Set((project?.recordings ?? []).map((link) => link.recording_id)),
    [project],
  )
  const availableRecordings = useMemo(
    () => recordings.filter((rec) => !attachedIds.has(rec.id)),
    [recordings, attachedIds],
  )

  const handleLoadRecordings = async () => {
    if (!onEnsureRecordings || loadingRecs) return
    setLoadingRecs(true)
    setError('')
    try {
      await onEnsureRecordings()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingRecs(false)
    }
  }

  const handleTransitionStatus = async (nextStatus: GameCutProjectStatus) => {
    if (!project) return
    setBusy(true)
    setError('')
    try {
      const updated = await gameCutApi.updateProject(
        project.id,
        { status: nextStatus },
        gameTitleById,
      )
      setProject(updated)
      await onChanged()
      if (nextStatus === 'completed' || nextStatus === 'active') {
        onClose()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleAttachRecording = async () => {
    if (!project || !attachRecId) return
    setBusy(true)
    setError('')
    try {
      await gameCutApi.attachProjectRecording(project.id, {
        recording_id: Number(attachRecId),
        role: attachRole,
        sort_order: project.recordings?.length ?? 0,
      })
      setAttachRecId('')
      await loadDetails()
      await onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDetachRecording = async (recordingId: number) => {
    if (!project) return
    setBusy(true)
    setError('')
    try {
      await gameCutApi.detachProjectRecording(project.id, recordingId)
      await loadDetails()
      await onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const openNewDeliverable = () => {
    setEditingDeliverable(null)
    setDelForm({
      title: '',
      deliverable_type: 'full_video',
      aspect_ratio: '16:9',
      target_duration_seconds: '',
      target_resolution: '',
      lifecycle: 'planned',
      platform: 'youtube',
      editing_instructions: '',
      description: '',
    })
    setDeliverableFormOpen(true)
  }

  const openEditDeliverable = (del: BackendDeliverable) => {
    setEditingDeliverable(del)
    setDelForm({
      title: del.title,
      deliverable_type: del.deliverable_type,
      aspect_ratio: del.aspect_ratio,
      target_duration_seconds: del.target_duration_seconds
        ? String(del.target_duration_seconds)
        : '',
      target_resolution: del.target_resolution ?? '',
      lifecycle: del.lifecycle,
      platform: del.platform,
      editing_instructions: del.editing_instructions ?? '',
      description: del.description ?? '',
    })
    setDeliverableFormOpen(true)
  }

  const handleSaveDeliverable = async () => {
    if (!project || !delForm.title.trim()) return
    setBusy(true)
    setError('')
    try {
      const payload = {
        title: delForm.title.trim(),
        deliverable_type: delForm.deliverable_type,
        aspect_ratio: delForm.aspect_ratio,
        target_duration_seconds: delForm.target_duration_seconds || null,
        target_resolution: delForm.target_resolution || null,
        lifecycle: delForm.lifecycle,
        platform: delForm.platform || 'youtube',
        editing_instructions: delForm.editing_instructions || null,
        description: delForm.description || null,
      }
      if (editingDeliverable) {
        await gameCutApi.updateDeliverable(editingDeliverable.id, payload)
      } else {
        await gameCutApi.createProjectDeliverable(project.id, payload)
      }
      setDeliverableFormOpen(false)
      setEditingDeliverable(null)
      await loadDetails()
      await onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleToggleDeliverableDone = async (del: BackendDeliverable) => {
    setBusy(true)
    setError('')
    try {
      await gameCutApi.updateDeliverable(del.id, { review_done: !del.review_done })
      await loadDetails()
      await onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteDeliverable = async (deliverableId: number) => {
    setBusy(true)
    setError('')
    try {
      await gameCutApi.deleteDeliverable(deliverableId)
      await loadDetails()
      await onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleCreateProduction = async () => {
    if (!project || !productionName.trim()) return
    setBusy(true)
    setError('')
    try {
      await gameCutApi.createProduction({
        project_id: project.id,
        deliverable_id: productionDeliverableId ? Number(productionDeliverableId) : null,
        name: productionName.trim(),
      })
      setProductionName('')
      setProductionDeliverableId('')
      await loadDetails()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleAddJob = async (productionId: number) => {
    const draft = jobFormByProd[productionId]
    if (!draft?.job_key.trim()) return
    setBusy(true)
    setError('')
    try {
      await gameCutApi.createProductionJob(productionId, {
        job_key: draft.job_key.trim(),
        job_type: draft.job_type,
      })
      setJobFormByProd((prev) => ({
        ...prev,
        [productionId]: { job_key: '', job_type: draft.job_type },
      }))
      await loadDetails()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleJobStatusChange = async (jobId: number, nextStatus: GameCutJobStatus) => {
    setBusy(true)
    setError('')
    try {
      await gameCutApi.updateProductionJob(jobId, { status: nextStatus })
      await loadDetails()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (historyDeliverable) {
    return (
      <DeliverableHistoryModal
        deliverable={historyDeliverable}
        onOpenCandidate={
          onOpenCandidate
            ? (candidateKey) => {
                setHistoryDeliverable(null)
                onClose()
                onOpenCandidate(candidateKey)
              }
            : undefined
        }
        onOpenReview={
          onOpenReview
            ? (reviewId) => {
                setHistoryDeliverable(null)
                onClose()
                onOpenReview(reviewId)
              }
            : undefined
        }
        onClose={() => setHistoryDeliverable(null)}
      />
    )
  }

  return (
    <Modal
      title={project ? project.name : `Project #${projectId}`}
      subtitle={
        project
          ? `${PROJECT_STATUS_LABELS[project.status ?? 'draft']}${project.game_title ? ` · ${project.game_title}` : ''}${project.slug ? ` · ${project.slug}` : ''}`
          : 'Loading project details...'
      }
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}
        {loading && !project ? <p className="vr-note">Loading project...</p> : null}

        {project ? (
          <>
            <div className="gc-history-facts">
              <div>
                <span className="vr-subtle-label">Game</span>
                <p>{project.game_title || '—'}</p>
              </div>
              <div>
                <span className="vr-subtle-label">Status</span>
                <p>{PROJECT_STATUS_LABELS[project.status ?? 'draft']}</p>
              </div>
              <div>
                <span className="vr-subtle-label">Target publish</span>
                <p className="tabular">{formatDateTime(project.target_publish_at)}</p>
              </div>
              {project.status === 'completed' ? (
                <div>
                  <span className="vr-subtle-label">Completed</span>
                  <p className="tabular">{formatDateTime(project.completed_at)}</p>
                </div>
              ) : null}
              <div>
                <span className="vr-subtle-label">Description</span>
                <p>{project.description || '—'}</p>
              </div>
              <div>
                <span className="vr-subtle-label">Creative direction</span>
                <p>{project.creative_direction || '—'}</p>
              </div>
              <div>
                <span className="vr-subtle-label">Editing preferences</span>
                <p>{project.editing_preferences || '—'}</p>
              </div>
            </div>

            <Panel
              title="Attached recordings"
              meta={`${project.recordings?.length ?? 0} linked`}
              flush
            >
              {project.recordings && project.recordings.length > 0 ? (
                <div className="list-table">
                  {project.recordings.map((link) => (
                    <div key={link.id} className="list-row">
                      <div className="list-row-main">
                        <span className="list-row-title">{link.recording.filename}</span>
                        <span className="list-row-meta tabular">
                          {link.role} · {formatDuration(link.recording.duration_seconds)} ·{' '}
                          {link.recording.availability}
                          {link.recording.file_verified ? '' : ' · unverified on disk'}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={busy}
                        onClick={() => void handleDetachRecording(link.recording_id)}
                      >
                        <Unlink size={12} /> Detach
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="No recordings attached." />
              )}
              {availableRecordings.length > 0 ? (
                <div className="form-grid gc-panel-pad">
                  <div className="form-field">
                    <CustomSelect
                      id="attach-rec-select"
                      ariaLabel="Select recording to attach"
                      value={attachRecId}
                      onChange={setAttachRecId}
                      options={[
                        { value: '', label: 'Select recording...' },
                        ...availableRecordings.map((rec) => ({
                          value: String(rec.id),
                          label: rec.filename,
                        })),
                      ]}
                    />
                  </div>
                  <div className="row-actions">
                    <CustomSelect
                      id="attach-role-select"
                      ariaLabel="Select recording role"
                      compact
                      value={attachRole}
                      onChange={(next) => setAttachRole(next as GameCutProjectRecordingRole)}
                      options={[
                        { value: 'primary', label: 'primary' },
                        { value: 'b_roll', label: 'b_roll' },
                        { value: 'audio_only', label: 'audio_only' },
                        { value: 'reference', label: 'reference' },
                        { value: 'supplemental', label: 'supplemental' },
                      ]}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busy || !attachRecId}
                      onClick={() => void handleAttachRecording()}
                    >
                      <Link2 size={12} /> Attach
                    </button>
                  </div>
                </div>
              ) : !recordingsLoaded && onEnsureRecordings ? (
                <div className="gc-panel-pad gc-lazy-recordings">
                  <span className="gc-field-hint">
                    Load recordings catalogue to attach additional clips.
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={loadingRecs}
                    onClick={() => void handleLoadRecordings()}
                  >
                    {loadingRecs ? 'Loading recordings...' : 'Attach recording'}
                  </button>
                </div>
              ) : null}
            </Panel>

            <Panel
              title="Deliverables"
              meta={`${project.deliverables?.length ?? 0} planned`}
              action={
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={openNewDeliverable}
                >
                  <Plus size={12} /> Add deliverable
                </button>
              }
              flush
            >
              {deliverableFormOpen ? (
                <div className="gc-modal-stack gc-panel-pad">
                  <div className="form-grid">
                    <label className="form-field form-span-2">
                      <span>Title</span>
                      <input
                        value={delForm.title}
                        onChange={(e) => setDelForm({ ...delForm, title: e.target.value })}
                      />
                    </label>
                    <div className="form-field">
                      <span>Type</span>
                      <CustomSelect
                        id="core-del-type"
                        ariaLabel="Deliverable type"
                        value={delForm.deliverable_type}
                        onChange={(next) => {
                          const dtype = next as GameCutDeliverableType
                          setDelForm({
                            ...delForm,
                            deliverable_type: dtype,
                            aspect_ratio: dtype === 'short' ? '9:16' : delForm.aspect_ratio,
                          })
                        }}
                        options={(
                          Object.keys(CORE_DELIVERABLE_TYPE_LABELS) as GameCutDeliverableType[]
                        ).map((key) => ({ value: key, label: CORE_DELIVERABLE_TYPE_LABELS[key] }))}
                      />
                    </div>
                    <div className="form-field">
                      <span>Aspect ratio</span>
                      <CustomSelect
                        id="core-del-aspect"
                        ariaLabel="Deliverable aspect ratio"
                        value={delForm.aspect_ratio}
                        onChange={(next) =>
                          setDelForm({ ...delForm, aspect_ratio: next as GameCutAspectRatio })
                        }
                        options={[
                          { value: '16:9', label: '16:9' },
                          { value: '9:16', label: '9:16' },
                          { value: '1:1', label: '1:1' },
                          { value: '4:5', label: '4:5' },
                        ]}
                      />
                    </div>
                    <div className="form-field">
                      <span>Lifecycle</span>
                      <CustomSelect
                        id="core-del-lifecycle"
                        ariaLabel="Deliverable lifecycle"
                        value={delForm.lifecycle}
                        onChange={(next) =>
                          setDelForm({
                            ...delForm,
                            lifecycle: next as GameCutDeliverableLifecycle,
                          })
                        }
                        options={(
                          Object.keys(CORE_LIFECYCLE_LABELS) as GameCutDeliverableLifecycle[]
                        ).map((key) => ({ value: key, label: CORE_LIFECYCLE_LABELS[key] }))}
                      />
                    </div>
                    <label className="form-field">
                      <span>Target duration (s)</span>
                      <input
                        type="number"
                        min="1"
                        value={delForm.target_duration_seconds}
                        onChange={(e) =>
                          setDelForm({ ...delForm, target_duration_seconds: e.target.value })
                        }
                      />
                    </label>
                    <label className="form-field form-span-2">
                      <span>Editing instructions (optional)</span>
                      <textarea
                        rows={2}
                        value={delForm.editing_instructions}
                        onChange={(e) =>
                          setDelForm({ ...delForm, editing_instructions: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <div className="row-actions row-actions-end">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setDeliverableFormOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || !delForm.title.trim()}
                      onClick={() => void handleSaveDeliverable()}
                    >
                      {editingDeliverable ? 'Save deliverable' : 'Create deliverable'}
                    </button>
                  </div>
                </div>
              ) : null}

              {project.deliverables && project.deliverables.length > 0 ? (
                <div className="list-table">
                  {project.deliverables.map((del) => (
                    <div key={del.id} className="list-row">
                      <div className="list-row-main">
                        <div className="gc-history-title-row">
                          <span
                            className={`gc-format-tag${del.deliverable_type === 'short' ? ' is-short' : ''}`}
                          >
                            {del.aspect_ratio} {CORE_DELIVERABLE_TYPE_LABELS[del.deliverable_type]}
                          </span>
                          <span className="list-row-title">{del.title}</span>
                        </div>
                        <span className="list-row-meta tabular">
                          {del.platform}
                          {del.target_duration_seconds ? ` · ${del.target_duration_seconds}s` : ''}
                          {del.review_done ? ' · review done' : ' · pending review'}
                        </span>
                      </div>
                      <div className="row-actions">
                        <span className={`gc-lifecycle gc-lc-${getCoreLifecycleTone(del.lifecycle)}`}>
                          {CORE_LIFECYCLE_LABELS[del.lifecycle]}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={busy}
                          onClick={() => void handleToggleDeliverableDone(del)}
                        >
                          <Check size={12} /> {del.review_done ? 'Undo done' : 'Mark done'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          aria-label={`View revision history for ${del.title}`}
                          onClick={() => setHistoryDeliverable(del)}
                        >
                          <History size={12} /> History
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          aria-label={`Edit ${del.title}`}
                          onClick={() => openEditDeliverable(del)}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          aria-label={`Delete ${del.title}`}
                          disabled={busy}
                          onClick={() => void handleDeleteDeliverable(del.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState title="No deliverables yet." />
              )}
              <p className="vr-note gc-panel-note">
                Highlight moments and automated YouTube publishing are not available on the unified
                GameCut Core API yet.
              </p>
            </Panel>

            <Panel
              title="Production runs & jobs"
              meta={`${productions.length} tracked · metadata only`}
              flush
            >
              <div className="inline-notice gc-inline-notice-inset" role="status">
                <span>
                  Production jobs track state metadata only. Real FFmpeg execution, file downloads,
                  and automated retries are pending backend worker support.
                </span>
              </div>

              <div className="form-grid gc-panel-pad-x">
                <label className="form-field">
                  <input
                    placeholder="New production run name"
                    value={productionName}
                    onChange={(e) => setProductionName(e.target.value)}
                  />
                </label>
                <div className="row-actions">
                  <CustomSelect
                    id="prod-deliverable-select"
                    ariaLabel="Link deliverable"
                    compact
                    value={productionDeliverableId}
                    onChange={setProductionDeliverableId}
                    options={[
                      { value: '', label: 'All / unlinked' },
                      ...(project.deliverables ?? []).map((d) => ({
                        value: String(d.id),
                        label: d.title,
                      })),
                    ]}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy || !productionName.trim()}
                    onClick={() => void handleCreateProduction()}
                  >
                    <Plus size={12} /> Add run
                  </button>
                </div>
              </div>

              {productions.length > 0 ? (
                <div className="list-table">
                  {productions.map((prod) => {
                    const draft = jobFormByProd[prod.id] ?? { job_key: '', job_type: 'probe' as GameCutJobType }
                    return (
                      <div key={prod.id} className="gc-panel-pad">
                        <div className="list-row-main">
                          <span className="list-row-title">
                            Run #{prod.run_number} · {prod.name}
                          </span>
                          <span className="list-row-meta tabular">
                            {PRODUCTION_STATUS_LABELS[prod.status]} · {prod.progress_pct}% ·{' '}
                            {prod.jobs.length} {prod.jobs.length === 1 ? 'job' : 'jobs'}
                            {prod.output_path ? ` · ${prod.output_path}` : ''}
                          </span>
                        </div>

                        {prod.jobs.length > 0 ? (
                          <div className="table-scroll gc-row-gap-top">
                            <table className="data-table">
                              <thead>
                                <tr>
                                  <th>Key</th>
                                  <th>Type</th>
                                  <th>Status</th>
                                  <th className="num">Attempts</th>
                                  <th>Track</th>
                                </tr>
                              </thead>
                              <tbody>
                                {prod.jobs.map((job) => (
                                  <tr key={job.id}>
                                    <td className="cell-strong">{job.job_key}</td>
                                    <td>{JOB_TYPE_LABELS[job.job_type]}</td>
                                    <td>
                                      <span
                                        className={`gc-lifecycle gc-lc-${getProductionStatusTone(job.status)}`}
                                      >
                                        {JOB_STATUS_LABELS[job.status]}
                                      </span>
                                    </td>
                                    <td className="num tabular">{job.attempts.length}</td>
                                    <td>
                                      <CustomSelect
                                        id={`job-status-${job.id}`}
                                        ariaLabel={`Update status for ${job.job_key}`}
                                        compact
                                        value={job.status}
                                        onChange={(next) =>
                                          void handleJobStatusChange(job.id, next as GameCutJobStatus)
                                        }
                                        options={(Object.keys(JOB_STATUS_LABELS) as GameCutJobStatus[]).map(
                                          (key) => ({ value: key, label: JOB_STATUS_LABELS[key] }),
                                        )}
                                      />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : null}

                        <div className="row-actions gc-row-gap-top">
                          <input
                            placeholder="Job key (e.g. probe-source)"
                            value={draft.job_key}
                            onChange={(e) =>
                              setJobFormByProd((prev) => ({
                                ...prev,
                                [prod.id]: { ...draft, job_key: e.target.value },
                              }))
                            }
                          />
                          <CustomSelect
                            id={`new-job-type-${prod.id}`}
                            ariaLabel="Select job type"
                            compact
                            value={draft.job_type}
                            onChange={(next) =>
                              setJobFormByProd((prev) => ({
                                ...prev,
                                [prod.id]: { ...draft, job_type: next as GameCutJobType },
                              }))
                            }
                            options={(Object.keys(JOB_TYPE_LABELS) as GameCutJobType[]).map(
                              (key) => ({ value: key, label: JOB_TYPE_LABELS[key] }),
                            )}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={busy || !draft.job_key.trim()}
                            onClick={() => void handleAddJob(prod.id)}
                          >
                            <Plus size={12} /> Add job
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <EmptyState title="No production runs tracked for this project yet." />
              )}
            </Panel>
          </>
        ) : null}
      </div>

      <div className="modal-actions">
        {project ? (
          <>
            {project.status === 'completed' ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void handleTransitionStatus('active')}
              >
                <RotateCcw size={13} /> Reopen project
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void handleTransitionStatus('completed')}
              >
                <Check size={13} /> Mark completed
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onEditProject(project)}
            >
              <Pencil size={13} /> Edit
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => onDeleteProject(project)}
            >
              <Trash2 size={13} /> Delete
            </button>
          </>
        ) : null}
        <div className="modal-actions-spacer" />
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  )
}

export function ProductionsCoreView({
  projects,
  isMockMode,
}: {
  projects: Project[]
  isMockMode: boolean
}) {
  const [productions, setProductions] = useState<BackendProduction[]>([])
  const [assetsByProduction, setAssetsByProduction] = useState<Map<number, BackendChannelAsset>>(
    () => new Map(),
  )
  const [profilesInfo, setProfilesInfo] = useState<RenderProfilesResponse | null>(null)
  const [approvedReviews, setApprovedReviews] = useState<VisionReviewSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyJobId, setBusyJobId] = useState<number | null>(null)

  // Start render modal state
  const [renderModalOpen, setRenderModalOpen] = useState(false)
  const [renderProjectId, setRenderProjectId] = useState('')
  const [renderDeliverableId, setRenderDeliverableId] = useState('')
  const [renderDeliverables, setRenderDeliverables] = useState<BackendDeliverable[]>([])
  const [renderName, setRenderName] = useState('')
  const [renderPlanSource, setRenderPlanSource] = useState<'review' | 'plan'>('review')
  const [renderReviewId, setRenderReviewId] = useState('')
  const [renderAnalysisPlanId, setRenderAnalysisPlanId] = useState('')
  const [renderProfileKey, setRenderProfileKey] = useState('youtube_1080p_h264')
  const [startingRender, setStartingRender] = useState(false)
  const [previewAsset, setPreviewAsset] = useState<BackendChannelAsset | null>(null)

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  )

  const loadProductions = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true)
    try {
      const [prodList, assetPage] = await Promise.all([
        gameCutApi.listAllProductions(),
        gameCutApi.listChannelAssets({ limit: 200 }),
      ])
      setProductions(prodList)
      const map = new Map<number, BackendChannelAsset>()
      for (const asset of assetPage.items) {
        if (asset.production_id != null) {
          const existing = map.get(asset.production_id)
          if (!existing || (asset.is_primary && !existing.is_primary)) {
            map.set(asset.production_id, asset)
          }
        }
      }
      setAssetsByProduction(map)
    } catch (err) {
      if (!opts?.silent) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (!opts?.silent) setLoading(false)
    }
  }, [])

  const loadCapabilitiesAndReviews = useCallback(async () => {
    try {
      const caps = await gameCutApi.getRenderProfiles()
      setProfilesInfo(caps)
      const firstAvail = caps.profiles.find((p) => p.available)
      if (firstAvail) {
        setRenderProfileKey((prev) =>
          caps.profiles.some((p) => p.key === prev) ? prev : firstAvail.key,
        )
      }
    } catch {
      setProfilesInfo(null)
    }
    try {
      const reviewsPage = await visionReviewApi.listReviews({ limit: 100 })
      const eligible = reviewsPage.items.filter(
        (r) => r.lifecycle_status === 'approved' || r.lifecycle_status === 'rendered',
      )
      setApprovedReviews(eligible)
    } catch {
      setApprovedReviews([])
    }
  }, [])

  useEffect(() => {
    void loadProductions()
    void loadCapabilitiesAndReviews()
  }, [loadCapabilitiesAndReviews, loadProductions])

  // Load deliverables when project selection changes in Start Render modal
  useEffect(() => {
    if (!renderProjectId) {
      setRenderDeliverables([])
      setRenderDeliverableId('')
      return
    }
    let active = true
    gameCutApi
      .listProjectDeliverables(Number(renderProjectId))
      .then((list) => {
        if (active) setRenderDeliverables(list)
      })
      .catch(() => {
        if (active) setRenderDeliverables([])
      })
    return () => {
      active = false
    }
  }, [renderProjectId])

  // Bounded polling while any production or render job is queued/running
  const hasActiveRun = useMemo(
    () =>
      productions.some(
        (p) =>
          p.status === 'queued' ||
          p.status === 'running' ||
          p.jobs.some((j) => j.status === 'queued' || j.status === 'running'),
      ),
    [productions],
  )

  useEffect(() => {
    if (!hasActiveRun) return
    const timer = window.setInterval(() => {
      void loadProductions({ silent: true })
    }, 2500)
    return () => window.clearInterval(timer)
  }, [hasActiveRun, loadProductions])

  const totalJobs = productions.reduce((sum, prod) => sum + prod.jobs.length, 0)

  const getLatestRenderJob = (prod: BackendProduction): BackendProductionJob | null => {
    const renders = prod.jobs.filter((j) => j.job_type === 'render')
    if (renders.length === 0) return prod.jobs[prod.jobs.length - 1] ?? null
    return renders.reduce((latest, curr) => (curr.id >= latest.id ? curr : latest))
  }

  const handleStartRender = async () => {
    if (!renderProjectId || !renderName.trim()) return
    const reviewId =
      renderPlanSource === 'review' && renderReviewId ? Number(renderReviewId) : null
    const planId =
      renderPlanSource === 'plan' && renderAnalysisPlanId ? Number(renderAnalysisPlanId) : null
    if (!reviewId && !planId) {
      setError('Select an approved Vision Review or enter an approved Analysis Plan ID.')
      return
    }
    setStartingRender(true)
    setError('')
    setNotice('')
    try {
      const prod = await gameCutApi.createProduction({
        project_id: Number(renderProjectId),
        deliverable_id: renderDeliverableId ? Number(renderDeliverableId) : null,
        analysis_plan_id: planId,
        name: renderName.trim(),
        status: 'queued',
      })
      await gameCutApi.startProductionRender(prod.id, {
        profile: renderProfileKey,
        vision_review_id: reviewId,
        analysis_plan_id: planId,
      })
      setRenderModalOpen(false)
      setRenderName('')
      setRenderReviewId('')
      setRenderAnalysisPlanId('')
      setNotice(
        'Render queued for the GameCut worker. Output will never auto-publish to YouTube.',
      )
      await loadProductions()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setStartingRender(false)
    }
  }

  const handleCancelJob = async (jobId: number) => {
    setBusyJobId(jobId)
    setError('')
    setNotice('')
    try {
      await gameCutApi.cancelProductionJob(jobId)
      setNotice(`Job #${jobId} cancelled.`)
      await loadProductions()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyJobId(null)
    }
  }

  const handleRetryJob = async (jobId: number) => {
    setBusyJobId(jobId)
    setError('')
    setNotice('')
    try {
      await gameCutApi.retryProductionJob(jobId)
      setNotice(`Job #${jobId} re-queued for worker execution.`)
      await loadProductions()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyJobId(null)
    }
  }

  const renderDisabled = profilesInfo !== null && !profilesInfo.ffmpeg_available

  return (
    <div className="page-stack">
      <PageHeader
        title="Renders & Exports"
        meta={`${productions.length} production runs · ${totalJobs} tracked jobs${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <button
            type="button"
            className="btn btn-primary"
            disabled={renderDisabled}
            title={
              renderDisabled
                ? 'FFmpeg is not available on this host.'
                : 'Queue a real FFmpeg render from an approved editing plan.'
            }
            onClick={() => {
              setError('')
              setNotice('')
              setRenderModalOpen(true)
            }}
          >
            <Play size={14} /> Start render
          </button>
        }
      />

      <div className="inline-notice" role="status">
        <span>
          Real FFmpeg renders execute asynchronously in the standalone GameCut worker using approved
          editing plans. Completed outputs are registered as channel assets for manual review and
          are never auto-published to YouTube.
          {profilesInfo
            ? ` Host encoders: H.264 ${profilesInfo.has_libx264 ? 'ready' : 'unavailable'} · HEVC HDR ${profilesInfo.supports_hdr_hevc ? 'capable' : 'SDR fallback only'}.`
            : ''}
        </span>
      </div>

      {notice ? (
        <div className="inline-notice" role="status">
          <CheckCircle2 size={14} />
          <span>{notice}</span>
        </div>
      ) : null}

      {error ? (
        <div className="inline-notice notice-error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      <Panel title="Production runs" meta={`${productions.length} total`} flush>
        {loading ? (
          <EmptyState title="Loading production runs..." />
        ) : productions.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Project</th>
                  <th>Status</th>
                  <th className="num">Progress</th>
                  <th>Output &amp; Details</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {productions.map((prod) => {
                  const latestJob = getLatestRenderJob(prod)
                  const asset = assetsByProduction.get(prod.id) ?? null
                  const meta = (asset?.metadata_json ?? {}) as Record<string, unknown>
                  const isHdr = Boolean(meta.is_hdr === true)
                  const hdrFormat = typeof meta.hdr_format === 'string' ? meta.hdr_format : null
                  const videoCodec =
                    typeof meta.video_codec === 'string' ? meta.video_codec : null
                  const durationSec =
                    typeof meta.duration_seconds === 'number' ? meta.duration_seconds : null
                  const canCancel =
                    latestJob !== null &&
                    (latestJob.status === 'queued' || latestJob.status === 'running')
                  const canRetry =
                    latestJob !== null &&
                    (latestJob.status === 'failed' || latestJob.status === 'cancelled')
                  const isBusy = latestJob !== null && busyJobId === latestJob.id
                  const pct =
                    latestJob?.status === 'running' ? latestJob.progress_pct : prod.progress_pct

                  return (
                    <tr key={prod.id}>
                      <td className="cell-strong">
                        #{prod.run_number} · {prod.name}
                        {latestJob && (
                          <div className="muted-cell" style={{ fontSize: 11, fontWeight: 400 }}>
                            {JOB_TYPE_LABELS[latestJob.job_type] || latestJob.job_type} · Job #
                            {latestJob.id} ({JOB_STATUS_LABELS[latestJob.status] || latestJob.status})
                          </div>
                        )}
                      </td>
                      <td>
                        {projectNameById.get(prod.project_id) || `Project #${prod.project_id}`}
                      </td>
                      <td>
                        <span className={`gc-lifecycle gc-lc-${getProductionStatusTone(prod.status)}`}>
                          {PRODUCTION_STATUS_LABELS[prod.status]}
                        </span>
                      </td>
                      <td className="num tabular" style={{ minWidth: 96 }}>
                        <div>{pct}%</div>
                        {(prod.status === 'queued' || prod.status === 'running') && (
                          <div
                            style={{
                              height: 4,
                              marginTop: 4,
                              borderRadius: 99,
                              background: 'rgba(255,255,255,0.08)',
                              overflow: 'hidden',
                            }}
                          >
                            <div
                              style={{
                                height: '100%',
                                width: `${Math.max(0, Math.min(100, pct))}%`,
                                background: 'var(--accent, #3b82f6)',
                                transition: 'width 200ms ease',
                              }}
                            />
                          </div>
                        )}
                      </td>
                      <td className="muted-cell">
                        {asset ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={{ color: 'var(--text)' }}>
                              <Film size={12} className="inline-icon" /> {asset.filename || 'Rendered output'}
                            </span>
                            <span style={{ fontSize: 11 }}>
                              {[
                                asset.width && asset.height ? `${asset.width}×${asset.height}` : null,
                                videoCodec,
                                durationSec ? formatRecordingDuration(durationSec) : null,
                                asset.file_size_bytes
                                  ? formatRecordingSize(asset.file_size_bytes)
                                  : null,
                                isHdr ? hdrFormat || 'HDR' : 'SDR',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
                        ) : prod.error_message || latestJob?.last_error ? (
                          <span style={{ color: '#fca5a5', fontSize: 12 }}>
                            {prod.error_message || latestJob?.last_error}
                          </span>
                        ) : (
                          <span>
                            {prod.status === 'queued'
                              ? 'Queued for worker'
                              : prod.status === 'running'
                                ? 'Rendering...'
                                : 'No output yet'}
                          </span>
                        )}
                      </td>
                      <td>
                        <div className="row-actions">
                          {canCancel && latestJob && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={isBusy}
                              onClick={() => void handleCancelJob(latestJob.id)}
                            >
                              <X size={12} /> Cancel
                            </button>
                          )}
                          {canRetry && latestJob && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={isBusy}
                              onClick={() => void handleRetryJob(latestJob.id)}
                            >
                              <RotateCcw size={12} /> Retry
                            </button>
                          )}
                          {asset && (
                            <>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => setPreviewAsset(asset)}
                              >
                                <Play size={12} /> Preview
                              </button>
                              <a
                                className="btn btn-secondary btn-sm"
                                href={gameCutApi.getChannelAssetMediaUrl(asset.id, {
                                  download: true,
                                })}
                                download={asset.filename || undefined}
                              >
                                <Download size={12} /> Download
                              </a>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No production runs yet"
            description="Click Start render to queue a real FFmpeg export from an approved Vision Review or Analysis Plan."
          />
        )}
      </Panel>

      {renderModalOpen && (
        <Modal
          title="Start FFmpeg Render"
          onClose={() => {
            if (!startingRender) setRenderModalOpen(false)
          }}
        >
          <div className="form-grid" style={{ gap: 14 }}>
            <div className="form-field">
              <span>Project</span>
              <CustomSelect
                id="render-project-select"
                ariaLabel="Select project to render"
                value={renderProjectId}
                onChange={setRenderProjectId}
                options={[
                  { value: '', label: 'Select a project...' },
                  ...projects.map((p) => ({ value: String(p.id), label: p.name })),
                ]}
              />
            </div>
            <div className="form-field">
              <span>Deliverable (optional)</span>
              <CustomSelect
                id="render-deliverable-select"
                ariaLabel="Select target deliverable"
                value={renderDeliverableId}
                onChange={setRenderDeliverableId}
                options={[
                  { value: '', label: 'None / standalone run' },
                  ...renderDeliverables.map((d) => ({
                    value: String(d.id),
                    label: `${d.title} (${CORE_DELIVERABLE_TYPE_LABELS[d.deliverable_type] || d.deliverable_type})`,
                  })),
                ]}
              />
            </div>
            <label className="form-field" style={{ gridColumn: '1 / -1' }}>
              <span>Render run name</span>
              <input
                value={renderName}
                placeholder="e.g. YouTube final cut"
                onChange={(e) => setRenderName(e.target.value)}
              />
            </label>
            <div className="form-field">
              <span>Approved editing plan source</span>
              <CustomSelect
                id="render-plan-source"
                ariaLabel="Select approved plan source"
                value={renderPlanSource}
                onChange={(v) => setRenderPlanSource(v === 'plan' ? 'plan' : 'review')}
                options={[
                  { value: 'review', label: 'Approved Vision Review' },
                  { value: 'plan', label: 'Approved Analysis Plan ID' },
                ]}
              />
            </div>
            {renderPlanSource === 'review' ? (
              <div className="form-field">
                <span>Vision Review</span>
                <CustomSelect
                  id="render-review-select"
                  ariaLabel="Select approved vision review"
                  value={renderReviewId}
                  onChange={setRenderReviewId}
                  options={[
                    {
                      value: '',
                      label: approvedReviews.length
                        ? 'Select approved review...'
                        : 'No approved reviews found',
                    },
                    ...approvedReviews.map((r) => ({
                      value: String(r.id),
                      label: `#${r.id} · ${r.name} (${r.lifecycle_status})`,
                    })),
                  ]}
                />
              </div>
            ) : (
              <label className="form-field">
                <span>Analysis Plan ID</span>
                <input
                  type="number"
                  min={1}
                  value={renderAnalysisPlanId}
                  placeholder="Approved plan ID"
                  onChange={(e) => setRenderAnalysisPlanId(e.target.value)}
                />
              </label>
            )}
            <div className="form-field" style={{ gridColumn: '1 / -1' }}>
              <span>Output profile</span>
              <CustomSelect
                id="render-profile-select"
                ariaLabel="Select render output profile"
                value={renderProfileKey}
                onChange={setRenderProfileKey}
                options={(profilesInfo?.profiles ?? []).map((p) => ({
                  value: p.key,
                  label: `${p.label} · ${p.width}×${p.height} (${p.aspect_ratio})${p.available ? '' : ' — unavailable'}`,
                }))}
              />
            </div>
          </div>
          <p className="muted-cell" style={{ fontSize: 12, marginTop: 12 }}>
            Rendering runs in the background worker and creates a playable channel asset without
            modifying source files or auto-publishing to YouTube.
          </p>
          <div className="row-actions row-actions-end gc-actions-gap-top">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={startingRender}
              onClick={() => setRenderModalOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={startingRender || !renderProjectId || !renderName.trim()}
              onClick={() => void handleStartRender()}
            >
              <Play size={14} /> {startingRender ? 'Queueing...' : 'Queue render'}
            </button>
          </div>
        </Modal>
      )}

      {previewAsset && (
        <Modal
          title={previewAsset.label || previewAsset.filename || 'Rendered Output Preview'}
          onClose={() => setPreviewAsset(null)}
        >
          <video
            controls
            preload="metadata"
            src={gameCutApi.getChannelAssetMediaUrl(previewAsset.id)}
            style={{ width: '100%', maxHeight: '60vh', borderRadius: 8, background: '#000' }}
          />
          <div className="row-actions row-actions-end gc-actions-gap-top">
            <a
              className="btn btn-primary btn-sm"
              href={gameCutApi.getChannelAssetMediaUrl(previewAsset.id, { download: true })}
              download={previewAsset.filename || undefined}
            >
              <Download size={12} /> Download file
            </a>
          </div>
        </Modal>
      )}
    </div>
  )
}

