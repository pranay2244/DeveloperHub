import fixtureData from '../data/analyticsFixtures.json'
import type {
  AnalyticsFixturesBundle,
  CodeAcademyAnalytics,
  GameCutAnalytics,
  ScopeFilter,
} from '../types/domain'

export interface CombinedAnalyticsSummary {
  periodLabel: string
  totalPublished: number
  totalInPipeline: number
  publishingFrequency: Array<{ period: string; gamecut: number; codeacademy: number; total: number }>
  publishingDays: Array<{ day: string; gamecut: number; codeacademy: number; total: number }>
  gamecut: GameCutAnalytics
  codeacademy: CodeAcademyAnalytics
}

export interface AnalyticsRepository {
  /**
   * Loads analytics data for the requested scope.
   *
   * TODO(google-api): Replace local JSON fixture reads with a server-side proxy
   * calling Google / YouTube Analytics APIs (keeping OAuth tokens and secrets
   * outside the browser bundle). When live data is connected, set
   * `isIllustrativeFixture` to `false` and populate `sourceNote` with the real
   * sync timestamp and channel scope.
   */
  loadBundle(): Promise<AnalyticsFixturesBundle>
}

export function buildCombinedSummary(bundle: AnalyticsFixturesBundle): CombinedAnalyticsSummary {
  const { gamecut, codeacademy } = bundle
  const frequencyByPeriod = new Map<string, { gamecut: number; codeacademy: number }>()
  for (const pt of gamecut.publishingFrequency) {
    const existing = frequencyByPeriod.get(pt.period) ?? { gamecut: 0, codeacademy: 0 }
    existing.gamecut += pt.count
    frequencyByPeriod.set(pt.period, existing)
  }
  for (const pt of codeacademy.publishingFrequency) {
    const existing = frequencyByPeriod.get(pt.period) ?? { gamecut: 0, codeacademy: 0 }
    existing.codeacademy += pt.count
    frequencyByPeriod.set(pt.period, existing)
  }

  const daysOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  const dayMap = new Map<string, { gamecut: number; codeacademy: number }>()
  for (const day of daysOrder) dayMap.set(day, { gamecut: 0, codeacademy: 0 })
  for (const pt of gamecut.publishingDays) {
    const entry = dayMap.get(pt.day) ?? { gamecut: 0, codeacademy: 0 }
    entry.gamecut += pt.count
    dayMap.set(pt.day, entry)
  }
  for (const pt of codeacademy.publishingDays) {
    const entry = dayMap.get(pt.day) ?? { gamecut: 0, codeacademy: 0 }
    entry.codeacademy += pt.count
    dayMap.set(pt.day, entry)
  }

  const gcInProgress = Math.max(0, gamecut.videosProcessed - gamecut.videosPublished)
  const caInProgress = Math.max(0, codeacademy.contentProduced - codeacademy.videosPublished)

  return {
    periodLabel: gamecut.periodLabel,
    totalPublished: gamecut.videosPublished + codeacademy.videosPublished,
    totalInPipeline: gcInProgress + caInProgress,
    publishingFrequency: Array.from(frequencyByPeriod.entries()).map(([period, values]) => ({
      period,
      gamecut: values.gamecut,
      codeacademy: values.codeacademy,
      total: values.gamecut + values.codeacademy,
    })),
    publishingDays: daysOrder.map((day) => {
      const values = dayMap.get(day) ?? { gamecut: 0, codeacademy: 0 }
      return {
        day,
        gamecut: values.gamecut,
        codeacademy: values.codeacademy,
        total: values.gamecut + values.codeacademy,
      }
    }),
    gamecut,
    codeacademy,
  }
}

export function getScopeLabel(scope: ScopeFilter): string {
  if (scope === 'gamecut') return 'GameCut'
  if (scope === 'codeacademy') return 'CodeAcademy'
  return 'All Services'
}

// Default fixture-backed repository. Swap this single export when wiring real APIs.
// TODO(google-api): Add createGoogleAnalyticsRepository() behind /api/analytics proxy route.
export const analyticsRepository: AnalyticsRepository = {
  async loadBundle(): Promise<AnalyticsFixturesBundle> {
    return fixtureData as AnalyticsFixturesBundle
  },
}
