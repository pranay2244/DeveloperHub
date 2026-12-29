import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createMockApiHandler, type MockRequest, type MockResponse } from './mockApiPlugin.ts'
import {
  canCancelUpload,
  canRetryUpload,
  canSubmitYouTubeUpload,
  formatBytes,
  formatUploadProgressText,
  getUploadStatusLabel,
  hasActiveUpload,
  isTransferCompleteOnly,
  isVideoPubliclyPublished,
  parseTagsInput,
  selectPreferredThumbnailAssets,
  selectPreferredVideoAssets,
  toBackendYouTubeUploadPayload,
  validateYouTubeUploadDraft,
  type YouTubeUploadDraft,
} from '../src/services/youtubePublishingAdapter.ts'
import {
  formatNullableDurationSeconds,
  formatNullableNumber,
  formatNullableSigned,
  formatNullableWatchHours,
  getVideoCacheStatusLabel,
  getVideoDataStatusLabel,
  getVideoPublicationLabel,
  isSafeYouTubeUrl,
  shouldShowReportingDelayNotice,
} from '../src/services/videoAnalyticsAdapter.ts'
import { analyticsApi } from '../src/services/analyticsApi.ts'
import { gameCutApi } from '../src/services/gameCutApi.ts'
import { pipelineApi } from '../src/services/pipelineApi.ts'
import type { BackendChannelAsset, YouTubeVideoAnalytics } from '../src/types/domain.ts'
import type {
  PublishingChannel,
  YouTubeUploadReadinessResponse,
  YouTubeUploadRecord,
} from '../src/types/pipeline.ts'

async function invokeMock(
  handler: ReturnType<typeof createMockApiHandler>,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const req = new EventEmitter() as MockRequest & EventEmitter
  req.method = method
  req.url = url
  req.headers = { 'content-type': 'application/json' }

  let statusCode = 200
  let rawBody = ''
  const res: MockResponse = {
    statusCode: 200,
    setHeader() {},
    end(chunk?: string) {
      if (chunk) rawBody += chunk
    },
    writeHead(code: number) {
      statusCode = code
      res.statusCode = code
    },
  }

  let nextCalled = false
  const handlePromise = handler(req, res, () => {
    nextCalled = true
  })

  if (body !== undefined) {
    req.emit('data', Buffer.from(JSON.stringify(body), 'utf8'))
  }
  req.emit('end')
  await handlePromise

  assert.equal(nextCalled, false, `Expected mock handler to match ${method} ${url}`)
  const finalStatus = res.statusCode ?? statusCode
  let parsed: unknown = null
  if (rawBody) {
    try {
      parsed = JSON.parse(rawBody)
    } catch {
      parsed = rawBody
    }
  }
  return { status: finalStatus, body: parsed }
}

function makeReadyChannel(overrides: Partial<PublishingChannel> = {}): PublishingChannel {
  return {
    id: 10,
    channel_key: 'gamecut-main',
    label: 'GameCut Main',
    service_scope: 'gamecut',
    youtube_channel_id: 'UC123456',
    channel_title: 'GameCut',
    custom_url: '@gamecut',
    credentials_ready: true,
    publishing_enabled: true,
    allowed_for_publishing: true,
    unavailable_reason: null,
    ...overrides,
  }
}

function makeReadiness(
  overrides: Partial<YouTubeUploadReadinessResponse> = {},
): YouTubeUploadReadinessResponse {
  return {
    ready: true,
    deliverable_id: 42,
    deliverable_lifecycle: 'ready_to_upload',
    channel_key: 'gamecut-main',
    youtube_channel_id: 10,
    active_upload_id: null,
    checks: {
      deliverable_upload_ready: true,
      review_done: true,
      production_ready: true,
      approvals_complete: true,
      publishing_enabled: true,
      channel_valid: true,
      source_valid: true,
      metadata_valid: true,
      no_active_upload: true,
    },
    source: {
      asset_id: 7,
      filename: 'final_cut.mp4',
      mime_type: 'video/mp4',
      size_bytes: 52_428_800,
      sha256: 'abc123',
      source_kind: 'channel_asset',
    },
    thumbnail: null,
    blockers: [],
    warnings: [],
    ...overrides,
  }
}

