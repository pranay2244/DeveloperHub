import type { RouteState } from '../types/domain.ts'
import { getRouteResources, type WorkspaceResource } from '../utils/routeDataRequirements.ts'

export interface ResourceLoaders {
  health: () => Promise<unknown>
  games: () => Promise<boolean>
  recordings: () => Promise<boolean>
  projects: () => Promise<boolean>
  topics: () => Promise<boolean>
  content: () => Promise<boolean>
  calendar: () => Promise<boolean>
  overviewExtras: () => Promise<boolean>
  overviewRuns: () => Promise<boolean>
}

export interface EnsureRouteOptions {
  force?: boolean
  includeHealth?: boolean
}

export interface ResourceCoordinator {
  ensureRoute: (route: RouteState, options?: EnsureRouteOptions) => Promise<void>
  refreshResource: (resource: WorkspaceResource) => Promise<boolean>
  invalidate: (...resources: WorkspaceResource[]) => void
  markLoaded: (resource: WorkspaceResource) => void
  isLoaded: (resource: WorkspaceResource) => boolean
  resetAll: () => void
}

/**
 * Coordinates lazy, route-scoped data loading with in-flight deduplication and
 * explicit cache invalidation so inactive pages are never fetched eagerly.
 */
export function createResourceCoordinator(loaders: ResourceLoaders): ResourceCoordinator {
  const loaded = new Set<WorkspaceResource>()
  const inFlight = new Map<WorkspaceResource, Promise<boolean>>()

  const runResource = (resource: WorkspaceResource, force: boolean): Promise<boolean> => {
    const existing = inFlight.get(resource)
    if (existing) return existing
    if (!force && loaded.has(resource)) return Promise.resolve(true)

    const promise = loaders[resource]()
      .then((ok) => {
        if (ok) {
          loaded.add(resource)
        } else {
          loaded.delete(resource)
        }
        return ok
      })
      .catch(() => {
        loaded.delete(resource)
        return false
      })
      .finally(() => {
        inFlight.delete(resource)
      })

    inFlight.set(resource, promise)
    return promise
  }

  const ensureRoute = async (
    route: RouteState,
    options?: EnsureRouteOptions,
  ): Promise<void> => {
    const force = Boolean(options?.force)
    const includeHealth = Boolean(options?.includeHealth)
    const needed = getRouteResources(route)

    const tasks: Array<Promise<unknown>> = []
    if (includeHealth) {
      tasks.push(loaders.health())
    }

    // Projects enrich each row with game titles, so resolve games before loading projects.
    if (needed.has('games') && needed.has('projects')) {
      tasks.push(
        (async () => {
          await runResource('games', force)
          await runResource('projects', force)
        })(),
      )
    } else if (needed.has('games')) {
      tasks.push(runResource('games', force))
    } else if (needed.has('projects')) {
      tasks.push(runResource('projects', force))
    }

    if (needed.has('recordings')) {
      tasks.push(runResource('recordings', force))
    }
    if (needed.has('topics')) {
      tasks.push(runResource('topics', force))
    }
    if (needed.has('content')) {
      tasks.push(runResource('content', force))
    }

    // Calendar and overview-extras/runs depend on health resolution or content inside App;
    // when force-refreshing Overview (or Calendar), invoke them directly if requested.
    if (force && needed.has('calendar')) {
      tasks.push(runResource('calendar', true))
    }
    if (force && needed.has('overviewExtras')) {
      tasks.push(runResource('overviewExtras', true))
    }

    await Promise.allSettled(tasks)
  }

  return {
    ensureRoute,
    refreshResource: (resource) => runResource(resource, true),
    invalidate: (...resources) => {
      for (const resource of resources) {
        loaded.delete(resource)
      }
    },
    markLoaded: (resource) => {
      loaded.add(resource)
    },
    isLoaded: (resource) => loaded.has(resource),
    resetAll: () => {
      loaded.clear()
      inFlight.clear()
    },
  }
}
