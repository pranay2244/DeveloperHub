import assert from 'node:assert/strict'
import test from 'node:test'
import { createMockApiHandler } from './mockApiPlugin.ts'
import {
  formatDefaultTagsInput,
  normalizeSafeHttpImageUrl,
  parseDefaultTagsInput,
  resolveGameImageUrl,
  slugifyGameTitle,
  validateGameImageFile,
  validateGameImageUrl,
  validateGameSlug,
} from '../src/services/gameCutAdapter.ts'
import { gameCutApi } from '../src/services/gameCutApi.ts'
import { formatHashRoute, parseHashRoute } from '../src/utils/routing.ts'

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
])

const VALID_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
])

function buildMultipart(filename: string, contentType: string, content: Uint8Array) {
  const boundary = '----GameCutTestBoundary123'
  const enc = new TextEncoder()
  const head = enc.encode(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
  )
  const tail = enc.encode(`\r\n--${boundary}--\r\n`)
  const merged = new Uint8Array(head.length + content.length + tail.length)
  merged.set(head, 0)
  merged.set(content, head.length)
  merged.set(tail, head.length + content.length)
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: merged,
  }
}

async function invokeMock(
  handler: ReturnType<typeof createMockApiHandler>,
  method: string,
  url: string,
  options: { json?: unknown; rawBody?: Uint8Array; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...options.headers }
  let bodyBytes = options.rawBody
  if (options.json !== undefined) {
    headers['content-type'] = 'application/json'
    bodyBytes = new TextEncoder().encode(JSON.stringify(options.json))
  }
  const responseHeaders: Record<string, string> = {}
  let statusCode = 200
  let rawResponse: Uint8Array = new Uint8Array()
  let textResponse = ''
  let nextCalled = false

  const req = {
    method,
    url,
    headers,
    on: (event: string, listener: (chunk?: unknown) => void) => {
      if (event === 'data' && bodyBytes) {
        listener(Buffer.from(bodyBytes))
      }
      if (event === 'end') {
        listener()
      }
    },
  }

  const res = {
    get statusCode() {
      return statusCode
    },
    set statusCode(val: number) {
      statusCode = val
    },
    setHeader: (name: string, value: string) => {
      responseHeaders[name.toLowerCase()] = value
    },
    end: (body?: string | Uint8Array) => {
      if (body instanceof Uint8Array) {
        rawResponse = body
      } else if (typeof body === 'string') {
        textResponse = body
        rawResponse = new TextEncoder().encode(body)
      }
    },
  }

  await handler(req, res, () => {
    nextCalled = true
  })

  return {
    statusCode,
    headers: responseHeaders,
    raw: rawResponse,
    text: textResponse,
    json: () => (textResponse ? JSON.parse(textResponse) : null),
    nextCalled,
  }
}

test('games routing parses and formats #/gamecut/games', () => {
  const route = parseHashRoute('#/gamecut/games')
  assert.deepEqual(route, {
    section: 'service',
    service: 'gamecut',
    view: 'games',
    reviewId: undefined,
    candidateId: undefined,
    projectId: undefined,
    deliverableId: undefined,
  })
  assert.equal(formatHashRoute({ section: 'service', service: 'gamecut', view: 'games' }), '#/gamecut/games')
})

