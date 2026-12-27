import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, RotateCcw, Search } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { CustomSelect } from '../../components/ui/SelectControls'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import { LIFECYCLE_LABELS, getLifecycleTone, formatBytes } from '../../services/productionApi'
import type { Recording } from '../../types/domain'
import type { RenderJob, ReviewDeliverable, ReviewProject } from '../../types/production'

export function ReviewHistoryView({
  projects,
  recordings,
  renders,
  isMockMode,
  pendingBackend,
  onReopenDeliverable,
  onOpenDeliverable,
}: {
  projects: ReviewProject[]
  recordings: Recording[]
  renders: RenderJob[]
  isMockMode: boolean
  pendingBackend: boolean
  onReopenDeliverable: (projectId: string, deliverableId: string) => Promise<void>
  onOpenDeliverable: (project: ReviewProject, deliverable: ReviewDeliverable) => void
}) {
  const [search, setSearch] = useState('')
  const [lifecycleFilter, setLifecycleFilter] = useState('all')
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})
  const [reopeningId, setReopeningId] = useState<string | null>(null)

  const recordingMap = useMemo(() => {
    const map = new Map<number, Recording>()
    for (const r of recordings) map.set(r.id, r)
    return map
  }, [recordings])

  const renderById = useMemo(() => {
    const map = new Map<string, RenderJob>()
    for (const job of renders) map.set(job.id, job)
    return map
  }, [renders])

  const entries = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows: Array<{ project: ReviewProject; deliverable: ReviewDeliverable }> = []
    for (const project of projects) {
      for (const deliverable of project.deliverables) {
        if (lifecycleFilter !== 'all' && deliverable.lifecycle !== lifecycleFilter) continue
        if (q) {
          const recNames = deliverable.source_recording_ids
            .map((id) => recordingMap.get(id)?.filename ?? '')
            .join(' ')
          const haystack = `${project.title} ${deliverable.title} ${deliverable.type} ${recNames}`.toLowerCase()
          if (!haystack.includes(q)) continue
        }
        rows.push({ project, deliverable })
      }
    }
    return rows
  }, [projects, lifecycleFilter, search, recordingMap])

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  return (
    <div className="page-stack">
      <PageHeader
        title="Review History"
        meta={
          pendingBackend
            ? 'Pending GameCut backend endpoints for review history and revisions'
            : `${entries.length} deliverable records${isMockMode ? ' · Mock mode' : ''} · Historical approved plans are preserved on re-review`
        }
      />

      {pendingBackend ? (
        <div className="inline-notice" role="status">
          <span>
            Review Projects and history endpoints (<code>/api/review-projects</code>) are not yet
            implemented on the connected GameCut backend. No mock data is substituted in real mode.
            See <code>docs/gamecut-production-workflow.md</code>.
          </span>
        </div>
      ) : null}

      <div className="toolbar-row">
        <div className="toolbar-left">
          <label className="search-input">
            <Search size={14} />
            <input
              placeholder="Search projects, deliverables, or recordings"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="filter-control">
          <CustomSelect
            id="history-lifecycle-filter"
            ariaLabel="Filter history by lifecycle status"
            compact
            prefixLabel="Status:"
            value={lifecycleFilter}
            onChange={setLifecycleFilter}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'planned', label: 'Planned' },
              { value: 'in_review', label: 'In Review' },
              { value: 'done', label: 'Done' },
              { value: 'rendering', label: 'Rendering' },
              { value: 'ready_to_upload', label: 'Ready to Upload' },
              { value: 'scheduled', label: 'Scheduled' },
              { value: 'published', label: 'Published' },
            ]}
          />
        </div>
      </div>

      {entries.length ? (
        <div className="gc-history-list">
          {entries.map(({ project, deliverable }) => {
            const expanded = Boolean(expandedIds[deliverable.id])
            const latestRender = deliverable.latest_render_id
              ? renderById.get(deliverable.latest_render_id)
              : undefined
            const sourceNames = deliverable.source_recording_ids
              .map((id) => recordingMap.get(id)?.filename ?? `Recording #${id}`)
              .join(', ')
            const tone = getLifecycleTone(deliverable.lifecycle)

            return (
              <Panel key={deliverable.id} flush>
                <div className="gc-history-head">
                  <button
                    type="button"
                    className="gc-history-toggle"
                    onClick={() => toggleExpand(deliverable.id)}
                  >
                    {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <div className="gc-history-title-wrap">
                      <div className="gc-history-title-row">
                        <span
                          className={`gc-format-tag${deliverable.type === 'short' ? ' is-short' : ''}`}
                        >
                          {deliverable.type === 'short' ? '9:16 Short' : '16:9 Full'}
                        </span>
                        <strong>{deliverable.title}</strong>
                      </div>
                      <span className="list-row-meta tabular">
                        {project.title} · {sourceNames || 'No recordings'} · Rev{' '}
                        {deliverable.active_revision_number} · {deliverable.revisions.length} saved{' '}
                        {deliverable.revisions.length === 1 ? 'plan' : 'plans'}
                      </span>
                    </div>
                  </button>

                  <div className="gc-history-meta-right">
                    <span className={`gc-lifecycle gc-lc-${tone}`}>
                      {LIFECYCLE_LABELS[deliverable.lifecycle]}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onOpenDeliverable(project, deliverable)}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={reopeningId === deliverable.id}
                      onClick={async () => {
                        setReopeningId(deliverable.id)
                        try {
                          await onReopenDeliverable(project.id, deliverable.id)
                        } finally {
                          setReopeningId(null)
                        }
                      }}
                    >
                      <RotateCcw size={12} /> Re-review
                    </button>
                  </div>
                </div>

                {expanded ? (
                  <div className="gc-history-body">
                    <div className="gc-history-facts">
                      <div>
                        <span className="vr-subtle-label">Last reviewed</span>
                        <p className="tabular">
                          {deliverable.last_reviewed_at
                            ? new Date(deliverable.last_reviewed_at).toLocaleString()
                            : 'Not reviewed yet'}
                        </p>
                      </div>
                      <div>
                        <span className="vr-subtle-label">Render output</span>
                        <p className="tabular">
                          {latestRender
                            ? latestRender.status === 'completed'
                              ? `${latestRender.output_filename} (${latestRender.output_resolution || '—'}, ${formatBytes(latestRender.output_size_bytes)})`
                              : `${latestRender.status}: ${latestRender.error_message || 'In progress'}`
                            : 'No render job yet'}
                        </p>
                      </div>
                      <div>
                        <span className="vr-subtle-label">Publishing</span>
                        <p className="tabular">
                          {deliverable.publishing
                            ? `${deliverable.lifecycle === 'published' ? 'Published' : 'Scheduled'} (${deliverable.publishing.visibility})${deliverable.publishing.scheduled_date ? ` · ${deliverable.publishing.scheduled_date}${deliverable.publishing.scheduled_time ? ` ${deliverable.publishing.scheduled_time}` : ''}` : ''}`
                            : 'Not scheduled'}
                        </p>
                      </div>
                    </div>

                    <div className="gc-revisions-wrap">
                      <span className="vr-subtle-label">Edit-plan revision history</span>
                      {deliverable.revisions.length ? (
                        deliverable.revisions
                          .slice()
                          .reverse()
                          .map((rev) => (
                            <details key={rev.revision_id} className="vr-meta-disclosure">
                              <summary className="tabular">
                                Rev {rev.revision_number} · {rev.status} ·{' '}
                                {new Date(rev.created_at).toLocaleString()} · {rev.summary_note}
                              </summary>
                              <div className="vr-disclosure-body">
                                <pre className="vr-json-preview">
                                  {JSON.stringify(rev.plan, null, 2)}
                                </pre>
                              </div>
                            </details>
                          ))
                      ) : (
                        <p className="vr-note">
                          No saved edit-plan revisions yet. Approve a plan inside Vision Review to
                          record Revision {deliverable.active_revision_number}.
                        </p>
                      )}
                    </div>
                  </div>
                ) : null}
              </Panel>
            )
          })}
        </div>
      ) : (
        <Panel>
          <EmptyState
            title="No review history records"
            description="Completed reviews, saved edit-plan revisions, renders, and scheduled deliverables remain accessible here."
          />
        </Panel>
      )}
    </div>
  )
}
