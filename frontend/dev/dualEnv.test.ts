import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import {
  DEFAULT_CODEACADEMY_URL,
  DEFAULT_GAMECUT_URL,
  DEFAULT_VISION_REVIEW_URL,
  buildRealProxyConfig,
  parseAllowedHosts,
  parseApiMode,
  parsePort,
} from './apiConfig.ts'
import { createMockApiHandler, type MockRequest, type MockResponse } from './mockApiPlugin.ts'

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

test('buildRealProxyConfig preserves exact local targets and rewrites', () => {
  const proxy = buildRealProxyConfig({})
  assert.equal(proxy['/api/gamecut'].target, DEFAULT_GAMECUT_URL)
  assert.equal(proxy['/api/gamecut'].rewrite('/api/gamecut/health'), '/health')
  assert.equal(proxy['/api/gamecut'].rewrite('/api/gamecut/api/recordings?limit=100'), '/api/recordings?limit=100')

  assert.equal(proxy['/api/codeacademy'].target, DEFAULT_CODEACADEMY_URL)
  assert.equal(proxy['/api/codeacademy'].rewrite('/api/codeacademy/health'), '/api/health')
  assert.equal(proxy['/api/codeacademy'].rewrite('/api/codeacademy/topics?limit=100'), '/api/topics?limit=100')

  assert.equal(proxy['/api/vision-review'].target, DEFAULT_VISION_REVIEW_URL)
  assert.equal(proxy['/api/vision-review'].rewrite('/api/vision-review/api/state'), '/api/state')
  assert.equal(proxy['/api/vision-review'].rewrite('/api/vision-review/media/clip.mp4'), '/media/clip.mp4')

  const overridden = buildRealProxyConfig({
    GAMECUT_API_URL: 'https://gamecut.internal.example',
    CODEACADEMY_API_URL: 'https://codeacademy.internal.example',
    VISION_REVIEW_API_URL: 'https://vision.internal.example',
  })
  assert.equal(overridden['/api/gamecut'].target, 'https://gamecut.internal.example')
  assert.equal(overridden['/api/codeacademy'].target, 'https://codeacademy.internal.example')
  assert.equal(overridden['/api/vision-review'].target, 'https://vision.internal.example')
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

test('mock API handler enforces Vision Review expected_sha256 concurrency contract', async () => {
  const handler = createMockApiHandler()

  const stateRes = await invoke(handler, 'GET', '/api/vision-review/api/state')
  assert.equal(stateRes.status, 200)
  const state = stateRes.body as {
    sha256: string
    candidates: Array<{ candidate_id: string; annotation: Record<string, unknown> }>
  }
  assert.equal(state.candidates.length, 1)

  const conflictRes = await invoke(handler, 'PUT', '/api/vision-review/api/annotations', {
    expected_sha256: 'stale-sha',
    candidate_id: state.candidates[0].candidate_id,
    candidate: state.candidates[0].annotation,
  })
  assert.equal(conflictRes.status, 409)

  const updatedAnnotation = { ...state.candidates[0].annotation, reviewer_notes: 'Updated in mock test' }
  const saveRes = await invoke(handler, 'PUT', '/api/vision-review/api/annotations', {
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
