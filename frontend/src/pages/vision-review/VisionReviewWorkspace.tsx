import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, History, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel, SegmentedControl } from '../../components/ui/UiPrimitives'
import { ApiError } from '../../services/apiClient'
import { LIFECYCLE_LABELS, getLifecycleTone } from '../../services/productionApi'
import {
  DECISION_LABELS,
  DECISION_OPTIONS,
  REVIEW_STATUS_LABELS,
  REVIEW_STATUS_OPTIONS,
  SEGMENT_ACTION_OPTIONS,
  annotationFromState,
  annotationStateToSnapshot,
  buildCandidateEditPlan,
  cloneDraft,
  createBlankSegment,
  draftToSnapshot,
  editPlanSegmentsToAnnotationSegments,
  formatSeconds,
  fromDisplayTime,
  getRevisionAuthor,
  isReopenableStatus,
  parseConflictInfo,
  parseManualInstructions,
  revisionToSnapshot,
  roundSeconds,
  segmentsToEditPlanSegments,
  serializeSegmentsToManualInstructions,
  toBackendAnnotationSavePayload,
  toDisplayTime,
  validateAnnotationDraft,
} from '../../services/visionReviewAdapter'
import { visionReviewApi, type AdaptedVisionReviewState } from '../../services/visionReviewApi'
import type {
  BackendRecordingSummary,
  GameCutRecordingAvailability,
  Project,
  Recording,
} from '../../types/domain'
import type {
  CreateDeliverableInput,
  CreateReviewProjectInput,
  DeliverableType,
  ReviewDeliverable,
  ReviewProject,
} from '../../types/production'
import type {
  AnnotationDraft,
  BackendAnnotationStateResponse,
  BackendVisionReviewRevision,
  CandidateView,
  EditPlanCreationMode,
  EditPlanSegment,
  ManualInstructionParseIssue,
  RevisionConflictInfo,
  SegmentDecision,
  TimestampMode,
  VisionReviewDecision,
  VisionReviewDetail,
  VisionReviewStatus,
  VisionReviewSummary,
} from '../../types/visionReview'
import { ClipTimeline } from './ClipTimeline'
import { DeliverableModal } from './DeliverableModal'
import { EditPlanWorkflowTab } from './EditPlanPanel'
import { NewReviewModal } from './NewReviewModal'
import { ReviewDashboard } from './ReviewDashboard'
import { ReviewWorkspaceView } from './ReviewWorkspaceView'
import { RevisionComparisonPanel } from './RevisionComparisonPanel'

type InspectorTab = 'segments' | 'plan' | 'revisions'

const MANUAL_EXAMPLE = [
  'Keep 00:00–00:15 opening sequence',
  'Trim 00:15–00:22 transition pause',
  'Keep 00:22–00:40 main action',
].join('\n')

