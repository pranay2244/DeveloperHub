import type { CodeAcademyView, GameCutView, RouteState, ScopeFilter } from '../types/domain'

const GAMECUT_VIEWS: readonly GameCutView[] = [
  'dashboard',
  'recordings',
  'projects',
  'vision-review',
  'review-history',
  'renders',
]
const CODEACADEMY_VIEWS: readonly CodeAcademyView[] = ['dashboard', 'topics', 'content', 'runs']

function isScope(value: string | null): value is ScopeFilter {
  return value === 'all' || value === 'gamecut' || value === 'codeacademy'
}

export function parseHashRoute(hash: string): RouteState {
  const cleaned = hash.replace(/^#\/?/, '')
  const [rawPath = '', rawQuery = ''] = cleaned.split('?')
  const parts = rawPath.split('/').filter(Boolean)
  const params = new URLSearchParams(rawQuery)
  const scopeParam = params.get('scope')
  const scope = isScope(scopeParam) ? scopeParam : undefined

  if (parts[0] === 'analytics') {
    return { section: 'global', page: 'analytics', scope }
  }
  if (parts[0] === 'calendar') {
    return { section: 'global', page: 'calendar', scope }
  }
  if (parts[0] === 'gamecut') {
    const view = GAMECUT_VIEWS.includes(parts[1] as GameCutView)
      ? (parts[1] as GameCutView)
      : 'dashboard'
    const candidateId =
      view === 'vision-review' && parts[2] ? decodeURIComponent(parts[2]) : undefined
    const projectId = params.get('project') || undefined
    const deliverableId = params.get('deliverable') || undefined
    return { section: 'service', service: 'gamecut', view, candidateId, projectId, deliverableId }
  }
  if (parts[0] === 'codeacademy') {
    const view = CODEACADEMY_VIEWS.includes(parts[1] as CodeAcademyView)
      ? (parts[1] as CodeAcademyView)
      : 'dashboard'
    return { section: 'service', service: 'codeacademy', view }
  }

  return { section: 'global', page: 'overview' }
}

export function formatHashRoute(route: RouteState): string {
  if (route.section === 'global') {
    const base = `#/${route.page}`
    if (route.scope && (route.page === 'analytics' || route.page === 'calendar')) {
      return `${base}?scope=${route.scope}`
    }
    return base
  }
  if (route.service === 'gamecut') {
    const base =
      route.view === 'vision-review' && route.candidateId
        ? `#/gamecut/vision-review/${encodeURIComponent(route.candidateId)}`
        : `#/gamecut/${route.view}`
    const query = new URLSearchParams()
    if (route.projectId) query.set('project', route.projectId)
    if (route.deliverableId) query.set('deliverable', route.deliverableId)
    const qs = query.toString()
    return qs ? `${base}?${qs}` : base
  }
  return `#/${route.service}/${route.view}`
}
