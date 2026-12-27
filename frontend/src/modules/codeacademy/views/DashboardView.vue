
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  ArrowRight,
  Clapperboard,
  Lightbulb,
  Plus,
  Workflow,
} from 'lucide-vue-next'

import { getTopics } from '../api/topics'
import { getContentPieces } from '../api/content'
import type { ContentPiece } from '../types/content'

const topicCount = ref<number | null>(null)
const contentPieces = ref<ContentPiece[]>([])
const loading = ref(true)
const apiError = ref(false)

const contentCount = computed(() => contentPieces.value.length)

const recentContent = computed(() =>
  [...contentPieces.value]
    .sort(
      (a, b) =>
        new Date(b.updated_at).getTime() -
        new Date(a.updated_at).getTime(),
    )
    .slice(0, 5),
)

const formatLabel = (value: string) =>
  value.replaceAll('_', ' ')

onMounted(async () => {
  try {
    const [topics, content] = await Promise.all([
      getTopics(),
      getContentPieces({ limit: 100 }),
    ])

    topicCount.value = topics.length
    contentPieces.value = content
  } catch (error) {
    console.error('Unable to load dashboard:', error)
    apiError.value = true
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <section class="dashboard">
    <div class="page-heading">
      <div>
        <p class="eyebrow">YOUR WORKSPACE</p>
        <h1>Good to see you.</h1>
        <p class="page-description">
          Here's what's happening with your content production.
        </p>
      </div>

      <a href="/codeacademy/topics" class="primary-button">
        <Plus :size="17" />
        New topic
      </a>
    </div>

    <div class="stats-grid">
      <article class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Total topics</span>
          <div class="stat-icon purple">
            <Lightbulb :size="19" />
          </div>
        </div>

        <div class="stat-value">
          {{ loading ? '—' : apiError ? '!' : topicCount }}
        </div>

        <p class="stat-description">
          {{ apiError ? 'Unable to connect to API' : 'Ideas in your library' }}
        </p>
      </article>

      <article class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Content pieces</span>
          <div class="stat-icon blue">
            <Clapperboard :size="19" />
          </div>
        </div>

        <div class="stat-value">
          {{ loading ? '—' : apiError ? '!' : contentCount }}
        </div>

        <p class="stat-description">
          {{ contentCount === 1 ? 'Video project' : 'Video projects' }}
        </p>
      </article>

      <article class="stat-card">
        <div class="stat-top">
          <span class="stat-label">Production runs</span>
          <div class="stat-icon orange">
            <Workflow :size="19" />
          </div>
        </div>

        <div class="stat-value">—</div>
        <p class="stat-description">Production tracking not yet enabled</p>
      </article>
    </div>

    <div class="dashboard-grid">
      <article class="panel welcome-panel">
        <div class="welcome-content">
          <p class="eyebrow">CONTENT PRODUCTION</p>
          <h2>Turn your ideas into lessons.</h2>
          <p>
            Manage topics, create video projects, and orchestrate your
            production workflow from one place.
          </p>

          <a href="/codeacademy/topics" class="text-link">
            Explore your topics
            <ArrowRight :size="16" />
          </a>
        </div>

        <div class="welcome-art">
          <div class="art-circle circle-one"></div>
          <div class="art-circle circle-two"></div>
          <Clapperboard :size="76" :stroke-width="1.1" />
        </div>
      </article>

      <article class="panel activity-panel">
        <div class="panel-heading">
          <div>
            <h2>Recent activity</h2>
            <p>Your latest content projects</p>
          </div>

          <a href="/codeacademy/content" class="text-link">
            View all
            <ArrowRight :size="16" />
          </a>
        </div>

        <div v-if="loading" class="activity-empty">
          Loading content...
        </div>

        <div v-else-if="apiError" class="activity-empty">
          <strong>Unable to load activity</strong>
          <p>Check that the Studio API is running.</p>
        </div>

        <div v-else-if="recentContent.length === 0" class="activity-empty">
          <div class="empty-icon">
            <Workflow :size="21" />
          </div>
          <strong>No content pieces yet</strong>
          <p>Create your first video project to see it here.</p>
          <a href="/codeacademy/content" class="text-link">
            Create content
            <ArrowRight :size="16" />
          </a>
        </div>

        <div v-else class="recent-content-list">
          <a
            v-for="piece in recentContent"
            :key="piece.id"
            href="/codeacademy/content"
            class="recent-content-item"
          >
            <div class="recent-content-icon">
              <Clapperboard :size="18" />
            </div>

            <div class="recent-content-details">
              <strong>{{ piece.title }}</strong>
              <span>
                {{ formatLabel(piece.content_type) }}
                · {{ formatLabel(piece.status) }}
              </span>
            </div>

            <ArrowRight :size="16" class="recent-content-arrow" />
          </a>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.recent-content-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 12px;
}

.recent-content-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 10px;
  border-radius: 10px;
  text-decoration: none;
  color: var(--text-primary);
  transition: background 0.2s ease;
}

.recent-content-item:hover {
  background: var(--surface-hover);
}

.recent-content-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  color: var(--accent);
  background: var(--surface);
}

.recent-content-details {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.recent-content-details strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
}

.recent-content-details span {
  color: var(--text-muted);
  font-size: 11px;
  text-transform: capitalize;
}

.recent-content-arrow {
  flex-shrink: 0;
  color: var(--text-muted);
}
</style>
