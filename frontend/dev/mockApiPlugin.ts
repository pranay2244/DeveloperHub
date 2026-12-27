import type { Plugin, PreviewServer, ViteDevServer } from 'vite'

type Topic = { id: number; title: string; description: string | null; status: string }
type Content = {
  id: number
  topic_id: number
  title: string
  description: string | null
  content_type: string
  target_duration_seconds: number | null
  status: string
}
type Stage = { id: number; name: string; status: string }
type ProductionRun = {
  id: number
  content_piece_id: number
  run_number: number
  status: string
  workflow_instance: { stages: Stage[] }
}

type EvidenceDimension = {
  status: string
  supports_label: boolean | null
  observations: string[]
  evidence_refs: string[]
  context_needed: boolean
}

type VisionEvent = {
  event_id: string
  source_label: string
  event_label: string | null
  alternative_labels: string[]
  subcategory: string | null
  hypothesis_only: boolean
  annotation_status: string
  source_relative_start_seconds: number | null
  source_relative_end_seconds: number | null
  boundaries_status: string
  confidence: number | null
  visual_evidence: EvidenceDimension
  audio_dialogue_evidence: EvidenceDimension
  uncertainty_notes: string[]
  reviewer_notes: string
}

type VisionReviewHistoryItem = {
  reviewer_id: string
  reviewed_at: string
  status: string
  change_summary: string
}

type VisionCandidate = {
  candidate_id: string
  recording_id: number
  recording_number: number | null
  recording_filename: string
  position: number
  previous_candidate_id: string | null
  next_candidate_id: string | null
  review_clip_offset_seconds: number
  review_clip_url: string
  source_interval: { start_seconds: number; end_seconds_exclusive: number }
  provisional_category: string
  annotation: {
    annotation_status: string
    provisional_source_label: string
    confidence: number | null
    uncertainty_notes: string[]
    reviewer_notes: string
    events: VisionEvent[]
    review_history: VisionReviewHistoryItem[]
  }
}

export type MockRequest = {
  method?: string
  url?: string
  on: (event: string, listener: (chunk?: unknown) => void) => void
}

export type MockResponse = {
  statusCode: number
  setHeader: (name: string, value: string) => void
  end: (body?: string) => void
}

export type MockMiddleware = (req: MockRequest, res: MockResponse, next: () => void) => Promise<void>

function sendJson(res: MockResponse, status: number, body?: unknown) {
  res.statusCode = status
  res.setHeader('X-DeveloperHub-Api-Mode', 'mock')
  if (status === 204) {
    res.end()
    return
  }
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

function readJson(req: MockRequest): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk) => {
      if (chunk) raw += String(chunk)
    })
    req.on('end', () => {
      if (!raw) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>)
      } catch {
        resolve({})
      }
    })
  })
}

function getQueryParam(queryString: string, key: string): string | null {
  for (const part of queryString.split('&')) {
    if (!part) continue
    const eq = part.indexOf('=')
    const k = eq === -1 ? part : part.slice(0, eq)
    if (decodeURIComponent(k) === key) {
      return eq === -1 ? '' : decodeURIComponent(part.slice(eq + 1))
    }
  }
  return null
}

