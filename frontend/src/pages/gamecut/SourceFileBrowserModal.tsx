import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowUp,
  ChevronRight,
  Film,
  Folder,
  FolderCheck,
  HardDrive,
  Laptop,
  Loader2,
  Network,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import { Modal } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import {
  buildSubpathBreadcrumbs,
  canBrowseVolume,
  formatFileSizeBytes,
  getStorageVolumeAccessMode,
  isGameImagesRelativePath,
  selectInitialStorageVolume,
} from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import type {
  BackendStorageVolume,
  DiscoveredStorageVolume,
  StorageDirectory,
  StorageMediaFile,
  StorageVolumeAccessMode,
} from '../../types/domain'

export type SourceBrowserMode = 'files' | 'folder'

export interface SourceBrowserConfirmPayload {
  mode: SourceBrowserMode
  volume: BackendStorageVolume
  folderSubpath: string
  includeNested: boolean
  files: StorageMediaFile[]
}

interface SourceFileBrowserModalProps {
  mode: SourceBrowserMode
  initialVolumeId?: number | null
  initialSubpath?: string
  initialIncludeNested?: boolean
  initialSelectedFiles?: StorageMediaFile[]
  onConfirm: (payload: SourceBrowserConfirmPayload) => void
  onClose: () => void
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  return String(err)
}

function getAccessBadgeMeta(mode: StorageVolumeAccessMode): { label: string; className: string } {
  if (mode === 'read_write') return { label: 'Read / Write', className: 'is-ready' }
  if (mode === 'read_only') return { label: 'Read-only', className: 'is-warn' }
  if (mode === 'permission_denied') return { label: 'Permission required', className: 'is-warn' }
  return { label: 'Unavailable', className: 'is-error' }
}

function formatParentFolder(relativePath: string): string {
  const idx = relativePath.lastIndexOf('/')
  return idx >= 0 ? relativePath.slice(0, idx) : '/'
}

function getVolumeIcon(volumeType: string) {
  if (volumeType === 'nas' || volumeType === 'network') return Network
  if (volumeType === 'external') return HardDrive
  return Laptop
}

