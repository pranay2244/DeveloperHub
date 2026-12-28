import { ApiError } from './apiClient.ts'
import type { BackendRecordingSummary } from '../types/domain'
import type {
  AnnotationDraft,
  BackendAnnotationContractSaveRequest,
  BackendAnnotationSaveRequest,
  BackendAnnotationSegment,
  BackendAnnotationStateResponse,
  BackendVisionReviewCandidate,
  BackendVisionReviewCandidateCreate,
  CandidateCreateFormInput,
  CandidateView,
  EditPlanCreationMode,
  EditPlanJson,
  EditPlanSegment,
  ManualInstructionParseIssue,
  RevisionConflictInfo,
  SegmentDecision,
  TimestampMode,
  VisionReviewDecision,
  VisionReviewStatus,
} from '../types/visionReview'

const VISION_BASE_PATH = '/api/gamecut/vision-review'

export const REVIEW_STATUS_ORDER: VisionReviewStatus[] = [
  'pending',
  'in_review',
  'needs_revision',
  'approved',
  'rejected',
]

export const REVIEW_STATUS_LABELS: Record<VisionReviewStatus, string> = {
  pending: 'Pending',
  in_review: 'In review',
  approved: 'Approved',
  rejected: 'Rejected',
  needs_revision: 'Needs revision',
}

export const REVIEW_STATUS_OPTIONS: Array<{ value: VisionReviewStatus; label: string }> = [
  { value: 'pending', label: 'Pending' },
  { value: 'in_review', label: 'In review' },
  { value: 'approved', label: 'Approved' },
  { value: 'needs_revision', label: 'Needs revision' },
  { value: 'rejected', label: 'Rejected' },
]

export const DECISION_LABELS: Record<VisionReviewDecision, string> = {
  candidate: 'Candidate',
  keep: 'Keep',
  trim: 'Trim',
  remove: 'Remove',
}

export const DECISION_OPTIONS: Array<{ value: VisionReviewDecision; label: string }> = [
  { value: 'candidate', label: 'Candidate' },
  { value: 'keep', label: 'Keep' },
  { value: 'trim', label: 'Trim' },
  { value: 'remove', label: 'Remove' },
]

export const SEGMENT_ACTION_OPTIONS: Array<{ value: SegmentDecision; label: string }> = [
  { value: 'keep', label: 'Keep' },
  { value: 'trim', label: 'Trim' },
  { value: 'remove', label: 'Remove' },
]

export function getReviewStatusTone(
  status: VisionReviewStatus,
): 'warn' | 'info' | 'ok' | 'danger' | 'accent' {
  switch (status) {
    case 'pending':
      return 'warn'
    case 'in_review':
      return 'info'
    case 'approved':
      return 'ok'
    case 'rejected':
      return 'danger'
    case 'needs_revision':
      return 'accent'
  }
}

export function isReopenableStatus(status: VisionReviewStatus): boolean {
  return status === 'approved' || status === 'rejected' || status === 'needs_revision'
}

export function buildCandidateClipUrl(candidateKey: string): string {
  return `${VISION_BASE_PATH}/media/candidates/${encodeURIComponent(candidateKey)}/clip`
}

export function buildCandidateThumbnailUrl(candidateKey: string): string {
  return `${VISION_BASE_PATH}/media/candidates/${encodeURIComponent(candidateKey)}/thumbnail`
}

export function buildRecordingMediaUrl(recordingId: number): string {
  return `${VISION_BASE_PATH}/media/recordings/${recordingId}`
}

export const CANDIDATE_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/

export function isValidCandidateKey(candidateKey: string): boolean {
  const cleaned = candidateKey.trim()
  return Boolean(cleaned) && !cleaned.includes('..') && CANDIDATE_KEY_RE.test(cleaned)
}

