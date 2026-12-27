import { apiRequest, gameCutPath } from './apiClient'
import type {
  EditPlanCreationMode,
  EditPlanJson,
  EditPlanSegment,
  ManualInstructionParseIssue,
  SaveAnnotationPayload,
  SaveAnnotationResponse,
  SegmentDecision,
  TimestampMode,
  VisionAnnotation,
  VisionCandidate,
  VisionEvent,
  VisionReviewStateResponse,
} from '../types/visionReview'

const VISION_BASE = '/api/vision-review'

/**
 * Vision Review shares the configured GameCut backend base path (/api/gamecut).
 * No hostnames or ports are hardcoded here — changing GAMECUT_API_URL updates
 * both GameCut and Vision Review in one place.
 */
export const visionReviewApi = {
  getState: () =>
    apiRequest<VisionReviewStateResponse>(gameCutPath(`${VISION_BASE}/state`), {
      cache: 'no-store',
    }),
  saveAnnotation: (payload: SaveAnnotationPayload) =>
    apiRequest<SaveAnnotationResponse>(gameCutPath(`${VISION_BASE}/annotations`), {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
}

export function resolveVisionMediaUrl(rawUrl: string): string {
  if (!rawUrl) return ''
  if (rawUrl.startsWith('/api/gamecut/')) return rawUrl
  if (rawUrl.startsWith('/media/')) {
    return gameCutPath(`${VISION_BASE}${rawUrl}`)
  }
  if (rawUrl.startsWith('/api/vision-review/media/')) {
    return gameCutPath(rawUrl)
  }
  return rawUrl
}

export function cloneAnnotation(annotation: VisionAnnotation): VisionAnnotation {
  return JSON.parse(JSON.stringify(annotation)) as VisionAnnotation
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

export function toDisplayTime(
  sourceValue: number | null,
  offsetSeconds: number,
  mode: TimestampMode,
): string {
  if (sourceValue === null || !Number.isFinite(sourceValue)) return ''
  const converted = mode === 'clip_local' ? sourceValue - offsetSeconds : sourceValue
  const rounded = Number(converted.toFixed(3))
  return (Object.is(rounded, -0) ? 0 : rounded).toString()
}

export function fromDisplayTime(
  rawValue: string,
  offsetSeconds: number,
  mode: TimestampMode,
): number | null {
  const trimmed = rawValue.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num)) return Number.NaN
  return Number((mode === 'clip_local' ? num + offsetSeconds : num).toFixed(3))
}

export function nextEventId(candidateId: string, events: VisionEvent[]): string {
  const prefix = `${candidateId}-E`
  const max = events.reduce((highest, event) => {
    const match = event.event_id.match(/-E(\d+)$/)
    return match ? Math.max(highest, Number(match[1])) : highest
  }, 0)
  return `${prefix}${String(max + 1).padStart(2, '0')}`
}

export function createBlankEvent(
  candidateId: string,
  existing: VisionEvent[],
  startSeconds: number | null,
  endSeconds: number | null,
): VisionEvent {
  return {
    event_id: nextEventId(candidateId, existing),
    source_label: 'reviewer-added',
    event_label: null,
    alternative_labels: [],
    subcategory: null,
    hypothesis_only: false,
    annotation_status: 'provisional',
    source_relative_start_seconds: startSeconds !== null ? Number(startSeconds.toFixed(3)) : null,
    source_relative_end_seconds: endSeconds !== null ? Number(endSeconds.toFixed(3)) : null,
    boundaries_status: startSeconds !== null && endSeconds !== null ? 'reviewed' : 'unknown',
    confidence: null,
    visual_evidence: {
      status: 'not_assessed',
      supports_label: null,
      observations: [],
      evidence_refs: [],
      context_needed: false,
    },
    audio_dialogue_evidence: {
      status: 'not_assessed',
      supports_label: null,
      observations: [],
      evidence_refs: [],
      context_needed: false,
    },
    uncertainty_notes: [],
    reviewer_notes: '',
  }
}

export function validateAnnotationDraft(
  candidate: VisionCandidate,
  annotation: VisionAnnotation,
): string[] {
  const errors: string[] = []
  const { start_seconds, end_seconds_exclusive } = candidate.source_interval

  if (
    annotation.confidence !== null &&
    (!Number.isFinite(annotation.confidence) ||
      annotation.confidence < 0 ||
      annotation.confidence > 1)
  ) {
    errors.push('Candidate confidence must be between 0 and 1, or blank.')
  }

  for (const event of annotation.events) {
    const start = event.source_relative_start_seconds
    const end = event.source_relative_end_seconds
    if ((start === null) !== (end === null)) {
      errors.push(`${event.event_id}: enter both start and end boundaries or leave both blank.`)
      continue
    }
    if (start !== null && end !== null) {
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        errors.push(`${event.event_id}: timestamps must be valid numbers.`)
      } else if (!(start_seconds <= start && start < end && end <= end_seconds_exclusive)) {
        errors.push(
          `${event.event_id}: timestamps must be ordered and inside [${start_seconds}, ${end_seconds_exclusive})s.`,
        )
      }
    }
  }

  return errors
}

