import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import {
  PROJECT_STATUS_DESCRIPTIONS,
  PROJECT_STATUS_LABELS,
  PROJECT_STATUS_OPTIONS,
  adaptProject,
  buildIsoFromLocalDateTime,
  filterHistoryProjects,
  filterHistoryReviews,
  formatLocalDateTimeParts,
  getLocalTimezoneLabel,
  slugifyProjectName,
  sortCompletedProjects,
  validateProjectSlug,
} from '../src/services/gameCutAdapter.ts'
import type { BackendProject, Project } from '../src/types/domain.ts'

function makeProject(overrides: Partial<Project> & { id: number; name: string }): Project {
  return {
    recordings_count: 0,
    deliverables: [],
    recordings: [],
    status: 'completed',
    completed_at: '2026-12-20T10:00:00.000Z',
    ...overrides,
  }
}

test('Project status options cover Draft/Active/On hold/Completed and never expose Archived', () => {
  assert.deepEqual([...PROJECT_STATUS_OPTIONS], ['draft', 'active', 'on_hold', 'completed'])
  assert.equal(PROJECT_STATUS_LABELS.on_hold, 'On hold')
  assert.equal(PROJECT_STATUS_LABELS.in_review, 'In review')
  assert.equal(PROJECT_STATUS_OPTIONS.includes('archived'), false)

  for (const status of PROJECT_STATUS_OPTIONS) {
    assert.ok(PROJECT_STATUS_DESCRIPTIONS[status].trim().length > 10)
  }
})

test('Project slug helpers auto-generate URL-safe slugs and validate manual edits', () => {
  assert.equal(slugifyProjectName('Boss Rush Breakdown: Part 1!'), 'boss-rush-breakdown-part-1')
  assert.equal(slugifyProjectName('  Pokémon Legends — Finale  '), 'pokemon-legends-finale')
  assert.equal(validateProjectSlug(''), null)
  assert.equal(validateProjectSlug('my-project_v2'), null)
  assert.ok(validateProjectSlug('has spaces') !== null)
  assert.ok(validateProjectSlug('bad/slash') !== null)
  assert.ok(validateProjectSlug('a'.repeat(201)) !== null)
})

test('adaptProject preserves completed_at and computes recordings_count from embedded links', () => {
  const backend: BackendProject = {
    id: 42,
    game_id: 7,
    name: 'Speedrun Recap',
    slug: 'speedrun-recap',
    description: 'Highlights from the event',
    creative_direction: null,
    editing_preferences: null,
    status: 'completed',
    target_publish_at: '2027-01-10T15:30:00.000Z',
    completed_at: '2026-12-29T18:00:00.000Z',
    recordings: [
      {
        id: 1,
        project_id: 42,
        recording_id: 101,
        sort_order: 0,
        role: 'primary',
        notes: null,
        created_at: '2026-12-20T00:00:00.000Z',
        recording: {
          id: 101,
          game_id: 7,
          filename: 'run.mkv',
          duration_seconds: 1200,
          file_size_bytes: 1024,
          availability: 'available',
          review_status: 'reviewed',
          file_verified: true,
        },
      },
    ],
    deliverables: [],
    created_at: '2026-12-20T00:00:00.000Z',
    updated_at: '2026-12-29T18:00:00.000Z',
  }

  const adapted = adaptProject(backend, new Map([[7, 'Celeste']]))
  assert.equal(adapted.completed_at, '2026-12-29T18:00:00.000Z')
  assert.equal(adapted.game_title, 'Celeste')
  assert.equal(adapted.recordings_count, 1)
})

test('sortCompletedProjects orders newest completed_at first with deterministic id fallback', () => {
  const sorted = sortCompletedProjects([
    makeProject({ id: 1, name: 'Older', completed_at: '2026-12-01T10:00:00.000Z' }),
    makeProject({ id: 3, name: 'Newest', completed_at: '2026-12-28T10:00:00.000Z' }),
    makeProject({ id: 2, name: 'NoDate', completed_at: null }),
    makeProject({ id: 4, name: 'SameDateHigherId', completed_at: '2026-12-28T10:00:00.000Z' }),
  ])
  assert.deepEqual(
    sorted.map((p) => p.id),
    [4, 3, 1, 2],
  )
})

