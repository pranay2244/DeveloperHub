import assert from 'node:assert/strict'
import test from 'node:test'
import { createResourceCoordinator } from '../src/services/workspaceFetchController.ts'
import type { RouteState } from '../src/types/domain.ts'
import {
  getRouteResources,
  shouldLoadGameCutProductionData,
  type WorkspaceResource,
} from '../src/utils/routeDataRequirements.ts'

function createSpyLoaders(options?: { failOn?: Partial<Record<WorkspaceResource, boolean>> }) {
  const calls: string[] = []
  const make = (key: WorkspaceResource) => async () => {
    calls.push(key)
    await Promise.resolve()
    return !options?.failOn?.[key]
  }
  return {
    calls,
    loaders: {
      health: async () => {
        calls.push('health')
        await Promise.resolve()
        return true
      },
      games: make('games'),
      recordings: make('recordings'),
      projects: make('projects'),
      topics: make('topics'),
      content: make('content'),
      calendar: make('calendar'),
      overviewExtras: make('overviewExtras'),
      overviewRuns: make('overviewRuns'),
    },
  }
}

test('getRouteResources maps each page strictly to its required resources', () => {
  const games = getRouteResources({ section: 'service', service: 'gamecut', view: 'games' })
  assert.deepEqual([...games], ['games'])

  const recordings = getRouteResources({
    section: 'service',
    service: 'gamecut',
    view: 'recordings',
  })
  assert.deepEqual([...recordings].sort(), ['games', 'recordings'])

  const projects = getRouteResources({ section: 'service', service: 'gamecut', view: 'projects' })
  assert.deepEqual([...projects].sort(), ['games', 'projects'])

  const reviewHistory = getRouteResources({
    section: 'service',
    service: 'gamecut',
    view: 'review-history',
  })
  assert.deepEqual([...reviewHistory], [])

  const analytics = getRouteResources({ section: 'global', page: 'analytics' })
  assert.deepEqual([...analytics], [])

  const pipeline = getRouteResources({ section: 'global', page: 'pipeline' })
  assert.deepEqual([...pipeline], ['content'])

  const calendar = getRouteResources({ section: 'global', page: 'calendar' })
  assert.deepEqual([...calendar], ['calendar'])

  const topics = getRouteResources({ section: 'service', service: 'codeacademy', view: 'topics' })
  assert.deepEqual([...topics].sort(), ['content', 'topics'])

  const overview = getRouteResources({ section: 'global', page: 'overview' })
  assert.deepEqual(
    [...overview].sort(),
    [
      'calendar',
      'content',
      'games',
      'overviewExtras',
      'overviewRuns',
      'projects',
      'recordings',
      'topics',
    ],
  )
})

test('shouldLoadGameCutProductionData gates mock production calls away from games, recordings, and review-history', () => {
  assert.equal(shouldLoadGameCutProductionData('games', true), false)
  assert.equal(shouldLoadGameCutProductionData('recordings', true), false)
  assert.equal(shouldLoadGameCutProductionData('review-history', true), false)

  assert.equal(shouldLoadGameCutProductionData('dashboard', true), true)
  assert.equal(shouldLoadGameCutProductionData('projects', true), true)
  assert.equal(shouldLoadGameCutProductionData('vision-review', true), true)
  assert.equal(shouldLoadGameCutProductionData('renders', true), true)

  assert.equal(shouldLoadGameCutProductionData('projects', false), false)
  assert.equal(shouldLoadGameCutProductionData('dashboard', false), false)
})

test('loading Games page requests only health and games (not recordings, topics, content, projects, or calendar)', async () => {
  const { calls, loaders } = createSpyLoaders()
  const coordinator = createResourceCoordinator(loaders)
  const gamesRoute: RouteState = { section: 'service', service: 'gamecut', view: 'games' }

  // Mirrors App.tsx startup: health check + ensureRoute for active route.
  await Promise.all([loaders.health(), coordinator.ensureRoute(gamesRoute)])

  assert.deepEqual(calls.sort(), ['games', 'health'])
})

test('clicking Games Refresh requests only games data', async () => {
  const { calls, loaders } = createSpyLoaders()
  const coordinator = createResourceCoordinator(loaders)
  const gamesRoute: RouteState = { section: 'service', service: 'gamecut', view: 'games' }

  await coordinator.ensureRoute(gamesRoute)
  calls.length = 0

  await coordinator.refreshResource('games')
  coordinator.invalidate('projects')

  assert.deepEqual(calls, ['games'])
})

