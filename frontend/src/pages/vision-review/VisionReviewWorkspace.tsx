import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, Check, Plus, Save, Trash2 } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect, SearchableSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel, SegmentedControl } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import { LIFECYCLE_LABELS, getLifecycleTone } from '../../services/productionApi'
import {
  buildEditPlan,
  cloneAnnotation,
  createBlankEvent,
  formatSeconds,
  fromDisplayTime,
  parseManualInstructions,
  prepareSavePayload,
  segmentsFromAnnotation,
  serializeSegmentsToManualInstructions,
  toDisplayTime,
  validateAnnotationDraft,
  visionReviewApi,
} from '../../services/visionReviewApi'
import type { Recording } from '../../types/domain'
import type {
  CreateDeliverableInput,
  CreateReviewProjectInput,
  DeliverableType,
  ReviewDeliverable,
  ReviewProject,
} from '../../types/production'
import type {
  EditPlanCreationMode,
  EditPlanJson,
  EditPlanSegment,
  ManualInstructionParseIssue,
  ReviewStatus,
  SegmentDecision,
  TimestampMode,
  VisionAnnotation,
  VisionCandidate,
  VisionReviewStateResponse,
} from '../../types/visionReview'
import { ClipTimeline } from './ClipTimeline'
import { DeliverableModal } from './DeliverableModal'
import { EditPlanWorkflowTab } from './EditPlanPanel'
import { NewReviewModal } from './NewReviewModal'
import { RecordingLibrary } from './RecordingLibrary'

type InspectorTab = 'segments' | 'plan'

const MANUAL_EXAMPLE = [
  'Keep 00:00–05:12 opening sequence',
  'Trim 05:12–05:20 transition pause',
  'Keep 05:20–12:45 main encounter',
  'Remove 12:45–13:10 menu downtime',
].join('\n')

