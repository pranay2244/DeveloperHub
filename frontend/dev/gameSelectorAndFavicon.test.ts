import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  buildGameSelectOptions,
  filterSelectOptions,
  resolveOptionDisplayLabel,
} from '../src/components/ui/selectUtils.ts'

const SAMPLE_GAMES = [
  {
    id: 1,
    slug: 'elden-ring',
    title: 'Elden Ring',
    platform: 'PC',
    genre: 'Action RPG',
    developer: 'FromSoftware',
    release_year: 2022,
  },
  {
    id: 2,
    slug: 'hades-ii',
    title: 'Hades II',
    platform: 'PC',
    genre: 'Roguelike',
    developer: 'Supergiant Games',
    release_year: 2024,
  },
  {
    id: 3,
    slug: 'zelda-totk',
    title: 'Tears of the Kingdom',
    platform: 'Switch',
    genre: 'Adventure',
    developer: 'Nintendo',
    release_year: 2023,
  },
]

test('buildGameSelectOptions maps IDs, titles, metadata descriptions, and search text', () => {
  const options = buildGameSelectOptions(SAMPLE_GAMES)
  assert.equal(options.length, 3)
  assert.deepEqual(options[0], {
    value: '1',
    label: 'Elden Ring',
    description: 'PC · Action RPG · 2022',
    searchText: 'elden-ring FromSoftware',
  })
})

test('searchable Game selector filters by title and metadata, handles empty results, selection, clearing, and edit mode', () => {
  const options = buildGameSelectOptions(SAMPLE_GAMES)

  // Empty query returns all games.
  assert.equal(filterSelectOptions(options, '').length, 3)
  assert.equal(filterSelectOptions(options, '   ').length, 3)

  // Search by title (case-insensitive).
  const byTitle = filterSelectOptions(options, 'hades')
  assert.deepEqual(
    byTitle.map((o) => o.value),
    ['2'],
  )

  // Search by platform metadata.
  const byPlatform = filterSelectOptions(options, 'switch')
  assert.deepEqual(
    byPlatform.map((o) => o.label),
    ['Tears of the Kingdom'],
  )

  // Search by genre and developer metadata.
  assert.deepEqual(
    filterSelectOptions(options, 'roguelike').map((o) => o.value),
    ['2'],
  )
  assert.deepEqual(
    filterSelectOptions(options, 'fromsoftware').map((o) => o.value),
    ['1'],
  )

  // No matching results returns empty array.
  assert.deepEqual(filterSelectOptions(options, 'mario kart'), [])

  // Empty catalogue returns empty array cleanly.
  assert.deepEqual(filterSelectOptions(buildGameSelectOptions([]), 'elden'), [])

  // Editing an existing Project displays the selected Game title and clears cleanly.
  assert.equal(resolveOptionDisplayLabel(options, '3'), 'Tears of the Kingdom')
  assert.equal(resolveOptionDisplayLabel(options, ''), null)
  assert.equal(resolveOptionDisplayLabel(options, '99', 'Archived Game'), 'Archived Game')
})

test('StudioDeck favicon assets exist, are valid local SVG/PNG files, and are linked in index.html', () => {
  const frontendRoot = resolve(import.meta.dirname, '..')
  const svgPath = resolve(frontendRoot, 'public/favicon.svg')
  const png32Path = resolve(frontendRoot, 'public/favicon-32x32.png')
  const appleTouchPath = resolve(frontendRoot, 'public/apple-touch-icon.png')
  const indexHtmlPath = resolve(frontendRoot, 'index.html')

  const svg = readFileSync(svgPath, 'utf8')
  assert.match(svg, /<svg[\s\S]*aria-label="StudioDeck"/)
  assert.ok(!svg.includes('vitejs.dev'), 'favicon.svg must not be the default Vite logo')
  assert.ok(!svg.includes('<rect'), 'favicon.svg must have a transparent background with no rect frame')
  assert.ok(svg.includes('#34c99e') && svg.includes('#4f8ff0') && svg.includes('#e09250'))

  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const png32 = readFileSync(png32Path)
  assert.deepEqual(png32.subarray(0, 8), pngSignature)
  assert.equal(png32.readUInt32BE(16), 32)
  assert.equal(png32.readUInt32BE(20), 32)

  const appleTouch = readFileSync(appleTouchPath)
  assert.deepEqual(appleTouch.subarray(0, 8), pngSignature)
  assert.equal(appleTouch.readUInt32BE(16), 180)
  assert.equal(appleTouch.readUInt32BE(20), 180)

  const html = readFileSync(indexHtmlPath, 'utf8')
  assert.match(html, /href="\/favicon\.svg"/)
  assert.match(html, /href="\/favicon-32x32\.png"/)
  assert.match(html, /href="\/apple-touch-icon\.png"/)
})
