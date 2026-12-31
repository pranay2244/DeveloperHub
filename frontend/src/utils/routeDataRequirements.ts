import type { GameCutView, RouteState } from '../types/domain.ts'

export type WorkspaceResource =
  | 'games'
  | 'recordings'
  | 'projects'
  | 'topics'
  | 'content'
  | 'calendar'
  | 'overviewExtras'
  | 'overviewRuns'

const EMPTY_RESOURCES: ReadonlyArray<WorkspaceResource> = []

const OVERVIEW_RESOURCES: ReadonlyArray<WorkspaceResource> = [
  'recordings',
  'games',
  'projects',
  'topics',
  'content',
  'calendar',
  'overviewExtras',
  'overviewRuns',
]

const PIPELINE_RESOURCES: ReadonlyArray<WorkspaceResource> = ['content']
const CALENDAR_RESOURCES: ReadonlyArray<WorkspaceResource> = ['calendar']
const CODEACADEMY_RESOURCES: ReadonlyArray<WorkspaceResource> = ['topics', 'content']

const GAMECUT_GAMES_RESOURCES: ReadonlyArray<WorkspaceResource> = ['games']
const GAMECUT_RECORDINGS_RESOURCES: ReadonlyArray<WorkspaceResource> = ['recordings', 'games']
const GAMECUT_PROJECTS_RESOURCES: ReadonlyArray<WorkspaceResource> = ['games', 'projects']
const GAMECUT_CORE_RESOURCES: ReadonlyArray<WorkspaceResource> = [
  'games',
  'projects',
  'recordings',
]
const GAMECUT_RENDERS_RESOURCES: ReadonlyArray<WorkspaceResource> = ['games', 'projects']

export function getRouteResources(route: RouteState): ReadonlySet<WorkspaceResource> {
  if (route.section === 'global') {
    if (route.page === 'overview') return new Set(OVERVIEW_RESOURCES)
    if (route.page === 'pipeline') return new Set(PIPELINE_RESOURCES)
    if (route.page === 'calendar') return new Set(CALENDAR_RESOURCES)
    // AnalyticsPage fetches its own data when mounted.
    return new Set(EMPTY_RESOURCES)
  }

  if (route.service === 'codeacademy') {
    return new Set(CODEACADEMY_RESOURCES)
  }

  switch (route.view) {
    case 'games':
      return new Set(GAMECUT_GAMES_RESOURCES)
    case 'recordings':
      return new Set(GAMECUT_RECORDINGS_RESOURCES)
    case 'projects':
      return new Set(GAMECUT_PROJECTS_RESOURCES)
    case 'dashboard':
    case 'vision-review':
      return new Set(GAMECUT_CORE_RESOURCES)
    case 'renders':
      return new Set(GAMECUT_RENDERS_RESOURCES)
    case 'review-history':
      // ReviewHistoryView fetches its own data when mounted.
      return new Set(EMPTY_RESOURCES)
    default:
      return new Set(EMPTY_RESOURCES)
  }
}

export function shouldLoadGameCutProductionData(view: GameCutView, isMockMode: boolean): boolean {
  if (!isMockMode) return false
  return (
    view === 'dashboard' ||
    view === 'projects' ||
    view === 'vision-review' ||
    view === 'renders'
  )
}