export function suggestCandidateKey(existingKeys: Iterable<string>): string {
  const taken = new Set<string>()
  let highest = 0
  for (const raw of existingKeys) {
    const key = raw.trim()
    if (!key) continue
    taken.add(key)
    const match = key.match(/^C(\d+)$/i)
    if (match) {
      highest = Math.max(highest, Number(match[1]))
    }
  }
  let nextNum = highest + 1
  let candidate = `C${String(nextNum).padStart(3, '0')}`
  while (taken.has(candidate)) {
    nextNum += 1
    candidate = `C${String(nextNum).padStart(3, '0')}`
  }
  return candidate
}

function validateOptionalRelativePath(raw: string | null | undefined, label: string): string | null {
  const cleaned = normalizeNullableText(raw)
  if (!cleaned) return null
  if (cleaned.length > 1024) {
    return `${label} must be 1024 characters or fewer.`
  }
  if (
    cleaned.includes('\0') ||
    cleaned.includes('\\') ||
    cleaned.startsWith('/') ||
    cleaned.split('/').includes('..')
  ) {
    return `${label} must be a safe relative path without '..' or leading '/'.`
  }
  return null
}

function parseOptionalNonNegativeNumber(raw: number | string | null | undefined): {
  value: number | null
  invalid: boolean
} {
  if (raw === null || raw === undefined) return { value: null, invalid: false }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return { value: null, invalid: false }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 0) return { value: null, invalid: true }
    return { value: roundSeconds(parsed), invalid: false }
  }
  if (!Number.isFinite(raw) || raw < 0) return { value: null, invalid: true }
  return { value: roundSeconds(raw), invalid: false }
}

function parseOptionalPositiveInt(raw: number | string | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const num = typeof raw === 'string' ? Number(raw.trim()) : raw
  if (!Number.isInteger(num) || num < 1) return null
  return num
}

export function validateCandidateCreateInput(input: CandidateCreateFormInput): string[] {
  const errors: string[] = []
  const key = input.candidate_key.trim()
  if (!key) {
    errors.push('Candidate key is required.')
  } else if (!isValidCandidateKey(key)) {
    errors.push("Invalid candidate key. Use 1–80 alphanumeric, '.', '_', or '-' characters (no '..').")
  }

  const recordingId = parseOptionalPositiveInt(input.recording_id)
  if (recordingId === null) {
    errors.push('Please select an existing recording.')
  }

  const title = input.title.trim()
  if (!title) {
    errors.push('Title is required.')
  } else if (title.length > 200) {
    errors.push('Title must be 200 characters or fewer.')
  }

  const startParsed = parseOptionalNonNegativeNumber(input.source_start_seconds)
  const endParsed = parseOptionalNonNegativeNumber(input.source_end_seconds)
  if (startParsed.invalid) {
    errors.push('Start time must be a valid number greater than or equal to 0.')
  }
  if (endParsed.invalid) {
    errors.push('End time must be a valid number greater than or equal to 0.')
  }
  if (
    startParsed.value !== null &&
    endParsed.value !== null &&
    endParsed.value < startParsed.value
  ) {
    errors.push('End time must be greater than or equal to start time.')
  }

  const clipErr = validateOptionalRelativePath(input.review_clip_rel_path, 'Review clip path')
  if (clipErr) errors.push(clipErr)
  const thumbErr = validateOptionalRelativePath(input.thumbnail_rel_path, 'Thumbnail path')
  if (thumbErr) errors.push(thumbErr)

  return errors
}

export function toBackendCandidateCreatePayload(
  input: CandidateCreateFormInput,
): BackendVisionReviewCandidateCreate {
  const errors = validateCandidateCreateInput(input)
  if (errors.length > 0) {
    throw new Error(errors.join(' '))
  }
  const recordingId = parseOptionalPositiveInt(input.recording_id)!
  const projectId = parseOptionalPositiveInt(input.project_id)
  const deliverableId = parseOptionalPositiveInt(input.deliverable_id)
  const gameplayEventId = parseOptionalPositiveInt(input.gameplay_event_id)
  const start = parseOptionalNonNegativeNumber(input.source_start_seconds).value
  const end = parseOptionalNonNegativeNumber(input.source_end_seconds).value

  return {
    candidate_key: input.candidate_key.trim(),
    recording_id: recordingId,
    project_id: projectId,
    deliverable_id: deliverableId,
    gameplay_event_id: gameplayEventId,
    title: input.title.trim(),
    summary: normalizeNullableText(input.summary),
    review_status: input.review_status ?? 'pending',
    decision: input.decision ?? 'candidate',
    source_start_seconds: start,
    source_end_seconds: end,
    review_clip_rel_path: normalizeNullableText(input.review_clip_rel_path),
    thumbnail_rel_path: normalizeNullableText(input.thumbnail_rel_path),
  }
}

