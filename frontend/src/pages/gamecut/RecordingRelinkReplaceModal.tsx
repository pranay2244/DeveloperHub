import { useState } from 'react'
import { AlertCircle, CheckCircle2, FileVideo, Link2, Loader2, Replace } from 'lucide-react'
import { Modal } from '../../components/ui/UiPrimitives'
import { formatFileSizeBytes } from '../../services/gameCutAdapter'
import { gameCutApi } from '../../services/gameCutApi'
import type {
  Recording,
  RecordingRelinkResponse,
  RecordingReplaceSourceResponse,
} from '../../types/domain'

export type RelinkReplaceMode = 'relink' | 'replace'

interface RecordingRelinkReplaceModalProps {
  recording: Recording
  initialMode?: RelinkReplaceMode
  onUpdated: (updated?: Recording) => Promise<void> | void
  onClose: () => void
}

function shortHash(value?: string | null): string {
  if (!value) return 'Not computed yet'
  return value.length > 20 ? `${value.slice(0, 12)}…${value.slice(-8)}` : value
}

export function RecordingRelinkReplaceModal({
  recording,
  initialMode = 'relink',
  onUpdated,
  onClose,
}: RecordingRelinkReplaceModalProps) {
  const [mode, setMode] = useState<RelinkReplaceMode>(initialMode)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [relinkResult, setRelinkResult] = useState<RecordingRelinkResponse | null>(null)
  const [selectedCandidatePath, setSelectedCandidatePath] = useState<string | null>(null)
  const [replacePreview, setReplacePreview] = useState<RecordingReplaceSourceResponse | null>(null)
  const [replaceNotes, setReplaceNotes] = useState('')

  const handlePickRelinkFile = async () => {
    setBusy(true)
    setError('')
    setNotice(null)
    setRelinkResult(null)
    try {
      const picked = await gameCutApi.pickFileNative({
        prompt: `Locate the original file for ${recording.filename}`,
      })
      if (picked.status === 'cancelled') {
        setNotice('File selection cancelled.')
        return
      }
      if (picked.status !== 'selected' || !picked.selected_path) {
        setError(
          picked.reason ||
            'Native file selection requires StudioDeck running locally on a macOS or Windows desktop.',
        )
        return
      }
      const res = await gameCutApi.relinkRecordingByFile(recording.id, {
        candidate_path: picked.selected_path,
      })
      setRelinkResult(res)
      if (res.status === 'relinked' && res.recording) {
        await onUpdated(res.recording)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handlePickReplaceFile = async () => {
    setBusy(true)
    setError('')
    setNotice(null)
    setReplacePreview(null)
    setSelectedCandidatePath(null)
    try {
      const picked = await gameCutApi.pickFileNative({
        prompt: `Select a replacement source video for ${recording.filename}`,
      })
      if (picked.status === 'cancelled') {
        setNotice('File selection cancelled.')
        return
      }
      if (picked.status !== 'selected' || !picked.selected_path) {
        setError(
          picked.reason ||
            'Native file selection requires StudioDeck running locally on a macOS or Windows desktop.',
        )
        return
      }
      setSelectedCandidatePath(picked.selected_path)
      const preview = await gameCutApi.replaceRecordingSource(recording.id, {
        candidate_path: picked.selected_path,
        confirmed: false,
      })
      setReplacePreview(preview)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmReplace = async () => {
    if (!selectedCandidatePath) return
    setBusy(true)
    setError('')
    try {
      const res = await gameCutApi.replaceRecordingSource(recording.id, {
        candidate_path: selectedCandidatePath,
        confirmed: true,
        notes: replaceNotes.trim() || null,
      })
      setReplacePreview(res)
      if (res.status === 'replaced' && res.recording) {
        await onUpdated(res.recording)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={mode === 'relink' ? 'Relink Original Recording' : 'Replace Source Video'}
      subtitle={recording.filename}
      onClose={onClose}
      className="ingest-modal"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Clear separation between the two distinct actions */}
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'relink' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              setMode('relink')
              setError('')
              setNotice(null)
            }}
            disabled={busy}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Link2 size={14} /> Relink original
          </button>
          <button
            type="button"
            className={`btn btn-sm ${mode === 'replace' ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              setMode('replace')
              setError('')
              setNotice(null)
            }}
            disabled={busy}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Replace size={14} /> Replace source video
          </button>
        </div>

        <div
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            border: '1px solid var(--border-strong)',
            background: 'rgba(255,255,255,0.02)',
            fontSize: 12,
            color: 'var(--text-muted)',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div>
            <strong style={{ color: 'var(--text)' }}>Current file:</strong>{' '}
            {recording.source_path || recording.relative_path}
          </div>
          <div>
            <strong style={{ color: 'var(--text)' }}>Stored SHA-256:</strong>{' '}
            <code style={{ fontSize: 11 }}>{shortHash(recording.sha256)}</code>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 8,
              border: '1px solid rgba(239, 68, 68, 0.45)',
              background: 'rgba(239, 68, 68, 0.1)',
              fontSize: 13,
            }}
          >
            <AlertCircle size={15} style={{ marginTop: 2, flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{notice}</div>
        )}

        {mode === 'relink' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.45 }}>
              Use this when the original video file was moved or renamed. StudioDeck verifies an{' '}
              <strong style={{ color: 'var(--text)' }}>exact SHA-256 match</strong> and preserves the
              recording ID, game link, projects, and review history.
            </p>
            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handlePickRelinkFile()}
                disabled={busy}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
              >
                {busy ? <Loader2 size={14} className="spin" /> : <FileVideo size={14} />}
                {busy ? 'Checking file…' : 'Choose original file'}
              </button>
            </div>
            {relinkResult && (
              <div
                role="status"
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  border:
                    relinkResult.status === 'relinked'
                      ? '1px solid rgba(34, 197, 94, 0.4)'
                      : '1px solid rgba(245, 158, 11, 0.4)',
                  background:
                    relinkResult.status === 'relinked'
                      ? 'rgba(34, 197, 94, 0.08)'
                      : 'rgba(245, 158, 11, 0.08)',
                  fontSize: 13,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  {relinkResult.status === 'relinked' ? (
                    <CheckCircle2 size={15} style={{ color: '#4ade80' }} />
                  ) : (
                    <AlertCircle size={15} style={{ color: '#fbbf24' }} />
                  )}
                  {relinkResult.status === 'relinked'
                    ? 'Original file relinked'
                    : 'SHA-256 mismatch'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{relinkResult.reason}</div>
                {relinkResult.status === 'hash_mismatch' && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    Candidate SHA-256: <code>{shortHash(relinkResult.candidate_sha256)}</code>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.45 }}>
              Intentionally replace this recording with a different video file. You will review a
              preview before committing, and any dependent analysis plans will be marked stale
              (superseded).
            </p>
            <div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handlePickReplaceFile()}
                disabled={busy}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
              >
                {busy ? <Loader2 size={14} className="spin" /> : <FileVideo size={14} />}
                {busy ? 'Inspecting file…' : 'Choose replacement file'}
              </button>
            </div>

            {replacePreview && (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 8,
                  border:
                    replacePreview.status === 'replaced'
                      ? '1px solid rgba(34, 197, 94, 0.4)'
                      : '1px solid rgba(245, 158, 11, 0.4)',
                  background:
                    replacePreview.status === 'replaced'
                      ? 'rgba(34, 197, 94, 0.08)'
                      : 'rgba(245, 158, 11, 0.06)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>
                  {replacePreview.status === 'replaced'
                    ? 'Source video replaced'
                    : replacePreview.status === 'same_file'
                      ? 'Identical file detected'
                      : 'Replacement preview'}
                </div>
                <div>{replacePreview.reason}</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div>
                    <div style={{ color: 'var(--text-muted)' }}>Old source</div>
                    <div style={{ fontWeight: 500 }}>{replacePreview.preview.previous_filename}</div>
                    <div>{formatFileSizeBytes(replacePreview.preview.previous_file_size_bytes)}</div>
                    <code>{shortHash(replacePreview.preview.previous_sha256)}</code>
                  </div>
                  <div>
                    <div style={{ color: 'var(--text-muted)' }}>Candidate source</div>
                    <div style={{ fontWeight: 500 }}>{replacePreview.preview.candidate_filename}</div>
                    <div>{formatFileSizeBytes(replacePreview.preview.candidate_file_size_bytes)}</div>
                    <code>{shortHash(replacePreview.preview.candidate_sha256)}</code>
                  </div>
                </div>
                {replacePreview.status !== 'replaced' && (
                  <>
                    <div style={{ color: 'var(--text-muted)' }}>
                      Dependent records: {replacePreview.preview.dependent_analysis_plans_count} active
                      analysis plan(s) · {replacePreview.preview.dependent_reviews_count} review(s) ·{' '}
                      {replacePreview.preview.dependent_projects_count} project link(s)
                    </div>
                    <div className="form-field">
                      <label htmlFor="replace-notes-input">Replacement note (optional)</label>
                      <input
                        id="replace-notes-input"
                        type="text"
                        className="ingest-dark-input"
                        value={replaceNotes}
                        onChange={(e) => setReplaceNotes(e.target.value)}
                        placeholder="Why is this source video being replaced?"
                        style={{ width: '100%' }}
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleConfirmReplace()}
                        disabled={busy}
                      >
                        {busy ? 'Replacing…' : 'Confirm replace source'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            paddingTop: 6,
            borderTop: '1px solid var(--border, rgba(255,255,255,0.08))',
          }}
        >
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  )
}
