import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import {
  DEFAULT_DEVELOPERHUB_URL,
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
  buildUtcDateRange,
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
  getAvailableStageActions,
  getIncompletePrerequisites,
  normalizeTargetDuration,
  resolveStageTransitionStatus,
  toBackendContentPayload,
  toBackendTopicPayload,
} from '../src/services/codeAcademyAdapter.ts'
import { codeAcademyApi } from '../src/services/codeAcademyApi.ts'
import type {
  BackendCalendarEvent,
  BackendProductionRun,
  BackendWorkflowInstance,
  BackendWorkflowStageInstance,
  ContentPiece,
  HealthResponse,
  Topic,
  WorkflowStage,
} from '../src/types/domain.ts'
import {
  calendarRepository,
  filterEventsByScope,
  getCalendarStorageKey,
  getUpcomingEvents,
} from '../src/services/calendarRepository.ts'

function invoke(
  handler: ReturnType<typeof createMockApiHandler>,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; headers: Record<string, string>; body: unknown; calledNext: boolean }> {
  return new Promise((resolve) => {
    const emitter = new EventEmitter()
    const req: MockRequest = {
      method,
      url,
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

test('buildRealProxyConfig routes all /api/* paths unchanged to the unified DeveloperHub backend', () => {
  const proxy = buildRealProxyConfig({})
  assert.deepEqual(Object.keys(proxy), ['/api'])

  const apiRule = proxy['/api']
  assert.equal(apiRule.target, DEFAULT_DEVELOPERHUB_URL)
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
  assert.equal(withLegacyVars['/api'].target, DEFAULT_DEVELOPERHUB_URL)

  const overridden = buildRealProxyConfig({
    DEVELOPERHUB_API_URL: 'https://devhub.internal.example/',
  })
  assert.equal(overridden['/api'].target, 'https://devhub.internal.example')
})

test('vite config registers mock plugin strictly in mock mode and proxies /api in real mode', () => {
  const originalApiMode = process.env.API_MODE
  const originalBackendUrl = process.env.DEVELOPERHUB_API_URL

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
    const resolver = viteConfig as (env: { mode: string; command: string }) => {
      plugins?: unknown
      server?: { proxy?: Record<string, { target: string; rewrite?: (path: string) => string }> }
    }

    const realCfg = resolver({ mode: 'development', command: 'serve' })
    assert.equal(pluginNames(realCfg.plugins).includes('developerhub-mock-api'), false)
    assert.deepEqual(Object.keys(realCfg.server?.proxy ?? {}), ['/api'])
    assert.equal(realCfg.server?.proxy?.['/api'].target, DEFAULT_DEVELOPERHUB_URL)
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
  }
})

test('mock API handler serves unified /api/health without legacy module health routes', async () => {
  const handler = createMockApiHandler()

  const health = await invoke(handler, 'GET', '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers['x-developerhub-api-mode'], 'mock')
  assert.deepEqual(health.body, {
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
  })
  assert.equal('mode' in (health.body as Record<string, unknown>), false)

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

test('mock API handler enforces Vision Review expected_sha256 concurrency contract under GameCut', async () => {
  const handler = createMockApiHandler()

  const stateRes = await invoke(handler, 'GET', '/api/gamecut/api/vision-review/state')
  assert.equal(stateRes.status, 200)
  assert.equal(stateRes.headers['x-developerhub-api-mode'], 'mock')
  const state = stateRes.body as {
    sha256: string
    candidates: Array<{ candidate_id: string; annotation: Record<string, unknown> }>
  }
  assert.equal(state.candidates.length, 3)

  const conflictRes = await invoke(handler, 'PUT', '/api/gamecut/api/vision-review/annotations', {
    expected_sha256: 'stale-sha',
    candidate_id: state.candidates[0].candidate_id,
    candidate: state.candidates[0].annotation,
  })
  assert.equal(conflictRes.status, 409)

  const updatedAnnotation = { ...state.candidates[0].annotation, reviewer_notes: 'Updated in mock test' }
  const saveRes = await invoke(handler, 'PUT', '/api/gamecut/api/vision-review/annotations', {
    expected_sha256: state.sha256,
    candidate_id: state.candidates[0].candidate_id,
    candidate: updatedAnnotation,
  })
  assert.equal(saveRes.status, 200)
  const saved = saveRes.body as { sha256: string; backup_path: string; candidate: { reviewer_notes: string } }
  assert.notEqual(saved.sha256, state.sha256)
  assert.equal(saved.candidate.reviewer_notes, 'Updated in mock test')
  assert.equal(typeof saved.backup_path, 'string')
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
