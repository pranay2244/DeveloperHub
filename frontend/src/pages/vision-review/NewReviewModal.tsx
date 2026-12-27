import { useMemo, useState } from 'react'
import { Check, Search } from 'lucide-react'
import { Modal } from '../../components/ui/UiPrimitives'
import type { Recording } from '../../types/domain'
import type { CreateReviewProjectInput } from '../../types/production'

export function NewReviewModal({
  recordings,
  onClose,
  onCreate,
  isMockMode,
  backendUnavailable = false,
}: {
  recordings: Recording[]
  onClose: () => void
  onCreate: (input: CreateReviewProjectInput) => Promise<void>
  isMockMode: boolean
  backendUnavailable?: boolean
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [creativeDirection, setCreativeDirection] = useState('')
  const [editingPreferences, setEditingPreferences] = useState('')
  const [search, setSearch] = useState('')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return recordings
    return recordings.filter((rec) =>
      `${rec.filename} ${rec.video?.codec || ''} ${rec.hdr?.type || ''} ${rec.id}`
        .toLowerCase()
        .includes(q),
    )
  }, [recordings, search])

  const toggleRecording = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleSubmit = async () => {
    if (backendUnavailable || !title.trim() || selectedIds.length === 0) return
    setSubmitting(true)
    setError('')
    try {
      await onCreate({
        title: title.trim(),
        description: description.trim(),
        creative_direction: creativeDirection.trim(),
        editing_preferences: editingPreferences.trim(),
        source_recording_ids: selectedIds,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="New Review Project"
      subtitle={
        isMockMode
          ? 'Group one or more recordings with context for future local AI analysis (Mock mode).'
          : 'Group one or more recordings with context for deliverables and future local AI analysis.'
      }
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        {backendUnavailable ? (
          <div className="inline-notice" role="status">
            <span>
              GameCut has not implemented <code>POST /api/review-projects</code> yet. No mock data
              is substituted in real mode. See <code>docs/gamecut-production-workflow.md</code>.
            </span>
          </div>
        ) : null}

        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <label className="form-field">
          <span>Project title</span>
          <input
            value={title}
            placeholder="e.g. Elden Ring Boss Rush Session"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <div className="form-field">
          <span>Source recordings ({selectedIds.length} selected)</span>
          <label className="search-input gc-full-search">
            <Search size={13} />
            <input
              placeholder="Search GameCut recordings..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="gc-rec-picker" role="group" aria-label="Source recordings">
            {filtered.length ? (
              filtered.map((rec) => {
                const selected = selectedIds.includes(rec.id)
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
                        {rec.video?.width || '—'}×{rec.video?.height || '—'} ·{' '}
                        {rec.video?.codec || 'unknown'} · {rec.hdr?.type || 'SDR'}
                        {rec.duration_seconds ? ` · ${Math.round(rec.duration_seconds / 60)}m` : ''}
                      </small>
                    </span>
                  </button>
                )
              })
            ) : (
              <div className="cselect-empty">No matching recordings</div>
            )}
          </div>
        </div>

        <label className="form-field">
          <span>Project description &amp; content context (optional)</span>
          <textarea
            rows={2}
            value={description}
            placeholder="What is the intended video content about? Used later as context for local AI analysis."
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <div className="form-grid">
          <label className="form-field">
            <span>Creative direction (optional)</span>
            <input
              value={creativeDirection}
              placeholder="e.g. Fast-paced, highlight hooks"
              onChange={(event) => setCreativeDirection(event.target.value)}
            />
          </label>
          <label className="form-field">
            <span>Editing preferences (optional)</span>
            <input
              value={editingPreferences}
              placeholder="e.g. Cut idle menus, keep combat audio"
              onChange={(event) => setEditingPreferences(event.target.value)}
            />
          </label>
        </div>

        <div className="modal-actions">
          <div className="modal-actions-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={backendUnavailable || submitting || !title.trim() || selectedIds.length === 0}
            onClick={() => void handleSubmit()}
          >
            {submitting ? 'Creating...' : 'Create review project'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