function makeUpload(overrides: Partial<YouTubeUploadRecord> = {}): YouTubeUploadRecord {
  return {
    id: 1,
    upload_key: 'upl-1',
    deliverable_id: 42,
    production_job_id: 99,
    youtube_channel_id: 10,
    channel_key: 'gamecut-main',
    source_asset_id: 7,
    thumbnail_asset_id: null,
    source_filename: 'final_cut.mp4',
    source_sha256: 'abc123',
    source_size_bytes: 52_428_800,
    source_mime_type: 'video/mp4',
    title: 'Boss Fight Highlights',
    description: 'Best moments',
    tags: ['gaming'],
    category_id: '20',
    privacy_status: 'private',
    self_declared_made_for_kids: false,
    publish_at: null,
    default_language: null,
    status: 'queued',
    bytes_uploaded: 0,
    total_bytes: 52_428_800,
    progress_pct: 0,
    last_heartbeat_at: null,
    has_resumable_session: false,
    youtube_video_id: null,
    youtube_url: null,
    youtube_upload_status: null,
    youtube_processing_status: null,
    youtube_privacy_status: null,
    youtube_rejection_reason: null,
    youtube_processing_failure_reason: null,
    youtube_processing_parts_processed: null,
    youtube_processing_parts_total: null,
    youtube_published_at: null,
    thumbnail_status: 'none',
    thumbnail_error_code: null,
    thumbnail_error_message: null,
    last_error_code: null,
    last_error_message: null,
    last_error_retryable: null,
    idempotency_key: 'idem-1',
    retry_count: 0,
    can_retry: false,
    can_cancel: true,
    last_attempt_at: null,
    started_at: null,
    uploaded_at: null,
    completed_at: null,
    cancelled_at: null,
    created_at: '2026-12-29T00:00:00Z',
    updated_at: '2026-12-29T00:00:00Z',
    ...overrides,
  }
}

function makeDraft(overrides: Partial<YouTubeUploadDraft> = {}): YouTubeUploadDraft {
  return {
    youtube_channel_id: 10,
    channel_key: 'gamecut-main',
    source_asset_id: 7,
    thumbnail_asset_id: null,
    title: 'Boss Fight Highlights',
    description: 'Best moments',
    tagsRaw: 'gaming, highlights, Gaming',
    category_id: '20',
    privacy_status: 'private',
    self_declared_made_for_kids: false,
    publish_at: null,
    ...overrides,
  }
}

test('publishing wizard validates metadata, deduplicates tags, and enforces human actor_type', () => {
  assert.deepEqual(parseTagsInput('gaming, highlights, Gaming, , boss run'), [
    'gaming',
    'highlights',
    'boss run',
  ])

  const validPayload = toBackendYouTubeUploadPayload(makeDraft())
  assert.equal(validPayload.actor_type, 'human')
  assert.deepEqual(validPayload.tags, ['gaming', 'highlights'])
  assert.equal(validPayload.category_id, '20')
  assert.equal(validPayload.privacy_status, 'private')
  assert.equal(validPayload.self_declared_made_for_kids, false)

  // Scheduled publishing requires private visibility.
  const badScheduleErrors = validateYouTubeUploadDraft(
    makeDraft({ privacy_status: 'public', publish_at: '2027-01-01T12:00:00Z' }),
  )
  assert.ok(badScheduleErrors.some((msg) => msg.includes('Private')))

  // Missing channel & overlong title rejected.
  const missingTitleErrors = validateYouTubeUploadDraft(
    makeDraft({ youtube_channel_id: null, channel_key: null, title: 'x'.repeat(101) }),
  )
  assert.ok(missingTitleErrors.some((msg) => msg.includes('channel')))
  assert.ok(missingTitleErrors.some((msg) => msg.includes('100 characters')))
})

test('publishing blockers, channel eligibility, and active uploads strictly block submission', () => {
  const ready = makeReadiness()
  const channel = makeReadyChannel()
  const draft = makeDraft()

  assert.equal(canSubmitYouTubeUpload({ readiness: ready, uploads: [], draft, channel }), true)

  // Backend blockers disable submit.
  assert.equal(
    canSubmitYouTubeUpload({
      readiness: makeReadiness({
        ready: false,
        blockers: [{ code: 'review_pending', message: 'Vision Review has pending edits.' }],
      }),
      uploads: [],
      draft,
      channel,
    }),
    false,
  )

  // Non-allowlisted or publishing-disabled channel disables submit.
  assert.equal(
    canSubmitYouTubeUpload({
      readiness: ready,
      uploads: [],
      draft,
      channel: makeReadyChannel({ allowed_for_publishing: false }),
    }),
    false,
  )

  // Active upload prevents duplicate submission.
  assert.equal(hasActiveUpload([makeUpload({ status: 'uploading' })]), true)
  assert.equal(
    canSubmitYouTubeUpload({
      readiness: ready,
      uploads: [makeUpload({ status: 'processing' })],
      draft,
      channel,
    }),
    false,
  )
  assert.equal(
    canSubmitYouTubeUpload({
      readiness: makeReadiness({ active_upload_id: 99 }),
      uploads: [],
      draft,
      channel,
    }),
    false,
  )
})

