import { useEffect, useState } from 'react'
import { Info } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import {
  BarChart,
  MetricCard,
  Panel,
  ProgressList,
  SegmentedControl,
} from '../components/ui/UiPrimitives'
import {
  analyticsRepository,
  buildCombinedSummary,
  getScopeLabel,
} from '../services/analyticsRepository'
import type { AnalyticsFixturesBundle, ScopeFilter } from '../types/domain'

export function AnalyticsPage({
  scope,
  onScopeChange,
}: {
  scope: ScopeFilter
  onScopeChange: (next: ScopeFilter) => void
}) {
  const [bundle, setBundle] = useState<AnalyticsFixturesBundle | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    analyticsRepository
      .loadBundle()
      .then((data) => {
        if (!cancelled) setBundle(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <div className="page-stack">
        <PageHeader title="Analytics" meta="Could not load analytics data" />
        <div className="inline-notice notice-error">{error}</div>
      </div>
    )
  }

  if (!bundle) {
    return (
      <div className="page-stack">
        <PageHeader title="Analytics" meta="Loading fixture metrics..." />
      </div>
    )
  }

  const combined = buildCombinedSummary(bundle)

  return (
    <div className="page-stack">
      <PageHeader
        title="Analytics"
        meta={`${getScopeLabel(scope)} · ${bundle.gamecut.periodLabel}`}
        actions={
          <SegmentedControl<ScopeFilter>
            ariaLabel="Analytics service scope"
            compact
            value={scope}
            onChange={onScopeChange}
            options={[
              { value: 'all', label: 'All Services' },
              { value: 'gamecut', label: 'GameCut' },
              { value: 'codeacademy', label: 'CodeAcademy' },
            ]}
          />
        }
      />

      {bundle.isIllustrativeFixture ? (
        <div className="inline-notice" role="note">
          <Info size={14} />
          <span>
            Showing illustrative local JSON fixture data for UI development — not live Google API data.
            Replace <code>analyticsRepository.ts</code> when Google / YouTube API integration is ready.
          </span>
        </div>
      ) : null}

      {scope === 'all' ? (
        <>
          <section className="kpi-grid kpi-grid-4">
            <MetricCard
              label="Total published"
              value={combined.totalPublished}
              meta="GameCut + CodeAcademy"
            />
            <MetricCard
              label="In pipeline"
              value={combined.totalInPipeline}
              meta="Processed / produced, not yet published"
            />
            <MetricCard
              label="GameCut processed"
              value={combined.gamecut.videosProcessed}
              meta={`${combined.gamecut.videosPublished} published`}
              accent="gamecut"
            />
            <MetricCard
              label="CodeAcademy content"
              value={combined.codeacademy.contentProduced}
              meta={`${combined.codeacademy.videosPublished} published`}
              accent="codeacademy"
            />
          </section>

          <div className="two-col-grid">
            <Panel title="Publishing frequency" meta="Weekly output (sample)">
              <BarChart
                data={combined.publishingFrequency.map((pt) => ({
                  label: pt.period,
                  primary: pt.gamecut,
                  secondary: pt.codeacademy,
                }))}
                primaryLabel="GameCut"
                secondaryLabel="CodeAcademy"
                primaryTone="gamecut"
                secondaryTone="codeacademy"
              />
            </Panel>
            <Panel title="Publishing days" meta="Distribution by weekday (sample)">
              <BarChart
                data={combined.publishingDays.map((pt) => ({
                  label: pt.day,
                  primary: pt.gamecut,
                  secondary: pt.codeacademy,
                }))}
                primaryLabel="GameCut"
                secondaryLabel="CodeAcademy"
                primaryTone="gamecut"
                secondaryTone="codeacademy"
              />
            </Panel>
          </div>

          <div className="two-col-grid">
            <Panel title="GameCut pipeline progress" meta={`${combined.gamecut.videosPublished} / ${combined.gamecut.videosProcessed} published`}>
              <ProgressList stages={combined.gamecut.pipelineProgress} tone="gamecut" />
            </Panel>
            <Panel title="CodeAcademy pipeline progress" meta={`${combined.codeacademy.videosPublished} published`}>
              <ProgressList stages={combined.codeacademy.pipelineProgress} tone="codeacademy" />
            </Panel>
          </div>
        </>
      ) : null}

      {scope === 'gamecut' ? (
        <>
          <section className="kpi-grid kpi-grid-4">
            <MetricCard
              label="Videos processed"
              value={bundle.gamecut.videosProcessed}
              meta={bundle.gamecut.periodLabel}
              accent="gamecut"
            />
            <MetricCard
              label="Videos edited"
              value={bundle.gamecut.videosEdited}
              meta="Ready for review / publish"
              accent="gamecut"
            />
            <MetricCard
              label="Videos published"
              value={bundle.gamecut.videosPublished}
              meta="Completed releases"
              accent="gamecut"
            />
            <MetricCard
              label="Avg turnaround"
              value={`${bundle.gamecut.avgTurnaroundDays}d`}
              meta="Ingest to publish (sample)"
            />
          </section>

          <div className="two-col-grid">
            <Panel title="Publishing frequency" meta="GameCut weekly cadence (sample)">
              <BarChart
                data={bundle.gamecut.publishingFrequency.map((pt) => ({
                  label: pt.period,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="gamecut"
              />
            </Panel>
            <Panel title="Publishing days" meta="Releases by weekday (sample)">
              <BarChart
                data={bundle.gamecut.publishingDays.map((pt) => ({
                  label: pt.day,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="gamecut"
              />
            </Panel>
          </div>

          <Panel title="Production pipeline progress" meta="GameCut workflow stages (sample)">
            <ProgressList stages={bundle.gamecut.pipelineProgress} tone="gamecut" />
          </Panel>
        </>
      ) : null}

      {scope === 'codeacademy' ? (
        <>
          <section className="kpi-grid kpi-grid-4">
            <MetricCard
              label="Topics created"
              value={bundle.codeacademy.topicsCreated}
              meta={bundle.codeacademy.periodLabel}
              accent="codeacademy"
            />
            <MetricCard
              label="Content produced"
              value={bundle.codeacademy.contentProduced}
              meta="Scripts & recordings"
              accent="codeacademy"
            />
            <MetricCard
              label="Videos published"
              value={bundle.codeacademy.videosPublished}
              meta="Completed releases"
              accent="codeacademy"
            />
            <MetricCard
              label="Avg run duration"
              value={`${bundle.codeacademy.avgRunCompletionDays}d`}
              meta="Start to approval (sample)"
            />
          </section>

          <div className="two-col-grid">
            <Panel title="Publishing frequency" meta="CodeAcademy weekly cadence (sample)">
              <BarChart
                data={bundle.codeacademy.publishingFrequency.map((pt) => ({
                  label: pt.period,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="codeacademy"
              />
            </Panel>
            <Panel title="Publishing days" meta="Releases by weekday (sample)">
              <BarChart
                data={bundle.codeacademy.publishingDays.map((pt) => ({
                  label: pt.day,
                  primary: pt.count,
                }))}
                primaryLabel="Published"
                primaryTone="codeacademy"
              />
            </Panel>
          </div>

          <Panel title="Production pipeline progress" meta="CodeAcademy workflow stages (sample)">
            <ProgressList stages={bundle.codeacademy.pipelineProgress} tone="codeacademy" />
          </Panel>
        </>
      ) : null}
    </div>
  )
}
