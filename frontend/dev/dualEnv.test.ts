import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import {
  DEFAULT_CODEACADEMY_URL,
  DEFAULT_GAMECUT_URL,
  buildRealProxyConfig,
  parseAllowedHosts,
  parseApiMode,
  parsePort,
} from './apiConfig.ts'
import { createMockApiHandler, type MockRequest, type MockResponse } from './mockApiPlugin.ts'
import { apiRequest } from '../src/services/apiClient.ts'
import {
  calendarRepository,
  filterEventsByScope,
  getCalendarStorageKey,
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

test('buildRealProxyConfig consolidates Vision Review under GameCut without port 8765', () => {
  const proxy = buildRealProxyConfig({})
  assert.deepEqual(Object.keys(proxy).sort(), ['/api/codeacademy', '/api/gamecut'])

  assert.equal(proxy['/api/gamecut'].target, DEFAULT_GAMECUT_URL)
  assert.equal(proxy['/api/gamecut'].rewrite('/api/gamecut/health'), '/health')
  assert.equal(proxy['/api/gamecut'].rewrite('/api/gamecut/api/recordings?limit=100'), '/api/recordings?limit=100')
  assert.equal(proxy['/api/gamecut'].rewrite('/api/gamecut/api/vision-review/state'), '/api/vision-review/state')
  assert.equal(
    proxy['/api/gamecut'].rewrite('/api/gamecut/api/vision-review/media/clip.mp4'),
    '/api/vision-review/media/clip.mp4',
  )

  assert.equal(proxy['/api/codeacademy'].target, DEFAULT_CODEACADEMY_URL)
  assert.equal(proxy['/api/codeacademy'].rewrite('/api/codeacademy/health'), '/api/health')
  assert.equal(proxy['/api/codeacademy'].rewrite('/api/codeacademy/topics?limit=100'), '/api/topics?limit=100')

  for (const rule of Object.values(proxy)) {
    assert.equal(rule.target.includes('8765'), false)
  }

  const overridden = buildRealProxyConfig({
    GAMECUT_API_URL: 'https://gamecut.internal.example',
    CODEACADEMY_API_URL: 'https://codeacademy.internal.example',
  })
  assert.equal(overridden['/api/gamecut'].target, 'https://gamecut.internal.example')
  assert.equal(overridden['/api/codeacademy'].target, 'https://codeacademy.internal.example')
})

test('mock API handler isolates mock mode header and supports GameCut routes', async () => {
  const handler = createMockApiHandler()

  const health = await invoke(handler, 'GET', '/api/gamecut/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers['x-developerhub-api-mode'], 'mock')
  assert.deepEqual(health.body, { status: 'ok', mode: 'mock' })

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
  } finally {
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})


