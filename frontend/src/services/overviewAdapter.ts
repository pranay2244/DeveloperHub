import type {
  CalendarEvent,
  ContentPiece,
  Project,
  Recording,
  RouteState,
  ServiceId,
  Topic,
  YouTubeAnalyticsBundle,
} from '../types/domain'
import type {
  CandidateView,
  ReviewLifecycleStatus,
  VisionReviewSummary,
} from '../types/visionReview'

export interface OverviewSlice<T> {
  data: T | null
  loading: boolean
  error: string
  updatedAt: string | null
}

export interface CodeAcademyRunSummary {
  totalRuns: number
  statusCounts: Record<string, number>
  checkedContentCount: number
  totalContentCount: number
  failedContentCount: number
  isPartial: boolean
}

export interface GameCutStats {
  totalRecordings: number
  hdrCount: number
  availableCount: number
  verifiedCount: number
  missingOrOfflineCount: number
  totalProjects: number
  projectStatusCounts: Record<string, number>
  totalDeliverables: number
  publishedDeliverables: number
}

export interface VisionReviewStats {
  totalCandidates: number
  candidateStatusCounts: Record<string, number>
  pendingCandidates: number
  mediaRootsConfigured: number
  totalReviews: number
  reviewsTruncated: boolean
  reviewLifecycleCounts: Record<string, number>
  activeReviewsCount: number
  pendingEditsTotal: number
  aiActiveReviews: number
  pendingReviews: VisionReviewSummary[]
  pendingCandidateItems: CandidateView[]
}

export interface CodeAcademyStats {
  totalTopics: number
  activeTopics: number
  totalContent: number
  contentStatusCounts: Record<string, number>
  inProductionCount: number
  publishedCount: number
  runSummary: CodeAcademyRunSummary | null
}

export interface OverviewActivityItem {
  id: string
  service: ServiceId
  kind: 'recording' | 'project' | 'review' | 'candidate' | 'content' | 'topic'
  label: string
  meta: string
  timestamp: string | null
  route: RouteState
}

export interface YouTubeSummaryStats {
  configured: boolean
  cacheStatus: YouTubeAnalyticsBundle['cache_status']
  isStale: boolean
  periodDays: number
  lastFetchedAt: string | null
  missingPrerequisites: string[]
  channelCount: number
  channelsWithMetrics: number
  totalViews: number | null
  totalWatchTimeMinutes: number | null
  totalNetSubscribers: number | null
  errorCode: string | null
  errorMessage: string | null
}

function increment(map: Record<string, number>, key: string | undefined | null): void {
  const normalized = (key ?? '').trim() || 'unknown'
  map[normalized] = (map[normalized] ?? 0) + 1
}

export function computeGameCutStats(
  recordings: Recording[] | null,
  projects: Project[] | null,
): GameCutStats | null {
  if (recordings === null && projects === null) return null
  const recs = recordings ?? []
  const projs = projects ?? []

  let hdrCount = 0
  let availableCount = 0
  let verifiedCount = 0
  let missingOrOfflineCount = 0
  for (const rec of recs) {
    if (rec.hdr?.type) hdrCount += 1
    if (rec.availability === 'available') availableCount += 1
    if (rec.availability === 'missing' || rec.availability === 'offline') {
      missingOrOfflineCount += 1
    }
    if (rec.file_verified) verifiedCount += 1
  }

  const projectStatusCounts: Record<string, number> = {}
  let totalDeliverables = 0
  let publishedDeliverables = 0
  for (const proj of projs) {
    increment(projectStatusCounts, proj.status ?? 'unknown')
    const deliverables = proj.deliverables ?? []
    totalDeliverables += deliverables.length
    publishedDeliverables += deliverables.filter((d) => d.lifecycle === 'published').length
  }

  return {
    totalRecordings: recs.length,
    hdrCount,
    availableCount,
    verifiedCount,
    missingOrOfflineCount,
    totalProjects: projs.length,
    projectStatusCounts,
    totalDeliverables,
    publishedDeliverables,
  }
}

const ACTIVE_REVIEW_LIFECYCLES: ReadonlySet<ReviewLifecycleStatus> = new Set([
  'draft',
  'queued_for_ai',
  'manual_review',
  'in_review',
])