test('slugifyGameTitle, validateGameSlug, image URL/file validators, and tag helpers work strictly', () => {
  assert.equal(slugifyGameTitle('Elden Ring: Shadow of the Erdtree!'), 'elden-ring-shadow-of-the-erdtree')
  assert.equal(slugifyGameTitle('Pokémon Legends'), 'pokemon-legends')
  assert.equal(validateGameSlug('elden-ring'), null)
  assert.equal(validateGameSlug('hades_2'), null)
  assert.ok(validateGameSlug(''))
  assert.ok(validateGameSlug('has spaces'))
  assert.ok(validateGameSlug('../traversal'))

  assert.equal(validateGameImageUrl(''), null)
  assert.equal(validateGameImageUrl('https://cdn.example.com/cover.png'), null)
  assert.ok(validateGameImageUrl('javascript:alert(1)'))
  assert.ok(validateGameImageUrl('file:///Users/me/cover.png'))
  assert.ok(validateGameImageUrl('C:\\images\\cover.png'))

  assert.equal(validateGameImageFile({ name: 'cover.png', type: 'image/png', size: 1200 }), null)
  assert.ok(validateGameImageFile({ name: 'cover.svg', type: 'image/svg+xml', size: 200 }))
  assert.ok(validateGameImageFile({ name: 'cover.png', type: 'image/png', size: 0 }))
  assert.ok(validateGameImageFile({ name: 'cover.png', type: 'image/png', size: 6 * 1024 * 1024 }))

  assert.deepEqual(parseDefaultTagsInput('gameplay, Boss-Rush, gameplay, '), ['gameplay', 'Boss-Rush'])
  assert.equal(parseDefaultTagsInput(' , , '), null)
  assert.equal(formatDefaultTagsInput(['a', 'b']), 'a, b')

  assert.equal(
    resolveGameImageUrl({
      id: 7,
      slug: 'test',
      title: 'Test',
      platform: null,
      genre: null,
      developer: null,
      release_year: null,
      description: null,
      default_tags: null,
      image_url: null,
      image_asset_key: 'a'.repeat(32) + '.png',
      resolved_image_url: '/api/gamecut/games/7/image',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }),
    `/api/gamecut/games/7/image?v=${'a'.repeat(32)}.png`,
  )

  assert.equal(
    normalizeSafeHttpImageUrl('https://cdn.example.com/cover.png?size=large'),
    'https://cdn.example.com/cover.png?size=large',
  )
  assert.equal(normalizeSafeHttpImageUrl('javascript:alert(1)'), null)
  assert.equal(normalizeSafeHttpImageUrl('data:image/svg+xml,<svg/>'), null)
  assert.equal(normalizeSafeHttpImageUrl('file:///etc/passwd'), null)
  assert.equal(normalizeSafeHttpImageUrl('https://cdn.example.com/a\nb.png'), null)

  assert.equal(
    resolveGameImageUrl({
      id: 9,
      slug: 'unsafe',
      title: 'Unsafe',
      platform: null,
      genre: null,
      developer: null,
      release_year: null,
      description: null,
      default_tags: null,
      image_url: 'javascript:alert(1)',
      image_asset_key: null,
      resolved_image_url: '/api/other/../../etc/passwd',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }),
    null,
  )

  // Frontend never renders external image URLs directly, even on legacy unmigrated payloads.
  assert.equal(
    resolveGameImageUrl({
      id: 10,
      slug: 'legacy-external',
      title: 'Legacy External',
      platform: null,
      genre: null,
      developer: null,
      release_year: null,
      description: null,
      default_tags: null,
      image_url: 'https://cdn.example.com/legacy.jpg',
      image_asset_key: null,
      resolved_image_url: 'https://cdn.example.com/legacy.jpg',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }),
    null,
  )
})

