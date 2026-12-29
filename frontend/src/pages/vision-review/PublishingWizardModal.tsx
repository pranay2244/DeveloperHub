import { useState } from 'react'
import { Check, Image as ImageIcon, Sparkles, Upload } from 'lucide-react'
import { CustomSelect } from '../../components/ui/SelectControls'
import { Modal, SegmentedControl } from '../../components/ui/UiPrimitives'
import { todayIsoDate } from '../../services/calendarRepository'
import type {
  PublishMode,
  ReviewDeliverable,
  ReviewProject,
  YouTubeVisibility,
} from '../../types/production'

type WizardStep = 'details' | 'thumbnail' | 'schedule' | 'confirm'

const CATEGORY_OPTIONS = [
  { value: 'Gaming', label: 'Gaming' },
  { value: 'Entertainment', label: 'Entertainment' },
  { value: 'Education', label: 'Education' },
  { value: 'Science & Technology', label: 'Science & Technology' },
]

const PLAYLIST_OPTIONS = [
  { value: '', label: 'No playlist' },
  { value: 'Highlights', label: 'Highlights' },
  { value: 'Boss Runs', label: 'Boss Runs' },
  { value: 'Shorts', label: 'Shorts' },
]

export function PublishingWizardModal({
  project,
  deliverable,
  isMockMode,
  onClose,
  onConfirm,
}: {
  project: ReviewProject
  deliverable: ReviewDeliverable
  isMockMode: boolean
  onClose: () => void
  onConfirm: (payload: {
    title: string
    description: string
    tags: string[]
    category: string
    playlist: string
    thumbnail_source: 'none' | 'manual' | 'ai_pending'
    thumbnail_data_url: string | null
    thumbnail_filename: string | null
    visibility: YouTubeVisibility
    publish_mode: PublishMode
    scheduled_date: string | null
    scheduled_time: string | null
    simulate_failure: boolean
  }) => Promise<void>
}) {
  const [step, setStep] = useState<WizardStep>('details')
  const [title, setTitle] = useState(deliverable.publishing?.title || deliverable.title)
  const [description, setDescription] = useState(
    deliverable.publishing?.description || deliverable.description || project.description,
  )
  const [tagsRaw, setTagsRaw] = useState(deliverable.publishing?.tags.join(', ') || '')
  const [category, setCategory] = useState(deliverable.publishing?.category || 'Gaming')
  const [playlist, setPlaylist] = useState(
    deliverable.publishing?.playlist || (deliverable.type === 'short' ? 'Shorts' : 'Highlights'),
  )
  const [thumbnailSource, setThumbnailSource] = useState<'none' | 'manual' | 'ai_pending'>(
    deliverable.publishing?.thumbnail_source || 'none',
  )
  const [thumbnailDataUrl, setThumbnailDataUrl] = useState<string | null>(
    deliverable.publishing?.thumbnail_data_url || null,
  )
  const [thumbnailFilename, setThumbnailFilename] = useState<string | null>(
    deliverable.publishing?.thumbnail_filename || null,
  )
  const [visibility, setVisibility] = useState<YouTubeVisibility>(
    deliverable.publishing?.visibility || 'unlisted',
  )
  const [publishMode, setPublishMode] = useState<PublishMode>(
    deliverable.publishing?.publish_mode || 'scheduled',
  )
  const [scheduledDate, setScheduledDate] = useState(
    deliverable.publishing?.scheduled_date || todayIsoDate(),
  )
  const [scheduledTime, setScheduledTime] = useState(
    deliverable.publishing?.scheduled_time || '18:00',
  )
  const [simulateFailure, setSimulateFailure] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setThumbnailSource('manual')
        setThumbnailDataUrl(reader.result)
        setThumbnailFilename(file.name)
      }
    }
    reader.readAsDataURL(file)
  }

  const parsedTags = tagsRaw
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)

  const handleSubmit = async () => {
    if (!title.trim()) return
    if (publishMode === 'scheduled' && !scheduledDate) return
    setSubmitting(true)
    setError('')
    try {
      await onConfirm({
        title: title.trim(),
        description: description.trim(),
        tags: parsedTags,
        category,
        playlist,
        thumbnail_source: thumbnailSource,
        thumbnail_data_url: thumbnailDataUrl,
        thumbnail_filename: thumbnailFilename,
        visibility,
        publish_mode: publishMode,
        scheduled_date: publishMode === 'scheduled' ? scheduledDate : todayIsoDate(),
        scheduled_time: publishMode === 'scheduled' ? scheduledTime : null,
        simulate_failure: simulateFailure,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const stepsOrder: WizardStep[] = ['details', 'thumbnail', 'schedule', 'confirm']
  const currentIdx = stepsOrder.indexOf(step)

  return (
    <Modal
      title="Prepare YouTube upload"
      subtitle={`${deliverable.type === 'short' ? 'YouTube Short (9:16)' : 'Full-length Video (16:9)'} · ${project.title}`}
      onClose={onClose}
    >
      <div className="gc-modal-stack">
        <SegmentedControl<WizardStep>
          ariaLabel="Publishing wizard steps"
          compact
          value={step}
          onChange={setStep}
          options={[
            { value: 'details', label: '1. Details' },
            { value: 'thumbnail', label: '2. Thumbnail' },
            { value: 'schedule', label: '3. Schedule' },
            { value: 'confirm', label: '4. Confirm' },
          ]}
        />

        {!isMockMode ? (
          <div className="inline-notice" role="status">
            <span>
              Real YouTube uploads run from the Pipeline screen, where deliverables link to
              configured backend channels, verified source assets, and live readiness checks.
            </span>
          </div>
        ) : null}

        {error ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        {step === 'details' ? (
          <div className="form-grid">
            <label className="form-field form-span-2">
              <span>Video title</span>
              <input value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="form-field form-span-2">
              <span>Description</span>
              <textarea
                rows={3}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <label className="form-field form-span-2">
              <span>Tags (comma-separated)</span>
              <input
                value={tagsRaw}
                placeholder="gaming, highlights, boss fight"
                onChange={(event) => setTagsRaw(event.target.value)}
              />
            </label>
            <div className="form-field">
              <span>Category</span>
              <CustomSelect
                id="yt-category"
                ariaLabel="YouTube category"
                value={category}
                onChange={setCategory}
                options={CATEGORY_OPTIONS}
              />
            </div>
            <div className="form-field">
              <span>Playlist</span>
              <CustomSelect
                id="yt-playlist"
                ariaLabel="YouTube playlist"
                value={playlist}
                onChange={setPlaylist}
                options={PLAYLIST_OPTIONS}
              />
            </div>
          </div>
        ) : null}

        {step === 'thumbnail' ? (
          <div className="gc-modal-stack">
            <div className="gc-thumb-options">
              <div className="gc-thumb-option-card">
                <div className="gc-stage-top">
                  <strong>
                    <Sparkles size={13} /> Generate thumbnail using AI
                  </strong>
                  <span className="vr-status-text gc-status-pending">Pending integration</span>
                </div>
                <p className="gc-stage-desc">
                  AI thumbnail generation is planned for a future phase and is not simulated here.
                </p>
                <button type="button" className="btn btn-secondary btn-sm" disabled>
                  Generate with AI
                </button>
              </div>

              <div className="gc-thumb-option-card">
                <div className="gc-stage-top">
                  <strong>
                    <Upload size={13} /> Upload custom thumbnail
                  </strong>
                  <span className="vr-status-text gc-status-ready">Available</span>
                </div>
                <p className="gc-stage-desc">
                  Select an image from your computer to preview and attach it to this upload plan.
                </p>
                <div className="row-actions">
                  <label className="btn btn-primary btn-sm">
                    <Upload size={12} /> {thumbnailDataUrl ? 'Replace image' : 'Choose image'}
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={handleFileChange}
                    />
                  </label>
                  {thumbnailDataUrl ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setThumbnailSource('none')
                        setThumbnailDataUrl(null)
                        setThumbnailFilename(null)
                      }}
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="gc-thumb-preview-box">
              {thumbnailDataUrl ? (
                <>
                  <img
                    src={thumbnailDataUrl}
                    alt={thumbnailFilename || 'Selected thumbnail preview'}
                  />
                  <span className="list-row-meta">{thumbnailFilename}</span>
                </>
              ) : (
                <div className="vr-thumb-fallback">
                  <ImageIcon size={18} />
                  <span>No custom thumbnail selected</span>
                </div>
              )}
            </div>
          </div>
        ) : null}

        {step === 'schedule' ? (
          <div className="gc-modal-stack">
            <div className="form-field">
              <span>Visibility</span>
              <SegmentedControl<YouTubeVisibility>
                ariaLabel="YouTube visibility"
                compact
                value={visibility}
                onChange={setVisibility}
                options={[
                  { value: 'public', label: 'Public' },
                  { value: 'unlisted', label: 'Unlisted' },
                  { value: 'private', label: 'Private' },
                ]}
              />
            </div>

            <div className="form-field">
              <span>Publishing timing</span>
              <SegmentedControl<PublishMode>
                ariaLabel="Publish timing"
                compact
                value={publishMode}
                onChange={setPublishMode}
                options={[
                  { value: 'immediate', label: 'Publish immediately' },
                  { value: 'scheduled', label: 'Schedule date & time' },
                ]}
              />
            </div>

            {publishMode === 'scheduled' ? (
              <div className="form-grid">
                <label className="form-field">
                  <span>Scheduled date</span>
                  <input
                    type="date"
                    value={scheduledDate}
                    onChange={(event) => setScheduledDate(event.target.value)}
                  />
                </label>
                <label className="form-field">
                  <span>Scheduled time</span>
                  <input
                    type="time"
                    value={scheduledTime}
                    onChange={(event) => setScheduledTime(event.target.value)}
                  />
                </label>
              </div>
            ) : null}

            {publishMode === 'scheduled' ? (
              <p className="vr-note">
                When confirmed in mock mode, this creates a linked GameCut event in the existing
                shared DeveloperHub Calendar with the video title, thumbnail, time, and status.
              </p>
            ) : null}
          </div>
        ) : null}

        {step === 'confirm' ? (
          <div className="gc-modal-stack">
            <div className="gc-confirm-summary">
              {thumbnailDataUrl ? (
                <img
                  className="gc-confirm-thumb"
                  src={thumbnailDataUrl}
                  alt="Thumbnail summary preview"
                />
              ) : null}
              <div className="gc-confirm-rows">
                <div>
                  <span className="vr-subtle-label">Title</span>
                  <strong>{title}</strong>
                </div>
                <div>
                  <span className="vr-subtle-label">Visibility</span>
                  <span>{visibility}</span>
                </div>
                <div>
                  <span className="vr-subtle-label">Category / Playlist</span>
                  <span>
                    {category} · {playlist || 'None'}
                  </span>
                </div>
                <div>
                  <span className="vr-subtle-label">Timing</span>
                  <span className="tabular">
                    {publishMode === 'immediate'
                      ? 'Publish immediately'
                      : `Scheduled · ${scheduledDate} ${scheduledTime}`}
                  </span>
                </div>
                <div>
                  <span className="vr-subtle-label">Tags</span>
                  <span>{parsedTags.length ? parsedTags.join(', ') : 'None'}</span>
                </div>
              </div>
            </div>

            {isMockMode ? (
              <label className="gc-checkbox-row">
                <input
                  type="checkbox"
                  checked={simulateFailure}
                  onChange={(event) => setSimulateFailure(event.target.checked)}
                />
                <span>Simulate scheduling failure (keeps deliverable in Ready to Upload)</span>
              </label>
            ) : null}

            <p className="vr-note">
              {isMockMode
                ? 'Mock mode only: confirms simulated scheduling and links the event to the shared Calendar without calling YouTube APIs.'
                : 'Open this deliverable from Pipeline to enqueue a real YouTube upload.'}
            </p>
          </div>
        ) : null}

        <div className="modal-actions">
          {currentIdx > 0 ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setStep(stepsOrder[currentIdx - 1])}
            >
              Back
            </button>
          ) : null}
          <div className="modal-actions-spacer" />
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          {currentIdx < stepsOrder.length - 1 ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={step === 'details' && !title.trim()}
              onClick={() => setStep(stepsOrder[currentIdx + 1])}
            >
              Continue
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!isMockMode || submitting || !title.trim()}
              onClick={() => void handleSubmit()}
            >
              <Check size={14} />{' '}
              {submitting
                ? 'Confirming...'
                : isMockMode
                  ? publishMode === 'immediate'
                    ? 'Confirm mock publish'
                    : 'Confirm mock schedule'
                  : 'Use Pipeline to upload'}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
