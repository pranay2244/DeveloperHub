<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Activity,
  Check,
  Circle,
  Clock3,
  Play,
  RefreshCw,
  RotateCw,
  Workflow,
} from 'lucide-vue-next'

import { getContentPieces } from '../api/content'
import {
  createProductionRun,
  getProductionRuns,
  getWorkflowActivity,
  startWorkflow,
} from '../api/production'
import type { ContentPiece } from '../types/content'
import type {
  ProductionRun,
  WorkflowActivityEvent,
  WorkflowStage,
} from '../types/production'

const contentPieces = ref<ContentPiece[]>([])
const runsByContent = ref<Record<number, ProductionRun[]>>({})
const activityByWorkflow = ref<Record<number, WorkflowActivityEvent[]>>({})
const expandedRunId = ref<number | null>(null)
const loading = ref(true)
const creatingFor = ref<number | null>(null)
const loadingActivityFor = ref<number | null>(null)
const error = ref('')

const productionItems = computed(() =>
  contentPieces.value.map(piece => ({
    piece,
    runs: runsByContent.value[piece.id] ?? [],
  })),
)

function formatLabel(value: string) {
  return value.replaceAll('_', ' ')
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}

function stageIcon(stage: WorkflowStage) {
  return stage.status === 'completed' ? Check : Circle
}

async function loadProduction() {
  loading.value = true
  error.value = ''

  try {
    const pieces = await getContentPieces({ limit: 100 })
    contentPieces.value = pieces

    const results = await Promise.all(
      pieces.map(async piece => ({
        contentId: piece.id,
        runs: await getProductionRuns(piece.id),
      })),
    )

    runsByContent.value = Object.fromEntries(
      results.map(result => [result.contentId, result.runs]),
    )
  } catch (err) {
    error.value = err instanceof Error
      ? err.message
      : 'Unable to load production runs.'
  } finally {
    loading.value = false
  }
}

async function startProduction(contentId: number) {
  if (creatingFor.value !== null) return

  creatingFor.value = contentId
  error.value = ''

  try {
    const run = await createProductionRun(contentId)
    await startWorkflow(run.workflow_instance.id)
    const refreshedRuns = await getProductionRuns(contentId)
    runsByContent.value = {
      ...runsByContent.value,
      [contentId]: refreshedRuns,
    }
    const startedRun = refreshedRuns.find(item => item.id === run.id) ?? run
    await openRun(startedRun)
  } catch (err) {
    error.value = err instanceof Error
      ? err.message
      : 'Unable to start production.'
  } finally {
    creatingFor.value = null
  }
}

async function openRun(run: ProductionRun) {
  expandedRunId.value =
    expandedRunId.value === run.id ? null : run.id

  if (
    expandedRunId.value !== run.id ||
    activityByWorkflow.value[run.workflow_instance.id]
  ) {
    return
  }

  loadingActivityFor.value = run.id

  try {
    const events = await getWorkflowActivity(run.workflow_instance.id)
    activityByWorkflow.value = {
      ...activityByWorkflow.value,
      [run.workflow_instance.id]: events,
    }
  } catch (err) {
    error.value = err instanceof Error
      ? err.message
      : 'Unable to load workflow activity.'
  } finally {
    loadingActivityFor.value = null
  }
}

onMounted(loadProduction)
</script>

<template>
  <section class="production-page">
    <div class="page-heading">
      <div>
        <p class="eyebrow">WORKFLOW ORCHESTRATION</p>
        <h1>Production</h1>
        <p class="page-description">
          Start production runs and follow each workflow's progress and activity.
        </p>
      </div>

      <button class="secondary-button" :disabled="loading" @click="loadProduction">
        <RefreshCw :size="16" />
        Refresh
      </button>
    </div>

    <div v-if="error" class="topics-error">
      {{ error }}
    </div>

    <div v-if="loading" class="topics-state">
      <RefreshCw class="spin" :size="22" />
      <p>Loading production runs...</p>
    </div>

    <div v-else-if="!productionItems.length" class="topics-empty">
      <div class="empty-icon"><Workflow :size="24" /></div>
      <h2>No content is ready for production.</h2>
      <p>Create a content piece first, then start a production run here.</p>
    </div>

    <div v-else class="production-list">
      <article
        v-for="{ piece, runs } in productionItems"
        :key="piece.id"
        class="production-card"
      >
        <div class="production-card-heading">
          <div>
            <p class="eyebrow">{{ formatLabel(piece.content_type) }}</p>
            <h2>{{ piece.title }}</h2>
            <p class="production-description">
              {{ piece.description || 'No description added.' }}
            </p>
          </div>

          <button
            class="primary-button"
            :disabled="creatingFor !== null"
            @click="startProduction(piece.id)"
          >
            <Play :size="15" />
            {{ creatingFor === piece.id ? 'Starting...' : 'New run' }}
          </button>
        </div>

        <div v-if="!runs.length" class="no-runs">
          <span>No production runs yet.</span>
        </div>

        <div v-else class="run-list">
          <div v-for="run in runs" :key="run.id" class="run-item">
            <button class="run-summary" @click="openRun(run)">
              <div class="run-icon"><Activity :size="17" /></div>
              <div class="run-details">
                <strong>Run #{{ run.run_number }}</strong>
                <span>{{ run.workflow_instance.template_name }} · {{ formatDate(run.created_at) }}</span>
              </div>
              <span class="status-pill" :class="run.workflow_instance.status">
                {{ formatLabel(run.workflow_instance.status) }}
              </span>
              <RotateCw
                :size="16"
                class="expand-icon"
                :class="{ expanded: expandedRunId === run.id }"
              />
            </button>

            <div v-if="expandedRunId === run.id" class="run-detail">
              <div class="stages-section">
                <h3>Workflow stages</h3>
                <ol class="stage-list">
                  <li
                    v-for="stage in run.workflow_instance.stages"
                    :key="stage.id"
                    class="stage-item"
                  >
                    <component
                      :is="stageIcon(stage)"
                      :size="16"
                      :class="['stage-status-icon', stage.status]"
                    />
                    <div>
                      <strong>{{ stage.name }}</strong>
                      <span>{{ formatLabel(stage.status) }} · {{ formatLabel(stage.execution_type) }}</span>
                    </div>
                  </li>
                </ol>
              </div>

              <div class="activity-section">
                <div class="activity-heading">
                  <div>
                    <h3>Activity history</h3>
                    <p>Chronological workflow events</p>
                  </div>
                  <Clock3 :size="17" />
                </div>

                <div v-if="loadingActivityFor === run.id" class="activity-placeholder">
                  Loading activity...
                </div>
                <div
                  v-else-if="!(activityByWorkflow[run.workflow_instance.id] ?? []).length"
                  class="activity-placeholder"
                >
                  No activity recorded yet.
                </div>
                <ol v-else class="timeline">
                  <li
                    v-for="event in activityByWorkflow[run.workflow_instance.id]"
                    :key="event.id"
                    class="timeline-event"
                  >
                    <span class="timeline-marker"></span>
                    <div class="timeline-content">
                      <strong>{{ event.message }}</strong>
                      <span>
                        {{ event.actor_name || formatLabel(event.actor_type) }}
                        · {{ formatDate(event.created_at) }}
                      </span>
                    </div>
                  </li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.production-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.production-card {
  padding: 22px;
  border: 1px solid var(--border);
  border-radius: 13px;
  background: var(--surface);
}

