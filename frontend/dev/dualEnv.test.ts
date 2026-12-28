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
import type { BackendCalendarEvent, HealthResponse } from '../src/types/domain.ts'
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

test('mock API handler supports full CodeAcademy CRUD and workflow stage transitions', async () => {
  const handler = createMockApiHandler()

  const createdTopic = await invoke(handler, 'POST', '/api/codeacademy/topics', {
    title: 'Testing Topic',
    description: 'Verifies contract',
  })
  assert.equal(createdTopic.status, 201)
  const topicId = (createdTopic.body as { id: number }).id

  const patchedTopic = await invoke(handler, 'PATCH', `/api/codeacademy/topics/${topicId}`, {
    title: 'Updated Topic',
  })
  assert.equal(patchedTopic.status, 200)
  assert.equal((patchedTopic.body as { title: string }).title, 'Updated Topic')

  const createdContent = await invoke(handler, 'POST', '/api/codeacademy/content', {
    title: 'Test Video',
    topic_id: topicId,
    content_type: 'short',
    target_duration_seconds: 90,
  })
  assert.equal(createdContent.status, 201)
  const contentId = (createdContent.body as { id: number }).id

  const createdRun = await invoke(handler, 'POST', '/api/codeacademy/production-runs', {
    content_piece_id: contentId,
  })
  assert.equal(createdRun.status, 201)
  const stages = (createdRun.body as { workflow_instance: { stages: Array<{ id: number; status: string }> } })
    .workflow_instance.stages
  assert.equal(stages.length, 4)

  const started = await invoke(handler, 'POST', `/api/codeacademy/workflow-execution/stages/${stages[0].id}/start`)
  assert.equal(started.status, 200)
  assert.equal((started.body as { status: string }).status, 'in_progress')

  const completed = await invoke(handler, 'POST', `/api/codeacademy/workflow-execution/stages/${stages[0].id}/complete`)
  assert.equal(completed.status, 200)
  assert.equal((completed.body as { status: string }).status, 'awaiting_approval')

  const approved = await invoke(handler, 'POST', `/api/codeacademy/workflow-execution/stages/${stages[0].id}/approve`)
  assert.equal(approved.status, 200)
  assert.equal((approved.body as { status: string }).status, 'completed')

  const deleted = await invoke(handler, 'DELETE', `/api/codeacademy/topics/${topicId}`)
  assert.equal(deleted.status, 204)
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