export function SourceFileBrowserModal({
  mode,
  initialVolumeId = null,
  initialSubpath = '',
  initialIncludeNested = true,
  initialSelectedFiles = [],
  onConfirm,
  onClose,
}: SourceFileBrowserModalProps) {
  const [volumes, setVolumes] = useState<BackendStorageVolume[]>([])
  const [discovered, setDiscovered] = useState<DiscoveredStorageVolume[]>([])
  const [loadingLocations, setLoadingLocations] = useState(true)
  const [locationsError, setLocationsError] = useState('')
  const [connectingMountPath, setConnectingMountPath] = useState<string | null>(null)

  const [activeVolumeId, setActiveVolumeId] = useState<number | null>(initialVolumeId)
  const [browseSubpath, setBrowseSubpath] = useState(initialSubpath)
  const [includeNested, setIncludeNested] = useState(initialIncludeNested)
  const [directories, setDirectories] = useState<StorageDirectory[]>([])
  const [files, setFiles] = useState<StorageMediaFile[]>([])
  const [truncated, setTruncated] = useState(false)
  const [loadingBrowse, setLoadingBrowse] = useState(false)
  const [browseError, setBrowseError] = useState('')

  const [selectedMap, setSelectedMap] = useState<Map<string, StorageMediaFile>>(() => {
    const map = new Map<string, StorageMediaFile>()
    for (const file of initialSelectedFiles) {
      map.set(file.relative_path, file)
    }
    return map
  })

  const loadLocations = useCallback(async (preferredId?: number | null) => {
    setLoadingLocations(true)
    setLocationsError('')
    try {
      const [registeredItems, discoveredItems] = await Promise.all([
        gameCutApi.listAllStorageVolumes(),
        gameCutApi.listDiscoveredStorageVolumes().catch(() => [] as DiscoveredStorageVolume[]),
      ])
      setVolumes(registeredItems)
      setDiscovered(discoveredItems)
      setActiveVolumeId((current) => {
        const target = preferredId !== undefined ? preferredId : current
        if (target !== null && registeredItems.some((v) => v.id === target)) return target
        const preferred = selectInitialStorageVolume(registeredItems, 'storage')
        return preferred ? preferred.id : registeredItems[0]?.id ?? null
      })
    } catch (err) {
      setLocationsError(formatErrorMessage(err))
    } finally {
      setLoadingLocations(false)
    }
  }, [])

  useEffect(() => {
    void loadLocations(initialVolumeId)
  }, [loadLocations, initialVolumeId])

  const activeVolume = useMemo(
    () => (activeVolumeId !== null ? volumes.find((v) => v.id === activeVolumeId) ?? null : null),
    [volumes, activeVolumeId],
  )
  const activeMode = activeVolume ? getStorageVolumeAccessMode(activeVolume) : null
  const browseEligibility = useMemo(() => canBrowseVolume(activeVolume), [activeVolume])

  const unregisteredExternalDrives = useMemo(
    () => discovered.filter((d) => !d.already_registered),
    [discovered],
  )

  const loadFolder = useCallback(async () => {
    if (!activeVolume || !browseEligibility.allowed) {
      setDirectories([])
      setFiles([])
      setTruncated(false)
      setBrowseError('')
      return
    }
    setLoadingBrowse(true)
    setBrowseError('')
    try {
      const response = await gameCutApi.listStorageFiles({
        storageVolumeId: activeVolume.id,
        subpath: browseSubpath || undefined,
        // Folder mode previews recursive eligible videos when requested; file mode browses the current folder level directly.
        recursive: mode === 'folder' ? includeNested : false,
        limit: 200,
      })
      setDirectories(
        (response.directories ?? []).filter((d) => !isGameImagesRelativePath(d.relative_path)),
      )
      setFiles(response.items.filter((f) => !isGameImagesRelativePath(f.relative_path)))
      setTruncated(response.truncated)
    } catch (err) {
      setDirectories([])
      setFiles([])
      setTruncated(false)
      setBrowseError(formatErrorMessage(err))
    } finally {
      setLoadingBrowse(false)
    }
  }, [activeVolume, browseEligibility.allowed, browseSubpath, includeNested, mode])

  useEffect(() => {
    void loadFolder()
  }, [loadFolder])

  const handleSelectVolume = (volumeId: number) => {
    if (volumeId === activeVolumeId) return
    setActiveVolumeId(volumeId)
    setBrowseSubpath('')
    setBrowseError('')
    if (mode === 'files') {
      setSelectedMap(new Map())
    }
  }

  const handleConnectExternalDrive = async (item: DiscoveredStorageVolume) => {
    setConnectingMountPath(item.mount_path)
    setLocationsError('')
    try {
      const registered = await gameCutApi.registerStorageVolume({
        mount_path: item.mount_path,
        name: item.name,
      })
      await loadLocations(registered.id)
      setBrowseSubpath('')
      if (mode === 'files') {
        setSelectedMap(new Map())
      }
    } catch (err) {
      setLocationsError(formatErrorMessage(err))
    } finally {
      setConnectingMountPath(null)
    }
  }

  const newFiles = useMemo(() => files.filter((f) => !f.already_imported), [files])
  const duplicateFiles = useMemo(() => files.filter((f) => f.already_imported), [files])
  const selectedList = useMemo(() => Array.from(selectedMap.values()), [selectedMap])
  const selectedBytes = useMemo(
    () => selectedList.reduce((sum, file) => sum + (file.file_size_bytes || 0), 0),
    [selectedList],
  )
  const folderNewBytes = useMemo(
    () => newFiles.reduce((sum, file) => sum + (file.file_size_bytes || 0), 0),
    [newFiles],
  )

  const handleToggleFile = (file: StorageMediaFile) => {
    if (file.already_imported) return
    setSelectedMap((prev) => {
      const next = new Map(prev)
      if (next.has(file.relative_path)) {
        next.delete(file.relative_path)
      } else {
        next.set(file.relative_path, file)
      }
      return next
    })
  }

  const handleSelectAllInFolder = () => {
    setSelectedMap((prev) => {
      const next = new Map(prev)
      for (const file of newFiles) {
        next.set(file.relative_path, file)
      }
      return next
    })
  }

  const handleConfirm = () => {
    if (!activeVolume || !browseEligibility.allowed) return
    if (mode === 'files') {
      if (selectedList.length === 0) return
      onConfirm({
        mode: 'files',
        volume: activeVolume,
        folderSubpath: browseSubpath,
        includeNested,
        files: selectedList,
      })
      return
    }
    onConfirm({
      mode: 'folder',
      volume: activeVolume,
      folderSubpath: browseSubpath,
      includeNested,
      files,
    })
  }

  const breadcrumbs = buildSubpathBreadcrumbs(browseSubpath)
  const folderDisplayPath = activeVolume
    ? browseSubpath
      ? `${activeVolume.mount_path.replace(/\/+$/, '')}/${browseSubpath}`
      : activeVolume.mount_path
    : ''

  const canConfirm =
    Boolean(activeVolume && browseEligibility.allowed) &&
    (mode === 'files' ? selectedList.length > 0 : newFiles.length > 0)

  return (
    <Modal
      title={mode === 'files' ? 'Choose videos' : 'Choose folder'}
      subtitle={
        mode === 'files'
          ? 'Browse approved locations on This Mac and mounted external drives. Select one or more videos to reference in place.'
          : 'Navigate to a folder containing videos. Each eligible file will be registered separately without copying.'
      }
      size="lg"
      className="modal-sfb"
      onClose={onClose}
      footer={
        <div className="ingest-footer-row">
          <div className="ingest-footer-summary">
            {mode === 'files' ? (
              selectedList.length > 0 ? (
                <span>
                  <strong>{selectedList.length}</strong>{' '}
                  {selectedList.length === 1 ? 'video' : 'videos'} selected ·{' '}
                  {formatFileSizeBytes(selectedBytes)}
                </span>
              ) : (
                <span>Select one or more supported video files</span>
              )
            ) : activeVolume && browseEligibility.allowed ? (
              <span>
                <strong>{newFiles.length}</strong> new ·{' '}
                <strong>{duplicateFiles.length}</strong> already registered
                {newFiles.length > 0 ? ` · ${formatFileSizeBytes(folderNewBytes)}` : ''}
              </span>
            ) : (
              <span>Select an accessible volume and folder</span>
            )}
          </div>
          <div className="ingest-footer-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!canConfirm || loadingBrowse}
              onClick={handleConfirm}
            >
              {mode === 'files' ? (
                <>
                  <Film size={14} /> Confirm selection
                </>
              ) : (
                <>
                  <FolderCheck size={14} /> Select this folder
                </>
              )}
            </button>
          </div>
        </div>
      }
    >
      <div className="sfb-layout">
        {/* Left pane: This Mac & External / Mounted Drives */}
        <aside className="sfb-sidebar" aria-label="Approved source locations">
          <div className="sfb-sidebar-header">
            <span className="sfb-sidebar-title">Locations</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void loadLocations(activeVolumeId)}
              disabled={loadingLocations}
              title="Rescan local and mounted drives"
              aria-label="Rescan drives"
            >
              <RefreshCw size={13} className={loadingLocations ? 'spin' : undefined} />
            </button>
          </div>

          {locationsError ? (
            <div className="inline-notice notice-error sfb-mini-notice" role="alert">
              <AlertCircle size={13} />
              <span>{locationsError}</span>
            </div>
          ) : null}

          <div className="sfb-group">
            <span className="sfb-group-label">This Mac &amp; registered drives</span>
            {loadingLocations && volumes.length === 0 ? (
              <div className="sfb-muted-line">
                <Loader2 size={13} className="spin" /> Loading drives…
              </div>
            ) : volumes.length === 0 ? (
              <p className="sfb-empty-note">No approved locations registered yet.</p>
            ) : (
              <div className="sfb-location-list">
                {volumes.map((vol) => {
                  const accessMode = getStorageVolumeAccessMode(vol)
                  const badge = getAccessBadgeMeta(accessMode)
                  const Icon = getVolumeIcon(vol.volume_type)
                  const isActive = vol.id === activeVolumeId
                  return (
                    <button
                      key={vol.id}
                      type="button"
                      className={`sfb-location-item${isActive ? ' is-active' : ''}`}
                      onClick={() => handleSelectVolume(vol.id)}
                    >
                      <div className="sfb-location-top">
                        <Icon size={14} />
                        <span className="sfb-location-name" title={vol.name}>
                          {vol.name}
                        </span>
                      </div>
                      <span className="sfb-location-path" title={vol.mount_path}>
                        {vol.mount_path}
                      </span>
                      <div className="sfb-location-badges">
                        <span className={`ingest-access-badge ${badge.className}`}>
                          {badge.label}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          <div className="sfb-group">
            <span className="sfb-group-label">Detected external drives</span>
            {unregisteredExternalDrives.length === 0 ? (
              <p className="sfb-empty-note">
                No additional unmounted or unregistered drives found under /Volumes, /media, or /mnt.
              </p>
            ) : (
              <div className="sfb-location-list">
                {unregisteredExternalDrives.map((drive) => {
                  const badge = getAccessBadgeMeta(drive.access_mode)
                  const isConnecting = connectingMountPath === drive.mount_path
                  return (
                    <div key={drive.mount_path} className="sfb-location-item is-discovered">
                      <div className="sfb-location-top">
                        <HardDrive size={14} />
                        <span className="sfb-location-name" title={drive.name}>
                          {drive.name}
                        </span>
                      </div>
                      <span className="sfb-location-path" title={drive.mount_path}>
                        {drive.mount_path}
                      </span>
                      {drive.free_bytes !== null && drive.total_bytes !== null ? (
                        <span className="sfb-location-cap">
                          {formatFileSizeBytes(drive.free_bytes)} free of{' '}
                          {formatFileSizeBytes(drive.total_bytes)}
                        </span>
                      ) : null}
                      <div className="sfb-discovered-footer">
                        <span className={`ingest-access-badge ${badge.className}`}>
                          {badge.label}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isConnecting}
                          onClick={() => void handleConnectExternalDrive(drive)}
                        >
                          {isConnecting ? <Loader2 size={12} className="spin" /> : 'Connect'}
                        </button>
                      </div>
                      {drive.access_mode === 'permission_denied' && drive.permission_guidance ? (
                        <p className="sfb-permission-note">{drive.permission_guidance}</p>
                      ) : drive.unavailable_reason ? (
                        <p className="sfb-unavailable-note">{drive.unavailable_reason}</p>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right pane: Breadcrumbs, folders, and videos */}
        <section className="sfb-main" aria-label="Folder contents">
          {/* Volume status alerts */}
          {activeVolume && activeMode === 'permission_denied' ? (
            <div className="ingest-permission-callout" role="alert">
              <ShieldAlert size={15} />
              <div>
                <strong>macOS permission required for {activeVolume.name}</strong>
                <p>
                  {activeVolume.permission_guidance ||
                    'Open System Settings → Privacy & Security → Files & Folders, enable Removable Volumes for the app running the backend, then click Rescan.'}
                </p>
              </div>
            </div>
          ) : activeVolume && activeMode === 'read_only' ? (
            <div className="inline-notice" role="status">
              <AlertCircle size={14} />
              <span>
                Read-only volume — videos can be browsed and referenced in place without write access.
              </span>
            </div>
          ) : activeVolume && activeMode === 'unavailable' ? (
            <div className="inline-notice notice-error" role="alert">
              <AlertCircle size={14} />
              <span>
                {activeVolume.unavailable_reason ||
                  `Volume "${activeVolume.name}" is disconnected or unavailable. Reconnect the drive and click Rescan.`}
              </span>
            </div>
          ) : null}

          {activeVolume && browseEligibility.allowed ? (
            <>
              <div className="sfb-toolbar">
                <div className="sfb-breadcrumbs" aria-label="Current path">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm sfb-up-btn"
                    disabled={!browseSubpath || loadingBrowse}
                    onClick={() => {
                      const parts = browseSubpath.split('/').filter(Boolean)
                      parts.pop()
                      setBrowseSubpath(parts.join('/'))
                    }}
                    title="Up one folder"
                    aria-label="Up one folder"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <span className="sfb-bc-root-label">{activeVolume.name}</span>
                  {breadcrumbs.map((crumb) => (
                    <span key={crumb.subpath || 'root'} className="ingest-bc-item">
                      <ChevronRight size={12} />
                      <button
                        type="button"
                        className={`ingest-bc-btn ${crumb.subpath === browseSubpath ? 'is-active' : ''}`}
                        onClick={() => setBrowseSubpath(crumb.subpath)}
                      >
                        {crumb.label}
                      </button>
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={loadingBrowse}
                  onClick={() => void loadFolder()}
                >
                  <RefreshCw size={13} className={loadingBrowse ? 'spin' : undefined} /> Refresh
                </button>
              </div>

              <div className="sfb-mode-bar">
                {mode === 'files' ? (
                  <>
                    <div className="sfb-mode-bar-left">
                      <span className="sfb-count-pill">
                        {selectedList.length} selected
                      </span>
                      {selectedList.length > 0 ? (
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => setSelectedMap(new Map())}
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={loadingBrowse || newFiles.length === 0}
                      onClick={handleSelectAllInFolder}
                    >
                      Select all supported videos ({newFiles.length})
                    </button>
                  </>
                ) : (
                  <>
                    <label className="ingest-checkbox-inline">
                      <input
                        type="checkbox"
                        checked={includeNested}
                        onChange={(e) => setIncludeNested(e.target.checked)}
                      />
                      <span>Include nested folders</span>
                    </label>
                    <span className="sfb-folder-path-hint" title={folderDisplayPath}>
                      Folder: {browseSubpath || '/'}
                    </span>
                  </>
                )}
              </div>

              {browseError ? (
                <div className="inline-notice notice-error" role="alert">
                  <AlertCircle size={14} />
                  <span>{browseError}</span>
                </div>
              ) : null}

              <div className="sfb-content-scroll">
                {loadingBrowse ? (
                  <div className="sfb-empty-state">
                    <Loader2 size={16} className="spin" />
                    <span>Reading folder contents…</span>
                  </div>
                ) : (
                  <>
                    {directories.length > 0 ? (
                      <div className="sfb-dir-section">
                        <span className="sfb-content-label">Folders</span>
                        <div className="sfb-dir-grid">
                          {directories.map((dir) => (
                            <button
                              key={dir.relative_path}
                              type="button"
                              className="sfb-dir-row"
                              onClick={() => setBrowseSubpath(dir.relative_path)}
                            >
                              <Folder size={15} />
                              <span className="sfb-dir-name" title={dir.name}>
                                {dir.name}
                              </span>
                              <span className="sfb-dir-meta">
                                {dir.video_count} {dir.video_count === 1 ? 'video' : 'videos'}
                              </span>
                              <ChevronRight size={13} className="sfb-dir-chevron" />
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className="sfb-files-section">
                      <div className="sfb-files-header">
                        <span className="sfb-content-label">
                          {mode === 'folder'
                            ? `Eligible videos in ${browseSubpath || 'root'}${includeNested ? ' (including subfolders)' : ''}`
                            : 'Supported videos in this folder'}
                        </span>
                        <span className="sfb-files-stats">
                          {newFiles.length} new · {duplicateFiles.length} already registered
                          {truncated ? ' (first 200 shown)' : ''}
                        </span>
                      </div>

                      {files.length === 0 ? (
                        <div className="sfb-empty-inline">
                          {directories.length > 0
                            ? 'Open a folder above to browse its videos.'
                            : 'No supported video files found in this folder.'}
                        </div>
                      ) : (
                        <div className="sfb-table-wrap">
                          <table className="ingest-preview-table">
                            <thead>
                              <tr>
                                {mode === 'files' ? (
                                  <th className="ingest-col-check">
                                    <span className="sr-only">Select</span>
                                  </th>
                                ) : null}
                                <th>Filename</th>
                                <th>Folder</th>
                                <th className="num">Size</th>
                                <th>Status</th>
                              </tr>
                            </thead>
                            <tbody>
                              {files.map((file) => {
                                const isSelected = selectedMap.has(file.relative_path)
                                const isDuplicate = file.already_imported
                                return (
                                  <tr
                                    key={file.relative_path}
                                    className={`${isSelected && mode === 'files' ? 'is-selected' : ''} ${
                                      isDuplicate ? 'is-duplicate' : mode === 'files' ? 'is-selectable' : ''
                                    }`}
                                    onClick={() => {
                                      if (mode === 'files') handleToggleFile(file)
                                    }}
                                  >
                                    {mode === 'files' ? (
                                      <td className="ingest-col-check">
                                        <input
                                          type="checkbox"
                                          checked={isSelected}
                                          disabled={isDuplicate}
                                          onChange={() => handleToggleFile(file)}
                                          onClick={(e) => e.stopPropagation()}
                                          aria-label={`Select ${file.filename}`}
                                        />
                                      </td>
                                    ) : null}
                                    <td className="ingest-cell-name" title={file.filename}>
                                      {file.filename}
                                    </td>
                                    <td
                                      className="ingest-cell-folder"
                                      title={formatParentFolder(file.relative_path)}
                                    >
                                      {formatParentFolder(file.relative_path)}
                                    </td>
                                    <td className="num tabular">
                                      {formatFileSizeBytes(file.file_size_bytes)}
                                    </td>
                                    <td>
                                      {isDuplicate ? (
                                        <span className="ingest-access-badge is-neutral">
                                          Duplicate
                                        </span>
                                      ) : (
                                        <span className="ingest-access-badge is-ready">New</span>
                                      )}
                                    </td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="sfb-empty-state">
              <HardDrive size={18} />
              <span>
                {loadingLocations
                  ? 'Loading approved storage locations…'
                  : 'Choose an accessible location from the list to browse its folders and videos.'}
              </span>
            </div>
          )}
        </section>
      </div>
    </Modal>
  )
}