export function computeVisionReviewStats(
  stateData: {
    candidates: CandidateView[]
    status_counts: Record<string, number>
    total_candidates: number
    media_roots_configured: number
  } | null,
  reviewsData: { items: VisionReviewSummary[]; total: number } | null,
): VisionReviewStats | null {
  if (stateData === null && reviewsData === null) return null

  const candidateStatusCounts: Record<string, number> = {}
  if (stateData) {
    for (const [k, v] of Object.entries(stateData.status_counts ?? {})) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        candidateStatusCounts[k] = v
      }
    }
  }
  const pendingCandidates =
    (candidateStatusCounts.pending ?? 0) +
    (candidateStatusCounts.in_review ?? 0) +
    (candidateStatusCounts.needs_revision ?? 0)

  const pendingCandidateItems = stateData
    ? stateData.candidates
        .filter(
          (cand) =>
            cand.review_status === 'pending' ||
            cand.review_status === 'in_review' ||
            cand.review_status === 'needs_revision',
        )
        .slice(0, 5)
    : []

  const reviewLifecycleCounts: Record<string, number> = {}
  let activeReviewsCount = 0
  let pendingEditsTotal = 0
  let aiActiveReviews = 0
  const reviewItems = reviewsData?.items ?? []

  for (const review of reviewItems) {
    increment(reviewLifecycleCounts, review.lifecycle_status)
    if (ACTIVE_REVIEW_LIFECYCLES.has(review.lifecycle_status)) {
      activeReviewsCount += 1
    }
    pendingEditsTotal += Math.max(0, review.pending_edit_count ?? 0)
    if (review.ai_analysis_status === 'queued' || review.ai_analysis_status === 'running') {
      aiActiveReviews += 1
    }
  }

  const pendingReviews = reviewItems
    .filter(
      (review) =>
        ACTIVE_REVIEW_LIFECYCLES.has(review.lifecycle_status) || review.pending_edit_count > 0,
    )
    .slice()
    .sort((a, b) => (b.pending_edit_count ?? 0) - (a.pending_edit_count ?? 0) || b.updated_at.localeCompare(a.updated_at))
    .slice(0, 5)

  return {
    totalCandidates: stateData?.total_candidates ?? 0,
    candidateStatusCounts,
    pendingCandidates,
    mediaRootsConfigured: stateData?.media_roots_configured ?? 0,
    totalReviews: reviewsData?.total ?? 0,
    reviewsTruncated: Boolean(reviewsData && reviewsData.total > reviewsData.items.length),
    reviewLifecycleCounts,
    activeReviewsCount,
    pendingEditsTotal,
    aiActiveReviews,
    pendingReviews,
    pendingCandidateItems,
  }
}

export function computeCodeAcademyStats(
  topics: Topic[] | null,
  content: ContentPiece[] | null,
  runSummary: CodeAcademyRunSummary | null,
): CodeAcademyStats | null {
  if (topics === null && content === null && runSummary === null) return null
  const topicList = topics ?? []
  const contentList = content ?? []

  const contentStatusCounts: Record<string, number> = {}
  for (const piece of contentList) {
    increment(contentStatusCounts, piece.status)
  }

  return {
    totalTopics: topicList.length,
    activeTopics: topicList.filter((t) => t.status === 'active').length,
    totalContent: contentList.length,
    contentStatusCounts,
    inProductionCount: contentStatusCounts.in_production ?? 0,
    publishedCount: contentStatusCounts.published ?? 0,
    runSummary,
  }
}

function sumNullableMetric(values: Array<number | null | undefined>): number | null {
  let hasValue = false
  let total = 0
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      hasValue = true
      total += value
    }
  }
  return hasValue ? total : null
}

export function computeYouTubeSummary(bundle: YouTubeAnalyticsBundle | null): YouTubeSummaryStats | null {
  if (!bundle) return null
  const channels = bundle.channels ?? []
  const channelsWithMetrics = channels.filter((ch) => ch.metrics !== null).length
  return {
    configured: bundle.configured,
    cacheStatus: bundle.cache_status,
    isStale: bundle.is_stale,
    periodDays: bundle.period_days,
    lastFetchedAt: bundle.last_fetched_at,
    missingPrerequisites: bundle.missing_prerequisites ?? [],
    channelCount: channels.length,
    channelsWithMetrics,
    totalViews: sumNullableMetric(channels.map((ch) => ch.metrics?.views)),
    totalWatchTimeMinutes: sumNullableMetric(channels.map((ch) => ch.metrics?.watch_time_minutes)),
    totalNetSubscribers: sumNullableMetric(channels.map((ch) => ch.metrics?.net_subscribers)),
    errorCode: bundle.error_code,
    errorMessage: bundle.error_message,
  }
}

