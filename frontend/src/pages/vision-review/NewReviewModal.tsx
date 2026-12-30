import { useMemo, useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import { Modal } from '../../components/ui/UiPrimitives'
import {
  toBackendCreateReviewPayload,
  validateCreateReviewInput,
} from '../../services/visionReviewAdapter'
import { visionReviewApi } from '../../services/visionReviewApi'
import type { BackendRecordingSummary, Recording } from '../../types/domain'
import type { VisionReviewDetail } from '../../types/visionReview'

type PickerRecording = {
  id: number
  filename: string
  availability?: string
  duration_seconds?: number | null
  metaLabel: string
  unavailable: boolean
}

function normalizePickerRecording(rec: Recording | BackendRecordingSummary): PickerRecording {
  const availability = rec.availability ?? 'pending_ingest'
  const unavailable = availability === 'missing' || availability === 'offline'
  const parts: string[] = []
  if ('video' in rec && rec.video?.width && rec.video?.height) {
    parts.push(`${rec.video.width}×${rec.video.height}`)
  }
  if ('video' in rec && rec.video?.codec) {
    parts.push(rec.video.codec)
  }
  if ('hdr' in rec && rec.hdr?.type) {
    parts.push(rec.hdr.type)
  }
  if (rec.duration_seconds) {
    parts.push(`${Math.max(1, Math.round(rec.duration_seconds / 60))}m`)
  }
  parts.push(availability.replace('_', ' '))
  return {
    id: rec.id,
    filename: rec.filename,
    availability,
    duration_seconds: rec.duration_seconds ?? null,
    metaLabel: parts.join(' · '),
    unavailable,
  }
}

export function NewReviewModal({
  recordings,
  isMockMode,
  onClose,
  onCreated,
}: {
  recordings: Array<Recording | BackendRecordingSummary>
  isMockMode: boolean
  onClose: () => void
  onCreated: (review: VisionReviewDetail) => void | Promise<void>
}) {
  const [name, setName] = useState('')
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [aiReviewEnabled, setAiReviewEnabled] = useState(false)
  const [instructions, setInstructions] = useState('')
  const [search, setSearch] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const normalizedRecordings = useMemo(
    () => recordings.map(normalizePickerRecording),
    [recordings],
  )

  const recordingById = useMemo(() => {
    const map = new Map<number, PickerRecording>()
    for (const rec of normalizedRecordings) map.set(rec.id, rec)
    return map
  }, [normalizedRecordings])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return normalizedRecordings
    return normalizedRecordings.filter((rec) =>
      `${rec.filename} ${rec.metaLabel} ${rec.id}`.toLowerCase().includes(q),
    )
  }, [normalizedRecordings, search])

  const toggleRecording = (rec: PickerRecording) => {
    if (rec.unavailable && !selectedIds.includes(rec.id)) return
    setSelectedIds((prev) =>
      prev.includes(rec.id) ? prev.filter((item) => item !== rec.id) : [...prev, rec.id],
    )
    setError('')
  }

  const removeRecording = (id: number) => {
    setSelectedIds((prev) => prev.filter((item) => item !== id))
  }

  const handleSubmit = async () => {
    const input = {
      name,
      recording_ids: selectedIds,
      ai_review_enabled: aiReviewEnabled,
      instructions,
    }
    const validationErrors = validateCreateReviewInput(input)
    if (validationErrors.length > 0) {
      setError(validationErrors.join(' '))
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const payload = toBackendCreateReviewPayload(input)
      const created = await visionReviewApi.createReview(payload)
      await onCreated(created)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="New Review"
      subtitle={
        isMockMode
          ? 'Group one or more GameCut recordings into a Review for manual or future local AI editing (Mock mode).'
          : 'Group one or more GameCut recordings into a Review for manual or queued local AI analysis.'
      }
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <label className="form-field">
          <span>Review name</span>
          <input
            value={name}
            maxLength={200}
            placeholder="e.g. Boss Rush Multi-Session Cut"
            onChange={(event) => {
              setName(event.target.value)
              if (error) setError('')
            }}
          />
        </label>

        {selectedIds.length > 0 ? (
          <div className="form-field">
            <span>Selected source videos ({selectedIds.length})</span>
            <div className="vr-selected-chips" aria-label="Selected videos">
              {selectedIds.map((id) => {
                const rec = recordingById.get(id)
                return (
                  <div key={id} className="vr-selected-chip">
                    <span className="vr-selected-chip-name">
                      {rec ? rec.filename : `Recording #${id}`}
                    </span>
                    <button
                      type="button"
                      className="vr-selected-chip-remove"
                      aria-label={`Remove ${rec ? rec.filename : `Recording #${id}`}`}
                      onClick={() => removeRecording(id)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}

        <div className="form-field">
          <span>Add GameCut recordings</span>
          <label className="search-input gc-full-search">
            <Search size={13} />
            <input
              placeholder="Search recordings by filename, codec, or status..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="gc-rec-picker" role="group" aria-label="Available GameCut recordings">
            {filtered.length ? (
              filtered.map((rec) => {
                const selected = selectedIds.includes(rec.id)
                const disabled = rec.unavailable && !selected
                return (
                  <button
                    key={rec.id}
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    disabled={disabled}
                    className={`gc-rec-option${selected ? ' selected' : ''}${disabled ? ' is-disabled' : ''}`}
                    onClick={() => toggleRecording(rec)}
                  >
                    <span className={`check-btn${selected ? ' checked' : ''}`} aria-hidden="true">
                      {selected ? <Check size={11} /> : null}
                    </span>
                    <span className="gc-rec-option-main">
                      <strong>{rec.filename}</strong>
                      <small className="tabular">{rec.metaLabel}</small>
                    </span>
                  </button>
                )
              })
            ) : (
              <div className="cselect-empty">No matching recordings found</div>
            )}
          </div>
        </div>

        <label className="vr-checkbox-card">
          <input
            type="checkbox"
            checked={aiReviewEnabled}
            onChange={(event) => setAiReviewEnabled(event.target.checked)}
          />
          <div className="vr-checkbox-card-body">
            <strong>Enable AI Review</strong>
            <span>
              {aiReviewEnabled
                ? 'This Review will enter the queued_for_ai state awaiting a local AI analysis worker. No edits are generated automatically or auto-approved.'
                : 'Leave unchecked to start directly in manual review mode and add/approve proposed edits yourself.'}
            </span>
          </div>
        </label>

        <label className="form-field">
          <span>Editing instructions / context (optional)</span>
          <textarea
            rows={3}
            value={instructions}
            placeholder="Describe pacing, moments to keep or remove, or target format. Saved on the Review for manual editing and future local AI analysis."
            onChange={(event) => setInstructions(event.target.value)}
          />
        </label>

        <div className="modal-actions">
          <div className="modal-actions-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={submitting || !name.trim() || selectedIds.length === 0}
            onClick={() => void handleSubmit()}
          >
            {submitting
              ? 'Creating...'
              : aiReviewEnabled
                ? 'Create & Queue for AI'
                : 'Create Review'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
