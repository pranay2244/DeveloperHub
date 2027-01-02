import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import {
  DEFAULT_STUDIODECK_API_URL,
  buildRealProxyConfig,
  parseAllowedHosts,
  parseApiMode,
  parsePort,
} from './apiConfig.ts'
import viteConfig from '../vite.config.ts'
import { createMockApiHandler, type MockRequest, type MockResponse } from './mockApiPlugin.ts'
import {
  ApiError,
  apiRequest,
  healthApi,
  type PaginatedResponse,
} from '../src/services/apiClient.ts'
import {
  assertValidEventWindow,
  buildUtcDateRange,
  expandEventDates,
  formatEventEndParts,
  formatServiceLabel,
  getEventTypeLabel,
  isStatusOnlyUpdate,
  localDateTimeToUtcIso,
  toBackendCreatePayload,
  toBackendEventType,
  toBackendUpdatePayload,
  toFrontendCalendarEvent,
  toFrontendEventType,
  utcIsoToLocalParts,
} from '../src/services/calendarAdapter.ts'
import { calendarApi } from '../src/services/calendarApi.ts'
import {
  adaptWorkflowInstance,
  computeWorkflowProgress,
  getAvailableStageActions,
  getIncompletePrerequisites,
  normalizeTargetDuration,
  resolveStageTransitionStatus,
  toBackendContentPayload,
  toBackendProductionRunUpdatePayload,
  toBackendTopicPayload,
  withCurrentOption,
} from '../src/services/codeAcademyAdapter.ts'
import { codeAcademyApi } from '../src/services/codeAcademyApi.ts'
import {
  adaptDeliverable,
  adaptImportResponse,
  adaptProduction,
  adaptProject,
  adaptRecording,
  adaptStorageVolume,
  formatFileSizeBytes,
  normalizePositiveInt,
  normalizeProgressPct,
  toBackendDeliverableCreatePayload,
  toBackendProductionCreatePayload,
  toBackendProjectCreatePayload,
  toBackendProjectUpdatePayload,
  validateVideoFile,
} from '../src/services/gameCutAdapter.ts'
import { gameCutApi } from '../src/services/gameCutApi.ts'
import type {
  BackendCalendarEvent,
  BackendDeliverable,
  BackendGame,
  BackendProduction,
  BackendProductionRun,
  BackendProject,
  BackendRecording,
  BackendWorkflowInstance,
  BackendWorkflowStageInstance,
  ContentPiece,
  HealthResponse,
  Topic,
  WorkflowStage,
} from '../src/types/domain.ts'
import {
  adaptCandidate,
  annotationFromState,
  buildCandidateClipUrl,
  buildCandidateThumbnailUrl,
  annotationStateToSnapshot,
  buildRecordingMediaUrl,
  compareRevisionSnapshots,
  computeReviewApprovalProgress,
  convertTimestamp,
  draftToSnapshot,
  fromDisplayTime,
  getCandidateClipOffsetSeconds,
  getReviewStatusTone,
  getRevisionAuthor,
  isReopenableStatus,
  isSafeMediaUrl,
  isValidCandidateKey,
  parseConflictInfo,
  revisionToSnapshot,
  suggestCandidateKey,
  toBackendAnnotationSavePayload,
  toBackendCandidateCreatePayload,
  toBackendCreateReviewPayload,
  toDisplayTime,
  validateAnnotationDraft,
  validateCandidateCreateInput,
  validateCreateReviewInput,
} from '../src/services/visionReviewAdapter.ts'
import { formatRoute, parseRoute } from '../src/utils/routing.ts'
import { visionReviewApi } from '../src/services/visionReviewApi.ts'
import { analyticsApi } from '../src/services/analyticsApi.ts'
import type {
  BackendAnnotationStateResponse,
  BackendVisionReviewCandidate,
  BackendVisionReviewRevision,
  BackendVisionReviewStateResponse,
} from '../src/types/visionReview.ts'
import {
  calendarRepository,
  filterEventsByScope,
  getCalendarStorageKey,
  getUpcomingEvents,
} from '../src/services/calendarRepository.ts'
import {
  buildOverviewActivity,
  computeCodeAcademyStats,
  computeGameCutStats,
  computeVisionReviewStats,
  computeYouTubeSummary,
  formatCalendarScope,
  getLatestTimestamp,
} from '../src/services/overviewAdapter.ts'
import type {
  CalendarEvent,
  Project,
  Recording,
  YouTubeAnalyticsBundle,
} from '../src/types/domain.ts'
import type { CandidateView, VisionReviewSummary } from '../src/types/visionReview.ts'
import {
  computePipelineRunProgress,
  formatPipelineStatus,
  getPipelineStageActions,
  getPipelineStatusClass,
  isContentPieceEligibleToInitiate,
  isSafeExternalLink,
  toBackendInitiatePayload,
  toBackendPublishPayload,
  toBackendStageUpdatePayload,
  toBackendVisionReviewPayload,
  validateExternalPublishUrl,
} from '../src/services/pipelineAdapter.ts'
import { pipelineApi } from '../src/services/pipelineApi.ts'
import type { PipelineContentPieceView, PipelineRunView } from '../src/types/pipeline.ts'

function invoke(
  handler: ReturnType<typeof createMockApiHandler>,
  method: string,
  url: string,
  body?: unknown,
  reqHeaders?: Record<string, string>,
): Promise<{ status: number; headers: Record<string, string>; body: unknown; calledNext: boolean }> {
  return new Promise((resolve) => {
    const emitter = new EventEmitter()
    const req: MockRequest = {
      method,
      url,
      headers: reqHeaders,
      on: (event, listener) => {
        emitter.on(event, listener)
      },
    }
    const headers: Record<string, string> = {}
    let ended = false
    let calledNext = false
    const res: MockResponse = {
      statusCode: 200,
      setHeader: (name, value) => {
        headers[name.toLowerCase()] = value
      },
      end: (raw) => {
        ended = true
        let parsed: unknown = null
        if (raw) {
          try {
            parsed = JSON.parse(raw)
          } catch {
            parsed = raw
          }
        }
        resolve({ status: res.statusCode, headers, body: parsed, calledNext })
      },
    }

    const done = handler(req, res, () => {
      calledNext = true
      if (!ended) resolve({ status: 0, headers, body: null, calledNext })
    })

    queueMicrotask(() => {
      if (body !== undefined) {
        emitter.emit('data', JSON.stringify(body))
      }
      emitter.emit('end')
    })

    void done
  })
}

test('parseApiMode defaults to real and rejects invalid values', () => {
  assert.equal(parseApiMode(undefined), 'real')
  assert.equal(parseApiMode(''), 'real')
  assert.equal(parseApiMode('real'), 'real')
  assert.equal(parseApiMode('MOCK'), 'mock')
  assert.throws(() => parseApiMode('auto'), /Invalid API_MODE/)
})

test('parsePort validates port ranges and respects defaults', () => {
  assert.equal(parsePort(undefined, 5173), 5173)
  assert.equal(parsePort('3000', 5173), 3000)
  assert.throws(() => parsePort('0', 5173), /Invalid DEV_PORT/)
  assert.throws(() => parsePort('70000', 5173), /Invalid DEV_PORT/)
  assert.throws(() => parsePort('abc', 5173), /Invalid DEV_PORT/)
})

test('parseAllowedHosts keeps Vite strict default unless explicitly configured', () => {
  assert.equal(parseAllowedHosts(undefined), undefined)
  assert.equal(parseAllowedHosts('   '), undefined)
  assert.deepEqual(parseAllowedHosts('.run.app, my-mac.local'), ['.run.app', 'my-mac.local'])
  assert.equal(parseAllowedHosts('true'), true)
})

test('buildRealProxyConfig routes /api/* to the unified StudioDeck backend with legacy URL fallback', () => {
  const proxy = buildRealProxyConfig({})
  assert.deepEqual(Object.keys(proxy), ['/api'])

  const apiRule = proxy['/api']
  assert.equal(apiRule.target, DEFAULT_STUDIODECK_API_URL)
  assert.equal(apiRule.changeOrigin, true)

  const paths = [
    '/api/health',
    '/api/gamecut/recordings',
    '/api/gamecut/vision-review/state',
    '/api/gamecut/vision-review/media/candidates/C001/clip',
    '/api/codeacademy/topics?limit=100',
    '/api/calendar/events?limit=50',
  ]
  for (const path of paths) {
    assert.equal(apiRule.rewrite(path), path)
  }

  // Legacy dual-backend env vars must not affect or reintroduce prefix-rewriting rules
  const withLegacyVars = buildRealProxyConfig({
    GAMECUT_API_URL: 'https://legacy-gamecut.example',
    CODEACADEMY_API_URL: 'https://legacy-codeacademy.example',
  })
  assert.deepEqual(Object.keys(withLegacyVars), ['/api'])
  assert.equal(withLegacyVars['/api'].target, DEFAULT_STUDIODECK_API_URL)

  const legacyOverride = buildRealProxyConfig({
    DEVELOPERHUB_API_URL: 'https://legacy.internal.example/',
  })
  assert.equal(legacyOverride['/api'].target, 'https://legacy.internal.example')

  const canonicalOverride = buildRealProxyConfig({
    STUDIODECK_API_URL: 'https://studiodeck.internal.example/',
  })
  assert.equal(canonicalOverride['/api'].target, 'https://studiodeck.internal.example')

  const canonicalWins = buildRealProxyConfig({
    STUDIODECK_API_URL: 'https://studiodeck.internal.example/',
    DEVELOPERHUB_API_URL: 'https://legacy.internal.example/',
  })
  assert.equal(canonicalWins['/api'].target, 'https://studiodeck.internal.example')

  const blankCanonicalFallsBack = buildRealProxyConfig({
    STUDIODECK_API_URL: '   ',
    DEVELOPERHUB_API_URL: 'https://legacy.internal.example/',
  })
  assert.equal(blankCanonicalFallsBack['/api'].target, 'https://legacy.internal.example')
})

test('vite config registers mock plugin strictly in mock mode and proxies /api in real mode', () => {
  const originalApiMode = process.env.API_MODE
  const originalBackendUrl = process.env.DEVELOPERHUB_API_URL
  const originalStudioDeckUrl = process.env.STUDIODECK_API_URL

  const pluginNames = (plugins: unknown): string[] => {
    if (!Array.isArray(plugins)) return []
    return plugins
      .flatMap((entry) => (Array.isArray(entry) ? entry : [entry]))
      .map((entry) =>
        entry && typeof entry === 'object' && 'name' in entry ? String(entry.name) : '',
      )
      .filter(Boolean)
  }

  try {
    delete process.env.API_MODE
    delete process.env.DEVELOPERHUB_API_URL
    delete process.env.STUDIODECK_API_URL
    const resolver = viteConfig as (env: { mode: string; command: string }) => {
      plugins?: unknown
      server?: { proxy?: Record<string, { target: string; rewrite?: (path: string) => string }> }
    }

    const realCfg = resolver({ mode: 'development', command: 'serve' })
    assert.equal(pluginNames(realCfg.plugins).includes('developerhub-mock-api'), false)
    assert.deepEqual(Object.keys(realCfg.server?.proxy ?? {}), ['/api'])
    assert.equal(realCfg.server?.proxy?.['/api'].target, DEFAULT_STUDIODECK_API_URL)
    assert.equal(realCfg.server?.proxy?.['/api'].rewrite?.('/api/health'), '/api/health')
    assert.equal(realCfg.server?.proxy?.['/api'].rewrite?.('/api/calendar/events'), '/api/calendar/events')

    process.env.API_MODE = 'mock'
    const mockCfg = resolver({ mode: 'development', command: 'serve' })
    assert.equal(pluginNames(mockCfg.plugins).includes('developerhub-mock-api'), true)
    assert.deepEqual(Object.keys(mockCfg.server?.proxy ?? {}), [])

    process.env.API_MODE = 'invalid'
    assert.throws(() => resolver({ mode: 'development', command: 'serve' }), /Invalid API_MODE/)
  } finally {
    if (originalApiMode === undefined) delete process.env.API_MODE
    else process.env.API_MODE = originalApiMode
    if (originalBackendUrl === undefined) delete process.env.DEVELOPERHUB_API_URL
    else process.env.DEVELOPERHUB_API_URL = originalBackendUrl
    if (originalStudioDeckUrl === undefined) delete process.env.STUDIODECK_API_URL
    else process.env.STUDIODECK_API_URL = originalStudioDeckUrl
  }
})

test('mock API handler serves unified /api/health without legacy module health routes', async () => {
  const handler = createMockApiHandler()

  const health = await invoke(handler, 'GET', '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers['x-developerhub-api-mode'], 'mock')
  const healthBody = health.body as Record<string, unknown>
  assert.deepEqual(
    {
      status: healthBody.status,
      service: healthBody.service,
      environment: healthBody.environment,
      database: healthBody.database,
    },
    {
      status: 'ok',
      service: 'DeveloperHub API',
      environment: 'mock',
      database: {
        status: 'ok',
        dialect: 'sqlite',
        foreign_keys: true,
        journal_mode: 'wal',
        busy_timeout_ms: 5000,
      },
    },
  )
  assert.ok(Array.isArray(healthBody.storage))
  for (const entry of healthBody.storage as Array<Record<string, unknown>>) {
    assert.equal('mount_path' in entry, false)
  }
  assert.equal('mode' in healthBody, false)

  const legacyGameCutHealth = await invoke(handler, 'GET', '/api/gamecut/health')
  assert.equal(legacyGameCutHealth.status, 404)

  const legacyCodeAcademyHealth = await invoke(handler, 'GET', '/api/codeacademy/health')
  assert.equal(legacyCodeAcademyHealth.status, 404)

  const recordings = await invoke(handler, 'GET', '/api/gamecut/api/recordings?limit=1')
  assert.equal(recordings.status, 200)
  assert.equal((recordings.body as { items: unknown[] }).items.length, 1)

  const projects = await invoke(handler, 'GET', '/api/gamecut/api/projects')
  assert.equal(projects.status, 200)
  assert.equal(Array.isArray(projects.body), true)

  const passthrough = await invoke(handler, 'GET', '/index.html')
  assert.equal(passthrough.calledNext, true)
})

test('mock API handler supports unified CodeAcademy CRUD, pagination, and workflow stage rules', async () => {
  const handler = createMockApiHandler()

  // Topics CRUD + pagination envelope
  const createdTopic = await invoke(handler, 'POST', '/api/codeacademy/topics', {
    title: 'Testing Topic',
    description: 'Verifies contract',
  })
  assert.equal(createdTopic.status, 201)
  const topicId = (createdTopic.body as { id: number }).id

  const topicList = await invoke(handler, 'GET', '/api/codeacademy/topics?limit=50&offset=0')
  assert.equal(topicList.status, 200)
  const topicPage = topicList.body as PaginatedResponse<{ id: number; title: string }>
  assert.equal(Array.isArray(topicPage.items), true)
  assert.equal(topicPage.limit, 50)
  assert.equal(topicPage.offset, 0)
  assert.ok(topicPage.total >= 1)
  assert.ok(topicPage.items.some((t) => t.id === topicId))

  const patchedTopic = await invoke(handler, 'PATCH', `/api/codeacademy/topics/${topicId}`, {
    title: 'Updated Topic',
  })
  assert.equal(patchedTopic.status, 200)
  assert.equal((patchedTopic.body as { title: string }).title, 'Updated Topic')

  // Legacy /content endpoint is removed
  const legacyContent = await invoke(handler, 'GET', '/api/codeacademy/content')
  assert.equal(legacyContent.status, 404)

  // Content piece CRUD on unified /content-pieces (blank description normalized to null)
  const createdContent = await invoke(handler, 'POST', '/api/codeacademy/content-pieces', {
    title: 'Test Video',
    topic_id: topicId,
    description: null,
    content_type: 'long_form',
    target_duration_seconds: 90,
  })
  assert.equal(createdContent.status, 201)
  const contentBody = createdContent.body as { id: number; description: string | null }
  const contentId = contentBody.id
  assert.equal(contentBody.description, null)

  const contentList = await invoke(
    handler,
    'GET',
    `/api/codeacademy/content-pieces?topic_id=${topicId}&limit=10&offset=0`,
  )
  assert.equal(contentList.status, 200)
  const contentPage = contentList.body as PaginatedResponse<{ id: number }>
  assert.equal(contentPage.total, 1)
  assert.equal(contentPage.items[0].id, contentId)

  // Production run creation does NOT auto-create a workflow instance
  const createdRun = await invoke(
    handler,
    'POST',
    `/api/codeacademy/content-pieces/${contentId}/production-runs`,
    {},
  )
  assert.equal(createdRun.status, 201)
  const runBody = createdRun.body as { id: number; run_number: number }
  const runId = runBody.id
  assert.equal(runBody.run_number, 1)
  assert.equal('workflow_instance' in (createdRun.body as Record<string, unknown>), false)

  const runsList = await invoke(
    handler,
    'GET',
    `/api/codeacademy/content-pieces/${contentId}/production-runs`,
  )
  assert.equal(runsList.status, 200)
  const runsPage = runsList.body as PaginatedResponse<{ id: number }>
  assert.equal(runsPage.total, 1)
  assert.equal(runsPage.items[0].id, runId)

  // Workflow returns 404 before explicit creation
  const missingWf = await invoke(handler, 'GET', `/api/codeacademy/production-runs/${runId}/workflow`)
  assert.equal(missingWf.status, 404)

  // Fetch active templates and explicitly create workflow
  const templatesRes = await invoke(handler, 'GET', '/api/codeacademy/workflow-templates?is_active=true')
  assert.equal(templatesRes.status, 200)
  const templatesPage = templatesRes.body as PaginatedResponse<{ id: number; content_type: string }>
  const longFormTemplate = templatesPage.items.find((t) => t.content_type === 'long_form')!
  assert.ok(longFormTemplate)

  const createdWf = await invoke(handler, 'POST', `/api/codeacademy/production-runs/${runId}/workflow`, {
    template_id: longFormTemplate.id,
  })
  assert.equal(createdWf.status, 201)
  const workflow = createdWf.body as BackendWorkflowInstance
  assert.equal(workflow.stage_instances.length, 4)

  // Duplicate workflow creation is rejected with 409
  const duplicateWf = await invoke(handler, 'POST', `/api/codeacademy/production-runs/${runId}/workflow`, {
    template_id: longFormTemplate.id,
  })
  assert.equal(duplicateWf.status, 409)

  const byKey = new Map(workflow.stage_instances.map((s) => [s.stage_key, s]))
  const script = byKey.get('script')!
  const record = byKey.get('record')!
  const edit = byKey.get('edit')!
  const review = byKey.get('review')!

  // Required stage cannot be skipped
  const skipRequired = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${script.id}`,
    { status: 'skipped' },
  )
  assert.equal(skipRequired.status, 422)

  // Prerequisite check blocks completing `record` before `script` is completed
  const startRecord = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${record.id}`,
    { status: 'in_progress' },
  )
  assert.equal(startRecord.status, 200)
  const blockedRecord = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${record.id}`,
    { status: 'completed' },
  )
  assert.equal(blockedRecord.status, 422)

  // Non-approval stage completes directly (in_progress -> completed)
  const startScript = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${script.id}`,
    { status: 'in_progress' },
  )
  assert.equal(startScript.status, 200)
  const invalidAwait = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${script.id}`,
    { status: 'awaiting_approval' },
  )
  assert.equal(invalidAwait.status, 422)
  const completeScript = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${script.id}`,
    { status: 'completed' },
  )
  assert.equal(completeScript.status, 200)
  assert.equal((completeScript.body as { status: string }).status, 'completed')

  // Now `record` can fail, retry, and complete
  const failRecord = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${record.id}`,
    { status: 'failed' },
  )
  assert.equal(failRecord.status, 200)
  assert.equal((failRecord.body as { status: string }).status, 'failed')
  const retryRecord = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${record.id}`,
    { status: 'in_progress' },
  )
  assert.equal(retryRecord.status, 200)
  const completeRecord = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${record.id}`,
    { status: 'completed' },
  )
  assert.equal(completeRecord.status, 200)
  assert.equal((completeRecord.body as { status: string }).status, 'completed')

  // Optional stage can be skipped
  const skipEdit = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${edit.id}`,
    { status: 'skipped' },
  )
  assert.equal(skipEdit.status, 200)
  assert.equal((skipEdit.body as { status: string }).status, 'skipped')

  // Approval-gated stage transitions in_progress -> awaiting_approval -> completed
  const startReview = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${review.id}`,
    { status: 'in_progress' },
  )
  assert.equal(startReview.status, 200)
  const awaitReview = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${review.id}`,
    { status: 'awaiting_approval' },
  )
  assert.equal(awaitReview.status, 200)
  assert.equal((awaitReview.body as { status: string }).status, 'awaiting_approval')
  const approveReview = await invoke(
    handler,
    'PATCH',
    `/api/codeacademy/workflows/${workflow.id}/stages/${review.id}`,
    { status: 'completed' },
  )
  assert.equal(approveReview.status, 200)
  assert.equal((approveReview.body as { status: string }).status, 'completed')

  // Deleting topic cascades and returns 204
  const deleted = await invoke(handler, 'DELETE', `/api/codeacademy/topics/${topicId}`)
  assert.equal(deleted.status, 204)
  const afterDeleteContent = await invoke(handler, 'GET', `/api/codeacademy/content-pieces/${contentId}`)
  assert.equal(afterDeleteContent.status, 404)
})

test('mock API handler serves unified Vision Review routes with per-candidate concurrency, revisions, reopen, and Range media', async () => {
  const handler = createMockApiHandler()

  // Legacy double-/api vision-review route is no longer served
  const legacyState = await invoke(handler, 'GET', '/api/gamecut/api/vision-review/state')
  assert.equal(legacyState.status, 404)

  const stateRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/state')
  assert.equal(stateRes.status, 200)
  assert.equal(stateRes.headers['x-developerhub-api-mode'], 'mock')
  assert.equal(stateRes.headers['cache-control'], 'no-store')
  const state = stateRes.body as BackendVisionReviewStateResponse
  assert.equal(state.candidates.length, 3)
  assert.equal(state.total_candidates, 3)
  assert.equal(state.media_roots_configured, 1)
  assert.equal(state.candidates[0].candidate_key, 'MOCK-C001')

  const candKey = state.candidates[0].candidate_key
  const initialAnnRes = await invoke(handler, 'GET', `/api/gamecut/vision-review/candidates/${candKey}/annotations`)
  assert.equal(initialAnnRes.status, 200)
  assert.equal(initialAnnRes.headers['cache-control'], 'no-store')
  const initialAnn = initialAnnRes.body as BackendAnnotationStateResponse
  assert.equal(initialAnn.persisted, true)
  assert.ok(initialAnn.sha256)

  // Stale expected_sha256 triggers structured 409 RevisionConflictError payload
  const conflictRes = await invoke(handler, 'PUT', '/api/gamecut/vision-review/annotations', {
    candidate_key: candKey,
    expected_sha256: 'stale-sha',
    review_status: 'in_review',
    decision: 'keep',
    timestamp_mode: 'source',
    notes: 'Should fail conflict check',
    labels: ['combat'],
    segments: [],
  })
  assert.equal(conflictRes.status, 409)
  const conflictBody = conflictRes.body as {
    code: string
    current_sha256: string
    current_revision_number: number
    expected_sha256: string
  }
  assert.equal(conflictBody.code, 'conflict')
  assert.equal(conflictBody.current_sha256, initialAnn.sha256)
  assert.equal(conflictBody.current_revision_number, initialAnn.revision_number)
  assert.equal(conflictBody.expected_sha256, 'stale-sha')

  // Validation rejects end_seconds < start_seconds
  const invalidSegRes = await invoke(handler, 'PUT', '/api/gamecut/vision-review/annotations', {
    candidate_key: candKey,
    expected_sha256: initialAnn.sha256,
    review_status: 'in_review',
    decision: 'keep',
    timestamp_mode: 'source',
    segments: [{ segment_id: 's1', action: 'keep', label: 'bad', start_seconds: 20, end_seconds: 10 }],
  })
  assert.equal(invalidSegRes.status, 422)

  // Successful save increments revision and returns new SHA-256
  const saveRes = await invoke(handler, 'PUT', '/api/gamecut/vision-review/annotations', {
    candidate_key: candKey,
    expected_sha256: initialAnn.sha256,
    review_status: 'approved',
    decision: 'keep',
    timestamp_mode: 'source',
    summary_note: 'Approved in mock test',
    notes: 'Updated in mock test',
    labels: ['combat', 'approved'],
    segments: [{ segment_id: 's1', action: 'keep', label: 'Intro', start_seconds: 12, end_seconds: 28, notes: 'Clean' }],
  })
  assert.equal(saveRes.status, 200)
  const saved = saveRes.body as {
    sha256: string
    parent_sha256: string | null
    revision_number: number
    review_status: string
    annotation: { notes: string | null }
  }
  assert.notEqual(saved.sha256, initialAnn.sha256)
  assert.equal(saved.parent_sha256, initialAnn.sha256)
  assert.equal(saved.revision_number, initialAnn.revision_number + 1)
  assert.equal(saved.review_status, 'approved')
  assert.equal(saved.annotation.notes, 'Updated in mock test')

  // Reopen creates a new immutable revision while preserving existing notes/segments
  const reopenRes = await invoke(handler, 'POST', `/api/gamecut/vision-review/candidates/${candKey}/reopen`, {
    expected_sha256: saved.sha256,
    summary_note: 'Reopened for trim pass',
  })
  assert.equal(reopenRes.status, 200)
  const reopened = reopenRes.body as {
    revision_number: number
    review_status: string
    sha256: string
    annotation: { notes: string | null; segments: unknown[] }
  }
  assert.equal(reopened.review_status, 'in_review')
  assert.equal(reopened.revision_number, saved.revision_number + 1)
  assert.equal(reopened.annotation.notes, 'Updated in mock test')
  assert.equal(reopened.annotation.segments.length, 1)

  // Immutable revisions list (newest-first) and detail lookup
  const revsRes = await invoke(handler, 'GET', `/api/gamecut/vision-review/candidates/${candKey}/revisions`)
  assert.equal(revsRes.status, 200)
  const revs = revsRes.body as BackendVisionReviewRevision[]
  assert.equal(revs.length, 3)
  assert.deepEqual(revs.map((r) => r.revision_number), [3, 2, 1])

  const rev2Res = await invoke(handler, 'GET', `/api/gamecut/vision-review/candidates/${candKey}/revisions/2`)
  assert.equal(rev2Res.status, 200)
  assert.equal((rev2Res.body as BackendVisionReviewRevision).review_status, 'approved')

  // Media HEAD / GET / Range 206 / Range 416 / Missing thumbnail 404 / Fallback clip 200
  const headClip = await invoke(handler, 'HEAD', `/api/gamecut/vision-review/media/candidates/${candKey}/clip`)
  assert.equal(headClip.status, 200)
  assert.equal(headClip.headers['accept-ranges'], 'bytes')
  assert.equal(headClip.headers['content-type'], 'video/mp4')
  assert.equal(headClip.body, null)

  const partialClip = await invoke(
    handler,
    'GET',
    `/api/gamecut/vision-review/media/candidates/${candKey}/clip`,
    undefined,
    { Range: 'bytes=0-15' },
  )
  assert.equal(partialClip.status, 206)
  assert.equal(partialClip.headers['content-range'], 'bytes 0-15/1024')
  assert.equal(partialClip.headers['content-length'], '16')

  const badRange = await invoke(
    handler,
    'GET',
    `/api/gamecut/vision-review/media/candidates/${candKey}/clip`,
    undefined,
    { Range: 'bytes=99999-' },
  )
  assert.equal(badRange.status, 416)
  assert.equal(badRange.headers['content-range'], 'bytes */1024')

  // MOCK-C002 has no thumbnail_rel_path (404) and no review_clip_rel_path (falls back to recording -> 200)
  const missingThumb = await invoke(handler, 'GET', '/api/gamecut/vision-review/media/candidates/MOCK-C002/thumbnail')
  assert.equal(missingThumb.status, 404)
  const fallbackClip = await invoke(handler, 'HEAD', '/api/gamecut/vision-review/media/candidates/MOCK-C002/clip')
  assert.equal(fallbackClip.status, 200)

  // Unconfigured media roots returns 503 volume_unavailable
  const noMediaHandler = createMockApiHandler({ mediaRootsConfigured: 0 })
  const unavailable = await invoke(noMediaHandler, 'HEAD', `/api/gamecut/vision-review/media/candidates/${candKey}/clip`)
  assert.equal(unavailable.status, 503)
  assert.equal((unavailable.body as { code: string }).code, 'volume_unavailable')
})

