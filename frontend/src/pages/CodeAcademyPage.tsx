import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect } from '../components/ui/SelectControls'
import { EmptyState, MetricCard, Panel } from '../components/ui/UiPrimitives'
import {
  getAvailableStageActions,
  getIncompletePrerequisites,
} from '../services/codeAcademyAdapter.ts'
import type {
  CodeAcademyStageAction,
  CodeAcademyView,
  ContentPiece,
  ProductionRun,
  RouteState,
  Topic,
  WorkflowStage,
  WorkflowTemplate,
} from '../types/domain'

const CONTENT_STATUSES = [
  'idea',
  'planned',
  'in_production',
  'completed',
  'published',
  'archived',
] as const

export function CodeAcademyPage({
  view,
  topics,
  content,
  selectedContentId,
  runs,
  isLoadingRuns = false,
  runsError = '',
  workflowTemplates = [],
  isCreatingWorkflow = false,
  onNavigate,
  onNewTopic,
  onEditTopic,
  onDeleteTopic,
  onNewContent,
  onEditContent,
  onDeleteContent,
  onLoadRuns,
  onCreateRun,
  onCreateWorkflow,
  onStageAction,
  onClearSelectedRun,
}: {
  view: CodeAcademyView
  topics: Topic[]
  content: ContentPiece[]
  selectedContentId: number | null
  runs: ProductionRun[]
  isLoadingRuns?: boolean
  runsError?: string
  workflowTemplates?: WorkflowTemplate[]
  isCreatingWorkflow?: boolean
  onNavigate: (next: RouteState) => void
  onNewTopic: () => void
  onEditTopic: (topic: Topic) => void
  onDeleteTopic: (topic: Topic) => void
  onNewContent: () => void
  onEditContent: (piece: ContentPiece) => void
  onDeleteContent?: (piece: ContentPiece) => void
  onLoadRuns: (contentId: number) => void
  onCreateRun: (contentId: number) => void
  onCreateWorkflow?: (runId: number, templateId: number) => void
  onStageAction: (
    workflowInstanceId: number,
    stage: WorkflowStage,
    action: CodeAcademyStageAction,
  ) => void
  onClearSelectedRun: () => void
}) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')

  const filteredTopics = topics.filter((topic) =>
    `${topic.title} ${topic.description || ''}`.toLowerCase().includes(search.toLowerCase()),
  )
  const filteredContent = content.filter(
    (item) => statusFilter === 'all' || item.status === statusFilter,
  )
  const inProductionCount = content.filter((item) => item.status === 'in_production').length
  const publishedCount = content.filter((item) => item.status === 'published').length
  const selectedContent = content.find((item) => item.id === selectedContentId) ?? null
  const activeRun =
    runs.find((run) => run.id === selectedRunId) ?? runs[runs.length - 1] ?? null

  const sortedTemplates = useMemo(() => {
    if (!selectedContent) return workflowTemplates
    return [...workflowTemplates].sort((a, b) => {
      const aMatch = a.content_type === selectedContent.content_type ? 0 : 1
      const bMatch = b.content_type === selectedContent.content_type ? 0 : 1
      if (aMatch !== bMatch) return aMatch - bMatch
      return a.name.localeCompare(b.name)
    })
  }, [workflowTemplates, selectedContent])

  useEffect(() => {
    if (!sortedTemplates.length) {
      setSelectedTemplateId('')
      return
    }
    const stillExists = sortedTemplates.some((tpl) => String(tpl.id) === selectedTemplateId)
    if (!stillExists) {
      setSelectedTemplateId(String(sortedTemplates[0].id))
    }
  }, [sortedTemplates, selectedTemplateId])

  if (view === 'topics') {
    return (
      <div className="page-stack">
        <PageHeader
          title="Topics"
          meta={`CodeAcademy · ${topics.length} topics`}
          actions={
            <button type="button" className="btn btn-primary" onClick={onNewTopic}>
              <Plus size={14} /> New topic
            </button>
          }
        />

        <div className="toolbar-row">
          <label className="search-input">
            <Search size={14} />
            <input
              placeholder="Search topics"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>

        <Panel flush>
          {filteredTopics.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Topic</th>
                    <th>Description</th>
                    <th>Status</th>
                    <th className="num">Content</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTopics.map((topic) => {
                    const count = content.filter((item) => item.topic_id === topic.id).length
                    return (
                      <tr key={topic.id}>
                        <td className="cell-strong">{topic.title}</td>
                        <td className="muted-cell">{topic.description || 'No description yet.'}</td>
                        <td className="muted-cell">{topic.status}</td>
                        <td className="num tabular">{count}</td>
                        <td className="num">
                          <div className="row-actions row-actions-end">
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Edit ${topic.title}`}
                              onClick={() => onEditTopic(topic)}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              aria-label={`Delete ${topic.title}`}
                              onClick={() => onDeleteTopic(topic)}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title={topics.length ? 'No matching topics' : 'No topics yet'}
              description={
                topics.length
                  ? 'Try adjusting your search query.'
                  : 'Create your first topic to start planning educational content.'
              }
              action={
                !topics.length ? (
                  <button type="button" className="btn btn-primary" onClick={onNewTopic}>
                    <Plus size={14} /> New topic
                  </button>
                ) : undefined
              }
            />
          )}
        </Panel>
      </div>
    )
  }

  if (view === 'content') {
    return (
      <div className="page-stack">
        <PageHeader
          title="Content"
          meta={`CodeAcademy · ${content.length} pieces`}
          actions={
            <button
              type="button"
              className="btn btn-primary"
              disabled={!topics.length}
              onClick={onNewContent}
            >
              <Plus size={14} /> New content
            </button>
          }
        />

        <div className="toolbar-row">
          <div className="filter-control">
            <CustomSelect
              id="content-status-filter"
              ariaLabel="Filter content by status"
              compact
              prefixLabel="Status:"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: 'All statuses' },
                ...CONTENT_STATUSES.map((status) => ({
                  value: status,
                  label: status.replace('_', ' '),
                })),
              ]}
            />
          </div>
        </div>

        <Panel flush>
          {filteredContent.length ? (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Topic</th>
                    <th>Type</th>
                    <th className="num">Target</th>
                    <th>Status</th>
                    <th className="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredContent.map((item) => (
                    <tr key={item.id}>
                      <td className="cell-strong">{item.title}</td>
                      <td className="muted-cell">
                        {topics.find((t) => t.id === item.topic_id)?.title || `Topic ${item.topic_id}`}
                      </td>
                      <td>{item.content_type.replace('_', ' ')}</td>
                      <td className="num tabular">
                        {item.target_duration_seconds ? `${item.target_duration_seconds}s` : '—'}
                      </td>
                      <td className="muted-cell">{item.status.replace('_', ' ')}</td>
                      <td className="num">
                        <div className="row-actions row-actions-end">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Edit ${item.title}`}
                            onClick={() => onEditContent(item)}
                          >
                            <Pencil size={13} />
                          </button>
                          {onDeleteContent ? (
                            <button
                              type="button"
                              className="icon-btn danger"
                              aria-label={`Delete ${item.title}`}
                              onClick={() => onDeleteContent(item)}
                            >
                              <Trash2 size={13} />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              onLoadRuns(item.id)
                              onNavigate({ section: 'service', service: 'codeacademy', view: 'runs' })
                            }}
                          >
                            Runs
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              onCreateRun(item.id)
                              onNavigate({ section: 'service', service: 'codeacademy', view: 'runs' })
                            }}
                          >
                            Start run
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No content pieces"
              description={
                topics.length
                  ? 'Add a content piece or change the active status filter.'
                  : 'Create a topic first before adding content.'
              }
            />
          )}
        </Panel>
      </div>
    )
  }

  if (view === 'runs') {
    const activeWorkflow = activeRun?.workflow_instance ?? null

    return (
      <div className="page-stack">
        <PageHeader
          title="Production Runs"
          meta={
            selectedContent
              ? `CodeAcademy · ${selectedContent.title}`
              : 'CodeAcademy · Select a content piece to inspect workflow stages'
          }
          actions={
            selectedContent ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onCreateRun(selectedContent.id)}
                >
                  <Plus size={14} /> Start new run
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Clear selected content"
                  onClick={onClearSelectedRun}
                >
                  <X size={15} />
                </button>
              </>
            ) : undefined
          }
        />

        <div className="two-col-grid runs-layout">
          <Panel title="Content pieces" meta={`${content.length} available`} flush>
            {content.length ? (
              <div className="list-table">
                {content.map((item) => {
                  const active = item.id === selectedContentId
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`list-row list-row-clickable${active ? ' row-selected' : ''}`}
                      onClick={() => onLoadRuns(item.id)}
                    >
                      <div className="list-row-main">
                        <span className="list-row-title">{item.title}</span>
                        <span className="list-row-meta">
                          {item.content_type.replace('_', ' ')} · {item.status.replace('_', ' ')}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : (
              <EmptyState title="No content pieces yet." />
            )}
          </Panel>

          <Panel
            title={selectedContent ? `Runs for ${selectedContent.title}` : 'Workflow stages'}
            meta={selectedContent ? `${runs.length} runs` : undefined}
            flush
          >
            {!selectedContent ? (
              <EmptyState
                title="Select a content piece"
                description="Choose an item on the left to inspect runs or start a new production workflow."
              />
            ) : isLoadingRuns ? (
              <EmptyState
                title="Loading production runs"
                description="Fetching runs and workflow instances from the backend."
              />
            ) : runsError ? (
              <EmptyState title="Could not load production runs" description={runsError} />
            ) : !runs.length ? (
              <EmptyState
                title="No production runs yet"
                description="Start a run to track production for this content piece."
                action={
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onCreateRun(selectedContent.id)}
                  >
                    <Plus size={14} /> Start run
                  </button>
                }
              />
            ) : activeRun ? (
              <div className="runs-list">
                <div className="run-tabs" role="tablist" aria-label="Production runs">
                  {runs.map((run) => {
                    const isSelected = run.id === activeRun.id
                    const stages = run.workflow_instance?.stages ?? []
                    const completedStages = stages.filter((s) => s.status === 'completed').length
                    return (
                      <button
                        key={run.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        className={`run-tab${isSelected ? ' active' : ''}`}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        <span className="run-tab-label tabular">Run #{run.run_number}</span>
                        <span className={`run-status-badge run-status-${run.status}`}>
                          {run.status.replace('_', ' ')}
                        </span>
                        <span className="run-tab-count tabular">
                          {run.workflow_instance ? `${completedStages}/${stages.length}` : '—'}
                        </span>
                      </button>
                    )
                  })}
                </div>

                <div
                  className="run-block"
                  role="tabpanel"
                  aria-label={`Run #${activeRun.run_number} stages`}
                >
                  <div className="run-block-head">
                    <strong className="tabular">
                      Run #{activeRun.run_number}
                      {activeWorkflow
                        ? ` · ${activeWorkflow.template_name} (v${activeWorkflow.template_version})`
                        : ''}
                    </strong>
                    <span className={`run-status-badge run-status-${activeRun.status}`}>
                      {activeRun.status.replace('_', ' ')}
                    </span>
                  </div>
                  {!activeWorkflow ? (
                    <EmptyState
                      title="No workflow attached to this run"
                      description={
                        sortedTemplates.length
                          ? 'Choose an active workflow template to initialize stages for this run.'
                          : 'No active workflow templates are available yet. Create a template on the backend first.'
                      }
                      action={
                        sortedTemplates.length && onCreateWorkflow ? (
                          <div className="row-actions">
                            <CustomSelect
                              id="workflow-template-select"
                              ariaLabel="Select workflow template"
                              compact
                              value={selectedTemplateId}
                              onChange={setSelectedTemplateId}
                              options={sortedTemplates.map((tpl) => ({
                                value: String(tpl.id),
                                label: `${tpl.name} (${tpl.content_type.replace('_', ' ')}, v${tpl.version})`,
                              }))}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={!selectedTemplateId || isCreatingWorkflow}
                              onClick={() =>
                                onCreateWorkflow(activeRun.id, Number(selectedTemplateId))
                              }
                            >
                              {isCreatingWorkflow ? 'Creating…' : 'Create workflow'}
                            </button>
                          </div>
                        ) : undefined
                      }
                    />
                  ) : !activeWorkflow.stages.length ? (
                    <EmptyState
                      title="Workflow has no stages"
                      description={`Template "${activeWorkflow.template_name}" contains no stage instances.`}
                    />
                  ) : (
                    <div className="list-table">
                      {activeWorkflow.stages.map((stage) => {
                        const actions = getAvailableStageActions(stage)
                        const incompletePrereqs = getIncompletePrerequisites(
                          stage,
                          activeWorkflow.stages,
                        )
                        const flags: string[] = []
                        if (stage.requires_approval) flags.push('Approval required')
                        if (stage.is_required === false) flags.push('Optional')
                        if (incompletePrereqs.length) {
                          flags.push(
                            `Waiting on: ${incompletePrereqs.map((entry) => entry.name).join(', ')}`,
                          )
                        }
                        return (
                          <div key={stage.id} className="list-row">
                            <div className="list-row-main">
                              <span className="list-row-title">{stage.name}</span>
                              <span
                                className={`list-row-meta run-stage-status run-status-${stage.status}`}
                              >
                                {stage.status.replace('_', ' ')}
                                {flags.length ? ` · ${flags.join(' · ')}` : ''}
                              </span>
                            </div>
                            <div className="row-actions">
                              {actions.map((item) => (
                                <button
                                  key={item.action}
                                  type="button"
                                  className={`btn btn-${item.variant} btn-sm`}
                                  onClick={() =>
                                    onStageAction(activeWorkflow.id, stage, item.action)
                                  }
                                >
                                  {item.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </Panel>
        </div>
      </div>
    )
  }

  return (
    <div className="page-stack">
      <PageHeader
        title="CodeAcademy"
        meta="Topics, content pieces and production workflows"
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={onNewTopic}>
              <Plus size={14} /> Topic
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!topics.length}
              onClick={onNewContent}
            >
              <Plus size={14} /> Content
            </button>
          </>
        }
      />

      <section className="kpi-grid kpi-grid-4">
        <MetricCard label="Topics" value={topics.length} accent="codeacademy" />
        <MetricCard label="Content pieces" value={content.length} accent="codeacademy" />
        <MetricCard label="In production" value={inProductionCount} accent="codeacademy" />
        <MetricCard label="Published" value={publishedCount} />
      </section>

      <div className="two-col-grid">
        <Panel
          title="Topics"
          meta={`${topics.length} total`}
          flush
          action={
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                onNavigate({ section: 'service', service: 'codeacademy', view: 'topics' })
              }
            >
              Manage <ArrowUpRight size={13} />
            </button>
          }
        >
          {topics.length ? (
            <div className="list-table">
              {topics.slice(0, 6).map((topic) => (
                <div key={topic.id} className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">{topic.title}</span>
                    <span className="list-row-meta">{topic.description || 'No description'}</span>
                  </div>
                  <span className="row-meta-right">{topic.status}</span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="No topics yet." />
          )}
        </Panel>

        <Panel
          title="Content pieces"
          meta={`${content.length} total`}
          flush
          action={
            <button
              type="button"
              className="text-btn"
              onClick={() =>
                onNavigate({ section: 'service', service: 'codeacademy', view: 'content' })
              }
            >
              Manage <ArrowUpRight size={13} />
            </button>
          }
        >
          {content.length ? (
            <div className="list-table">
              {content.slice(0, 6).map((item) => (
                <div key={item.id} className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">{item.title}</span>
                    <span className="list-row-meta">
                      {item.content_type.replace('_', ' ')} · {item.status.replace('_', ' ')}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      onLoadRuns(item.id)
                      onNavigate({ section: 'service', service: 'codeacademy', view: 'runs' })
                    }}
                  >
                    Runs
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title="No content pieces yet." />
          )}
        </Panel>
      </div>
    </div>
  )
}
