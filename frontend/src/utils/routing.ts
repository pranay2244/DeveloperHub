import type { CodeAcademyView, GameCutView, RouteState, ScopeFilter } from '../types/domain'

const GAMECUT_VIEWS: readonly GameCutView[] = [
  'dashboard',
  'games',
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

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export function parseRoute(pathname: string, search = ''): RouteState {
  const [rawPathOnly = '', embeddedQuery = ''] = pathname.split('?', 2)
  const cleanedPath = rawPathOnly.replace(/^\/+|\/+$/g, '')
  const parts = cleanedPath.split('/').filter(Boolean)
  const effectiveQuery = search ? search.replace(/^\?/, '') : embeddedQuery
  const params = new URLSearchParams(effectiveQuery)
  const scopeParam = params.get('scope')
  const scope = isScope(scopeParam) ? scopeParam : undefined

  if (parts[0] === 'pipeline') {
    const runId =
      parts[1] === 'runs' && parts[2] ? safeDecode(parts[2]) : undefined
    return runId
      ? { section: 'global', page: 'pipeline', runId }
      : { section: 'global', page: 'pipeline' }
  }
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
    const isReviewRoute = view === 'vision-review' && parts[2] === 'reviews' && Boolean(parts[3])
    const reviewId = isReviewRoute ? safeDecode(parts[3]) : undefined
    const candidateId =
      view === 'vision-review' && !isReviewRoute && parts[2] && parts[2] !== 'reviews'
        ? safeDecode(parts[2])
        : undefined
    const projectId = params.get('project') || undefined
    const deliverableId = params.get('deliverable') || undefined
    return {
      section: 'service',
      service: 'gamecut',
      view,
      reviewId,
      candidateId,
      projectId,
      deliverableId,
    }
  }
  if (parts[0] === 'codeacademy') {
    const view = CODEACADEMY_VIEWS.includes(parts[1] as CodeAcademyView)
      ? (parts[1] as CodeAcademyView)
      : 'dashboard'
    return { section: 'service', service: 'codeacademy', view }
  }

  return { section: 'global', page: 'overview' }
}

export function formatRoute(route: RouteState): string {
  if (route.section === 'global') {
    if (route.page === 'pipeline' && route.runId) {
      return `/pipeline/runs/${encodeURIComponent(route.runId)}`
    }
    const base = `/${route.page}`
    if (route.scope && (route.page === 'analytics' || route.page === 'calendar')) {
      return `${base}?scope=${encodeURIComponent(route.scope)}`
    }
    return base
  }
  if (route.service === 'gamecut') {
    let base = `/gamecut/${route.view}`
    if (route.view === 'vision-review' && route.reviewId) {
      base = `/gamecut/vision-review/reviews/${encodeURIComponent(route.reviewId)}`
    } else if (route.view === 'vision-review' && route.candidateId) {
      base = `/gamecut/vision-review/${encodeURIComponent(route.candidateId)}`
    }
    const query = new URLSearchParams()
    if (route.projectId) query.set('project', route.projectId)
    if (route.deliverableId) query.set('deliverable', route.deliverableId)
    const qs = query.toString()
    return qs ? `${base}?${qs}` : base
  }
  return `/${route.service}/${route.view}`
}

export function legacyHashToCleanPath(hash: string): string | null {
  if (!hash || !hash.startsWith('#/')) return null
  const stripped = hash.slice(1)
  return formatRoute(parseRoute(stripped))
}

export function resolveInitialLocation(
  pathname: string,
  search: string,
  hash: string,
): { route: RouteState; replacePath: string | null } {
  const migratedPath = legacyHashToCleanPath(hash)
  if (migratedPath) {
    return {
      route: parseRoute(migratedPath),
      replacePath: migratedPath,
    }
  }
  return {
    route: parseRoute(pathname, search),
    replacePath: null,
  }
}