test('mock API handler runs full GameCut production, revision history, render retry, and publish workflow', async () => {
  const handler = createMockApiHandler()

  // Seeded project is clearly marked mock
  const listRes = await invoke(handler, 'GET', '/api/gamecut/api/review-projects')
  assert.equal(listRes.status, 200)
  assert.equal(listRes.headers['x-developerhub-api-mode'], 'mock')
  const seeded = listRes.body as Array<{ id: string; is_mock?: boolean }>
  assert.ok(seeded.some((p) => p.id === 'RP-101' && p.is_mock === true))

  // Create a Review Project referencing multiple source recordings
  const createProj = await invoke(handler, 'POST', '/api/gamecut/api/review-projects', {
    title: 'Speedrun Highlights Pack',
    description: 'Context for future local AI analysis',
    creative_direction: 'Fast pacing, clean transitions',
    editing_preferences: 'Trim lobby downtime',
    source_recording_ids: [1, 2],
  })
  assert.equal(createProj.status, 201)
  const project = createProj.body as { id: string; source_recording_ids: number[]; is_mock?: boolean }
  assert.equal(project.is_mock, true)
  assert.deepEqual(project.source_recording_ids, [1, 2])

  // Add a Full-Length Video and a YouTube Short deliverable
  const addFull = await invoke(handler, 'POST', `/api/gamecut/api/review-projects/${project.id}/deliverables`, {
    type: 'full_video',
    title: 'Full Speedrun Cut',
    source_recording_ids: [1, 2],
    editing_instructions: 'Keep boss splits intact',
  })
  assert.equal(addFull.status, 201)
  const fullDel = addFull.body as { id: string; aspect_ratio: string; review_done: boolean }
  assert.equal(fullDel.aspect_ratio, '16:9')

  const addShort = await invoke(handler, 'POST', `/api/gamecut/api/review-projects/${project.id}/deliverables`, {
    type: 'short',
    title: 'Final Split Clutch Short',
    source_recording_ids: [2],
    target_duration_seconds: 55,
  })
  assert.equal(addShort.status, 201)
  const shortDel = addShort.body as { id: string; aspect_ratio: string; review_done: boolean }
  assert.equal(shortDel.aspect_ratio, '9:16')

  // Independent Done toggle does not complete sibling deliverable
  const markDone = await invoke(
    handler,
    'PATCH',
    `/api/gamecut/api/review-projects/${project.id}/deliverables/${fullDel.id}`,
    { review_done: true },
  )
  assert.equal(markDone.status, 200)
  const afterDoneList = await invoke(handler, 'GET', '/api/gamecut/api/review-projects')
  const refreshedProject = (
    afterDoneList.body as Array<{
      id: string
      deliverables: Array<{ id: string; review_done: boolean; lifecycle: string; active_revision_number: number; revisions: Array<{ status: string; revision_number: number }> }>
    }>
  ).find((p) => p.id === project.id)!
  assert.equal(refreshedProject.deliverables.find((d) => d.id === fullDel.id)?.review_done, true)
  assert.equal(refreshedProject.deliverables.find((d) => d.id === shortDel.id)?.review_done, false)

  // Save approved Rev 1, reopen for re-review, save approved Rev 2 (Rev 1 preserved as superseded)
  const samplePlan = { schema_version: '1.0', mode: 'manual', segments: [] }
  const rev1 = await invoke(
    handler,
    'POST',
    `/api/gamecut/api/review-projects/${project.id}/deliverables/${fullDel.id}/revisions`,
    { plan: samplePlan, source_annotation_sha256: 'sha-v1', summary_note: 'First pass', approve: true },
  )
  assert.equal(rev1.status, 201)

  const reopen = await invoke(
    handler,
    'POST',
    `/api/gamecut/api/review-projects/${project.id}/deliverables/${fullDel.id}/reopen`,
    { reason: 'Tighten intro' },
  )
  assert.equal(reopen.status, 200)
  assert.equal((reopen.body as { lifecycle: string; review_done: boolean }).lifecycle, 'in_review')
  assert.equal((reopen.body as { lifecycle: string; review_done: boolean }).review_done, false)

  const rev2 = await invoke(
    handler,
    'POST',
    `/api/gamecut/api/review-projects/${project.id}/deliverables/${fullDel.id}/revisions`,
    { plan: samplePlan, source_annotation_sha256: 'sha-v2', summary_note: 'Tightened intro', approve: true },
  )
  assert.equal(rev2.status, 201)

  const afterRevs = await invoke(handler, 'GET', '/api/gamecut/api/review-projects')
  const fullAfterRevs = (
    afterRevs.body as Array<{
      id: string
      deliverables: Array<{
        id: string
        active_revision_number: number
        revisions: Array<{ status: string; revision_number: number }>
      }>
    }>
  )
    .find((p) => p.id === project.id)!
    .deliverables.find((d) => d.id === fullDel.id)!
  assert.equal(fullAfterRevs.active_revision_number, 2)
  assert.equal(fullAfterRevs.revisions.length, 2)
  assert.equal(fullAfterRevs.revisions.find((r) => r.revision_number === 1)?.status, 'superseded')
  assert.equal(fullAfterRevs.revisions.find((r) => r.revision_number === 2)?.status, 'approved')

  // Render failure keeps deliverable in `done`; retry succeeds and moves to `ready_to_upload`
  const failedRender = await invoke(handler, 'POST', '/api/gamecut/api/renders', {
    project_id: project.id,
    deliverable_id: fullDel.id,
    simulate_failure: true,
  })
  assert.equal(failedRender.status, 201)
  const renderJob = failedRender.body as { id: string; status: string; is_mock?: boolean }
  assert.equal(renderJob.status, 'failed')
  assert.equal(renderJob.is_mock, true)

  const retryRender = await invoke(handler, 'POST', `/api/gamecut/api/renders/${renderJob.id}/retry`)
  assert.equal(retryRender.status, 200)
  assert.equal((retryRender.body as { status: string }).status, 'completed')

  const afterRetry = await invoke(handler, 'GET', '/api/gamecut/api/review-projects')
  const fullAfterRetry = (
    afterRetry.body as Array<{ id: string; deliverables: Array<{ id: string; lifecycle: string }> }>
  )
    .find((p) => p.id === project.id)!
    .deliverables.find((d) => d.id === fullDel.id)!
  assert.equal(fullAfterRetry.lifecycle, 'ready_to_upload')

  // Publishing failure returns 502 and leaves deliverable in `ready_to_upload`
  const failPub = await invoke(
    handler,
    'POST',
    `/api/gamecut/api/review-projects/${project.id}/deliverables/${fullDel.id}/publish`,
    {
      simulate_failure: true,
      publishing: {
        youtube_title: 'Speedrun Highlights',
        youtube_description: 'Test upload',
        tags: ['speedrun'],
        category: 'Gaming',
        thumbnail_source: 'none',
        thumbnail_data_url: null,
        thumbnail_filename: null,
        visibility: 'unlisted',
        publish_mode: 'scheduled',
        scheduled_for: '2026-12-30T18:00:00Z',
      },
    },
  )
  assert.equal(failPub.status, 502)

  const afterFailPub = await invoke(handler, 'GET', '/api/gamecut/api/review-projects')
  const fullAfterFailPub = (
    afterFailPub.body as Array<{ id: string; deliverables: Array<{ id: string; lifecycle: string }> }>
  )
    .find((p) => p.id === project.id)!
    .deliverables.find((d) => d.id === fullDel.id)!
  assert.equal(fullAfterFailPub.lifecycle, 'ready_to_upload')

  // Publishing success moves deliverable to `scheduled`
  const okPub = await invoke(
    handler,
    'POST',
    `/api/gamecut/api/review-projects/${project.id}/deliverables/${fullDel.id}/publish`,
    {
      calendar_event_id: 'cal-evt-test-1',
      publishing: {
        youtube_title: 'Speedrun Highlights',
        youtube_description: 'Test upload',
        tags: ['speedrun'],
        category: 'Gaming',
        thumbnail_source: 'none',
        thumbnail_data_url: null,
        thumbnail_filename: null,
        visibility: 'unlisted',
        publish_mode: 'scheduled',
        scheduled_for: '2026-12-30T18:00:00Z',
      },
    },
  )
  assert.equal(okPub.status, 200)
  assert.equal((okPub.body as { lifecycle: string }).lifecycle, 'scheduled')
})