.production-card-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.production-card-heading h2 {
  margin: 6px 0;
  color: var(--text-primary);
  font-size: 17px;
}

.production-description {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.no-runs {
  margin-top: 18px;
  padding: 15px;
  border-radius: 8px;
  color: var(--text-muted);
  background: var(--surface-hover);
  font-size: 12px;
}

.run-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 20px;
}

.run-item {
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 9px;
}

.run-summary {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
  padding: 13px;
  border: 0;
  color: var(--text-primary);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.run-summary:hover {
  background: var(--surface-hover);
}

.run-icon {
  display: grid;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 8px;
  color: var(--accent);
  background: var(--surface-hover);
}

.run-details {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.run-details strong {
  font-size: 12px;
}

.run-details span,
.stage-item span,
.timeline-content span {
  color: var(--text-muted);
  font-size: 11px;
}

.status-pill {
  padding: 5px 8px;
  border-radius: 6px;
  color: var(--text-muted);
  background: var(--surface-hover);
  font-size: 10px;
  text-transform: capitalize;
}

.status-pill.in_progress {
  color: #93c5fd;
  background: #1d4e783d;
}

.status-pill.completed {
  color: #86efac;
  background: #1665343d;
}

.expand-icon {
  color: var(--text-muted);
  transition: transform 160ms ease;
}

.expand-icon.expanded {
  transform: rotate(90deg);
}

.run-detail {
  display: grid;
  grid-template-columns: minmax(220px, 0.8fr) minmax(0, 1.2fr);
  gap: 24px;
  padding: 20px;
  border-top: 1px solid var(--border);
  background: var(--surface-hover);
}

.run-detail h3 {
  margin: 0;
  color: var(--text-primary);
  font-size: 13px;
}

.stage-list,
.timeline {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin: 16px 0 0;
  padding: 0;
  list-style: none;
}

.stage-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.stage-item div,
.timeline-content {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.stage-item strong,
.timeline-content strong {
  color: var(--text-primary);
  font-size: 12px;
}

.stage-status-icon.completed {
  color: #4ade80;
}

.stage-status-icon.in_progress,
.stage-status-icon.awaiting_approval {
  color: var(--accent);
}

.activity-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-muted);
}

.activity-heading p {
  margin: 5px 0 0;
  color: var(--text-muted);
  font-size: 11px;
}

.timeline {
  gap: 0;
  margin-top: 18px;
  padding-left: 3px;
}

.timeline-event {
  position: relative;
  display: flex;
  gap: 12px;
  padding-bottom: 17px;
}

.timeline-event:not(:last-child)::before {
  position: absolute;
  top: 10px;
  bottom: -1px;
  left: 4px;
  width: 1px;
  background: var(--border);
  content: '';
}

.timeline-marker {
  z-index: 1;
  width: 9px;
  height: 9px;
  flex-shrink: 0;
  margin-top: 3px;
  border: 2px solid var(--accent);
  border-radius: 50%;
  background: var(--surface-hover);
}

.activity-placeholder {
  margin-top: 16px;
  color: var(--text-muted);
  font-size: 12px;
}

@media (max-width: 700px) {
  .production-card-heading {
    flex-direction: column;
  }

  .run-detail {
    grid-template-columns: 1fr;
  }

  .run-summary {
    flex-wrap: wrap;
  }
}
</style>