export function VisionReviewWorkspace({
  selectedCandidateId,
  selectedProjectId,
  selectedDeliverableId,
  recordings,
  reviewProjects,
  isMockMode,
  pendingProjectsBackend,
  onCreateProject,
  onAddDeliverable,
  onToggleDeliverableDone,
  onSaveRevision,
  onPrepareUpload,
  onSelectTarget,
}: {
  selectedCandidateId?: string
  selectedProjectId?: string
  selectedDeliverableId?: string
  recordings: Recording[]
  reviewProjects: ReviewProject[]
  isMockMode: boolean
  pendingProjectsBackend: boolean
  onCreateProject: (input: CreateReviewProjectInput) => Promise<void>
  onAddDeliverable: (projectId: string, input: CreateDeliverableInput) => Promise<void>
  onToggleDeliverableDone: (projectId: string, deliverable: ReviewDeliverable) => Promise<void>
  onSaveRevision: (
    projectId: string,
    deliverableId: string,
    input: { plan: EditPlanJson; source_annotation_sha256: string; summary_note?: string; approve: boolean },
  ) => Promise<void>
  onPrepareUpload: (project: ReviewProject, deliverable: ReviewDeliverable) => void
  onSelectTarget: (target: { candidateId?: string; projectId?: string; deliverableId?: string }) => void
}) {
  const [state, setState] = useState<VisionReviewStateResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [loadErrorStatus, setLoadErrorStatus] = useState<number | null>(null)

  const [newReviewOpen, setNewReviewOpen] = useState(false)
  const [deliverableModalTarget, setDeliverableModalTarget] = useState<{
    project: ReviewProject
    type: DeliverableType
  } | null>(null)

  const [drafts, setDrafts] = useState<Record<string, VisionAnnotation>>({})
  const [decisionsByCandidate, setDecisionsByCandidate] = useState<
    Record<string, Record<string, SegmentDecision>>
  >({})
  const [creationModeByCandidate, setCreationModeByCandidate] = useState<
    Record<string, EditPlanCreationMode>
  >({})
  const [aiInstructionsByCandidate, setAiInstructionsByCandidate] = useState<Record<string, string>>(
    {},
  )
  const [modifyInstructionsByCandidate, setModifyInstructionsByCandidate] = useState<
    Record<string, string>
  >({})
  const [manualInstructionsByCandidate, setManualInstructionsByCandidate] = useState<
    Record<string, string>
  >({})
  const [manualSegmentsByCandidate, setManualSegmentsByCandidate] = useState<
    Record<string, EditPlanSegment[]>
  >({})
  const [manualIssuesByCandidate, setManualIssuesByCandidate] = useState<
    Record<string, ManualInstructionParseIssue[]>
  >({})
  const [approvalsByCandidate, setApprovalsByCandidate] = useState<Record<string, string | null>>({})

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('segments')
  const [timestampMode, setTimestampMode] = useState<TimestampMode>('source')
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [saveFeedback, setSaveFeedback] = useState<{
    kind: 'success' | 'error' | 'conflict'
    text: string
  } | null>(null)

  const loadState = useCallback(async (discardDrafts = false) => {
    setLoading(true)
    setLoadError('')
    setLoadErrorStatus(null)
    try {
      const data = await visionReviewApi.getState()
      setState(data)
      if (discardDrafts) {
        setDrafts({})
        setApprovalsByCandidate({})
      }
      setSaveFeedback(null)
    } catch (err) {
      setState(null)
      setLoadErrorStatus(err instanceof ApiError ? err.status : null)
      setLoadError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadState(false)
  }, [loadState])

  const activeProject = useMemo(
    () => (selectedProjectId ? reviewProjects.find((p) => p.id === selectedProjectId) ?? null : null),
    [reviewProjects, selectedProjectId],
  )

  const activeDeliverable = useMemo(
    () =>
      activeProject && selectedDeliverableId
        ? activeProject.deliverables.find((d) => d.id === selectedDeliverableId) ?? null
        : null,
    [activeProject, selectedDeliverableId],
  )

  const activeCandidate: VisionCandidate | null = useMemo(() => {
    if (!state || !selectedCandidateId) return null
    return state.candidates.find((c) => c.candidate_id === selectedCandidateId) ?? null
  }, [state, selectedCandidateId])

  const activeAnnotation: VisionAnnotation | null = useMemo(() => {
    if (!activeCandidate) return null
    return drafts[activeCandidate.candidate_id] ?? activeCandidate.annotation
  }, [activeCandidate, drafts])

  useEffect(() => {
    if (!activeAnnotation) {
      setSelectedEventId(null)
      return
    }
    setSelectedEventId((prev) => {
      if (prev && activeAnnotation.events.some((ev) => ev.event_id === prev)) return prev
      return activeAnnotation.events[0]?.event_id ?? null
    })
  }, [activeCandidate?.candidate_id, activeAnnotation])

  const clearApproval = (candidateId: string) => {
    setApprovalsByCandidate((prev) => ({ ...prev, [candidateId]: null }))
  }

  const updateActiveDraft = (updater: (draft: VisionAnnotation) => VisionAnnotation) => {
    if (!activeCandidate || !activeAnnotation) return
    const next = updater(cloneAnnotation(activeAnnotation))
    setDrafts((prev) => ({ ...prev, [activeCandidate.candidate_id]: next }))
    clearApproval(activeCandidate.candidate_id)
    setSaveFeedback(null)
  }

  const candidateId = activeCandidate?.candidate_id ?? ''
  const activeDecisions = candidateId ? decisionsByCandidate[candidateId] ?? {} : {}
  const activeCreationMode: EditPlanCreationMode = candidateId
    ? creationModeByCandidate[candidateId] ?? 'modify_existing'
    : 'modify_existing'
  const activeAiInstructions = candidateId ? aiInstructionsByCandidate[candidateId] ?? '' : ''
  const activeModifyInstructions = candidateId
    ? modifyInstructionsByCandidate[candidateId] ?? ''
    : ''
  const activeManualInstructions = candidateId
    ? manualInstructionsByCandidate[candidateId] ?? ''
    : ''
  const activeManualIssues = candidateId ? manualIssuesByCandidate[candidateId] ?? [] : []
  const activeApprovedAt = candidateId ? approvalsByCandidate[candidateId] ?? null : null

  const existingSegments = useMemo(() => {
    if (!activeAnnotation) return []
    return segmentsFromAnnotation(activeAnnotation, activeDecisions)
  }, [activeAnnotation, activeDecisions])

  const activeManualSegments = candidateId
    ? manualSegmentsByCandidate[candidateId] ?? existingSegments
    : []

  const setSegmentDecision = (eventId: string, decision: SegmentDecision) => {
    if (!activeCandidate) return
    setDecisionsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_id]: {
        ...(prev[activeCandidate.candidate_id] ?? {}),
        [eventId]: decision,
      },
    }))
    clearApproval(activeCandidate.candidate_id)
  }

  const handleSplitAtTime = (sourceSeconds: number) => {
    if (!activeCandidate || !activeAnnotation) return
    const target = activeAnnotation.events.find((ev) => {
      const s = ev.source_relative_start_seconds
      const e = ev.source_relative_end_seconds
      return s !== null && e !== null && sourceSeconds > s + 0.25 && sourceSeconds < e - 0.25
    })
    if (!target || target.source_relative_end_seconds === null) {
      setSaveFeedback({
        kind: 'error',
        text: 'Move the playhead inside a segment before splitting.',
      })
      return
    }
    const splitPoint = Number(sourceSeconds.toFixed(3))
    const originalEnd = target.source_relative_end_seconds
    updateActiveDraft((draft) => {
      const idx = draft.events.findIndex((ev) => ev.event_id === target.event_id)
      if (idx === -1) return draft
      draft.events[idx].source_relative_end_seconds = splitPoint
      const secondHalf = createBlankEvent(
        activeCandidate.candidate_id,
        draft.events,
        splitPoint,
        originalEnd,
      )
      secondHalf.event_label = draft.events[idx].event_label
      draft.events.splice(idx + 1, 0, secondHalf)
      setSelectedEventId(secondHalf.event_id)
      return draft
    })
  }

  const handleAddSegment = () => {
    if (!activeCandidate || !activeAnnotation) return
    updateActiveDraft((draft) => {
      const created = createBlankEvent(activeCandidate.candidate_id, draft.events, null, null)
      draft.events.push(created)
      setSelectedEventId(created.event_id)
      return draft
    })
  }

  const handleRemoveSegment = (eventId: string) => {
    if (!activeAnnotation || activeAnnotation.events.length <= 1) return
    updateActiveDraft((draft) => {
      draft.events = draft.events.filter((ev) => ev.event_id !== eventId)
      return draft
    })
  }

  const handleParseManualInstructions = () => {
    if (!activeCandidate) return
    const { segments, issues } = parseManualInstructions(
      activeManualInstructions,
      activeCandidate.review_clip_offset_seconds,
      timestampMode,
    )
    setManualIssuesByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: issues }))
    if (segments.length) {
      setManualSegmentsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: segments }))
    }
    clearApproval(activeCandidate.candidate_id)
  }

  const handleLoadCurrentIntoManual = () => {
    if (!activeCandidate) return
    const text = serializeSegmentsToManualInstructions(
      existingSegments,
      activeCandidate.review_clip_offset_seconds,
      timestampMode,
    )
    setManualInstructionsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: text }))
    setManualSegmentsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_id]: existingSegments.map((seg, i) => ({
        ...seg,
        segment_id: `man-${String(i + 1).padStart(2, '0')}`,
      })),
    }))
    setManualIssuesByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: [] }))
    clearApproval(activeCandidate.candidate_id)
  }

  const handleUseManualExample = () => {
    if (!activeCandidate) return
    setManualInstructionsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_id]: MANUAL_EXAMPLE,
    }))
    setManualIssuesByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: [] }))
    clearApproval(activeCandidate.candidate_id)
  }

  const handleUpdateManualSegment = (index: number, patch: Partial<EditPlanSegment>) => {
    if (!activeCandidate) return
    const base = manualSegmentsByCandidate[activeCandidate.candidate_id] ?? existingSegments
    const next = base.map((seg, i) => (i === index ? { ...seg, ...patch } : seg))
    setManualSegmentsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: next }))
    clearApproval(activeCandidate.candidate_id)
  }

  const handleAddManualSegment = () => {
    if (!activeCandidate) return
    const base = manualSegmentsByCandidate[activeCandidate.candidate_id] ?? existingSegments
    const lastEnd =
      base[base.length - 1]?.source_end_seconds ?? activeCandidate.source_interval.start_seconds
    const nextStart = lastEnd ?? 0
    const nextNum = base.length + 1
    const created: EditPlanSegment = {
      segment_id: `man-${String(nextNum).padStart(2, '0')}`,
      source_event_id: `manual-${String(nextNum).padStart(2, '0')}`,
      action: 'keep',
      label: 'manual segment',
      source_start_seconds: nextStart,
      source_end_seconds: Number((nextStart + 10).toFixed(3)),
      duration_seconds: 10,
      notes: '',
      order: nextNum,
    }
    setManualSegmentsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_id]: [...base, created],
    }))
    clearApproval(activeCandidate.candidate_id)
  }

  const handleRemoveManualSegment = (index: number) => {
    if (!activeCandidate) return
    const base = manualSegmentsByCandidate[activeCandidate.candidate_id] ?? existingSegments
    const next = base.filter((_, i) => i !== index)
    setManualSegmentsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: next }))
    clearApproval(activeCandidate.candidate_id)
  }

  const handleSave = async () => {
    if (!state || !activeCandidate || !activeAnnotation) return
    const errors = validateAnnotationDraft(activeCandidate, activeAnnotation)
    if (errors.length) {
      setSaveFeedback({ kind: 'error', text: errors.join(' ') })
      return
    }
    setSaving(true)
    setSaveFeedback(null)
    try {
      const payload = prepareSavePayload(
        activeCandidate,
        activeAnnotation,
        state.sha256,
        timestampMode,
      )
      const result = await visionReviewApi.saveAnnotation(payload)
      setState((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          sha256: result.sha256,
          candidates: prev.candidates.map((cand) =>
            cand.candidate_id === activeCandidate.candidate_id
              ? { ...cand, annotation: result.candidate }
              : cand,
          ),
        }
      })
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[activeCandidate.candidate_id]
        return next
      })
      setSaveFeedback({
        kind: 'success',
        text: `Saved · Backup: ${result.backup_path}`,
      })
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setSaveFeedback({
          kind: 'conflict',
          text: `${err.message} Your in-page draft is preserved.`,
        })
      } else {
        setSaveFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      setSaving(false)
    }
  }

  const validationErrors = useMemo(() => {
    if (!activeCandidate || !activeAnnotation) return []
    return validateAnnotationDraft(activeCandidate, activeAnnotation)
  }, [activeCandidate, activeAnnotation])

  const editPlan = useMemo(() => {
    if (!state || !activeCandidate || !activeAnnotation) return null
    const segments = activeCreationMode === 'manual' ? activeManualSegments : existingSegments
    const instructionsText =
      activeCreationMode === 'ai_generate'
        ? activeAiInstructions
        : activeCreationMode === 'modify_existing'
          ? activeModifyInstructions
          : ''

    return buildEditPlan({
      candidate: activeCandidate,
      segments,
      creationMode: activeCreationMode,
      timestampMode,
      manualInstructionsText: activeManualInstructions,
      instructionsText,
      sha256: state.sha256,
      approvedAt: activeApprovedAt,
    })
  }, [
    state,
    activeCandidate,
    activeAnnotation,
    activeCreationMode,
    activeManualSegments,
    existingSegments,
    activeAiInstructions,
    activeModifyInstructions,
    activeManualInstructions,
    timestampMode,
    activeApprovedAt,
  ])

  const handleApprovePlan = async () => {
    if (!state || !activeCandidate || !editPlan) return
    const approvedAt = new Date().toISOString()
    setApprovalsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_id]: approvedAt }))
    if (activeProject && activeDeliverable) {
      try {
        await onSaveRevision(activeProject.id, activeDeliverable.id, {
          plan: { ...editPlan, approval_status: 'approved', approved_at: approvedAt },
          source_annotation_sha256: state.sha256,
          summary_note: `Approved ${editPlan.creation_mode} plan (${editPlan.summary.kept_segments} kept, ${editPlan.summary.trimmed_segments} trimmed, ${editPlan.summary.removed_segments} removed)`,
          approve: true,
        })
        setSaveFeedback({
          kind: 'success',
          text: `Approved and saved to Review History (Rev ${activeDeliverable.active_revision_number}).`,
        })
      } catch (err) {
        setSaveFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }

  if (loading) {
    return (
      <div className="page-stack">
        <PageHeader title="Vision Review" meta="Loading review workspace..." />
      </div>
    )
  }

  if (loadError) {
    const isNotImplemented = loadErrorStatus === 404
    return (
      <div className="page-stack">
        <PageHeader
          title="Vision Review"
          meta={
            isNotImplemented
              ? 'Backend endpoints not yet implemented'
              : 'Could not connect to GameCut Vision Review endpoints'
          }
          actions={
            <button type="button" className="btn btn-secondary" onClick={() => void loadState(false)}>
              Retry
            </button>
          }
        />
        <Panel>
          <EmptyState
            title={
              isNotImplemented
                ? 'Vision Review backend unavailable (404)'
                : 'Vision Review could not load'
            }
            description={
              isNotImplemented
                ? 'The connected GameCut backend has not implemented /api/vision-review/state yet. No mock data is substituted in real mode; the rest of DeveloperHub remains operational.'
                : loadError
            }
            action={
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void loadState(false)}
              >
                Retry connection
              </button>
            }
          />
        </Panel>
      </div>
    )
  }

  if (!state) return null

  if (!activeCandidate || !activeAnnotation) {
    return (
      <>
        <RecordingLibrary
          candidates={state.candidates}
          drafts={drafts}
          recordings={recordings}
          reviewProjects={reviewProjects}
          isMockMode={isMockMode}
          pendingProjectsBackend={pendingProjectsBackend}
          onNewReview={() => setNewReviewOpen(true)}
          onAddDeliverable={(project, type) => setDeliverableModalTarget({ project, type })}
          onToggleDeliverableDone={onToggleDeliverableDone}
          onOpenDeliverable={(project, deliverable) => {
            const candidateId =
              deliverable.primary_candidate_id ||
              state.candidates.find((c) => deliverable.source_recording_ids.includes(c.recording_id))
                ?.candidate_id ||
              state.candidates[0]?.candidate_id
            setSaveFeedback(null)
            onSelectTarget({ candidateId, projectId: project.id, deliverableId: deliverable.id })
          }}
          onPrepareUpload={onPrepareUpload}
          onSelectCandidate={(id) => {
            setSaveFeedback(null)
            onSelectTarget({ candidateId: id })
          }}
        />

        {newReviewOpen ? (
          <NewReviewModal
            recordings={recordings}
            isMockMode={isMockMode}
            backendUnavailable={pendingProjectsBackend}
            onClose={() => setNewReviewOpen(false)}
            onCreate={onCreateProject}
          />
        ) : null}

        {deliverableModalTarget ? (
          <DeliverableModal
            project={deliverableModalTarget.project}
            recordings={recordings}
            candidates={state.candidates}
            initialType={deliverableModalTarget.type}
            onClose={() => setDeliverableModalTarget(null)}
            onSave={(input) => onAddDeliverable(deliverableModalTarget.project.id, input)}
          />
        ) : null}
      </>
    )
  }

  const offset = activeCandidate.review_clip_offset_seconds
  const selectedEvent =
    activeAnnotation.events.find((ev) => ev.event_id === selectedEventId) ??
    activeAnnotation.events[0] ??
    null
  const labelOptions = [
    { value: '', label: 'Unconfirmed' },
    ...state.event_labels.map((label) => ({ value: label, label })),
  ]

  const canApprove =
    activeCreationMode === 'manual'
      ? activeManualSegments.every(
          (seg) =>
            seg.source_start_seconds !== null &&
            seg.source_end_seconds !== null &&
            seg.source_end_seconds > seg.source_start_seconds,
        )
      : validationErrors.length === 0

  return (
    <div className="page-stack">
      <PageHeader
        title={activeDeliverable ? activeDeliverable.title : activeCandidate.recording_filename}
        meta={
          activeDeliverable && activeProject
            ? `${activeProject.title} · ${activeDeliverable.type === 'short' ? '9:16 Short' : '16:9 Full'} · Rev ${activeDeliverable.active_revision_number} · ${activeCandidate.recording_filename}`
            : `${activeCandidate.candidate_id} · Status: ${activeAnnotation.annotation_status}`
        }
        actions={
          <>
            {activeDeliverable && activeProject ? (
              <button
                type="button"
                className={`btn btn-sm ${activeDeliverable.review_done ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => void onToggleDeliverableDone(activeProject.id, activeDeliverable)}
              >
                <Check size={13} /> {activeDeliverable.review_done ? 'Done' : 'Mark done'}
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onSelectTarget({})}
            >
              <ArrowLeft size={14} /> Library
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => void handleSave()}
            >
              <Save size={14} /> {saving ? 'Saving...' : 'Save review'}
            </button>
          </>
        }
      />

      {activeDeliverable && activeProject ? (
        <div className="gc-studio-context">
          <span
            className={`gc-format-tag${activeDeliverable.type === 'short' ? ' is-short' : ''}`}
          >
            {activeDeliverable.type === 'short' ? '9:16 Short' : '16:9 Full'}
          </span>
          <span className={`gc-lifecycle gc-lc-${getLifecycleTone(activeDeliverable.lifecycle)}`}>
            {LIFECYCLE_LABELS[activeDeliverable.lifecycle]}
          </span>
          <span className="gc-studio-note">
            {activeDeliverable.editing_instructions ||
              activeDeliverable.description ||
              activeProject.creative_direction ||
              'No creative notes provided yet.'}
          </span>
        </div>
      ) : null}

      {saveFeedback ? (
        <div
          className={`inline-notice${
            saveFeedback.kind === 'error' || saveFeedback.kind === 'conflict'
              ? ' notice-error'
              : ''
          }`}
          role={saveFeedback.kind === 'success' ? 'status' : 'alert'}
        >
          {saveFeedback.kind === 'conflict' ? <AlertTriangle size={14} /> : null}
          <span>{saveFeedback.text}</span>
          {saveFeedback.kind === 'conflict' ? (
            <div className="row-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSaveFeedback(null)}
              >
                Keep my edits
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => void loadState(true)}
              >
                Reload latest
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="vr-studio-grid">
        <ClipTimeline
          candidate={activeCandidate}
          events={activeAnnotation.events}
          decisions={activeDecisions}
          selectedEventId={selectedEvent?.event_id ?? null}
          timestampMode={timestampMode}
          onTimestampModeChange={setTimestampMode}
          onSelectEvent={setSelectedEventId}
          onSplitAtTime={handleSplitAtTime}
        />

        <Panel
          flush
          title={inspectorTab === 'segments' ? 'Segments' : 'Edit plan'}
          action={
            <SegmentedControl<InspectorTab>
              ariaLabel="Review inspector tabs"
              compact
              value={inspectorTab}
              onChange={setInspectorTab}
              options={[
                { value: 'segments', label: 'Segments' },
                { value: 'plan', label: 'Edit plan' },
              ]}
            />
          }
        >
          {inspectorTab === 'segments' ? (
            <div className="vr-inspector-section">
              <div className="vr-seg-list">
                {activeAnnotation.events.map((ev) => {
                  const decision: SegmentDecision = activeDecisions[ev.event_id] ?? 'keep'
                  const isSelected = ev.event_id === selectedEvent?.event_id
                  const startDisp =
                    ev.source_relative_start_seconds !== null && timestampMode === 'clip_local'
                      ? Math.max(0, ev.source_relative_start_seconds - offset)
                      : ev.source_relative_start_seconds
                  const endDisp =
                    ev.source_relative_end_seconds !== null && timestampMode === 'clip_local'
                      ? Math.max(0, ev.source_relative_end_seconds - offset)
                      : ev.source_relative_end_seconds

                  return (
                    <div
                      key={ev.event_id}
                      className={`vr-seg-row${isSelected ? ' selected' : ''}${decision === 'remove' ? ' is-removed' : ''}`}
                    >
                      <button
                        type="button"
                        className="vr-seg-select"
                        onClick={() => setSelectedEventId(ev.event_id)}
                      >
                        <span className="vr-seg-title">
                          {ev.event_label || ev.source_label || ev.event_id}
                        </span>
                        <span className="vr-seg-meta tabular">
                          {ev.event_id} · {formatSeconds(startDisp)} – {formatSeconds(endDisp)}
                        </span>
                      </button>
                      <div className="vr-decision-group">
                        <button
                          type="button"
                          className={`vr-dec-btn${decision === 'keep' ? ' active-keep' : ''}`}
                          onClick={() => setSegmentDecision(ev.event_id, 'keep')}
                        >
                          Keep
                        </button>
                        <button
                          type="button"
                          className={`vr-dec-btn${decision === 'trim' ? ' active-trim' : ''}`}
                          onClick={() => setSegmentDecision(ev.event_id, 'trim')}
                        >
                          Trim
                        </button>
                        <button
                          type="button"
                          className={`vr-dec-btn${decision === 'remove' ? ' active-remove' : ''}`}
                          onClick={() => setSegmentDecision(ev.event_id, 'remove')}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>

              <button
                type="button"
                className="btn btn-secondary btn-sm vr-add-seg-btn"
                onClick={handleAddSegment}
              >
                <Plus size={13} /> Add segment
              </button>

              {selectedEvent ? (
                <div className="vr-seg-editor">
                  <div className="vr-seg-editor-head">
                    <span>Edit {selectedEvent.event_id}</span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      disabled={activeAnnotation.events.length <= 1}
                      aria-label={`Remove ${selectedEvent.event_id}`}
                      onClick={() => handleRemoveSegment(selectedEvent.event_id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div className="form-grid">
                    <div className="form-field form-span-2">
                      <span>Label</span>
                      <SearchableSelect
                        id="vr-segment-label"
                        ariaLabel="Segment event label"
                        value={selectedEvent.event_label ?? ''}
                        onChange={(next) =>
                          updateActiveDraft((draft) => {
                            const target = draft.events.find(
                              (ev) => ev.event_id === selectedEvent.event_id,
                            )
                            if (target) target.event_label = next || null
                            return draft
                          })
                        }
                        options={labelOptions}
                        searchPlaceholder="Search labels..."
                      />
                    </div>
                    <label className="form-field">
                      <span>Start ({timestampMode === 'clip_local' ? 'clip' : 'source'} s)</span>
                      <input
                        type="number"
                        step="0.001"
                        value={toDisplayTime(
                          selectedEvent.source_relative_start_seconds,
                          offset,
                          timestampMode,
                        )}
                        onChange={(event) => {
                          const parsed = fromDisplayTime(event.target.value, offset, timestampMode)
                          updateActiveDraft((draft) => {
                            const target = draft.events.find(
                              (ev) => ev.event_id === selectedEvent.event_id,
                            )
                            if (target) target.source_relative_start_seconds = parsed
                            return draft
                          })
                        }}
                      />
                    </label>
                    <label className="form-field">
                      <span>End ({timestampMode === 'clip_local' ? 'clip' : 'source'} s)</span>
                      <input
                        type="number"
                        step="0.001"
                        value={toDisplayTime(
                          selectedEvent.source_relative_end_seconds,
                          offset,
                          timestampMode,
                        )}
                        onChange={(event) => {
                          const parsed = fromDisplayTime(event.target.value, offset, timestampMode)
                          updateActiveDraft((draft) => {
                            const target = draft.events.find(
                              (ev) => ev.event_id === selectedEvent.event_id,
                            )
                            if (target) target.source_relative_end_seconds = parsed
                            return draft
                          })
                        }}
                      />
                    </label>
                    <label className="form-field form-span-2">
                      <span>Segment note</span>
                      <textarea
                        rows={2}
                        value={selectedEvent.reviewer_notes}
                        onChange={(event) =>
                          updateActiveDraft((draft) => {
                            const target = draft.events.find(
                              (ev) => ev.event_id === selectedEvent.event_id,
                            )
                            if (target) target.reviewer_notes = event.target.value
                            return draft
                          })
                        }
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <EmptyState title="No segments" />
              )}

              <details className="vr-meta-disclosure">
                <summary>Review status &amp; candidate notes</summary>
                <div className="form-grid vr-disclosure-body">
                  <div className="form-field">
                    <span>Candidate status</span>
                    <CustomSelect
                      id="vr-candidate-status"
                      ariaLabel="Candidate review status"
                      value={activeAnnotation.annotation_status}
                      onChange={(next) =>
                        updateActiveDraft((draft) => {
                          draft.annotation_status = next as ReviewStatus
                          return draft
                        })
                      }
                      options={[
                        { value: 'provisional', label: 'Provisional' },
                        { value: 'reviewed', label: 'Reviewed' },
                        { value: 'verified', label: 'Verified' },
                      ]}
                    />
                  </div>
                  <label className="form-field">
                    <span>Confidence (0–1)</span>
                    <input
                      type="number"
                      min="0"
                      max="1"
                      step="0.01"
                      value={activeAnnotation.confidence ?? ''}
                      onChange={(event) =>
                        updateActiveDraft((draft) => {
                          draft.confidence =
                            event.target.value === '' ? null : Number(event.target.value)
                          return draft
                        })
                      }
                    />
                  </label>
                  <label className="form-field form-span-2">
                    <span>Reviewer notes</span>
                    <textarea
                      rows={2}
                      value={activeAnnotation.reviewer_notes}
                      onChange={(event) =>
                        updateActiveDraft((draft) => {
                          draft.reviewer_notes = event.target.value
                          return draft
                        })
                      }
                    />
                  </label>
                </div>
              </details>
            </div>
          ) : null}

          {inspectorTab === 'plan' && editPlan ? (
            <EditPlanWorkflowTab
              creationMode={activeCreationMode}
              onCreationModeChange={(next) => {
                setCreationModeByCandidate((prev) => ({
                  ...prev,
                  [activeCandidate.candidate_id]: next,
                }))
                clearApproval(activeCandidate.candidate_id)
              }}
              timestampMode={timestampMode}
              offsetSeconds={offset}
              existingSegments={existingSegments}
              aiInstructions={activeAiInstructions}
              onAiInstructionsChange={(next) => {
                setAiInstructionsByCandidate((prev) => ({
                  ...prev,
                  [activeCandidate.candidate_id]: next,
                }))
                clearApproval(activeCandidate.candidate_id)
              }}
              modifyInstructions={activeModifyInstructions}
              onModifyInstructionsChange={(next) => {
                setModifyInstructionsByCandidate((prev) => ({
                  ...prev,
                  [activeCandidate.candidate_id]: next,
                }))
                clearApproval(activeCandidate.candidate_id)
              }}
              manualInstructions={activeManualInstructions}
              onManualInstructionsChange={(next) => {
                setManualInstructionsByCandidate((prev) => ({
                  ...prev,
                  [activeCandidate.candidate_id]: next,
                }))
                clearApproval(activeCandidate.candidate_id)
              }}
              manualParseIssues={activeManualIssues}
              onParseManualInstructions={handleParseManualInstructions}
              onLoadCurrentIntoManual={handleLoadCurrentIntoManual}
              onUseManualExample={handleUseManualExample}
              manualSegments={activeManualSegments}
              onUpdateManualSegment={handleUpdateManualSegment}
              onAddManualSegment={handleAddManualSegment}
              onRemoveManualSegment={handleRemoveManualSegment}
              plan={editPlan}
              canApprove={canApprove}
              onApprove={() => void handleApprovePlan()}
              onRevokeApproval={() => clearApproval(activeCandidate.candidate_id)}
            />
          ) : null}
        </Panel>
      </div>
    </div>
  )
}