export function buildOverviewActivity(input: {
  recordings: Recording[] | null
  projects: Project[] | null
  reviews: VisionReviewSummary[] | null
  candidates: CandidateView[] | null
  content: ContentPiece[] | null
  topics: Topic[] | null
  limit?: number
}): OverviewActivityItem[] {
  const limit = input.limit ?? 8
  const items: OverviewActivityItem[] = []

  for (const review of input.reviews ?? []) {
    items.push({
      id: `gc-rev-${review.id}`,
      service: 'gamecut',
      kind: 'review',
      label: review.name,
      meta: `Review · ${review.lifecycle_status.replace(/_/g, ' ')}${review.pending_edit_count > 0 ? ` · ${review.pending_edit_count} pending edit${review.pending_edit_count === 1 ? '' : 's'}` : ''}`,
      timestamp: review.updated_at ?? review.created_at ?? null,
      route: {
        section: 'service',
        service: 'gamecut',
        view: 'vision-review',
        reviewId: String(review.id),
      },
    })
  }

  for (const cand of input.candidates ?? []) {
    items.push({
      id: `gc-cand-${cand.candidate_key}`,
      service: 'gamecut',
      kind: 'candidate',
      label: cand.title,
      meta: `Candidate · ${cand.review_status.replace(/_/g, ' ')}`,
      timestamp: cand.updated_at ?? cand.created_at ?? null,
      route: {
        section: 'service',
        service: 'gamecut',
        view: 'vision-review',
        candidateId: cand.candidate_key,
      },
    })
  }

  for (const proj of input.projects ?? []) {
    items.push({
      id: `gc-proj-${proj.id}`,
      service: 'gamecut',
      kind: 'project',
      label: proj.name,
      meta: `Project · ${(proj.status ?? 'active').replace(/_/g, ' ')}`,
      timestamp: proj.updated_at ?? proj.created_at ?? null,
      route: {
        section: 'service',
        service: 'gamecut',
        view: 'projects',
        projectId: String(proj.id),
      },
    })
  }

  for (const rec of input.recordings ?? []) {
    items.push({
      id: `gc-rec-${rec.id}`,
      service: 'gamecut',
      kind: 'recording',
      label: rec.filename,
      meta: `${rec.video?.height ? `${rec.video.height}p` : 'Recording'} · ${rec.hdr?.type || 'SDR'}${rec.availability ? ` · ${rec.availability.replace(/_/g, ' ')}` : ''}`,
      timestamp: rec.updated_at ?? rec.ingested_at ?? rec.created_at ?? null,
      route: { section: 'service', service: 'gamecut', view: 'recordings' },
    })
  }

  for (const piece of input.content ?? []) {
    items.push({
      id: `ca-content-${piece.id}`,
      service: 'codeacademy',
      kind: 'content',
      label: piece.title,
      meta: `${piece.content_type.replace(/_/g, ' ')} · ${piece.status.replace(/_/g, ' ')}`,
      timestamp: piece.updated_at ?? piece.created_at ?? null,
      route: { section: 'service', service: 'codeacademy', view: 'content' },
    })
  }

  for (const topic of input.topics ?? []) {
    items.push({
      id: `ca-topic-${topic.id}`,
      service: 'codeacademy',
      kind: 'topic',
      label: topic.title,
      meta: `Topic · ${topic.status.replace(/_/g, ' ')}`,
      timestamp: topic.updated_at ?? topic.created_at ?? null,
      route: { section: 'service', service: 'codeacademy', view: 'topics' },
    })
  }

  items.sort((a, b) => {
    const aMs = a.timestamp ? new Date(a.timestamp).getTime() : 0
    const bMs = b.timestamp ? new Date(b.timestamp).getTime() : 0
    const safeA = Number.isNaN(aMs) ? 0 : aMs
    const safeB = Number.isNaN(bMs) ? 0 : bMs
    if (safeB !== safeA) return safeB - safeA
    return a.label.localeCompare(b.label)
  })

  return items.slice(0, limit)
}

export function getLatestTimestamp(timestamps: Array<string | null | undefined>): string | null {
  let latestMs = 0
  let latestIso: string | null = null
  for (const ts of timestamps) {
    if (!ts) continue
    const ms = new Date(ts).getTime()
    if (!Number.isNaN(ms) && ms > latestMs) {
      latestMs = ms
      latestIso = ts
    }
  }
  return latestIso
}

export function formatCalendarScope(event: CalendarEvent): string {
  if (event.service === 'gamecut') return 'GameCut'
  if (event.service === 'codeacademy') return 'CodeAcademy'
  return 'DeveloperHub'
}
