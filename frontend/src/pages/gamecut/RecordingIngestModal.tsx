import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Film,
  FolderOpen,
  Loader2,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react'
import { SearchableSelect } from '../../components/ui/SelectControls'
import { buildGameSelectOptions } from '../../components/ui/selectUtils'
import { Modal } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import { chunkItems, formatFileSizeBytes } from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import type {
  BackendGame,
  NativePickerCapabilities,
  RecordingFingerprintStatusResponse,
  RecordingRegisterItemResult,
  ScanFolderResponse,
  ScannedVideoItem,
} from '../../types/domain'

export type RecordingIngestSource = 'device' | 'storage'

/** @deprecated Kept only for legacy prop callers. */
export type RecordingIngestTab = 'upload' | 'import' | RecordingIngestSource

interface RecordingIngestModalProps {
  initialSource?: RecordingIngestSource
  initialTab?: RecordingIngestTab
  games: BackendGame[]
  onSuccess: (pendingFingerprintIds?: number[]) => Promise<void> | void
  onClose: () => void
}

interface BatchRegisterSummary {
  total: number
  processed: number
  registered_count: number
  updated_count: number
  skipped_count: number
  error_count: number
  fingerprints_queued: number
  results: RecordingRegisterItemResult[]
}

const REGISTER_CHUNK_SIZE = 200
const FINGERPRINT_POLL_INTERVAL_MS = 1200

function formatErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `Duplicate recording: ${err.message}`
    if (err.status === 415) return `Unsupported format: ${err.message}`
    return err.message
  }
  if (err instanceof Error) return err.message
  return String(err)
}