test('upload status distinguishes uploaded transfer completion from publicly published and gates retry/cancel', () => {
  const uploadedPrivate = makeUpload({ status: 'uploaded', youtube_privacy_status: 'private' })
  assert.equal(isTransferCompleteOnly(uploadedPrivate), true)
  assert.equal(isVideoPubliclyPublished(uploadedPrivate), false)
  assert.equal(getUploadStatusLabel('uploaded'), 'Uploaded (not published)')

  const publishedPublic = makeUpload({ status: 'published', youtube_privacy_status: 'public' })
  assert.equal(isTransferCompleteOnly(publishedPublic), false)
  assert.equal(isVideoPubliclyPublished(publishedPublic), true)

  // Mismatched remote privacy overrides local status label.
  const contradictory = makeUpload({ status: 'published', youtube_privacy_status: 'unlisted' })
  assert.equal(isVideoPubliclyPublished(contradictory), false)

  // Retry only allowed when backend sets can_retry=true AND status is failed.
  assert.equal(canRetryUpload(makeUpload({ status: 'failed', can_retry: true })), true)
  assert.equal(canRetryUpload(makeUpload({ status: 'failed', can_retry: false })), false)
  assert.equal(canRetryUpload(makeUpload({ status: 'uploading', can_retry: true })), false)

  // Cancel respects backend can_cancel flag.
  assert.equal(canCancelUpload(makeUpload({ status: 'queued', can_cancel: true })), true)
  assert.equal(canCancelUpload(makeUpload({ status: 'published', can_cancel: true })), false)
  assert.equal(canCancelUpload(makeUpload({ status: 'cancelled', can_cancel: true })), false)

  assert.equal(formatBytes(52_428_800), '50.0 MB')
  assert.equal(
    formatUploadProgressText(
      makeUpload({ bytes_uploaded: 26_214_400, total_bytes: 52_428_800, progress_pct: 50 }),
    ),
    '50% (25.0 MB / 50.0 MB)',
  )
})

test('channel asset helpers separate non-archived video and thumbnail assets', () => {
  const assets: BackendChannelAsset[] = [
    {
      id: 1,
      project_id: 2,
      deliverable_id: 42,
      production_id: 3,
      asset_type: 'video',
      platform: 'youtube',
      label: 'Final Master',
      filename: 'master.mp4',
      mime_type: 'video/mp4',
      file_size_bytes: 1024,
      width: 1920,
      height: 1080,
      sha256: 'abc',
      source: 'generated',
      is_primary: true,
      status: 'approved',
      metadata_json: null,
      created_at: '2026-12-29T00:00:00Z',
      updated_at: '2026-12-29T00:00:00Z',
    },
    {
      id: 2,
      project_id: 2,
      deliverable_id: 42,
      production_id: 3,
      asset_type: 'thumbnail',
      platform: 'youtube',
      label: 'Thumb A',
      filename: 'thumb.png',
      mime_type: 'image/png',
      file_size_bytes: 512,
      width: 1280,
      height: 720,
      sha256: 'def',
      source: 'uploaded',
      is_primary: true,
      status: 'ready',
      metadata_json: null,
      created_at: '2026-12-29T00:00:00Z',
      updated_at: '2026-12-29T00:00:00Z',
    },
    {
      id: 3,
      project_id: 2,
      deliverable_id: 42,
      production_id: 3,
      asset_type: 'video',
      platform: 'youtube',
      label: 'Old Export',
      filename: 'old.mp4',
      mime_type: 'video/mp4',
      file_size_bytes: 2048,
      width: 1920,
      height: 1080,
      sha256: 'ghi',
      source: 'generated',
      is_primary: false,
      status: 'archived',
      metadata_json: null,
      created_at: '2026-12-29T00:00:00Z',
      updated_at: '2026-12-29T00:00:00Z',
    },
  ]
  assert.deepEqual(
    selectPreferredVideoAssets(assets).map((a) => a.id),
    [1],
  )
  assert.deepEqual(
    selectPreferredThumbnailAssets(assets).map((a) => a.id),
    [2],
  )
})