export function VisionReviewWorkspace({
  selectedReviewId,
  selectedCandidateId,
  selectedProjectId,
  selectedDeliverableId,
  recordings,
  reviewProjects,
  isMockMode,
  onAddDeliverable,
  onSelectTarget,
  onRecordingsChanged,
}: {
  selectedReviewId?: string
  selectedCandidateId?: string
  selectedProjectId?: string
  selectedDeliverableId?: string
  recordings: Recording[]
  projects?: Project[]
  reviewProjects: ReviewProject[]
  isMockMode: boolean
  pendingProjectsBackend: boolean
  onCreateProject: (input: CreateReviewProjectInput) => Promise<void>
  onAddDeliverable: (projectId: string, input: CreateDeliverableInput) => Promise<void>
  onToggleDeliverableDone: (projectId: string, deliverable: ReviewDeliverable) => Promise<void>
  onPrepareUpload: (project: ReviewProject, deliverable: ReviewDeliverable) => void
  onRecordingsChanged?: () => void
  onSelectTarget: (target: {
    reviewId?: string
    candidateId?: string
    projectId?: string
    deliverableId?: string
  }) => void
}) {
  const [state, setState] = useState<AdaptedVisionReviewState | null>(null)
  const [reviews, setReviews] = useState<VisionReviewSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [loadErrorStatus, setLoadErrorStatus] = useState<number | null>(null)

  const [libraryNotice, setLibraryNotice] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const [newReviewOpen, setNewReviewOpen] = useState(false)
  const [deliverableModalTarget, setDeliverableModalTarget] = useState<{
    project: ReviewProject
    type: DeliverableType
  } | null>(null)

  const [serverAnnotations, setServerAnnotations] = useState<
    Record<string, BackendAnnotationStateResponse>
  >({})
  const [annotationLoading, setAnnotationLoading] = useState(false)
  const [annotationError, setAnnotationError] = useState('')
  const [drafts, setDrafts] = useState<Record<string, AnnotationDraft>>({})
  const [labelInput, setLabelInput] = useState('')

  const [revisionsByCandidate, setRevisionsByCandidate] = useState<
    Record<string, BackendVisionReviewRevision[]>
  >({})
  const [revisionsLoading, setRevisionsLoading] = useState(false)
  const [selectedRevisionNumber, setSelectedRevisionNumber] = useState<number | null>(null)
  const [selectedRevisionDetail, setSelectedRevisionDetail] =
    useState<BackendVisionReviewRevision | null>(null)
  const [revisionDetailLoading, setRevisionDetailLoading] = useState(false)
  const [revisionError, setRevisionError] = useState('')
  const [revisionDetailError, setRevisionDetailError] = useState('')
  const [revisionCompareTarget, setRevisionCompareTarget] = useState<'saved' | 'draft'>('saved')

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
  const [timestampModeByCandidate, setTimestampModeByCandidate] = useState<
    Record<string, TimestampMode>
  >({})
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [reopening, setReopening] = useState(false)
  const [saveFeedback, setSaveFeedback] = useState<{
    kind: 'success' | 'error' | 'conflict'
    text: string
    conflict?: RevisionConflictInfo
  } | null>(null)

  const loadState = useCallback(async (clearAllDrafts = false) => {
    setLoading(true)
    setLoadError('')
    setLoadErrorStatus(null)
    try {
      const [reviewsResp, stateResp] = await Promise.all([
        visionReviewApi.listReviews({ limit: 200 }),
        visionReviewApi.getState().catch(() => null),
      ])
      setReviews(reviewsResp.items)
      if (stateResp) {
        setState(stateResp)
      } else {
        setState({
          candidates: [],
          recordings: [],
          status_counts: {},
          total_candidates: 0,
          media_roots_configured: 1,
        })
      }
      if (clearAllDrafts) {
        setDrafts({})
        setApprovalsByCandidate({})
      }
    } catch (err) {
      setReviews([])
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

  const availableRecordings: BackendRecordingSummary[] = useMemo(() => {
    const byId = new Map<number, BackendRecordingSummary>()
    for (const rec of state?.recordings ?? []) {
      byId.set(rec.id, rec)
    }
    const validAvailability: ReadonlySet<string> = new Set<GameCutRecordingAvailability>([
      'available',
      'missing',
      'offline',
      'archived',
      'pending_ingest',
    ])
    for (const rec of recordings) {
      if (!byId.has(rec.id)) {
        const availability: GameCutRecordingAvailability =
          rec.availability && validAvailability.has(rec.availability)
            ? (rec.availability as GameCutRecordingAvailability)
            : 'pending_ingest'
        byId.set(rec.id, {
          id: rec.id,
          game_id: rec.game_id ?? null,
          storage_volume_id: rec.storage_volume_id ?? null,
          filename: rec.filename,
          relative_path: rec.relative_path ?? rec.filename,
          duration_seconds: rec.duration_seconds ?? null,
          file_size_bytes: rec.file_size_bytes ?? null,
          availability,
          review_status: rec.review_status ?? 'unreviewed',
          file_verified: Boolean(rec.file_verified),
        })
      }
    }
    return Array.from(byId.values()).sort((a, b) => a.id - b.id)
  }, [state?.recordings, recordings])

  const handleReviewCreated = useCallback(
    async (created: VisionReviewDetail) => {
      setNewReviewOpen(false)
      setLibraryNotice({
        kind: 'success',
        text: created.ai_review_enabled
          ? `Created Review "${created.name}" and queued it for future local AI analysis.`
          : `Created Review "${created.name}" in manual review mode.`,
      })
      try {
        const refreshed = await visionReviewApi.listReviews({ limit: 200 })
        setReviews(refreshed.items)
      } catch {
        setReviews((prev) => [created, ...prev.filter((r) => r.id !== created.id)])
      }
      onSelectTarget({ reviewId: String(created.id) })
    },
    [onSelectTarget],
  )

  const activeProject = useMemo(
    () =>
      isMockMode && selectedProjectId
        ? reviewProjects.find((p) => p.id === selectedProjectId) ?? null
        : null,
    [isMockMode, reviewProjects, selectedProjectId],
  )

  const activeDeliverable = useMemo(
    () =>
      activeProject && selectedDeliverableId
        ? activeProject.deliverables.find((d) => d.id === selectedDeliverableId) ?? null
        : null,
    [activeProject, selectedDeliverableId],
  )

  const activeCandidate: CandidateView | null = useMemo(() => {
    if (!state || !selectedCandidateId) return null
    return state.candidates.find((c) => c.candidate_key === selectedCandidateId) ?? null
  }, [state, selectedCandidateId])

  const candidateKey = activeCandidate?.candidate_key ?? ''

  const loadCandidateDetails = useCallback(
    async (candidate: CandidateView, options: { discardDraft?: boolean; preserveNotice?: boolean } = {}) => {
      setAnnotationLoading(true)
      setRevisionsLoading(true)
      setAnnotationError('')
      setRevisionError('')
      try {
        const [annState, revisions] = await Promise.all([
          visionReviewApi.getAnnotationState(candidate.candidate_key),
          visionReviewApi.listRevisions(candidate.candidate_key),
        ])
        setServerAnnotations((prev) => ({ ...prev, [candidate.candidate_key]: annState }))
        setRevisionsByCandidate((prev) => ({ ...prev, [candidate.candidate_key]: revisions }))

        // Sync candidate summary sha256/revision/status from fresh annotation state
        setState((prev) => {
          if (!prev) return prev
          return {
            ...prev,
            candidates: prev.candidates.map((cand) =>
              cand.candidate_key === candidate.candidate_key
                ? {
                    ...cand,
                    current_sha256: annState.sha256,
                    current_revision_number: annState.revision_number,
                    review_status: annState.review_status,
                    decision: annState.decision,
                  }
                : cand,
            ),
          }
        })

        const storedMode: TimestampMode =
          annState.annotation?.timestamp_mode === 'clip' ? 'clip' : 'source'
        if (options.discardDraft) {
          setDrafts((prev) => {
            const next = { ...prev }
            delete next[candidate.candidate_key]
            return next
          })
          setTimestampModeByCandidate((prev) => ({ ...prev, [candidate.candidate_key]: storedMode }))
          setApprovalsByCandidate((prev) => ({ ...prev, [candidate.candidate_key]: null }))
        } else {
          setTimestampModeByCandidate((prev) =>
            prev[candidate.candidate_key] ? prev : { ...prev, [candidate.candidate_key]: storedMode },
          )
        }
        if (!options.preserveNotice) {
          setSaveFeedback(null)
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setAnnotationError(message)
        setRevisionError(message)
      } finally {
        setAnnotationLoading(false)
        setRevisionsLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    if (!activeCandidate) return
    setSelectedRevisionNumber(null)
    setSelectedRevisionDetail(null)
    setRevisionDetailError('')
    setSaveFeedback(null)
    setLabelInput('')
    void loadCandidateDetails(activeCandidate, { discardDraft: false, preserveNotice: false })
  }, [activeCandidate?.candidate_key, loadCandidateDetails])

  const activeServerAnnotation = candidateKey ? serverAnnotations[candidateKey] ?? null : null

  const activeDraft: AnnotationDraft | null = useMemo(() => {
    if (!activeCandidate) return null
    return drafts[activeCandidate.candidate_key] ?? annotationFromState(activeCandidate, activeServerAnnotation)
  }, [activeCandidate, drafts, activeServerAnnotation])

  const hasUnsavedDraft = Boolean(candidateKey && drafts[candidateKey])

  const timestampMode: TimestampMode = candidateKey
    ? timestampModeByCandidate[candidateKey] ?? activeDraft?.timestamp_mode ?? 'source'
    : 'source'

  useEffect(() => {
    if (!activeDraft) {
      setSelectedSegmentId(null)
      return
    }
    setSelectedSegmentId((prev) => {
      if (prev && activeDraft.segments.some((seg) => seg.segment_id === prev)) return prev
      return activeDraft.segments[0]?.segment_id ?? null
    })
  }, [candidateKey, activeDraft])

  const clearApproval = (key: string) => {
    setApprovalsByCandidate((prev) => ({ ...prev, [key]: null }))
  }

  const updateActiveDraft = (updater: (draft: AnnotationDraft) => AnnotationDraft) => {
    if (!activeCandidate || !activeDraft) return
    const next = updater(cloneDraft(activeDraft))
    setDrafts((prev) => ({ ...prev, [activeCandidate.candidate_key]: next }))
    clearApproval(activeCandidate.candidate_key)
    setSaveFeedback((prev) => (prev?.kind === 'conflict' ? prev : null))
  }

  const handleTimestampModeChange = (next: TimestampMode) => {
    if (!activeCandidate) return
    setTimestampModeByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: next }))
    if (hasUnsavedDraft && activeDraft) {
      updateActiveDraft((draft) => ({ ...draft, timestamp_mode: next }))
    }
  }

  const activeCreationMode: EditPlanCreationMode = candidateKey
    ? creationModeByCandidate[candidateKey] ?? 'modify_existing'
    : 'modify_existing'
  const activeAiInstructions = candidateKey ? aiInstructionsByCandidate[candidateKey] ?? '' : ''
  const activeModifyInstructions = candidateKey
    ? modifyInstructionsByCandidate[candidateKey] ?? ''
    : ''
  const activeManualInstructions = candidateKey
    ? manualInstructionsByCandidate[candidateKey] ?? ''
    : ''
  const activeManualIssues = candidateKey ? manualIssuesByCandidate[candidateKey] ?? [] : []
  const activeApprovedAt = candidateKey ? approvalsByCandidate[candidateKey] ?? null : null
  const activeRevisions = candidateKey ? revisionsByCandidate[candidateKey] ?? [] : []

  const existingPlanSegments = useMemo(
    () => (activeDraft ? segmentsToEditPlanSegments(activeDraft.segments) : []),
    [activeDraft],
  )

  const activeManualSegments = candidateKey
    ? manualSegmentsByCandidate[candidateKey] ?? existingPlanSegments
    : []

  const handleSetSegmentAction = (segmentId: string, action: SegmentDecision) => {
    updateActiveDraft((draft) => ({
      ...draft,
      segments: draft.segments.map((seg) =>
        seg.segment_id === segmentId ? { ...seg, action } : seg,
      ),
    }))
  }

  const handleSplitAtTime = (sourceSeconds: number) => {
    if (!activeCandidate || !activeDraft) return
    const target = activeDraft.segments.find(
      (seg) => sourceSeconds > seg.start_seconds + 0.25 && sourceSeconds < seg.end_seconds - 0.25,
    )
    if (!target) {
      setSaveFeedback({
        kind: 'error',
        text: 'Move the playhead inside a segment before splitting.',
      })
      return
    }
    const splitPoint = roundSeconds(sourceSeconds)
    const originalEnd = target.end_seconds
    updateActiveDraft((draft) => {
      const idx = draft.segments.findIndex((seg) => seg.segment_id === target.segment_id)
      if (idx === -1) return draft
      draft.segments[idx].end_seconds = splitPoint
      const secondHalf = createBlankSegment(activeCandidate, draft.segments, splitPoint, originalEnd)
      secondHalf.label = draft.segments[idx].label
      secondHalf.action = draft.segments[idx].action
      draft.segments.splice(idx + 1, 0, secondHalf)
      setSelectedSegmentId(secondHalf.segment_id)
      return draft
    })
  }

  const handleAddSegment = () => {
    if (!activeCandidate || !activeDraft) return
    updateActiveDraft((draft) => {
      const created = createBlankSegment(activeCandidate, draft.segments)
      draft.segments.push(created)
      setSelectedSegmentId(created.segment_id)
      return draft
    })
  }

  const handleRemoveSegment = (segmentId: string) => {
    updateActiveDraft((draft) => ({
      ...draft,
      segments: draft.segments.filter((seg) => seg.segment_id !== segmentId),
    }))
  }

  const handleAddLabel = () => {
    const trimmed = labelInput.trim()
    if (!trimmed || !activeDraft) return
    if (!activeDraft.labels.includes(trimmed)) {
      updateActiveDraft((draft) => ({ ...draft, labels: [...draft.labels, trimmed] }))
    }
    setLabelInput('')
  }

  const handleParseManualInstructions = () => {
    if (!activeCandidate) return
    const { segments, issues } = parseManualInstructions(
      activeManualInstructions,
      activeCandidate.clip_offset_seconds,
      timestampMode,
    )
    setManualIssuesByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: issues }))
    if (segments.length) {
      setManualSegmentsByCandidate((prev) => ({
        ...prev,
        [activeCandidate.candidate_key]: segments,
      }))
    }
    clearApproval(activeCandidate.candidate_key)
  }

  const handleLoadCurrentIntoManual = () => {
    if (!activeCandidate) return
    const text = serializeSegmentsToManualInstructions(
      existingPlanSegments,
      activeCandidate.clip_offset_seconds,
      timestampMode,
    )
    setManualInstructionsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: text }))
    setManualSegmentsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_key]: existingPlanSegments.map((seg, i) => ({
        ...seg,
        segment_id: `man-${String(i + 1).padStart(2, '0')}`,
      })),
    }))
    setManualIssuesByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: [] }))
    clearApproval(activeCandidate.candidate_key)
  }

  const handleUseManualExample = () => {
    if (!activeCandidate) return
    setManualInstructionsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_key]: MANUAL_EXAMPLE,
    }))
    setManualIssuesByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: [] }))
    clearApproval(activeCandidate.candidate_key)
  }

  const handleUpdateManualSegment = (index: number, patch: Partial<EditPlanSegment>) => {
    if (!activeCandidate) return
    const base = manualSegmentsByCandidate[activeCandidate.candidate_key] ?? existingPlanSegments
    const next = base.map((seg, i) => (i === index ? { ...seg, ...patch } : seg))
    setManualSegmentsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: next }))
    clearApproval(activeCandidate.candidate_key)
  }

  const handleAddManualSegment = () => {
    if (!activeCandidate) return
    const base = manualSegmentsByCandidate[activeCandidate.candidate_key] ?? existingPlanSegments
    const lastEnd = base[base.length - 1]?.source_end_seconds ?? activeCandidate.window_start_seconds
    const nextStart = lastEnd ?? 0
    const nextNum = base.length + 1
    const created: EditPlanSegment = {
      segment_id: `man-${String(nextNum).padStart(2, '0')}`,
      source_event_id: `manual-${String(nextNum).padStart(2, '0')}`,
      action: 'keep',
      label: 'manual segment',
      source_start_seconds: nextStart,
      source_end_seconds: roundSeconds(nextStart + 10),
      duration_seconds: 10,
      notes: '',
      order: nextNum,
    }
    setManualSegmentsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_key]: [...base, created],
    }))
    clearApproval(activeCandidate.candidate_key)
  }

  const handleRemoveManualSegment = (index: number) => {
    if (!activeCandidate) return
    const base = manualSegmentsByCandidate[activeCandidate.candidate_key] ?? existingPlanSegments
    const next = base.filter((_, i) => i !== index)
    setManualSegmentsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: next }))
    clearApproval(activeCandidate.candidate_key)
  }

  const currentExpectedSha =
    activeServerAnnotation?.sha256 ?? activeCandidate?.current_sha256 ?? null

  const saveDraft = async (overrideDraft?: AnnotationDraft) => {
    if (!activeCandidate) return
    const targetDraft = overrideDraft ?? activeDraft
    if (!targetDraft) return

    const errors = validateAnnotationDraft(activeCandidate, targetDraft)
    if (errors.length) {
      setSaveFeedback({ kind: 'error', text: errors.join(' ') })
      return
    }

    setSaving(true)
    setSaveFeedback(null)
    try {
      const payload = toBackendAnnotationSavePayload(
        activeCandidate,
        targetDraft,
        currentExpectedSha,
        timestampMode,
      )
      const result = await visionReviewApi.saveAnnotation(payload)

      const updatedAnnState: BackendAnnotationStateResponse = {
        candidate_key: result.candidate_key,
        recording_id: result.recording_id,
        revision_number: result.revision_number,
        sha256: result.sha256,
        review_status: result.review_status,
        decision: result.decision,
        annotation: result.annotation,
        annotation_rel_path: activeServerAnnotation?.annotation_rel_path ?? null,
        persisted: true,
      }

      setServerAnnotations((prev) => ({
        ...prev,
        [activeCandidate.candidate_key]: updatedAnnState,
      }))
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[activeCandidate.candidate_key]
        return next
      })
      setState((prev) => {
        if (!prev) return prev
        const nextCandidates = prev.candidates.map((cand) =>
          cand.candidate_key === activeCandidate.candidate_key
            ? {
                ...cand,
                review_status: result.review_status,
                decision: result.decision,
                current_revision_number: result.revision_number,
                current_sha256: result.sha256,
              }
            : cand,
        )
        const nextCounts: Record<string, number> = {}
        for (const cand of nextCandidates) {
          nextCounts[cand.review_status] = (nextCounts[cand.review_status] ?? 0) + 1
        }
        return { ...prev, candidates: nextCandidates, status_counts: nextCounts }
      })

      try {
        const revisions = await visionReviewApi.listRevisions(activeCandidate.candidate_key)
        setRevisionsByCandidate((prev) => ({
          ...prev,
          [activeCandidate.candidate_key]: revisions,
        }))
      } catch {
        // Non-blocking history refresh
      }

      setSaveFeedback({
        kind: 'success',
        text: `Saved revision ${result.revision_number} · SHA ${result.sha256.slice(0, 10)}${result.backup_rel_path ? ' · Previous version backed up' : ''}`,
      })
    } catch (err) {
      const conflict = parseConflictInfo(err)
      if (conflict) {
        // Critical: preserve the user's unsaved draft and never silently overwrite or discard.
        setSaveFeedback({
          kind: 'conflict',
          text: `${conflict.message} Your unsaved edits are preserved.`,
          conflict,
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

  const handleReopenCandidate = async () => {
    if (!activeCandidate) return
    setReopening(true)
    setSaveFeedback(null)
    try {
      const result = await visionReviewApi.reopenCandidate(activeCandidate.candidate_key, {
        expected_sha256: currentExpectedSha,
        summary_note: 'Reopened for re-review',
      })
      const updatedAnnState: BackendAnnotationStateResponse = {
        candidate_key: result.candidate_key,
        recording_id: result.recording_id,
        revision_number: result.revision_number,
        sha256: result.sha256,
        review_status: result.review_status,
        decision: result.decision,
        annotation: result.annotation,
        annotation_rel_path: activeServerAnnotation?.annotation_rel_path ?? null,
        persisted: true,
      }
      setServerAnnotations((prev) => ({
        ...prev,
        [activeCandidate.candidate_key]: updatedAnnState,
      }))
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[activeCandidate.candidate_key]
        return next
      })
      setState((prev) => {
        if (!prev) return prev
        const nextCandidates = prev.candidates.map((cand) =>
          cand.candidate_key === activeCandidate.candidate_key
            ? {
                ...cand,
                review_status: result.review_status,
                decision: result.decision,
                current_revision_number: result.revision_number,
                current_sha256: result.sha256,
              }
            : cand,
        )
        const nextCounts: Record<string, number> = {}
        for (const cand of nextCandidates) {
          nextCounts[cand.review_status] = (nextCounts[cand.review_status] ?? 0) + 1
        }
        return { ...prev, candidates: nextCandidates, status_counts: nextCounts }
      })
      const revisions = await visionReviewApi.listRevisions(activeCandidate.candidate_key)
      setRevisionsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: revisions }))
      setSaveFeedback({
        kind: 'success',
        text: `Reopened candidate as revision ${result.revision_number} (${REVIEW_STATUS_LABELS[result.review_status]}). Prior revisions preserved.`,
      })
    } catch (err) {
      const conflict = parseConflictInfo(err)
      if (conflict) {
        setSaveFeedback({
          kind: 'conflict',
          text: `${conflict.message} Reload latest state before reopening.`,
          conflict,
        })
      } else {
        setSaveFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      setReopening(false)
    }
  }

  const handleInspectRevision = async (revNumber: number) => {
    if (!activeCandidate) return
    setSelectedRevisionNumber(revNumber)
    setRevisionDetailLoading(true)
    setRevisionDetailError('')
    try {
      const detail = await visionReviewApi.getRevision(activeCandidate.candidate_key, revNumber)
      setSelectedRevisionDetail(detail)
    } catch (err) {
      setSelectedRevisionDetail(null)
      setRevisionDetailError(err instanceof Error ? err.message : String(err))
    } finally {
      setRevisionDetailLoading(false)
    }
  }

  const handleInspectLatestAfterConflict = async () => {
    if (!activeCandidate) return
    setInspectorTab('revisions')
    setRevisionError('')
    setRevisionsLoading(true)
    try {
      const revisions = await visionReviewApi.listRevisions(activeCandidate.candidate_key)
      setRevisionsByCandidate((prev) => ({ ...prev, [activeCandidate.candidate_key]: revisions }))
      if (revisions[0]) {
        await handleInspectRevision(revisions[0].revision_number)
      }
    } catch (err) {
      setRevisionError(err instanceof Error ? err.message : String(err))
    } finally {
      setRevisionsLoading(false)
    }
  }

  const validationErrors = useMemo(() => {
    if (!activeCandidate || !activeDraft) return []
    return validateAnnotationDraft(activeCandidate, activeDraft)
  }, [activeCandidate, activeDraft])

  const editPlan = useMemo(() => {
    if (!activeCandidate || !activeDraft) return null
    const segments = activeCreationMode === 'manual' ? activeManualSegments : existingPlanSegments
    const instructionsText =
      activeCreationMode === 'ai_generate'
        ? activeAiInstructions
        : activeCreationMode === 'modify_existing'
          ? activeModifyInstructions
          : ''
    return buildCandidateEditPlan({
      candidate: activeCandidate,
      segments,
      creationMode: activeCreationMode,
      timestampMode,
      manualInstructionsText: activeManualInstructions,
      instructionsText,
      sha256: currentExpectedSha,
      approvedAt: activeApprovedAt,
    })
  }, [
    activeCandidate,
    activeDraft,
    activeCreationMode,
    activeManualSegments,
    existingPlanSegments,
    activeAiInstructions,
    activeModifyInstructions,
    activeManualInstructions,
    timestampMode,
    currentExpectedSha,
    activeApprovedAt,
  ])

  const handleApproveCandidatePlan = async () => {
    if (!activeCandidate || !activeDraft) return
    const nextSegments =
      activeCreationMode === 'manual'
        ? editPlanSegmentsToAnnotationSegments(activeManualSegments)
        : activeDraft.segments
    const nextDraft: AnnotationDraft = {
      ...cloneDraft(activeDraft),
      review_status: 'approved',
      segments: nextSegments,
      summary_note: activeDraft.summary_note || 'Approved from edit plan workflow',
    }
    setDrafts((prev) => ({ ...prev, [activeCandidate.candidate_key]: nextDraft }))
    setApprovalsByCandidate((prev) => ({
      ...prev,
      [activeCandidate.candidate_key]: new Date().toISOString(),
    }))
    await saveDraft(nextDraft)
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
              ? 'Backend endpoint unavailable (404)'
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
                ? 'The connected backend did not serve /api/gamecut/vision-review/state. No mock data is substituted in real mode.'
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

  const numericReviewId = selectedReviewId ? Number(selectedReviewId) : Number.NaN
  if (selectedReviewId && Number.isInteger(numericReviewId) && numericReviewId > 0) {
    return (
      <ReviewWorkspaceView
        reviewId={numericReviewId}
        mediaRootsConfigured={state.media_roots_configured}
        isMockMode={isMockMode}
        onBack={() => onSelectTarget({})}
        onReviewChanged={() => {
          void visionReviewApi
            .listReviews({ limit: 200 })
            .then((resp) => setReviews(resp.items))
            .catch(() => {})
          onRecordingsChanged?.()
        }}
      />
    )
  }

  if (!activeCandidate || !activeDraft) {
    return (
      <>
        <ReviewDashboard
          reviews={reviews}
          legacyCandidates={state.candidates}
          mediaRootsConfigured={state.media_roots_configured}
          isMockMode={isMockMode}
          notice={libraryNotice}
          onDismissNotice={() => setLibraryNotice(null)}
          onNewReview={() => setNewReviewOpen(true)}
          onOpenReview={(reviewId) => onSelectTarget({ reviewId: String(reviewId) })}
          onOpenLegacyCandidate={(key) => {
            setSaveFeedback(null)
            onSelectTarget({ candidateId: key })
          }}
        />

        {newReviewOpen ? (
          <NewReviewModal
            recordings={availableRecordings.length ? availableRecordings : recordings}
            isMockMode={isMockMode}
            onClose={() => setNewReviewOpen(false)}
            onCreated={handleReviewCreated}
          />
        ) : null}

        {isMockMode && deliverableModalTarget ? (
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

  const offset = activeCandidate.clip_offset_seconds
  const selectedSegment =
    activeDraft.segments.find((seg) => seg.segment_id === selectedSegmentId) ??
    activeDraft.segments[0] ??
    null

  const canApprove =
    activeCreationMode === 'manual'
      ? activeManualSegments.every(
          (seg) =>
            seg.source_start_seconds !== null &&
            seg.source_end_seconds !== null &&
            seg.source_end_seconds >= seg.source_start_seconds,
        )
      : validationErrors.length === 0

  return (
    <div className="page-stack">
      <PageHeader
        title={activeDeliverable ? activeDeliverable.title : activeCandidate.title}
        meta={`${activeCandidate.candidate_key} · ${activeCandidate.recording_filename} · Rev ${activeCandidate.current_revision_number} · ${REVIEW_STATUS_LABELS[activeDraft.review_status]} · ${DECISION_LABELS[activeDraft.decision]}${hasUnsavedDraft ? ' · Unsaved draft' : ''}`}
        actions={
          <>
            {isReopenableStatus(activeCandidate.review_status) ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={reopening || saving}
                onClick={() => void handleReopenCandidate()}
              >
                <RotateCcw size={14} /> {reopening ? 'Reopening...' : 'Reopen'}
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary"
              aria-label="Open candidate revision history"
              onClick={() => setInspectorTab('revisions')}
            >
              <History size={14} /> History ({activeRevisions.length})
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onSelectTarget({})}
            >
              <ArrowLeft size={14} /> Reviews
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || annotationLoading}
              onClick={() => void saveDraft()}
            >
              <Save size={14} /> {saving ? 'Saving...' : 'Save review'}
            </button>
          </>
        }
      />

      {activeDeliverable && activeProject ? (
        <div className="gc-studio-context">
          <span className={`gc-format-tag${activeDeliverable.type === 'short' ? ' is-short' : ''}`}>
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
      ) : activeCandidate.project || activeCandidate.deliverable || activeCandidate.summary ? (
        <div className="gc-studio-context">
          {activeCandidate.project ? (
            <span className="gc-format-tag">{activeCandidate.project.name}</span>
          ) : null}
          {activeCandidate.deliverable ? (
            <span className="gc-format-tag">{activeCandidate.deliverable.title}</span>
          ) : null}
          {activeCandidate.summary ? (
            <span className="gc-studio-note">{activeCandidate.summary}</span>
          ) : null}
        </div>
      ) : null}

      {annotationError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>Could not load current annotation state: {annotationError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void loadCandidateDetails(activeCandidate, { discardDraft: false })}
          >
            Retry
          </button>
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
          <div>
            <span>{saveFeedback.text}</span>
            {saveFeedback.conflict ? (
              <span className="vr-conflict-meta">
                Expected SHA: {saveFeedback.conflict.expected_sha256?.slice(0, 10) ?? 'none'} ·
                Server SHA: {saveFeedback.conflict.current_sha256?.slice(0, 10) ?? 'none'}
                {saveFeedback.conflict.current_revision_number !== null
                  ? ` · Server Rev ${saveFeedback.conflict.current_revision_number}`
                  : ''}
              </span>
            ) : null}
          </div>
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
                className="btn btn-secondary btn-sm"
                onClick={() => void handleInspectLatestAfterConflict()}
              >
                Inspect latest
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() =>
                  void loadCandidateDetails(activeCandidate, { discardDraft: true })
                }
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
          segments={activeDraft.segments}
          selectedSegmentId={selectedSegment?.segment_id ?? null}
          timestampMode={timestampMode}
          mediaRootsConfigured={state.media_roots_configured}
          onTimestampModeChange={handleTimestampModeChange}
          onSelectSegment={setSelectedSegmentId}
          onSplitAtTime={handleSplitAtTime}
        />

        <Panel
          flush
          title={
            inspectorTab === 'segments'
              ? 'Segments & status'
              : inspectorTab === 'plan'
                ? 'Edit plan'
                : 'Revisions'
          }
          action={
            <SegmentedControl<InspectorTab>
              ariaLabel="Review inspector tabs"
              compact
              value={inspectorTab}
              onChange={setInspectorTab}
              options={[
                { value: 'segments', label: 'Segments' },
                { value: 'plan', label: 'Edit plan' },
                { value: 'revisions', label: `Revs (${activeRevisions.length})` },
              ]}
            />
          }
        >
          {inspectorTab === 'segments' ? (
            <div className="vr-inspector-section">
              <div className="form-grid">
                <div className="form-field">
                  <span>Review status</span>
                  <CustomSelect
                    id="vr-candidate-status"
                    ariaLabel="Candidate review status"
                    value={activeDraft.review_status}
                    onChange={(next) =>
                      updateActiveDraft((draft) => ({
                        ...draft,
                        review_status: next as VisionReviewStatus,
                      }))
                    }
                    options={REVIEW_STATUS_OPTIONS}
                  />
                </div>
                <div className="form-field">
                  <span>Decision</span>
                  <CustomSelect
                    id="vr-candidate-decision"
                    ariaLabel="Candidate decision"
                    value={activeDraft.decision}
                    onChange={(next) =>
                      updateActiveDraft((draft) => ({
                        ...draft,
                        decision: next as VisionReviewDecision,
                      }))
                    }
                    options={DECISION_OPTIONS}
                  />
                </div>
              </div>

              {activeDraft.segments.length ? (
                <div className="vr-seg-list">
                  {activeDraft.segments.map((seg) => {
                    const isSelected = seg.segment_id === selectedSegment?.segment_id
                    const startDisp =
                      timestampMode === 'clip'
                        ? Math.max(0, seg.start_seconds - offset)
                        : seg.start_seconds
                    const endDisp =
                      timestampMode === 'clip'
                        ? Math.max(0, seg.end_seconds - offset)
                        : seg.end_seconds

                    return (
                      <div
                        key={seg.segment_id}
                        className={`vr-seg-row${isSelected ? ' selected' : ''}${seg.action === 'remove' ? ' is-removed' : ''}`}
                      >
                        <button
                          type="button"
                          className="vr-seg-select"
                          onClick={() => setSelectedSegmentId(seg.segment_id)}
                        >
                          <span className="vr-seg-title">{seg.label || seg.segment_id}</span>
                          <span className="vr-seg-meta tabular">
                            {seg.segment_id} · {formatSeconds(startDisp)} – {formatSeconds(endDisp)}
                          </span>
                        </button>
                        <div className="vr-decision-group">
                          {SEGMENT_ACTION_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              className={`vr-dec-btn${seg.action === opt.value ? ` active-${opt.value}` : ''}`}
                              onClick={() => handleSetSegmentAction(seg.segment_id, opt.value)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <EmptyState
                  title="No segments yet"
                  description="Add a segment to record timestamped keep/trim/remove annotations."
                />
              )}

              <button
                type="button"
                className="btn btn-secondary btn-sm vr-add-seg-btn"
                onClick={handleAddSegment}
              >
                <Plus size={13} /> Add segment
              </button>

              {selectedSegment ? (
                <div className="vr-seg-editor">
                  <div className="vr-seg-editor-head">
                    <span>Edit {selectedSegment.segment_id}</span>
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label={`Remove ${selectedSegment.segment_id}`}
                      onClick={() => handleRemoveSegment(selectedSegment.segment_id)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>

                  <div className="form-grid">
                    <label className="form-field form-span-2">
                      <span>Label</span>
                      <input
                        type="text"
                        value={selectedSegment.label}
                        placeholder="e.g. boss_phase_2, intro_pause"
                        onChange={(event) =>
                          updateActiveDraft((draft) => {
                            const target = draft.segments.find(
                              (seg) => seg.segment_id === selectedSegment.segment_id,
                            )
                            if (target) target.label = event.target.value
                            return draft
                          })
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Start ({timestampMode === 'clip' ? 'clip' : 'source'} s)</span>
                      <input
                        type="number"
                        step="0.001"
                        value={toDisplayTime(selectedSegment.start_seconds, offset, timestampMode)}
                        onChange={(event) => {
                          const parsed = fromDisplayTime(event.target.value, offset, timestampMode)
                          updateActiveDraft((draft) => {
                            const target = draft.segments.find(
                              (seg) => seg.segment_id === selectedSegment.segment_id,
                            )
                            if (target) target.start_seconds = parsed
                            return draft
                          })
                        }}
                      />
                    </label>
                    <label className="form-field">
                      <span>End ({timestampMode === 'clip' ? 'clip' : 'source'} s)</span>
                      <input
                        type="number"
                        step="0.001"
                        value={toDisplayTime(selectedSegment.end_seconds, offset, timestampMode)}
                        onChange={(event) => {
                          const parsed = fromDisplayTime(event.target.value, offset, timestampMode)
                          updateActiveDraft((draft) => {
                            const target = draft.segments.find(
                              (seg) => seg.segment_id === selectedSegment.segment_id,
                            )
                            if (target) target.end_seconds = parsed
                            return draft
                          })
                        }}
                      />
                    </label>
                    <label className="form-field form-span-2">
                      <span>Segment note</span>
                      <textarea
                        rows={2}
                        value={selectedSegment.notes ?? ''}
                        onChange={(event) =>
                          updateActiveDraft((draft) => {
                            const target = draft.segments.find(
                              (seg) => seg.segment_id === selectedSegment.segment_id,
                            )
                            if (target) target.notes = event.target.value
                            return draft
                          })
                        }
                      />
                    </label>
                  </div>
                </div>
              ) : null}

              <details className="vr-meta-disclosure" open={Boolean(activeDraft.summary_note || activeDraft.notes || activeDraft.labels.length)}>
                <summary>Summary note, labels &amp; reviewer notes</summary>
                <div className="form-grid vr-disclosure-body">
                  <label className="form-field form-span-2">
                    <span>Revision summary note</span>
                    <input
                      type="text"
                      value={activeDraft.summary_note}
                      placeholder="Short note describing this save"
                      onChange={(event) =>
                        updateActiveDraft((draft) => ({
                          ...draft,
                          summary_note: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <div className="form-field form-span-2">
                    <span>Labels</span>
                    {activeDraft.labels.length ? (
                      <div className="vr-labels-row">
                        {activeDraft.labels.map((label) => (
                          <span key={label} className="vr-label-chip">
                            {label}
                            <button
                              type="button"
                              className="vr-label-chip-remove"
                              aria-label={`Remove label ${label}`}
                              onClick={() =>
                                updateActiveDraft((draft) => ({
                                  ...draft,
                                  labels: draft.labels.filter((item) => item !== label),
                                }))
                              }
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <div className="vr-label-input-row">
                      <input
                        type="text"
                        value={labelInput}
                        placeholder="Add label (e.g. combat)"
                        onChange={(event) => setLabelInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            handleAddLabel()
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={handleAddLabel}
                      >
                        Add
                      </button>
                    </div>
                  </div>
                  <label className="form-field form-span-2">
                    <span>Reviewer notes</span>
                    <textarea
                      rows={2}
                      value={activeDraft.notes}
                      onChange={(event) =>
                        updateActiveDraft((draft) => ({
                          ...draft,
                          notes: event.target.value,
                        }))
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
                  [activeCandidate.candidate_key]: next,
                }))
                clearApproval(activeCandidate.candidate_key)
              }}
              timestampMode={timestampMode}
              offsetSeconds={offset}
              existingSegments={existingPlanSegments}
              aiInstructions={activeAiInstructions}
              onAiInstructionsChange={(next) => {
                setAiInstructionsByCandidate((prev) => ({
                  ...prev,
                  [activeCandidate.candidate_key]: next,
                }))
                clearApproval(activeCandidate.candidate_key)
              }}
              modifyInstructions={activeModifyInstructions}
              onModifyInstructionsChange={(next) => {
                setModifyInstructionsByCandidate((prev) => ({
                  ...prev,
                  [activeCandidate.candidate_key]: next,
                }))
                clearApproval(activeCandidate.candidate_key)
              }}
              manualInstructions={activeManualInstructions}
              onManualInstructionsChange={(next) => {
                setManualInstructionsByCandidate((prev) => ({
                  ...prev,
                  [activeCandidate.candidate_key]: next,
                }))
                clearApproval(activeCandidate.candidate_key)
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
              saving={saving}
              onApprove={() => void handleApproveCandidatePlan()}
              onRevokeApproval={() => clearApproval(activeCandidate.candidate_key)}
            />
          ) : null}

          {inspectorTab === 'revisions' ? (
            <div className="vr-inspector-section">
              <div className="vr-manual-head">
                <span className="vr-subtle-label">
                  Immutable candidate revisions (SHA{' '}
                  {currentExpectedSha ? currentExpectedSha.slice(0, 10) : 'none'})
                </span>
                <button
                  type="button"
                  className="text-btn"
                  disabled={revisionsLoading}
                  onClick={() =>
                    void loadCandidateDetails(activeCandidate, {
                      discardDraft: false,
                      preserveNotice: true,
                    })
                  }
                >
                  Refresh
                </button>
              </div>

              {revisionError ? (
                <div className="inline-notice notice-error" role="alert">
                  <span>{revisionError}</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      void loadCandidateDetails(activeCandidate, {
                        discardDraft: false,
                        preserveNotice: true,
                      })
                    }
                  >
                    Retry
                  </button>
                </div>
              ) : null}

              {revisionsLoading ? (
                <p className="vr-note">Loading revision history...</p>
              ) : activeRevisions.length ? (
                <div className="vr-rev-list">
                  {activeRevisions.map((rev) => {
                    const author = getRevisionAuthor(rev.annotation_json)
                    const isCurrent =
                      rev.revision_number === activeCandidate.current_revision_number ||
                      (Boolean(currentExpectedSha) && rev.sha256 === currentExpectedSha)
                    return (
                      <button
                        key={rev.id}
                        type="button"
                        className={`vr-rev-row${selectedRevisionNumber === rev.revision_number ? ' selected' : ''}`}
                        onClick={() => {
                          setRevisionCompareTarget(
                            isCurrent && hasUnsavedDraft ? 'draft' : 'saved',
                          )
                          void handleInspectRevision(rev.revision_number)
                        }}
                      >
                        <div className="vr-rev-top">
                          <span className="vr-rev-title-group">
                            <strong>Rev {rev.revision_number}</strong>
                            <span
                              className={`vr-rev-badge ${isCurrent ? 'is-current' : 'is-historical'}`}
                            >
                              {isCurrent ? 'Current' : 'Historical'}
                            </span>
                          </span>
                          <span className={`vr-status-text vr-status-${rev.review_status}`}>
                            {REVIEW_STATUS_LABELS[rev.review_status]} ·{' '}
                            {DECISION_LABELS[rev.decision]}
                          </span>
                        </div>
                        <span className="vr-rev-meta tabular">
                          {new Date(rev.created_at).toLocaleString()} · {rev.timestamp_mode} · SHA{' '}
                          {rev.sha256.slice(0, 10)}
                          {rev.parent_sha256 ? ` · parent ${rev.parent_sha256.slice(0, 8)}` : ''}
                          {author ? ` · ${author}` : ''}
                        </span>
                        {rev.summary_note ? (
                          <span className="list-row-meta">{rev.summary_note}</span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              ) : !revisionError ? (
                <EmptyState
                  title="No saved revisions yet"
                  description="Save this candidate review to create Revision 1 with immutable SHA-256 history."
                />
              ) : null}

              {selectedRevisionNumber !== null ? (
                <div className="vr-seg-editor">
                  <div className="vr-seg-editor-head">
                    <span>Revision {selectedRevisionNumber}</span>
                    {selectedRevisionDetail ? (
                      <span className="vr-rev-meta">
                        SHA {selectedRevisionDetail.sha256.slice(0, 12)}
                      </span>
                    ) : null}
                  </div>
                  {revisionDetailLoading ? (
                    <p className="vr-note">Loading revision details...</p>
                  ) : revisionDetailError ? (
                    <div className="inline-notice notice-error" role="alert">
                      <span>Could not load Revision {selectedRevisionNumber}: {revisionDetailError}</span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleInspectRevision(selectedRevisionNumber)}
                      >
                        Retry
                      </button>
                    </div>
                  ) : selectedRevisionDetail ? (
                    (() => {
                      const isCurrentSelected =
                        selectedRevisionDetail.revision_number ===
                          activeCandidate.current_revision_number ||
                        (Boolean(currentExpectedSha) &&
                          selectedRevisionDetail.sha256 === currentExpectedSha)
                      const savedSnapshot = activeServerAnnotation
                        ? annotationStateToSnapshot(activeServerAnnotation, offset)
                        : null
                      const draftSnapshot = hasUnsavedDraft
                        ? draftToSnapshot(activeDraft)
                        : null
                      const compareOptions = [
                        ...(savedSnapshot && !isCurrentSelected
                          ? [
                              {
                                value: 'saved',
                                label:
                                  activeCandidate.current_revision_number > 0
                                    ? `vs Rev ${activeCandidate.current_revision_number}`
                                    : 'vs Saved',
                              },
                            ]
                          : []),
                        ...(draftSnapshot ? [{ value: 'draft', label: 'vs Draft' }] : []),
                      ]
                      const effectiveTarget =
                        compareOptions.some((o) => o.value === revisionCompareTarget)
                          ? revisionCompareTarget
                          : compareOptions[0]?.value ?? 'saved'
                      const targetSnapshot =
                        effectiveTarget === 'draft' && draftSnapshot
                          ? draftSnapshot
                          : isCurrentSelected
                            ? null
                            : savedSnapshot

                      return (
                        <RevisionComparisonPanel
                          key={`${selectedRevisionDetail.id}-${isCurrentSelected}`}
                          historical={revisionToSnapshot(selectedRevisionDetail, offset)}
                          current={targetSnapshot}
                          isCurrentRevision={isCurrentSelected}
                          rawJson={selectedRevisionDetail.annotation_json}
                          compareTargetOptions={compareOptions}
                          activeCompareTarget={effectiveTarget}
                          onCompareTargetChange={(next) =>
                            setRevisionCompareTarget(next === 'draft' ? 'draft' : 'saved')
                          }
                        />
                      )
                    })()
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </Panel>
      </div>
    </div>
  )
}
