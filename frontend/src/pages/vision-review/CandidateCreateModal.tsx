import { useMemo, useState, type FormEvent } from 'react'
import { AlertCircle, Plus } from 'lucide-react'
import { CustomSelect } from '../../components/ui/SelectControls'
import { Modal } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import {
  DECISION_OPTIONS,
  REVIEW_STATUS_OPTIONS,
  formatSeconds,
  suggestCandidateKey,
  toBackendCandidateCreatePayload,
  validateCandidateCreateInput,
} from '../../services/visionReviewAdapter'
import { visionReviewApi } from '../../services/visionReviewApi'
import type { BackendRecordingSummary, Project } from '../../types/domain'
import type {
  CandidateView,
  VisionReviewDecision,
  VisionReviewStatus,
} from '../../types/visionReview'

interface CandidateCreateModalProps {
  recordings: BackendRecordingSummary[]
  projects: Project[]
  existingCandidateKeys: string[]
  onCreated: (candidate: CandidateView) => Promise<void> | void
  onClose: () => void
}

function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 409) return `Duplicate candidate key: ${err.message}`
    return err.message
  }
  if (err instanceof Error) return err.message
  return String(err)
}

export function CandidateCreateModal({
  recordings,
  projects,
  existingCandidateKeys,
  onCreated,
  onClose,
}: CandidateCreateModalProps) {
  const defaultKey = useMemo(
    () => suggestCandidateKey(existingCandidateKeys),
    [existingCandidateKeys],
  )
  const [candidateKey, setCandidateKey] = useState(defaultKey)
  const [recordingId, setRecordingId] = useState(() =>
    recordings.length === 1 ? String(recordings[0].id) : '',
  )
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [startSeconds, setStartSeconds] = useState('')
  const [endSeconds, setEndSeconds] = useState('')
  const [reviewStatus, setReviewStatus] = useState<VisionReviewStatus>('pending')
  const [decision, setDecision] = useState<VisionReviewDecision>('candidate')
  const [projectId, setProjectId] = useState('')
  const [deliverableId, setDeliverableId] = useState('')
  const [clipRelPath, setClipRelPath] = useState('')
  const [thumbnailRelPath, setThumbnailRelPath] = useState('')

  const [validationErrors, setValidationErrors] = useState<string[]>([])
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const selectedRecording = useMemo(
    () => (recordingId ? recordings.find((rec) => rec.id === Number(recordingId)) ?? null : null),
    [recordingId, recordings],
  )

  const recordingOptions = useMemo(
    () => [
      { value: '', label: recordings.length ? 'Select a recording...' : 'No recordings available' },
      ...recordings.map((rec) => {
        const duration =
          rec.duration_seconds !== null && rec.duration_seconds !== undefined
            ? ` · ${formatSeconds(rec.duration_seconds)}`
            : ''
        return {
          value: String(rec.id),
          label: `${rec.filename} (#${rec.id}${duration})`,
        }
      }),
    ],
    [recordings],
  )

  const projectOptions = useMemo(
    () => [
      { value: '', label: 'None' },
      ...projects.map((proj) => ({ value: String(proj.id), label: proj.name })),
    ],
    [projects],
  )

  const deliverableOptions = useMemo(() => {
    if (!projectId) return [{ value: '', label: 'None (select a project first)' }]
    const project = projects.find((proj) => proj.id === Number(projectId))
    const deliverables = project?.deliverables ?? []
    return [
      { value: '', label: deliverables.length ? 'None' : 'No deliverables on project' },
      ...deliverables.map((del) => ({ value: String(del.id), label: del.title })),
    ]
  }, [projectId, projects])

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting) return

    const formInput = {
      candidate_key: candidateKey,
      recording_id: recordingId || null,
      project_id: projectId || null,
      deliverable_id: deliverableId || null,
      title,
      summary,
      review_status: reviewStatus,
      decision,
      source_start_seconds: startSeconds,
      source_end_seconds: endSeconds,
      review_clip_rel_path: clipRelPath,
      thumbnail_rel_path: thumbnailRelPath,
    }

    const errors = validateCandidateCreateInput(formInput)
    if (errors.length > 0) {
      setValidationErrors(errors)
      setSubmitError('')
      return
    }

    setValidationErrors([])
    setSubmitError('')
    setSubmitting(true)
    try {
      const payload = toBackendCandidateCreatePayload(formInput)
      const created = await visionReviewApi.createCandidate(payload)
      await onCreated(created)
    } catch (err) {
      setSubmitError(formatApiError(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      title="New Vision Review candidate"
      subtitle="POST /api/gamecut/vision-review/candidates · reuses existing recording media"
      onClose={() => {
        if (!submitting) onClose()
      }}
    >
      <form className="gc-modal-stack" onSubmit={(e) => void handleSubmit(e)} noValidate>
        {recordings.length === 0 ? (
          <div className="inline-notice" role="status">
            <span>
              No recordings are indexed yet. Import or upload a recording in GameCut Recordings
              before creating a Vision Review candidate.
            </span>
          </div>
        ) : null}

        <div className="form-grid">
          <label className="form-field">
            <span>Candidate key *</span>
            <input
              type="text"
              placeholder="e.g. C004"
              maxLength={80}
              value={candidateKey}
              disabled={submitting}
              onChange={(e) => setCandidateKey(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span>Recording *</span>
            <CustomSelect
              ariaLabel="Select recording"
              value={recordingId}
              options={recordingOptions}
              disabled={submitting || recordings.length === 0}
              onChange={(value) => {
                setRecordingId(value)
                const rec = recordings.find((r) => r.id === Number(value))
                if (
                  rec &&
                  rec.duration_seconds !== null &&
                  rec.duration_seconds !== undefined &&
                  !startSeconds &&
                  !endSeconds
                ) {
                  setStartSeconds('0')
                  setEndSeconds(String(Math.round(rec.duration_seconds * 1000) / 1000))
                }
              }}
            />
          </label>
        </div>

        <label className="form-field">
          <span>Title *</span>
          <input
            type="text"
            placeholder="Describe this highlight or review window"
            maxLength={200}
            value={title}
            disabled={submitting}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <label className="form-field">
          <span>Summary (optional)</span>
          <textarea
            rows={2}
            placeholder="Optional context for reviewers"
            value={summary}
            disabled={submitting}
            onChange={(e) => setSummary(e.target.value)}
          />
        </label>

        <div className="form-grid">
          <label className="form-field">
            <span>
              Start time (s){' '}
              {selectedRecording?.duration_seconds !== null &&
              selectedRecording?.duration_seconds !== undefined
                ? `· max ${formatSeconds(selectedRecording.duration_seconds)}`
                : ''}
            </span>
            <input
              type="number"
              min="0"
              step="0.1"
              placeholder="0"
              value={startSeconds}
              disabled={submitting}
              onChange={(e) => setStartSeconds(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span>End time (s)</span>
            <input
              type="number"
              min="0"
              step="0.1"
              placeholder={
                selectedRecording?.duration_seconds
                  ? String(Math.round(selectedRecording.duration_seconds))
                  : 'Optional'
              }
              value={endSeconds}
              disabled={submitting}
              onChange={(e) => setEndSeconds(e.target.value)}
            />
          </label>
        </div>

        <div className="form-grid">
          <label className="form-field">
            <span>Initial status</span>
            <CustomSelect
              ariaLabel="Initial review status"
              value={reviewStatus}
              options={REVIEW_STATUS_OPTIONS}
              disabled={submitting}
              onChange={(value) => setReviewStatus(value as VisionReviewStatus)}
            />
          </label>
          <label className="form-field">
            <span>Initial decision</span>
            <CustomSelect
              ariaLabel="Initial decision"
              value={decision}
              options={DECISION_OPTIONS}
              disabled={submitting}
              onChange={(value) => setDecision(value as VisionReviewDecision)}
            />
          </label>
        </div>

        {projects.length > 0 ? (
          <div className="form-grid">
            <label className="form-field">
              <span>Project (optional)</span>
              <CustomSelect
                ariaLabel="Link to project"
                value={projectId}
                options={projectOptions}
                disabled={submitting}
                onChange={(value) => {
                  setProjectId(value)
                  setDeliverableId('')
                }}
              />
            </label>
            <label className="form-field">
              <span>Deliverable (optional)</span>
              <CustomSelect
                ariaLabel="Link to deliverable"
                value={deliverableId}
                options={deliverableOptions}
                disabled={submitting || !projectId}
                onChange={setDeliverableId}
              />
            </label>
          </div>
        ) : null}

        <div className="form-grid">
          <label className="form-field">
            <span>Review clip path (optional)</span>
            <input
              type="text"
              placeholder="Leave blank to reuse full recording"
              maxLength={1024}
              value={clipRelPath}
              disabled={submitting}
              onChange={(e) => setClipRelPath(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span>Thumbnail path (optional)</span>
            <input
              type="text"
              placeholder="Optional relative path in media storage"
              maxLength={1024}
              value={thumbnailRelPath}
              disabled={submitting}
              onChange={(e) => setThumbnailRelPath(e.target.value)}
            />
          </label>
        </div>

        <p className="vr-note">
          Media files are referenced in place — creating a candidate never duplicates recording
          files on disk.
        </p>

        {validationErrors.length > 0 ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertCircle size={14} />
            <span>{validationErrors.join(' ')}</span>
          </div>
        ) : null}

        {submitError ? (
          <div className="inline-notice notice-error" role="alert">
            <AlertCircle size={14} />
            <span>{submitError}</span>
          </div>
        ) : null}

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
            type="submit"
            className="btn btn-primary"
            disabled={submitting || recordings.length === 0}
          >
            <Plus size={14} /> {submitting ? 'Creating...' : 'Create candidate'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