test('filterHistoryProjects and filterHistoryReviews match relevant fields cleanly', () => {
  const projects: Project[] = [
    makeProject({
      id: 10,
      name: 'Pantheon Run',
      game_title: 'Hollow Knight',
      slug: 'pantheon-run',
      description: 'Final boss montage',
    }),
    makeProject({
      id: 11,
      name: 'Farewell Clear',
      game_title: 'Celeste',
      slug: 'farewell-clear',
      description: 'Chapter 9 deathless',
    }),
  ]

  assert.equal(filterHistoryProjects(projects, '').length, 2)
  assert.deepEqual(
    filterHistoryProjects(projects, 'hollow').map((p) => p.id),
    [10],
  )
  assert.deepEqual(
    filterHistoryProjects(projects, 'farewell-clear').map((p) => p.id),
    [11],
  )
  assert.deepEqual(
    filterHistoryProjects(projects, 'montage').map((p) => p.id),
    [10],
  )
  assert.deepEqual(filterHistoryProjects(projects, 'nonexistent'), [])

  const reviews = [
    { id: 5, name: 'Boss Fight Edit', instructions: 'Trim loading screen', project_id: 10 },
    { id: 8, name: 'Short Teaser', instructions: 'Fast hook', project_id: 11 },
  ]
  assert.deepEqual(
    filterHistoryReviews(reviews, 'loading').map((r) => r.id),
    [5],
  )
  assert.deepEqual(
    filterHistoryReviews(reviews, '#8').map((r) => r.id),
    [8],
  )
  assert.deepEqual(filterHistoryReviews(reviews, 'missing'), [])
})

test('DateTimePicker pure helpers round-trip local date/time parts and UTC ISO strings', () => {
  const iso = buildIsoFromLocalDateTime({
    year: 2027,
    month: 0, // January
    day: 15,
    hour: 14,
    minute: 45,
  })
  assert.ok(iso && iso.endsWith('Z'))

  const parsed = formatLocalDateTimeParts(iso)
  assert.deepEqual(parsed, {
    year: 2027,
    month: 0,
    day: 15,
    hour: 14,
    minute: 45,
  })
  assert.equal(formatLocalDateTimeParts(null), null)
  assert.equal(formatLocalDateTimeParts('not-a-date'), null)

  const tzLabel = getLocalTimezoneLabel(new Date(iso!))
  assert.ok(tzLabel.trim().length > 0)
})

test('Sidebar renames Review History to History and keeps review-history route id', () => {
  const sidebarPath = resolve(process.cwd(), 'src/components/layout/Sidebar.tsx')
  const source = readFileSync(sidebarPath, 'utf8')
  assert.match(source, /view:\s*'review-history',\s*label:\s*'History'/)
  assert.equal(source.includes("label: 'Review History'"), false)
})

test('DateTimePicker renders consistent centered chevrons for Hour and Minute selects', () => {
  const pickerSource = readFileSync(resolve(process.cwd(), 'src/components/ui/DateTimePicker.tsx'), 'utf8')
  const cssSource = readFileSync(resolve(process.cwd(), 'src/style.css'), 'utf8')

  const chevronMatches = pickerSource.match(/className="dtp-time-chevron"/g) ?? []
  assert.equal(chevronMatches.length, 2)
  assert.match(cssSource, /\.dtp-time-field\s*\{[^}]*position:\s*relative;[^}]*display:\s*inline-flex;/s)
  assert.match(cssSource, /\.dtp-time-field select\s*\{[^}]*appearance:\s*none;/s)
  assert.match(
    cssSource,
    /\.dtp-time-chevron\s*\{[^}]*position:\s*absolute;[^}]*top:\s*50%;[^}]*transform:\s*translateY\(-50%\);[^}]*pointer-events:\s*none;/s,
  )
})