test('mock Games API supports create, duplicate slug conflict, edit preserving image, image upload/replace/remove, and project linking', async () => {
  const handler = createMockApiHandler()

  // Initial list returns seeded game with image fields.
  const listResp = await invokeMock(handler, 'GET', '/api/gamecut/games')
  assert.equal(listResp.statusCode, 200)
  assert.equal(listResp.json().items.length, 1)
  assert.equal(listResp.json().items[0].image_url, null)

  // Create game with external image URL -> ingested into managed storage, raw URL hidden.
  const createResp = await invokeMock(handler, 'POST', '/api/gamecut/games', {
    json: {
      title: 'Elden Ring',
      slug: 'elden-ring',
      platform: 'PC',
      genre: 'Action RPG',
      developer: 'FromSoftware',
      release_year: 2022,
      description: 'Open world souls-like.',
      default_tags: ['boss-rush', 'elden-ring'],
      image_url: 'https://cdn.example.com/elden.jpg',
    },
  })
  assert.equal(createResp.statusCode, 201)
  const game = createResp.json()
  assert.equal(game.image_url, null)
  assert.match(game.image_asset_key, /^[a-f0-9]{32}\.webp$/)
  assert.equal(game.resolved_image_url, `/api/gamecut/games/${game.id}/image?v=${game.image_asset_key}`)

  // Managed image endpoint serves WebP with ETag, immutable cache control, and 304 support.
  const managedImg = await invokeMock(
    handler,
    'GET',
    `/api/gamecut/games/${game.id}/image?v=${game.image_asset_key}`,
  )
  assert.equal(managedImg.statusCode, 200)
  assert.equal(managedImg.headers['content-type'], 'image/webp')
  assert.equal(managedImg.headers['x-content-type-options'], 'nosniff')
  assert.equal(managedImg.headers['etag'], `"${game.image_asset_key}"`)
  assert.equal(managedImg.headers['cache-control'], 'public, max-age=31536000, immutable')

  const managedNotMod = await invokeMock(
    handler,
    'GET',
    `/api/gamecut/games/${game.id}/image?v=${game.image_asset_key}`,
    { headers: { 'if-none-match': `"${game.image_asset_key}"` } },
  )
  assert.equal(managedNotMod.statusCode, 304)

  const unversionedImg = await invokeMock(handler, 'GET', `/api/gamecut/games/${game.id}/image`)
  assert.equal(unversionedImg.statusCode, 200)
  assert.equal(unversionedImg.headers['cache-control'], 'public, max-age=300, must-revalidate')

  // Duplicate slug returns 409 without overwriting existing record.
  const dupResp = await invokeMock(handler, 'POST', '/api/gamecut/games', {
    json: { title: 'Duplicate Elden', slug: 'elden-ring' },
  })
  assert.equal(dupResp.statusCode, 409)
  const refetch = await invokeMock(handler, 'GET', `/api/gamecut/games/${game.id}`)
  assert.equal(refetch.json().title, 'Elden Ring')

  // Reject unsafe slug, non-http URL, and private/local hosts.
  const badSlug = await invokeMock(handler, 'POST', '/api/gamecut/games', {
    json: { title: 'Bad', slug: '../evil' },
  })
  assert.equal(badSlug.statusCode, 422)
  const badUrl = await invokeMock(handler, 'POST', '/api/gamecut/games', {
    json: { title: 'Bad', slug: 'bad-url', image_url: 'javascript:alert(1)' },
  })
  assert.equal(badUrl.statusCode, 422)
  const privateUrl = await invokeMock(handler, 'POST', '/api/gamecut/games', {
    json: { title: 'Local', slug: 'local-url', image_url: 'http://127.0.0.1/secret.png' },
  })
  assert.equal(privateUrl.statusCode, 422)

  // Editing unrelated metadata preserves managed image asset.
  const patchMeta = await invokeMock(handler, 'PATCH', `/api/gamecut/games/${game.id}`, {
    json: { description: 'Updated description.' },
  })
  assert.equal(patchMeta.statusCode, 200)
  assert.equal(patchMeta.json().description, 'Updated description.')
  assert.equal(patchMeta.json().image_url, null)
  assert.equal(patchMeta.json().image_asset_key, game.image_asset_key)
  assert.equal(patchMeta.json().resolved_image_url, game.resolved_image_url)

  // Reject invalid image uploads (SVG, spoofed content, empty).
  const badSvg = buildMultipart('cover.svg', 'image/svg+xml', new TextEncoder().encode('<svg/>'))
  assert.equal(
    (await invokeMock(handler, 'POST', `/api/gamecut/games/${game.id}/image`, {
      rawBody: badSvg.body,
      headers: { 'content-type': badSvg.contentType },
    })).statusCode,
    415,
  )
  const spoofedPng = buildMultipart('fake.png', 'image/png', new TextEncoder().encode('not-a-png'))
  assert.equal(
    (await invokeMock(handler, 'POST', `/api/gamecut/games/${game.id}/image`, {
      rawBody: spoofedPng.body,
      headers: { 'content-type': spoofedPng.contentType },
    })).statusCode,
    415,
  )
  const emptyPng = buildMultipart('empty.png', 'image/png', new Uint8Array())
  assert.equal(
    (await invokeMock(handler, 'POST', `/api/gamecut/games/${game.id}/image`, {
      rawBody: emptyPng.body,
      headers: { 'content-type': emptyPng.contentType },
    })).statusCode,
    422,
  )

  // Valid PNG upload ignores traversal filename and stores under generated key.
  const validPng = buildMultipart('../../cover.png', 'image/png', VALID_PNG_BYTES)
  const uploadResp = await invokeMock(handler, 'POST', `/api/gamecut/games/${game.id}/image`, {
    rawBody: validPng.body,
    headers: { 'content-type': validPng.contentType },
  })
  assert.equal(uploadResp.statusCode, 200)
  const uploaded = uploadResp.json()
  assert.match(uploaded.image_asset_key, /^[a-f0-9]{32}\.png$/)
  assert.equal(uploaded.image_url, null)
  assert.equal(
    uploaded.resolved_image_url,
    `/api/gamecut/games/${game.id}/image?v=${uploaded.image_asset_key}`,
  )

  // Served image returns exact PNG bytes and nosniff header.
  const served = await invokeMock(handler, 'GET', `/api/gamecut/games/${game.id}/image`)
  assert.equal(served.statusCode, 200)
  assert.equal(served.headers['content-type'], 'image/png')
  assert.equal(served.headers['x-content-type-options'], 'nosniff')
  assert.deepEqual(served.raw, VALID_PNG_BYTES)

  // Direct image_asset_key mutation via PATCH is rejected.
  const injectKey = await invokeMock(handler, 'PATCH', `/api/gamecut/games/${game.id}`, {
    json: { image_asset_key: '../hijack.png' },
  })
  assert.equal(injectKey.statusCode, 422)

  // Replace with JPEG updates asset key.
  const validJpeg = buildMultipart('new.jpg', 'image/jpeg', VALID_JPEG_BYTES)
  const replaced = await invokeMock(handler, 'POST', `/api/gamecut/games/${game.id}/image`, {
    rawBody: validJpeg.body,
    headers: { 'content-type': validJpeg.contentType },
  })
  assert.equal(replaced.statusCode, 200)
  assert.match(replaced.json().image_asset_key, /^[a-f0-9]{32}\.jpg$/)
  assert.notEqual(replaced.json().image_asset_key, uploaded.image_asset_key)

  // Create project linked to the new game and verify referenced game cannot be deleted.
  const projResp = await invokeMock(handler, 'POST', '/api/gamecut/projects', {
    json: { name: 'Shadow DLC Run', game_id: game.id },
  })
  assert.equal(projResp.statusCode, 201)
  assert.equal(projResp.json().game_id, game.id)

  const deleteBlocked = await invokeMock(handler, 'DELETE', `/api/gamecut/games/${game.id}`)
  assert.equal(deleteBlocked.statusCode, 409)

  // Remove image clears fields cleanly.
  const removed = await invokeMock(handler, 'DELETE', `/api/gamecut/games/${game.id}/image`)
  assert.equal(removed.statusCode, 200)
  assert.equal(removed.json().image_asset_key, null)
  assert.equal(removed.json().resolved_image_url, null)
  assert.equal((await invokeMock(handler, 'GET', `/api/gamecut/games/${game.id}/image`)).statusCode, 404)
})

