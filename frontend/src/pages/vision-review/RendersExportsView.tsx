import { useState } from 'react'
import { Download, Play, RotateCcw, Video } from 'lucide-react'
import { PageHeader } from '../../components/layout/PageHeader'
import { EmptyState, Panel } from '../../components/ui/UiPrimitives'
import { LIFECYCLE_LABELS, formatBytes } from '../../services/productionApi'
import type { RenderJob, ReviewDeliverable, ReviewProject } from '../../types/production'

export function RendersExportsView({
  projects,
  renders,
  isMockMode,
  pendingBackend,
  onTriggerRender,
  onRetryRender,
}: {
  projects: ReviewProject[]
  renders: RenderJob[]
  isMockMode: boolean
  pendingBackend: boolean
  onTriggerRender: (input: {
    project_id: string
    deliverable_id: string
    simulate_failure?: boolean
  }) => Promise<void>
  onRetryRender: (renderId: string) => Promise<void>
}) {
  const [simulateFail, setSimulateFail] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [exportNotice, setExportNotice] = useState('')

  const renderableDeliverables: Array<{ project: ReviewProject; deliverable: ReviewDeliverable }> = []
  for (const project of projects) {
    for (const deliverable of project.deliverables) {
      if (
        deliverable.review_done &&
        (deliverable.lifecycle === 'done' || deliverable.lifecycle === 'rendered')
      ) {
        renderableDeliverables.push({ project, deliverable })
      }
    }
  }

  const completedOutputs = renders.filter((job) => job.status === 'completed')

  return (
    <div className="page-stack">
      <PageHeader
        title="Renders & Exports"
        meta={
          pendingBackend
            ? 'Pending GameCut backend render endpoints'
            : `${renders.length} jobs · ${completedOutputs.length} generated outputs${isMockMode ? ' · Mock mode' : ''}`
        }
      />

      {pendingBackend ? (
        <div className="inline-notice" role="status">
          <span>
            Render job endpoints (<code>GET/POST /api/renders</code>) are not yet implemented on the
            connected GameCut backend. No mock data is substituted in real mode. Approved edit-plan
            JSON files can still be downloaded from Vision Review.
          </span>
        </div>
      ) : null}

      {exportNotice ? (
        <div className="inline-notice" role="status">
          <span>{exportNotice}</span>
        </div>
      ) : null}

      <Panel
        title="Approved plans ready to render"
        meta={`${renderableDeliverables.length} waiting`}
        action={
          isMockMode ? (
            <label className="gc-checkbox-inline">
              <input
                type="checkbox"
                checked={simulateFail}
                onChange={(event) => setSimulateFail(event.target.checked)}
              />
              <span>Simulate failure</span>
            </label>
          ) : undefined
        }
        flush
      >
        {renderableDeliverables.length ? (
          <div className="list-table">
            {renderableDeliverables.map(({ project, deliverable }) => {
              const key = `${project.id}:${deliverable.id}`
              return (
                <div key={deliverable.id} className="list-row">
                  <div className="list-row-main">
                    <div className="gc-history-title-row">
                      <span
                        className={`gc-format-tag${deliverable.type === 'short' ? ' is-short' : ''}`}
                      >
                        {deliverable.type === 'short' ? '9:16 Short' : '16:9 Full'}
                      </span>
                      <span className="list-row-title">{deliverable.title}</span>
                    </div>
                    <span className="list-row-meta tabular">
                      {project.title} · Rev {deliverable.active_revision_number} ·{' '}
                      {LIFECYCLE_LABELS[deliverable.lifecycle]}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={pendingBackend || busyKey === key}
                    onClick={async () => {
                      setBusyKey(key)
                      try {
                        await onTriggerRender({
                          project_id: project.id,
                          deliverable_id: deliverable.id,
                          simulate_failure: simulateFail,
                        })
                      } finally {
                        setBusyKey(null)
                      }
                    }}
                  >
                    <Play size={12} /> {busyKey === key ? 'Rendering...' : 'Render video'}
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <EmptyState
            title="No approved deliverables waiting for render"
            description="Mark a deliverable Done (with an approved edit plan) inside Vision Review to queue it for rendering."
          />
        )}
      </Panel>

      <Panel title="Render jobs" meta={`${renders.length} total`} flush>
        {renders.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Deliverable</th>
                  <th>Format</th>
                  <th>Rev</th>
                  <th>Status</th>
                  <th className="num">Progress</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {renders.map((job) => (
                  <tr key={job.id}>
                    <td className="tabular">{job.id}</td>
                    <td className="cell-strong">
                      {job.deliverable_title}
                      {job.error_message ? (
                        <div className="gc-table-error">{job.error_message}</div>
                      ) : null}
                    </td>
                    <td>{job.deliverable_type === 'short' ? '9:16 Short' : '16:9 Full'}</td>
                    <td className="tabular">Rev {job.revision_number}</td>
                    <td>
                      <span
                        className={`gc-lifecycle gc-lc-${
                          job.status === 'completed'
                            ? 'ok'
                            : job.status === 'failed'
                              ? 'danger'
                              : 'info'
                        }`}
                      >
                        {job.status}
                      </span>
                    </td>
                    <td className="num tabular">{job.progress_pct}%</td>
                    <td>
                      {job.status === 'failed' ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={pendingBackend || busyKey === job.id}
                          onClick={async () => {
                            setBusyKey(job.id)
                            try {
                              await onRetryRender(job.id)
                            } finally {
                              setBusyKey(null)
                            }
                          }}
                        >
                          <RotateCcw size={12} /> Retry
                        </button>
                      ) : job.status === 'completed' ? (
                        <span className="vr-status-text vr-status-verified">Ready</span>
                      ) : (
                        <span className="vr-status-text">Running</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No render jobs yet"
            description="Completed and failed render jobs will appear here without affecting saved review history."
          />
        )}
      </Panel>

      <Panel title="Generated outputs & exports" meta={`${completedOutputs.length} files`} flush>
        {completedOutputs.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Output file</th>
                  <th>Deliverable</th>
                  <th>Resolution</th>
                  <th className="num">Duration</th>
                  <th className="num">Size</th>
                  <th>Export</th>
                </tr>
              </thead>
              <tbody>
                {completedOutputs.map((job) => (
                  <tr key={`${job.id}-out`}>
                    <td className="cell-strong">
                      <Video size={13} className="inline-icon" /> {job.output_filename || '—'}
                    </td>
                    <td>{job.deliverable_title}</td>
                    <td className="tabular">{job.output_resolution || '—'}</td>
                    <td className="num tabular">
                      {job.output_duration_seconds
                        ? `${Math.round(job.output_duration_seconds)}s`
                        : '—'}
                    </td>
                    <td className="num tabular">{formatBytes(job.output_size_bytes)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() =>
                          setExportNotice(
                            isMockMode
                              ? `Mock export noted for ${job.output_filename}. Real file export requires the GameCut backend export endpoint.`
                              : `Export endpoint is not yet connected on GameCut.`,
                          )
                        }
                      >
                        <Download size={12} /> Export
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="No generated outputs available"
            description="Successfully rendered videos appear here for browsing and final export."
          />
        )}
      </Panel>
    </div>
  )
}
