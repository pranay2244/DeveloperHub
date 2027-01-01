import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Film,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel, SegmentedControl } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import {
  PROPOSED_EDIT_ACTION_LABELS,
  PROPOSED_EDIT_ACTION_OPTIONS,
  PROPOSED_EDIT_APPROVAL_LABELS,
  PROPOSED_EDIT_SOURCE_LABELS,
  REVIEW_AI_STATUS_LABELS,
  REVIEW_LIFECYCLE_LABELS,
  buildRecordingMediaUrl,
  formatSeconds,
  getProposedEditApprovalTone,
  getReviewAiStatusTone,
  getReviewLifecycleTone,
  isReviewLockedForEdits,
  isReviewReadyForRender,
  parseConflictInfo,
} from '../../services/visionReviewAdapter'
import { visionReviewApi } from '../../services/visionReviewApi'
import type {
  ProposedEditAction,
  ProposedEditApprovalStatus,
  VisionReviewDetail,
  VisionReviewEditPlanRevision,
  VisionReviewProposedEdit,
} from '../../types/visionReview'

type ReviewInspectorTab = 'edits' | 'ai' | 'videos' | 'revisions'

export function ReviewWorkspaceView({
  reviewId,
  mediaRootsConfigured,
  isMockMode,
  onBack,
  onReviewChanged,
}: {
  reviewId: number
  mediaRootsConfigured: number
  isMockMode: boolean
  onBack: () => void
  onReviewChanged?: () => void
}) {
  const [review, setReview] = useState<VisionReviewDetail | null>(null)
  const [revisions, setRevisions] = useState<VisionReviewEditPlanRevision[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeRecordingId, setActiveRecordingId] = useState<number | null>(null)
  const [inspectorTab, setInspectorTab] = useState<ReviewInspectorTab>('edits')
  const [filterByActiveVideo, setFilterByActiveVideo] = useState(false)
  const [selectedEditId, setSelectedEditId] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [mediaError, setMediaError] = useState('')

  // Add manual edit form
  const [addingEdit, setAddingEdit] = useState(false)
  const [newEditTitle, setNewEditTitle] = useState('')
  const [newEditAction, setNewEditAction] = useState<ProposedEditAction>('keep')
  const [newEditRecordingId, setNewEditRecordingId] = useState<string>('')
  const [newEditStart, setNewEditStart] = useState('')
  const [newEditEnd, setNewEditEnd] = useState('')
  const [newEditRationale, setNewEditRationale] = useState('')
  const [editBusyId, setEditBusyId] = useState<number | null>(null)

  // Instructions / AI tab
  const [instructionsDraft, setInstructionsDraft] = useState('')
  const [aiEnabledDraft, setAiEnabledDraft] = useState(false)
  const [savingMeta, setSavingMeta] = useState(false)
  const [aiAnalysisBusy, setAiAnalysisBusy] = useState(false)

  // Save revision
  const [savingRevision, setSavingRevision] = useState(false)
  const [revisionNote, setRevisionNote] = useState('')
  const [deleting, setDeleting] = useState(false)

  const videoRef = useRef<HTMLVideoElement | null>(null)

  const loadReview = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [detail, revList] = await Promise.all([
        visionReviewApi.getReview(reviewId),
        visionReviewApi.listReviewRevisions(reviewId),
      ])
      setReview(detail)
      setRevisions(revList)
      setInstructionsDraft(detail.instructions ?? '')
      setAiEnabledDraft(detail.ai_review_enabled)
      setActiveRecordingId((prev) =>
        prev && detail.recordings.some((l) => l.recording_id === prev)
          ? prev
          : detail.recordings[0]?.recording_id ?? null,
      )
      setNewEditRecordingId((prev) =>
        prev && detail.recordings.some((l) => String(l.recording_id) === prev)
          ? prev
          : detail.recordings[0]
            ? String(detail.recordings[0].recording_id)
            : '',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setReview(null)
    } finally {
      setLoading(false)
    }
  }, [reviewId])

  useEffect(() => {
    void loadReview()
  }, [loadReview])

  const refreshDetailAndRevisions = useCallback(async () => {
    const [detail, revList] = await Promise.all([
      visionReviewApi.getReview(reviewId),
      visionReviewApi.listReviewRevisions(reviewId),
    ])
    setReview(detail)
    setRevisions(revList)
    setInstructionsDraft(detail.instructions ?? '')
    setAiEnabledDraft(detail.ai_review_enabled)
    onReviewChanged?.()
  }, [reviewId, onReviewChanged])

  // Keep the open workspace in sync while the embedded GameCut worker processes source videos.
  // Fetch only the review detail here so polling never overwrites unsaved instruction drafts.
  useEffect(() => {
    if (!review || (review.ai_analysis_status !== 'queued' && review.ai_analysis_status !== 'running')) {
      return
    }
    let cancelled = false
    const pollReview = async () => {
      try {
        const latest = await visionReviewApi.getReview(reviewId)
        if (!cancelled) {
          setReview(latest)
          if (
            latest.ai_analysis_status !== 'queued' &&
            latest.ai_analysis_status !== 'running'
          ) {
            // The persisted terminal state replaces any stale "queued successfully" toast.
            setFeedback(null)
            onReviewChanged?.()
          }
        }
      } catch {
        // Transient polling failures should not interrupt the review workspace.
      }
    }
    const intervalId = window.setInterval(() => void pollReview(), 3000)
    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [review?.ai_analysis_status, reviewId, onReviewChanged])

  const recordingById = useMemo(() => {
    const map = new Map<number, VisionReviewDetail['recordings'][number]['recording']>()
    for (const link of review?.recordings ?? []) {
      map.set(link.recording_id, link.recording)
    }
    return map
  }, [review])

  const activeRecordingLink = useMemo(
    () => review?.recordings.find((l) => l.recording_id === activeRecordingId) ?? review?.recordings[0] ?? null,
    [review, activeRecordingId],
  )

  const activeDuration = useMemo(() => {
    const recDur = activeRecordingLink?.recording?.duration_seconds
    if (recDur && Number.isFinite(recDur) && recDur > 0) return recDur
    const maxEditEnd = (review?.proposed_edits ?? [])
      .filter((e) => e.recording_id === activeRecordingLink?.recording_id && e.end_seconds !== null)
      .reduce((max, e) => Math.max(max, e.end_seconds ?? 0), 0)
    return maxEditEnd > 0 ? maxEditEnd : 60
  }, [activeRecordingLink, review])

  const timelineEdits = useMemo(() => {
    if (!review || !activeRecordingLink) return []
    return review.proposed_edits.filter(
      (e) => e.recording_id === activeRecordingLink.recording_id && e.start_seconds !== null,
    )
  }, [review, activeRecordingLink])

  const visibleEdits = useMemo(() => {
    if (!review) return []
    if (filterByActiveVideo && activeRecordingLink) {
      return review.proposed_edits.filter((e) => e.recording_id === activeRecordingLink.recording_id)
    }
    return review.proposed_edits
  }, [review, filterByActiveVideo, activeRecordingLink])

  const handleSetEditApproval = async (
    edit: VisionReviewProposedEdit,
    approvalStatus: ProposedEditApprovalStatus,
  ) => {
    if (!review) return
    setEditBusyId(edit.id)
    setFeedback(null)
    try {
      await visionReviewApi.updateProposedEdit(review.id, edit.id, {
        approval_status: approvalStatus,
        expected_sha256: review.current_revision_sha256,
      })
      const [detail, revList] = await Promise.all([
        visionReviewApi.getReview(reviewId),
        visionReviewApi.listReviewRevisions(reviewId),
      ])
      setReview(detail)
      setRevisions(revList)
      setInstructionsDraft(detail.instructions ?? '')
      setAiEnabledDraft(detail.ai_review_enabled)
      onReviewChanged?.()
      const transitionedNote =
        detail.lifecycle_status !== review.lifecycle_status
          ? detail.lifecycle_status === 'approved'
            ? ' All proposed edits resolved — Review is now approved and ready for render confirmation (rendering has not started).'
            : detail.lifecycle_status === 'in_review' && review.lifecycle_status === 'approved'
              ? ' Review returned to in review.'
              : ''
          : ''
      setFeedback({
        kind: 'success',
        text: `Marked "${edit.title}" as ${PROPOSED_EDIT_APPROVAL_LABELS[approvalStatus].toLowerCase()}.${transitionedNote}`,
      })
    } catch (err) {
      const conflict = parseConflictInfo(err)
      if (conflict) {
        await refreshDetailAndRevisions().catch(() => undefined)
        setFeedback({
          kind: 'error',
          text: `${conflict.message} Reloaded the latest Review state.`,
        })
      } else {
        setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      setEditBusyId(null)
    }
  }

  const handleAddManualEdit = async () => {
    if (!review) return
    const title = newEditTitle.trim()
    if (!title) {
      setFeedback({ kind: 'error', text: 'Proposed edit title is required.' })
      return
    }
    const startVal = newEditStart.trim() ? Number(newEditStart) : null
    const endVal = newEditEnd.trim() ? Number(newEditEnd) : null
    if (startVal !== null && (!Number.isFinite(startVal) || startVal < 0)) {
      setFeedback({ kind: 'error', text: 'Start time must be a number ≥ 0.' })
      return
    }
    if (endVal !== null && (!Number.isFinite(endVal) || endVal < 0)) {
      setFeedback({ kind: 'error', text: 'End time must be a number ≥ 0.' })
      return
    }
    if (startVal !== null && endVal !== null && endVal < startVal) {
      setFeedback({ kind: 'error', text: 'End time must be greater than or equal to start time.' })
      return
    }

    setAddingEdit(true)
    setFeedback(null)
    try {
      const created = await visionReviewApi.addProposedEdit(review.id, {
        recording_id: newEditRecordingId ? Number(newEditRecordingId) : null,
        source: 'manual',
        action: newEditAction,
        title,
        rationale: newEditRationale.trim() || null,
        start_seconds: startVal,
        end_seconds: endVal,
        expected_sha256: review.current_revision_sha256,
      })
      setNewEditTitle('')
      setNewEditStart('')
      setNewEditEnd('')
      setNewEditRationale('')
      setSelectedEditId(created.id)
      await refreshDetailAndRevisions()
      setFeedback({
        kind: 'success',
        text: `Added proposed edit "${created.title}" (pending approval).${
          review.lifecycle_status === 'approved' ? ' Review returned to in review.' : ''
        }`,
      })
    } catch (err) {
      const conflict = parseConflictInfo(err)
      if (conflict) {
        await refreshDetailAndRevisions().catch(() => undefined)
        setFeedback({
          kind: 'error',
          text: `${conflict.message} Reloaded the latest Review state.`,
        })
      } else {
        setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
      }
    } finally {
      setAddingEdit(false)
    }
  }

  const handleSaveInstructions = async () => {
    if (!review) return
    setSavingMeta(true)
    setFeedback(null)
    try {
      await visionReviewApi.updateReview(review.id, {
        instructions: instructionsDraft.trim() || null,
        ai_review_enabled: aiEnabledDraft,
      })
      await refreshDetailAndRevisions()
      setFeedback({
        kind: 'success',
        text: aiEnabledDraft && !review.ai_review_enabled
          ? 'Instructions saved and AI analysis jobs queued for the source videos.'
          : 'Review instructions updated.',
      })
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSavingMeta(false)
    }
  }

  const handleQueueAiAnalysis = async () => {
    if (!review) return
    setAiAnalysisBusy(true)
    setFeedback(null)
    try {
      await visionReviewApi.enqueueAiAnalysis(review.id)
      await refreshDetailAndRevisions()
      setFeedback({
        kind: 'success',
        text: 'AI analysis jobs are queued for the source videos. The GameCut background worker will process them automatically; suggestions remain pending approval.',
      })
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setAiAnalysisBusy(false)
    }
  }

  const handleSaveRevision = async () => {
    if (!review) return
    setSavingRevision(true)
    setFeedback(null)
    try {
      const created = await visionReviewApi.saveReviewRevision(review.id, {
        expected_sha256: review.current_revision_sha256,
        source: 'manual',
        summary_note: revisionNote.trim() || 'Manual edit-plan snapshot',
      })
      setRevisionNote('')
      await refreshDetailAndRevisions()
      setInspectorTab('revisions')
      setFeedback({
        kind: 'success',
        text: `Saved immutable edit-plan revision ${created.revision_number} (SHA ${created.sha256.slice(0, 10)}).`,
      })
    } catch (err) {
      const conflict = parseConflictInfo(err)
      if (conflict) {
        setFeedback({
          kind: 'error',
          text: `${conflict.message} Refreshing latest Review state recommended.`,
        })
      } else {
        setFeedback({
          kind: 'error',
          text: err instanceof ApiError ? err.message : err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      setSavingRevision(false)
    }
  }

  const handleDeleteReview = async () => {
    if (!review) return
    setDeleting(true)
    setFeedback(null)
    try {
      await visionReviewApi.deleteReview(review.id)
      onReviewChanged?.()
      onBack()
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : String(err) })
      setDeleting(false)
    }
  }

  const seekToTime = (seconds: number | null) => {
    if (seconds === null || !videoRef.current) return
    try {
      videoRef.current.currentTime = seconds
    } catch {
      // Ignore seek failures if stream isn't loaded yet
    }
  }

  if (loading) {
    return (
      <div className="page-stack">
        <PageHeader title="Vision Review" meta={`Loading Review #${reviewId}...`} />
      </div>
    )
  }

  if (error || !review) {
    return (
      <div className="page-stack">
        <PageHeader
          title="Vision Review"
          meta="Could not load Review"
          actions={
            <button type="button" className="btn btn-secondary" onClick={onBack}>
              <ArrowLeft size={14} /> Back to Reviews
            </button>
          }
        />
        <Panel>
          <EmptyState
            title="Review unavailable"
            description={error || `Review #${reviewId} was not found.`}
            action={
              <button type="button" className="btn btn-secondary" onClick={() => void loadReview()}>
                Retry
              </button>
            }
          />
        </Panel>
      </div>
    )
  }

  const mediaUrl = activeRecordingLink
    ? buildRecordingMediaUrl(activeRecordingLink.recording_id)
    : null
  const lcTone = getReviewLifecycleTone(review.lifecycle_status)
  const aiTone = getReviewAiStatusTone(review.ai_analysis_status)
  const editsLocked = isReviewLockedForEdits(review.lifecycle_status)
  const readyForRender = isReviewReadyForRender(review)
  const resolvedCount = review.approved_edit_count + review.rejected_edit_count

  return (
    <div className="page-stack">
      <PageHeader
        title={review.name}
        meta={`Review #${review.id} · ${review.recording_count} ${review.recording_count === 1 ? 'video' : 'videos'} · ${review.proposed_edit_count} proposed ${review.proposed_edit_count === 1 ? 'edit' : 'edits'} · ${resolvedCount}/${review.proposed_edit_count} resolved${review.current_revision_number > 0 ? ` · Rev ${review.current_revision_number}` : ''}${isMockMode ? ' · Mock mode' : ''}`}
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={onBack}>
              <ArrowLeft size={14} /> Back to Reviews
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={savingRevision}
              onClick={() => void handleSaveRevision()}
            >
              <Save size={14} /> {savingRevision ? 'Saving...' : 'Save edit-plan revision'}
            </button>
          </>
        }
      />

      <div className="gc-studio-context">
        <span className={`vr-pill vr-pill-${aiTone}`}>
          {review.ai_analysis_status === 'queued' ? <Sparkles size={11} /> : null}
          {REVIEW_AI_STATUS_LABELS[review.ai_analysis_status]}
        </span>
        <span className={`vr-pill vr-pill-${lcTone}`}>
          {REVIEW_LIFECYCLE_LABELS[review.lifecycle_status]}
        </span>
        <span className="gc-studio-note tabular">
          {review.approved_edit_count} approved · {review.pending_edit_count} pending ·{' '}
          {review.rejected_edit_count} rejected
        </span>
      </div>

      {readyForRender ? (
        <div className="inline-notice gc-notice-ok" role="status">
          <Check size={14} />
          <span>
            All proposed edits are resolved ({review.approved_edit_count} approved,{' '}
            {review.rejected_edit_count} rejected). This Review is approved and ready for render
            confirmation — rendering does not start automatically in this stage. Resetting an edit
            to pending returns the Review to in review.
          </span>
        </div>
      ) : null}

      {review.ai_analysis_status === 'queued' ? (
        <div className="inline-notice" role="status">
          <Sparkles size={14} />
          <span>
            AI analysis is queued for this Review. The embedded GameCut worker will analyse each
            source video and add suggestions as pending edits. Nothing is approved automatically.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={aiAnalysisBusy || !review.ai_review_enabled}
            onClick={() => void handleQueueAiAnalysis()}
          >
            {aiAnalysisBusy ? 'Queueing...' : 'Ensure AI jobs are queued'}
          </button>
        </div>
      ) : null}

      {review.ai_analysis_status === 'failed' ? (
        <div className="inline-notice notice-error" role="alert">
          <AlertTriangle size={14} />
          <span>{review.ai_analysis_error || 'AI analysis failed. Check the local worker log and retry.'}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={aiAnalysisBusy || !review.ai_review_enabled}
            onClick={() => void handleQueueAiAnalysis()}
          >
            {aiAnalysisBusy ? 'Queueing...' : 'Retry AI analysis'}
          </button>
        </div>
      ) : null}

      {feedback ? (
        <div
          className={`inline-notice${feedback.kind === 'error' ? ' notice-error' : ' gc-notice-ok'}`}
          role={feedback.kind === 'error' ? 'alert' : 'status'}
        >
          {feedback.kind === 'error' ? <AlertTriangle size={14} /> : null}
          <span>{feedback.text}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => setFeedback(null)}>
            <X size={13} />
          </button>
        </div>
      ) : null}

      <div className="vr-studio-grid">
        <div className="vr-player-column">
          <Panel
            title={activeRecordingLink?.recording?.filename ?? 'Source Video'}
            meta={
              activeRecordingLink?.recording?.duration_seconds
                ? `Duration ${formatSeconds(activeRecordingLink.recording.duration_seconds)}`
                : 'Multi-video Review player'
            }
          >
            {review.recordings.length > 1 ? (
              <div className="vr-source-switcher" role="tablist" aria-label="Review source videos">
                {review.recordings.map((link) => {
                  const isActive = link.recording_id === activeRecordingLink?.recording_id
                  return (
                    <button
                      key={link.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`vr-source-chip${isActive ? ' active' : ''}`}
                      onClick={() => {
                        setActiveRecordingId(link.recording_id)
                        setMediaError('')
                      }}
                    >
                      <Film size={12} />
                      <span>{link.recording?.filename ?? `Recording #${link.recording_id}`}</span>
                    </button>
                  )
                })}
              </div>
            ) : null}

            <div className="vr-video-frame">
              {mediaRootsConfigured > 0 && mediaUrl && !mediaError ? (
                <video
                  ref={videoRef}
                  key={mediaUrl}
                  src={mediaUrl}
                  controls
                  preload="metadata"
                  onError={() =>
                    setMediaError(
                      'Could not stream video from the backend media endpoint. Check media roots or mock stream availability.',
                    )
                  }
                />
              ) : (
                <div className="vr-video-placeholder">
                  <Film size={24} />
                  <strong>
                    {activeRecordingLink?.recording?.filename ?? 'No source recording'}
                  </strong>
                  <span>
                    {mediaError ||
                      'Video streaming requires configured backend media storage roots. Proposed edits and revisions remain active.'}
                  </span>
                </div>
              )}
            </div>

            <div className="vr-mini-timeline">
              <div className="vr-mini-timeline-head tabular">
                <span>Proposed edit track ({timelineEdits.length} timed)</span>
                <span>00:00.0 – {formatSeconds(activeDuration)}</span>
              </div>
              <div className="vr-mini-timeline-track">
                {timelineEdits.map((edit) => {
                  const start = Math.max(0, edit.start_seconds ?? 0)
                  const end = Math.max(start + 1, edit.end_seconds ?? start + 5)
                  const leftPct = Math.min(98, (start / activeDuration) * 100)
                  const widthPct = Math.max(2, Math.min(100 - leftPct, ((end - start) / activeDuration) * 100))
                  return (
                    <button
                      key={edit.id}
                      type="button"
                      title={`${edit.title} (${formatSeconds(start)}–${formatSeconds(end)}) · ${PROPOSED_EDIT_APPROVAL_LABELS[edit.approval_status]}`}
                      className={`vr-track-bar status-${edit.approval_status}${selectedEditId === edit.id ? ' selected' : ''}`}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      onClick={() => {
                        setSelectedEditId(edit.id)
                        setInspectorTab('edits')
                        seekToTime(edit.start_seconds)
                      }}
                    />
                  )
                })}
              </div>
            </div>
          </Panel>
        </div>

        <Panel
          flush
          title={
            inspectorTab === 'edits'
              ? 'Proposed edits'
              : inspectorTab === 'ai'
                ? 'Instructions & AI'
                : inspectorTab === 'videos'
                  ? 'Source videos'
                  : 'Edit-plan revisions'
          }
          action={
            <SegmentedControl<ReviewInspectorTab>
              ariaLabel="Review workspace inspector"
              compact
              value={inspectorTab}
              onChange={setInspectorTab}
              options={[
                { value: 'edits', label: `Edits (${review.proposed_edit_count})` },
                { value: 'ai', label: 'AI / Brief' },
                { value: 'videos', label: `Videos (${review.recording_count})` },
                { value: 'revisions', label: `Revs (${revisions.length})` },
              ]}
            />
          }
        >
          {inspectorTab === 'edits' ? (
            <div className="vr-inspector-section">
              <div className="vr-approval-bar-wrap">
                <div className="progress-track">
                  <div
                    className="progress-fill tone-gamecut"
                    style={{ width: `${review.approval_progress_pct}%` }}
                  />
                </div>
                <div className="vr-approval-meta tabular">
                  <span>{review.approval_progress_pct}% individually approved</span>
                  <label className="vr-inline-toggle">
                    <input
                      type="checkbox"
                      checked={filterByActiveVideo}
                      onChange={(e) => setFilterByActiveVideo(e.target.checked)}
                    />
                    <span>Active video only</span>
                  </label>
                </div>
              </div>

              {visibleEdits.length ? (
                <div className="vr-proposed-list">
                  {visibleEdits.map((edit) => {
                    const rec = edit.recording_id ? recordingById.get(edit.recording_id) : null
                    const isBusy = editBusyId === edit.id
                    const approvalTone = getProposedEditApprovalTone(edit.approval_status)
                    return (
                      <div
                        key={edit.id}
                        className={`vr-proposed-card${selectedEditId === edit.id ? ' selected' : ''}`}
                      >
                        <div className="vr-proposed-head">
                          <button
                            type="button"
                            className="vr-proposed-title-btn"
                            onClick={() => {
                              setSelectedEditId(edit.id)
                              if (edit.recording_id && edit.recording_id !== activeRecordingId) {
                                setActiveRecordingId(edit.recording_id)
                              }
                              seekToTime(edit.start_seconds)
                            }}
                          >
                            <strong>{edit.title}</strong>
                            <span className="vr-proposed-meta tabular">
                              {PROPOSED_EDIT_ACTION_LABELS[edit.action]} ·{' '}
                              {PROPOSED_EDIT_SOURCE_LABELS[edit.source]}
                              {rec ? ` · ${rec.filename}` : ''}
                              {edit.start_seconds !== null
                                ? ` · ${formatSeconds(edit.start_seconds)}–${formatSeconds(edit.end_seconds)}`
                                : ''}
                            </span>
                          </button>
                          <span className={`vr-pill vr-pill-${approvalTone}`}>
                            {PROPOSED_EDIT_APPROVAL_LABELS[edit.approval_status]}
                          </span>
                        </div>
                        {edit.rationale ? <p className="vr-proposed-rationale">{edit.rationale}</p> : null}
                        {edit.alternative_group_key ? (
                          <div className="vr-alt-meta">
                            Alternative group: <code>{edit.alternative_group_key}</code>
                            {edit.is_selected_alternative ? ' (selected)' : ''}
                          </div>
                        ) : null}
                        <div className="vr-proposed-actions">
                          <button
                            type="button"
                            className={`btn btn-sm${edit.approval_status === 'approved' ? ' btn-primary' : ' btn-secondary'}`}
                            disabled={editsLocked || isBusy || edit.approval_status === 'approved'}
                            aria-label={`Approve ${edit.title}`}
                            onClick={() => void handleSetEditApproval(edit, 'approved')}
                          >
                            <Check size={12} /> Approve
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm${edit.approval_status === 'rejected' ? ' btn-danger' : ' btn-secondary'}`}
                            disabled={editsLocked || isBusy || edit.approval_status === 'rejected'}
                            aria-label={`Reject ${edit.title}`}
                            onClick={() => void handleSetEditApproval(edit, 'rejected')}
                          >
                            <X size={12} /> Reject
                          </button>
                          {edit.approval_status !== 'pending' ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={editsLocked || isBusy}
                              aria-label={`Reset ${edit.title} to pending`}
                              onClick={() => void handleSetEditApproval(edit, 'pending')}
                            >
                              <RotateCcw size={12} /> Reset
                            </button>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <EmptyState
                  title="No proposed edits yet"
                  description={
                    review.ai_analysis_status === 'queued'
                      ? 'AI analysis is queued. The embedded GameCut worker will process each source video while this API is running.'
                      : 'Add a manual proposed edit below to begin reviewing and approving changes.'
                  }
                />
              )}

              <div className="vr-add-edit-box">
                <span className="vr-subtle-label">Add manual proposed edit</span>
                <label className="form-field">
                  <span>Title</span>
                  <input
                    value={newEditTitle}
                    placeholder="e.g. Trim lobby wait time"
                    onChange={(e) => setNewEditTitle(e.target.value)}
                  />
                </label>
                <div className="form-grid">
                  <div className="form-field">
                    <span>Action</span>
                    <CustomSelect
                      id="vr-new-edit-action"
                      ariaLabel="Proposed edit action"
                      value={newEditAction}
                      onChange={(next) => setNewEditAction(next as ProposedEditAction)}
                      options={PROPOSED_EDIT_ACTION_OPTIONS}
                    />
                  </div>
                  <div className="form-field">
                    <span>Source video</span>
                    <CustomSelect
                      id="vr-new-edit-recording"
                      ariaLabel="Source video for edit"
                      value={newEditRecordingId}
                      onChange={setNewEditRecordingId}
                      options={review.recordings.map((l) => ({
                        value: String(l.recording_id),
                        label: l.recording?.filename ?? `Recording #${l.recording_id}`,
                      }))}
                    />
                  </div>
                </div>
                <div className="form-grid">
                  <label className="form-field">
                    <span>Start (sec, optional)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      value={newEditStart}
                      onChange={(e) => setNewEditStart(e.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    <span>End (sec, optional)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.1"
                      value={newEditEnd}
                      onChange={(e) => setNewEditEnd(e.target.value)}
                    />
                  </label>
                </div>
                <label className="form-field">
                  <span>Rationale (optional)</span>
                  <input
                    value={newEditRationale}
                    placeholder="Why should this edit be kept/removed?"
                    onChange={(e) => setNewEditRationale(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={editsLocked || addingEdit || !newEditTitle.trim()}
                  onClick={() => void handleAddManualEdit()}
                >
                  <Plus size={12} /> {addingEdit ? 'Adding...' : 'Add proposed edit (starts pending)'}
                </button>
              </div>
            </div>
          ) : null}

          {inspectorTab === 'ai' ? (
            <div className="vr-inspector-section">
              <div className="vr-ai-status-box">
                <div className="vr-ai-status-head">
                  <Sparkles size={14} />
                  <strong>Local AI Analysis Pipeline</strong>
                  <span className={`vr-pill vr-pill-${aiTone}`}>
                    {REVIEW_AI_STATUS_LABELS[review.ai_analysis_status]}
                  </span>
                </div>
                <p className="vr-note">
                  {review.ai_analysis_status === 'queued'
                    ? 'One background AI planning job is queued for each source video. The GameCut worker will process them automatically while this API is running. Suggestions are always pending until you approve them.'
                    : review.ai_analysis_status === 'running'
                      ? 'The embedded GameCut worker is analysing the source videos. You can continue reviewing footage; suggestions will appear when processing finishes.'
                      : review.ai_analysis_status === 'disabled'
                        ? 'AI Review is disabled. Enable it and save to queue local analysis.'
                        : review.ai_analysis_status === 'failed'
                          ? review.ai_analysis_error || 'AI analysis failed. Check that Ollama is running and AI_ENABLED=true in backend/.env, then retry.'
                          : 'AI analysis completed. Review the generated pending edits individually; none are approved automatically.'}
                </p>
              </div>

              <label className="vr-checkbox-card">
                <input
                  type="checkbox"
                  checked={aiEnabledDraft}
                  onChange={(e) => setAiEnabledDraft(e.target.checked)}
                />
                <div className="vr-checkbox-card-body">
                  <strong>Enable AI Review</strong>
                  <span>Queues this Review for local AI analysis without auto-approving edits.</span>
                </div>
              </label>

              <label className="form-field">
                <span>Editing instructions / context</span>
                <textarea
                  rows={5}
                  value={instructionsDraft}
                  placeholder="Natural-language editing context for manual reviewers and local AI analysis."
                  onChange={(e) => setInstructionsDraft(e.target.value)}
                />
              </label>

              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={savingMeta}
                  onClick={() => void handleSaveInstructions()}
                >
                  <Save size={12} /> {savingMeta ? 'Saving...' : 'Save brief & AI setting'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={deleting}
                  onClick={() => void handleDeleteReview()}
                >
                  <Trash2 size={12} /> {deleting ? 'Deleting...' : 'Delete Review'}
                </button>
              </div>
            </div>
          ) : null}

          {inspectorTab === 'videos' ? (
            <div className="vr-inspector-section">
              <div className="list-table">
                {review.recordings.map((link) => {
                  const isActive = link.recording_id === activeRecordingLink?.recording_id
                  return (
                    <button
                      key={link.id}
                      type="button"
                      className={`list-row list-row-clickable${isActive ? ' vr-row-active' : ''}`}
                      onClick={() => {
                        setActiveRecordingId(link.recording_id)
                        setMediaError('')
                      }}
                    >
                      <div className="list-row-main">
                        <span className="list-row-title">
                          {link.recording?.filename ?? `Recording #${link.recording_id}`}
                        </span>
                        <span className="list-row-meta tabular">
                          #{link.recording_id} ·{' '}
                          {link.recording?.duration_seconds
                            ? formatSeconds(link.recording.duration_seconds)
                            : 'Duration unknown'}{' '}
                          · {link.recording?.availability ?? 'unknown'}
                        </span>
                      </div>
                      <span className="row-meta-right">{isActive ? 'Active' : 'Play'}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}

          {inspectorTab === 'revisions' ? (
            <div className="vr-inspector-section">
              <div className="vr-rev-save-row">
                <input
                  value={revisionNote}
                  placeholder="Revision note (optional)"
                  onChange={(e) => setRevisionNote(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={savingRevision}
                  onClick={() => void handleSaveRevision()}
                >
                  <Save size={12} /> Snapshot
                </button>
              </div>

              {revisions.length ? (
                <div className="vr-rev-list">
                  {revisions.map((rev) => {
                    const isCurrent = rev.revision_number === review.current_revision_number
                    const planEdits = Array.isArray(rev.plan_json?.proposed_edits)
                      ? rev.plan_json.proposed_edits
                      : []
                    return (
                      <details key={rev.id} className="vr-meta-disclosure">
                        <summary className="tabular">
                          <span className="vr-rev-title-group">
                            <strong>Rev {rev.revision_number}</strong>
                            <span className={`vr-rev-badge ${isCurrent ? 'is-current' : 'is-historical'}`}>
                              {isCurrent ? 'Current' : 'Historical'}
                            </span>
                          </span>
                          {' · '}
                          {REVIEW_LIFECYCLE_LABELS[rev.lifecycle_status]} ·{' '}
                          <Clock size={11} className="inline-icon" />{' '}
                          {new Date(rev.created_at).toLocaleString()}
                          {rev.summary_note ? ` · ${rev.summary_note}` : ''}
                        </summary>
                        <div className="vr-disclosure-body">
                          <div className="vr-note tabular">
                            SHA: {rev.sha256.slice(0, 12)} · {planEdits.length}{' '}
                            {planEdits.length === 1 ? 'edit' : 'edits'} in snapshot
                          </div>
                          {rev.instructions_snapshot ? (
                            <p className="vr-note">Instructions: {rev.instructions_snapshot}</p>
                          ) : null}
                          <pre className="vr-json-box">
                            {JSON.stringify(rev.plan_json, null, 2)}
                          </pre>
                        </div>
                      </details>
                    )
                  })}
                </div>
              ) : (
                <EmptyState
                  title="No edit-plan revisions yet"
                  description="Click Snapshot to preserve an immutable revision of this Review's recordings, instructions, proposed edits, and approval states."
                />
              )}
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  )
}