test('navigating to another section loads only missing resources for that section and reuses cache', async () => {
  const { calls, loaders } = createSpyLoaders()
  const coordinator = createResourceCoordinator(loaders)

  await coordinator.ensureRoute({ section: 'service', service: 'gamecut', view: 'games' })
  assert.deepEqual(calls, ['games'])
  calls.length = 0

  // Games is cached; navigating to Recordings should only fetch recordings.
  await coordinator.ensureRoute({ section: 'service', service: 'gamecut', view: 'recordings' })
  assert.deepEqual(calls, ['recordings'])
  calls.length = 0

  // Games & recordings are cached; navigating to Projects should only fetch projects.
  await coordinator.ensureRoute({ section: 'service', service: 'gamecut', view: 'projects' })
  assert.deepEqual(calls, ['projects'])
  calls.length = 0

  // Navigating to CodeAcademy should only fetch topics and content.
  await coordinator.ensureRoute({ section: 'service', service: 'codeacademy', view: 'topics' })
  assert.deepEqual(calls.sort(), ['content', 'topics'])
  calls.length = 0

  // Mutating a game invalidates projects without fetching immediately while still on Games.
  await coordinator.refreshResource('games')
  coordinator.invalidate('projects')
  assert.deepEqual(calls, ['games'])
  calls.length = 0

  // Returning to Projects refetches projects only (games & recordings remain cached).
  await coordinator.ensureRoute({ section: 'service', service: 'gamecut', view: 'projects' })
  assert.deepEqual(calls, ['projects'])
})

test('global refresh control refreshes health and active page only', async () => {
  const { calls, loaders } = createSpyLoaders()
  const coordinator = createResourceCoordinator(loaders)

  // On Games page, global refresh hits only health + games.
  await coordinator.ensureRoute(
    { section: 'service', service: 'gamecut', view: 'games' },
    { force: true, includeHealth: true },
  )
  assert.deepEqual(calls.sort(), ['games', 'health'])
  calls.length = 0

  // On Calendar page, global refresh hits only health + calendar.
  await coordinator.ensureRoute(
    { section: 'global', page: 'calendar' },
    { force: true, includeHealth: true },
  )
  assert.deepEqual(calls.sort(), ['calendar', 'health'])
  calls.length = 0

  // On Pipeline page, global refresh hits only health + content.
  await coordinator.ensureRoute(
    { section: 'global', page: 'pipeline' },
    { force: true, includeHealth: true },
  )
  assert.deepEqual(calls.sort(), ['content', 'health'])
  calls.length = 0

  // On Projects page, global refresh hits only health + games + projects (never recordings).
  await coordinator.ensureRoute(
    { section: 'service', service: 'gamecut', view: 'projects' },
    { force: true, includeHealth: true },
  )
  assert.deepEqual(calls.sort(), ['games', 'health', 'projects'])
})

test('repeated renders and concurrent ensureRoute calls do not produce duplicate requests', async () => {
  const { calls, loaders } = createSpyLoaders()
  const coordinator = createResourceCoordinator(loaders)
  const gamesRoute: RouteState = { section: 'service', service: 'gamecut', view: 'games' }

  // Concurrent calls (e.g. StrictMode double-invoke) share one in-flight request.
  await Promise.all([
    coordinator.ensureRoute(gamesRoute),
    coordinator.ensureRoute(gamesRoute),
    coordinator.ensureRoute(gamesRoute),
  ])
  assert.deepEqual(calls, ['games'])

  // Subsequent re-renders / redundant ensureRoute calls reuse cached result.
  await coordinator.ensureRoute(gamesRoute)
  await coordinator.ensureRoute(gamesRoute)
  assert.deepEqual(calls, ['games'])
})

test('failed resource loads are not cached so retry fetches again', async () => {
  let shouldFail = true
  let gamesCalls = 0
  const coordinator = createResourceCoordinator({
    health: async () => true,
    games: async () => {
      gamesCalls += 1
      return !shouldFail
    },
    recordings: async () => true,
    projects: async () => true,
    topics: async () => true,
    content: async () => true,
    calendar: async () => true,
    overviewExtras: async () => true,
    overviewRuns: async () => true,
  })

  const gamesRoute: RouteState = { section: 'service', service: 'gamecut', view: 'games' }
  await coordinator.ensureRoute(gamesRoute)
  assert.equal(gamesCalls, 1)
  assert.equal(coordinator.isLoaded('games'), false)

  shouldFail = false
  await coordinator.ensureRoute(gamesRoute)
  assert.equal(gamesCalls, 2)
  assert.equal(coordinator.isLoaded('games'), true)
})