test('apiRequest deduplicates concurrent in-flight GET calls while allowing subsequent refreshes', async () => {
  const originalFetch = globalThis.fetch
  let fetchCount = 0
  let releaseFirst!: () => void
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })

  globalThis.fetch = (async () => {
    fetchCount += 1
    const callIndex = fetchCount
    if (callIndex === 1) await gate
    return new Response(JSON.stringify({ items: [{ id: callIndex }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const p1 = apiRequest<{ items: Array<{ id: number }> }>('/api/gamecut/api/recordings?limit=100')
    const p2 = apiRequest<{ items: Array<{ id: number }> }>('/api/gamecut/api/recordings?limit=100')
    assert.equal(fetchCount, 1)

    releaseFirst()
    const [r1, r2] = await Promise.all([p1, p2])
    assert.deepEqual(r1, { items: [{ id: 1 }] })
    assert.deepEqual(r2, { items: [{ id: 1 }] })

    // Subsequent refresh after completion executes a fresh HTTP request
    const r3 = await apiRequest<{ items: Array<{ id: number }> }>('/api/gamecut/api/recordings?limit=100')
    assert.equal(fetchCount, 2)
    assert.deepEqual(r3, { items: [{ id: 2 }] })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('apiRequest parses paginated JSON responses and handles empty 204 responses', async () => {
  const originalFetch = globalThis.fetch
  const expected: PaginatedResponse<{ id: number; title: string }> = {
    items: [{ id: 1, title: 'Unified item' }],
    total: 42,
    limit: 50,
    offset: 0,
  }

  try {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(expected), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    const page = await apiRequest<PaginatedResponse<{ id: number; title: string }>>(
      '/api/codeacademy/topics?limit=50',
    )
    assert.deepEqual(page, expected)

    globalThis.fetch = (async () => new Response(null, { status: 204 })) as typeof fetch
    const deleted = await apiRequest<void>('/api/calendar/events/12', { method: 'DELETE' })
    assert.equal(deleted, undefined)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('apiRequest preserves 404, 409, and 422 status codes with readable domain and validation messages', async () => {
  const originalFetch = globalThis.fetch

  try {
    // 404 domain error
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'not_found', detail: 'Resource not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    await assert.rejects(
      () => apiRequest('/api/calendar/events/999'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 404)
        assert.equal(err.code, 'not_found')
        assert.equal(err.detail, 'Resource not found')
        assert.equal(err.message, 'Resource not found')
        return true
      },
    )

    // 409 conflict error
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'conflict', detail: 'Event already exists' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    await assert.rejects(
      () => apiRequest('/api/calendar/events', { method: 'POST', body: '{}' }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 409)
        assert.equal(err.code, 'conflict')
        assert.equal(err.message, 'Event already exists')
        return true
      },
    )

    // 422 FastAPI / Pydantic validation array
    const validationDetail = [
      { loc: ['body', 'title'], msg: 'Field required', type: 'missing' },
      { loc: ['body', 'end_at'], msg: 'Must be after start_at', type: 'value_error' },
    ]
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ detail: validationDetail }), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    await assert.rejects(
      () => apiRequest('/api/calendar/events', { method: 'POST', body: '{}' }),
      (err: unknown) => {
        assert.ok(err instanceof ApiError)
        assert.equal(err.status, 422)
        assert.equal(typeof err.message, 'string')
        assert.equal(err.message, 'title: Field required; end_at: Must be after start_at')
        assert.deepEqual(err.errors, ['title: Field required', 'end_at: Must be after start_at'])
        assert.deepEqual(err.detail, validationDetail)
        return true
      },
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('healthApi calls /api/health, reads mock mode header, and surfaces 503 degraded payloads', async () => {
  const originalFetch = globalThis.fetch
  const healthyPayload: HealthResponse = {
    status: 'ok',
    service: 'DeveloperHub API',
    environment: 'development',
    database: {
      status: 'ok',
      dialect: 'sqlite',
      foreign_keys: true,
      journal_mode: 'wal',
      busy_timeout_ms: 5000,
    },
  }
  const degradedPayload: HealthResponse = {
    status: 'degraded',
    service: 'DeveloperHub API',
    environment: 'development',
    database: {
      status: 'error',
      error: 'OperationalError',
    },
  }

  try {
    let lastUrl = ''
    globalThis.fetch = (async (input) => {
      lastUrl = String(input)
      return new Response(JSON.stringify(healthyPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const direct = await healthApi.get()
    assert.equal(lastUrl, '/api/health')
    assert.deepEqual(direct, healthyPayload)

    const realCheck = await healthApi.check()
    assert.equal(realCheck.httpStatus, 200)
    assert.equal(realCheck.isMockMode, false)
    assert.deepEqual(realCheck.health, healthyPayload)

    globalThis.fetch = (async () =>
      new Response(JSON.stringify(healthyPayload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'X-DeveloperHub-Api-Mode': 'mock',
        },
      })) as typeof fetch

    const mockCheck = await healthApi.check()
    assert.equal(mockCheck.isMockMode, true)
    assert.equal(mockCheck.httpStatus, 200)

    globalThis.fetch = (async () =>
      new Response(JSON.stringify(degradedPayload), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    const degradedCheck = await healthApi.check()
    assert.equal(degradedCheck.httpStatus, 503)
    assert.equal(degradedCheck.isMockMode, false)
    assert.deepEqual(degradedCheck.health, degradedPayload)

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'internal_error', detail: 'Boom' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    await assert.rejects(
      () => healthApi.check(),
      (err: unknown) => err instanceof ApiError && err.status === 500 && err.message === 'Boom',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('calendarRepository isolates seed fixtures to mock mode and keeps real mode empty by default', () => {
  const originalWindow = (globalThis as { window?: unknown }).window
  const store = new Map<string, string>()
  ;(globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    },
  }

  try {
    assert.notEqual(getCalendarStorageKey('real'), getCalendarStorageKey('mock'))

    // Real mode starts completely empty with zero illustrative seed events
    const realInitial = calendarRepository.list('real')
    assert.deepEqual(realInitial, [])

    // Default mode is real (safe fallback)
    assert.deepEqual(calendarRepository.list(), [])

    // Mock mode seeds fixtures into its isolated storage key
    const mockEvents = calendarRepository.list('mock')
    assert.ok(mockEvents.length > 0)
    assert.deepEqual(calendarRepository.list('real'), [])

    // Real-mode creation persists only in real storage and filters cleanly by active service
    const createdGc = calendarRepository.create(
      {
        service: 'gamecut',
        title: 'Real GameCut upload deadline',
        date: '2026-12-30',
        type: 'deadline',
      },
      'real',
    )
    const createdCa = calendarRepository.create(
      {
        service: 'codeacademy',
        title: 'Real CodeAcademy script review',
        date: '2026-12-31',
        type: 'reminder',
      },
      'real',
    )

    const realAfter = calendarRepository.list('real')
    assert.equal(realAfter.length, 2)
    assert.deepEqual(
      filterEventsByScope(realAfter, 'gamecut').map((e) => e.id),
      [createdGc.id],
    )
    assert.deepEqual(
      filterEventsByScope(realAfter, 'codeacademy').map((e) => e.id),
      [createdCa.id],
    )

    // Mock mode supports completed & cancelled status updates and excludes them from upcoming
    const mockTarget = calendarRepository.list('mock')[0]
    const cancelled = calendarRepository.update(mockTarget.id, { status: 'cancelled' }, 'mock')
    assert.equal(cancelled?.status, 'cancelled')
    assert.equal(cancelled?.completed, false)
    const upcoming = getUpcomingEvents(calendarRepository.list('mock'), '2026-01-01', 20)
    assert.equal(upcoming.some((e) => e.id === mockTarget.id), false)
  } finally {
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})

test('calendarAdapter converts local date/time across IANA timezones and DST boundaries without UTC drift', () => {
  // Winter PST (UTC-8)
  const pstUtc = localDateTimeToUtcIso('2026-12-28', '10:00', 'America/Los_Angeles')
  assert.equal(pstUtc, '2026-12-28T18:00:00Z')
  assert.deepEqual(utcIsoToLocalParts(pstUtc, 'America/Los_Angeles'), {
    date: '2026-12-28',
    time: '10:00',
  })

  // Summer PDT (UTC-7)
  const pdtUtc = localDateTimeToUtcIso('2026-07-15', '10:00', 'America/Los_Angeles')
  assert.equal(pdtUtc, '2026-07-15T17:00:00Z')
  assert.deepEqual(utcIsoToLocalParts(pdtUtc, 'America/Los_Angeles'), {
    date: '2026-07-15',
    time: '10:00',
  })

  // Eastern time round-trip crossing UTC midnight
  const nyLateUtc = localDateTimeToUtcIso('2026-12-28', '21:30', 'America/New_York')
  assert.equal(nyLateUtc, '2026-12-29T02:30:00Z')
  assert.deepEqual(utcIsoToLocalParts(nyLateUtc, 'America/New_York'), {
    date: '2026-12-28',
    time: '21:30',
  })

  // Range covers exact start/end of local calendar days in target timezone
  const range = buildUtcDateRange('2026-12-01', '2026-12-31', 'America/Los_Angeles')
  assert.equal(range.startAtFrom, '2026-12-01T08:00:00Z')
  assert.equal(range.startAtTo, '2027-01-01T07:59:59.999Z')
})

test('calendarAdapter maps IDs, metadata, services, event types, and statuses losslessly', () => {
  assert.equal(toBackendEventType('target'), 'milestone')
  assert.equal(toBackendEventType('deadline'), 'deadline')
  assert.equal(toBackendEventType('reminder'), 'reminder')
  assert.equal(toFrontendEventType('milestone'), 'target')
  assert.equal(toFrontendEventType('production'), 'reminder')
  assert.equal(formatServiceLabel('developerhub'), 'DeveloperHub')

  const backendEvent: BackendCalendarEvent = {
    id: 42,
    title: 'Edit pass for launch video',
    description: 'Trim intro pacing',
    service: 'developerhub',
    event_type: 'production',
    status: 'completed',
    start_at: '2026-12-28T18:00:00Z',
    end_at: '2026-12-28T19:00:00Z',
    all_day: false,
    timezone: 'America/Los_Angeles',
    location: 'Studio A',
    external_url: 'https://example.com/brief',
    source_type: 'gamecut_deliverable',
    source_id: 'DEL-42',
    metadata_json: {
      linkedEntityType: 'gamecut_deliverable',
      linkedEntityId: 'DEL-42',
      visibility: 'unlisted',
    },
    created_at: '2026-12-20T12:00:00Z',
    updated_at: '2026-12-21T12:00:00Z',
  }

  const fe = toFrontendCalendarEvent(backendEvent)
  assert.equal(fe.id, '42')
  assert.equal(fe.service, 'developerhub')
  assert.equal(fe.date, '2026-12-28')
  assert.equal(fe.time, '10:00')
  assert.equal(fe.notes, 'Trim intro pacing')
  assert.equal(fe.createdAt, '2026-12-20T12:00:00Z')
  assert.equal(fe.completed, true)
  assert.equal(fe.status, 'completed')
  assert.equal(fe.backendEventType, 'production')
  assert.equal(getEventTypeLabel(fe), 'production')
  assert.deepEqual(fe.meta?.linkedEntityId, 'DEL-42')

  // Editing title without changing fallback type preserves original backend event_type
  const titlePatch = toBackendUpdatePayload(
    { title: 'Updated launch edit', type: 'reminder' },
    fe,
    'America/Los_Angeles',
  )
  assert.equal(titlePatch.event_type, 'production')
  assert.equal(titlePatch.description, undefined)

  // Clearing notes/time sends explicit null description and all_day=true
  const clearPatch = toBackendUpdatePayload(
    { notes: '', time: '' },
    fe,
    'America/Los_Angeles',
  )
  assert.equal(clearPatch.description, null)
  assert.equal(clearPatch.all_day, true)
  assert.equal(clearPatch.start_at, '2026-12-28T08:00:00Z')

  // Create payload maps target -> milestone and links deliverable source pair
  const createPayload = toBackendCreatePayload(
    {
      service: 'gamecut',
      title: 'Publish highlight cut',
      date: '2026-12-30',
      type: 'target',
      notes: 'All-day target',
      meta: {
        linkedEntityType: 'gamecut_deliverable',
        linkedEntityId: 'DEL-99',
      },
    },
    'UTC',
  )
  assert.equal(createPayload.event_type, 'milestone')
  assert.equal(createPayload.all_day, true)
  assert.equal(createPayload.start_at, '2026-12-30T00:00:00Z')
  assert.equal(createPayload.source_type, 'gamecut_deliverable')
  assert.equal(createPayload.source_id, 'DEL-99')
  assert.equal(isStatusOnlyUpdate({ completed: true }), true)
  assert.equal(isStatusOnlyUpdate({ status: 'cancelled' }), true)
  assert.equal(isStatusOnlyUpdate({ status: 'cancelled', title: 'Renamed' }), false)
})

test('calendarApi executes CRUD, status, range-filtered list, pagination, and surfaces API errors', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: unknown }> = []

  const sampleBackend = (overrides: Partial<BackendCalendarEvent> = {}): BackendCalendarEvent => ({
    id: 7,
    title: 'Sprint milestone',
    description: 'Finalize video plan',
    service: 'codeacademy',
    event_type: 'milestone',
    status: 'scheduled',
    start_at: '2026-12-28T18:00:00Z',
    end_at: null,
    all_day: false,
    timezone: 'America/Los_Angeles',
    location: null,
    external_url: null,
    source_type: null,
    source_id: null,
    metadata_json: null,
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
    ...overrides,
  })

  try {
    // listEvents with date-range filtering
    globalThis.fetch = (async (input, init) => {
      const url = String(input)
      calls.push({ url, method: init?.method ?? 'GET' })
      return new Response(
        JSON.stringify({ items: [sampleBackend()], total: 1, limit: 200, offset: 0 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const listRes = await calendarApi.listEvents({
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      timeZone: 'America/Los_Angeles',
      service: 'codeacademy',
    })
    assert.equal(listRes.total, 1)
    assert.equal(listRes.items[0].id, '7')
    assert.equal(listRes.items[0].type, 'target')
    assert.match(calls[0].url, /^\/api\/calendar\/events\?/)
    assert.ok(calls[0].url.includes('start_at_from=2026-12-01T08%3A00%3A00Z'))
    assert.ok(calls[0].url.includes('start_at_to=2027-01-01T07%3A59%3A59.999Z'))
    assert.ok(calls[0].url.includes('service=codeacademy'))

    // createEvent (POST)
    globalThis.fetch = (async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url: String(input), method: init?.method ?? 'GET', body })
      return new Response(JSON.stringify(sampleBackend()), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const created = await calendarApi.createEvent(
      {
        service: 'codeacademy',
        title: 'Sprint milestone',
        date: '2026-12-28',
        time: '10:00',
        type: 'target',
        notes: 'Finalize video plan',
      },
      'America/Los_Angeles',
    )
    assert.equal(created.id, '7')
    assert.equal(calls[1].method, 'POST')
    assert.equal(calls[1].url, '/api/calendar/events')
    assert.equal((calls[1].body as { event_type: string }).event_type, 'milestone')
    assert.equal((calls[1].body as { start_at: string }).start_at, '2026-12-28T18:00:00Z')

    // updateEvent (PATCH)
    globalThis.fetch = (async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url: String(input), method: init?.method ?? 'GET', body })
      return new Response(JSON.stringify(sampleBackend({ title: 'Updated milestone' })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const updated = await calendarApi.updateEvent('7', { title: 'Updated milestone' }, created)
    assert.equal(updated.title, 'Updated milestone')
    assert.equal(calls[2].method, 'PATCH')
    assert.equal(calls[2].url, '/api/calendar/events/7')

    // updateEventStatus (PATCH /status)
    globalThis.fetch = (async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url: String(input), method: init?.method ?? 'GET', body })
      return new Response(JSON.stringify(sampleBackend({ status: 'cancelled' })), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const cancelled = await calendarApi.updateEventStatus('7', 'cancelled')
    assert.equal(cancelled.status, 'cancelled')
    assert.equal(cancelled.completed, false)
    assert.equal(calls[3].url, '/api/calendar/events/7/status')
    assert.deepEqual(calls[3].body, { status: 'cancelled' })

    // deleteEvent (DELETE 204)
    globalThis.fetch = (async (input, init) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' })
      return new Response(null, { status: 204 })
    }) as typeof fetch

    await calendarApi.deleteEvent('7')
    assert.equal(calls[4].method, 'DELETE')
    assert.equal(calls[4].url, '/api/calendar/events/7')

    // Error propagation (409 conflict & 422 validation)
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'conflict', detail: 'Duplicate source event' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch

    await assert.rejects(
      () =>
        calendarApi.createEvent({
          service: 'gamecut',
          title: 'Dup',
          date: '2026-12-28',
          type: 'reminder',
        }),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'conflict',
    )

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          detail: [{ loc: ['body', 'timezone'], msg: 'Invalid IANA timezone', type: 'value_error' }],
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch

    await assert.rejects(
      () => calendarApi.updateEventStatus('7', 'completed'),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.message === 'timezone: Invalid IANA timezone',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('codeAcademyAdapter normalizes payloads, sorts workflow stages, and respects stage rules', () => {
  assert.deepEqual(toBackendTopicPayload({ title: '  React Hooks  ', description: '   ' }), {
    title: 'React Hooks',
    description: null,
  })

  assert.deepEqual(
    toBackendContentPayload({
      topic_id: 3,
      title: '  Deep Dive  ',
      description: '',
      content_type: 'long_form',
      target_duration_seconds: 600,
    }),
    {
      topic_id: 3,
      title: 'Deep Dive',
      description: null,
      content_type: 'long_form',
      target_duration_seconds: 600,
    },
  )

  assert.equal(normalizeTargetDuration(''), null)
  assert.equal(normalizeTargetDuration('120'), 120)
  assert.throws(() => normalizeTargetDuration(0), /positive whole number/)
  assert.throws(() => normalizeTargetDuration(12.5), /positive whole number/)

  const makeStage = (overrides: Partial<BackendWorkflowStageInstance>): BackendWorkflowStageInstance => ({
    id: 1,
    workflow_instance_id: 10,
    stage_key: 'stage',
    name: 'Stage',
    description: null,
    position: 1,
    execution_type: 'manual',
    completion_criteria: null,
    is_required: true,
    requires_approval: false,
    status: 'pending',
    notes: null,
    depends_on_stage_instance_ids: [],
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
    ...overrides,
  })

  const adapted = adaptWorkflowInstance({
    id: 10,
    production_run_id: 5,
    template_id: 1,
    template_name: 'Tutorial',
    template_version: 2,
    status: 'active',
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
    stage_instances: [
      makeStage({ id: 30, stage_key: 'review', name: 'Review', position: 2, requires_approval: true, depends_on_stage_instance_ids: [20, 21] }),
      makeStage({ id: 21, stage_key: 'edit', name: 'Edit', position: 1, is_required: false, status: 'in_progress' }),
      makeStage({ id: 20, stage_key: 'script', name: 'Script', position: 1, status: 'completed' }),
    ],
  })

  assert.deepEqual(
    adapted.stages.map((s) => s.id),
    [20, 21, 30],
  )
  assert.deepEqual(
    getIncompletePrerequisites(adapted.stages[2], adapted.stages).map((s) => s.stage_key),
    ['edit'],
  )

  // resolveStageTransitionStatus respects requires_approval
  assert.equal(resolveStageTransitionStatus('complete', { requires_approval: false }), 'completed')
  assert.equal(resolveStageTransitionStatus('complete', { requires_approval: true }), 'awaiting_approval')
  assert.equal(resolveStageTransitionStatus('approve', { requires_approval: true }), 'completed')

  // getAvailableStageActions enforces is_required & requires_approval
  const requiredPending: WorkflowStage = { ...adapted.stages[0], status: 'pending', is_required: true }
  assert.deepEqual(
    getAvailableStageActions(requiredPending).map((a) => a.action),
    ['start'],
  )
  const optionalInProgress: WorkflowStage = { ...adapted.stages[1], status: 'in_progress', is_required: false, requires_approval: false }
  assert.deepEqual(
    getAvailableStageActions(optionalInProgress).map((a) => [a.action, a.label, a.targetStatus]),
    [
      ['complete', 'Complete', 'completed'],
      ['fail', 'Fail', 'failed'],
      ['skip', 'Skip', 'skipped'],
    ],
  )
  const approvalInProgress: WorkflowStage = { ...adapted.stages[2], status: 'in_progress', requires_approval: true }
  assert.deepEqual(
    getAvailableStageActions(approvalInProgress).map((a) => [a.action, a.label, a.targetStatus]),
    [
      ['complete', 'Request approval', 'awaiting_approval'],
      ['fail', 'Fail', 'failed'],
    ],
  )
  const awaitingApproval: WorkflowStage = { ...adapted.stages[2], status: 'awaiting_approval', requires_approval: true }
  assert.deepEqual(
    getAvailableStageActions(awaitingApproval).map((a) => [a.action, a.label]),
    [
      ['start', 'Reopen'],
      ['approve', 'Approve'],
      ['fail', 'Fail'],
    ],
  )
})

test('codeAcademyApi uses unified paths, paginates lists, handles 404 workflows, and surfaces errors', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: unknown }> = []

  const makeTopic = (id: number): Topic => ({
    id,
    title: `Topic ${id}`,
    description: null,
    status: 'active',
  })
  const makeContent = (id: number): ContentPiece => ({
    id,
    topic_id: 1,
    title: `Content ${id}`,
    description: null,
    content_type: 'long_form',
    target_duration_seconds: 300,
    status: 'planned',
  })
  const makeRun = (id: number): BackendProductionRun => ({
    id,
    content_piece_id: 1,
    run_number: 1,
    status: 'planned',
    notes: null,
    started_at: null,
    completed_at: null,
    created_at: '2026-12-27T00:00:00Z',
  })

  try {
    // Multi-page pagination on listAllTopics
    globalThis.fetch = (async (input, init) => {
      const url = String(input)
      calls.push({ url, method: init?.method ?? 'GET' })
      if (url.includes('offset=0')) {
        return new Response(
          JSON.stringify({ items: [makeTopic(1), makeTopic(2)], total: 3, limit: 200, offset: 0 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ items: [makeTopic(3)], total: 3, limit: 200, offset: 2 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const allTopics = await codeAcademyApi.listAllTopics({ status: 'active' })
    assert.deepEqual(
      allTopics.map((t) => t.id),
      [1, 2, 3],
    )
    assert.equal(calls.length, 2)
    assert.ok(calls[0].url.startsWith('/api/codeacademy/topics?'))
    assert.ok(calls[0].url.includes('status=active'))
    assert.ok(calls[1].url.includes('offset=2'))

    // Multi-page pagination on listAllContentPieces
    calls.length = 0
    globalThis.fetch = (async (input, init) => {
      const url = String(input)
      calls.push({ url, method: init?.method ?? 'GET' })
      if (url.includes('offset=0')) {
        return new Response(
          JSON.stringify({ items: [makeContent(10)], total: 2, limit: 200, offset: 0 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ items: [makeContent(11)], total: 2, limit: 200, offset: 1 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const allContent = await codeAcademyApi.listAllContentPieces({ topicId: 1 })
    assert.deepEqual(
      allContent.map((c) => c.id),
      [10, 11],
    )
    assert.ok(calls[0].url.startsWith('/api/codeacademy/content-pieces?'))
    assert.ok(calls[0].url.includes('topic_id=1'))

    // createContentPiece normalizes blank description to null
    calls.length = 0
    globalThis.fetch = (async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url: String(input), method: init?.method ?? 'GET', body })
      return new Response(JSON.stringify(makeContent(99)), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    await codeAcademyApi.createContentPiece({
      topic_id: 1,
      title: '  New Piece  ',
      description: '   ',
      content_type: 'short',
      target_duration_seconds: null,
    })
    assert.equal(calls[0].method, 'POST')
    assert.equal(calls[0].url, '/api/codeacademy/content-pieces')
    assert.deepEqual(calls[0].body, {
      topic_id: 1,
      title: 'New Piece',
      description: null,
      content_type: 'short',
      target_duration_seconds: null,
    })

    // createProductionRun hits nested endpoint
    calls.length = 0
    globalThis.fetch = (async (input, init) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' })
      return new Response(JSON.stringify(makeRun(5)), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const run = await codeAcademyApi.createProductionRun(99)
    assert.equal(calls[0].url, '/api/codeacademy/content-pieces/99/production-runs')
    assert.equal(run.workflow_instance, null)

    // getWorkflowForRun returns null ONLY on 404
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'not_found', detail: 'No workflow' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch
    assert.equal(await codeAcademyApi.getWorkflowForRun(5), null)

    // getWorkflowForRun rethrows 500
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'internal_error', detail: 'Server down' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch
    await assert.rejects(
      () => codeAcademyApi.getWorkflowForRun(5),
      (err: unknown) => err instanceof ApiError && err.status === 500 && err.message === 'Server down',
    )

    // transitionStage sends exact target status and propagates 409 / 422
    calls.length = 0
    globalThis.fetch = (async (input, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url: String(input), method: init?.method ?? 'GET', body })
      return new Response(
        JSON.stringify({
          id: 42,
          workflow_instance_id: 10,
          stage_key: 'review',
          name: 'Review',
          description: null,
          position: 4,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: true,
          status: 'awaiting_approval',
          notes: null,
          depends_on_stage_instance_ids: [],
          created_at: '2026-12-27T00:00:00Z',
          updated_at: '2026-12-27T00:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const transitioned = await codeAcademyApi.transitionStage(
      10,
      { id: 42, requires_approval: true },
      'complete',
    )
    assert.equal(transitioned.status, 'awaiting_approval')
    assert.equal(calls[0].method, 'PATCH')
    assert.equal(calls[0].url, '/api/codeacademy/workflows/10/stages/42')
    assert.equal((calls[0].body as { status: string }).status, 'awaiting_approval')

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'conflict', detail: 'Workflow already exists' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch
    await assert.rejects(
      () => codeAcademyApi.createWorkflowForRun(5, 1),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'conflict',
    )

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          detail: [{ loc: ['body', 'status'], msg: 'Prerequisite not completed', type: 'value_error' }],
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch
    await assert.rejects(
      () => codeAcademyApi.transitionStage(10, { id: 42, requires_approval: false }, 'complete'),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.message === 'status: Prerequisite not completed',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('mock API handler supports unified GameCut Core routes, constraints, and isolated legacy Vision Review routes', async () => {
  const handler = createMockApiHandler()

  // Games & Recordings paginated list/detail (file_verified defaults to false)
  const gamesRes = await invoke(handler, 'GET', '/api/gamecut/games?limit=10&offset=0')
  assert.equal(gamesRes.status, 200)
  const gamesPage = gamesRes.body as PaginatedResponse<BackendGame>
  assert.ok(gamesPage.total >= 1)
  const firstGame = gamesPage.items[0]

  const recsRes = await invoke(handler, 'GET', '/api/gamecut/recordings?limit=2&offset=0')
  assert.equal(recsRes.status, 200)
  const recsPage = recsRes.body as PaginatedResponse<BackendRecording>
  assert.ok(recsPage.total >= 1)
  assert.equal(recsPage.limit, 2)
  assert.equal(recsPage.offset, 0)
  const firstRec = recsPage.items[0]
  assert.equal(firstRec.file_verified, false)

  const recDetail = await invoke(handler, 'GET', `/api/gamecut/recordings/${firstRec.id}`)
  assert.equal(recDetail.status, 200)
  assert.equal((recDetail.body as BackendRecording).id, firstRec.id)

  const missingRec = await invoke(handler, 'GET', '/api/gamecut/recordings/999999')
  assert.equal(missingRec.status, 404)

  // Filtered recordings query
  const filteredRecs = await invoke(
    handler,
    'GET',
    `/api/gamecut/recordings?availability=${firstRec.availability}&search=${encodeURIComponent(firstRec.filename.slice(0, 4))}`,
  )
  assert.equal(filteredRecs.status, 200)
  assert.ok((filteredRecs.body as PaginatedResponse<BackendRecording>).items.some((r) => r.id === firstRec.id))

  // Project CRUD with 404 missing game & 409 slug conflict
  const missingGameProj = await invoke(handler, 'POST', '/api/gamecut/projects', {
    name: 'Orphan Project',
    game_id: 999999,
  })
  assert.equal(missingGameProj.status, 404)

  const createdProj = await invoke(handler, 'POST', '/api/gamecut/projects', {
    name: 'Core Integration Pack',
    slug: 'core-integration-pack',
    game_id: firstGame.id,
    status: 'active',
  })
  assert.equal(createdProj.status, 201)
  const projBody = createdProj.body as BackendProject
  assert.equal(projBody.slug, 'core-integration-pack')

  const dupSlugProj = await invoke(handler, 'POST', '/api/gamecut/projects', {
    name: 'Duplicate Slug',
    slug: 'core-integration-pack',
  })
  assert.equal(dupSlugProj.status, 409)

  const secondProjRes = await invoke(handler, 'POST', '/api/gamecut/projects', {
    name: 'Sibling Project',
    slug: 'sibling-project-core',
  })
  assert.equal(secondProjRes.status, 201)
  const secondProj = secondProjRes.body as BackendProject

  const patchedProj = await invoke(handler, 'PATCH', `/api/gamecut/projects/${projBody.id}`, {
    name: 'Core Integration Pack Updated',
  })
  assert.equal(patchedProj.status, 200)
  assert.equal((patchedProj.body as BackendProject).name, 'Core Integration Pack Updated')

  // Attach/list/detach recordings (nested GET returns bare array, duplicate attach returns 409)
  const attachRes = await invoke(handler, 'POST', `/api/gamecut/projects/${projBody.id}/recordings`, {
    recording_id: firstRec.id,
    role: 'primary',
    sort_order: 1,
  })
  assert.equal(attachRes.status, 201)

  const dupAttach = await invoke(handler, 'POST', `/api/gamecut/projects/${projBody.id}/recordings`, {
    recording_id: firstRec.id,
  })
  assert.equal(dupAttach.status, 409)

  const projRecsRes = await invoke(handler, 'GET', `/api/gamecut/projects/${projBody.id}/recordings`)
  assert.equal(projRecsRes.status, 200)
  assert.equal(Array.isArray(projRecsRes.body), true)
  assert.equal((projRecsRes.body as Array<{ recording_id: number }>).length, 1)

  // Deliverables nested + top-level CRUD
  const nestedDel = await invoke(handler, 'POST', `/api/gamecut/projects/${projBody.id}/deliverables`, {
    title: 'Core Main Cut',
    deliverable_type: 'full_video',
    aspect_ratio: '16:9',
  })
  assert.equal(nestedDel.status, 201)
  const delBody = nestedDel.body as BackendDeliverable

  const projDelsRes = await invoke(handler, 'GET', `/api/gamecut/projects/${projBody.id}/deliverables`)
  assert.equal(projDelsRes.status, 200)
  assert.equal(Array.isArray(projDelsRes.body), true)
  assert.equal((projDelsRes.body as BackendDeliverable[]).length, 1)

  const topDelsRes = await invoke(handler, 'GET', `/api/gamecut/deliverables?project_id=${projBody.id}`)
  assert.equal(topDelsRes.status, 200)
  assert.equal((topDelsRes.body as PaginatedResponse<BackendDeliverable>).total, 1)

  const patchedDel = await invoke(handler, 'PATCH', `/api/gamecut/deliverables/${delBody.id}`, {
    review_done: true,
    lifecycle: 'done',
  })
  assert.equal(patchedDel.status, 200)
  assert.equal((patchedDel.body as BackendDeliverable).review_done, true)

  // Productions: auto-increment run_number, duplicate run_number 409, cross-project deliverable 422
  const crossDelProd = await invoke(handler, 'POST', '/api/gamecut/productions', {
    project_id: secondProj.id,
    deliverable_id: delBody.id,
    name: 'Invalid Cross-Project Run',
  })
  assert.equal(crossDelProd.status, 422)

  const prod1Res = await invoke(handler, 'POST', '/api/gamecut/productions', {
    project_id: projBody.id,
    deliverable_id: delBody.id,
    name: 'Metadata Run 1',
  })
  assert.equal(prod1Res.status, 201)
  const prod1 = prod1Res.body as BackendProduction
  assert.equal(prod1.run_number, 1)

  const prod2Res = await invoke(handler, 'POST', '/api/gamecut/productions', {
    project_id: projBody.id,
    name: 'Metadata Run 2',
  })
  assert.equal(prod2Res.status, 201)
  assert.equal((prod2Res.body as BackendProduction).run_number, 2)

  const dupRunNum = await invoke(handler, 'POST', '/api/gamecut/productions', {
    project_id: projBody.id,
    run_number: 1,
    name: 'Duplicate Run Number',
  })
  assert.equal(dupRunNum.status, 409)

  // Production jobs & attempts (metadata tracking only)
  const jobRes = await invoke(handler, 'POST', `/api/gamecut/productions/${prod1.id}/jobs`, {
    job_key: 'encode-main',
    job_type: 'encode',
  })
  assert.equal(jobRes.status, 201)
  const jobId = (jobRes.body as { id: number }).id

  const dupJobKey = await invoke(handler, 'POST', `/api/gamecut/productions/${prod1.id}/jobs`, {
    job_key: 'encode-main',
    job_type: 'encode',
  })
  assert.equal(dupJobKey.status, 409)

  const patchedJob = await invoke(handler, 'PATCH', `/api/gamecut/production-jobs/${jobId}`, {
    status: 'running',
    progress_pct: 40,
  })
  assert.equal(patchedJob.status, 200)
  assert.equal((patchedJob.body as { status: string; progress_pct: number }).progress_pct, 40)

  const attemptRes = await invoke(handler, 'POST', `/api/gamecut/production-jobs/${jobId}/attempts`, {
    status: 'running',
    worker_id: 'mock-worker-1',
  })
  assert.equal(attemptRes.status, 201)
  assert.equal((attemptRes.body as { attempt_number: number }).attempt_number, 1)

  const jobsList = await invoke(handler, 'GET', `/api/gamecut/production-jobs?production_id=${prod1.id}`)
  assert.equal(jobsList.status, 200)
  assert.equal((jobsList.body as PaginatedResponse<unknown>).total, 1)

  // Detach recording and cascade delete project
  const detachRes = await invoke(
    handler,
    'DELETE',
    `/api/gamecut/projects/${projBody.id}/recordings/${firstRec.id}`,
  )
  assert.equal(detachRes.status, 204)

  const delProjRes = await invoke(handler, 'DELETE', `/api/gamecut/projects/${projBody.id}`)
  assert.equal(delProjRes.status, 204)
  assert.equal((await invoke(handler, 'GET', `/api/gamecut/deliverables/${delBody.id}`)).status, 404)
  assert.equal((await invoke(handler, 'GET', `/api/gamecut/productions/${prod1.id}`)).status, 404)

  // Unified Vision Review route and legacy mock review-projects/renders routes remain available in mock mode
  assert.equal((await invoke(handler, 'GET', '/api/gamecut/vision-review/state')).status, 200)
  assert.equal((await invoke(handler, 'GET', '/api/gamecut/api/review-projects')).status, 200)
  assert.equal((await invoke(handler, 'GET', '/api/gamecut/api/renders')).status, 200)
})

test('gameCutAdapter maps media metadata, avoids fabricating game_title, sorts collections, and validates payloads', () => {
  const baseRec: BackendRecording = {
    id: 1,
    game_id: 10,
    storage_volume_id: 2,
    filename: 'boss_fight.mkv',
    original_filename: 'boss_fight.mkv',
    relative_path: 'clips/boss_fight.mkv',
    duration_seconds: 120,
    file_size_bytes: 500_000,
    sha256: 'abc',
    availability: 'online',
    review_status: 'unreviewed',
    recorded_at: null,
    ingested_at: null,
    is_deleted: false,
    file_verified: false,
    notes: null,
    media_metadata: {
      id: 1,
      recording_id: 1,
      container_format: 'mkv',
      video_codec: 'hevc',
      width: 3840,
      height: 2160,
      fps_num: 60,
      fps_den: 1,
      fps: 60,
      pixel_format: 'yuv420p10le',
      color_space: 'bt2020nc',
      color_transfer: 'smpte2084',
      color_primaries: 'bt2020',
      bit_depth: 10,
      is_hdr: true,
      hdr_format: 'HDR10',
      video_bitrate_bps: null,
      audio_codec: 'aac',
      audio_channels: 2,
      audio_sample_rate: 48000,
      audio_bitrate_bps: null,
      audio_track_count: 1,
      subtitle_track_count: 0,
      probe_tool: 'ffprobe',
      probe_version: '7.0',
      probed_at: '2026-12-27T00:00:00Z',
    },
    file_versions: [
      {
        id: 1,
        recording_id: 1,
        version_number: 1,
        role: 'source',
        storage_volume_id: 2,
        relative_path: 'clips/boss_fight.mkv',
        file_size_bytes: 500_000,
        sha256: 'abc',
        availability: 'online',
        notes: null,
        created_at: '2026-12-27T00:00:00Z',
      },
      {
        id: 2,
        recording_id: 1,
        version_number: 2,
        role: 'proxy',
        storage_volume_id: 2,
        relative_path: 'proxies/boss_fight.mp4',
        file_size_bytes: 50_000,
        sha256: 'def',
        availability: 'online',
        notes: null,
        created_at: '2026-12-27T01:00:00Z',
      },
    ],
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  }

  const adaptedHdr = adaptRecording(baseRec)
  assert.deepEqual(adaptedHdr.video, {
    width: 3840,
    height: 2160,
    resolution_label: '3840 × 2160',
    codec: 'hevc',
  })
  const adaptedLabeled = adaptRecording({
    ...baseRec,
    media_metadata: { ...baseRec.media_metadata!, resolution_label: '4K' },
  })
  assert.equal(adaptedLabeled.video?.resolution_label, '4K')
  assert.deepEqual(adaptedHdr.hdr, { type: 'HDR10' })
  assert.deepEqual(
    adaptedHdr.file_versions?.map((v) => v.version_number),
    [2, 1],
  )

  const adaptedFallbackHdr = adaptRecording({
    ...baseRec,
    media_metadata: { ...baseRec.media_metadata!, hdr_format: null, is_hdr: true },
  })
  assert.deepEqual(adaptedFallbackHdr.hdr, { type: 'HDR' })

  const adaptedNoMeta = adaptRecording({ ...baseRec, media_metadata: null })
  assert.equal(adaptedNoMeta.video, undefined)
  assert.equal(adaptedNoMeta.hdr, undefined)

  // adaptProject: derives game_title strictly from lookup map, recordings_count from recordings.length, sorts lists
  const backendProject: BackendProject = {
    id: 5,
    game_id: 10,
    name: 'Elden Run',
    slug: 'elden-run',
    description: null,
    creative_direction: null,
    editing_preferences: null,
    status: 'active',
    target_publish_at: null,
    recordings: [
      { id: 2, project_id: 5, recording_id: 102, sort_order: 2, role: 'b_roll', notes: null, created_at: '2026-12-27T00:00:00Z' },
      { id: 1, project_id: 5, recording_id: 101, sort_order: 1, role: 'primary', notes: null, created_at: '2026-12-27T00:00:00Z' },
    ],
    deliverables: [
      {
        id: 20,
        project_id: 5,
        title: 'Short',
        deliverable_type: 'short',
        description: null,
        editing_instructions: null,
        aspect_ratio: '9:16',
        target_duration_seconds: 55,
        target_resolution: null,
        lifecycle: 'planned',
        review_done: false,
        platform: 'youtube',
        sort_order: 2,
        scheduled_for: null,
        published_at: null,
        external_video_id: null,
        external_url: null,
        created_at: '2026-12-27T00:00:00Z',
        updated_at: '2026-12-27T00:00:00Z',
      },
      {
        id: 10,
        project_id: 5,
        title: 'Full Cut',
        deliverable_type: 'full_video',
        description: null,
        editing_instructions: null,
        aspect_ratio: '16:9',
        target_duration_seconds: 600,
        target_resolution: null,
        lifecycle: 'planned',
        review_done: false,
        platform: 'youtube',
        sort_order: 1,
        scheduled_for: null,
        published_at: null,
        external_video_id: null,
        external_url: null,
        created_at: '2026-12-27T00:00:00Z',
        updated_at: '2026-12-27T00:00:00Z',
      },
    ],
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  }

  const withoutLookup = adaptProject(backendProject)
  assert.equal(withoutLookup.game_title, undefined)
  assert.equal(withoutLookup.recordings_count, 2)
  assert.deepEqual(
    withoutLookup.recordings?.map((r) => r.id),
    [1, 2],
  )
  assert.deepEqual(
    withoutLookup.deliverables?.map((d) => d.id),
    [10, 20],
  )

  const withLookup = adaptProject(backendProject, new Map([[10, 'Elden Ring']]))
  assert.equal(withLookup.game_title, 'Elden Ring')

  // adaptProduction sorts jobs ascending and attempts descending
  const adaptedProd = adaptProduction({
    id: 1,
    project_id: 5,
    deliverable_id: 10,
    analysis_plan_id: null,
    run_number: 1,
    name: 'Run 1',
    status: 'running',
    progress_pct: 50,
    output_path: null,
    output_size_bytes: null,
    error_message: null,
    started_at: null,
    completed_at: null,
    jobs: [
      {
        id: 2,
        production_id: 1,
        job_key: 'b',
        job_type: 'encode',
        status: 'queued',
        sort_order: 2,
        priority: 0,
        max_attempts: 3,
        progress_pct: 0,
        payload_json: null,
        result_json: null,
        last_error: null,
        started_at: null,
        completed_at: null,
        attempts: [],
        created_at: '2026-12-27T00:00:00Z',
        updated_at: '2026-12-27T00:00:00Z',
      },
      {
        id: 1,
        production_id: 1,
        job_key: 'a',
        job_type: 'probe',
        status: 'succeeded',
        sort_order: 1,
        priority: 0,
        max_attempts: 3,
        progress_pct: 100,
        payload_json: null,
        result_json: null,
        last_error: null,
        started_at: null,
        completed_at: null,
        attempts: [
          { id: 1, production_job_id: 1, attempt_number: 1, status: 'failed', worker_id: null, exit_code: 1, error_code: null, error_message: null, log_path: null, metrics_json: null, duration_ms: null, started_at: null, finished_at: null, created_at: '2026-12-27T00:00:00Z' },
          { id: 2, production_job_id: 1, attempt_number: 2, status: 'succeeded', worker_id: null, exit_code: 0, error_code: null, error_message: null, log_path: null, metrics_json: null, duration_ms: null, started_at: null, finished_at: null, created_at: '2026-12-27T00:01:00Z' },
        ],
        created_at: '2026-12-27T00:00:00Z',
        updated_at: '2026-12-27T00:00:00Z',
      },
    ],
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  })
  assert.deepEqual(
    adaptedProd.jobs.map((j) => j.job_key),
    ['a', 'b'],
  )
  assert.deepEqual(
    adaptedProd.jobs[0].attempts.map((a) => a.attempt_number),
    [2, 1],
  )
  assert.equal(adaptDeliverable(backendProject.deliverables[0]).id, 20)

  // Payload normalization & validation
  assert.deepEqual(
    toBackendProjectCreatePayload({ name: '  My Pack  ', description: '   ', slug: '' }),
    {
      name: 'My Pack',
      game_id: null,
      slug: null,
      description: null,
      creative_direction: null,
      editing_preferences: null,
      status: 'draft',
      target_publish_at: null,
    },
  )
  assert.throws(() => toBackendProjectCreatePayload({ name: '   ' }), /Project name is required/)
  assert.throws(() => toBackendProjectUpdatePayload({ name: '' }), /Project name is required/)
  assert.equal(
    toBackendDeliverableCreatePayload({ title: 'Clip', deliverable_type: 'short' }).aspect_ratio,
    '9:16',
  )
  assert.throws(() => normalizePositiveInt(0), /positive whole number/)
  assert.throws(() => normalizeProgressPct(101), /between 0 and 100/)
  assert.throws(() => toBackendProductionCreatePayload({ project_id: 1, name: '  ' }), /Production name is required/)
})

test('gameCutApi paginates unified endpoints, propagates errors, and omits unsupported execution methods', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string }> = []

  const makeRec = (id: number): BackendRecording => ({
    id,
    game_id: null,
    storage_volume_id: 1,
    filename: `rec-${id}.mkv`,
    original_filename: null,
    relative_path: `rec-${id}.mkv`,
    duration_seconds: 60,
    file_size_bytes: 1024,
    sha256: null,
    availability: 'online',
    review_status: 'unreviewed',
    recorded_at: null,
    ingested_at: null,
    is_deleted: false,
    file_verified: false,
    notes: null,
    media_metadata: null,
    file_versions: [],
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  })

  const makeProj = (id: number): BackendProject => ({
    id,
    game_id: 7,
    name: `Project ${id}`,
    slug: `project-${id}`,
    description: null,
    creative_direction: null,
    editing_preferences: null,
    status: 'active',
    target_publish_at: null,
    recordings: [],
    deliverables: [],
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  })

  try {
    // Unsupported execution capabilities must NOT exist on gameCutApi
    const apiSurface = gameCutApi as Record<string, unknown>
    for (const expected of ['listStorageVolumes', 'listStorageFiles', 'importRecordings', 'uploadRecording']) {
      assert.equal(expected in apiSurface, true, `Expected ${expected} to exist on gameCutApi`)
    }
    for (const forbidden of ['scanRecordings', 'renderVideo', 'retryRender', 'downloadOutput']) {
      assert.equal(forbidden in apiSurface, false, `Expected ${forbidden} to be absent from gameCutApi`)
    }

    // Multi-page pagination on listAllRecordings
    globalThis.fetch = (async (input, init) => {
      const url = String(input)
      calls.push({ url, method: init?.method ?? 'GET' })
      if (url.includes('offset=0')) {
        return new Response(JSON.stringify({ items: [makeRec(1)], total: 2, limit: 100, offset: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ items: [makeRec(2)], total: 2, limit: 100, offset: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const allRecs = await gameCutApi.listAllRecordings({ availability: 'online' })
    assert.deepEqual(
      allRecs.map((r) => r.id),
      [1, 2],
    )
    assert.equal(calls.length, 2)
    assert.ok(calls[0].url.startsWith('/api/gamecut/recordings?'))
    assert.ok(calls[0].url.includes('availability=online'))
    assert.ok(calls[1].url.includes('offset=1'))

    // Multi-page pagination on listAllProjects applies gameTitleById
    calls.length = 0
    globalThis.fetch = (async (input, init) => {
      const url = String(input)
      calls.push({ url, method: init?.method ?? 'GET' })
      if (url.includes('offset=0')) {
        return new Response(JSON.stringify({ items: [makeProj(1)], total: 2, limit: 100, offset: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ items: [makeProj(2)], total: 2, limit: 100, offset: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const allProjs = await gameCutApi.listAllProjects({ status: 'active' }, new Map([[7, 'Hollow Knight']]))
    assert.deepEqual(
      allProjs.map((p) => [p.id, p.game_title]),
      [
        [1, 'Hollow Knight'],
        [2, 'Hollow Knight'],
      ],
    )
    assert.ok(calls[0].url.startsWith('/api/gamecut/projects?'))
    assert.ok(calls[0].url.includes('status=active'))

    // Error propagation for 404 / 409 / 422
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'not_found', detail: 'Recording not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch
    await assert.rejects(
      () => gameCutApi.getRecording(999),
      (err: unknown) => err instanceof ApiError && err.status === 404 && err.code === 'not_found',
    )

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'conflict', detail: 'Slug already exists' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch
    await assert.rejects(
      () => gameCutApi.createProject({ name: 'Dup', slug: 'dup' }),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'conflict',
    )

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ detail: [{ loc: ['body', 'deliverable_id'], msg: 'Cross-project deliverable', type: 'value_error' }] }),
        { status: 422, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch
    await assert.rejects(
      () => gameCutApi.createProduction({ project_id: 1, deliverable_id: 99, name: 'Bad' }),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.message === 'deliverable_id: Cross-project deliverable',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('visionReviewAdapter maps candidates, status tones, safe media URLs, timestamps, and annotation payloads losslessly', () => {
  const backendWithClip: BackendVisionReviewCandidate = {
    id: 1,
    candidate_key: 'C001',
    recording_id: 10,
    project_id: 2,
    deliverable_id: 5,
    gameplay_event_id: null,
    title: 'Boss opener',
    summary: 'Sharp combat sequence',
    review_status: 'needs_revision',
    decision: 'trim',
    source_start_seconds: 120,
    source_end_seconds: 180,
    review_clip_rel_path: 'clips/c001.mp4',
    thumbnail_rel_path: 'thumbs/c001.jpg',
    current_revision_number: 2,
    current_sha256: 'abc123',
    annotation_rel_path: 'annotations/C001.json',
    recording: null,
    project: { id: 2, name: 'Boss Pack', status: 'active' },
    deliverable: { id: 5, project_id: 2, title: 'Full Cut', deliverable_type: 'full_video', lifecycle: 'in_review' },
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  }

  const adapted = adaptCandidate(backendWithClip)
  assert.equal(adapted.candidate_key, 'C001')
  assert.equal(adapted.clip_offset_seconds, 120)
  assert.equal(adapted.clip_url, buildCandidateClipUrl('C001'))
  assert.equal(adapted.thumbnail_url, buildCandidateThumbnailUrl('C001'))
  assert.equal(adapted.recording_media_url, buildRecordingMediaUrl(10))
  assert.equal(adapted.window_duration_seconds, 60)
  assert.equal('recording_number' in adapted, false)
  assert.equal('provisional_category' in adapted, false)

  // Missing clip falls back to recording stream (offset = 0); missing thumbnail stays null
  const withoutAssets: BackendVisionReviewCandidate = {
    ...backendWithClip,
    review_clip_rel_path: null,
    thumbnail_rel_path: null,
  }
  const adaptedNoAssets = adaptCandidate(withoutAssets)
  assert.equal(getCandidateClipOffsetSeconds(withoutAssets), 0)
  assert.equal(adaptedNoAssets.clip_offset_seconds, 0)
  assert.equal(adaptedNoAssets.thumbnail_url, null)

  // Safe media URL guard rejects local filesystem paths and non-API schemes
  assert.equal(isSafeMediaUrl('/api/gamecut/vision-review/media/candidates/C001/clip'), true)
  assert.equal(isSafeMediaUrl('file:///Users/dev/video.mp4'), false)
  assert.equal(isSafeMediaUrl('/Users/dev/video.mp4'), false)
  assert.equal(isSafeMediaUrl('C:\\videos\\clip.mp4'), false)

  // Status tones & reopen eligibility (matching visionReviewAdapter UI tone tokens)
  assert.equal(getReviewStatusTone('pending'), 'warn')
  assert.equal(getReviewStatusTone('in_review'), 'info')
  assert.equal(getReviewStatusTone('approved'), 'ok')
  assert.equal(getReviewStatusTone('rejected'), 'danger')
  assert.equal(getReviewStatusTone('needs_revision'), 'accent')
  assert.equal(isReopenableStatus('approved'), true)
  assert.equal(isReopenableStatus('rejected'), true)
  assert.equal(isReopenableStatus('needs_revision'), true)
  assert.equal(isReopenableStatus('pending'), false)
  assert.equal(isReopenableStatus('in_review'), false)

  // Source <-> Clip timestamp conversion round-trips cleanly
  assert.equal(convertTimestamp(135, 120, 'source', 'clip'), 15)
  assert.equal(convertTimestamp(15, 120, 'clip', 'source'), 135)
  assert.equal(toDisplayTime(132.5, 120, 'clip'), '12.5')
  assert.equal(fromDisplayTime('12.5', 120, 'clip'), 132.5)

  // Deserializing clip-mode annotation normalizes internal segments to source seconds
  const stateResp: BackendAnnotationStateResponse = {
    candidate_key: 'C001',
    recording_id: 10,
    revision_number: 2,
    sha256: 'abc123',
    review_status: 'in_review',
    decision: 'keep',
    annotation_rel_path: 'annotations/C001.json',
    persisted: true,
    annotation: {
      schema_version: '1.0',
      candidate_key: 'C001',
      recording_id: 10,
      revision_number: 2,
      parent_sha256: 'prev',
      review_status: 'in_review',
      decision: 'keep',
      timestamp_mode: 'clip',
      summary_note: 'Clip mode check',
      notes: 'Preserve me',
      labels: ['combat', 'boss'],
      segments: [{ segment_id: 's1', action: 'keep', label: 'Intro', start_seconds: 5, end_seconds: 25, notes: 'Note' }],
      saved_at: '2026-12-27T00:00:00Z',
    },
  }
  const draft = annotationFromState(adapted, stateResp)
  assert.equal(draft.timestamp_mode, 'clip')
  assert.equal(draft.segments[0].start_seconds, 125)
  assert.equal(draft.segments[0].end_seconds, 145)

  // Serializing back to clip mode converts segments relative to clip offset and preserves all fields
  const payload = toBackendAnnotationSavePayload(adapted, draft, 'abc123', 'clip')
  assert.equal(payload.candidate_key, 'C001')
  assert.equal(payload.expected_sha256, 'abc123')
  assert.equal(payload.timestamp_mode, 'clip')
  assert.equal(payload.summary_note, 'Clip mode check')
  assert.equal(payload.notes, 'Preserve me')
  assert.deepEqual(payload.labels, ['combat', 'boss'])
  assert.equal(payload.segments[0].start_seconds, 5)
  assert.equal(payload.segments[0].end_seconds, 25)
  assert.equal(payload.segments[0].notes, 'Note')

  // Validation catches invalid ranges and out-of-window bounds
  assert.deepEqual(validateAnnotationDraft(adapted, draft), [])
  const rangeErrors = validateAnnotationDraft(adapted, {
    ...draft,
    segments: [{ segment_id: 'bad', action: 'keep', label: 'Bad', start_seconds: 150, end_seconds: 130, notes: null }],
  })
  assert.equal(rangeErrors.length, 1)
  assert.match(rangeErrors[0], /end_seconds must be greater than or equal to start_seconds/)
  const boundsErrors = validateAnnotationDraft(adapted, {
    ...draft,
    segments: [{ segment_id: 'oob', action: 'keep', label: 'OOB', start_seconds: 100, end_seconds: 195, notes: null }],
  })
  assert.equal(boundsErrors.length, 2)
  assert.match(boundsErrors[0], /precedes clip start/)
  assert.match(boundsErrors[1], /exceeds candidate end/)

  // Conflict parser extracts structured RevisionConflictError metadata
  const conflictErr = new ApiError(409, 'Version mismatch', {
    code: 'conflict',
    detail: 'Version mismatch',
    data: {
      code: 'conflict',
      detail: 'Version mismatch',
      current_sha256: 'server-sha',
      current_revision_number: 4,
      expected_sha256: 'client-sha',
    },
  })
  assert.deepEqual(parseConflictInfo(conflictErr), {
    message: 'Version mismatch',
    current_sha256: 'server-sha',
    current_revision_number: 4,
    expected_sha256: 'client-sha',
  })
  assert.equal(parseConflictInfo(new ApiError(500, 'Boom')), null)
})

test('visionReviewApi calls unified endpoints, surfaces 409 conflicts, and probes media headers', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: unknown }> = []

  const sampleCand: BackendVisionReviewCandidate = {
    id: 1,
    candidate_key: 'C001',
    recording_id: 10,
    project_id: null,
    deliverable_id: null,
    gameplay_event_id: null,
    title: 'Sample',
    summary: null,
    review_status: 'in_review',
    decision: 'keep',
    source_start_seconds: 0,
    source_end_seconds: 30,
    review_clip_rel_path: 'clips/c001.mp4',
    thumbnail_rel_path: null,
    current_revision_number: 1,
    current_sha256: 'sha-1',
    annotation_rel_path: 'annotations/C001.json',
    recording: null,
    project: null,
    deliverable: null,
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  }

  try {
    // getState hits /api/gamecut/vision-review/state
    globalThis.fetch = (async (input, init) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' })
      return new Response(
        JSON.stringify({
          candidates: [sampleCand],
          recordings: [],
          status_counts: { in_review: 1 },
          total_candidates: 1,
          media_roots_configured: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    const state = await visionReviewApi.getState({ projectId: 2 })
    assert.equal(calls[0].url, '/api/gamecut/vision-review/state?project_id=2')
    assert.equal(state.candidates[0].thumbnail_url, null)

    // saveAnnotation PUTs to /api/gamecut/vision-review/annotations and preserves 409 conflict metadata
    globalThis.fetch = (async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      return new Response(
        JSON.stringify({
          code: 'conflict',
          detail: 'Annotation version mismatch.',
          current_sha256: 'sha-server-2',
          current_revision_number: 2,
          expected_sha256: 'sha-1',
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      )
    }) as typeof fetch

    await assert.rejects(
      () =>
        visionReviewApi.saveAnnotation({
          candidate_key: 'C001',
          expected_sha256: 'sha-1',
          review_status: 'approved',
          decision: 'keep',
          timestamp_mode: 'source',
          notes: 'Unsaved local draft',
          labels: [],
          segments: [],
        }),
      (err: unknown) => {
        const info = parseConflictInfo(err)
        assert.ok(info)
        assert.equal(info.current_sha256, 'sha-server-2')
        assert.equal(info.current_revision_number, 2)
        assert.equal(info.expected_sha256, 'sha-1')
        return true
      },
    )
    assert.equal(calls[1].method, 'PUT')
    assert.equal(calls[1].url, '/api/gamecut/vision-review/annotations')

    // listRevisions, getRevision, reopenCandidate
    globalThis.fetch = (async (input, init) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' })
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch
    await visionReviewApi.listRevisions('C001')
    assert.equal(calls[2].url, '/api/gamecut/vision-review/candidates/C001/revisions')

    await visionReviewApi.getRevision('C001', 2)
    assert.equal(calls[3].url, '/api/gamecut/vision-review/candidates/C001/revisions/2')

    await visionReviewApi.reopenCandidate('C001', { expected_sha256: 'sha-1', summary_note: 'Reopen' })
    assert.equal(calls[4].method, 'POST')
    assert.equal(calls[4].url, '/api/gamecut/vision-review/candidates/C001/reopen')

    // probeMedia interprets Accept-Ranges and 503 unavailability
    globalThis.fetch = (async () =>
      new Response(null, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': '2048',
          'Content-Type': 'video/mp4',
        },
      })) as typeof fetch
    const okProbe = await visionReviewApi.probeMedia(buildCandidateClipUrl('C001'))
    assert.equal(okProbe.ok, true)
    assert.equal(okProbe.status, 200)
    assert.equal(okProbe.acceptRanges, 'bytes')
    assert.equal(okProbe.contentLength, 2048)
    assert.equal(okProbe.contentType, 'video/mp4')
    assert.match(okProbe.message, /Range supported/)

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 'volume_unavailable', detail: 'Root offline' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch
    const unavailProbe = await visionReviewApi.probeMedia(buildCandidateClipUrl('C001'))
    assert.equal(unavailProbe.ok, false)
    assert.equal(unavailProbe.status, 503)
    assert.match(unavailProbe.message, /503/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

function invokeRaw(
  handler: ReturnType<typeof createMockApiHandler>,
  method: string,
  url: string,
  rawBody: Uint8Array | string,
  reqHeaders: Record<string, string>,
): Promise<{ status: number; headers: Record<string, string>; body: unknown }> {
  return new Promise((resolve) => {
    const emitter = new EventEmitter()
    const req: MockRequest = {
      method,
      url,
      headers: reqHeaders,
      on: (event, listener) => {
        emitter.on(event, listener)
      },
    }
    const headers: Record<string, string> = {}
    const res: MockResponse = {
      statusCode: 200,
      setHeader: (name, value) => {
        headers[name.toLowerCase()] = value
      },
      end: (raw) => {
        let parsed: unknown = null
        if (raw) {
          try {
            parsed = JSON.parse(raw)
          } catch {
            parsed = raw
          }
        }
        resolve({ status: res.statusCode, headers, body: parsed })
      },
    }
    void handler(req, res, () => {
      resolve({ status: 0, headers, body: null })
    })
    queueMicrotask(() => {
      emitter.emit('data', rawBody)
      emitter.emit('end')
    })
  })
}

function buildMultipart(
  boundary: string,
  fields: Record<string, string>,
  file?: { filename: string; contentType: string; content: string },
): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(fields)) {
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
    )
  }
  if (file) {
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n${file.content}\r\n`,
    )
  }
  parts.push(`--${boundary}--\r\n`)
  return parts.join('')
}

test('gameCutAdapter validates video files and formats file sizes', () => {
  assert.equal(validateVideoFile({ name: 'session.mp4', size: 1024, type: 'video/mp4' }), null)
  assert.equal(validateVideoFile({ name: 'clip.MKV', size: 2048, type: '' }), null)
  assert.match(
    validateVideoFile({ name: 'notes.txt', size: 100, type: 'text/plain' }) ?? '',
    /Unsupported video format/,
  )
  assert.match(
    validateVideoFile({ name: 'fake.mp4', size: 100, type: 'text/plain' }) ?? '',
    /Unsupported file type/,
  )
  assert.match(
    validateVideoFile({ name: 'empty.mp4', size: 0, type: 'video/mp4' }) ?? '',
    /empty/i,
  )
  assert.match(
    validateVideoFile({ name: 'big.mp4', size: 5000, type: 'video/mp4' }, 1024) ?? '',
    /exceeds maximum/i,
  )
  assert.equal(formatFileSizeBytes(0), '0 B')
  assert.equal(formatFileSizeBytes(1536), '2 KB')
  assert.equal(formatFileSizeBytes(2 * 1024 * 1024), '2.0 MB')
  assert.equal(formatFileSizeBytes(3 * 1024 * 1024 * 1024), '3.00 GB')

  const vol = adaptStorageVolume({
    id: 1,
    name: 'Captures',
    volume_key: 'captures',
    mount_path: '/media',
    volume_type: 'local',
    is_online: true,
    is_default: true,
    mount_verified: true,
    total_bytes: 1000,
    free_bytes: 500,
    last_scanned_at: null,
    notes: null,
    created_at: '2026-12-28T00:00:00Z',
    updated_at: '2026-12-28T00:00:00Z',
  })
  assert.equal(vol.mount_verified, true)
  const adaptedImport = adaptImportResponse({
    imported_count: 0,
    skipped_count: 1,
    error_count: 0,
    results: [
      {
        relative_path: 'a.mp4',
        filename: 'a.mp4',
        status: 'skipped_duplicate',
        recording_id: 1,
        recording: null,
        reason: 'Already imported',
      },
    ],
  })
  assert.equal(adaptedImport.skipped_count, 1)
})

test('mock API supports storage listing, batch import, duplicate skip, and traversal rejection', async () => {
  const handler = createMockApiHandler()

  const volumesResp = await invoke(handler, 'GET', '/api/gamecut/storage-volumes')
  assert.equal(volumesResp.status, 200)
  const volumesBody = volumesResp.body as {
    items: Array<{ id: number; is_online: boolean; is_default: boolean; access_mode?: string }>
  }
  assert.ok(volumesBody.items.length >= 1)
  const defaultVol = volumesBody.items.find((v) => v.is_default)
  assert.ok(defaultVol)
  assert.equal(defaultVol.is_online, true)
  assert.equal(defaultVol.access_mode, 'read_write')

  const filesResp = await invoke(handler, 'GET', '/api/gamecut/recordings/storage-files')
  assert.equal(filesResp.status, 200)
  const filesBody = filesResp.body as {
    items: Array<{ relative_path: string; already_imported: boolean }>
  }
  const byPath = new Map(filesBody.items.map((f) => [f.relative_path, f.already_imported]))
  assert.equal(byPath.get('captures/sample-game/mock-session-01.mp4'), true)
  assert.equal(byPath.get('captures/sample-game/new-boss-run.mkv'), false)

  const traversalResp = await invoke(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?subpath=../secret',
  )
  assert.equal(traversalResp.status, 422)

  const importResp = await invoke(handler, 'POST', '/api/gamecut/recordings/import', {
    storage_volume_id: 1,
    game_id: 1,
    relative_paths: [
      'captures/sample-game/new-boss-run.mkv',
      'captures/sample-game/mock-session-01.mp4',
      '../escape.mp4',
      'does-not-exist.mp4',
    ],
  })
  assert.equal(importResp.status, 200)
  const importBody = importResp.body as {
    imported_count: number
    skipped_count: number
    error_count: number
    results: Array<{ relative_path: string; status: string; recording?: { file_verified: boolean } }>
  }
  assert.equal(importBody.imported_count, 1)
  assert.equal(importBody.skipped_count, 1)
  assert.equal(importBody.error_count, 2)
  const importedItem = importBody.results.find((r) => r.status === 'imported')
  assert.equal(importedItem?.recording?.file_verified, true)

  // Re-importing the same file skips it without creating a duplicate.
  const repeatResp = await invoke(handler, 'POST', '/api/gamecut/recordings/import', {
    storage_volume_id: 1,
    relative_paths: ['captures/sample-game/new-boss-run.mkv'],
  })
  assert.equal(repeatResp.status, 200)
  const repeatBody = repeatResp.body as { imported_count: number; skipped_count: number }
  assert.equal(repeatBody.imported_count, 0)
  assert.equal(repeatBody.skipped_count, 1)
})

test('mock API multipart upload validates format, empty body, duplicates, and persists verified recordings', async () => {
  const handler = createMockApiHandler()
  const boundary = '----DeveloperHubTestBoundary'

  const okPayload = buildMultipart(
    boundary,
    { game_id: '1', subdir: 'uploads/2026', notes: 'Uploaded via test' },
    { filename: 'match_final.mp4', contentType: 'video/mp4', content: 'fake-video-bytes-999' },
  )
  const okResp = await invokeRaw(handler, 'POST', '/api/gamecut/recordings/upload', okPayload, {
    'content-type': `multipart/form-data; boundary=${boundary}`,
  })
  assert.equal(okResp.status, 201)
  const okBody = okResp.body as {
    id: number
    filename: string
    relative_path: string
    file_verified: boolean
    availability: string
  }
  assert.equal(okBody.filename, 'match_final.mp4')
  assert.equal(okBody.relative_path, 'uploads/2026/match_final.mp4')
  assert.equal(okBody.file_verified, true)
  assert.equal(okBody.availability, 'available')

  // Duplicate bytes return 409 Conflict.
  const dupPayload = buildMultipart(
    boundary,
    {},
    { filename: 'match_copy.mp4', contentType: 'video/mp4', content: 'fake-video-bytes-999' },
  )
  const dupResp = await invokeRaw(handler, 'POST', '/api/gamecut/recordings/upload', dupPayload, {
    'content-type': `multipart/form-data; boundary=${boundary}`,
  })
  assert.equal(dupResp.status, 409)

  // Unsupported extension returns 415.
  const badExtPayload = buildMultipart(
    boundary,
    {},
    { filename: 'malware.exe', contentType: 'application/octet-stream', content: 'bad' },
  )
  const badExtResp = await invokeRaw(
    handler,
    'POST',
    '/api/gamecut/recordings/upload',
    badExtPayload,
    { 'content-type': `multipart/form-data; boundary=${boundary}` },
  )
  assert.equal(badExtResp.status, 415)

  // Empty file returns 422.
  const emptyPayload = buildMultipart(
    boundary,
    {},
    { filename: 'empty.mp4', contentType: 'video/mp4', content: '' },
  )
  const emptyResp = await invokeRaw(
    handler,
    'POST',
    '/api/gamecut/recordings/upload',
    emptyPayload,
    { 'content-type': `multipart/form-data; boundary=${boundary}` },
  )
  assert.equal(emptyResp.status, 422)

  // Traversal subdir returns 422.
  const traversalPayload = buildMultipart(
    boundary,
    { subdir: '../outside' },
    { filename: 'valid.mp4', contentType: 'video/mp4', content: 'unique-bytes-abc' },
  )
  const traversalResp = await invokeRaw(
    handler,
    'POST',
    '/api/gamecut/recordings/upload',
    traversalPayload,
    { 'content-type': `multipart/form-data; boundary=${boundary}` },
  )
  assert.equal(traversalResp.status, 422)
})

test('gameCutApi.uploadRecording reports progress, supports abort, and propagates ApiError', async () => {
  const originalXhr = globalThis.XMLHttpRequest
  const progressEvents: number[] = []
  let mockStatus = 201
  let mockBody: unknown = {
    id: 42,
    game_id: 1,
    storage_volume_id: 1,
    filename: 'uploaded.mp4',
    original_filename: 'uploaded.mp4',
    relative_path: 'uploaded.mp4',
    sha256: 'abc',
    file_size_bytes: 12,
    duration_seconds: null,
    availability: 'available',
    review_status: 'unreviewed',
    recorded_at: null,
    ingested_at: '2026-12-28T00:00:00Z',
    is_deleted: false,
    file_verified: true,
    notes: null,
    media_metadata: null,
    file_versions: [],
    created_at: '2026-12-28T00:00:00Z',
    updated_at: '2026-12-28T00:00:00Z',
  }
  let shouldStayOpen = false

  class FakeXMLHttpRequest {
    upload = {
      onprogress: null as ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null,
    }
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    onabort: (() => void) | null = null
    status = 0
    responseText = ''
    openedMethod = ''
    openedUrl = ''

    open(method: string, url: string) {
      this.openedMethod = method
      this.openedUrl = url
    }

    send() {
      if (shouldStayOpen) return
      queueMicrotask(() => {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 6, total: 12 })
        this.status = mockStatus
        this.responseText = JSON.stringify(mockBody)
        this.onload?.()
      })
    }

    abort() {
      this.onabort?.()
    }
  }

  globalThis.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest
  try {
    const file = new File(['hello world!'], 'uploaded.mp4', { type: 'video/mp4' })
    const created = await gameCutApi.uploadRecording({
      file,
      game_id: 1,
      storage_volume_id: 1,
      onProgress: (info) => progressEvents.push(info.percent),
    })
    assert.equal(created.id, 42)
    assert.equal(created.file_verified, true)
    assert.deepEqual(progressEvents, [50, 100])

    // Duplicate 409 error propagates as ApiError.
    mockStatus = 409
    mockBody = { code: 'conflict', detail: 'Already exists.' }
    await assert.rejects(
      () => gameCutApi.uploadRecording({ file }),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'conflict',
    )

    // AbortSignal cancels active upload.
    shouldStayOpen = true
    const controller = new AbortController()
    const pending = gameCutApi.uploadRecording({ file, signal: controller.signal })
    controller.abort()
    await assert.rejects(
      () => pending,
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    )
  } finally {
    globalThis.XMLHttpRequest = originalXhr
  }
})

test('visionReviewAdapter validates, suggests keys, and normalizes candidate create payloads', () => {
  assert.equal(isValidCandidateKey('C001'), true)
  assert.equal(isValidCandidateKey('clip_02-final.v1'), true)
  assert.equal(isValidCandidateKey(''), false)
  assert.equal(isValidCandidateKey('bad..key'), false)
  assert.equal(isValidCandidateKey('-leading-dash'), false)
  assert.equal(isValidCandidateKey('bad key'), false)
  assert.equal(isValidCandidateKey('a'.repeat(81)), false)

  assert.equal(suggestCandidateKey([]), 'C001')
  assert.equal(suggestCandidateKey(['C001', 'C002', 'custom-key']), 'C003')
  assert.equal(suggestCandidateKey(['c005', 'C001']), 'C006')

  // Missing required fields.
  const emptyErrors = validateCandidateCreateInput({
    candidate_key: '   ',
    recording_id: '',
    title: '  ',
  })
  assert.equal(emptyErrors.length, 3)

  // Invalid key, title too long, negative/reversed timestamps, unsafe paths.
  const badErrors = validateCandidateCreateInput({
    candidate_key: 'clip..1',
    recording_id: 1,
    title: 't'.repeat(201),
    source_start_seconds: '15',
    source_end_seconds: '5',
    review_clip_rel_path: '../escape.mp4',
    thumbnail_rel_path: '/abs/thumb.jpg',
  })
  assert.ok(badErrors.some((msg) => msg.includes('candidate key')))
  assert.ok(badErrors.some((msg) => msg.includes('200 characters')))
  assert.ok(badErrors.some((msg) => msg.includes('End time')))
  assert.ok(badErrors.some((msg) => msg.includes('Review clip path')))
  assert.ok(badErrors.some((msg) => msg.includes('Thumbnail path')))

  const negErrors = validateCandidateCreateInput({
    candidate_key: 'C010',
    recording_id: 1,
    title: 'Valid title',
    source_start_seconds: '-1',
    source_end_seconds: 'abc',
  })
  assert.equal(negErrors.length, 2)

  // Valid payload normalization.
  const payload = toBackendCandidateCreatePayload({
    candidate_key: '  C010  ',
    recording_id: '2',
    project_id: '',
    deliverable_id: null,
    gameplay_event_id: '7',
    title: '  Boss clutch moment  ',
    summary: '   ',
    source_start_seconds: '12.3456',
    source_end_seconds: '28.5',
    review_clip_rel_path: '  clips/c010.mp4  ',
    thumbnail_rel_path: '',
  })
  assert.deepEqual(payload, {
    candidate_key: 'C010',
    recording_id: 2,
    project_id: null,
    deliverable_id: null,
    gameplay_event_id: 7,
    title: 'Boss clutch moment',
    summary: null,
    review_status: 'pending',
    decision: 'candidate',
    source_start_seconds: 12.346,
    source_end_seconds: 28.5,
    review_clip_rel_path: 'clips/c010.mp4',
    thumbnail_rel_path: null,
  })

  assert.throws(() =>
    toBackendCandidateCreatePayload({ candidate_key: 'bad..key', recording_id: 0, title: '' }),
  )
})

test('mock POST /api/gamecut/vision-review/candidates validates fields, persists, and opens cleanly', async () => {
  const handler = createMockApiHandler()

  const initialStateRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/state')
  assert.equal(initialStateRes.status, 200)
  const initialState = initialStateRes.body as BackendVisionReviewStateResponse
  assert.ok(initialState.recordings.length > 0)
  const existingRecording = initialState.recordings[0]

  // Create candidate referencing an existing recording.
  const createRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C901',
    recording_id: existingRecording.id,
    title: 'Final round Ace',
    summary: 'Clean 1v3 hold on site A.',
    review_status: 'pending',
    decision: 'candidate',
    source_start_seconds: 10,
    source_end_seconds: 42.5,
    review_clip_rel_path: 'clips/c901.mp4',
    thumbnail_rel_path: 'thumbs/c901.jpg',
  })
  assert.equal(createRes.status, 201)
  const created = createRes.body as BackendVisionReviewCandidate
  assert.equal(created.candidate_key, 'C901')
  assert.equal(created.recording_id, existingRecording.id)
  assert.equal(created.current_revision_number, 0)
  assert.equal(created.current_sha256, null)
  assert.equal(created.review_clip_rel_path, 'clips/c901.mp4')
  assert.equal(created.thumbnail_rel_path, 'thumbs/c901.jpg')

  // Immediately visible in state and candidate list.
  const refreshedStateRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/state')
  assert.equal(refreshedStateRes.status, 200)
  const refreshedState = refreshedStateRes.body as BackendVisionReviewStateResponse
  assert.ok(refreshedState.candidates.some((c) => c.candidate_key === 'C901'))

  const listRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates?search=C901')
  assert.equal(listRes.status, 200)
  const listBody = listRes.body as PaginatedResponse<BackendVisionReviewCandidate>
  assert.equal(listBody.total, 1)
  assert.equal(listBody.items[0].candidate_key, 'C901')

  // Immediately openable with empty annotations and revision history.
  const annRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C901/annotations')
  assert.equal(annRes.status, 200)
  const annBody = annRes.body as BackendAnnotationStateResponse
  assert.equal(annBody.persisted, false)
  assert.equal(annBody.annotation, null)
  assert.equal(annBody.revision_number, 0)
  assert.equal(annBody.sha256, null)

  const revRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C901/revisions')
  assert.equal(revRes.status, 200)
  assert.deepEqual(revRes.body, [])

  // Duplicate key -> 409.
  const dupRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C901',
    recording_id: existingRecording.id,
    title: 'Duplicate',
  })
  assert.equal(dupRes.status, 409)

  // Validation failures -> 422.
  const invalidPayloads: Array<Record<string, unknown>> = [
    { candidate_key: 'bad..key', recording_id: existingRecording.id, title: 'Ok' },
    { candidate_key: 'C902', recording_id: existingRecording.id, title: '   ' },
    { candidate_key: 'C902', recording_id: existingRecording.id, title: 'x'.repeat(201) },
    { candidate_key: 'C902', recording_id: 0, title: 'Ok' },
    { candidate_key: 'C902', recording_id: existingRecording.id, title: 'Ok', source_start_seconds: -5 },
    {
      candidate_key: 'C902',
      recording_id: existingRecording.id,
      title: 'Ok',
      source_start_seconds: 20,
      source_end_seconds: 10,
    },
    {
      candidate_key: 'C902',
      recording_id: existingRecording.id,
      title: 'Ok',
      review_clip_rel_path: '../secret.mp4',
    },
    {
      candidate_key: 'C902',
      recording_id: existingRecording.id,
      title: 'Ok',
      thumbnail_rel_path: '/etc/passwd',
    },
  ]
  for (const payload of invalidPayloads) {
    const res = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', payload)
    assert.equal(res.status, 422, `Expected 422 for payload ${JSON.stringify(payload)}`)
  }

  // Missing foreign keys -> 404.
  const missingRec = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C903',
    recording_id: 999999,
    title: 'Missing recording',
  })
  assert.equal(missingRec.status, 404)

  const missingProj = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C903',
    recording_id: existingRecording.id,
    project_id: 999999,
    title: 'Missing project',
  })
  assert.equal(missingProj.status, 404)

  const missingDeliv = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C903',
    recording_id: existingRecording.id,
    deliverable_id: 999999,
    title: 'Missing deliverable',
  })
  assert.equal(missingDeliv.status, 404)

  // Deliverable belonging to another project -> 422.
  const projA = await invoke(handler, 'POST', '/api/gamecut/projects', {
    name: 'Project A',
    slug: 'vr-candidate-proj-a',
  })
  assert.equal(projA.status, 201)
  const projB = await invoke(handler, 'POST', '/api/gamecut/projects', {
    name: 'Project B',
    slug: 'vr-candidate-proj-b',
  })
  assert.equal(projB.status, 201)
  const delivB = await invoke(
    handler,
    'POST',
    `/api/gamecut/projects/${(projB.body as BackendProject).id}/deliverables`,
    {
      title: 'Deliv B',
      deliverable_type: 'short',
      aspect_ratio: '9:16',
    },
  )
  assert.equal(delivB.status, 201)
  const mismatchRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C904',
    recording_id: existingRecording.id,
    project_id: (projA.body as BackendProject).id,
    deliverable_id: (delivB.body as BackendDeliverable).id,
    title: 'Mismatched deliverable',
  })
  assert.equal(mismatchRes.status, 422)
})

test('visionReviewApi.createCandidate posts to unified endpoint, adapts response, and propagates ApiError', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body: string | null }> = []
  let nextStatus = 201
  let nextBody: unknown = {
    id: 77,
    candidate_key: 'C950',
    recording_id: 3,
    project_id: 1,
    deliverable_id: null,
    gameplay_event_id: null,
    title: 'Overtime clutch',
    summary: 'Double kill defend',
    review_status: 'pending',
    decision: 'candidate',
    source_start_seconds: 15,
    source_end_seconds: 45,
    review_clip_rel_path: 'clips/c950.mp4',
    thumbnail_rel_path: 'thumbs/c950.jpg',
    current_revision_number: 0,
    current_sha256: null,
    annotation_rel_path: null,
    created_at: '2026-12-28T00:00:00Z',
    updated_at: '2026-12-28T00:00:00Z',
  }

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : null,
    })
    return new Response(JSON.stringify(nextBody), {
      status: nextStatus,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const payload = {
      candidate_key: 'C950',
      recording_id: 3,
      project_id: 1,
      deliverable_id: null,
      gameplay_event_id: null,
      title: 'Overtime clutch',
      summary: 'Double kill defend',
      review_status: 'pending' as const,
      decision: 'candidate' as const,
      source_start_seconds: 15,
      source_end_seconds: 45,
      review_clip_rel_path: 'clips/c950.mp4',
      thumbnail_rel_path: 'thumbs/c950.jpg',
    }
    const created = await visionReviewApi.createCandidate(payload)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, '/api/gamecut/vision-review/candidates')
    assert.equal(calls[0].method, 'POST')
    assert.deepEqual(JSON.parse(calls[0].body ?? '{}'), payload)

    assert.equal(created.candidate_key, 'C950')
    assert.equal(created.clip_url, '/api/gamecut/vision-review/media/candidates/C950/clip')
    assert.equal(created.recording_media_url, '/api/gamecut/vision-review/media/recordings/3')
    assert.equal(created.clip_offset_seconds, 15)
    assert.equal(created.window_duration_seconds, 30)

    nextStatus = 409
    nextBody = { code: 'conflict', detail: "Vision Review candidate 'C950' already exists." }
    await assert.rejects(
      () => visionReviewApi.createCandidate(payload),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'conflict',
    )

    nextStatus = 422
    nextBody = { code: 'validation_error', detail: 'source_end_seconds must be >= source_start_seconds.' }
    await assert.rejects(
      () => visionReviewApi.createCandidate(payload),
      (err: unknown) =>
        err instanceof ApiError && err.status === 422 && err.code === 'validation_error',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('visionReviewAdapter builds honest revision snapshots and diffs added, removed, modified, and unchanged segments', () => {
  assert.equal(getRevisionAuthor(null), null)
  assert.equal(getRevisionAuthor({}), null)
  assert.equal(getRevisionAuthor({ author: '   ' }), null)
  assert.equal(getRevisionAuthor({ author: 'Alice' }), 'Alice')
  assert.equal(getRevisionAuthor({ created_by: 'Bob' }), 'Bob')

  const rev1: BackendVisionReviewRevision = {
    id: 1,
    candidate_id: 10,
    revision_number: 1,
    sha256: 'sha111111111111',
    parent_sha256: null,
    review_status: 'in_review',
    decision: 'candidate',
    timestamp_mode: 'clip',
    summary_note: 'Initial pass',
    snapshot_rel_path: null,
    backup_rel_path: null,
    created_at: '2026-12-27T10:00:00Z',
    annotation_json: {
      timestamp_mode: 'clip',
      summary_note: 'Initial pass',
      notes: 'Old note',
      labels: ['opening', 'clutch'],
      segments: [
        {
          segment_id: 'seg-1',
          action: 'keep',
          label: 'Intro',
          start_seconds: 0,
          end_seconds: 10,
          notes: null,
        },
        {
          segment_id: 'seg-2',
          action: 'trim',
          label: 'Pause',
          start_seconds: 10,
          end_seconds: 20,
          notes: 'Slightly long',
        },
        {
          segment_id: 'seg-3',
          action: 'remove',
          label: 'Menu',
          start_seconds: 20,
          end_seconds: 25,
          notes: null,
        },
      ],
    },
  }

  // Offset 100s converts clip coordinates (0-10) -> source coordinates (100-110).
  const snap1 = revisionToSnapshot(rev1, 100)
  assert.equal(snap1.author, null)
  assert.equal(snap1.segments[0].start_seconds, 100)
  assert.equal(snap1.segments[0].end_seconds, 110)

  const currentState: BackendAnnotationStateResponse = {
    candidate_key: 'C001',
    recording_id: 1,
    revision_number: 2,
    sha256: 'sha222222222222',
    review_status: 'approved',
    decision: 'keep',
    annotation_rel_path: null,
    persisted: true,
    annotation: {
      timestamp_mode: 'source',
      summary_note: 'Final approved cut',
      notes: 'Ready for edit',
      labels: ['clutch', 'highlight'],
      saved_at: '2026-12-27T11:00:00Z',
      segments: [
        {
          segment_id: 'seg-1',
          action: 'keep',
          label: 'Intro',
          start_seconds: 100,
          end_seconds: 110,
          notes: null,
        },
        {
          segment_id: 'seg-2',
          action: 'keep',
          label: 'Fight',
          start_seconds: 110,
          end_seconds: 122,
          notes: 'Keep full fight',
        },
        {
          segment_id: 'seg-4',
          action: 'keep',
          label: 'Victory screen',
          start_seconds: 130,
          end_seconds: 140,
          notes: 'End card',
        },
      ],
    },
  }

  const snap2 = annotationStateToSnapshot(currentState, 100)
  const diff = compareRevisionSnapshots(snap1, snap2)

  assert.equal(diff.summary.has_changes, true)
  assert.equal(diff.summary.metadata_changes, 5)
  assert.deepEqual(diff.added_labels, ['highlight'])
  assert.deepEqual(diff.removed_labels, ['opening'])
  assert.equal(diff.summary.added_segments, 1)
  assert.equal(diff.summary.removed_segments, 1)
  assert.equal(diff.summary.modified_segments, 1)
  assert.equal(diff.summary.unchanged_segments, 1)

  const seg2Diff = diff.segment_diffs.find((d) => d.segment_id === 'seg-2')
  assert.equal(seg2Diff?.kind, 'modified')
  assert.deepEqual(
    seg2Diff?.changes.map((c) => c.field),
    ['action', 'label', 'end_seconds', 'notes'],
  )

  const identicalDiff = compareRevisionSnapshots(snap2, snap2)
  assert.equal(identicalDiff.summary.has_changes, false)
  assert.equal(identicalDiff.summary.unchanged_segments, 3)

  // Draft snapshots keep source coordinates directly.
  const draftSnap = draftToSnapshot({
    candidate_key: 'C001',
    review_status: 'approved',
    decision: 'keep',
    timestamp_mode: 'clip',
    summary_note: 'Final approved cut',
    notes: 'Ready for edit',
    labels: ['clutch', 'highlight'],
    segments: [
      {
        segment_id: 'seg-1',
        action: 'keep',
        label: 'Intro',
        start_seconds: 100,
        end_seconds: 110,
        notes: null,
      },
    ],
  })
  assert.equal(draftSnap.is_draft, true)
  assert.equal(draftSnap.segments[0].start_seconds, 100)
})

test('mock candidate revision history stays immutable, compares cleanly, and blocks stale overwrites', async () => {
  const handler = createMockApiHandler()
  const stateRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/state')
  const recId = (stateRes.body as BackendVisionReviewStateResponse).recordings[0].id

  const createRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C980',
    recording_id: recId,
    title: 'Revision diff test candidate',
  })
  assert.equal(createRes.status, 201)

  // Empty history initially.
  const emptyList = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C980/revisions')
  assert.equal(emptyList.status, 200)
  assert.deepEqual(emptyList.body, [])

  // Save Rev 1.
  const save1Res = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/C980/annotations',
    {
      expected_sha256: null,
      review_status: 'in_review',
      decision: 'candidate',
      timestamp_mode: 'source',
      summary_note: 'First pass',
      notes: 'Needs trim',
      labels: ['raw'],
      segments: [
        { segment_id: 's1', action: 'keep', label: 'Start', start_seconds: 0, end_seconds: 10, notes: null },
        { segment_id: 's2', action: 'remove', label: 'Dead air', start_seconds: 10, end_seconds: 15, notes: null },
      ],
    },
  )
  assert.equal(save1Res.status, 200)
  const rev1Sha = (save1Res.body as { sha256: string }).sha256

  // Save Rev 2.
  const save2Res = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/C980/annotations',
    {
      expected_sha256: rev1Sha,
      review_status: 'approved',
      decision: 'keep',
      timestamp_mode: 'source',
      summary_note: 'Approved final',
      notes: 'Looks sharp',
      labels: ['final'],
      segments: [
        { segment_id: 's1', action: 'trim', label: 'Tight start', start_seconds: 2, end_seconds: 10, notes: 'Cut 2s' },
        { segment_id: 's3', action: 'keep', label: 'Outro', start_seconds: 16, end_seconds: 22, notes: null },
      ],
    },
  )
  assert.equal(save2Res.status, 200)

  // Stale save using Rev 1 SHA fails with 409 and does not alter history.
  const staleRes = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/C980/annotations',
    {
      expected_sha256: rev1Sha,
      review_status: 'rejected',
      decision: 'remove',
      timestamp_mode: 'source',
      segments: [],
    },
  )
  assert.equal(staleRes.status, 409)

  const listRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C980/revisions')
  assert.equal(listRes.status, 200)
  const list = listRes.body as BackendVisionReviewRevision[]
  assert.deepEqual(
    list.map((r) => r.revision_number),
    [2, 1],
  )

  const rev1Res = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C980/revisions/1')
  assert.equal(rev1Res.status, 200)
  const rev1Detail = rev1Res.body as BackendVisionReviewRevision
  assert.equal(rev1Detail.sha256, rev1Sha)

  const rev2Res = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C980/revisions/2')
  assert.equal(rev2Res.status, 200)
  const rev2Detail = rev2Res.body as BackendVisionReviewRevision
  assert.equal(rev2Detail.parent_sha256, rev1Sha)

  const comparison = compareRevisionSnapshots(
    revisionToSnapshot(rev1Detail),
    revisionToSnapshot(rev2Detail),
  )
  assert.equal(comparison.summary.added_segments, 1)
  assert.equal(comparison.summary.removed_segments, 1)
  assert.equal(comparison.summary.modified_segments, 1)
  assert.deepEqual(comparison.added_labels, ['final'])
  assert.deepEqual(comparison.removed_labels, ['raw'])

  const missingRev = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C980/revisions/99')
  assert.equal(missingRev.status, 404)
})

test('visionReviewApi.listRevisions and getRevision target unified endpoints and surface 404 ApiError', async () => {
  const originalFetch = globalThis.fetch
  const calls: string[] = []
  let status = 200
  let body: unknown = [
    {
      id: 11,
      candidate_id: 5,
      revision_number: 2,
      sha256: 'abc2',
      parent_sha256: 'abc1',
      review_status: 'approved',
      decision: 'keep',
      timestamp_mode: 'source',
      annotation_json: { segments: [], labels: [] },
      snapshot_rel_path: null,
      backup_rel_path: null,
      summary_note: 'Final',
      created_at: '2026-12-28T00:00:00Z',
    },
  ]

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const listed = await visionReviewApi.listRevisions('C001')
    assert.equal(listed.length, 1)
    assert.equal(calls[0], '/api/gamecut/vision-review/candidates/C001/revisions')

    body = listed[0]
    const detail = await visionReviewApi.getRevision('C001', 2)
    assert.equal(detail.revision_number, 2)
    assert.equal(calls[1], '/api/gamecut/vision-review/candidates/C001/revisions/2')

    status = 404
    body = { code: 'not_found', detail: "Revision 99 for candidate 'C001' not found." }
    await assert.rejects(
      () => visionReviewApi.getRevision('C001', 99),
      (err: unknown) => err instanceof ApiError && err.status === 404 && err.code === 'not_found',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('routing parses and formats Vision Review workspace URLs alongside legacy candidate routes', () => {
  const reviewRoute = parseRoute('/gamecut/vision-review/reviews/42')
  assert.deepEqual(reviewRoute, {
    section: 'service',
    service: 'gamecut',
    view: 'vision-review',
    reviewId: '42',
    candidateId: undefined,
    projectId: undefined,
    deliverableId: undefined,
  })
  assert.equal(formatRoute(reviewRoute), '/gamecut/vision-review/reviews/42')

  const legacyRoute = parseRoute('/gamecut/vision-review/C001')
  assert.equal(legacyRoute.section, 'service')
  if (legacyRoute.section === 'service' && legacyRoute.service === 'gamecut') {
    assert.equal(legacyRoute.reviewId, undefined)
    assert.equal(legacyRoute.candidateId, 'C001')
  }
  assert.equal(formatRoute(legacyRoute), '/gamecut/vision-review/C001')
})

test('Review adapter validates creation inputs, builds payloads, and computes approval progress', () => {
  assert.ok(validateCreateReviewInput({ name: '  ', recording_ids: [], ai_review_enabled: false }).length >= 2)
  assert.ok(
    validateCreateReviewInput({ name: 'Dup', recording_ids: [2, 2], ai_review_enabled: false }).some((e) =>
      e.includes('Duplicate'),
    ),
  )

  const payload = toBackendCreateReviewPayload({
    name: '  Multi-Session Review  ',
    recording_ids: [2, 3],
    ai_review_enabled: true,
    instructions: '  Keep clutch moments  ',
  })
  assert.equal(payload.name, 'Multi-Session Review')
  assert.deepEqual(payload.recording_ids, [2, 3])
  assert.equal(payload.ai_review_enabled, true)
  assert.equal(payload.instructions, 'Keep clutch moments')

  const summary = computeReviewApprovalProgress([
    { approval_status: 'approved' },
    { approval_status: 'pending' },
    { approval_status: 'rejected' },
    { approval_status: 'approved' },
  ])
  assert.deepEqual(summary, {
    total: 4,
    pending: 1,
    approved: 2,
    rejected: 1,
    approval_progress_pct: 50,
  })
})

test('mock API supports full VisionReview lifecycle, multi-video validation, AI queue, edit approvals, and revisions', async () => {
  const handler = createMockApiHandler()

  // Seeded reviews include 1 manual/in_review and 1 queued_for_ai with zero fake AI edits
  const initialList = await invoke(handler, 'GET', '/api/gamecut/vision-review/reviews')
  assert.equal(initialList.status, 200)
  const initialData = initialList.body as {
    items: Array<{ id: number; ai_analysis_status: string; proposed_edit_count: number }>
    total: number
  }
  assert.equal(initialData.total, 2)
  const seededQueued = initialData.items.find((r) => r.ai_analysis_status === 'queued')
  assert.ok(seededQueued)
  assert.equal(seededQueued.proposed_edit_count, 0)

  // Validation failures
  const blankRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: '   ',
    recording_ids: [2],
  })
  assert.equal(blankRes.status, 422)

  const emptyRecsRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'No Videos',
    recording_ids: [],
  })
  assert.equal(emptyRecsRes.status, 422)

  const dupRecsRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'Dup Videos',
    recording_ids: [2, 2],
  })
  assert.equal(dupRecsRes.status, 422)

  const missingRecRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'Unknown Video',
    recording_ids: [9999],
  })
  assert.equal(missingRecRes.status, 404)

  // Verify unavailable (offline) recording is rejected with 422
  const offlineList = await invoke(
    handler,
    'GET',
    '/api/gamecut/recordings?availability=offline',
  )
  assert.equal(offlineList.status, 200)
  const offlineItems = (offlineList.body as { items: Array<{ id: number; availability: string }> }).items
  assert.ok(offlineItems.length > 0)
  const offlineId = offlineItems[0].id
  const rejectOffline = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'Offline Test',
    recording_ids: [offlineId],
  })
  assert.equal(rejectOffline.status, 422)

  // Single-video manual Review
  const singleRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'Single Manual Review',
    recording_ids: [2],
    ai_review_enabled: false,
    instructions: 'Manual edit pass',
  })
  assert.equal(singleRes.status, 201)
  const single = singleRes.body as {
    id: number
    ai_analysis_status: string
    lifecycle_status: string
    recording_count: number
    proposed_edits: unknown[]
  }
  assert.equal(single.ai_analysis_status, 'disabled')
  assert.equal(single.lifecycle_status, 'manual_review')
  assert.equal(single.recording_count, 1)
  assert.equal(single.proposed_edits.length, 0)

  // Multi-video AI-enabled Review -> queued, NO fake AI edits
  const multiRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'Multi AI Review',
    recording_ids: [3, 2],
    ai_review_enabled: true,
    instructions: 'Find highlight moments',
  })
  assert.equal(multiRes.status, 201)
  const multi = multiRes.body as {
    id: number
    ai_analysis_status: string
    lifecycle_status: string
    recording_count: number
    recordings: Array<{ recording_id: number; sort_order: number }>
    proposed_edits: unknown[]
  }
  assert.equal(multi.ai_analysis_status, 'queued')
  assert.equal(multi.lifecycle_status, 'queued_for_ai')
  assert.equal(multi.recording_count, 2)
  assert.deepEqual(
    multi.recordings.map((r) => r.recording_id),
    [3, 2],
  )
  assert.equal(multi.proposed_edits.length, 0)

  // Proposed edits validation & independent approval
  const unattachedEdit = await invoke(
    handler,
    'POST',
    `/api/gamecut/vision-review/reviews/${single.id}/edits`,
    {
      recording_id: 3,
      title: 'Bad video ref',
      action: 'cut',
    },
  )
  assert.equal(unattachedEdit.status, 422)

  const e1Res = await invoke(
    handler,
    'POST',
    `/api/gamecut/vision-review/reviews/${single.id}/edits`,
    {
      recording_id: 2,
      title: 'Keep opening duel',
      action: 'keep',
      start_seconds: 10,
      end_seconds: 30,
    },
  )
  const e2Res = await invoke(
    handler,
    'POST',
    `/api/gamecut/vision-review/reviews/${single.id}/edits`,
    {
      recording_id: 2,
      title: 'Remove loading pause',
      action: 'remove',
      start_seconds: 40,
      end_seconds: 55,
    },
  )
  assert.equal(e1Res.status, 201)
  assert.equal(e2Res.status, 201)
  const e1 = e1Res.body as { id: number; approval_status: string }
  const e2 = e2Res.body as { id: number; approval_status: string }
  assert.equal(e1.approval_status, 'pending')
  assert.equal(e2.approval_status, 'pending')

  const approveOne = await invoke(
    handler,
    'PATCH',
    `/api/gamecut/vision-review/reviews/${single.id}/edits/${e1.id}`,
    { approval_status: 'approved' },
  )
  assert.equal(approveOne.status, 200)
  const detailAfter = await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${single.id}`)
  const afterData = detailAfter.body as {
    lifecycle_status: string
    approved_edit_count: number
    pending_edit_count: number
    approval_progress_pct: number
    proposed_edits: Array<{ id: number; approval_status: string }>
  }
  assert.equal(afterData.lifecycle_status, 'in_review')
  assert.equal(afterData.approved_edit_count, 1)
  assert.equal(afterData.pending_edit_count, 1)
  assert.equal(afterData.approval_progress_pct, 50)
  assert.equal(afterData.proposed_edits.find((e) => e.id === e2.id)?.approval_status, 'pending')

  // Edit-plan revisions + 409 conflict (edits auto-recorded revisions 1, 2, 3)
  const preRevSha = (
    (await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${single.id}`)).body as {
      current_revision_number: number
      current_revision_sha256: string
    }
  )
  assert.equal(preRevSha.current_revision_number, 3)

  const revSnapRes = await invoke(
    handler,
    'POST',
    `/api/gamecut/vision-review/reviews/${single.id}/revisions`,
    {
      expected_sha256: preRevSha.current_revision_sha256,
      summary_note: 'Manual snapshot',
    },
  )
  assert.equal(revSnapRes.status, 201)
  const revSnap = revSnapRes.body as { revision_number: number; sha256: string }
  assert.equal(revSnap.revision_number, 4)

  const staleRes = await invoke(
    handler,
    'POST',
    `/api/gamecut/vision-review/reviews/${single.id}/revisions`,
    {
      expected_sha256: null,
      summary_note: 'Stale',
    },
  )
  assert.equal(staleRes.status, 409)

  const revList = await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${single.id}/revisions`)
  assert.equal(revList.status, 200)
  assert.equal((revList.body as unknown[]).length, 4)

  // Delete review keeps recordings intact
  const delRes = await invoke(handler, 'DELETE', `/api/gamecut/vision-review/reviews/${single.id}`)
  assert.equal(delRes.status, 204)
  const recStillThere = await invoke(handler, 'GET', '/api/gamecut/recordings/2')
  assert.equal(recStillThere.status, 200)
})

test('visionReviewApi Review methods target unified /reviews endpoints and propagate 409 conflicts', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: string }> = []
  let status = 200
  let body: unknown = { items: [], total: 0, limit: 50, offset: 0 }

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : undefined,
    })
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    await visionReviewApi.listReviews({ aiAnalysisStatus: 'queued' })
    assert.equal(calls[0].url, '/api/gamecut/vision-review/reviews?ai_analysis_status=queued')

    status = 409
    body = {
      code: 'conflict',
      detail: 'Review edit-plan version mismatch.',
      current_sha256: 'abc123',
      current_revision_number: 2,
      expected_sha256: 'stale',
    }
    await assert.rejects(
      () => visionReviewApi.saveReviewRevision(1, { expected_sha256: 'stale' }),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'conflict',
    )

    await assert.rejects(
      () =>
        visionReviewApi.updateProposedEdit(1, 9, {
          approval_status: 'approved',
          expected_sha256: 'stale',
        }),
      (err: unknown) => err instanceof ApiError && err.status === 409 && err.code === 'conflict',
    )
    assert.equal(calls[2].url, '/api/gamecut/vision-review/reviews/1/edits/9')
    assert.equal(calls[2].method, 'PATCH')
    assert.deepEqual(JSON.parse(calls[2].body ?? '{}'), {
      approval_status: 'approved',
      expected_sha256: 'stale',
    })
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('mock API enforces Review approval lifecycle, mixed/reset transitions, pending guard, concurrency, and revision immutability', async () => {
  const handler = createMockApiHandler()

  // Create AI-enabled Review -> stays queued honestly with zero fake AI proposals
  const createdRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'Approval Lifecycle Review',
    recording_ids: [2, 3],
    ai_review_enabled: true,
    instructions: 'Check boss phases and pacing',
  })
  assert.equal(createdRes.status, 201)
  const created = createdRes.body as {
    id: number
    ai_analysis_status: string
    lifecycle_status: string
    render_status: string
  }
  assert.equal(created.ai_analysis_status, 'queued')
  assert.equal(created.lifecycle_status, 'queued_for_ai')
  assert.equal(created.render_status, 'not_started')

  const e1 = (
    await invoke(handler, 'POST', `/api/gamecut/vision-review/reviews/${created.id}/edits`, {
      recording_id: 2,
      title: 'Keep opening duel',
      action: 'keep',
    })
  ).body as { id: number; approval_status: string }
  const e2 = (
    await invoke(handler, 'POST', `/api/gamecut/vision-review/reviews/${created.id}/edits`, {
      recording_id: 3,
      title: 'Remove loading pause',
      action: 'remove',
    })
  ).body as { id: number; approval_status: string }
  assert.equal(e1.approval_status, 'pending')
  assert.equal(e2.approval_status, 'pending')

  // Block explicit transition to approved / rendering / rendered while edits are pending
  for (const blocked of ['approved', 'rendering', 'rendered']) {
    const blockedRes = await invoke(handler, 'PATCH', `/api/gamecut/vision-review/reviews/${created.id}`, {
      lifecycle_status: blocked,
    })
    assert.equal(blockedRes.status, 422)
  }

  // Concurrent approval requests with the SAME expected_sha256 -> exactly 1 succeeds (200), 1 conflicts (409)
  const preSha = (
    (await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${created.id}`)).body as {
      current_revision_sha256: string
    }
  ).current_revision_sha256
  const [c1, c2] = await Promise.all([
    invoke(handler, 'PATCH', `/api/gamecut/vision-review/reviews/${created.id}/edits/${e1.id}`, {
      approval_status: 'approved',
      expected_sha256: preSha,
    }),
    invoke(handler, 'PATCH', `/api/gamecut/vision-review/reviews/${created.id}/edits/${e2.id}`, {
      approval_status: 'rejected',
      expected_sha256: preSha,
    }),
  ])
  assert.deepEqual([c1.status, c2.status].sort((a, b) => a - b), [200, 409])

  // Concurrent approval without expected_sha256 -> both resolve safely and Review transitions to approved
  const [u1, u2] = await Promise.all([
    invoke(handler, 'PATCH', `/api/gamecut/vision-review/reviews/${created.id}/edits/${e1.id}`, {
      approval_status: 'approved',
    }),
    invoke(handler, 'PATCH', `/api/gamecut/vision-review/reviews/${created.id}/edits/${e2.id}`, {
      approval_status: 'rejected',
    }),
  ])
  assert.equal(u1.status, 200)
  assert.equal(u2.status, 200)

  const afterAll = (
    await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${created.id}`)
  ).body as {
    lifecycle_status: string
    ai_analysis_status: string
    render_status: string
    approved_edit_count: number
    rejected_edit_count: number
    pending_edit_count: number
    approval_progress_pct: number
    current_revision_number: number
  }
  assert.equal(afterAll.lifecycle_status, 'approved')
  assert.equal(afterAll.ai_analysis_status, 'queued')
  assert.equal(afterAll.render_status, 'not_started')
  assert.equal(afterAll.approved_edit_count, 1)
  assert.equal(afterAll.rejected_edit_count, 1)
  assert.equal(afterAll.pending_edit_count, 0)
  assert.equal(afterAll.approval_progress_pct, 50)

  // No-op approval PATCH does not create a duplicate revision
  const revCountBeforeNoop = afterAll.current_revision_number
  const noopRes = await invoke(
    handler,
    'PATCH',
    `/api/gamecut/vision-review/reviews/${created.id}/edits/${e2.id}`,
    { approval_status: 'rejected' },
  )
  assert.equal(noopRes.status, 200)
  const revCountAfterNoop = (
    (await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${created.id}`)).body as {
      current_revision_number: number
    }
  ).current_revision_number
  assert.equal(revCountAfterNoop, revCountBeforeNoop)

  // Reset edit 1 back to pending -> Review returns to in_review
  const resetRes = await invoke(
    handler,
    'PATCH',
    `/api/gamecut/vision-review/reviews/${created.id}/edits/${e1.id}`,
    { approval_status: 'pending' },
  )
  assert.equal(resetRes.status, 200)
  const afterReset = (
    await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${created.id}`)
  ).body as { lifecycle_status: string; pending_edit_count: number; render_status: string }
  assert.equal(afterReset.lifecycle_status, 'in_review')
  assert.equal(afterReset.pending_edit_count, 1)
  assert.equal(afterReset.render_status, 'not_started')

  // Verify immutable revision chain & change_event records
  const revs = (
    await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${created.id}/revisions`)
  ).body as Array<{
    revision_number: number
    sha256: string
    parent_sha256: string | null
    lifecycle_status: string
    plan_json: { change_event?: { event_type?: string } }
  }>
  const asc = revs.slice().reverse()
  assert.deepEqual(
    asc.map((r) => r.revision_number),
    asc.map((_, i) => i + 1),
  )
  assert.equal(asc[0].parent_sha256, null)
  for (let i = 1; i < asc.length; i += 1) {
    assert.equal(asc[i].parent_sha256, asc[i - 1].sha256)
  }
  assert.ok(asc.some((r) => r.lifecycle_status === 'approved'))
  assert.ok(asc.some((r) => r.plan_json.change_event?.event_type === 'edit_reset'))

  // All edits rejected -> also resolves all pending edits -> approved, NO auto-render
  await invoke(handler, 'PATCH', `/api/gamecut/vision-review/reviews/${created.id}/edits/${e1.id}`, {
    approval_status: 'rejected',
  })
  const allRejected = (
    await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${created.id}`)
  ).body as {
    lifecycle_status: string
    rejected_edit_count: number
    pending_edit_count: number
    render_status: string
  }
  assert.equal(allRejected.lifecycle_status, 'approved')
  assert.equal(allRejected.rejected_edit_count, 2)
  assert.equal(allRejected.pending_edit_count, 0)
  assert.equal(allRejected.render_status, 'not_started')

  // Adding a new pending edit to an approved Review returns it to in_review
  const e3Res = await invoke(
    handler,
    'POST',
    `/api/gamecut/vision-review/reviews/${created.id}/edits`,
    { recording_id: 2, title: 'Bonus outro', action: 'custom' },
  )
  assert.equal(e3Res.status, 201)
  const afterAdd = (
    await invoke(handler, 'GET', `/api/gamecut/vision-review/reviews/${created.id}`)
  ).body as { lifecycle_status: string; pending_edit_count: number }
  assert.equal(afterAdd.lifecycle_status, 'in_review')
  assert.equal(afterAdd.pending_edit_count, 1)
})

test('candidate historical revision reads stay read-only, compare against saved and draft, and reopen safely', async () => {
  const handler = createMockApiHandler()
  const stateRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/state')
  const recId = (stateRes.body as BackendVisionReviewStateResponse).recordings[0].id

  const createRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'C985',
    recording_id: recId,
    title: 'Historical read-only check',
  })
  assert.equal(createRes.status, 201)

  const save1Res = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/C985/annotations',
    {
      expected_sha256: null,
      review_status: 'in_review',
      decision: 'candidate',
      timestamp_mode: 'source',
      summary_note: 'Initial draft',
      notes: 'Keep intro',
      labels: ['v1'],
      segments: [
        { segment_id: 'seg-1', action: 'keep', label: 'Intro', start_seconds: 0, end_seconds: 8, notes: null },
      ],
    },
  )
  assert.equal(save1Res.status, 200)
  const rev1Sha = (save1Res.body as { sha256: string }).sha256

  const save2Res = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/C985/annotations',
    {
      expected_sha256: rev1Sha,
      review_status: 'approved',
      decision: 'keep',
      timestamp_mode: 'source',
      summary_note: 'Approved cut',
      notes: 'Ready',
      labels: ['v2'],
      segments: [
        { segment_id: 'seg-1', action: 'trim', label: 'Tight intro', start_seconds: 1, end_seconds: 8, notes: null },
        { segment_id: 'seg-2', action: 'keep', label: 'Climax', start_seconds: 10, end_seconds: 20, notes: null },
      ],
    },
  )
  assert.equal(save2Res.status, 200)
  const rev2Sha = (save2Res.body as { sha256: string }).sha256

  // Inspecting historical Rev 1 does not mutate current annotation state or SHA.
  const rev1Res = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C985/revisions/1')
  assert.equal(rev1Res.status, 200)
  const rev1 = rev1Res.body as BackendVisionReviewRevision
  assert.equal(getRevisionAuthor(rev1.annotation_json), null)
  assert.equal(getRevisionAuthor({ ...rev1.annotation_json, author: '  reviewer-a  ' }), 'reviewer-a')

  const afterReadRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C985/annotations')
  assert.equal(afterReadRes.status, 200)
  const currentState = afterReadRes.body as BackendAnnotationStateResponse
  assert.equal(currentState.revision_number, 2)
  assert.equal(currentState.sha256, rev2Sha)
  assert.equal(currentState.review_status, 'approved')

  // Compare historical Rev 1 vs current saved state (Rev 2).
  const savedDiff = compareRevisionSnapshots(
    revisionToSnapshot(rev1),
    annotationStateToSnapshot(currentState),
  )
  assert.equal(savedDiff.summary.added_segments, 1)
  assert.equal(savedDiff.summary.modified_segments, 1)
  assert.equal(savedDiff.summary.removed_segments, 0)
  assert.ok(savedDiff.metadata_changes.some((c) => c.field === 'review_status' && c.before === 'In review' && c.after === 'Approved'))

  // Compare historical Rev 1 vs an unsaved local draft.
  const draftDiff = compareRevisionSnapshots(
    revisionToSnapshot(rev1),
    draftToSnapshot({
      review_status: 'needs_revision',
      decision: 'trim',
      timestamp_mode: 'source',
      summary_note: 'Local draft tweak',
      notes: 'Shorten ending',
      labels: ['v1', 'draft'],
      segments: [],
    }),
  )
  assert.equal(draftDiff.summary.removed_segments, 1)
  assert.deepEqual(draftDiff.added_labels, ['draft'])
  assert.ok(draftDiff.metadata_changes.some((c) => c.field === 'decision' && c.before === 'Candidate' && c.after === 'Trim'))

  // Reopen with stale SHA fails with 409; reopen with current SHA appends immutable Rev 3.
  const staleReopen = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates/C985/reopen', {
    expected_sha256: rev1Sha,
    summary_note: 'Should fail',
  })
  assert.equal(staleReopen.status, 409)

  const reopenRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates/C985/reopen', {
    expected_sha256: rev2Sha,
    summary_note: 'Reopened for follow-up',
  })
  assert.equal(reopenRes.status, 200)
  const reopenBody = reopenRes.body as { revision_number: number; parent_sha256: string; review_status: string }
  assert.equal(reopenBody.revision_number, 3)
  assert.equal(reopenBody.parent_sha256, rev2Sha)
  assert.equal(reopenBody.review_status, 'in_review')

  const listAfterReopen = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/C985/revisions')
  assert.equal(listAfterReopen.status, 200)
  assert.deepEqual(
    (listAfterReopen.body as BackendVisionReviewRevision[]).map((r) => r.revision_number),
    [3, 2, 1],
  )
})

test('mock GET /api/gamecut/deliverables/{id}/history aggregates candidate and review revisions chronologically', async () => {
  const handler = createMockApiHandler()

  // Missing deliverable -> 404
  const missingRes = await invoke(handler, 'GET', '/api/gamecut/deliverables/99999/history')
  assert.equal(missingRes.status, 404)

  // Create fresh project + deliverable -> empty history []
  const projRes = await invoke(handler, 'POST', '/api/gamecut/projects', {
    name: 'Deliverable History Test Project',
  })
  assert.equal(projRes.status, 201)
  const projectId = (projRes.body as { id: number }).id

  const delRes = await invoke(handler, 'POST', `/api/gamecut/projects/${projectId}/deliverables`, {
    title: 'Unified History Cut',
    deliverable_type: 'full_video',
  })
  assert.equal(delRes.status, 201)
  const deliverableId = (delRes.body as { id: number }).id

  const emptyRes = await invoke(handler, 'GET', `/api/gamecut/deliverables/${deliverableId}/history`)
  assert.equal(emptyRes.status, 200)
  assert.deepEqual(emptyRes.body, [])

  // Get recording ID for linked candidate & review
  const stateRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/state')
  const recId = (stateRes.body as BackendVisionReviewStateResponse).recordings[0].id

  // 1) Candidate revision (summary_note omitted -> null, parent_sha256 -> null)
  const candRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/candidates', {
    candidate_key: 'DH-MOCK-1',
    recording_id: recId,
    deliverable_id: deliverableId,
    title: 'Opening hook',
  })
  assert.equal(candRes.status, 201)
  const save1 = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/DH-MOCK-1/annotations',
    {
      expected_sha256: null,
      review_status: 'in_review',
      decision: 'candidate',
      timestamp_mode: 'source',
      segments: [],
    },
  )
  assert.equal(save1.status, 200)
  const rev1Sha = (save1.body as { sha256: string }).sha256

  // 2) Vision Review edit-plan revision linked to same deliverable
  const reviewRes = await invoke(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    name: 'Unified History Review',
    recording_ids: [recId],
    deliverable_id: deliverableId,
    ai_review_enabled: false,
  })
  assert.equal(reviewRes.status, 201)
  const reviewId = (reviewRes.body as { id: number }).id
  const editRes = await invoke(
    handler,
    'POST',
    `/api/gamecut/vision-review/reviews/${reviewId}/edits`,
    { recording_id: recId, title: 'Keep hook', action: 'keep' },
  )
  assert.equal(editRes.status, 201)

  // 3) Second candidate revision with summary_note
  const save2 = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/DH-MOCK-1/annotations',
    {
      expected_sha256: rev1Sha,
      review_status: 'approved',
      decision: 'keep',
      timestamp_mode: 'clip',
      summary_note: 'Final hook approved',
      segments: [],
    },
  )
  assert.equal(save2.status, 200)

  // Stale candidate save still fails with 409 and does not alter history
  const staleRes = await invoke(
    handler,
    'PUT',
    '/api/gamecut/vision-review/candidates/DH-MOCK-1/annotations',
    {
      expected_sha256: rev1Sha,
      review_status: 'rejected',
      decision: 'remove',
      timestamp_mode: 'source',
      segments: [],
    },
  )
  assert.equal(staleRes.status, 409)

  // Unified deliverable history returns both record types sorted newest first
  const histRes = await invoke(handler, 'GET', `/api/gamecut/deliverables/${deliverableId}/history`)
  assert.equal(histRes.status, 200)
  const entries = histRes.body as Array<{
    record_type: string
    id: number
    parent_id: number
    candidate_id: number | null
    candidate_key: string | null
    candidate_title: string | null
    review_id: number | null
    review_name: string | null
    revision_number: number
    sha256: string
    parent_sha256: string | null
    status: string
    decision: string | null
    source: string | null
    timestamp_mode: string | null
    summary_note: string | null
    created_at: string
  }>
  assert.equal(entries.length, 3)
  assert.deepEqual(
    new Set(entries.map((e) => e.record_type)),
    new Set(['candidate_revision', 'review_edit_plan_revision']),
  )

  for (let i = 1; i < entries.length; i += 1) {
    assert.ok(new Date(entries[i - 1].created_at).getTime() >= new Date(entries[i].created_at).getTime())
  }

  const candRev1 = entries.find((e) => e.record_type === 'candidate_revision' && e.revision_number === 1)
  assert.ok(candRev1)
  assert.equal(candRev1.candidate_key, 'DH-MOCK-1')
  assert.equal(candRev1.parent_sha256, null)
  assert.equal(candRev1.summary_note, null)
  assert.equal(candRev1.review_id, null)
  assert.equal(candRev1.source, null)

  const planRev = entries.find((e) => e.record_type === 'review_edit_plan_revision')
  assert.ok(planRev)
  assert.equal(planRev.review_id, reviewId)
  assert.equal(planRev.review_name, 'Unified History Review')
  assert.equal(planRev.candidate_id, null)
  assert.equal(planRev.decision, null)
  assert.equal(planRev.timestamp_mode, null)

  // Candidate-level revision history remains unaffected
  const candListRes = await invoke(handler, 'GET', '/api/gamecut/vision-review/candidates/DH-MOCK-1/revisions')
  assert.equal(candListRes.status, 200)
  assert.deepEqual(
    (candListRes.body as BackendVisionReviewRevision[]).map((r) => r.revision_number),
    [2, 1],
  )
})

test('gameCutApi.getDeliverableHistory targets unified endpoint, sorts newest-first, normalizes missing optionals, and propagates 404', async () => {
  const originalFetch = globalThis.fetch
  const calls: string[] = []
  let status = 200
  let body: unknown = [
    {
      record_type: 'candidate_revision',
      id: 1,
      parent_id: 10,
      candidate_id: 10,
      candidate_key: 'C-OLD',
      candidate_title: 'Older candidate',
      review_id: null,
      review_name: null,
      revision_number: 1,
      sha256: 'sha-old',
      parent_sha256: undefined,
      status: 'in_review',
      decision: 'candidate',
      source: undefined,
      timestamp_mode: 'source',
      summary_note: undefined,
      created_at: '2026-12-01T10:00:00Z',
    },
    {
      record_type: 'review_edit_plan_revision',
      id: 2,
      parent_id: 20,
      candidate_id: undefined,
      candidate_key: undefined,
      candidate_title: undefined,
      review_id: 20,
      review_name: 'Newer review',
      revision_number: 1,
      sha256: 'sha-new',
      parent_sha256: null,
      status: 'in_review',
      decision: undefined,
      source: 'manual',
      timestamp_mode: undefined,
      summary_note: 'Added edit',
      created_at: '2026-12-02T12:00:00Z',
    },
  ]

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls.push(String(input))
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const items = await gameCutApi.getDeliverableHistory(42)
    assert.equal(calls[0], '/api/gamecut/deliverables/42/history')
    assert.equal(items.length, 2)
    assert.equal(items[0].record_type, 'review_edit_plan_revision')
    assert.equal(items[0].decision, null)
    assert.equal(items[0].candidate_id, null)
    assert.equal(items[1].record_type, 'candidate_revision')
    assert.equal(items[1].parent_sha256, null)
    assert.equal(items[1].summary_note, null)
    assert.equal(items[1].source, null)

    status = 404
    body = { code: 'not_found', detail: 'Deliverable 999 not found.' }
    await assert.rejects(
      () => gameCutApi.getDeliverableHistory(999),
      (err: unknown) => err instanceof ApiError && err.status === 404 && err.code === 'not_found',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('mock YouTube Analytics endpoints honestly report missing prerequisites without fabricating live data', async () => {
  const handler = createMockApiHandler()

  const statusRes = await invoke(handler, 'GET', '/api/analytics/youtube/status')
  assert.equal(statusRes.status, 200)
  const statusBody = statusRes.body as {
    configured: boolean
    cache_ttl_seconds: number
    missing_prerequisites: string[]
  }
  assert.equal(statusBody.configured, false)
  assert.equal(statusBody.cache_ttl_seconds, 7200)
  assert.ok(statusBody.missing_prerequisites.includes('YOUTUBE_OAUTH_CLIENT_ID'))
  assert.ok(statusBody.missing_prerequisites.includes('YOUTUBE_OAUTH_CLIENT_SECRET'))

  const bundleRes = await invoke(handler, 'GET', '/api/analytics/youtube?scope=gamecut&period_days=28')
  assert.equal(bundleRes.status, 200)
  const bundle = bundleRes.body as {
    configured: boolean
    cache_status: string
    is_stale: boolean
    channels: unknown[]
    error_code: string
  }
  assert.equal(bundle.configured, false)
  assert.equal(bundle.cache_status, 'unavailable')
  assert.equal(bundle.is_stale, false)
  assert.deepEqual(bundle.channels, [])
  assert.equal(bundle.error_code, 'not_configured')

  const refreshRes = await invoke(handler, 'POST', '/api/analytics/youtube/refresh', {
    scope: 'codeacademy',
    period_days: 90,
  })
  assert.equal(refreshRes.status, 200)
  assert.equal((refreshRes.body as { scope: string; period_days: number }).scope, 'codeacademy')
  assert.equal((refreshRes.body as { scope: string; period_days: number }).period_days, 90)

  const channelsRes = await invoke(handler, 'GET', '/api/analytics/youtube/channels')
  assert.equal(channelsRes.status, 200)
  assert.deepEqual(channelsRes.body, [])

  const snapRes = await invoke(handler, 'GET', '/api/analytics/youtube/channels/missing/snapshots')
  assert.equal(snapRes.status, 404)
})

test('analyticsApi targets unified YouTube endpoints and preserves stale-cache metadata', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: string }> = []
  let status = 200
  let payload: unknown = {
    configured: true,
    scope: 'gamecut',
    period_days: 56,
    cache_ttl_seconds: 7200,
    cache_status: 'stale',
    is_stale: true,
    last_fetched_at: '2026-12-28T00:00:00Z',
    missing_prerequisites: [],
    channels: [
      {
        channel_key: 'gamecut-main',
        label: 'GameCut Main',
        service_scope: 'gamecut',
        youtube_channel_id: 'UC123',
        channel_title: 'GameCut',
        custom_url: '@gamecut',
        period_days: 56,
        period_start: '2026-11-03',
        period_end: '2026-12-28',
        cache_status: 'stale',
        is_stale: true,
        fetched_at: '2026-12-28T00:00:00Z',
        next_refresh_at: '2026-12-28T02:00:00Z',
        source: 'youtube_api',
        metrics: {
          views: 1500,
          watch_time_minutes: 300,
          average_view_duration_seconds: 120,
          subscribers_gained: 10,
          subscribers_lost: 2,
          net_subscribers: 8,
          subscriber_count_total: 500,
          video_count_total: 20,
          total_view_count: 10000,
          unavailable_metrics: [],
        },
        daily_series: [],
        error_code: 'quota_exceeded',
        error_message: 'YouTube API quota exceeded.',
      },
    ],
    error_code: 'quota_exceeded',
    error_message: 'YouTube API quota exceeded.',
  }

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : undefined,
    })
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const stale = await analyticsApi.getYouTubeAnalytics({ scope: 'gamecut', periodDays: 56 })
    assert.equal(calls[0].url, '/api/analytics/youtube?scope=gamecut&period_days=56')
    assert.equal(stale.is_stale, true)
    assert.equal(stale.cache_status, 'stale')
    assert.equal(stale.error_code, 'quota_exceeded')
    assert.equal(stale.channels[0].metrics?.views, 1500)

    await analyticsApi.refreshYouTubeAnalytics({ scope: 'gamecut', periodDays: 28 })
    assert.equal(calls[1].url, '/api/analytics/youtube/refresh')
    assert.equal(calls[1].method, 'POST')
    assert.deepEqual(JSON.parse(calls[1].body ?? '{}'), {
      scope: 'gamecut',
      channel_key: null,
      period_days: 28,
    })

    payload = { channel_key: 'gamecut-main', items: [], total: 0, limit: 15, offset: 0 }
    await analyticsApi.listChannelSnapshots('gamecut-main', { periodDays: 56, limit: 15 })
    assert.equal(
      calls[2].url,
      '/api/analytics/youtube/channels/gamecut-main/snapshots?period_days=56&limit=15&offset=0',
    )

    status = 404
    payload = { code: 'not_found', detail: "YouTube channel 'missing' not found." }
    await assert.rejects(
      () => analyticsApi.listChannelSnapshots('missing'),
      (err: unknown) => err instanceof ApiError && err.status === 404,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('calendarAdapter handles all-day dates without shift, multi-day expansion, and strict range/timezone validation', () => {
  // All-day event stored in UTC stays on exact calendar day regardless of local browser timezone
  const utcAllDay = toFrontendCalendarEvent({
    id: 101,
    title: 'Launch day',
    description: null,
    service: 'gamecut',
    event_type: 'milestone',
    status: 'scheduled',
    start_at: '2026-12-28T00:00:00Z',
    end_at: '2026-12-30T23:59:59Z',
    all_day: true,
    timezone: 'UTC',
    location: null,
    external_url: null,
    source_type: null,
    source_id: null,
    metadata_json: null,
    created_at: '2026-12-20T00:00:00Z',
    updated_at: '2026-12-20T00:00:00Z',
  })
  assert.equal(utcAllDay.date, '2026-12-28')
  assert.equal(utcAllDay.time, undefined)
  assert.equal(utcAllDay.allDay, true)
  assert.deepEqual(formatEventEndParts(utcAllDay), { date: '2026-12-30', time: '' })
  assert.deepEqual(expandEventDates(utcAllDay), ['2026-12-28', '2026-12-29', '2026-12-30'])

  // All-day event stored in America/New_York stays on Dec 28 even though UTC is 05:00Z
  const nyAllDay = toBackendCreatePayload({
    service: 'codeacademy',
    title: 'NY Release',
    date: '2026-12-28',
    time: '14:30', // Ignored when allDay is explicitly true
    allDay: true,
    timezone: 'America/New_York',
    type: 'deadline',
  })
  assert.equal(nyAllDay.all_day, true)
  assert.equal(nyAllDay.start_at, '2026-12-28T05:00:00Z')
  assert.equal(nyAllDay.timezone, 'America/New_York')

  // Explicit timed event without time is rejected
  assert.throws(
    () =>
      toBackendCreatePayload({
        service: 'gamecut',
        title: 'Missing time',
        date: '2026-12-28',
        allDay: false,
        timezone: 'UTC',
        type: 'reminder',
      }),
    /Start time is required/,
  )

  // Invalid IANA timezone is rejected instead of silently falling back
  assert.throws(
    () =>
      toBackendCreatePayload({
        service: 'gamecut',
        title: 'Bad TZ',
        date: '2026-12-28',
        allDay: true,
        timezone: 'Mars/Olympus_Mons',
        type: 'reminder',
      }),
    /Invalid IANA timezone identifier/,
  )

  // Invalid date range (end_at < start_at) rejected on create, update, and helper
  assert.throws(
    () => assertValidEventWindow('2026-12-28T12:00:00Z', '2026-12-28T11:59:59Z'),
    /end_at cannot be earlier than start_at/,
  )
  assert.throws(
    () =>
      toBackendCreatePayload({
        service: 'gamecut',
        title: 'Reversed range',
        date: '2026-12-28',
        time: '12:00',
        allDay: false,
        timezone: 'UTC',
        endAt: '2026-12-28T10:00:00Z',
        type: 'reminder',
      }),
    /end_at cannot be earlier than start_at/,
  )
  assert.throws(
    () => toBackendUpdatePayload({ endAt: '2026-12-27T00:00:00Z' }, utcAllDay, 'UTC'),
    /end_at cannot be earlier than start_at/,
  )
})

test('calendarApi retrieves individual events via getEvent and surfaces 404/422 without mock fallback', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string }> = []
  let status = 200
  let payload: unknown = {
    id: 55,
    title: 'Single retrieved event',
    description: 'Fresh from backend',
    service: 'gamecut',
    event_type: 'deadline',
    status: 'scheduled',
    start_at: '2026-12-29T18:00:00Z',
    end_at: '2026-12-29T20:00:00Z',
    all_day: false,
    timezone: 'America/Los_Angeles',
    location: null,
    external_url: null,
    source_type: null,
    source_id: null,
    metadata_json: null,
    created_at: '2026-12-28T00:00:00Z',
    updated_at: '2026-12-28T01:00:00Z',
  }

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? 'GET' })
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as typeof fetch

  try {
    const retrieved = await calendarApi.getEvent('55')
    assert.equal(calls[0].method, 'GET')
    assert.equal(calls[0].url, '/api/calendar/events/55')
    assert.equal(retrieved.id, '55')
    assert.equal(retrieved.date, '2026-12-29')
    assert.equal(retrieved.time, '10:00')
    assert.equal(retrieved.endAt, '2026-12-29T20:00:00Z')

    status = 404
    payload = { code: 'not_found', detail: 'Calendar event 55 was not found.' }
    await assert.rejects(
      () => calendarApi.getEvent('55'),
      (err: unknown) => err instanceof ApiError && err.status === 404,
    )

    status = 422
    payload = { code: 'validation_error', detail: 'end_at cannot be earlier than start_at.' }
    await assert.rejects(
      () =>
        calendarApi.createEvent({
          service: 'gamecut',
          title: 'Server rejected',
          date: '2026-12-29',
          allDay: true,
          timezone: 'UTC',
          type: 'reminder',
        }),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.message.includes('end_at cannot be earlier than start_at'),
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('calendarRepository mock mode supports get(), persistence across reload, and matches validation rules', () => {
  const originalWindow = (globalThis as { window?: unknown }).window
  const store = new Map<string, string>()
  ;(globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    },
  }

  try {
    const created = calendarRepository.create(
      {
        service: 'gamecut',
        title: 'Mock multi-day event',
        date: '2026-12-28',
        allDay: true,
        timezone: 'UTC',
        endAt: '2026-12-30T23:59:59Z',
        type: 'target',
        backendEventType: 'milestone',
      },
      'mock',
    )
    assert.equal(calendarRepository.get(created.id, 'mock')?.title, 'Mock multi-day event')
    assert.equal(calendarRepository.get(created.id, 'real'), null)

    // Mock rejects empty title, invalid timezone, missing time when timed, and reversed range
    assert.throws(
      () =>
        calendarRepository.create(
          {
            service: 'gamecut',
            title: '   ',
            date: '2026-12-28',
            allDay: true,
            type: 'reminder',
          },
          'mock',
        ),
      /cannot be empty/,
    )
    assert.throws(
      () =>
        calendarRepository.create(
          {
            service: 'gamecut',
            title: 'Bad range',
            date: '2026-12-28',
            time: '15:00',
            allDay: false,
            timezone: 'UTC',
            endAt: '2026-12-28T10:00:00Z',
            type: 'reminder',
          },
          'mock',
        ),
      /end_at cannot be earlier than start_at/,
    )
    assert.throws(
      () => calendarRepository.update(created.id, { endAt: '2026-12-27T00:00:00Z' }, 'mock'),
      /end_at cannot be earlier than start_at/,
    )
  } finally {
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})

test('codeAcademyAdapter validates run updates, topic statuses, and computes honest workflow progress', () => {
  assert.throws(() => toBackendTopicPayload({ title: 'Valid', status: '   ' }), /Topic status cannot be empty/)

  const runPatch = toBackendProductionRunUpdatePayload({
    status: '  in_progress  ',
    notes: '  Recording take 2  ',
    started_at: '2026-12-28T10:00:00Z',
    completed_at: '2026-12-28T11:30:00Z',
  })
  assert.deepEqual(runPatch, {
    status: 'in_progress',
    notes: 'Recording take 2',
    started_at: '2026-12-28T10:00:00.000Z',
    completed_at: '2026-12-28T11:30:00.000Z',
  })

  assert.deepEqual(toBackendProductionRunUpdatePayload({ notes: '   ' }), { notes: null })
  assert.throws(() => toBackendProductionRunUpdatePayload({ status: '  ' }), /status cannot be empty/)
  assert.throws(
    () =>
      toBackendProductionRunUpdatePayload({
        started_at: '2026-12-28T12:00:00Z',
        completed_at: '2026-12-28T11:00:00Z',
      }),
    /earlier than started time/,
  )
  assert.throws(
    () => toBackendProductionRunUpdatePayload({ started_at: 'not-a-date' }),
    /valid ISO date\/time/,
  )

  assert.deepEqual(withCurrentOption(['active', 'paused', 'archived'], 'draft'), [
    'draft',
    'active',
    'paused',
    'archived',
  ])
  assert.deepEqual(withCurrentOption(['active', 'paused', 'archived'], 'paused'), [
    'active',
    'paused',
    'archived',
  ])

  const progress = computeWorkflowProgress({
    id: 1,
    production_run_id: 2,
    template_id: 3,
    template_name: 'Standard',
    template_version: 1,
    status: 'in_progress',
    stages: [
      { id: 1, name: 'Outline', status: 'completed' },
      { id: 2, name: 'Record', status: 'awaiting_approval' },
      { id: 3, name: 'Edit', status: 'failed' },
      { id: 4, name: 'Publish', status: 'pending' },
    ],
  })
  assert.deepEqual(progress, {
    total: 4,
    completed: 1,
    inProgress: 0,
    awaitingApproval: 1,
    failed: 1,
    skipped: 0,
    pending: 1,
    percent: 25,
  })
  assert.equal(computeWorkflowProgress(null).percent, 0)
})

test('codeAcademyApi updates runs and stage notes, paginates activity, and propagates errors without mock fallback', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; body?: string }> = []
  let responder: (url: string, init?: RequestInit) => Response = () =>
    new Response('{}', { status: 200 })

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : undefined,
    })
    return responder(url, init)
  }) as typeof fetch

  try {
    responder = () =>
      new Response(
        JSON.stringify({
          id: 7,
          content_piece_id: 3,
          run_number: 1,
          status: 'completed',
          notes: 'Wrapped cleanly',
          started_at: '2026-12-28T10:00:00.000Z',
          completed_at: '2026-12-28T12:00:00.000Z',
          created_at: '2026-12-28T09:55:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    const updatedRun = await codeAcademyApi.updateProductionRun(7, {
      status: 'completed',
      notes: '  Wrapped cleanly  ',
      started_at: '2026-12-28T10:00:00Z',
      completed_at: '2026-12-28T12:00:00Z',
    })
    assert.equal(calls[0].url, '/api/codeacademy/production-runs/7')
    assert.equal(calls[0].method, 'PATCH')
    assert.equal(updatedRun.status, 'completed')
    assert.equal(updatedRun.notes, 'Wrapped cleanly')
    assert.equal(updatedRun.workflow_instance, null)

    calls.length = 0
    await assert.rejects(
      () =>
        codeAcademyApi.updateProductionRun(7, {
          started_at: '2026-12-28T12:00:00Z',
          completed_at: '2026-12-28T10:00:00Z',
        }),
      /earlier than started time/,
    )
    assert.equal(calls.length, 0)

    responder = () =>
      new Response(
        JSON.stringify({
          id: 12,
          workflow_instance_id: 9,
          stage_key: 'script',
          name: 'Script',
          description: null,
          position: 1,
          execution_type: 'manual',
          completion_criteria: null,
          is_required: true,
          requires_approval: false,
          status: 'in_progress',
          notes: 'Tightened intro',
          created_at: '2026-12-28T10:00:00Z',
          updated_at: '2026-12-28T10:05:00Z',
          depends_on_stage_instance_ids: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    const updatedStage = await codeAcademyApi.updateStageNotes(9, 12, '  Tightened intro  ')
    assert.equal(calls[0].url, '/api/codeacademy/workflows/9/stages/12')
    assert.equal(calls[0].method, 'PATCH')
    assert.deepEqual(JSON.parse(calls[0].body ?? '{}'), {
      notes: 'Tightened intro',
      actor_type: 'human',
      actor_name: 'Local user',
    })
    assert.equal(updatedStage.notes, 'Tightened intro')

    calls.length = 0
    responder = (url) => {
      if (url.includes('offset=0')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 1,
                workflow_instance_id: 9,
                stage_instance_id: null,
                event_type: 'workflow_created',
                actor_type: 'system',
                actor_name: null,
                message: 'Created',
                created_at: '2026-12-28T10:00:00Z',
              },
            ],
            total: 2,
            limit: 200,
            offset: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 2,
              workflow_instance_id: 9,
              stage_instance_id: 12,
              event_type: 'stage_notes_updated',
              actor_type: 'human',
              actor_name: 'Local user',
              message: 'Notes updated',
              created_at: '2026-12-28T10:05:00Z',
            },
          ],
          total: 2,
          limit: 200,
          offset: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    const activity = await codeAcademyApi.listAllWorkflowActivity(9)
    assert.equal(calls.length, 2)
    assert.equal(calls[0].url, '/api/codeacademy/workflows/9/activity?limit=200&offset=0')
    assert.equal(calls[1].url, '/api/codeacademy/workflows/9/activity?limit=200&offset=1')
    assert.deepEqual(
      activity.map((ev) => ev.event_type),
      ['workflow_created', 'stage_notes_updated'],
    )

    // Real-mode error propagation: never swallow backend errors or substitute mock data.
    responder = () =>
      new Response(JSON.stringify({ code: 'service_down', detail: 'Database offline' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    await assert.rejects(
      () => codeAcademyApi.listAllTopics(),
      (err: unknown) => err instanceof ApiError && err.status === 503 && err.message === 'Database offline',
    )
    await assert.rejects(
      () => codeAcademyApi.listAllWorkflowTemplates({ isActive: true }),
      (err: unknown) => err instanceof ApiError && err.status === 503 && err.message === 'Database offline',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('mock CodeAcademy API validates content topic moves, run timestamps, and records workflow activity events', async () => {
  const handler = createMockApiHandler()

  const topicA = await invoke(handler, 'POST', '/api/codeacademy/topics', {
    title: 'Systems',
    status: 'active',
  })
  const topicB = await invoke(handler, 'POST', '/api/codeacademy/topics', {
    title: 'Compilers',
    status: 'paused',
  })
  assert.equal(topicA.status, 201)
  assert.equal(topicB.status, 201)
  const topicAId = (topicA.body as { id: number }).id
  const topicBId = (topicB.body as { id: number; status: string }).id
  assert.equal((topicB.body as { status: string }).status, 'paused')

  const pieceRes = await invoke(handler, 'POST', '/api/codeacademy/content-pieces', {
    topic_id: topicAId,
    title: 'Lexers 101',
    content_type: 'long_form',
    status: 'planned',
  })
  assert.equal(pieceRes.status, 201)
  const pieceId = (pieceRes.body as { id: number }).id

  // Reassigning content to a missing topic must return 404 (matching backend contract).
  const missingMove = await invoke(handler, 'PATCH', `/api/codeacademy/content-pieces/${pieceId}`, {
    topic_id: 999999,
  })
  assert.equal(missingMove.status, 404)

  const validMove = await invoke(handler, 'PATCH', `/api/codeacademy/content-pieces/${pieceId}`, {
    topic_id: topicBId,
    status: 'in_production',
  })
  assert.equal(validMove.status, 200)
  assert.equal((validMove.body as { topic_id: number }).topic_id, topicBId)
  assert.equal((validMove.body as { status: string }).status, 'in_production')

  // Production run timestamp validation (422).
  const badRunCreate = await invoke(
    handler,
    'POST',
    `/api/codeacademy/content-pieces/${pieceId}/production-runs`,
    {
      started_at: '2026-12-28T14:00:00Z',
      completed_at: '2026-12-28T13:00:00Z',
    },
  )
  assert.equal(badRunCreate.status, 422)

  const runRes = await invoke(
    handler,
    'POST',
    `/api/codeacademy/content-pieces/${pieceId}/production-runs`,
    { status: 'pending', notes: 'Initial cut' },
  )
  assert.equal(runRes.status, 201)
  const runId = (runRes.body as { id: number }).id

  const badRunPatch = await invoke(handler, 'PATCH', `/api/codeacademy/production-runs/${runId}`, {
    started_at: '2026-12-28T14:00:00Z',
    completed_at: '2026-12-28T13:00:00Z',
  })
  assert.equal(badRunPatch.status, 422)

  const runPatch = await invoke(handler, 'PATCH', `/api/codeacademy/production-runs/${runId}`, {
    status: 'in_progress',
    notes: 'Recording in progress',
    started_at: '2026-12-28T12:00:00Z',
  })
  assert.equal(runPatch.status, 200)
  assert.equal((runPatch.body as { status: string }).status, 'in_progress')

  // Workflow activity logging & 404 check.
  assert.equal((await invoke(handler, 'GET', '/api/codeacademy/workflows/999999/activity')).status, 404)

  const templates = await invoke(handler, 'GET', '/api/codeacademy/workflow-templates?is_active=true')
  const tplId = (templates.body as { items: Array<{ id: number }> }).items[0].id
  const wfRes = await invoke(handler, 'POST', `/api/codeacademy/production-runs/${runId}/workflow`, {
    template_id: tplId,
  })
  assert.equal(wfRes.status, 201)
  const wf = wfRes.body as { id: number; stage_instances: Array<{ id: number }> }
  const firstStageId = wf.stage_instances[0].id

  await invoke(handler, 'PATCH', `/api/codeacademy/workflows/${wf.id}/stages/${firstStageId}`, {
    status: 'in_progress',
    actor_type: 'human',
    actor_name: 'Tester',
  })
  await invoke(handler, 'PATCH', `/api/codeacademy/workflows/${wf.id}/stages/${firstStageId}`, {
    notes: 'Added code walkthrough examples',
    actor_type: 'human',
    actor_name: 'Tester',
  })

  const activityRes = await invoke(handler, 'GET', `/api/codeacademy/workflows/${wf.id}/activity`)
  assert.equal(activityRes.status, 200)
  const events = (activityRes.body as { items: Array<{ event_type: string; actor_name: string | null }> }).items
  assert.deepEqual(
    events.map((ev) => ev.event_type),
    ['workflow_created', 'stage_status_changed', 'stage_notes_updated'],
  )
  assert.equal(events[1].actor_name, 'Tester')

  // Deleting topicB cascades content, run, workflow, and activity events.
  assert.equal((await invoke(handler, 'DELETE', `/api/codeacademy/topics/${topicBId}`)).status, 204)
  assert.equal((await invoke(handler, 'GET', `/api/codeacademy/workflows/${wf.id}/activity`)).status, 404)
})

// ---------------------------------------------------------------------------
// Phase 7, Step 9: Overview dashboard aggregation & failure-isolation tests
// ---------------------------------------------------------------------------

function makeOverviewCandidate(overrides: Partial<CandidateView> = {}): CandidateView {
  return {
    id: 1,
    candidate_key: 'cand_alpha',
    recording_id: 10,
    project_id: 2,
    deliverable_id: null,
    gameplay_event_id: null,
    title: 'Boss phase clip',
    summary: null,
    review_status: 'pending',
    decision: 'unreviewed',
    source_start_seconds: 12,
    source_end_seconds: 45,
    review_clip_rel_path: null,
    thumbnail_rel_path: null,
    current_revision_number: 1,
    current_sha256: 'abc123',
    annotation_rel_path: null,
    recording: null,
    project: null,
    deliverable: null,
    created_at: '2026-12-20T10:00:00Z',
    updated_at: '2026-12-21T10:00:00Z',
    recording_filename: 'boss.mp4',
    clip_url: '/api/gamecut/vision-review/media/candidates/cand_alpha/clip',
    thumbnail_url: null,
    recording_media_url: '/api/gamecut/vision-review/media/recordings/10',
    clip_offset_seconds: 12,
    has_dedicated_clip: false,
    window_start_seconds: 12,
    window_end_seconds: 45,
    window_duration_seconds: 33,
    ...overrides,
  }
}

function makeOverviewReview(overrides: Partial<VisionReviewSummary> = {}): VisionReviewSummary {
  return {
    id: 101,
    name: 'Act 1 Cut Review',
    instructions: null,
    ai_review_enabled: true,
    ai_analysis_status: 'idle',
    ai_analysis_error: null,
    lifecycle_status: 'in_review',
    project_id: 2,
    deliverable_id: null,
    production_id: null,
    render_status: 'not_started',
    render_output_path: null,
    scheduled_upload_at: null,
    current_revision_number: 2,
    current_revision_sha256: 'sha256-rev2',
    recording_count: 1,
    proposed_edit_count: 4,
    approved_edit_count: 1,
    rejected_edit_count: 0,
    pending_edit_count: 3,
    approval_progress_pct: 25,
    created_at: '2026-12-22T08:00:00Z',
    updated_at: '2026-12-24T09:00:00Z',
    ...overrides,
  }
}

test('computeGameCutStats aggregates recordings, projects, deliverables, and handles null/empty slices', () => {
  assert.equal(computeGameCutStats(null, null), null)

  const empty = computeGameCutStats([], [])
  assert.ok(empty)
  assert.equal(empty.totalRecordings, 0)
  assert.equal(empty.totalProjects, 0)
  assert.equal(empty.totalDeliverables, 0)

  const recordings: Recording[] = [
    {
      id: 1,
      filename: 'hdr_boss.mkv',
      availability: 'available',
      file_verified: true,
      hdr: { type: 'HDR10' },
      video: { height: 2160 },
    },
    {
      id: 2,
      filename: 'old_run.mp4',
      availability: 'missing',
      file_verified: false,
    },
    {
      id: 3,
      filename: 'drive_b.mp4',
      availability: 'offline',
      file_verified: true,
      hdr: { type: 'HLG' },
    },
  ]

  const projects: Project[] = [
    {
      id: 10,
      name: 'Boss Guide',
      recordings_count: 2,
      status: 'active',
      deliverables: [
        {
          id: 1,
          project_id: 10,
          title: 'Main Video',
          deliverable_type: 'long_form',
          lifecycle: 'published',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-02T00:00:00Z',
        } as unknown as NonNullable<Project['deliverables']>[number],
        {
          id: 2,
          project_id: 10,
          title: 'Teaser Short',
          deliverable_type: 'short',
          lifecycle: 'draft',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-02T00:00:00Z',
        } as unknown as NonNullable<Project['deliverables']>[number],
      ],
    },
    {
      id: 11,
      name: 'Archive Run',
      recordings_count: 1,
      status: 'completed',
    },
  ]

  const stats = computeGameCutStats(recordings, projects)
  assert.ok(stats)
  assert.equal(stats.totalRecordings, 3)
  assert.equal(stats.hdrCount, 2)
  assert.equal(stats.availableCount, 1)
  assert.equal(stats.verifiedCount, 2)
  assert.equal(stats.missingOrOfflineCount, 2)
  assert.equal(stats.totalProjects, 2)
  assert.deepEqual(stats.projectStatusCounts, { active: 1, completed: 1 })
  assert.equal(stats.totalDeliverables, 2)
  assert.equal(stats.publishedDeliverables, 1)

  // Partial slice: recordings unavailable, projects still reported honestly.
  const partial = computeGameCutStats(null, projects)
  assert.ok(partial)
  assert.equal(partial.totalRecordings, 0)
  assert.equal(partial.totalProjects, 2)
})

test('computeVisionReviewStats summarizes reviews, candidates, AI activity, truncation, and partial failures', () => {
  assert.equal(computeVisionReviewStats(null, null), null)

  const candidates = [
    makeOverviewCandidate({ candidate_key: 'c1', review_status: 'pending' }),
    makeOverviewCandidate({ candidate_key: 'c2', review_status: 'approved' }),
    makeOverviewCandidate({ candidate_key: 'c3', review_status: 'needs_revision' }),
  ]

  const reviews = [
    makeOverviewReview({
      id: 1,
      name: 'Low Priority Draft',
      lifecycle_status: 'draft',
      pending_edit_count: 1,
      ai_analysis_status: 'idle',
      updated_at: '2026-12-23T12:00:00Z',
    }),
    makeOverviewReview({
      id: 2,
      name: 'High Pending Review',
      lifecycle_status: 'in_review',
      pending_edit_count: 5,
      ai_analysis_status: 'running',
      updated_at: '2026-12-24T12:00:00Z',
    }),
    makeOverviewReview({
      id: 3,
      name: 'Approved Review',
      lifecycle_status: 'approved',
      pending_edit_count: 0,
      ai_analysis_status: 'completed',
      updated_at: '2026-12-25T12:00:00Z',
    }),
    makeOverviewReview({
      id: 4,
      name: 'Queued AI Review',
      lifecycle_status: 'queued_for_ai',
      pending_edit_count: 0,
      ai_analysis_status: 'queued',
      updated_at: '2026-12-26T12:00:00Z',
    }),
  ]

  const stats = computeVisionReviewStats(
    {
      candidates,
      status_counts: { pending: 2, in_review: 1, needs_revision: 1, approved: 4 },
      total_candidates: 8,
      media_roots_configured: 2,
    },
    { items: reviews, total: 12 },
  )

  assert.ok(stats)
  assert.equal(stats.totalCandidates, 8)
  assert.equal(stats.pendingCandidates, 4)
  assert.equal(stats.mediaRootsConfigured, 2)
  assert.equal(stats.totalReviews, 12)
  assert.equal(stats.reviewsTruncated, true)
  assert.equal(stats.activeReviewsCount, 3)
  assert.equal(stats.pendingEditsTotal, 6)
  assert.equal(stats.aiActiveReviews, 2)
  assert.deepEqual(stats.reviewLifecycleCounts, {
    draft: 1,
    in_review: 1,
    approved: 1,
    queued_for_ai: 1,
  })
  // Sorted by pending_edit_count desc, then updated_at desc.
  assert.deepEqual(
    stats.pendingReviews.map((r) => r.id),
    [2, 1, 4],
  )
  assert.deepEqual(
    stats.pendingCandidateItems.map((c) => c.candidate_key),
    ['c1', 'c3'],
  )

  // Partial input: state API unavailable, reviews API succeeded.
  const onlyReviews = computeVisionReviewStats(null, { items: [reviews[1]], total: 1 })
  assert.ok(onlyReviews)
  assert.equal(onlyReviews.totalCandidates, 0)
  assert.equal(onlyReviews.totalReviews, 1)
  assert.equal(onlyReviews.reviewsTruncated, false)
})

test('computeCodeAcademyStats tracks topics, content statuses, and partial run summaries', () => {
  assert.equal(computeCodeAcademyStats(null, null, null), null)

  const topics: Topic[] = [
    {
      id: 1,
      title: 'TypeScript',
      description: null,
      status: 'active',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z',
    },
    {
      id: 2,
      title: 'Old Series',
      description: null,
      status: 'archived',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z',
    },
  ]

  const content: ContentPiece[] = [
    {
      id: 10,
      topic_id: 1,
      title: 'Generics Deep Dive',
      description: null,
      content_type: 'long_form_video',
      status: 'in_production',
      created_at: '2026-12-03T00:00:00Z',
      updated_at: '2026-12-04T00:00:00Z',
    },
    {
      id: 11,
      topic_id: 1,
      title: 'Utility Types Short',
      description: null,
      content_type: 'short_video',
      status: 'published',
      created_at: '2026-12-03T00:00:00Z',
      updated_at: '2026-12-05T00:00:00Z',
    },
    {
      id: 12,
      topic_id: 1,
      title: 'Narrowing',
      description: null,
      content_type: 'long_form_video',
      status: 'in_production',
      created_at: '2026-12-03T00:00:00Z',
      updated_at: '2026-12-06T00:00:00Z',
    },
  ]

  const stats = computeCodeAcademyStats(topics, content, {
    totalRuns: 4,
    statusCounts: { in_progress: 2, completed: 2 },
    checkedContentCount: 25,
    totalContentCount: 30,
    failedContentCount: 1,
    isPartial: true,
  })

  assert.ok(stats)
  assert.equal(stats.totalTopics, 2)
  assert.equal(stats.activeTopics, 1)
  assert.equal(stats.totalContent, 3)
  assert.equal(stats.inProductionCount, 2)
  assert.equal(stats.publishedCount, 1)
  assert.deepEqual(stats.contentStatusCounts, { in_production: 2, published: 1 })
  assert.equal(stats.runSummary?.isPartial, true)
  assert.equal(stats.runSummary?.failedContentCount, 1)
})

test('computeYouTubeSummary aggregates cached metrics honestly without fabricating zeros', () => {
  assert.equal(computeYouTubeSummary(null), null)

  const unconfigured: YouTubeAnalyticsBundle = {
    configured: false,
    scope: 'all',
    period_days: 56,
    cache_ttl_seconds: 7200,
    cache_status: 'unconfigured',
    is_stale: false,
    last_fetched_at: null,
    missing_prerequisites: ['YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_CHANNELS_JSON'],
    channels: [],
    error_code: null,
    error_message: null,
  }

  const setupStats = computeYouTubeSummary(unconfigured)
  assert.ok(setupStats)
  assert.equal(setupStats.configured, false)
  assert.deepEqual(setupStats.missingPrerequisites, [
    'YOUTUBE_OAUTH_CLIENT_ID',
    'YOUTUBE_CHANNELS_JSON',
  ])
  assert.equal(setupStats.totalViews, null)
  assert.equal(setupStats.totalWatchTimeMinutes, null)
  assert.equal(setupStats.totalNetSubscribers, null)

  const configuredBundle: YouTubeAnalyticsBundle = {
    configured: true,
    scope: 'all',
    period_days: 56,
    cache_ttl_seconds: 7200,
    cache_status: 'stale',
    is_stale: true,
    last_fetched_at: '2026-12-27T10:00:00Z',
    missing_prerequisites: [],
    error_code: 'quota_exceeded',
    error_message: 'Showing last cached snapshot',
    channels: [
      {
        channel_key: 'gc',
        label: 'GameCut',
        service_scope: 'gamecut',
        youtube_channel_id: 'UC1',
        channel_title: 'GameCut Official',
        custom_url: '@gamecut',
        period_days: 56,
        period_start: '2026-11-01',
        period_end: '2026-12-27',
        cache_status: 'stale',
        is_stale: true,
        fetched_at: '2026-12-27T10:00:00Z',
        next_refresh_at: '2026-12-27T12:00:00Z',
        source: 'cache',
        metrics: {
          views: 12000,
          watch_time_minutes: 4500,
          average_view_duration_seconds: 180,
          subscribers_gained: 120,
          subscribers_lost: 20,
          net_subscribers: null,
          subscriber_count_total: 5000,
          video_count_total: 40,
          total_view_count: 150000,
          unavailable_metrics: ['net_subscribers'],
        },
        daily_series: [],
        error_code: null,
        error_message: null,
      },
      {
        channel_key: 'ca',
        label: 'CodeAcademy',
        service_scope: 'codeacademy',
        youtube_channel_id: 'UC2',
        channel_title: 'CodeAcademy',
        custom_url: '@codeacademy',
        period_days: 56,
        period_start: '2026-11-01',
        period_end: '2026-12-27',
        cache_status: 'fresh',
        is_stale: false,
        fetched_at: '2026-12-27T10:00:00Z',
        next_refresh_at: '2026-12-27T12:00:00Z',
        source: 'api',
        metrics: {
          views: 3000,
          watch_time_minutes: null,
          average_view_duration_seconds: null,
          subscribers_gained: 40,
          subscribers_lost: 5,
          net_subscribers: null,
          subscriber_count_total: 1200,
          video_count_total: 25,
          total_view_count: 35000,
          unavailable_metrics: ['watch_time_minutes', 'net_subscribers'],
        },
        daily_series: [],
        error_code: null,
        error_message: null,
      },
    ],
  }

  const cachedStats = computeYouTubeSummary(configuredBundle)
  assert.ok(cachedStats)
  assert.equal(cachedStats.configured, true)
  assert.equal(cachedStats.isStale, true)
  assert.equal(cachedStats.channelCount, 2)
  assert.equal(cachedStats.channelsWithMetrics, 2)
  assert.equal(cachedStats.totalViews, 15000)
  assert.equal(cachedStats.totalWatchTimeMinutes, 4500)
  assert.equal(cachedStats.totalNetSubscribers, null)
  assert.equal(cachedStats.errorCode, 'quota_exceeded')
})

test('buildOverviewActivity sorts newest-first across all modules and generates valid deep-link routes', () => {
  const items = buildOverviewActivity({
    reviews: [
      makeOverviewReview({ id: 7, name: 'Review Seven', updated_at: '2026-12-28T05:00:00Z' }),
    ],
    candidates: [
      makeOverviewCandidate({
        candidate_key: 'boss_kill_01',
        title: 'Boss Kill',
        updated_at: '2026-12-28T04:00:00Z',
      }),
    ],
    projects: [
      {
        id: 42,
        name: 'Elden Guide',
        recordings_count: 3,
        status: 'active',
        updated_at: '2026-12-28T03:00:00Z',
      },
    ],
    recordings: [
      {
        id: 9,
        filename: 'capture_09.mkv',
        video: { height: 1440 },
        hdr: { type: 'HDR10' },
        availability: 'available',
        updated_at: '2026-12-28T02:00:00Z',
      },
    ],
    content: [
      {
        id: 5,
        topic_id: 1,
        title: 'Async Patterns',
        description: null,
        content_type: 'long_form_video',
        status: 'scripting',
        created_at: '2026-12-27T01:00:00Z',
        updated_at: '2026-12-28T01:00:00Z',
      },
    ],
    topics: [
      {
        id: 1,
        title: 'TypeScript Track',
        description: null,
        status: 'active',
        created_at: '2026-12-26T00:00:00Z',
        updated_at: '2026-12-27T12:00:00Z',
      },
    ],
    limit: 5,
  })

  assert.equal(items.length, 5)
  assert.deepEqual(
    items.map((item) => item.kind),
    ['review', 'candidate', 'project', 'recording', 'content'],
  )

  // Verify deep-link route formatting & parsing round-trip.
  assert.equal(formatRoute(items[0].route), '/gamecut/vision-review/reviews/7')
  assert.deepEqual(
    parseRoute(formatRoute(items[0].route)),
    { ...items[0].route, candidateId: undefined, deliverableId: undefined, projectId: undefined },
  )
  assert.equal(formatRoute(items[1].route), '/gamecut/vision-review/boss_kill_01')
  assert.deepEqual(
    parseRoute(formatRoute(items[1].route)),
    { ...items[1].route, reviewId: undefined, deliverableId: undefined, projectId: undefined },
  )
  assert.equal(formatRoute(items[2].route), '/gamecut/projects?project=42')
  assert.deepEqual(
    parseRoute(formatRoute(items[2].route)),
    { ...items[2].route, candidateId: undefined, reviewId: undefined, deliverableId: undefined },
  )
  assert.equal(formatRoute(items[3].route), '/gamecut/recordings')
  assert.equal(formatRoute(items[4].route), '/codeacademy/content')
})

test('getLatestTimestamp and formatCalendarScope handle edge cases cleanly', () => {
  assert.equal(getLatestTimestamp([null, undefined, 'invalid-date']), null)
  assert.equal(
    getLatestTimestamp([
      '2026-12-20T08:00:00Z',
      '2026-12-28T06:00:00Z',
      null,
      '2026-12-25T12:00:00Z',
    ]),
    '2026-12-28T06:00:00Z',
  )

  const baseEvent: CalendarEvent = {
    id: 'ev-1',
    title: 'Sync',
    service: 'developerhub',
    event_type: 'reminder',
    date: '2026-12-29',
    start_time: '09:00',
    end_time: '10:00',
    all_day: false,
    status: 'planned',
    linked_entity: '',
    notes: '',
    created_at: '2026-12-28T00:00:00Z',
    updated_at: '2026-12-28T00:00:00Z',
  }
  assert.equal(formatCalendarScope(baseEvent), 'DeveloperHub')
  assert.equal(formatCalendarScope({ ...baseEvent, service: 'gamecut' }), 'GameCut')
  assert.equal(formatCalendarScope({ ...baseEvent, service: 'codeacademy' }), 'CodeAcademy')
})

test('Overview backend endpoints isolate partial failures without falling back to mock data', async () => {
  const originalFetch = globalThis.fetch
  const handler = createMockApiHandler()

  // Verify mock endpoints return live structures for Overview consumption.
  const [healthRes, stateRes, reviewsRes, ytRes, topicsRes, contentRes] = await Promise.all([
    invoke(handler, 'GET', '/api/health'),
    invoke(handler, 'GET', '/api/gamecut/vision-review/state'),
    invoke(handler, 'GET', '/api/gamecut/vision-review/reviews?limit=200'),
    invoke(handler, 'GET', '/api/analytics/youtube?scope=all&period_days=56'),
    invoke(handler, 'GET', '/api/codeacademy/topics'),
    invoke(handler, 'GET', '/api/codeacademy/content-pieces'),
  ])

  assert.equal(healthRes.status, 200)
  assert.equal(stateRes.status, 200)
  assert.equal(reviewsRes.status, 200)
  assert.equal(ytRes.status, 200)
  assert.equal(topicsRes.status, 200)
  assert.equal(contentRes.status, 200)

  // Verify partial failure propagation: if Analytics fails (503), Vision Review still succeeds,
  // and neither silently falls back to mock fixtures.
  globalThis.fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url.includes('/api/analytics/youtube')) {
      return new Response(JSON.stringify({ detail: 'Analytics service offline' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (url.includes('/api/gamecut/vision-review/reviews')) {
      return new Response(JSON.stringify(reviewsRes.body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ detail: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    const [ytResult, reviewsResult] = await Promise.allSettled([
      analyticsApi.getYouTubeAnalytics({ scope: 'all', periodDays: 56 }),
      visionReviewApi.listReviews({ limit: 200 }),
    ])

    assert.equal(ytResult.status, 'rejected')
    assert.ok(ytResult.reason instanceof ApiError)
    assert.equal(ytResult.reason.status, 503)
    assert.equal(reviewsResult.status, 'fulfilled')
    assert.ok(Array.isArray(reviewsResult.value.items))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('vite config derives allowedHosts strictly from ALLOWED_HOSTS without hardcoded hostnames', () => {
  const originalAllowedHosts = process.env.ALLOWED_HOSTS
  const originalApiMode = process.env.API_MODE
  const originalDevHost = process.env.DEV_HOST
  const originalDevPort = process.env.DEV_PORT
  const resolver = viteConfig as (env: { mode: string; command: string }) => {
    server?: { allowedHosts?: string[] | true; host?: string; port?: number; proxy?: Record<string, unknown> }
    preview?: { allowedHosts?: string[] | true; host?: string; port?: number; proxy?: Record<string, unknown> }
  }

  try {
    delete process.env.API_MODE
    delete process.env.ALLOWED_HOSTS
    delete process.env.DEV_HOST
    delete process.env.DEV_PORT

    const defaultCfg = resolver({ mode: 'development', command: 'serve' })
    assert.equal(defaultCfg.server?.allowedHosts, undefined)
    assert.equal(defaultCfg.preview?.allowedHosts, undefined)
    assert.equal(defaultCfg.server?.host, '0.0.0.0')
    assert.equal(defaultCfg.server?.port, 5173)
    assert.equal(defaultCfg.preview?.host, '0.0.0.0')
    assert.equal(defaultCfg.preview?.port, 5173)
    assert.deepEqual(Object.keys(defaultCfg.server?.proxy ?? {}), ['/api'])

    process.env.ALLOWED_HOSTS = '   '
    const blankCfg = resolver({ mode: 'development', command: 'serve' })
    assert.equal(blankCfg.server?.allowedHosts, undefined)
    assert.equal(blankCfg.preview?.allowedHosts, undefined)

    process.env.ALLOWED_HOSTS = 'custom.local, 192.168.1.50, dev-workstation.local, custom.local'
    process.env.DEV_HOST = '127.0.0.1'
    process.env.DEV_PORT = '5174'
    const customCfg = resolver({ mode: 'development', command: 'serve' })
    const expectedHosts = ['custom.local', '192.168.1.50', 'dev-workstation.local']
    assert.deepEqual(customCfg.server?.allowedHosts, expectedHosts)
    assert.deepEqual(customCfg.preview?.allowedHosts, expectedHosts)
    assert.equal(customCfg.server?.host, '127.0.0.1')
    assert.equal(customCfg.server?.port, 5174)
    assert.equal(customCfg.preview?.host, '127.0.0.1')
    assert.equal(customCfg.preview?.port, 5174)

    process.env.API_MODE = 'mock'
    process.env.ALLOWED_HOSTS = '.run.app'
    delete process.env.DEV_HOST
    delete process.env.DEV_PORT
    const mockCfg = resolver({ mode: 'development', command: 'serve' })
    assert.equal(mockCfg.server?.port, 3000)
    assert.equal(mockCfg.preview?.port, 3000)
    assert.deepEqual(mockCfg.server?.allowedHosts, ['.run.app'])
    assert.deepEqual(mockCfg.preview?.allowedHosts, ['.run.app'])
    assert.deepEqual(mockCfg.server?.proxy, {})
  } finally {
    if (originalAllowedHosts === undefined) delete process.env.ALLOWED_HOSTS
    else process.env.ALLOWED_HOSTS = originalAllowedHosts
    if (originalApiMode === undefined) delete process.env.API_MODE
    else process.env.API_MODE = originalApiMode
    if (originalDevHost === undefined) delete process.env.DEV_HOST
    else process.env.DEV_HOST = originalDevHost
    if (originalDevPort === undefined) delete process.env.DEV_PORT
    else process.env.DEV_PORT = originalDevPort
  }
})

test('routing parses and formats /pipeline and /pipeline/runs/:runId cleanly', () => {
  assert.deepEqual(parseRoute('/pipeline'), { section: 'global', page: 'pipeline' })
  assert.equal(formatRoute({ section: 'global', page: 'pipeline' }), '/pipeline')

  assert.deepEqual(parseRoute('/pipeline/runs/42'), {
    section: 'global',
    page: 'pipeline',
    runId: '42',
  })
  assert.equal(
    formatRoute({ section: 'global', page: 'pipeline', runId: '42' }),
    '/pipeline/runs/42',
  )
})

test('pipelineAdapter validates URLs, builds payloads, and computes progress and stage actions', () => {
  assert.equal(
    validateExternalPublishUrl(' https://youtube.com/watch?v=abc123 '),
    'https://youtube.com/watch?v=abc123',
  )
  assert.throws(() => validateExternalPublishUrl(''), /required/)
  assert.throws(() => validateExternalPublishUrl('javascript:alert(1)'), /http:\/\/ or https:\/\//)
  assert.throws(() => validateExternalPublishUrl('not-a-url'), /http:\/\/ or https:\/\//)

  assert.equal(isSafeExternalLink('https://youtube.com/watch?v=abc123'), true)
  assert.equal(isSafeExternalLink('http://localhost:3000/video'), true)
  assert.equal(isSafeExternalLink('javascript:alert(1)'), false)
  assert.equal(isSafeExternalLink(null), false)

  assert.deepEqual(
    toBackendInitiatePayload({
      project_name: '  Demo Project ',
      deliverable_title: '  ',
      notes: ' Initial note ',
      timezone: 'UTC',
    }),
    {
      project_name: 'Demo Project',
      notes: 'Initial note',
      timezone: 'UTC',
    },
  )

  assert.deepEqual(
    toBackendVisionReviewPayload({
      name: '  Review 1 ',
      instructions: '  ',
      ai_review_enabled: false,
      recording_ids: [1, 2],
    }),
    {
      name: 'Review 1',
      ai_review_enabled: false,
      recording_ids: [1, 2],
    },
  )

  assert.deepEqual(
    toBackendStageUpdatePayload({ status: 'in_progress', notes: '  Started ' }),
    {
      actor_type: 'human',
      actor_name: 'Local user',
      status: 'in_progress',
      notes: 'Started',
    },
  )

  assert.deepEqual(
    toBackendPublishPayload({
      external_url: 'https://youtu.be/xyz',
      external_video_id: ' xyz ',
      notes: '  Shipped ',
    }),
    {
      external_url: 'https://youtu.be/xyz',
      external_video_id: 'xyz',
      actor_type: 'human',
      actor_name: 'Local user',
      notes: 'Shipped',
    },
  )
  assert.throws(
    () =>
      toBackendPublishPayload({
        external_url: 'https://youtu.be/xyz',
        external_video_id: '   ',
      }),
    /video ID is required/,
  )

  assert.equal(formatPipelineStatus('awaiting_approval'), 'Awaiting Approval')
  assert.equal(getPipelineStatusClass('published'), 'run-status-completed')
  assert.equal(getPipelineStatusClass('awaiting_approval'), 'run-status-awaiting_approval')
  assert.equal(getPipelineStatusClass('failed'), 'run-status-failed')
  assert.equal(getPipelineStatusClass('skipped'), 'run-status-skipped')
  assert.equal(
    isContentPieceEligibleToInitiate({ id: 1, topic_id: 1, title: 'Active', content_type: 'long_form', status: 'planned' }),
    true,
  )
  assert.equal(
    isContentPieceEligibleToInitiate({ id: 2, topic_id: 1, title: 'Old', content_type: 'short', status: 'archived' }),
    false,
  )

  const sampleStage: BackendWorkflowStageInstance = {
    id: 10,
    workflow_instance_id: 5,
    stage_key: 'review',
    name: 'Review',
    description: null,
    position: 1,
    execution_type: 'manual',
    completion_criteria: null,
    is_required: true,
    requires_approval: true,
    status: 'in_progress',
    notes: null,
    created_at: '2026-12-28T00:00:00Z',
    updated_at: '2026-12-28T00:00:00Z',
    depends_on_stage_instance_ids: [],
  }
  const actions = getPipelineStageActions(sampleStage)
  assert.ok(actions.some((a) => a.targetStatus === 'awaiting_approval'))
  assert.equal(actions.some((a) => a.targetStatus === 'completed'), false)
  assert.equal(actions.some((a) => a.targetStatus === 'skipped'), false)

  const mockRunView = {
    content_piece: { id: 1, topic_id: 1, title: 'Test', content_type: 'long_form', status: 'in_production' },
    production_run: {
      id: 1,
      content_piece_id: 1,
      status: 'in_progress',
      run_number: 1,
      notes: null,
      started_at: null,
      completed_at: null,
      created_at: '2026-12-28T00:00:00Z',
    },
    workflow: {
      id: 5,
      production_run_id: 1,
      template_id: 1,
      template_name: 'Standard',
      template_version: 1,
      status: 'in_progress',
      created_at: '2026-12-28T00:00:00Z',
      updated_at: '2026-12-28T00:00:00Z',
      stage_instances: [
        { ...sampleStage, id: 1, status: 'completed' },
        { ...sampleStage, id: 2, status: 'in_progress' },
      ],
    },
    workflow_rollup_status: 'in_progress',
    primary_link: null,
    links: [],
    project: null,
    deliverable: null,
    vision_review: null,
    calendar_events: [],
    can_publish: false,
    publish_blockers: ['Workflow not finished'],
  } as PipelineRunView

  const prog = computePipelineRunProgress(mockRunView)
  assert.equal(prog.total, 2)
  assert.equal(prog.completed, 1)
  assert.equal(prog.percent, 50)
})

test('pipelineApi propagates 422 and 500 errors in real mode without mock fallback', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/vision-review')) {
        return new Response(
          JSON.stringify({ code: 'validation_error', detail: 'Project has no attached recordings.' }),
          { status: 422, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(
        JSON.stringify({ code: 'internal_error', detail: 'Database unreachable.' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } },
      )
    }

    await assert.rejects(
      () => pipelineApi.createVisionReview(7, { name: 'Check' }),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 422 &&
        err.message.includes('no attached recordings'),
    )
    await assert.rejects(
      () => pipelineApi.getRun(7),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 500 &&
        err.message.includes('Database unreachable'),
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('mock /api/pipeline/* executes initiate, idempotency, Vision Review, stage transitions, and guarded publish lifecycle', async () => {
  const handler = createMockApiHandler()

  // Initial content piece view has zero runs
  const emptyPiece = await invoke(handler, 'GET', '/api/pipeline/content-pieces/1')
  assert.equal(emptyPiece.status, 200)
  assert.equal((emptyPiece.body as PipelineContentPieceView).total_runs, 0)

  // Mismatched template is rejected with 422
  const templatesRes = await invoke(handler, 'GET', '/api/codeacademy/workflow-templates?is_active=true')
  const templates = (templatesRes.body as PaginatedResponse<{ id: number; content_type: string }>).items
  const shortTemplate = templates.find((t) => t.content_type === 'short')!
  const badTpl = await invoke(handler, 'POST', '/api/pipeline/content-pieces/1/initiate', {
    template_id: shortTemplate.id,
  })
  assert.equal(badTpl.status, 422)

  // Initiate production (201) with calendar event dates
  const initiated = await invoke(handler, 'POST', '/api/pipeline/content-pieces/1/initiate', {
    project_name: 'Pipeline Test Project',
    deliverable_title: 'Pipeline Test Video',
    schedule_start_at: '2026-12-29T16:00:00Z',
    schedule_end_at: '2026-12-29T18:00:00Z',
    target_publish_at: '2026-12-30T18:00:00Z',
  })
  assert.equal(initiated.status, 201)
  const runView = initiated.body as PipelineRunView
  const runId = runView.production_run.id
  assert.equal(runView.content_piece.status, 'in_production')
  assert.equal(runView.project?.name, 'Pipeline Test Project')
  assert.equal(runView.deliverable?.title, 'Pipeline Test Video')
  assert.equal(runView.calendar_events.length, 2)
  assert.equal(runView.can_publish, false)

  // Idempotent replay by production_run_id returns 200 without duplicating
  const replay = await invoke(handler, 'POST', '/api/pipeline/content-pieces/1/initiate', {
    production_run_id: runId,
  })
  assert.equal(replay.status, 200)
  assert.equal((replay.body as PipelineRunView).production_run.id, runId)

  // Vision Review creation rejected when project has no recordings (422)
  const noRecReview = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/vision-review`, {
    name: 'Early Review',
  })
  assert.equal(noRecReview.status, 422)

  // Attach a recording to the linked GameCut project
  const projectId = runView.project!.id
  const attachRes = await invoke(handler, 'POST', `/api/gamecut/projects/${projectId}/recordings`, {
    recording_id: 1,
    role: 'primary',
  })
  assert.equal(attachRes.status, 201)

  // Cross-project recording rejected (422)
  const crossRecReview = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/vision-review`, {
    name: 'Invalid Recording Review',
    recording_ids: [2],
  })
  assert.equal(crossRecReview.status, 422)

  // Valid Vision Review created (201)
  const createdReview = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/vision-review`, {
    name: 'Pipeline Review',
    instructions: 'Check intro cut',
  })
  assert.equal(createdReview.status, 201)
  const reviewView = createdReview.body as PipelineRunView
  assert.equal(reviewView.vision_review?.name, 'Pipeline Review')
  assert.equal(reviewView.deliverable?.lifecycle, 'in_review')

  // Duplicate Vision Review rejected (409)
  const dupReview = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/vision-review`, {
    name: 'Second Review',
  })
  assert.equal(dupReview.status, 409)

  // Stage transition rejects skipping prerequisites (422)
  const stages = reviewView.workflow!.stage_instances.slice().sort((a, b) => a.position - b.position)
  const startSecond = await invoke(handler, 'PATCH', `/api/pipeline/runs/${runId}/stages/${stages[1].id}`, {
    status: 'in_progress',
  })
  assert.equal(startSecond.status, 200)
  const completeSecondEarly = await invoke(handler, 'PATCH', `/api/pipeline/runs/${runId}/stages/${stages[1].id}`, {
    status: 'completed',
  })
  assert.equal(completeSecondEarly.status, 422)

  // Complete all stages in order honoring approval safeguards
  for (const stage of stages) {
    const freshRes = await invoke(handler, 'GET', `/api/pipeline/runs/${runId}`)
    const freshStage = (freshRes.body as PipelineRunView).workflow!.stage_instances.find(
      (s) => s.id === stage.id,
    )!
    if (freshStage.status === 'pending') {
      const s = await invoke(handler, 'PATCH', `/api/pipeline/runs/${runId}/stages/${stage.id}`, {
        status: 'in_progress',
      })
      assert.equal(s.status, 200)
    }
    if (freshStage.requires_approval) {
      const a = await invoke(handler, 'PATCH', `/api/pipeline/runs/${runId}/stages/${stage.id}`, {
        status: 'awaiting_approval',
      })
      assert.equal(a.status, 200)
    }
    const c = await invoke(handler, 'PATCH', `/api/pipeline/runs/${runId}/stages/${stage.id}`, {
      status: 'completed',
    })
    assert.equal(c.status, 200)
  }

  // Publish still blocked because Vision Review is not approved yet
  const blockedPublish = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/publish`, {
    external_url: 'https://youtube.com/watch?v=test123',
    external_video_id: 'test123',
  })
  assert.equal(blockedPublish.status, 422)

  // Approve the linked Vision Review
  const approveReview = await invoke(
    handler,
    'PATCH',
    `/api/gamecut/vision-review/reviews/${reviewView.vision_review!.id}`,
    { lifecycle_status: 'approved' },
  )
  assert.equal(approveReview.status, 200)

  // Now run is publishable
  const readyRes = await invoke(handler, 'GET', `/api/pipeline/runs/${runId}`)
  const readyView = readyRes.body as PipelineRunView
  assert.equal(readyView.can_publish, true)
  assert.equal(readyView.publish_blockers.length, 0)

  // Invalid publish URL rejected (422)
  const badUrlPub = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/publish`, {
    external_url: 'ftp://example.com/file',
    external_video_id: 'test123',
  })
  assert.equal(badUrlPub.status, 422)

  // Valid publish succeeds (200) and updates deliverable, content piece, and calendar event
  const published = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/publish`, {
    external_url: 'https://youtube.com/watch?v=test123',
    external_video_id: 'test123',
  })
  assert.equal(published.status, 200)
  const publishedView = published.body as PipelineRunView
  assert.equal(publishedView.deliverable?.lifecycle, 'published')
  assert.equal(publishedView.deliverable?.external_video_id, 'test123')
  assert.equal(publishedView.content_piece.status, 'published')
  const publishEvent = publishedView.calendar_events.find((e) => e.event_type === 'publishing')
  assert.equal(publishEvent?.status, 'completed')
  assert.equal(publishEvent?.external_url, 'https://youtube.com/watch?v=test123')

  // Duplicate publish returns 409
  const dupPub = await invoke(handler, 'POST', `/api/pipeline/runs/${runId}/publish`, {
    external_url: 'https://youtube.com/watch?v=test123',
    external_video_id: 'test123',
  })
  assert.equal(dupPub.status, 409)
})