test('gameCutApi createGame, updateGame, uploadGameImage, and deleteGameImage target expected endpoints', async () => {
  const originalFetch = globalThis.fetch
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = []

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const headers: Record<string, string> = {}
    if (init?.headers && !(init.headers instanceof Headers) && !Array.isArray(init.headers)) {
      Object.assign(headers, init.headers)
    }
    calls.push({ url, method: init?.method ?? 'GET', headers, body: init?.body })
    return new Response(
      JSON.stringify({
        id: 42,
        slug: 'hades-ii',
        title: 'Hades II',
        platform: 'PC',
        genre: 'Roguelike',
        developer: 'Supergiant Games',
        release_year: 2024,
        description: null,
        default_tags: null,
        image_url: null,
        image_asset_key: null,
        resolved_image_url: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }) as typeof fetch

  try {
    await gameCutApi.createGame({ title: 'Hades II', slug: 'hades-ii', platform: 'PC' })
    await gameCutApi.updateGame(42, { genre: 'Roguelike' })
    const file = new File([VALID_PNG_BYTES], 'hades.png', { type: 'image/png' })
    await gameCutApi.uploadGameImage(42, file)
    await gameCutApi.deleteGameImage(42)

    assert.equal(calls[0].url, '/api/gamecut/games')
    assert.equal(calls[0].method, 'POST')
    assert.equal(calls[0].headers['Content-Type'], 'application/json')

    assert.equal(calls[1].url, '/api/gamecut/games/42')
    assert.equal(calls[1].method, 'PATCH')
    assert.deepEqual(JSON.parse(String(calls[1].body)), { genre: 'Roguelike' })

    assert.equal(calls[2].url, '/api/gamecut/games/42/image')
    assert.equal(calls[2].method, 'POST')
    assert.equal(calls[2].headers['Content-Type'], undefined)
    assert.ok(calls[2].body instanceof FormData)

    assert.equal(calls[3].url, '/api/gamecut/games/42/image')
    assert.equal(calls[3].method, 'DELETE')
  } finally {
    globalThis.fetch = originalFetch
  }
})
