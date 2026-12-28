import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { PageHeader } from '../components/layout/PageHeader'
import { CustomSelect } from '../components/ui/SelectControls'
import { EmptyState, MetricCard, Modal, Panel } from '../components/ui/UiPrimitives'
import {
  CONTENT_STATUS_OPTIONS,
  PRODUCTION_RUN_STATUS_OPTIONS,
  computeWorkflowProgress,
  getAvailableStageActions,
  getIncompletePrerequisites,
  withCurrentOption,
  type ProductionRunUpdateInput,
} from '../services/codeAcademyAdapter.ts'
import type {
  CodeAcademyStageAction,
  CodeAcademyView,
  ContentPiece,
  ProductionRun,
  RouteState,
  Topic,
  WorkflowActivityEvent,
  WorkflowStage,
  WorkflowTemplate,
} from '../types/domain'

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

function fromDatetimeLocalValue(localValue: string): string | null {
  const trimmed = localValue.trim()
  if (!trimmed) return null
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Please enter a valid date and time.')
  }
  return parsed.toISOString()
}

export function CodeAcademyPage({
  view,
  topics,
  content,
  isLoadingData = false,
  topicsError = '',
  contentError = '',
  selectedContentId,
  runs,
  isLoadingRuns = false,
  runsError = '',
  runsActionError = '',
  workflowTemplates = [],
  workflowTemplatesError = '',
  workflowActivity = [],
  isLoadingWorkflowActivity = false,
  workflowActivityError = '',
  isCreatingRun = false,
  isUpdatingRun = false,
  isCreatingWorkflow = false,
  updatingStageId = null,
  onNavigate,
  onRetryData,
  onNewTopic,
  onEditTopic,
  onDeleteTopic,
  onNewContent,
  onEditContent,
  onDeleteContent,
  onLoadRuns,
  onCreateRun,
  onUpdateRun,
  onCreateWorkflow,
  onStageAction,
  onUpdateStageNotes,
  onLoadWorkflowActivity,
  onDismissRunsActionError,
  onClearSelectedRun,
}: {
  view: CodeAcademyView
  topics: Topic[]
  content: ContentPiece[]
  isLoadingData?: boolean
  topicsError?: string
  contentError?: string
  selectedContentId: number | null
  runs: ProductionRun[]
  isLoadingRuns?: boolean
  runsError?: string
  runsActionError?: string
  workflowTemplates?: WorkflowTemplate[]
  workflowTemplatesError?: string
  workflowActivity?: WorkflowActivityEvent[]
  isLoadingWorkflowActivity?: boolean
  workflowActivityError?: string
  isCreatingRun?: boolean
  isUpdatingRun?: boolean
  isCreatingWorkflow?: boolean
  updatingStageId?: number | null
  onNavigate: (next: RouteState) => void
  onRetryData?: () => void
  onNewTopic: () => void
  onEditTopic: (topic: Topic) => void
  onDeleteTopic: (topic: Topic) => void
  onNewContent: () => void
  onEditContent: (piece: ContentPiece) => void
  onDeleteContent?: (piece: ContentPiece) => void
  onLoadRuns: (contentId: number) => void
  onCreateRun: (contentId: number, options?: { navigateToRuns?: boolean }) => void
  onUpdateRun?: (runId: number, input: ProductionRunUpdateInput) => Promise<void>
  onCreateWorkflow?: (runId: number, templateId: number) => void
  onStageAction: (
    workflowInstanceId: number,
    stage: WorkflowStage,
    action: CodeAcademyStageAction,
  ) => void
  onUpdateStageNotes?: (
    workflowInstanceId: number,
    stageId: number,
    notes: string | null,
  ) => Promise<void>
  onLoadWorkflowActivity?: (workflowInstanceId: number) => void
  onDismissRunsActionError?: () => void
  onClearSelectedRun: () => void
}) {
  const [search, setSearch] = useState('')
  const [contentSearch, setContentSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [topicFilter, setTopicFilter] = useState('all')
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [selectedTemplateId, setSelectedTemplateId] = useState('')

  const [editingRun, setEditingRun] = useState<ProductionRun | null>(null)
  const [runForm, setRunForm] = useState({
    status: 'pending',
    notes: '',
    started_at: '',
    completed_at: '',
  })
  const [runFormError, setRunFormError] = useState('')

  const [editingStageNotesId, setEditingStageNotesId] = useState<number | null>(null)
  const [stageNotesDraft, setStageNotesDraft] = useState('')
  const [stageNotesError, setStageNotesError] = useState('')

  const filteredTopics = topics.filter((topic) =>
    `${topic.title} ${topic.description || ''} ${topic.status}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  )
  const filteredContent = content.filter((item) => {
    if (statusFilter !== 'all' && item.status !== statusFilter) return false
    if (topicFilter !== 'all' && String(item.topic_id) !== topicFilter) return false
    if (contentSearch.trim()) {
      const topicTitle = topics.find((t) => t.id === item.topic_id)?.title ?? ''
      const haystack = `${item.title} ${item.description || ''} ${topicTitle}`.toLowerCase()
      if (!haystack.includes(contentSearch.trim().toLowerCase())) return false
    }
    return true
  })
  const inProductionCount = content.filter((item) => item.status === 'in_production').length
  const publishedCount = content.filter((item) => item.status === 'published').length
  const selectedContent = content.find((item) => item.id === selectedContentId) ?? null
  const activeRun =
    runs.find((run) => run.id === selectedRunId) ?? runs[runs.length - 1] ?? null
  const activeWorkflow = activeRun?.workflow_instance ?? null
  const activeWorkflowId = activeWorkflow?.id ?? null

  useEffect(() => {
    setSelectedRunId(null)
    setEditingStageNotesId(null)
    setStageNotesError('')
  }, [selectedContentId])

  useEffect(() => {
    setEditingStageNotesId(null)
    setStageNotesError('')
  }, [activeRun?.id])

  useEffect(() => {
    if (view === 'runs' && activeWorkflowId !== null && onLoadWorkflowActivity) {
      onLoadWorkflowActivity(activeWorkflowId)
    }
    // Intentionally trigger only when switching view or active workflow ID.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeWorkflowId])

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

  const openEditRun = (run: ProductionRun) => {
    setEditingRun(run)
    setRunForm({
      status: run.status,
      notes: run.notes ?? '',
      started_at: toDatetimeLocalValue(run.started_at),
      completed_at: toDatetimeLocalValue(run.completed_at),
    })
    setRunFormError('')
  }

  const handleSaveRun = async () => {
    if (!editingRun || !onUpdateRun || isUpdatingRun) return
    setRunFormError('')
    try {
      const startedAt = fromDatetimeLocalValue(runForm.started_at)
      const completedAt = fromDatetimeLocalValue(runForm.completed_at)
      if (startedAt && completedAt && new Date(completedAt).getTime() < new Date(startedAt).getTime()) {
        setRunFormError('Completed time cannot be earlier than started time.')
        return
      }
      await onUpdateRun(editingRun.id, {
        status: runForm.status,
        notes: runForm.notes.trim() || null,
        started_at: startedAt,
        completed_at: completedAt,
      })
      setEditingRun(null)
    } catch (err) {
      setRunFormError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSaveStageNotes = async (workflowInstanceId: number, stageId: number) => {
    if (!onUpdateStageNotes || updatingStageId !== null) return
    setStageNotesError('')
    try {
      await onUpdateStageNotes(workflowInstanceId, stageId, stageNotesDraft.trim() || null)
      setEditingStageNotesId(null)
    } catch (err) {
      setStageNotesError(err instanceof Error ? err.message : String(err))
    }
  }

  if (view === 'topics') {
    return (
      <div className="page-stack">
        <PageHeader
          title="Topics"
          meta={`CodeAcademy · ${topics.length} topics`}
          actions={
            <>
              {onRetryData ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isLoadingData}
                  onClick={onRetryData}
                >
                  <RefreshCw size={14} /> Refresh
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={onNewTopic}>
                <Plus size={14} /> New topic
              </button>
            </>
          }
        />

        {topicsError ? (
          <div className="inline-notice notice-error" role="alert">
            <span>Could not load topics: {topicsError}</span>
            {onRetryData ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryData}>
                Retry
              </button>
            ) : null}
          </div>
        ) : null}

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
          {isLoadingData && !topics.length ? (
            <EmptyState
              title="Loading topics"
              description="Fetching topics from the CodeAcademy backend."
            />
          ) : topicsError && !topics.length ? (
            <EmptyState
              title="Could not load topics"
              description={topicsError}
              action={
                onRetryData ? (
                  <button type="button" className="btn btn-primary" onClick={onRetryData}>
                    <RefreshCw size={14} /> Retry
                  </button>
                ) : undefined
              }
            />
          ) : filteredTopics.length ? (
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
                        <td className="muted-cell">{topic.status.replace('_', ' ')}</td>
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
    const hasContentError = Boolean(contentError)
    const hasTopicError = Boolean(topicsError)
    return (
      <div className="page-stack">
        <PageHeader
          title="Content"
          meta={`CodeAcademy · ${content.length} pieces`}
          actions={
            <>
              {onRetryData ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={isLoadingData}
                  onClick={onRetryData}
                >
                  <RefreshCw size={14} /> Refresh
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-primary"
                disabled={!topics.length}
                onClick={onNewContent}
              >
                <Plus size={14} /> New content
              </button>
            </>
          }
        />

        {hasContentError || hasTopicError ? (
          <div className="inline-notice notice-error" role="alert">
            <span>
              {hasContentError ? `Could not load content: ${contentError}` : ''}
              {hasContentError && hasTopicError ? ' · ' : ''}
              {hasTopicError ? `Could not load topics: ${topicsError}` : ''}
            </span>
            {onRetryData ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryData}>
                Retry
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="toolbar-row">
          <label className="search-input">
            <Search size={14} />
            <input
              placeholder="Search content"
              value={contentSearch}
              onChange={(event) => setContentSearch(event.target.value)}
            />
          </label>
          <div className="filter-control">
            <CustomSelect
              id="content-topic-filter"
              ariaLabel="Filter content by topic"
              compact
              prefixLabel="Topic:"
              value={topicFilter}
              onChange={setTopicFilter}
              options={[
                { value: 'all', label: 'All topics' },
                ...topics.map((topic) => ({
                  value: String(topic.id),
                  label: topic.title,
                })),
              ]}
            />
          </div>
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
                ...CONTENT_STATUS_OPTIONS.map((status) => ({
                  value: status,
                  label: status.replace('_', ' '),
                })),
              ]}
            />
          </div>
        </div>

        <Panel flush>
          {isLoadingData && !content.length ? (
            <EmptyState
              title="Loading content pieces"
              description="Fetching content pieces from the CodeAcademy backend."
            />
          ) : hasContentError && !content.length ? (
            <EmptyState
              title="Could not load content pieces"
              description={contentError}
              action={
                onRetryData ? (
                  <button type="button" className="btn btn-primary" onClick={onRetryData}>
                    <RefreshCw size={14} /> Retry
                  </button>
                ) : undefined
              }
            />
          ) : filteredContent.length ? (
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
                  {filteredContent.map((item) => {
                    const topic = topics.find((t) => t.id === item.topic_id)
                    return (
                      <tr key={item.id}>
                        <td>
                          <div className="cell-strong">{item.title}</div>
                          {item.description ? (
                            <div className="muted-cell">{item.description}</div>
                          ) : null}
                        </td>
                        <td className="muted-cell">
                          {topic?.title || `Topic #${item.topic_id}`}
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
                              disabled={isCreatingRun}
                              onClick={() => onCreateRun(item.id, { navigateToRuns: true })}
                            >
                              {isCreatingRun ? 'Starting…' : 'Start run'}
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
              title={content.length ? 'No matching content pieces' : 'No content pieces yet'}
              description={
                content.length
                  ? 'Try adjusting your search, topic, or status filter.'
                  : topics.length
                    ? 'Add a content piece linked to an existing topic.'
                    : 'Create a topic first before adding content.'
              }
              action={
                !content.length && topics.length ? (
                  <button type="button" className="btn btn-primary" onClick={onNewContent}>
                    <Plus size={14} /> New content
                  </button>
                ) : !content.length && !topics.length ? (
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

  if (view === 'runs') {
    const progress = computeWorkflowProgress(activeWorkflow)
    const progressBits: string[] = []
    if (progress.inProgress) progressBits.push(`${progress.inProgress} in progress`)
    if (progress.awaitingApproval) progressBits.push(`${progress.awaitingApproval} awaiting approval`)
    if (progress.failed) progressBits.push(`${progress.failed} failed`)
    if (progress.skipped) progressBits.push(`${progress.skipped} skipped`)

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
                  className="btn btn-secondary"
                  disabled={isLoadingRuns}
                  onClick={() => onLoadRuns(selectedContent.id)}
                >
                  <RefreshCw size={14} /> Refresh
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isCreatingRun}
                  onClick={() => onCreateRun(selectedContent.id)}
                >
                  <Plus size={14} /> {isCreatingRun ? 'Starting…' : 'Start new run'}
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
            ) : onRetryData ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isLoadingData}
                onClick={onRetryData}
              >
                <RefreshCw size={14} /> Refresh
              </button>
            ) : undefined
          }
        />

        {contentError ? (
          <div className="inline-notice notice-error" role="alert">
            <span>Could not load content pieces: {contentError}</span>
            {onRetryData ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryData}>
                Retry
              </button>
            ) : null}
          </div>
        ) : null}

        {runsActionError ? (
          <div className="inline-notice notice-error" role="alert">
            <span>{runsActionError}</span>
            {onDismissRunsActionError ? (
              <button
                type="button"
                className="icon-btn"
                aria-label="Dismiss run error"
                onClick={onDismissRunsActionError}
              >
                <X size={14} />
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="two-col-grid runs-layout">
          <Panel title="Content pieces" meta={`${content.length} available`} flush>
            {isLoadingData && !content.length ? (
              <EmptyState title="Loading content pieces" />
            ) : content.length ? (
              <div className="list-table">
                {content.map((item) => {
                  const active = item.id === selectedContentId
                  const topicTitle = topics.find((t) => t.id === item.topic_id)?.title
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
                          {topicTitle ? `${topicTitle} · ` : ''}
                          {item.content_type.replace('_', ' ')} · {item.status.replace('_', ' ')}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>
            ) : (
              <EmptyState
                title="No content pieces yet."
                description="Create a topic and content piece before starting runs."
              />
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
              <EmptyState
                title="Could not load production runs"
                description={runsError}
                action={
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onLoadRuns(selectedContent.id)}
                  >
                    <RefreshCw size={14} /> Retry
                  </button>
                }
              />
            ) : !runs.length ? (
              <EmptyState
                title="No production runs yet"
                description="Start a run to track production for this content piece."
                action={
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isCreatingRun}
                    onClick={() => onCreateRun(selectedContent.id)}
                  >
                    <Plus size={14} /> {isCreatingRun ? 'Starting…' : 'Start run'}
                  </button>
                }
              />
            ) : activeRun ? (
              <div className="runs-list">
                <div className="run-tabs" role="tablist" aria-label="Production runs">
                  {runs.map((run) => {
                    const isSelected = run.id === activeRun.id
                    const runProgress = computeWorkflowProgress(run.workflow_instance)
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
                          {run.workflow_instance
                            ? `${runProgress.completed}/${runProgress.total}`
                            : '—'}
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
                    <div>
                      <strong className="tabular">
                        Run #{activeRun.run_number}
                        {activeWorkflow
                          ? ` · ${activeWorkflow.template_name} (v${activeWorkflow.template_version})`
                          : ''}
                      </strong>
                      <div className="muted-cell">
                        Created {formatTimestamp(activeRun.created_at)}
                        {activeRun.started_at
                          ? ` · Started ${formatTimestamp(activeRun.started_at)}`
                          : ''}
                        {activeRun.completed_at
                          ? ` · Completed ${formatTimestamp(activeRun.completed_at)}`
                          : ''}
                      </div>
                      {activeRun.notes ? <div className="muted-cell">{activeRun.notes}</div> : null}
                    </div>
                    <div className="row-actions">
                      <span className={`run-status-badge run-status-${activeRun.status}`}>
                        {activeRun.status.replace('_', ' ')}
                      </span>
                      {onUpdateRun ? (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={isUpdatingRun}
                          onClick={() => openEditRun(activeRun)}
                        >
                          <Pencil size={12} /> Edit run
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {!activeWorkflow ? (
                    workflowTemplatesError ? (
                      <EmptyState
                        title="Could not load workflow templates"
                        description={workflowTemplatesError}
                        action={
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => onLoadRuns(selectedContent.id)}
                          >
                            <RefreshCw size={14} /> Retry
                          </button>
                        }
                      />
                    ) : (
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
                    )
                  ) : (
                    <>
                      <div className="list-table">
                        <div className="list-row">
                          <div className="list-row-main">
                            <span className="list-row-title">
                              Workflow status: {activeWorkflow.status.replace('_', ' ')}
                            </span>
                            <span className="list-row-meta tabular">
                              {progress.completed}/{progress.total} stages completed (
                              {progress.percent}%)
                              {progressBits.length ? ` · ${progressBits.join(' · ')}` : ''}
                            </span>
                          </div>
                        </div>
                      </div>

                      {!activeWorkflow.stages.length ? (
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
                            const isStageBusy = updatingStageId === stage.id
                            const isEditingNotes = editingStageNotesId === stage.id
                            const flags: string[] = []
                            if (stage.execution_type) {
                              flags.push(stage.execution_type.replace('_', ' '))
                            }
                            if (stage.requires_approval) flags.push('Approval required')
                            if (stage.is_required === false) flags.push('Optional')
                            if (incompletePrereqs.length) {
                              flags.push(
                                `Waiting on: ${incompletePrereqs
                                  .map((entry) => entry.name)
                                  .join(', ')}`,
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
                                  {stage.completion_criteria ? (
                                    <span className="list-row-meta">
                                      Criteria: {stage.completion_criteria}
                                    </span>
                                  ) : null}
                                  {isEditingNotes ? (
                                    <div className="form-field">
                                      <textarea
                                        rows={2}
                                        aria-label={`Notes for ${stage.name}`}
                                        value={stageNotesDraft}
                                        onChange={(e) => setStageNotesDraft(e.target.value)}
                                        placeholder="Add stage notes"
                                      />
                                      {stageNotesError ? (
                                        <span className="muted-cell" role="alert">
                                          {stageNotesError}
                                        </span>
                                      ) : null}
                                      <div className="row-actions">
                                        <button
                                          type="button"
                                          className="btn btn-primary btn-sm"
                                          disabled={updatingStageId !== null}
                                          onClick={() =>
                                            void handleSaveStageNotes(activeWorkflow.id, stage.id)
                                          }
                                        >
                                          {isStageBusy ? 'Saving…' : 'Save notes'}
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-secondary btn-sm"
                                          disabled={isStageBusy}
                                          onClick={() => {
                                            setEditingStageNotesId(null)
                                            setStageNotesError('')
                                          }}
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  ) : stage.notes ? (
                                    <span className="list-row-meta">Notes: {stage.notes}</span>
                                  ) : null}
                                </div>
                                <div className="row-actions">
                                  {onUpdateStageNotes && !isEditingNotes ? (
                                    <button
                                      type="button"
                                      className="icon-btn"
                                      aria-label={`Edit notes for ${stage.name}`}
                                      disabled={updatingStageId !== null}
                                      onClick={() => {
                                        setEditingStageNotesId(stage.id)
                                        setStageNotesDraft(stage.notes ?? '')
                                        setStageNotesError('')
                                      }}
                                    >
                                      <Pencil size={12} />
                                    </button>
                                  ) : null}
                                  {actions.map((item) => (
                                    <button
                                      key={item.action}
                                      type="button"
                                      className={`btn btn-${item.variant} btn-sm`}
                                      disabled={updatingStageId !== null}
                                      onClick={() =>
                                        onStageAction(activeWorkflow.id, stage, item.action)
                                      }
                                    >
                                      {isStageBusy ? 'Saving…' : item.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      <div className="list-table">
                        <div className="list-row">
                          <div className="list-row-main">
                            <span className="list-row-title">Workflow activity</span>
                            <span className="list-row-meta">
                              {isLoadingWorkflowActivity
                                ? 'Loading activity history…'
                                : `${workflowActivity.length} recorded events`}
                            </span>
                          </div>
                          {onLoadWorkflowActivity ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={isLoadingWorkflowActivity}
                              onClick={() => onLoadWorkflowActivity(activeWorkflow.id)}
                            >
                              <RefreshCw size={12} /> Refresh
                            </button>
                          ) : null}
                        </div>

                        {workflowActivityError ? (
                          <div className="list-row" role="alert">
                            <div className="list-row-main">
                              <span className="list-row-title">Could not load activity</span>
                              <span className="list-row-meta">{workflowActivityError}</span>
                            </div>
                          </div>
                        ) : !isLoadingWorkflowActivity && !workflowActivity.length ? (
                          <div className="list-row">
                            <div className="list-row-main">
                              <span className="list-row-meta">
                                No activity events recorded yet for this workflow.
                              </span>
                            </div>
                          </div>
                        ) : (
                          workflowActivity.map((event) => (
                            <div key={event.id} className="list-row">
                              <div className="list-row-main">
                                <span className="list-row-title">{event.message}</span>
                                <span className="list-row-meta">
                                  {event.event_type.replace(/_/g, ' ')} ·{' '}
                                  {event.actor_name || event.actor_type} ·{' '}
                                  {formatTimestamp(event.created_at)}
                                </span>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : null}
          </Panel>
        </div>

        {editingRun ? (
          <Modal
            title={`Edit Run #${editingRun.run_number}`}
            subtitle="Update production run status, timestamps, and notes."
            onClose={() => {
              if (!isUpdatingRun) setEditingRun(null)
            }}
          >
            {runFormError ? (
              <div className="inline-notice notice-error" role="alert">
                <span>{runFormError}</span>
              </div>
            ) : null}
            <div className="form-grid">
              <div className="form-field form-span-2">
                <span>Status</span>
                <CustomSelect
                  id="production-run-status-select"
                  ariaLabel="Select production run status"
                  value={runForm.status}
                  onChange={(next) => setRunForm({ ...runForm, status: next })}
                  options={withCurrentOption(PRODUCTION_RUN_STATUS_OPTIONS, editingRun.status).map(
                    (status) => ({
                      value: status,
                      label: status.replace('_', ' '),
                    }),
                  )}
                />
              </div>
              <label className="form-field">
                <span>Started at</span>
                <input
                  type="datetime-local"
                  value={runForm.started_at}
                  onChange={(e) => setRunForm({ ...runForm, started_at: e.target.value })}
                />
              </label>
              <label className="form-field">
                <span>Completed at</span>
                <input
                  type="datetime-local"
                  value={runForm.completed_at}
                  onChange={(e) => setRunForm({ ...runForm, completed_at: e.target.value })}
                />
              </label>
              <label className="form-field form-span-2">
                <span>Notes</span>
                <textarea
                  rows={3}
                  value={runForm.notes}
                  onChange={(e) => setRunForm({ ...runForm, notes: e.target.value })}
                  placeholder="Optional notes for this production run"
                />
              </label>
            </div>
            <div className="modal-actions">
              <div className="modal-actions-spacer" />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isUpdatingRun}
                onClick={() => setEditingRun(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={isUpdatingRun}
                onClick={() => void handleSaveRun()}
              >
                {isUpdatingRun ? 'Saving…' : 'Save run'}
              </button>
            </div>
          </Modal>
        ) : null}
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
            {onRetryData ? (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={isLoadingData}
                onClick={onRetryData}
              >
                <RefreshCw size={14} /> Refresh
              </button>
            ) : null}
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

      {topicsError || contentError ? (
        <div className="inline-notice notice-error" role="alert">
          <span>
            {topicsError ? `Topics error: ${topicsError}` : ''}
            {topicsError && contentError ? ' · ' : ''}
            {contentError ? `Content error: ${contentError}` : ''}
          </span>
          {onRetryData ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetryData}>
              Retry
            </button>
          ) : null}
        </div>
      ) : null}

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
          {isLoadingData && !topics.length ? (
            <EmptyState title="Loading topics…" />
          ) : topics.length ? (
            <div className="list-table">
              {topics.slice(0, 6).map((topic) => (
                <div key={topic.id} className="list-row">
                  <div className="list-row-main">
                    <span className="list-row-title">{topic.title}</span>
                    <span className="list-row-meta">{topic.description || 'No description'}</span>
                  </div>
                  <span className="row-meta-right">{topic.status.replace('_', ' ')}</span>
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
          {isLoadingData && !content.length ? (
            <EmptyState title="Loading content pieces…" />
          ) : content.length ? (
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