test('per-video analytics helpers preserve null as em dash, flag reporting delay, and honor remote privacy', () => {
  // Never coerce null/unavailable metrics to 0.
  assert.equal(formatNullableNumber(null), '—')
  assert.equal(formatNullableNumber(undefined), '—')
  assert.equal(formatNullableNumber(0), '0')
  assert.equal(formatNullableWatchHours(null), '—')
  assert.equal(formatNullableWatchHours(150), '2.5h')
  assert.equal(formatNullableDurationSeconds(null), '—')
  assert.equal(formatNullableDurationSeconds(125), '2:05')
  assert.equal(formatNullableSigned(null), '—')
  assert.equal(formatNullableSigned(14), '+14')

  assert.equal(getVideoDataStatusLabel('delayed'), 'Reporting delay')
  assert.equal(getVideoCacheStatusLabel('stale'), 'Stale cache')
  assert.equal(
    shouldShowReportingDelayNotice({ data_status: 'delayed', data_delay_likely: false }),
    true,
  )
  assert.equal(
    shouldShowReportingDelayNotice({ data_status: 'partial', data_delay_likely: true }),
    true,
  )
  assert.equal(
    shouldShowReportingDelayNotice({ data_status: 'available', data_delay_likely: false }),
    false,
  )

  // Remote privacy status takes precedence over local flags.
  const baseVideo: Pick<
    YouTubeVideoAnalytics,
    'is_published' | 'video_status' | 'upload_record_status'
  > = {
    is_published: true,
    upload_record_status: 'published',
    video_status: {
      title: 'Test',
      privacy_status: 'private',
      upload_status: 'processed',
      processing_status: 'succeeded',
      rejection_reason: null,
      processing_failure_reason: null,
      published_at: null,
      publish_at: null,
      view_count: null,
      like_count: null,
      comment_count: null,
    },
  }
  assert.equal(getVideoPublicationLabel(baseVideo).label, 'Private')
  assert.equal(
    getVideoPublicationLabel({
      ...baseVideo,
      video_status: { ...baseVideo.video_status!, privacy_status: 'unlisted' },
    }).label,
    'Unlisted',
  )
  assert.equal(
    getVideoPublicationLabel({
      ...baseVideo,
      is_published: false,
      video_status: { ...baseVideo.video_status!, privacy_status: 'public' },
    }).label,
    'Published',
  )
  assert.equal(isSafeYouTubeUrl('https://www.youtube.com/watch?v=abc'), true)
  assert.equal(isSafeYouTubeUrl('javascript:alert(1)'), false)
})

test('mock mode routes never fabricate live YouTube analytics or allow real uploads', async () => {
  const handler = createMockApiHandler()

  const channelsRes = await invokeMock(handler, 'GET', '/api/pipeline/publishing/channels')
  assert.equal(channelsRes.status, 200)
  const channelsPayload = channelsRes.body as {
    publishing_enabled: boolean
    items: PublishingChannel[]
  }
  assert.equal(channelsPayload.publishing_enabled, false)
  assert.equal(channelsPayload.items[0].credentials_ready, false)
  assert.ok(!('refresh_token' in channelsPayload.items[0]))

  const videosRes = await invokeMock(handler, 'GET', '/api/analytics/youtube/videos?period_days=28')
  assert.equal(videosRes.status, 200)
  const videosPayload = videosRes.body as { items: unknown[]; total: number; period_days: number }
  assert.equal(videosPayload.total, 0)
  assert.deepEqual(videosPayload.items, [])
  assert.equal(videosPayload.period_days, 28)

  const assetsRes = await invokeMock(handler, 'GET', '/api/gamecut/channel-assets')
  assert.equal(assetsRes.status, 200)
  assert.deepEqual((assetsRes.body as { items: unknown[] }).items, [])

  const uploadAttempt = await invokeMock(handler, 'POST', '/api/pipeline/deliverables/1/youtube/uploads', {
    channel_key: 'gamecut-mock',
    title: 'Blocked in mock mode',
  })
  assert.equal(uploadAttempt.status, 403)
})

test('real-mode API clients propagate backend errors instead of silently falling back to mock data', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/analytics/youtube/videos')) {
      return new Response(JSON.stringify({ detail: 'YouTube quota exceeded' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('/api/pipeline/deliverables/7/youtube/readiness')) {
      return new Response(JSON.stringify({ detail: 'Backend unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('/api/gamecut/channel-assets')) {
      return new Response(
        JSON.stringify({
          items: [{ id: 1, label: 'Cut', file_path: '/Users/secret/cut.mp4', asset_type: 'video', platform: 'youtube', project_id: 1, deliverable_id: 7, production_id: null, filename: 'cut.mp4', mime_type: 'video/mp4', file_size_bytes: 100, width: 1920, height: 1080, sha256: 'abc', source: 'generated', is_primary: true, status: 'approved', metadata_json: null, created_at: '2026-12-29T00:00:00Z', updated_at: '2026-12-29T00:00:00Z' }],
          total: 1,
          limit: 100,
          offset: 0,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    throw new Error(`Unexpected fetch URL: ${url}`)
  }

  try {
    await assert.rejects(
      () => analyticsApi.listYouTubeVideos({ periodDays: 28 }),
      /YouTube quota exceeded/,
    )
    await assert.rejects(
      () => pipelineApi.getYouTubeReadiness(7),
      /Backend unavailable/,
    )
    const assets = await gameCutApi.listChannelAssets({ project_id: 1 })
    assert.equal(assets.items.length, 1)
    assert.equal('file_path' in assets.items[0], false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