export function prepareSavePayload(
  candidate: VisionCandidate,
  draft: VisionAnnotation,
  sha256: string,
  timestampMode: TimestampMode,
): SaveAnnotationPayload {
  const payloadCandidate = cloneAnnotation(draft)
  if (timestampMode === 'clip_local') {
    const offset = candidate.review_clip_offset_seconds
    for (const event of payloadCandidate.events) {
      if (event.source_relative_start_seconds !== null) {
        event.source_relative_start_seconds = Number(
          (event.source_relative_start_seconds - offset).toFixed(3),
        )
      }
      if (event.source_relative_end_seconds !== null) {
        event.source_relative_end_seconds = Number(
          (event.source_relative_end_seconds - offset).toFixed(3),
        )
      }
    }
  }
  return {
    expected_sha256: sha256,
    candidate_id: candidate.candidate_id,
    candidate: payloadCandidate,
    timestamp_mode: timestampMode,
  }
}

/**
 * Deterministic parser for manual timestamp lines such as:
 *   Keep 00:00–05:12
 *   Trim 05:12-05:20 intro pause
 *   Remove 12:45 to 13:10
 * This does NOT invoke or simulate AI inference.
 */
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

    const sourceStart = Number(
      (timestampMode === 'clip_local' ? parsedStart + offsetSeconds : parsedStart).toFixed(3),
    )
    const sourceEnd = Number(
      (timestampMode === 'clip_local' ? parsedEnd + offsetSeconds : parsedEnd).toFixed(3),
    )
    const note = (match[4] ?? '').trim()
    const segNum = segments.length + 1

    segments.push({
      segment_id: `man-${String(segNum).padStart(2, '0')}`,
      source_event_id: `manual-${String(segNum).padStart(2, '0')}`,
      action,
      label: note || action,
      source_start_seconds: sourceStart,
      source_end_seconds: sourceEnd,
      duration_seconds: Number((sourceEnd - sourceStart).toFixed(3)),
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
          ? timestampMode === 'clip_local'
            ? Math.max(0, seg.source_start_seconds - offsetSeconds)
            : seg.source_start_seconds
          : 0
      const rawEnd =
        seg.source_end_seconds !== null
          ? timestampMode === 'clip_local'
            ? Math.max(0, seg.source_end_seconds - offsetSeconds)
            : seg.source_end_seconds
          : 0
      const labelSuffix =
        seg.label && seg.label.toLowerCase() !== seg.action && seg.label !== 'unlabeled'
          ? ` ${seg.label}`
          : ''
      return `${actionLabel} ${formatClock(rawStart)}–${formatClock(rawEnd)}${labelSuffix}`
    })
    .join('\n')
}

export function segmentsFromAnnotation(
  annotation: VisionAnnotation,
  decisions: Record<string, SegmentDecision>,
): EditPlanSegment[] {
  return annotation.events.map((event, index) => {
    const action: SegmentDecision = decisions[event.event_id] ?? 'keep'
    const start = event.source_relative_start_seconds
    const end = event.source_relative_end_seconds
    const duration =
      start !== null && end !== null && end > start ? Number((end - start).toFixed(3)) : null

    return {
      segment_id: `seg-${String(index + 1).padStart(2, '0')}`,
      source_event_id: event.event_id,
      action,
      label: event.event_label || event.source_label || 'unlabeled',
      source_start_seconds: start,
      source_end_seconds: end,
      duration_seconds: duration,
      notes: event.reviewer_notes || '',
      order: index + 1,
    }
  })
}

export function buildEditPlan({
  candidate,
  segments,
  creationMode,
  timestampMode,
  manualInstructionsText,
  instructionsText,
  sha256,
  approvedAt,
}: {
  candidate: VisionCandidate
  segments: EditPlanSegment[]
  creationMode: EditPlanCreationMode
  timestampMode: TimestampMode
  manualInstructionsText: string
  instructionsText: string
  sha256: string
  approvedAt: string | null
}): EditPlanJson {
  const originalDuration = Number(
    Math.max(
      0,
      candidate.source_interval.end_seconds_exclusive - candidate.source_interval.start_seconds,
    ).toFixed(3),
  )

  const normalizedSegments: EditPlanSegment[] = segments.map((seg, idx) => {
    const start = seg.source_start_seconds
    const end = seg.source_end_seconds
    const duration =
      start !== null && end !== null && end > start ? Number((end - start).toFixed(3)) : null
    return {
      ...seg,
      duration_seconds: duration,
      order: idx + 1,
    }
  })

  const keptDuration = Number(
    normalizedSegments
      .filter((seg) => seg.action === 'keep' && seg.duration_seconds !== null)
      .reduce((acc, seg) => acc + (seg.duration_seconds ?? 0), 0)
      .toFixed(3),
  )

  return {
    schema_version: '1.0',
    plan_id: `plan-${candidate.candidate_id.toLowerCase()}`,
    recording_id: candidate.recording_id,
    recording_filename: candidate.recording_filename,
    candidate_id: candidate.candidate_id,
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
      original_duration_seconds: originalDuration,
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