function createInitialMockStore() {
  const topics: Topic[] = [
    {
      id: 1,
      title: '[Mock] TypeScript Fundamentals',
      description: 'Sample topic for UI preview in Google AI Studio mock mode.',
      status: 'active',
    },
    {
      id: 2,
      title: '[Mock] FastAPI Proxy Patterns',
      description: 'Sample topic demonstrating search and editing without a local backend.',
      status: 'active',
    },
  ]

  const content: Content[] = [
    {
      id: 1,
      topic_id: 1,
      title: '[Mock] Strict Typing Walkthrough',
      description: 'Preview content piece stored in memory only.',
      content_type: 'long_form',
      target_duration_seconds: 900,
      status: 'planned',
    },
    {
      id: 2,
      topic_id: 2,
      title: '[Mock] Dual-Environment Setup Short',
      description: 'Preview short demonstrating workflow runs.',
      content_type: 'short',
      target_duration_seconds: 60,
      status: 'idea',
    },
  ]

  const runs: ProductionRun[] = []

  const recordings = [
    {
      id: 1,
      filename: 'mock-session-01.mp4',
      duration_seconds: 1840,
      file_size_bytes: 2_684_354_560,
      availability: 'mock',
      video: { width: 3840, height: 2160, codec: 'hevc' },
      hdr: { type: 'HDR10' },
    },
    {
      id: 2,
      filename: 'mock-session-02.mp4',
      duration_seconds: 960,
      file_size_bytes: 1_288_490_188,
      availability: 'mock',
      video: { width: 1920, height: 1080, codec: 'h264' },
      hdr: {},
    },
  ]

  const projects = [
    {
      id: 1,
      name: '[Mock] Highlight Reel',
      description: 'Preview project shown in Google AI Studio mock mode.',
      game_title: 'Sample Game',
      recordings_count: 2,
    },
  ]

  const visionState: {
    sha256: string
    event_labels: string[]
    candidates: VisionCandidate[]
  } = {
    sha256: 'mock-rev-1',
    event_labels: ['combat', 'exploration', 'dialogue', 'menu'],
    candidates: [
      {
        candidate_id: 'MOCK-C001',
        recording_id: 1,
        recording_number: 1,
        recording_filename: 'mock-session-01.mp4',
        position: 1,
        previous_candidate_id: null,
        next_candidate_id: null,
        review_clip_offset_seconds: 10,
        review_clip_url: '/media/mock-session-01.mp4',
        source_interval: { start_seconds: 12, end_seconds_exclusive: 28 },
        provisional_category: 'mock-preview',
        annotation: {
          annotation_status: 'provisional',
          provisional_source_label: 'mock sample event',
          confidence: 0.5,
          uncertainty_notes: ['Mock candidate for UI preview only; no local video attached.'],
          reviewer_notes: '',
          events: [
            {
              event_id: 'MOCK-C001-E01',
              source_label: 'mock-label',
              event_label: 'combat',
              alternative_labels: ['exploration'],
              subcategory: null,
              hypothesis_only: true,
              annotation_status: 'provisional',
              source_relative_start_seconds: 12,
              source_relative_end_seconds: 28,
              boundaries_status: 'provisional',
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
            },
          ],
          review_history: [],
        },
      },
    ],
  }

  return { topics, content, runs, recordings, projects, visionState }
}

/**
 * Isolated in-memory mock handler for Google AI Studio preview mode (API_MODE=mock).
 * Never imported by client code under src/ and never mounted in real mode.
 */
