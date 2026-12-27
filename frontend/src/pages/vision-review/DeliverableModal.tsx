import { useState } from 'react'
import { Check } from 'lucide-react'
import { Modal, SegmentedControl } from '../../components/ui/UiPrimitives'
import type { Recording } from '../../types/domain'
import type {
  CreateDeliverableInput,
  DeliverableType,
  ReviewProject,
} from '../../types/production'
import type { VisionCandidate } from '../../types/visionReview'

export function DeliverableModal({
  project,
  recordings,
  candidates,
  initialType = 'full_video',
  onClose,
  onSave,
}: {
  project: ReviewProject
  recordings: Recording[]
  candidates: VisionCandidate[]
  initialType?: DeliverableType
  onClose: () => void
  onSave: (input: CreateDeliverableInput) => Promise<void>
}) {
  const [type, setType] = useState<DeliverableType>(initialType)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [selectedRecIds, setSelectedRecIds] = useState<number[]>(
    project.source_recording_ids.length
      ? project.source_recording_ids
      : recordings.slice(0, 1).map((r) => r.id),
  )
  const [highlightMoment, setHighlightMoment] = useState('')
  const [targetDuration, setTargetDuration] = useState(initialType === 'short' ? '45' : '')
  const [editingInstructions, setEditingInstructions] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const availableRecordings = recordings.filter(
    (rec) => project.source_recording_ids.length === 0 || project.source_recording_ids.includes(rec.id),
  )

  const toggleRecording = (id: number) => {
    setSelectedRecIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const handleTypeChange = (next: DeliverableType) => {
    setType(next)
    if (next === 'short' && !targetDuration) setTargetDuration('45')
  }

  const handleSubmit = async () => {
    if (!title.trim() || selectedRecIds.length === 0) return
    setSubmitting(true)
    setError('')
    try {
      const matchedCandidate =
        candidates.find((c) => selectedRecIds.includes(c.recording_id)) ?? candidates[0] ?? null
      await onSave({
        type,
        title: title.trim(),
        description: description.trim(),
        source_recording_ids: selectedRecIds,
        primary_candidate_id: matchedCandidate?.candidate_id ?? null,
        editing_instructions: editingInstructions.trim(),
        highlight_moment: type === 'short' ? highlightMoment.trim() : '',
        target_duration_seconds: targetDuration ? Number(targetDuration) : null,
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
      title={type === 'short' ? 'Add YouTube Short' : 'Add Full-length Video'}
      subtitle={`Project: ${project.title} · Format: ${type === 'short' ? 'Vertical 9:16' : 'Standard 16:9'}`}
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <SegmentedControl<DeliverableType>
          ariaLabel="Deliverable type"
          compact
          value={type}
          onChange={handleTypeChange}
          options={[
            { value: 'full_video', label: 'Full-length (16:9)' },
            { value: 'short', label: 'YouTube Short (9:16)' },
          ]}
        />

        <label className="form-field">
          <span>Working title</span>
          <input
            value={title}
            placeholder={
              type === 'short' ? 'e.g. Phase 2 clutch finish' : 'e.g. Full Boss Rush Breakdown'
            }
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <label className="form-field">
          <span>{type === 'short' ? 'Description of intended Short' : 'Description (optional)'}</span>
          <textarea
            rows={2}
            value={description}
            placeholder="Outline the focus, hook, or narrative arc..."
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        <div className="form-field">
          <span>Source recordings ({selectedRecIds.length} selected)</span>
          <div
            className="gc-rec-picker gc-rec-picker-sm"
            role="group"
            aria-label="Source recordings"
          >
            {availableRecordings.map((rec) => {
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
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {type === 'short' ? (
          <div className="form-grid">
            <label className="form-field">
              <span>Intended highlight / moment</span>
              <input
                value={highlightMoment}
                placeholder="e.g. Parry into finisher combo"
                onChange={(event) => setHighlightMoment(event.target.value)}
              />
            </label>
            <label className="form-field">
              <span>Target duration (seconds)</span>
              <input
                type="number"
                min="5"
                max="180"
                value={targetDuration}
                onChange={(event) => setTargetDuration(event.target.value)}
              />
            </label>
          </div>
        ) : (
          <label className="form-field">
            <span>Target duration (seconds, optional)</span>
            <input
              type="number"
              min="30"
              value={targetDuration}
              placeholder="e.g. 600"
              onChange={(event) => setTargetDuration(event.target.value)}
            />
          </label>
        )}

        <label className="form-field">
          <span>Specific editing instructions (optional)</span>
          <textarea
            rows={2}
            value={editingInstructions}
            placeholder={
              type === 'short'
                ? 'e.g. Center crop on boss, start on impact, keep under 60s.'
                : 'e.g. Cut downtime between attempts; keep commentary intact.'
            }
            onChange={(event) => setEditingInstructions(event.target.value)}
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
            disabled={submitting || !title.trim() || selectedRecIds.length === 0}
            onClick={() => void handleSubmit()}
          >
            {submitting ? 'Adding...' : 'Add deliverable'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