function formatDurationCompact(seconds?: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null
  const total = Math.round(seconds)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function VideoIconPlaceholder() {
  return (
    <div
      className="ingest-video-thumb ingest-video-thumb-fallback"
      aria-hidden="true"
      style={{
        width: 40,
        height: 28,
        borderRadius: 6,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(255,255,255,0.06)',
        color: 'var(--text-muted)',
        flexShrink: 0,
      }}
    >
      <Film size={15} />
    </div>
  )
}

export function RecordingIngestModal({
  games,
  onSuccess,
  onClose,
}: RecordingIngestModalProps) {
  const [selectedGameId, setSelectedGameId] = useState<string>('')
  const [notes, setNotes] = useState('')
  const [searchQuery, setSearchQuery] = useState('')

  // Native picker capabilities & state
  const [pickerCaps, setPickerCaps] = useState<NativePickerCapabilities | null>(null)
  const [pickingFolder, setPickingFolder] = useState(false)
  const [scanningFolder, setScanningFolder] = useState(false)
  const [approvingFolder, setApprovingFolder] = useState(false)
  const [pickerNotice, setPickerNotice] = useState<{
    tone: 'info' | 'warning' | 'error'
    text: string
  } | null>(null)

  // Scanned folder results & checkbox selection
  const [scanResult, setScanResult] = useState<ScanFolderResponse | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())

  // Registration & background SHA-256 fingerprint tracking
  const [registering, setRegistering] = useState(false)
  const [registerError, setRegisterError] = useState('')
  const [registerSummary, setRegisterSummary] = useState<BatchRegisterSummary | null>(null)
  const [fingerprintStatuses, setFingerprintStatuses] = useState<
    Map<number, RecordingFingerprintStatusResponse>
  >(() => new Map())
  const pollTimerRef = useRef<number | null>(null)

  useEffect(() => {
    let active = true
    gameCutApi
      .getPickerCapabilities()
      .then((caps) => {
        if (active) setPickerCaps(caps)
      })
      .catch(() => {
        if (active) setPickerCaps(null)
      })
    return () => {
      active = false
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
    }
  }, [])

  const pollPendingFingerprints = useCallback(async (ids: number[]) => {
    if (!ids.length) return
    const nextPending: number[] = []
    const updates = new Map<number, RecordingFingerprintStatusResponse>()
    await Promise.all(
      ids.map(async (id) => {
        try {
          const status = await gameCutApi.getRecordingFingerprintStatus(id)
          updates.set(id, status)
          if (status.fingerprint_status === 'pending' || status.fingerprint_status === 'in_progress') {
            nextPending.push(id)
          }
        } catch {
          // Stop polling failing rows.
        }
      }),
    )
    if (updates.size > 0) {
      setFingerprintStatuses((prev) => {
        const merged = new Map(prev)
        updates.forEach((value, key) => merged.set(key, value))
        return merged
      })
    }
    if (nextPending.length > 0) {
      pollTimerRef.current = window.setTimeout(() => {
        void pollPendingFingerprints(nextPending)
      }, FINGERPRINT_POLL_INTERVAL_MS)
    } else {
      pollTimerRef.current = null
    }
  }, [])

  const runScan = useCallback(async (folderPath: string) => {
    setScanningFolder(true)
    setPickerNotice(null)
    setRegisterError('')
    try {
      const result = await gameCutApi.scanSourceFolder({
        folder_path: folderPath,
        recursive: true,
        probe_metadata: false,
      })
      setScanResult(result)
      if (result.status === 'permission_denied') {
        setPickerNotice({
          tone: 'error',
          text:
            result.permission_guidance ||
            result.approval_reason ||
            'Permission denied accessing this folder.',
        })
        setSelectedPaths(new Set())
      } else if (result.status === 'unavailable') {
        setPickerNotice({
          tone: 'error',
          text: result.approval_reason || 'Selected folder is unavailable or cannot be read.',
        })
        setSelectedPaths(new Set())
      } else if (result.status === 'ok') {
        // Default-select eligible new videos so the common case is one click to register.
        const defaults = new Set(
          result.items.filter((item) => !item.already_registered).map((item) => item.relative_path),
        )
        setSelectedPaths(defaults)
      } else {
        setSelectedPaths(new Set())
      }
    } catch (err) {
      setPickerNotice({ tone: 'error', text: formatErrorMessage(err) })
      setScanResult(null)
      setSelectedPaths(new Set())
    } finally {
      setScanningFolder(false)
    }
  }, [])

  const handleChooseFolder = async () => {
    setPickingFolder(true)
    setPickerNotice(null)
    setRegisterError('')
    setRegisterSummary(null)
    try {
      const result = await gameCutApi.pickFolderNative(
        'Select a folder containing game recordings',
      )
      if (result.status === 'cancelled') {
        setPickerNotice({ tone: 'info', text: 'Folder selection cancelled.' })
        return
      }
      if (result.status === 'permission_denied') {
        setPickerNotice({
          tone: 'error',
          text:
            result.reason ||
            'Permission denied when opening the native folder picker. Check OS privacy settings.',
        })
        return
      }
      if (result.status === 'unavailable' || !result.selected_path) {
        setPickerNotice({
          tone: 'warning',
          text:
            result.reason ||
            'Native folder selection requires StudioDeck running locally on a macOS or Windows desktop.',
        })
        return
      }
      await runScan(result.selected_path)
    } catch (err) {
      setPickerNotice({ tone: 'error', text: formatErrorMessage(err) })
    } finally {
      setPickingFolder(false)
    }
  }

  const handleApproveFolder = async () => {
    if (!scanResult?.folder_path) return
    setApprovingFolder(true)
    setPickerNotice(null)
    try {
      await gameCutApi.approveSourceFolder({
        folder_path: scanResult.folder_path,
        name: scanResult.folder_name,
      })
      await runScan(scanResult.folder_path)
    } catch (err) {
      setPickerNotice({ tone: 'error', text: formatErrorMessage(err) })
    } finally {
      setApprovingFolder(false)
    }
  }

  const gameOptions = useMemo(() => buildGameSelectOptions(games), [games])

  const discoveredItems: ScannedVideoItem[] = scanResult?.items ?? []

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return discoveredItems
    return discoveredItems.filter(
      (item) =>
        item.filename.toLowerCase().includes(q) ||
        item.relative_folder.toLowerCase().includes(q),
    )
  }, [discoveredItems, searchQuery])

  const selectedCount = selectedPaths.size
  const busy = pickingFolder || scanningFolder || approvingFolder || registering

  const togglePath = (relPath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(relPath)) next.delete(relPath)
      else next.add(relPath)
      return next
    })
  }

  const handleSelectAllFiltered = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      for (const item of filteredItems) {
        next.add(item.relative_path)
      }
      return next
    })
  }

  const handleDeselectAllFiltered = () => {
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      for (const item of filteredItems) {
        next.delete(item.relative_path)
      }
      return next
    })
  }

  const handleClearSelection = () => {
    setSelectedPaths(new Set())
  }

  const handleSubmit = async () => {
    if (!scanResult || scanResult.status !== 'ok' || selectedPaths.size === 0) return
    setRegistering(true)
    setRegisterError('')
    const paths = Array.from(selectedPaths)
    const chunks = chunkItems(paths, REGISTER_CHUNK_SIZE)
    const parsedGameId = selectedGameId ? Number(selectedGameId) : null
    const summary: BatchRegisterSummary = {
      total: paths.length,
      processed: 0,
      registered_count: 0,
      updated_count: 0,
      skipped_count: 0,
      error_count: 0,
      fingerprints_queued: 0,
      results: [],
    }
    const pendingFingerprintIds: number[] = []
    try {
      for (const batch of chunks) {
        const resp = await gameCutApi.registerRecordings({
          storage_volume_id: scanResult.storage_volume_id ?? null,
          relative_paths: batch,
          folder_subpath: null,
          recursive: true,
          game_id: Number.isFinite(parsedGameId) ? parsedGameId : null,
          notes: notes.trim() || null,
          probe_metadata: false,
          wait_for_fingerprint: false,
        })
        summary.processed += batch.length
        summary.registered_count += resp.registered_count
        summary.updated_count += resp.updated_count ?? 0
        summary.skipped_count += resp.skipped_count
        summary.error_count += resp.error_count
        summary.fingerprints_queued += resp.fingerprints_queued
        summary.results.push(...resp.results)
        for (const item of resp.results) {
          if (
            (item.status === 'registered' || item.status === 'updated') &&
            item.recording_id &&
            (item.recording?.fingerprint_status === 'pending' ||
              item.recording?.fingerprint_status === 'in_progress')
          ) {
            pendingFingerprintIds.push(item.recording_id)
          }
        }
        setRegisterSummary({ ...summary, results: [...summary.results] })
      }
      await onSuccess(pendingFingerprintIds)
      if (summary.error_count === 0) {
        onClose()
      } else if (pendingFingerprintIds.length > 0) {
        void pollPendingFingerprints(pendingFingerprintIds)
      }
    } catch (err) {
      setRegisterError(formatErrorMessage(err))
    } finally {
      setRegistering(false)
    }
  }

  return (
    <Modal
      title="Add Videos"
      subtitle="Select a folder. GameCut will find videos recursively and register their original locations without copying them."
      onClose={onClose}
      className="ingest-modal"
    >
      <div
        className="ingest-modal-body"
        style={{ display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        {/* Primary native folder picker action */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
            padding: '14px 16px',
            borderRadius: 10,
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-elevated, rgba(255,255,255,0.03))',
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            {scanResult ? (
              <>
                <div
                  style={{
                    fontWeight: 600,
                    fontSize: 14,
                    color: 'var(--text)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={scanResult.folder_path}
                >
                  {scanResult.folder_name}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-muted)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={scanResult.folder_path}
                >
                  {scanResult.friendly_path}
                </div>
              </>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                {pickerCaps && !pickerCaps.supported
                  ? pickerCaps.reason ||
                    'Native folder picker requires a local macOS or Windows desktop backend.'
                  : 'Choose a folder from this computer, an internal drive, an external drive, or a mounted network share.'}
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleChooseFolder}
            disabled={busy}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}
          >
            {pickingFolder || scanningFolder ? (
              <Loader2 size={15} className="spin" />
            ) : (
              <FolderOpen size={15} />
            )}
            {pickingFolder
              ? 'Opening picker…'
              : scanningFolder
                ? 'Scanning…'
                : scanResult
                  ? 'Change folder'
                  : 'Choose folder'}
          </button>
        </div>

        {/* Notices: cancel, permission denied, unsupported env, errors */}
        {pickerNotice && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '10px 12px',
              borderRadius: 8,
              border:
                pickerNotice.tone === 'error'
                  ? '1px solid rgba(239, 68, 68, 0.45)'
                  : pickerNotice.tone === 'warning'
                    ? '1px solid rgba(245, 158, 11, 0.45)'
                    : '1px solid var(--border-strong)',
              background:
                pickerNotice.tone === 'error'
                  ? 'rgba(239, 68, 68, 0.1)'
                  : pickerNotice.tone === 'warning'
                    ? 'rgba(245, 158, 11, 0.1)'
                    : 'rgba(255, 255, 255, 0.04)',
              color: 'var(--text)',
              fontSize: 13,
            }}
          >
            <AlertCircle size={16} style={{ marginTop: 2, flexShrink: 0 }} />
            <span style={{ lineHeight: 1.45 }}>{pickerNotice.text}</span>
          </div>
        )}

        {/* Approval prompt when folder is outside registered source locations */}
        {scanResult?.status === 'needs_approval' && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: '14px 16px',
              borderRadius: 10,
              border: '1px solid rgba(245, 158, 11, 0.4)',
              background: 'rgba(245, 158, 11, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}>
              <ShieldCheck size={16} />
              Approve source folder
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.45 }}>
              {scanResult.approval_reason ||
                'Approve this folder so GameCut can index videos in place without copying them.'}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleApproveFolder}
                disabled={approvingFolder}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
              >
                {approvingFolder && <Loader2 size={14} className="spin" />}
                Approve folder &amp; scan
              </button>
            </div>
          </div>
        )}

        {/* Discovered videos summary, toolbar & independently scrolling list */}
        {scanResult?.status === 'ok' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                fontSize: 12,
                color: 'var(--text-muted)',
              }}
            >
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <span>
                  <strong style={{ color: 'var(--text)' }}>{scanResult.total_count}</strong> found
                </span>
                <span>
                  <strong style={{ color: 'var(--text)' }}>{scanResult.new_count}</strong> new
                </span>
                <span>
                  <strong style={{ color: 'var(--text)' }}>{scanResult.registered_count}</strong>{' '}
                  already registered
                </span>
                <span>
                  <strong style={{ color: 'var(--accent, #60a5fa)' }}>{selectedCount}</strong>{' '}
                  selected
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={handleSelectAllFiltered}
                  disabled={busy || filteredItems.length === 0}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={handleDeselectAllFiltered}
                  disabled={busy || filteredItems.length === 0}
                >
                  Deselect all
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={handleClearSelection}
                  disabled={busy || selectedCount === 0}
                >
                  Clear selection
                </button>
              </div>
            </div>

            {discoveredItems.length > 0 && (
              <div style={{ position: 'relative' }}>
                <Search
                  size={14}
                  style={{
                    position: 'absolute',
                    left: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--text-muted)',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  type="text"
                  className="ingest-dark-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter discovered videos by filename or subfolder…"
                  aria-label="Filter discovered videos"
                  style={{ width: '100%', paddingLeft: 32, paddingRight: searchQuery ? 30 : 10 }}
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    style={{
                      position: 'absolute',
                      right: 8,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer',
                      padding: 2,
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            )}

            <div
              style={{
                maxHeight: 280,
                overflowY: 'auto',
                border: '1px solid var(--border-strong)',
                borderRadius: 10,
                background: 'rgba(0,0,0,0.2)',
              }}
            >
              {filteredItems.length === 0 ? (
                <div
                  style={{
                    padding: 24,
                    textAlign: 'center',
                    fontSize: 13,
                    color: 'var(--text-muted)',
                  }}
                >
                  {discoveredItems.length === 0
                    ? 'No supported video files were found inside this folder.'
                    : 'No videos match your filter.'}
                </div>
              ) : (
                filteredItems.map((item) => {
                  const checked = selectedPaths.has(item.relative_path)
                  const durationLabel = formatDurationCompact(item.duration_seconds)
                  const resLabel =
                    item.width && item.height ? `${item.width}×${item.height}` : null
                  return (
                    <label
                      key={item.relative_path}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 12px',
                        borderBottom: '1px solid var(--border, rgba(255,255,255,0.06))',
                        cursor: busy ? 'not-allowed' : 'pointer',
                        background: checked ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy}
                        onChange={() => togglePath(item.relative_path)}
                        style={{ flexShrink: 0 }}
                      />
                      <VideoIconPlaceholder />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: 13,
                            fontWeight: 500,
                            color: 'var(--text)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={item.filename}
                        >
                          {item.filename}
                        </div>
                        <div
                          style={{
                            fontSize: 11,
                            color: 'var(--text-muted)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={item.relative_folder || '/'}
                        >
                          {item.relative_folder || 'Root folder'}
                        </div>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'flex-end',
                          gap: 2,
                          flexShrink: 0,
                          fontSize: 11,
                          color: 'var(--text-muted)',
                        }}
                      >
                        <span style={{ color: 'var(--text)' }}>
                          {formatFileSizeBytes(item.file_size_bytes)}
                        </span>
                        <span>
                          {[durationLabel, resLabel].filter(Boolean).join(' · ') || item.extension}
                        </span>
                      </div>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 500,
                          padding: '2px 8px',
                          borderRadius: 6,
                          flexShrink: 0,
                          background: item.already_registered
                            ? 'rgba(255,255,255,0.08)'
                            : 'rgba(34, 197, 94, 0.14)',
                          color: item.already_registered ? 'var(--text-muted)' : '#86efac',
                        }}
                      >
                        {item.already_registered ? 'Registered · updates' : 'New'}
                      </span>
                    </label>
                  )
                })
              )}
            </div>
            {scanResult.truncated && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Showing the first {scanResult.items.length} discovered videos in this folder.
              </div>
            )}
          </div>
        )}

        {/* Optional Game & Notes metadata */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
            gap: 12,
          }}
        >
          <div className="form-field">
            <label htmlFor="ingest-game-select">Game (optional)</label>
            <SearchableSelect
              id="ingest-game-select"
              value={selectedGameId}
              options={gameOptions}
              onChange={setSelectedGameId}
              placeholder="Unassigned"
              disabled={busy}
            />
          </div>
          <div className="form-field">
            <label htmlFor="ingest-notes-input">Notes (optional)</label>
            <input
              id="ingest-notes-input"
              type="text"
              className="ingest-dark-input"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Session, patch, or capture notes"
              disabled={busy}
              style={{ width: '100%' }}
            />
          </div>
        </div>

        {/* Registration summary & background SHA-256 status */}
        {registerError && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid rgba(239, 68, 68, 0.45)',
              background: 'rgba(239, 68, 68, 0.1)',
              color: 'var(--text)',
              fontSize: 13,
            }}
          >
            <AlertCircle size={15} />
            <span>{registerError}</span>
          </div>
        )}

        {registerSummary && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid var(--border-strong)',
              background: 'rgba(255,255,255,0.03)',
              fontSize: 13,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
              <CheckCircle2 size={15} style={{ color: '#4ade80' }} />
              <span>
                Saved {registerSummary.registered_count + registerSummary.updated_count} of {registerSummary.total}
                {registerSummary.registered_count > 0
                  ? ` · ${registerSummary.registered_count} new`
                  : ''}
                {registerSummary.updated_count > 0
                  ? ` · ${registerSummary.updated_count} updated`
                  : ''}
                {registerSummary.skipped_count > 0
                  ? ` · ${registerSummary.skipped_count} skipped`
                  : ''}
                {registerSummary.error_count > 0
                  ? ` · ${registerSummary.error_count} failed`
                  : ''}
              </span>
            </div>
            {fingerprintStatuses.size > 0 && (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Background processing:{' '}
                {Array.from(fingerprintStatuses.values()).filter((s) => s.fingerprint_status === 'ready').length}{' '}
                / {fingerprintStatuses.size} verified (metadata, SHA-256 &amp; thumbnails queued in background)
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 10,
            paddingTop: 6,
            borderTop: '1px solid var(--border, rgba(255,255,255,0.08))',
          }}
        >
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={registering}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSubmit}
            disabled={busy || scanResult?.status !== 'ok' || selectedCount === 0}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
          >
            {registering && <Loader2 size={14} className="spin" />}
            {registering
              ? 'Adding…'
              : selectedCount > 0
                ? `Add ${selectedCount} recording${selectedCount === 1 ? '' : 's'}`
                : 'Add recordings'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