/**
 * Guard against exposing local filesystem paths (POSIX/Windows/file://) as browser URLs.
 */
export function isSafeMediaUrl(url: string | null | undefined): url is string {
  if (!url) return false
  if (url.startsWith(`${VISION_BASE_PATH}/media/`)) return true
  if (/^https?:\/\//i.test(url)) return true
  return false
}

/**
 * Derive clip-to-source offset honestly from backend fields:
 * - When a dedicated review clip exists (`review_clip_rel_path`), clip time 0 corresponds
 *   to `source_start_seconds ?? 0`.
 * - Otherwise the backend falls back to streaming the full recording, so offset is 0.
 */
export function getCandidateClipOffsetSeconds(candidate: BackendVisionReviewCandidate): number {
  if (!candidate.review_clip_rel_path) return 0
  return candidate.source_start_seconds !== null && Number.isFinite(candidate.source_start_seconds)
    ? Math.max(0, candidate.source_start_seconds)
    : 0
}

export function adaptCandidate(
  backend: BackendVisionReviewCandidate,
  recordingFallback?: BackendRecordingSummary | null,
): CandidateView {
  const recording = backend.recording ?? recordingFallback ?? null
  const recordingFilename = recording?.filename ?? `Recording #${backend.recording_id}`
  const hasDedicatedClip = Boolean(backend.review_clip_rel_path)
  const clipOffset = getCandidateClipOffsetSeconds(backend)
  const windowStart =
    backend.source_start_seconds !== null && Number.isFinite(backend.source_start_seconds)
      ? Math.max(0, backend.source_start_seconds)
      : 0
  const windowEnd =
    backend.source_end_seconds !== null && Number.isFinite(backend.source_end_seconds)
      ? Math.max(windowStart, backend.source_end_seconds)
      : recording?.duration_seconds !== null &&
          recording?.duration_seconds !== undefined &&
          Number.isFinite(recording.duration_seconds)
        ? Math.max(windowStart, recording.duration_seconds)
        : null
  const windowDuration =
    windowEnd !== null ? Number(Math.max(0, windowEnd - windowStart).toFixed(3)) : null

  return {
    ...backend,
    recording,
    recording_filename: recordingFilename,
    clip_url: buildCandidateClipUrl(backend.candidate_key),
    thumbnail_url: backend.thumbnail_rel_path
      ? buildCandidateThumbnailUrl(backend.candidate_key)
      : null,
    recording_media_url: buildRecordingMediaUrl(backend.recording_id),
    clip_offset_seconds: clipOffset,
    has_dedicated_clip: hasDedicatedClip,
    window_start_seconds: windowStart,
    window_end_seconds: windowEnd,
    window_duration_seconds: windowDuration,
  }
}

export function roundSeconds(value: number): number {
  const rounded = Number(value.toFixed(3))
  return Object.is(rounded, -0) ? 0 : rounded
}

export function convertTimestamp(
  value: number,
  offsetSeconds: number,
  fromMode: TimestampMode,
  toMode: TimestampMode,
): number {
  if (fromMode === toMode) return roundSeconds(value)
  if (fromMode === 'clip' && toMode === 'source') {
    return roundSeconds(value + offsetSeconds)
  }
  return roundSeconds(Math.max(0, value - offsetSeconds))
}

export function toDisplayTime(
  sourceValue: number | null,
  offsetSeconds: number,
  mode: TimestampMode,
): string {
  if (sourceValue === null || !Number.isFinite(sourceValue)) return ''
  const converted = mode === 'clip' ? Math.max(0, sourceValue - offsetSeconds) : sourceValue
  return roundSeconds(converted).toString()
}

export function fromDisplayTime(
  rawValue: string,
  offsetSeconds: number,
  mode: TimestampMode,
): number {
  const trimmed = rawValue.trim()
  if (!trimmed) return Number.NaN
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return Number.NaN
  return roundSeconds(mode === 'clip' ? num + offsetSeconds : num)
}

export function normalizeNullableText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export function normalizeLabels(raw: string[] | string | null | undefined): string[] {
  const source = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of source) {
    const trimmed = String(item).trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

export function cloneDraft(draft: AnnotationDraft): AnnotationDraft {
  return {
    ...draft,
    labels: [...draft.labels],
    segments: draft.segments.map((seg) => ({ ...seg })),
  }
}

function normalizeSegment(
  raw: Partial<BackendAnnotationSegment> & { segment_id?: string },
  index: number,
  offsetSeconds: number,
  storedMode: TimestampMode,
): BackendAnnotationSegment {
  const rawStart = Number(raw.start_seconds ?? 0)
  const rawEnd = Number(raw.end_seconds ?? rawStart)
  const start = Number.isFinite(rawStart)
    ? convertTimestamp(Math.max(0, rawStart), offsetSeconds, storedMode, 'source')
    : 0
  const end = Number.isFinite(rawEnd)
    ? Math.max(start, convertTimestamp(Math.max(0, rawEnd), offsetSeconds, storedMode, 'source'))
    : start
  const action: SegmentDecision =
    raw.action === 'trim' || raw.action === 'remove' ? raw.action : 'keep'

  return {
    segment_id:
      typeof raw.segment_id === 'string' && raw.segment_id.trim()
        ? raw.segment_id.trim()
        : `seg-${String(index + 1).padStart(2, '0')}`,
    action,
    label: typeof raw.label === 'string' ? raw.label : '',
    start_seconds: start,
    end_seconds: end,
    notes: typeof raw.notes === 'string' ? raw.notes : null,
  }
}

/**
 * Convert backend annotation state into an editable draft with segment coordinates
 * normalized to `source` time so the timeline scrubber remains consistent regardless
 * of whether the saved document used `source` or `clip` timestamps.
 */
export function annotationFromState(
  candidate: CandidateView,
  state: BackendAnnotationStateResponse | null,
): AnnotationDraft {
  const doc = state?.annotation ?? null
  const storedMode: TimestampMode = doc?.timestamp_mode === 'clip' ? 'clip' : 'source'
  const offset = candidate.clip_offset_seconds
  const rawSegments = Array.isArray(doc?.segments) ? doc.segments : []

  const segments = rawSegments.map((seg, idx) => normalizeSegment(seg, idx, offset, storedMode))

  return {
    candidate_key: candidate.candidate_key,
    review_status: state?.review_status ?? doc?.review_status ?? candidate.review_status,
    decision: state?.decision ?? doc?.decision ?? candidate.decision,
    timestamp_mode: storedMode,
    summary_note: typeof doc?.summary_note === 'string' ? doc.summary_note : '',
    notes: typeof doc?.notes === 'string' ? doc.notes : '',
    labels: normalizeLabels(doc?.labels),
    segments,
  }
}

export function nextSegmentId(candidateKey: string, segments: BackendAnnotationSegment[]): string {
  const prefix = `${candidateKey}-S`
  const max = segments.reduce((highest, seg) => {
    const match = seg.segment_id.match(/-S(\d+)$/)
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0)
  return `${prefix}${String(max + 1).padStart(2, '0')}`
}

export function createBlankSegment(
  candidate: CandidateView,
  existing: BackendAnnotationSegment[],
  startSeconds?: number,
  endSeconds?: number,
): BackendAnnotationSegment {
  const lastEnd = existing.length ? existing[existing.length - 1].end_seconds : candidate.window_start_seconds
  const start = roundSeconds(
    startSeconds !== undefined && Number.isFinite(startSeconds) ? Math.max(0, startSeconds) : Math.max(0, lastEnd),
  )
  const fallbackEnd =
    candidate.window_end_seconds !== null && candidate.window_end_seconds > start
      ? Math.min(candidate.window_end_seconds, start + 10)
      : start + 10
  const end = roundSeconds(
    endSeconds !== undefined && Number.isFinite(endSeconds)
      ? Math.max(start, endSeconds)
      : fallbackEnd,
  )
  return {
    segment_id: nextSegmentId(candidate.candidate_key, existing),
    action: 'keep',
    label: '',
    start_seconds: start,
    end_seconds: end,
    notes: null,
  }
}

export function validateAnnotationDraft(
  candidate: CandidateView,
  draft: AnnotationDraft,
): string[] {
  const errors: string[] = []
  const seenIds = new Set<string>()
  const minStart = candidate.window_start_seconds
  const maxEnd = candidate.window_end_seconds

  for (const seg of draft.segments) {
    const id = seg.segment_id.trim()
    if (!id) {
      errors.push('Every segment requires a non-empty segment_id.')
      continue
    }
    if (seenIds.has(id)) {
      errors.push(`Duplicate segment ID: ${id}.`)
    }
    seenIds.add(id)

    if (!Number.isFinite(seg.start_seconds) || !Number.isFinite(seg.end_seconds)) {
      errors.push(`${id}: start and end timestamps must be valid numbers.`)
      continue
    }
    if (seg.start_seconds < 0 || seg.end_seconds < 0) {
      errors.push(`${id}: timestamps cannot be negative.`)
      continue
    }
    if (seg.end_seconds < seg.start_seconds) {
      errors.push(`${id}: end_seconds must be greater than or equal to start_seconds.`)
      continue
    }
    if (candidate.has_dedicated_clip && seg.start_seconds < minStart - 0.001) {
      errors.push(`${id}: start (${seg.start_seconds}s) precedes clip start (${minStart}s).`)
    }
    if (maxEnd !== null && candidate.source_end_seconds !== null && seg.end_seconds > maxEnd + 0.001) {
      errors.push(`${id}: end (${seg.end_seconds}s) exceeds candidate end (${maxEnd}s).`)
    }
  }

  return errors
}

export function toBackendSaveFields(
  candidate: CandidateView,
  draft: AnnotationDraft,
  expectedSha256: string | null,
  timestampMode: TimestampMode,
): BackendAnnotationSaveRequest {
  const offset = candidate.clip_offset_seconds
  const segments: BackendAnnotationSegment[] = draft.segments.map((seg) => {
    const start = convertTimestamp(seg.start_seconds, offset, 'source', timestampMode)
    const end = Math.max(
      start,
      convertTimestamp(seg.end_seconds, offset, 'source', timestampMode),
    )
    return {
      segment_id: seg.segment_id.trim(),
      action: seg.action,
      label: seg.label.trim().slice(0, 200),
      start_seconds: start,
      end_seconds: end,
      notes: normalizeNullableText(seg.notes),
    }
  })

  return {
    expected_sha256: expectedSha256,
    review_status: draft.review_status,
    decision: draft.decision,
    timestamp_mode: timestampMode,
    summary_note: normalizeNullableText(draft.summary_note),
    notes: normalizeNullableText(draft.notes),
    labels: normalizeLabels(draft.labels),
    segments,
  }
}

export function toBackendAnnotationSavePayload(
  candidate: CandidateView,
  draft: AnnotationDraft,
  expectedSha256: string | null,
  timestampMode: TimestampMode,
): BackendAnnotationContractSaveRequest {
  return {
    candidate_key: candidate.candidate_key,
    ...toBackendSaveFields(candidate, draft, expectedSha256, timestampMode),
  }
}

export function parseConflictInfo(error: unknown): RevisionConflictInfo | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const data = error.data ?? {}
  return {
    message: error.message,
    current_sha256: typeof data.current_sha256 === 'string' ? data.current_sha256 : null,
    current_revision_number:
      typeof data.current_revision_number === 'number' ? data.current_revision_number : null,
    expected_sha256: typeof data.expected_sha256 === 'string' ? data.expected_sha256 : null,
  }
}

export function formatSeconds(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const clamped = Math.max(0, value)
  const totalTenths = Math.round(clamped * 10)
  const wholeSeconds = Math.floor(totalTenths / 10)
  const tenths = totalTenths % 10
  const hours = Math.floor(wholeSeconds / 3600)
  const mins = Math.floor((wholeSeconds % 3600) / 60)
  const secs = wholeSeconds % 60
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`
}

export function formatClock(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return ''
  const clamped = Math.max(0, value)
  const whole = Math.floor(clamped)
  const hours = Math.floor(whole / 3600)
  const mins = Math.floor((whole % 3600) / 60)
  const secs = whole % 60
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function parseClockToSeconds(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed)
    return Number.isFinite(val) ? val : null
  }
  const parts = trimmed.split(':').map((p) => p.trim())
  if (parts.length < 2 || parts.length > 3) return null
  const nums = parts.map((p) => Number(p))
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null
  if (parts.length === 2) {
    return nums[0] * 60 + nums[1]
  }
  return nums[0] * 3600 + nums[1] * 60 + nums[2]
}

export function parseManualInstructions(
  text: string,
  offsetSeconds: number,
  timestampMode: TimestampMode,
): { segments: EditPlanSegment[]; issues: ManualInstructionParseIssue[] } {
  const lines = text.split(/\r?\n/)
  const segments: EditPlanSegment[] = []
  const issues: ManualInstructionParseIssue[] = []
  const linePattern =
    /^(keep|trim|remove|cut|drop)\s+([0-9:.]+)\s*(?:[-–—]|to)\s*([0-9:.]+)(?:\s+(.*))?$/i

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    const match = trimmed.match(linePattern)
    if (!match) {
      issues.push({
        lineNumber: idx + 1,
        rawLine: trimmed,
        message: 'Expected format: Keep|Trim|Remove MM:SS–MM:SS [optional note]',
      })
      return
    }

    const rawAction = match[1].toLowerCase()
    const action: SegmentDecision =
      rawAction === 'keep' ? 'keep' : rawAction === 'trim' ? 'trim' : 'remove'
    const parsedStart = parseClockToSeconds(match[2])
    const parsedEnd = parseClockToSeconds(match[3])
    if (parsedStart === null || parsedEnd === null || parsedEnd <= parsedStart) {
      issues.push({
        lineNumber: idx + 1,
        rawLine: trimmed,
        message: 'End timestamp must be greater than start timestamp.',
      })
      return
    }

    const sourceStart = convertTimestamp(parsedStart, offsetSeconds, timestampMode, 'source')
    const sourceEnd = convertTimestamp(parsedEnd, offsetSeconds, timestampMode, 'source')
    const note = (match[4] ?? '').trim()
    const segNum = segments.length + 1

    segments.push({
      segment_id: `man-${String(segNum).padStart(2, '0')}`,
      source_event_id: `manual-${String(segNum).padStart(2, '0')}`,
      action,
      label: note || action,
      source_start_seconds: sourceStart,
      source_end_seconds: sourceEnd,
      duration_seconds: roundSeconds(sourceEnd - sourceStart),
      notes: note,
      order: segNum,
    })
  })

  return { segments, issues }
}

export function serializeSegmentsToManualInstructions(
  segments: EditPlanSegment[],
  offsetSeconds: number,
  timestampMode: TimestampMode,
): string {
  return segments
    .map((seg) => {
      const actionLabel =
        seg.action === 'keep' ? 'Keep' : seg.action === 'trim' ? 'Trim' : 'Remove'
      const rawStart =
        seg.source_start_seconds !== null
          ? convertTimestamp(seg.source_start_seconds, offsetSeconds, 'source', timestampMode)
          : 0
      const rawEnd =
        seg.source_end_seconds !== null
          ? convertTimestamp(seg.source_end_seconds, offsetSeconds, 'source', timestampMode)
          : 0
      const labelSuffix =
        seg.label && seg.label.toLowerCase() !== seg.action && seg.label !== 'unlabeled'
          ? ` ${seg.label}`
          : ''
      return `${actionLabel} ${formatClock(rawStart)}–${formatClock(rawEnd)}${labelSuffix}`
    })
    .join('\n')
}

export function segmentsToEditPlanSegments(segments: BackendAnnotationSegment[]): EditPlanSegment[] {
  return segments.map((seg, index) => ({
    segment_id: seg.segment_id,
    source_event_id: seg.segment_id,
    action: seg.action,
    label: seg.label || seg.action,
    source_start_seconds: seg.start_seconds,
    source_end_seconds: seg.end_seconds,
    duration_seconds: roundSeconds(Math.max(0, seg.end_seconds - seg.start_seconds)),
    notes: seg.notes ?? '',
    order: index + 1,
  }))
}

export function editPlanSegmentsToAnnotationSegments(
  segments: EditPlanSegment[],
): BackendAnnotationSegment[] {
  return segments
    .filter(
      (seg): seg is EditPlanSegment & { source_start_seconds: number; source_end_seconds: number } =>
        seg.source_start_seconds !== null &&
        seg.source_end_seconds !== null &&
        seg.source_end_seconds >= seg.source_start_seconds,
    )
    .map((seg, index) => ({
      segment_id: seg.segment_id || `seg-${String(index + 1).padStart(2, '0')}`,
      action: seg.action,
      label: seg.label.trim().slice(0, 200),
      start_seconds: roundSeconds(Math.max(0, seg.source_start_seconds)),
      end_seconds: roundSeconds(Math.max(seg.source_start_seconds, seg.source_end_seconds)),
      notes: normalizeNullableText(seg.notes),
    }))
}

export function buildCandidateEditPlan({
  candidate,
  segments,
  creationMode,
  timestampMode,
  manualInstructionsText,
  instructionsText,
  sha256,
  approvedAt,
}: {
  candidate: CandidateView
  segments: EditPlanSegment[]
  creationMode: EditPlanCreationMode
  timestampMode: TimestampMode
  manualInstructionsText: string
  instructionsText: string
  sha256: string | null
  approvedAt: string | null
}): EditPlanJson {
  const normalizedSegments: EditPlanSegment[] = segments.map((seg, idx) => {
    const start = seg.source_start_seconds
    const end = seg.source_end_seconds
    const duration =
      start !== null && end !== null && end >= start ? roundSeconds(end - start) : null
    return {
      ...seg,
      duration_seconds: duration,
      order: idx + 1,
    }
  })

  const keptDuration = roundSeconds(
    normalizedSegments
      .filter((seg) => seg.action === 'keep' && seg.duration_seconds !== null)
      .reduce((acc, seg) => acc + (seg.duration_seconds ?? 0), 0),
  )

  return {
    schema_version: '1.0',
    plan_id: `plan-${candidate.candidate_key.toLowerCase()}`,
    recording_id: candidate.recording_id,
    recording_filename: candidate.recording_filename,
    candidate_key: candidate.candidate_key,
    source_annotation_sha256: sha256,
    creation_mode: creationMode,
    instruction_source: creationMode === 'manual' ? 'manual' : 'natural_language',
    timestamp_reference: timestampMode,
    approval_status: approvedAt ? 'approved' : 'draft',
    approved_at: approvedAt,
    summary: {
      kept_segments: normalizedSegments.filter((seg) => seg.action === 'keep').length,
      trimmed_segments: normalizedSegments.filter((seg) => seg.action === 'trim').length,
      removed_segments: normalizedSegments.filter((seg) => seg.action === 'remove').length,
      original_duration_seconds: candidate.window_duration_seconds,
      kept_duration_seconds: keptDuration,
    },
    manual_instructions_text: creationMode === 'manual' ? manualInstructionsText.trim() : '',
    ai_metadata: {
      enabled: false,
      model: null,
      status: 'pending_local_model',
      instructions_text: creationMode === 'manual' ? '' : instructionsText.trim(),
    },
    segments: normalizedSegments,
  }
}
