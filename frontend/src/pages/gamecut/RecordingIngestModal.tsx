import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react'
import { CustomSelect } from '../../components/ui/SelectControls'
import { Modal } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import {
  ALLOWED_VIDEO_EXTENSIONS,
  VIDEO_ACCEPT_ATTRIBUTE,
  formatFileSizeBytes,
  validateVideoFile,
} from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import type {
  BackendGame,
  BackendStorageVolume,
  Recording,
  RecordingImportResponse,
  StorageMediaFile,
  UploadProgressInfo,
} from '../../types/domain'

export type RecordingIngestTab = 'upload' | 'import'

interface RecordingIngestModalProps {
  initialTab: RecordingIngestTab
  games: BackendGame[]
  onSuccess: () => Promise<void> | void
  onClose: () => void
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `Duplicate recording: ${err.message}`
    if (err.status === 413) return `File too large: ${err.message}`
    if (err.status === 415) return `Unsupported format: ${err.message}`
    return err.message
  }
  if (err instanceof Error) return err.message
  return String(err)
}

export function RecordingIngestModal({
  initialTab,
  games,
  onSuccess,
  onClose,
}: RecordingIngestModalProps) {
  const [activeTab, setActiveTab] = useState<RecordingIngestTab>(initialTab)
  const [volumes, setVolumes] = useState<BackendStorageVolume[]>([])
  const [volumesLoaded, setVolumesLoaded] = useState(false)
  const [volumesError, setVolumesError] = useState('')
  const [selectedVolumeId, setSelectedVolumeId] = useState<string>('')
  const [selectedGameId, setSelectedGameId] = useState<string>('')
  const [notes, setNotes] = useState('')
  const [probeMetadata, setProbeMetadata] = useState(true)

  // Upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadAbortRef = useRef<AbortController | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [uploadSubdir, setUploadSubdir] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null)
  const [uploadError, setUploadError] = useState('')
  const [uploadedRecording, setUploadedRecording] = useState<Recording | null>(null)

  // Import state
  const [importSubpath, setImportSubpath] = useState('')
  const [storageFiles, setStorageFiles] = useState<StorageMediaFile[]>([])
  const [storageVolumeName, setStorageVolumeName] = useState('Default media storage')
  const [storageTruncated, setStorageTruncated] = useState(false)
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [filesError, setFilesError] = useState('')
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set())
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [importResult, setImportResult] = useState<RecordingImportResponse | null>(null)

  useEffect(() => {
    let active = true
    gameCutApi
      .listAllStorageVolumes()
      .then((items) => {
        if (!active) return
        setVolumes(items)
        const defaultOnline = items.find((vol) => vol.is_default && vol.is_online)
        if (defaultOnline) {
          setSelectedVolumeId(String(defaultOnline.id))
        }
      })
      .catch((err) => {
        if (!active) return
        setVolumesError(formatErrorMessage(err))
      })
      .finally(() => {
        if (active) setVolumesLoaded(true)
      })
    return () => {
      active = false
      uploadAbortRef.current?.abort()
    }
  }, [])

  const parsedVolumeId = selectedVolumeId ? Number(selectedVolumeId) : null
  const parsedGameId = selectedGameId ? Number(selectedGameId) : null

  const onlineVolumeOptions = useMemo(() => {
    const base = [{ value: '', label: 'Default media storage' }]
    for (const vol of volumes) {
      base.push({
        value: String(vol.id),
        label: vol.is_online ? vol.name : `${vol.name} (offline)`,
      })
    }
    return base
  }, [volumes])

  const gameOptions = useMemo(
    () => [
      { value: '', label: 'Unassigned' },
      ...games.map((game) => ({ value: String(game.id), label: game.title })),
    ],
    [games],
  )

  const loadStorageFiles = useCallback(async () => {
    setLoadingFiles(true)
    setFilesError('')
    try {
      const response = await gameCutApi.listStorageFiles({
        storageVolumeId: parsedVolumeId,
        subpath: importSubpath.trim() || undefined,
      })
      setStorageFiles(response.items)
      setStorageVolumeName(response.volume_name)
      setStorageTruncated(response.truncated)
      setSelectedPaths((prev) => {
        const next = new Set<string>()
        for (const item of response.items) {
          if (!item.already_imported && prev.has(item.relative_path)) {
            next.add(item.relative_path)
          }
        }
        return next
      })
    } catch (err) {
      setStorageFiles([])
      setStorageTruncated(false)
      setFilesError(formatErrorMessage(err))
    } finally {
      setLoadingFiles(false)
    }
  }, [parsedVolumeId, importSubpath])

  useEffect(() => {
    if (activeTab === 'import' && volumesLoaded) {
      void loadStorageFiles()
    }
  }, [activeTab, volumesLoaded, loadStorageFiles])

  const unimportedFiles = useMemo(
    () => storageFiles.filter((file) => !file.already_imported),
    [storageFiles],
  )

  const handleChooseFile = (file: File | null) => {
    setUploadedRecording(null)
    setUploadProgress(null)
    if (!file) {
      setSelectedFile(null)
      setUploadError('')
      return
    }
    const validationError = validateVideoFile(file)
    if (validationError) {
      setSelectedFile(null)
      setUploadError(validationError)
      return
    }
    setUploadError('')
    setSelectedFile(file)
  }

  const handleStartUpload = async () => {
    if (!selectedFile || uploading) return
    const validationError = validateVideoFile(selectedFile)
    if (validationError) {
      setUploadError(validationError)
      return
    }

    const controller = new AbortController()
    uploadAbortRef.current = controller
    setUploading(true)
    setUploadError('')
    setUploadedRecording(null)
    setUploadProgress({ loaded: 0, total: selectedFile.size, percent: 0 })

    try {
      const created = await gameCutApi.uploadRecording({
        file: selectedFile,
        storage_volume_id: parsedVolumeId,
        game_id: parsedGameId,
        subdir: uploadSubdir.trim() || null,
        notes: notes.trim() || null,
        probe_metadata: probeMetadata,
        signal: controller.signal,
        onProgress: (info) => setUploadProgress(info),
      })
      setUploadedRecording(created)
      setSelectedFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      await onSuccess()
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setUploadError('Upload cancelled before completion. No recording was created.')
      } else {
        setUploadError(formatErrorMessage(err))
      }
      setUploadProgress(null)
    } finally {
      uploadAbortRef.current = null
      setUploading(false)
    }
  }

  const handleCancelUpload = () => {
    uploadAbortRef.current?.abort()
  }

  const toggleFileSelection = (relativePath: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(relativePath)) {
        next.delete(relativePath)
      } else {
        next.add(relativePath)
      }
      return next
    })
  }

  const handleSelectAllUnimported = () => {
    setSelectedPaths(new Set(unimportedFiles.map((item) => item.relative_path)))
  }

  const handleClearSelection = () => {
    setSelectedPaths(new Set())
  }

  const handleImportSelected = async () => {
    const paths = Array.from(selectedPaths)
    if (!paths.length || importing) return
    setImporting(true)
    setImportError('')
    setImportResult(null)
    try {
      const result = await gameCutApi.importRecordings({
        storage_volume_id: parsedVolumeId,
        game_id: parsedGameId,
        relative_paths: paths,
        notes: notes.trim() || null,
        probe_metadata: probeMetadata,
      })
      setImportResult(result)
      setSelectedPaths(new Set())
      await loadStorageFiles()
      if (result.imported_count > 0) {
        await onSuccess()
      }
    } catch (err) {
      setImportError(formatErrorMessage(err))
    } finally {
      setImporting(false)
    }
  }

  const handleSafeClose = () => {
    if (uploading) {
      uploadAbortRef.current?.abort()
    }
    onClose()
  }

  return (
    <Modal
      title={activeTab === 'upload' ? 'Upload recording' : 'Import recordings from storage'}
      subtitle="GameCut media ingest · files are stored in configured media storage"
      onClose={handleSafeClose}
    >
      <div className="gc-modal-stack">
        <div className="segmented" role="tablist" aria-label="Recording ingest mode">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'upload'}
            className={`segmented-btn${activeTab === 'upload' ? ' active' : ''}`}
            disabled={uploading || importing}
            onClick={() => setActiveTab('upload')}
          >
            <Upload size={13} /> Upload video
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'import'}
            className={`segmented-btn${activeTab === 'import' ? ' active' : ''}`}
            disabled={uploading || importing}
            onClick={() => setActiveTab('import')}
          >
            <FolderOpen size={13} /> Import from storage
          </button>
        </div>

        {volumesError ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertCircle size={14} />
            <span>Could not load storage volumes: {volumesError}</span>
          </div>
        ) : null}

        <div className="form-grid">
          <label className="form-field">
            <span>Storage volume</span>
            <CustomSelect
              value={selectedVolumeId}
              options={onlineVolumeOptions}
              disabled={uploading || importing}
              onChange={(value) => {
                setSelectedVolumeId(value)
                setImportResult(null)
              }}
            />
          </label>
          <label className="form-field">
            <span>Game (optional)</span>
            <CustomSelect
              value={selectedGameId}
              options={gameOptions}
              disabled={uploading || importing}
              onChange={setSelectedGameId}
            />
          </label>
        </div>

        {activeTab === 'upload' ? (
          <>
            <div
              className={`gc-dropzone${dragActive ? ' is-dragging' : ''}${selectedFile ? ' has-file' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                if (!uploading) setDragActive(true)
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragActive(false)
                if (uploading) return
                const dropped = e.dataTransfer.files?.[0] ?? null
                handleChooseFile(dropped)
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept={VIDEO_ACCEPT_ATTRIBUTE}
                disabled={uploading}
                className="gc-file-input-hidden"
                aria-label="Choose video file"
                onChange={(e) => handleChooseFile(e.target.files?.[0] ?? null)}
              />
              {selectedFile ? (
                <div className="gc-dropzone-selected">
                  <div className="gc-dropzone-file-info">
                    <strong>{selectedFile.name}</strong>
                    <span className="vr-note tabular">
                      {formatFileSizeBytes(selectedFile.size)}
                      {selectedFile.type ? ` · ${selectedFile.type}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={uploading}
                    onClick={() => {
                      handleChooseFile(null)
                      if (fileInputRef.current) fileInputRef.current.value = ''
                    }}
                  >
                    <X size={13} /> Clear
                  </button>
                </div>
              ) : (
                <div className="gc-dropzone-empty">
                  <Upload size={18} />
                  <span>Drop a video file here or choose from disk</span>
                  <span className="vr-note">
                    Supported: {ALLOWED_VIDEO_EXTENSIONS.join(', ')}
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Select video file
                  </button>
                </div>
              )}
            </div>

            <div className="form-grid">
              <label className="form-field">
                <span>Subfolder (optional)</span>
                <input
                  type="text"
                  placeholder="e.g. captures/2026"
                  value={uploadSubdir}
                  disabled={uploading}
                  onChange={(e) => setUploadSubdir(e.target.value)}
                />
              </label>
              <label className="form-field">
                <span>Notes (optional)</span>
                <input
                  type="text"
                  placeholder="Session notes or source info"
                  value={notes}
                  disabled={uploading}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
            </div>

            <label className="gc-checkbox-line">
              <input
                type="checkbox"
                checked={probeMetadata}
                disabled={uploading}
                onChange={(e) => setProbeMetadata(e.target.checked)}
              />
              <span>Inspect video codec, resolution, and duration after upload</span>
            </label>

            {uploading && uploadProgress ? (
              <div className="gc-upload-progress" role="status" aria-live="polite">
                <div className="gc-upload-progress-head">
                  <span>Uploading {selectedFile?.name ?? 'recording'}...</span>
                  <span className="tabular">
                    {uploadProgress.percent}% ({formatFileSizeBytes(uploadProgress.loaded)} /{' '}
                    {formatFileSizeBytes(uploadProgress.total)})
                  </span>
                </div>
                <div
                  className="gc-upload-track"
                  role="progressbar"
                  aria-valuenow={uploadProgress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="gc-upload-bar"
                    style={{ width: `${uploadProgress.percent}%` }}
                  />
                </div>
              </div>
            ) : null}

            {uploadError ? (
              <div className="inline-notice notice-error" role="alert">
                <AlertCircle size={14} />
                <span>{uploadError}</span>
              </div>
            ) : null}

            {uploadedRecording ? (
              <div className="inline-notice gc-notice-ok" role="status">
                <CheckCircle2 size={14} />
                <span>
                  Uploaded <strong>{uploadedRecording.filename}</strong> (#
                  {uploadedRecording.id}) · {formatFileSizeBytes(uploadedRecording.file_size_bytes)}{' '}
                  · stored at <code>{uploadedRecording.relative_path}</code>.
                </span>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="gc-storage-toolbar">
              <input
                type="text"
                placeholder="Subfolder filter (optional, e.g. 2026)"
                value={importSubpath}
                disabled={importing}
                onChange={(e) => setImportSubpath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadStorageFiles()
                }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={loadingFiles || importing}
                onClick={() => void loadStorageFiles()}
              >
                <RefreshCw size={13} /> {loadingFiles ? 'Scanning...' : 'Refresh'}
              </button>
            </div>

            <div className="gc-storage-meta-bar">
              <span className="vr-note">
                <HardDrive size={12} /> {storageVolumeName} · {storageFiles.length} video{' '}
                {storageFiles.length === 1 ? 'file' : 'files'}
                {storageTruncated ? ' (limit reached)' : ''}
              </span>
              {unimportedFiles.length > 0 ? (
                <div className="gc-storage-select-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={importing}
                    onClick={handleSelectAllUnimported}
                  >
                    Select unimported ({unimportedFiles.length})
                  </button>
                  {selectedPaths.size > 0 ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={importing}
                      onClick={handleClearSelection}
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {filesError ? (
              <div className="inline-notice notice-error" role="alert">
                <AlertCircle size={14} />
                <span>{filesError}</span>
              </div>
            ) : null}

            <div className="gc-storage-list" role="region" aria-label="Available storage files">
              {loadingFiles ? (
                <p className="vr-note gc-storage-empty">Scanning configured media storage...</p>
              ) : storageFiles.length === 0 ? (
                <p className="vr-note gc-storage-empty">
                  No supported video files were found in this storage directory.
                </p>
              ) : (
                storageFiles.map((file) => {
                  const checked = selectedPaths.has(file.relative_path)
                  return (
                    <label
                      key={file.relative_path}
                      className={`gc-storage-row${file.already_imported ? ' is-imported' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={file.already_imported || importing}
                        onChange={() => toggleFileSelection(file.relative_path)}
                      />
                      <div className="gc-storage-row-info">
                        <span className="gc-storage-filename">{file.filename}</span>
                        <span className="vr-note">{file.relative_path}</span>
                      </div>
                      <div className="gc-storage-row-meta">
                        <span className="vr-note tabular">
                          {formatFileSizeBytes(file.file_size_bytes)}
                        </span>
                        {file.already_imported ? (
                          <span className="gc-status-tag is-muted">
                            Imported{file.existing_recording_id ? ` #${file.existing_recording_id}` : ''}
                          </span>
                        ) : (
                          <span className="gc-status-tag is-ready">New</span>
                        )}
                      </div>
                    </label>
                  )
                })
              )}
            </div>

            <div className="form-grid">
              <label className="form-field">
                <span>Notes (optional)</span>
                <input
                  type="text"
                  placeholder="Batch import notes"
                  value={notes}
                  disabled={importing}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
              <label className="gc-checkbox-line gc-checkbox-align">
                <input
                  type="checkbox"
                  checked={probeMetadata}
                  disabled={importing}
                  onChange={(e) => setProbeMetadata(e.target.checked)}
                />
                <span>Probe technical metadata</span>
              </label>
            </div>

            {importError ? (
              <div className="inline-notice notice-error" role="alert">
                <AlertCircle size={14} />
                <span>{importError}</span>
              </div>
            ) : null}

            {importResult ? (
              <div
                className={`inline-notice${importResult.error_count > 0 && importResult.imported_count === 0 ? ' notice-error' : ' gc-notice-ok'}`}
                role="status"
              >
                <div className="gc-import-results">
                  <strong>
                    Imported {importResult.imported_count} · Skipped duplicate{' '}
                    {importResult.skipped_count} · Errors {importResult.error_count}
                  </strong>
                  <ul>
                    {importResult.results.map((item) => (
                      <li key={`${item.relative_path}:${item.status}`}>
                        <code>{item.filename}</code> —{' '}
                        {item.status === 'imported'
                          ? `Imported as recording #${item.recording_id}`
                          : item.status === 'skipped_duplicate'
                            ? `Skipped (${item.reason || 'duplicate'})`
                            : `Error (${item.reason || 'failed'})`}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="modal-actions">
        {uploading ? (
          <button type="button" className="btn btn-danger" onClick={handleCancelUpload}>
            Cancel upload
          </button>
        ) : null}
        <div className="modal-actions-spacer" />
        <button type="button" className="btn btn-secondary" onClick={handleSafeClose}>
          Close
        </button>
        {activeTab === 'upload' ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={!selectedFile || uploading}
            onClick={() => void handleStartUpload()}
          >
            <Upload size={14} /> {uploading ? 'Uploading...' : 'Upload recording'}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            disabled={selectedPaths.size === 0 || importing}
            onClick={() => void handleImportSelected()}
          >
            <FolderOpen size={14} />{' '}
            {importing
              ? 'Importing...'
              : `Import selected${selectedPaths.size ? ` (${selectedPaths.size})` : ''}`}
          </button>
        )}
      </div>
    </Modal>
  )
}
