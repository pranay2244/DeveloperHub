import { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { Modal } from '../../components/ui/UiPrimitives'
import { formatFileSizeBytes, getStorageVolumeAccessMode } from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import type { BackendStorageVolume, DiscoveredStorageVolume } from '../../types/domain'

interface SourceLocationsPanelProps {
  onClose: () => void
  onChanged?: () => Promise<void> | void
}

function accessBadge(mode: string): { label: string; bg: string; color: string } {
  switch (mode) {
    case 'read_write':
      return { label: 'Connected · R/W', bg: 'rgba(34, 197, 94, 0.14)', color: '#86efac' }
    case 'read_only':
      return { label: 'Read-only', bg: 'rgba(245, 158, 11, 0.14)', color: '#fcd34d' }
    case 'permission_denied':
      return { label: 'Permission denied', bg: 'rgba(239, 68, 68, 0.15)', color: '#fca5a5' }
    default:
      return { label: 'Unavailable', bg: 'rgba(255, 255, 255, 0.08)', color: 'var(--text-muted)' }
  }
}

export function SourceLocationsPanel({ onClose, onChanged }: SourceLocationsPanelProps) {
  const [volumes, setVolumes] = useState<BackendStorageVolume[]>([])
  const [discovered, setDiscovered] = useState<DiscoveredStorageVolume[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [confirmRemoveId, setConfirmRemoveId] = useState<number | null>(null)
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null)

  const loadLocations = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    setMessage(null)
    try {
      const [registeredList, discoveredList] = await Promise.all([
        gameCutApi.listAllStorageVolumes(),
        gameCutApi.listDiscoveredStorageVolumes(),
      ])
      setVolumes(registeredList)
      setDiscovered(discoveredList)
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not load source locations.',
      })
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void loadLocations(false)
  }, [loadLocations])

  const handleRegisterDrive = async (drive: DiscoveredStorageVolume) => {
    setBusyKey(`reg:${drive.mount_path}`)
    setMessage(null)
    try {
      await gameCutApi.registerStorageVolume({
        mount_path: drive.mount_path,
        name: drive.name,
      })
      await loadLocations(true)
      await onChanged?.()
      setMessage({ tone: 'info', text: `Registered "${drive.name}".` })
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to register drive.',
      })
    } finally {
      setBusyKey(null)
    }
  }

  const handleApproveFolderNative = async () => {
    setBusyKey('approve-folder')
    setMessage(null)
    try {
      const picked = await gameCutApi.pickFolderNative(
        'Choose a folder to approve as a recording source location',
      )
      if (picked.status === 'cancelled') return
      if (picked.status !== 'selected' || !picked.selected_path) {
        setMessage({
          tone: 'error',
          text:
            picked.reason ||
            'Native folder picker requires a local macOS or Windows desktop backend.',
        })
        return
      }
      await gameCutApi.approveSourceFolder({
        folder_path: picked.selected_path,
        name: picked.display_name ?? undefined,
      })
      await loadLocations(true)
      await onChanged?.()
      setMessage({ tone: 'info', text: `Approved "${picked.display_name || picked.selected_path}".` })
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to approve folder.',
      })
    } finally {
      setBusyKey(null)
    }
  }

  const handleUnregister = async (volume: BackendStorageVolume) => {
    setBusyKey(`del:${volume.id}`)
    setMessage(null)
    try {
      await gameCutApi.deleteStorageVolume(volume.id)
      setConfirmRemoveId(null)
      await loadLocations(true)
      await onChanged?.()
      setMessage({
        tone: 'info',
        text: `Unregistered "${volume.name}". Existing recordings were kept.`,
      })
    } catch (err) {
      setMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to unregister location.',
      })
    } finally {
      setBusyKey(null)
    }
  }

  const unregisteredDrives = discovered.filter((d) => !d.already_registered)

  return (
    <Modal
      title="Source Locations"
      subtitle="Manage approved folders and external drives. Unregistering a location never deletes your recordings."
      onClose={onClose}
      className="ingest-modal"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleApproveFolderNative}
            disabled={busyKey !== null}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            {busyKey === 'approve-folder' ? (
              <Loader2 size={14} className="spin" />
            ) : (
              <FolderPlus size={14} />
            )}
            Approve folder
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadLocations(true)}
            disabled={loading || refreshing}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : undefined} />
            Refresh drives
          </button>
        </div>

        {message && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 8,
              border:
                message.tone === 'error'
                  ? '1px solid rgba(239, 68, 68, 0.45)'
                  : '1px solid var(--border-strong)',
              background:
                message.tone === 'error'
                  ? 'rgba(239, 68, 68, 0.1)'
                  : 'rgba(255, 255, 255, 0.04)',
              fontSize: 13,
            }}
          >
            {message.tone === 'error' ? (
              <AlertCircle size={15} style={{ marginTop: 2, flexShrink: 0 }} />
            ) : (
              <CheckCircle2 size={15} style={{ marginTop: 2, flexShrink: 0, color: '#4ade80' }} />
            )}
            <span>{message.text}</span>
          </div>
        )}

        {/* Registered locations */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h4 style={{ margin: 0, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--text-muted)' }}>
            Registered locations ({volumes.length})
          </h4>
          {loading ? (
            <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
              <Loader2 size={16} className="spin" style={{ marginRight: 6 }} />
              Loading locations…
            </div>
          ) : volumes.length === 0 ? (
            <div style={{ padding: 14, borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: 13, color: 'var(--text-muted)' }}>
              No source locations registered yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 240, overflowY: 'auto' }}>
              {volumes.map((vol) => {
                const mode = getStorageVolumeAccessMode(vol)
                const badge = accessBadge(mode)
                const isConfirming = confirmRemoveId === vol.id
                return (
                  <div
                    key={vol.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--border-strong)',
                      background: 'rgba(255,255,255,0.02)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        <HardDrive size={15} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>
                            {vol.name}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {vol.volume_type}
                            {vol.free_bytes != null && vol.total_bytes != null
                              ? ` · ${formatFileSizeBytes(vol.free_bytes)} free of ${formatFileSizeBytes(vol.total_bytes)}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 500,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: badge.bg,
                            color: badge.color,
                          }}
                        >
                          {badge.label}
                        </span>
                        {!isConfirming ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs"
                            aria-label={`Unregister ${vol.name}`}
                            onClick={() => setConfirmRemoveId(vol.id)}
                            disabled={busyKey !== null}
                          >
                            <Trash2 size={13} />
                          </button>
                        ) : (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              onClick={() => setConfirmRemoveId(null)}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger btn-xs"
                              onClick={() => void handleUnregister(vol)}
                              disabled={busyKey === `del:${vol.id}`}
                            >
                              Unregister
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {isConfirming && (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        Unregistering removes this location from GameCut only. Existing recording records are preserved.
                      </div>
                    )}
                    {vol.permission_guidance && (
                      <div style={{ fontSize: 12, color: '#fca5a5', lineHeight: 1.4 }}>
                        {vol.permission_guidance}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Detected external drives */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h4 style={{ margin: 0, fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, color: 'var(--text-muted)' }}>
            Detected external drives ({unregisteredDrives.length})
          </h4>
          {unregisteredDrives.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '6px 0' }}>
              No unregistered external drives detected. Connect a drive and click Refresh drives.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 200, overflowY: 'auto' }}>
              {unregisteredDrives.map((drive) => {
                const badge = accessBadge(drive.access_mode)
                return (
                  <div
                    key={drive.mount_path}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--border-strong)',
                      background: 'rgba(255,255,255,0.02)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>
                          {drive.name}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {drive.volume_type}
                          {drive.free_bytes != null ? ` · ${formatFileSizeBytes(drive.free_bytes)} free` : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 500,
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: badge.bg,
                            color: badge.color,
                          }}
                        >
                          {badge.label}
                        </span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-xs"
                          onClick={() => void handleRegisterDrive(drive)}
                          disabled={busyKey !== null || drive.access_mode === 'unavailable'}
                        >
                          {busyKey === `reg:${drive.mount_path}` ? 'Registering…' : 'Register'}
                        </button>
                      </div>
                    </div>
                    {drive.permission_guidance && (
                      <div style={{ fontSize: 12, color: '#fca5a5', lineHeight: 1.4 }}>
                        {drive.permission_guidance}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 6, borderTop: '1px solid var(--border, rgba(255,255,255,0.08))' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  )
}
