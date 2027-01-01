import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createMockApiHandler } from './mockApiPlugin.ts'
import {
  adaptStorageVolume,
  buildSubpathBreadcrumbs,
  canBrowseVolume,
  canUploadToVolume,
  chunkItems,
  formatFileSizeBytes,
  formatStorageVolumeOptionLabel,
  getStorageVolumeAccessMode,
  isGameImagesRelativePath,
  isSupportedVideoFilename,
  selectInitialStorageVolume,
  validateUploadBatch,
} from '../src/services/gameCutAdapter.ts'
import {
  formatRoute,
  legacyHashToCleanPath,
  parseRoute,
  resolveInitialLocation,
} from '../src/utils/routing.ts'
import type { BackendStorageVolume } from '../src/types/domain.ts'

function buildMultipart(
  boundary: string,
  fields: Record<string, string>,
  file: { filename: string; contentType: string; content: string },
) {
  const parts: string[] = []
  for (const [key, value] of Object.entries(fields)) {
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
    )
  }
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n${file.content}\r\n`,
  )
  parts.push(`--${boundary}--\r\n`)
  return Buffer.from(parts.join(''), 'utf8')
}

async function invokeMock(
  handler: ReturnType<typeof createMockApiHandler>,
  method: string,
  url: string,
  options: { json?: unknown; rawBody?: Buffer; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...options.headers }
  let body = options.rawBody
  if (options.json !== undefined) {
    headers['content-type'] = 'application/json'
    body = Buffer.from(JSON.stringify(options.json), 'utf8')
  }
  let status = 200
  let responseText = ''
  const req = {
    method,
    url,
    headers,
    on: (event: string, listener: (chunk?: unknown) => void) => {
      if (event === 'data' && body) listener(body)
      if (event === 'end') listener()
    },
  }
  const res = {
    get statusCode() {
      return status
    },
    set statusCode(val: number) {
      status = val
    },
    setHeader: () => undefined,
    end: (chunk?: string | Uint8Array) => {
      if (typeof chunk === 'string') responseText = chunk
      else if (chunk) responseText = Buffer.from(chunk).toString('utf8')
    },
  }
  await handler(req, res, () => undefined)
  return {
    status,
    body: responseText ? JSON.parse(responseText) : null,
  }
}

const makeVolume = (overrides: Partial<BackendStorageVolume>): BackendStorageVolume => ({
  id: 1,
  name: 'Primary',
  volume_key: 'primary',
  mount_path: '/media/primary',
  volume_type: 'local',
  is_online: true,
  is_default: false,
  mount_verified: true,
  is_approved: true,
  is_writable: true,
  access_mode: 'read_write',
  unavailable_reason: null,
  total_bytes: 2_000_000_000_000,
  used_bytes: 500_000_000_000,
  free_bytes: 1_500_000_000_000,
  last_scanned_at: null,
  notes: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

test('storage volume helpers enforce availability, writability, capacity formatting, and selection', () => {
  const rw = adaptStorageVolume(makeVolume({ id: 1, name: 'Main SSD', is_default: true }))
  const ro = adaptStorageVolume(
    makeVolume({ id: 2, name: 'NAS Archive', is_writable: false, access_mode: 'read_only' }),
  )
  const offline = adaptStorageVolume(
    makeVolume({
      id: 3,
      name: 'Unplugged HDD',
      is_online: false,
      is_writable: false,
      access_mode: 'unavailable',
      unavailable_reason: 'Drive disconnected.',
    }),
  )

  assert.equal(getStorageVolumeAccessMode(rw), 'read_write')
  assert.equal(getStorageVolumeAccessMode(ro), 'read_only')
  assert.equal(getStorageVolumeAccessMode(offline), 'unavailable')

  assert.equal(canUploadToVolume(rw).allowed, true)
  assert.equal(canUploadToVolume(ro).allowed, false)
  assert.match(canUploadToVolume(ro).reason ?? '', /read-only/i)
  assert.equal(canUploadToVolume(offline).allowed, false)
  assert.match(canUploadToVolume(offline).reason ?? '', /disconnected/i)

  assert.equal(canBrowseVolume(rw).allowed, true)
  assert.equal(canBrowseVolume(ro).allowed, true)
  assert.equal(canBrowseVolume(offline).allowed, false)

  assert.equal(selectInitialStorageVolume([offline, ro, rw], 'device')?.id, 1)
  assert.equal(selectInitialStorageVolume([offline, ro], 'device')?.id, 2)
  assert.equal(selectInitialStorageVolume([offline, ro], 'storage')?.id, 2)

  assert.equal(formatFileSizeBytes(2 * 1_099_511_627_776), '2.00 TB')
  assert.match(formatStorageVolumeOptionLabel(rw), /Read\/Write/)
  assert.match(formatStorageVolumeOptionLabel(rw), /TB free of/)
  assert.match(formatStorageVolumeOptionLabel(ro), /Read-only/)
  assert.match(formatStorageVolumeOptionLabel(offline), /Unavailable/)
})

test('folder breadcrumbs, chunking, and batch upload validation handle edge cases', () => {
  assert.deepEqual(buildSubpathBreadcrumbs(''), [{ label: 'Root', subpath: '' }])
  assert.deepEqual(buildSubpathBreadcrumbs('/2026/bosses/'), [
    { label: 'Root', subpath: '' },
    { label: '2026', subpath: '2026' },
    { label: 'bosses', subpath: '2026/bosses' },
  ])

  assert.deepEqual(chunkItems([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
  assert.equal(isSupportedVideoFilename('capture.MKV'), true)
  assert.equal(isSupportedVideoFilename('readme.txt'), false)

  const { valid, rejected } = validateUploadBatch([
    { name: 'good.mp4', size: 1024, type: 'video/mp4' },
    { name: 'empty.mp4', size: 0, type: 'video/mp4' },
    { name: 'notes.txt', size: 42, type: 'text/plain' },
  ])
  assert.equal(valid.length, 1)
  assert.equal(valid[0].name, 'good.mp4')
  assert.equal(rejected.length, 2)
})

test('History API routing supports clean paths, query params, and legacy hash translation', () => {
  assert.deepEqual(parseRoute('/gamecut/recordings'), {
    section: 'service',
    service: 'gamecut',
    view: 'recordings',
    reviewId: undefined,
    candidateId: undefined,
    projectId: undefined,
    deliverableId: undefined,
  })
  assert.equal(
    formatRoute({
      section: 'service',
      service: 'gamecut',
      view: 'projects',
      projectId: '42',
      deliverableId: '7',
    }),
    '/gamecut/projects?project=42&deliverable=7',
  )
  assert.deepEqual(parseRoute('/gamecut/projects', '?project=42&deliverable=7'), {
    section: 'service',
    service: 'gamecut',
    view: 'projects',
    reviewId: undefined,
    candidateId: undefined,
    projectId: '42',
    deliverableId: '7',
  })
  assert.deepEqual(parseRoute('/analytics', '?scope=gamecut'), {
    section: 'global',
    page: 'analytics',
    scope: 'gamecut',
  })
  // Malformed percent encoding does not throw.
  assert.doesNotThrow(() => parseRoute('/gamecut/vision-review/reviews/%E0%A4%A'))

  assert.equal(legacyHashToCleanPath('#/gamecut/recordings'), '/gamecut/recordings')
  assert.equal(
    legacyHashToCleanPath('#/gamecut/projects?project=9'),
    '/gamecut/projects?project=9',
  )
  assert.equal(legacyHashToCleanPath('#section-anchor'), null)

  const migrated = resolveInitialLocation('/', '', '#/gamecut/recordings')
  assert.equal(migrated.replacePath, '/gamecut/recordings')
  assert.equal(migrated.route.section, 'service')

  const clean = resolveInitialLocation('/gamecut/games', '', '')
  assert.equal(clean.replacePath, null)
  assert.equal(clean.route.section, 'service')
})

test('mock API exposes multiple volumes, folder browse hierarchy, and blocks offline/read-only uploads', async () => {
  const handler = createMockApiHandler()

  const volumesResp = await invokeMock(handler, 'GET', '/api/gamecut/storage-volumes')
  assert.equal(volumesResp.status, 200)
  const volumes = (volumesResp.body as { items: BackendStorageVolume[] }).items
  assert.ok(volumes.some((v) => v.access_mode === 'read_write'))
  assert.ok(volumes.some((v) => v.access_mode === 'read_only'))
  assert.ok(volumes.some((v) => v.access_mode === 'unavailable'))

  // Non-recursive browse at root returns directory summaries and no nested items.
  const browseRoot = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?storage_volume_id=1&recursive=false',
  )
  assert.equal(browseRoot.status, 200)
  const rootBody = browseRoot.body as {
    items: Array<{ relative_path: string }>
    directories: Array<{ name: string; video_count: number; has_subdirectories: boolean }>
    parent_subpath: string | null
    is_writable: boolean
  }
  assert.equal(rootBody.parent_subpath, null)
  assert.equal(rootBody.is_writable, true)
  assert.equal(rootBody.items.length, 0)
  const dir2026 = rootBody.directories.find((d) => d.name === '2026')
  assert.ok(dir2026)
  assert.equal(dir2026.video_count, 2)
  assert.equal(dir2026.has_subdirectories, true)

  // Offline volume browse and upload return 503 without falling back.
  const offlineBrowse = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?storage_volume_id=4',
  )
  assert.equal(offlineBrowse.status, 503)

  const boundary = '----StudioDeckTestBoundary'
  const roUpload = buildMultipart(
    boundary,
    { storage_volume_id: '3' },
    { filename: 'ro-test.mp4', contentType: 'video/mp4', content: 'bytes-ro' },
  )
  const roUploadResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/upload', {
    rawBody: roUpload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  })
  assert.equal(roUploadResp.status, 503)

  const offlineUpload = buildMultipart(
    boundary,
    { storage_volume_id: '4' },
    { filename: 'offline-test.mp4', contentType: 'video/mp4', content: 'bytes-off' },
  )
  const offlineUploadResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/upload', {
    rawBody: offlineUpload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  })
  assert.equal(offlineUploadResp.status, 503)
})

test('Add Videos modal uses native folder picker, removes custom browser/dropdowns, and wires Source Locations and Relink/Replace', () => {
  const modalPath = path.resolve(
    import.meta.dirname,
    '../src/pages/gamecut/RecordingIngestModal.tsx',
  )
  const source = fs.readFileSync(modalPath, 'utf8')
  assert.ok(source.includes('title="Add Videos"'))
  assert.ok(
    source.includes(
      'Select a folder. GameCut will find videos recursively and register their original locations without copying them.',
    ),
  )
  assert.ok(source.includes('Choose folder'))
  assert.ok(source.includes('pickFolderNative'))
  assert.ok(source.includes('scanSourceFolder'))
  assert.ok(source.includes('approveSourceFolder'))
  assert.ok(source.includes('Select all'))
  assert.ok(source.includes('Deselect all'))
  assert.ok(source.includes('Clear selection'))
  assert.ok(source.includes('Add recordings'))
  assert.ok(source.includes('SearchableSelect'))
  assert.ok(source.includes('buildGameSelectOptions'))
  assert.ok(source.includes('ingest-dark-input'))
  assert.ok(source.includes('className="form-field"'))
  assert.ok(source.includes('getPreviewThumbnailUrl'))
  assert.ok(source.includes('IntersectionObserver'))
  assert.ok(source.includes('loading="lazy"'))
  assert.ok(source.includes('Load more'))
  assert.ok(source.includes('next_cursor'))
  assert.ok(source.includes('probe_metadata: false'))

  // Custom browser, individual-file workflow, dropdown, copy/upload UI, and browser file inputs must be absent.
  assert.equal(source.includes('SourceFileBrowserModal'), false)
  assert.equal(source.includes('Choose videos'), false)
  assert.equal(source.includes('Source location'), false)
  assert.equal(source.includes('ingest-location'), false)
  assert.equal(source.includes('Add external drive'), false)
  assert.equal(source.includes('CustomSelect'), false)
  assert.equal(source.includes('From this device'), false)
  assert.equal(source.includes('From mounted storage'), false)
  assert.equal(source.includes('Destination storage volume'), false)
  assert.equal(source.includes('Copy files into storage'), false)
  assert.equal(source.includes('Copy videos'), false)
  assert.equal(source.includes('Copy mode'), false)
  assert.equal(source.includes('type="file"'), false)
  assert.equal(source.includes('webkitdirectory'), false)
  assert.equal(
    fs.existsSync(
      path.resolve(import.meta.dirname, '../src/pages/gamecut/SourceFileBrowserModal.tsx'),
    ),
    false,
  )

  // Dedicated Source Locations panel assertions.
  const locationsSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/gamecut/SourceLocationsPanel.tsx'),
    'utf8',
  )
  assert.ok(locationsSource.includes('title="Source Locations"'))
  assert.ok(locationsSource.includes('listDiscoveredStorageVolumes'))
  assert.ok(locationsSource.includes('registerStorageVolume'))
  assert.ok(locationsSource.includes('approveSourceFolder'))
  assert.ok(locationsSource.includes('deleteStorageVolume'))
  assert.ok(locationsSource.includes('Refresh drives'))
  assert.ok(locationsSource.includes('permission_denied'))
  assert.ok(locationsSource.includes('read_only'))
  assert.ok(locationsSource.includes('unavailable'))
  assert.ok(locationsSource.includes('Existing recording records are preserved'))

  // Dedicated Relink vs Replace source video modal assertions.
  const relinkSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/gamecut/RecordingRelinkReplaceModal.tsx'),
    'utf8',
  )
  assert.ok(relinkSource.includes('Relink original'))
  assert.ok(relinkSource.includes('Replace source video'))
  assert.ok(relinkSource.includes('pickFileNative'))
  assert.ok(relinkSource.includes('relinkRecordingByFile'))
  assert.ok(relinkSource.includes('replaceRecordingSource'))
  assert.ok(relinkSource.includes('confirmed: false'))
  assert.ok(relinkSource.includes('confirmed: true'))
  assert.ok(relinkSource.includes('Confirm replace source'))

  // Recording detail modal exposes copy path, verify, re-hash, relink original, replace source video, and dark form-field styling.
  const detailSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/gamecut/GameCutCoreModals.tsx'),
    'utf8',
  )
  assert.ok(detailSource.includes('Copy path'))
  assert.ok(detailSource.includes('Re-verify file'))
  assert.ok(detailSource.includes('Re-hash SHA-256'))
  assert.ok(detailSource.includes('Relink original'))
  assert.ok(detailSource.includes('Replace source video'))
  assert.ok(detailSource.includes('RecordingRelinkReplaceModal'))
  assert.ok(detailSource.includes('Source volume'))
  assert.ok(detailSource.includes('Projects'))
  assert.ok(detailSource.includes('className="form-field"'))

  // Recordings table omits absolute source paths, per-row buttons, and redundant columns while keeping concise details and top selection actions.
  const pageSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/GameCutPage.tsx'),
    'utf8',
  )
  assert.ok(pageSource.includes('SourceLocationsPanel'))
  assert.ok(pageSource.includes('RecordingRelinkReplaceModal'))
  assert.ok(pageSource.includes("'unverified'"))
  assert.ok(pageSource.includes("'disconnected'"))
  assert.ok(pageSource.includes("'changed'"))
  assert.ok(pageSource.includes('toggleRecordingSort'))
  assert.ok(pageSource.includes('aria-sort={ariaSort}'))
  assert.ok(pageSource.includes("label: 'All games'"))
  assert.ok(pageSource.includes('allowClear'))
  assert.equal(pageSource.includes('Sort: Recently added'), false)
  assert.equal(pageSource.includes('handleUpdateReviewStatus'), false)
  assert.equal(pageSource.includes('rec-row-actions'), false)
  assert.equal(pageSource.includes('Clear selection'), false)
  const recordingsTableStart = pageSource.indexOf('Select all visible recordings')
  const recordingsTableEnd = pageSource.indexOf('No recordings match these filters')
  assert.ok(recordingsTableStart >= 0 && recordingsTableEnd > recordingsTableStart)
  const recordingsTableSource = pageSource.slice(recordingsTableStart, recordingsTableEnd)
  assert.equal(recordingsTableSource.includes('<th>Actions</th>'), false)
  assert.equal(recordingsTableSource.includes('<th>Projects</th>'), false)
  assert.equal(recordingsTableSource.includes('<th>Source volume</th>'), false)
  assert.equal(recordingsTableSource.includes("renderSortHeader('modified', 'Modified')"), false)
  assert.equal(recordingsTableSource.includes("renderSortHeader('availability', 'Availability')"), false)
  assert.ok(recordingsTableSource.includes('resolution_label'))
  assert.equal(recordingsTableSource.includes('<th>Workflow</th>'), false)
  assert.ok(pageSource.includes('Selected recording actions'))
  assert.ok(pageSource.includes('Delete recording'))
  assert.ok(pageSource.includes('deleteRecording'))
  assert.ok(pageSource.includes('Select all visible recordings'))
  assert.ok(pageSource.includes('Mark Completed'))
  assert.ok(pageSource.includes('selectedRecordingIds'))
  assert.ok(pageSource.includes('singleSelectedRecording'))
  assert.ok(pageSource.includes('setSelectedRecordingId(rec.id)'))
  assert.equal(pageSource.includes('rec.source_path'), false)

  const historyPath = path.resolve(
    import.meta.dirname,
    '../src/pages/vision-review/ReviewHistoryView.tsx',
  )
  const historySource = fs.readFileSync(historyPath, 'utf8')
  assert.ok(historySource.includes("activeTab === 'recordings'"))
  assert.ok(historySource.includes('Restore to Recordings'))
  assert.ok(historySource.includes('Back to Videos'))
  assert.ok(historySource.includes('HISTORY_PAGE_SIZE'))
  assert.ok(historySource.includes('formatAvailabilityMeta'))
  assert.ok(historySource.includes('completedOnly: true'))
  assert.ok(historySource.includes('Completed reviews'))
  assert.ok(historySource.includes('handleReopenReview'))
  assert.equal(historySource.includes('Legacy candidate'), false)
  assert.equal(historySource.includes('vr-legacy-toggle'), false)
  assert.equal(historySource.includes('getAnnotationState'), false)
  assert.equal(historySource.includes('onOpenCandidate'), false)

  const routingSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/utils/routing.ts'),
    'utf8',
  )
  assert.equal(routingSource.includes('formatHashRoute'), false)
  assert.equal(routingSource.includes('parseHashRoute'), false)
})

test('permission_denied access mode and game_images path isolation helpers behave properly', () => {
  const denied = adaptStorageVolume(
    makeVolume({
      id: 9,
      name: 'SamsungT7 Shield',
      is_online: true,
      is_writable: false,
      access_mode: 'permission_denied',
      permission_guidance: 'Enable Removable Volumes for Terminal in Privacy & Security.',
    }),
  )
  assert.equal(getStorageVolumeAccessMode(denied), 'permission_denied')
  assert.equal(canBrowseVolume(denied).allowed, false)
  assert.match(canBrowseVolume(denied).reason ?? '', /Removable Volumes/i)
  assert.equal(canUploadToVolume(denied).allowed, false)
  assert.match(formatStorageVolumeOptionLabel(denied), /Permission required/)

  assert.equal(isGameImagesRelativePath('game_images'), true)
  assert.equal(isGameImagesRelativePath('game_images/cover.png'), true)
  assert.equal(isGameImagesRelativePath('/GAME_IMAGES/art.jpg'), true)
  assert.equal(isGameImagesRelativePath('2026/boss.mp4'), false)
  assert.equal(isGameImagesRelativePath('game_images_backup/boss.mp4'), false)
})

test('mock API supports external volume discovery/registration, game_images isolation, and recording History lifecycle', async () => {
  const handler = createMockApiHandler()

  // Discovery lists external volumes including permission_denied with guidance.
  const discResp = await invokeMock(handler, 'GET', '/api/gamecut/storage-volumes/discovered')
  assert.equal(discResp.status, 200)
  const discItems = discResp.body as Array<{ name: string; mount_path: string; access_mode: string; permission_guidance?: string | null }>
  const deniedVol = discItems.find((v) => v.access_mode === 'permission_denied')
  assert.ok(deniedVol)
  assert.match(deniedVol.permission_guidance ?? '', /Removable Volumes/i)

  const newVol = discItems.find((v) => v.access_mode === 'read_write')
  assert.ok(newVol)
  const regFirst = await invokeMock(handler, 'POST', '/api/gamecut/storage-volumes/register', {
    json: { mount_path: newVol.mount_path, name: newVol.name },
  })
  assert.equal(regFirst.status, 201)
  const firstId = (regFirst.body as { id: number }).id

  // Canonical re-registration deduplicates and keeps the same ID.
  const regSecond = await invokeMock(handler, 'POST', '/api/gamecut/storage-volumes/register', {
    json: { mount_path: newVol.mount_path },
  })
  assert.equal(regSecond.status, 201)
  assert.equal((regSecond.body as { id: number }).id, firstId)

  // game_images is excluded from browse and rejected on browse/import/upload.
  const rootBrowse = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?storage_volume_id=1&recursive=true',
  )
  assert.equal(rootBrowse.status, 200)
  const rootBody = rootBrowse.body as {
    items: Array<{ relative_path: string }>
    directories: Array<{ name: string }>
  }
  assert.ok(rootBody.directories.every((d) => d.name.toLowerCase() !== 'game_images'))
  assert.ok(rootBody.items.every((f) => !f.relative_path.toLowerCase().startsWith('game_images')))

  const blockedBrowse = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?storage_volume_id=1&subpath=game_images',
  )
  assert.equal(blockedBrowse.status, 422)

  const boundary = '----StudioDeckGameImagesBoundary'
  const blockedUpload = buildMultipart(
    boundary,
    { storage_volume_id: '1', subdir: 'game_images' },
    { filename: 'cover.mp4', contentType: 'video/mp4', content: 'bytes-gi' },
  )
  const blockedUploadResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/upload', {
    rawBody: blockedUpload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  })
  assert.equal(blockedUploadResp.status, 422)

  // Register permission_denied volume and verify upload returns 503 with macOS guidance.
  const regDenied = await invokeMock(handler, 'POST', '/api/gamecut/storage-volumes/register', {
    json: { mount_path: deniedVol.mount_path, name: deniedVol.name },
  })
  assert.equal(regDenied.status, 201)
  const deniedId = (regDenied.body as { id: number }).id
  const deniedUpload = buildMultipart(
    boundary,
    { storage_volume_id: String(deniedId) },
    { filename: 'blocked.mp4', contentType: 'video/mp4', content: 'bytes-denied' },
  )
  const deniedUploadResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/upload', {
    rawBody: deniedUpload,
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  })
  assert.equal(deniedUploadResp.status, 503)
  assert.match((deniedUploadResp.body as { detail: string }).detail, /Removable Volumes/i)

  // Complete -> verify in History completed filter -> restore back to active.
  const activeBefore = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings?workflow_status=active',
  )
  assert.equal(activeBefore.status, 200)
  const targetRec = (activeBefore.body as { items: Array<{ id: number; filename: string }> }).items[0]
  assert.ok(targetRec)

  const completeResp = await invokeMock(
    handler,
    'POST',
    `/api/gamecut/recordings/${targetRec.id}/complete`,
  )
  assert.equal(completeResp.status, 200)
  const completedRec = completeResp.body as { id: number; workflow_status: string; completed_at: string | null }
  assert.equal(completedRec.workflow_status, 'completed')
  assert.ok(completedRec.completed_at)

  const completedList = await invokeMock(
    handler,
    'GET',
    `/api/gamecut/recordings?workflow_status=completed&search=${encodeURIComponent(targetRec.filename)}`,
  )
  assert.equal(completedList.status, 200)
  assert.ok(
    (completedList.body as { items: Array<{ id: number }> }).items.some((r) => r.id === targetRec.id),
  )

  const restoreResp = await invokeMock(
    handler,
    'POST',
    `/api/gamecut/recordings/${targetRec.id}/restore`,
  )
  assert.equal(restoreResp.status, 200)
  const restoredRec = restoreResp.body as { id: number; workflow_status: string; completed_at: string | null }
  assert.equal(restoredRec.id, targetRec.id)
  assert.equal(restoredRec.workflow_status, 'active')
  assert.equal(restoredRec.completed_at, null)
})

test('mock API supports source-referenced register, fingerprint status, verify, relink, batch relink, and staging', async () => {
  const handler = createMockApiHandler()

  // Browse volume 1 to pick a real mock storage file.
  const browse = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?storage_volume_id=1&recursive=true',
  )
  assert.equal(browse.status, 200)
  const files = (browse.body as { items: Array<{ relative_path: string; filename: string; media_type?: string }> }).items
  assert.ok(files.length >= 1)
  const pick = files[0]
  assert.ok(pick.media_type)

  // Register by source reference (first time registers or skips if seeded; pick a synthetic path to guarantee registration).
  const regResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: 1,
      relative_paths: ['2026/source_ref_test_a.mp4', '2026/source_ref_test_b.mkv'],
      probe_metadata: false,
      wait_for_fingerprint: true,
    },
  })
  assert.equal(regResp.status, 200)
  const regBody = regResp.body as {
    registered_count: number
    skipped_count: number
    error_count: number
    fingerprints_queued: number
    results: Array<{
      recording_id: number | null
      status: string
      source_path: string | null
      recording: { id: number; sha256: string | null; volume_identity: string | null; media_type: string | null } | null
    }>
  }
  assert.equal(regBody.registered_count, 2)
  assert.equal(regBody.error_count, 0)
  assert.equal(typeof regBody.fingerprints_queued, 'number')
  const recA = regBody.results[0].recording!
  assert.ok(recA.volume_identity)
  assert.equal(recA.media_type, 'video/mp4')
  assert.ok(regBody.results[0].source_path)

  // Duplicate registration updates existing record cleanly (upsert).
  const dupResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: 1,
      relative_paths: ['2026/source_ref_test_a.mp4'],
      notes: 'updated note',
    },
  })
  assert.equal(dupResp.status, 200)
  const dupBody = dupResp.body as {
    registered_count: number
    updated_count: number
    error_count: number
    results: Array<{ status: string; recording_id: number | null }>
  }
  assert.equal(dupBody.registered_count, 0)
  assert.equal(dupBody.updated_count, 1)
  assert.equal(dupBody.error_count, 0)
  assert.equal(dupBody.results[0].status, 'updated')
  assert.equal(dupBody.results[0].recording_id, recA.id)

  // Fingerprint status matches backend schema.
  const fpResp = await invokeMock(handler, 'GET', `/api/gamecut/recordings/${recA.id}/fingerprint-status`)
  assert.equal(fpResp.status, 200)
  assert.equal((fpResp.body as { fingerprint_status: string }).fingerprint_status, 'ready')

  // Verify returns backend schema fields (stored_sha256, fingerprint_status, source_path).
  const verifyResp = await invokeMock(
    handler,
    'POST',
    `/api/gamecut/recordings/${recA.id}/verify?force_hash=true`,
  )
  assert.equal(verifyResp.status, 200)
  const verifyBody = verifyResp.body as {
    verified: boolean
    rehashed: boolean
    availability: string
    fingerprint_status: string
    stored_sha256: string | null
    source_path: string | null
  }
  assert.equal(verifyBody.verified, true)
  assert.equal(verifyBody.rehashed, true)
  assert.equal(verifyBody.availability, 'available')
  assert.equal(verifyBody.fingerprint_status, 'ready')
  assert.equal(verifyBody.stored_sha256, recA.sha256)
  assert.ok(verifyBody.source_path)

  // Relink mismatch refuses silent overwrite.
  const mismatchResp = await invokeMock(handler, 'POST', `/api/gamecut/recordings/${recA.id}/relink`, {
    json: { storage_volume_id: 1, relative_path: '2026/different_file.mp4' },
  })
  assert.equal(mismatchResp.status, 200)
  const mismatchBody = mismatchResp.body as { status: string; matched: boolean; reason: string; stored_sha256: string | null }
  assert.equal(mismatchBody.status, 'hash_mismatch')
  assert.equal(mismatchBody.matched, false)
  assert.ok(mismatchBody.reason)
  assert.equal(mismatchBody.stored_sha256, recA.sha256)

  // Explicit register_as_new creates a separate recording.
  const asNewResp = await invokeMock(handler, 'POST', `/api/gamecut/recordings/${recA.id}/relink`, {
    json: { storage_volume_id: 1, relative_path: '2026/different_file.mp4', register_as_new: true },
  })
  assert.equal(asNewResp.status, 200)
  const asNewBody = asNewResp.body as { status: string; recording: { id: number } }
  assert.equal(asNewBody.status, 'registered_new')
  assert.notEqual(asNewBody.recording.id, recA.id)

  // Batch relink returns backend shape.
  const batchResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/relink-batch', {
    json: { storage_volume_id: 1, folder_subpath: '2026', recursive: true, recording_ids: [recA.id] },
  })
  assert.equal(batchResp.status, 200)
  const batchBody = batchResp.body as {
    relinked: unknown[]
    ambiguous: unknown[]
    unmatched_recordings: unknown[]
    unmatched_files: string[]
  }
  assert.ok(Array.isArray(batchBody.relinked))
  assert.ok(Array.isArray(batchBody.ambiguous))
  assert.ok(Array.isArray(batchBody.unmatched_recordings))
  assert.ok(Array.isArray(batchBody.unmatched_files))

  // On-demand editing workspace staging & cleanup.
  const stageResp = await invokeMock(handler, 'POST', '/api/gamecut/recordings/stage', {
    json: { job_key: 'job-test-1', recording_ids: [recA.id], reuse_existing: true },
  })
  assert.equal(stageResp.status, 200)
  const stageBody = stageResp.body as { job_key: string; staged: Array<{ recording_id: number; staged_path: string }> }
  assert.equal(stageBody.job_key, 'job-test-1')
  assert.equal(stageBody.staged.length, 1)
  assert.equal(stageBody.staged[0].recording_id, recA.id)
  assert.match(stageBody.staged[0].staged_path, /editing_workspace\/job-test-1\//)

  const cleanupResp = await invokeMock(handler, 'DELETE', '/api/gamecut/recordings/stage/job-test-1')
  assert.equal(cleanupResp.status, 204)
})

test('mock API supports folder recursive vs non-recursive registration and read-only volume indexing', async () => {
  const handler = createMockApiHandler()

  // Non-recursive browse at volume 1 root returns directories cleanly without nested files.
  const shallow = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?storage_volume_id=1&recursive=false',
  )
  assert.equal(shallow.status, 200)
  const shallowBody = shallow.body as {
    directories: Array<{ name: string; relative_path: string; video_count: number }>
    items: Array<{ relative_path: string }>
  }
  assert.ok(shallowBody.directories.length >= 1)
  assert.equal(shallowBody.items.length, 0)

  // Register a folder recursively: each supported video becomes its own recording.
  const folderReg = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: 1,
      folder_subpath: '2026',
      recursive: true,
      probe_metadata: false,
      wait_for_fingerprint: true,
    },
  })
  assert.equal(folderReg.status, 200)
  const folderBody = folderReg.body as {
    registered_count: number
    skipped_count: number
    error_count: number
    results: Array<{ relative_path: string; source_path: string | null; status: string }>
  }
  assert.ok(folderBody.registered_count >= 1)
  assert.equal(folderBody.error_count, 0)
  assert.ok(folderBody.results.every((r) => !r.relative_path.endsWith('/')))
  assert.ok(folderBody.results.every((r) => Boolean(r.source_path)))

  // Re-registering the same folder updates existing records cleanly without duplicating or erroring.
  const folderDup = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: 1,
      folder_subpath: '2026',
      recursive: true,
      probe_metadata: false,
    },
  })
  assert.equal(folderDup.status, 200)
  assert.equal((folderDup.body as { registered_count: number }).registered_count, 0)
  assert.ok((folderDup.body as { updated_count: number }).updated_count >= 1)
  assert.equal((folderDup.body as { error_count: number }).error_count, 0)

  // Read-only volume (id 3) is allowed for browsing and zero-copy registration.
  const roBrowse = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/recordings/storage-files?storage_volume_id=3&recursive=true',
  )
  assert.equal(roBrowse.status, 200)
  const roFiles = (roBrowse.body as { items: Array<{ relative_path: string }> }).items
  assert.ok(roFiles.length >= 1)

  const roReg = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: 3,
      relative_paths: [roFiles[0].relative_path],
      probe_metadata: false,
      wait_for_fingerprint: true,
    },
  })
  assert.equal(roReg.status, 200)
  assert.equal((roReg.body as { error_count: number }).error_count, 0)
  assert.equal(
    (roReg.body as { registered_count: number; skipped_count: number }).registered_count +
      (roReg.body as { registered_count: number; skipped_count: number }).skipped_count,
    1,
  )
})

test('mock API supports health storage privacy, native picker, folder scan/approve, volume unregister preserving recordings, relink-file, and replace-source', async () => {
  const handler = createMockApiHandler()

  // /api/health returns storage summary with NO absolute filesystem paths.
  const health = await invokeMock(handler, 'GET', '/api/health')
  assert.equal(health.status, 200)
  const storage = (health.body as { storage?: Array<Record<string, unknown>> }).storage ?? []
  assert.ok(storage.length >= 1)
  for (const entry of storage) {
    assert.equal('mount_path' in entry, false)
    assert.ok(typeof entry.volume_key === 'string')
    assert.ok(typeof entry.display_name === 'string')
    assert.ok(typeof entry.status === 'string')
  }

  // Picker capabilities & native folder/file mock routes.
  const caps = await invokeMock(handler, 'GET', '/api/gamecut/recordings/picker/capabilities')
  assert.equal(caps.status, 200)
  assert.equal((caps.body as { supported: boolean }).supported, true)

  const pickedFolder = await invokeMock(handler, 'POST', '/api/gamecut/recordings/picker/folder', {
    json: {},
  })
  assert.equal(pickedFolder.status, 200)
  assert.equal((pickedFolder.body as { status: string }).status, 'selected')

  // Unapproved internal folder returns needs_approval until approved.
  const unapprovedScan = await invokeMock(handler, 'POST', '/api/gamecut/recordings/scan-folder', {
    json: { folder_path: '/Users/demo/Desktop/UnapprovedClips', recursive: true },
  })
  assert.equal(unapprovedScan.status, 200)
  assert.equal((unapprovedScan.body as { status: string }).status, 'needs_approval')

  const approveBlocked = await invokeMock(handler, 'POST', '/api/gamecut/storage-volumes/approve-folder', {
    json: { folder_path: '/System/Library' },
  })
  assert.equal(approveBlocked.status, 422)

  const approved = await invokeMock(handler, 'POST', '/api/gamecut/storage-volumes/approve-folder', {
    json: { folder_path: '/Users/demo/Desktop/UnapprovedClips', name: 'Desktop Clips' },
  })
  assert.equal(approved.status, 201)
  const approvedId = (approved.body as { id: number }).id

  // Scan now returns ok.
  const approvedScan = await invokeMock(handler, 'POST', '/api/gamecut/recordings/scan-folder', {
    json: { folder_path: '/Users/demo/Desktop/UnapprovedClips', recursive: true },
  })
  assert.equal(approvedScan.status, 200)
  assert.equal((approvedScan.body as { status: string }).status, 'ok')

  // Register a recording on that approved folder, then unregister the folder -> recording preserved!
  const reg = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: approvedId,
      relative_paths: ['clip_desktop.mp4'],
      probe_metadata: false,
      wait_for_fingerprint: true,
    },
  })
  assert.equal(reg.status, 200)
  const recId = (reg.body as { results: Array<{ recording_id: number }> }).results[0].recording_id

  const delVol = await invokeMock(handler, 'DELETE', `/api/gamecut/storage-volumes/${approvedId}`)
  assert.equal(delVol.status, 204)

  // Replace preview does not mutate recording; confirm replaces and appends version history.
  const preview = await invokeMock(handler, 'POST', `/api/gamecut/recordings/${recId}/replace-source`, {
    json: { candidate_path: '/Users/demo/Desktop/replacement.mp4', confirmed: false },
  })
  assert.equal(preview.status, 200)
  assert.equal((preview.body as { status: string }).status, 'preview')

  const replaced = await invokeMock(handler, 'POST', `/api/gamecut/recordings/${recId}/replace-source`, {
    json: { candidate_path: '/Users/demo/Desktop/replacement.mp4', confirmed: true },
  })
  assert.equal(replaced.status, 200)
  assert.equal((replaced.body as { status: string }).status, 'replaced')
  assert.equal((replaced.body as { stale_analysis_plans_marked: number }).stale_analysis_plans_marked, 1)

  // Relink-file with matching path succeeds.
  const relink = await invokeMock(handler, 'POST', `/api/gamecut/recordings/${recId}/relink-file`, {
    json: { candidate_path: '/Users/demo/Desktop/replacement.mp4' },
  })
  assert.equal(relink.status, 200)
  assert.equal((relink.body as { status: string }).status, 'relinked')

  // DELETE /recordings/:id removes the catalog entry cleanly.
  const delRec = await invokeMock(handler, 'DELETE', `/api/gamecut/recordings/${recId}`)
  assert.equal(delRec.status, 204)
  const getDeleted = await invokeMock(handler, 'GET', `/api/gamecut/recordings/${recId}`)
  assert.equal(getDeleted.status, 404)
})

test('mock API syncs completed and reopened reviews with linked recordings and filters History completed_only', async () => {
  const handler = createMockApiHandler()

  // Register a fresh active recording on volume 1
  const reg = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: 1,
      relative_paths: ['clips/history_sync_test.mp4'],
      probe_metadata: false,
      wait_for_fingerprint: true,
    },
  })
  assert.equal(reg.status, 200)
  const recId = (reg.body as { results: Array<{ recording_id: number }> }).results[0].recording_id

  // Create a review linked to that recording (starts in manual_review -> not in completed_only)
  const created = await invokeMock(handler, 'POST', '/api/gamecut/vision-review/reviews', {
    json: { name: 'History Sync Review', recording_ids: [recId], ai_review_enabled: false },
  })
  assert.equal(created.status, 201)
  const reviewId = (created.body as { id: number }).id

  const beforeCompleted = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/vision-review/reviews?completed_only=true&limit=200',
  )
  assert.equal(beforeCompleted.status, 200)
  assert.equal(
    (beforeCompleted.body as { items: Array<{ id: number }> }).items.some((r) => r.id === reviewId),
    false,
  )

  // Complete the review (transition to approved) -> review appears in completed_only and recording moves to completed
  const completed = await invokeMock(
    handler,
    'PATCH',
    `/api/gamecut/vision-review/reviews/${reviewId}`,
    { json: { lifecycle_status: 'approved' } },
  )
  assert.equal(completed.status, 200)

  const afterCompleted = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/vision-review/reviews?completed_only=true&limit=200',
  )
  assert.equal(afterCompleted.status, 200)
  assert.equal(
    (afterCompleted.body as { items: Array<{ id: number }> }).items.some((r) => r.id === reviewId),
    true,
  )

  const completedRec = await invokeMock(handler, 'GET', `/api/gamecut/recordings/${recId}`)
  assert.equal(completedRec.status, 200)
  assert.equal((completedRec.body as { workflow_status: string }).workflow_status, 'completed')
  assert.ok((completedRec.body as { completed_at: string | null }).completed_at)

  // Reopen the review -> review leaves completed_only and linked recording returns to active
  const reopened = await invokeMock(
    handler,
    'PATCH',
    `/api/gamecut/vision-review/reviews/${reviewId}`,
    { json: { lifecycle_status: 'in_review' } },
  )
  assert.equal(reopened.status, 200)

  const afterReopen = await invokeMock(
    handler,
    'GET',
    '/api/gamecut/vision-review/reviews?completed_only=true&limit=200',
  )
  assert.equal(afterReopen.status, 200)
  assert.equal(
    (afterReopen.body as { items: Array<{ id: number }> }).items.some((r) => r.id === reviewId),
    false,
  )

  const activeRec = await invokeMock(handler, 'GET', `/api/gamecut/recordings/${recId}`)
  assert.equal(activeRec.status, 200)
  assert.equal((activeRec.body as { workflow_status: string }).workflow_status, 'active')
  assert.equal((activeRec.body as { completed_at: string | null }).completed_at, null)
})

test('non-blocking ingest starts unverified, closes popup immediately, and supports editing recording game', async () => {
  const ingestSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/gamecut/RecordingIngestModal.tsx'),
    'utf8',
  )
  assert.ok(ingestSource.includes('await onSuccess(pendingFingerprintIds)'))
  assert.ok(ingestSource.includes('if (summary.error_count === 0) {'))

  const detailSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/gamecut/GameCutCoreModals.tsx'),
    'utf8',
  )
  assert.ok(detailSource.includes('handleSaveGame'))
  assert.ok(detailSource.includes('gameDraftId'))

  const pageSource = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/pages/GameCutPage.tsx'),
    'utf8',
  )
  assert.ok(pageSource.includes('handleIngestSuccess'))
  assert.ok(pageSource.includes('scheduleBackgroundVerifyPoll'))
  assert.ok(pageSource.includes('editGameTargets'))
  assert.ok(pageSource.includes('Edit recording game'))

  const handler = createMockApiHandler()
  const reg = await invokeMock(handler, 'POST', '/api/gamecut/recordings/register', {
    json: {
      storage_volume_id: 1,
      relative_paths: ['clips/instant_unverified.mp4'],
      probe_metadata: false,
      wait_for_fingerprint: false,
    },
  })
  assert.equal(reg.status, 200)
  const item = (
    reg.body as {
      results: Array<{ recording_id: number; recording: { availability: string; last_verified_at: string | null } }>
    }
  ).results[0]
  assert.equal(item.recording.availability, 'unverified')
  assert.equal(item.recording.last_verified_at, null)

  // Background fingerprint poll transitions unverified -> available
  const fp = await invokeMock(
    handler,
    'GET',
    `/api/gamecut/recordings/${item.recording_id}/fingerprint-status`,
  )
  assert.equal(fp.status, 200)
  assert.equal((fp.body as { availability: string }).availability, 'available')
  assert.equal((fp.body as { fingerprint_status: string }).fingerprint_status, 'ready')

  // Updating game_id persists via PATCH /recordings/:id
  const patched = await invokeMock(handler, 'PATCH', `/api/gamecut/recordings/${item.recording_id}`, {
    json: { game_id: 1 },
  })
  assert.equal(patched.status, 200)
  assert.equal((patched.body as { game_id: number | null }).game_id, 1)
})