export function createMockApiHandler(): MockMiddleware {
  const store = createInitialMockStore()
  let nextTopicId = store.topics.length + 1
  let nextContentId = store.content.length + 1
  let nextRunId = 1
  let nextStageId = 1
  let visionRevision = 1

  return async (req, res, next) => {
    const fullUrl = req.url || '/'
    const [pathname, queryString = ''] = fullUrl.split('?')
    const method = (req.method || 'GET').toUpperCase()

    if (pathname.startsWith('/api/gamecut/')) {
      const sub = pathname.slice('/api/gamecut'.length)
      if (method === 'GET' && sub === '/health') {
        return sendJson(res, 200, { status: 'ok', mode: 'mock' })
      }
      if (method === 'GET' && sub === '/api/recordings') {
        const limitParam = getQueryParam(queryString, 'limit')
        const limit = limitParam ? Math.max(0, Number(limitParam)) : store.recordings.length
        return sendJson(res, 200, {
          items: Number.isFinite(limit) ? store.recordings.slice(0, limit) : store.recordings,
        })
      }
      if (method === 'GET' && sub === '/api/projects') {
        return sendJson(res, 200, store.projects)
      }
      return sendJson(res, 404, { detail: `Mock GameCut route not found: ${method} ${sub}` })
    }

    if (pathname.startsWith('/api/vision-review/')) {
      const sub = pathname.slice('/api/vision-review'.length)
      if (method === 'GET' && sub === '/api/state') {
        return sendJson(res, 200, store.visionState)
      }
      if (method === 'PUT' && sub === '/api/annotations') {
        const body = await readJson(req)
        if (body.expected_sha256 !== store.visionState.sha256) {
          return sendJson(res, 409, { error: 'Annotation file changed outside this session (mock conflict).' })
        }
        const candidateId = typeof body.candidate_id === 'string' ? body.candidate_id : ''
        const candidate = store.visionState.candidates.find((c) => c.candidate_id === candidateId)
        if (!candidate) {
          return sendJson(res, 404, { error: `Candidate not found: ${candidateId}` })
        }
        if (body.candidate && typeof body.candidate === 'object') {
          candidate.annotation = body.candidate as VisionCandidate['annotation']
        }
        visionRevision += 1
        store.visionState.sha256 = `mock-rev-${visionRevision}`
        return sendJson(res, 200, {
          candidate: candidate.annotation,
          sha256: store.visionState.sha256,
          backup_path: `in-memory://mock-backup-${visionRevision}.json`,
        })
      }
      if (method === 'GET' && sub.startsWith('/media/')) {
        return sendJson(res, 404, { error: 'Mock video media is not available in AI Studio preview mode.' })
      }
      return sendJson(res, 404, { error: `Mock Vision Review route not found: ${method} ${sub}` })
    }

    if (pathname.startsWith('/api/codeacademy/')) {
      const sub = pathname.slice('/api/codeacademy'.length)
      if (method === 'GET' && sub === '/health') {
        return sendJson(res, 200, { status: 'ok', mode: 'mock' })
      }

      if (sub === '/topics') {
        if (method === 'GET') {
          const limitParam = getQueryParam(queryString, 'limit')
          const limit = limitParam ? Math.max(0, Number(limitParam)) : store.topics.length
          return sendJson(res, 200, Number.isFinite(limit) ? store.topics.slice(0, limit) : store.topics)
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          if (!title) return sendJson(res, 400, { detail: 'Title is required' })
          const topic: Topic = {
            id: nextTopicId++,
            title,
            description: typeof body.description === 'string' ? body.description : null,
            status: 'active',
          }
          store.topics.push(topic)
          return sendJson(res, 201, topic)
        }
      }

      const topicMatch = sub.match(/^\/topics\/(\d+)$/)
      if (topicMatch) {
        const id = Number(topicMatch[1])
        const idx = store.topics.findIndex((t) => t.id === id)
        if (idx === -1) return sendJson(res, 404, { detail: 'Topic not found' })
        if (method === 'PATCH') {
          const body = await readJson(req)
          if (typeof body.title === 'string' && body.title.trim()) store.topics[idx].title = body.title.trim()
          if ('description' in body) {
            store.topics[idx].description = typeof body.description === 'string' ? body.description : null
          }
          if (typeof body.status === 'string') store.topics[idx].status = body.status
          return sendJson(res, 200, store.topics[idx])
        }
        if (method === 'DELETE') {
          store.topics.splice(idx, 1)
          const removedContentIds = new Set(store.content.filter((c) => c.topic_id === id).map((c) => c.id))
          for (let i = store.content.length - 1; i >= 0; i--) {
            if (store.content[i].topic_id === id) store.content.splice(i, 1)
          }
          for (let i = store.runs.length - 1; i >= 0; i--) {
            if (removedContentIds.has(store.runs[i].content_piece_id)) store.runs.splice(i, 1)
          }
          return sendJson(res, 204)
        }
      }

      if (sub === '/content') {
        if (method === 'GET') {
          const limitParam = getQueryParam(queryString, 'limit')
          const limit = limitParam ? Math.max(0, Number(limitParam)) : store.content.length
          return sendJson(res, 200, Number.isFinite(limit) ? store.content.slice(0, limit) : store.content)
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const title = typeof body.title === 'string' ? body.title.trim() : ''
          const topicId = Number(body.topic_id)
          if (!title || !Number.isFinite(topicId)) {
            return sendJson(res, 400, { detail: 'Title and topic_id are required' })
          }
          const item: Content = {
            id: nextContentId++,
            topic_id: topicId,
            title,
            description: typeof body.description === 'string' ? body.description : null,
            content_type: typeof body.content_type === 'string' ? body.content_type : 'long_form',
            target_duration_seconds:
              body.target_duration_seconds !== null &&
              body.target_duration_seconds !== undefined &&
              body.target_duration_seconds !== ''
                ? Number(body.target_duration_seconds)
                : null,
            status: 'idea',
          }
          store.content.push(item)
          return sendJson(res, 201, item)
        }
      }

      const contentMatch = sub.match(/^\/content\/(\d+)$/)
      if (contentMatch) {
        const id = Number(contentMatch[1])
        const item = store.content.find((c) => c.id === id)
        if (!item) return sendJson(res, 404, { detail: 'Content piece not found' })
        if (method === 'PATCH') {
          const body = await readJson(req)
          if (typeof body.title === 'string' && body.title.trim()) item.title = body.title.trim()
          if (body.topic_id !== undefined) item.topic_id = Number(body.topic_id)
          if ('description' in body) item.description = typeof body.description === 'string' ? body.description : null
          if (typeof body.content_type === 'string') item.content_type = body.content_type
          if ('target_duration_seconds' in body) {
            item.target_duration_seconds =
              body.target_duration_seconds !== null &&
              body.target_duration_seconds !== undefined &&
              body.target_duration_seconds !== ''
                ? Number(body.target_duration_seconds)
                : null
          }
          if (typeof body.status === 'string') item.status = body.status
          return sendJson(res, 200, item)
        }
      }

      if (sub === '/production-runs') {
        if (method === 'GET') {
          const pieceId = getQueryParam(queryString, 'content_piece_id')
          const filtered = pieceId
            ? store.runs.filter((r) => r.content_piece_id === Number(pieceId))
            : store.runs
          return sendJson(res, 200, filtered)
        }
        if (method === 'POST') {
          const body = await readJson(req)
          const pieceId = Number(body.content_piece_id)
          const piece = store.content.find((c) => c.id === pieceId)
          if (!piece) return sendJson(res, 404, { detail: 'Content piece not found' })
          const existing = store.runs.filter((r) => r.content_piece_id === pieceId)
          const run: ProductionRun = {
            id: nextRunId++,
            content_piece_id: pieceId,
            run_number: existing.length + 1,
            status: 'in_progress',
            workflow_instance: {
              stages: [
                { id: nextStageId++, name: 'Script', status: 'pending' },
                { id: nextStageId++, name: 'Record', status: 'pending' },
                { id: nextStageId++, name: 'Edit', status: 'pending' },
                { id: nextStageId++, name: 'Review', status: 'pending' },
              ],
            },
          }
          piece.status = 'in_production'
          store.runs.push(run)
          return sendJson(res, 201, run)
        }
      }

      const stageMatch = sub.match(/^\/workflow-execution\/stages\/(\d+)\/(start|complete|approve)$/)
      if (stageMatch && method === 'POST') {
        const stageId = Number(stageMatch[1])
        const action = stageMatch[2]
        for (const run of store.runs) {
          const stage = run.workflow_instance.stages.find((s) => s.id === stageId)
          if (!stage) continue
          if (action === 'start') stage.status = 'in_progress'
          else if (action === 'complete') stage.status = 'awaiting_approval'
          else if (action === 'approve') stage.status = 'completed'
          if (run.workflow_instance.stages.every((s) => s.status === 'completed')) {
            run.status = 'completed'
            const piece = store.content.find((c) => c.id === run.content_piece_id)
            if (piece) piece.status = 'completed'
          }
          return sendJson(res, 200, stage)
        }
        return sendJson(res, 404, { detail: 'Stage not found' })
      }

      return sendJson(res, 404, { detail: `Mock CodeAcademy route not found: ${method} ${sub}` })
    }

    next()
  }
}

export function createMockApiPlugin(): Plugin {
  const handler = createMockApiHandler()
  const attach = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use(async (rawReq, rawRes, next) => {
      await handler(rawReq as unknown as MockRequest, rawRes as unknown as MockResponse, next)
    })
  }

  return {
    name: 'developerhub-mock-api',
    configureServer: attach,
    configurePreviewServer: attach,
  }
}
