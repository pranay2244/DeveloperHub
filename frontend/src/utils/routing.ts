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

export function parseHashRoute(hash: string): RouteState {
  const cleaned = hash.replace(/^#\/?/, '')
  const [rawPath = '', rawQuery = ''] = cleaned.split('?')
  const parts = rawPath.split('/').filter(Boolean)
  const params = new URLSearchParams(rawQuery)
  const scopeParam = params.get('scope')
  const scope = isScope(scopeParam) ? scopeParam : undefined

  if (parts[0] === 'pipeline') {
    const runId =
      parts[1] === 'runs' && parts[2] ? decodeURIComponent(parts[2]) : undefined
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
    const reviewId = isReviewRoute ? decodeURIComponent(parts[3]) : undefined
    const candidateId =
      view === 'vision-review' && !isReviewRoute && parts[2] && parts[2] !== 'reviews'
        ? decodeURIComponent(parts[2])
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

export function formatHashRoute(route: RouteState): string {
  if (route.section === 'global') {
    if (route.page === 'pipeline' && route.runId) {
      return `#/pipeline/runs/${encodeURIComponent(route.runId)}`
    }
    const base = `#/${route.page}`
    if (route.scope && (route.page === 'analytics' || route.page === 'calendar')) {
      return `${base}?scope=${route.scope}`
    }
    return base
  }
  if (route.service === 'gamecut') {
    let base = `#/gamecut/${route.view}`
    if (route.view === 'vision-review' && route.reviewId) {
      base = `#/gamecut/vision-review/reviews/${encodeURIComponent(route.reviewId)}`
    } else if (route.view === 'vision-review' && route.candidateId) {
      base = `#/gamecut/vision-review/${encodeURIComponent(route.candidateId)}`
    }
    const query = new URLSearchParams()
    if (route.projectId) query.set('project', route.projectId)
    if (route.deliverableId) query.set('deliverable', route.deliverableId)
    const qs = query.toString()
    return qs ? `${base}?${qs}` : base
  }
  return `#/${route.service}/${route.view}`
}
