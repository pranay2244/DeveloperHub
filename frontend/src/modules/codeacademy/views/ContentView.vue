
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  Clapperboard,
  RefreshCw,
  Clock3,
} from 'lucide-vue-next'

import { getTopics } from '../api/topics'
import {
  getContentPieces,
  createContentPiece,
  updateContentPiece,
  deleteContentPiece,
} from '../api/content'

import type { Topic } from '../types/topics'
import type {
  ContentPiece,
  ContentType,
  ContentStatus,
} from '../types/content'

const topics = ref<Topic[]>([])
const contentPieces = ref<ContentPiece[]>([])

const loading = ref(true)
const saving = ref(false)
const error = ref('')
const search = ref('')
const selectedType = ref('')
const selectedStatus = ref('')

const modalOpen = ref(false)
const editingContent = ref<ContentPiece | null>(null)
const contentToDelete = ref<ContentPiece | null>(null)

const form = ref({
  topic_id: '',
  title: '',
  description: '',
  content_type: 'long_form' as ContentType,
  target_duration_seconds: '',
  status: 'idea' as ContentStatus,
})

const statusOptions: { value: ContentStatus; label: string }[] = [
  { value: 'idea', label: 'Idea' },
  { value: 'planned', label: 'Planned' },
  { value: 'in_production', label: 'In production' },
  { value: 'completed', label: 'Completed' },
  { value: 'published', label: 'Published' },
  { value: 'archived', label: 'Archived' },
]

const filteredContent = computed(() => {
  const query = search.value.trim().toLowerCase()

  return contentPieces.value.filter(piece => {
    const topic = topics.value.find(t => t.id === piece.topic_id)

    const matchesSearch =
      !query ||
      piece.title.toLowerCase().includes(query) ||
      (piece.description ?? '').toLowerCase().includes(query) ||
      (topic?.title ?? '').toLowerCase().includes(query)

    const matchesType =
      !selectedType.value ||
      piece.content_type === selectedType.value

    const matchesStatus =
      !selectedStatus.value ||
      piece.status === selectedStatus.value

    return matchesSearch && matchesType && matchesStatus
  })
})

const contentCount = computed(() => contentPieces.value.length)

function topicName(topicId: number) {
  return topics.value.find(t => t.id === topicId)?.title ?? 'Unknown topic'
}

function formatDuration(seconds: number | null) {
  if (seconds === null) return 'Not specified'

  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60

  if (!minutes) return `${remainingSeconds}s`
  if (!remainingSeconds) return `${minutes} min`

  return `${minutes}m ${remainingSeconds}s`
}

function formatLabel(value: string) {
  return value.replaceAll('_', ' ')
}

async function loadContent() {
  loading.value = true
  error.value = ''

  try {
    const [topicResults, contentResults] = await Promise.all([
      getTopics(),
      getContentPieces({ limit: 100 }),
    ])

    topics.value = topicResults
    contentPieces.value = contentResults
  } catch (err) {
    error.value =
      err instanceof Error ? err.message : 'Unable to load content.'
  } finally {
    loading.value = false
  }
}

function resetForm() {
  form.value = {
    topic_id: topics.value[0] ? String(topics.value[0].id) : '',
    title: '',
    description: '',
    content_type: 'long_form',
    target_duration_seconds: '',
    status: 'idea',
  }
}

function openCreateModal() {
  editingContent.value = null
  resetForm()
  modalOpen.value = true
}

function openEditModal(piece: ContentPiece) {
  editingContent.value = piece

  form.value = {
    topic_id: String(piece.topic_id),
    title: piece.title,
    description: piece.description ?? '',
    content_type: piece.content_type,
    target_duration_seconds:
      piece.target_duration_seconds === null
        ? ''
        : String(piece.target_duration_seconds),
    status: piece.status,
  }

  modalOpen.value = true
}

async function saveContent() {
  if (
    !form.value.title.trim() ||
    !form.value.topic_id ||
    saving.value
  ) {
    return
  }

  saving.value = true
  error.value = ''

  try {
    const payload = {
      topic_id: Number(form.value.topic_id),
      title: form.value.title.trim(),
      description: form.value.description.trim() || null,
      content_type: form.value.content_type,
      target_duration_seconds:
        form.value.target_duration_seconds === ''
          ? null
          : Number(form.value.target_duration_seconds),
    }

    if (editingContent.value) {
      await updateContentPiece(editingContent.value.id, {
        ...payload,
        status: form.value.status,
      })
    } else {
      await createContentPiece(payload)
    }

    modalOpen.value = false
    await loadContent()
  } catch (err) {
    error.value =
      err instanceof Error ? err.message : 'Unable to save content.'
  } finally {
    saving.value = false
  }
}

async function confirmDelete() {
  if (!contentToDelete.value) return

  try {
    await deleteContentPiece(contentToDelete.value.id)
    contentToDelete.value = null
    await loadContent()
  } catch (err) {
    error.value =
      err instanceof Error ? err.message : 'Unable to delete content.'
  }
}

onMounted(loadContent)
</script>

<template>
  <section class="topics-page">
    <div class="page-heading">
      <div>
        <p class="eyebrow">CONTENT LIBRARY</p>
        <h1>Content</h1>
        <p class="page-description">
          Manage your lessons, demos and short-form videos.
        </p>
      </div>

      <button
        class="primary-button"
        :disabled="topics.length === 0"
        @click="openCreateModal"
      >
        <Plus :size="17" />
        New content
      </button>
    </div>

    <div class="topics-toolbar">
      <div class="topic-count">
        <strong>{{ contentCount }}</strong>
        <span>{{ contentCount === 1 ? 'content piece' : 'content pieces' }}</span>
      </div>

      <div class="content-filters">
        <label class="topic-search">
          <Search :size="17" />
          <input v-model="search" placeholder="Search content..." />
        </label>

        <select v-model="selectedType" class="content-filter">
          <option value="">All types</option>
          <option value="long_form">Long-form</option>
          <option value="short">Short</option>
          <option value="demo">Demo</option>
        </select>

        <select v-model="selectedStatus" class="content-filter">
          <option value="">All statuses</option>
          <option
            v-for="status in statusOptions"
            :key="status.value"
            :value="status.value"
          >
            {{ status.label }}
          </option>
        </select>
      </div>
    </div>

    <div v-if="error" class="topics-error">
      {{ error }}
      <button @click="loadContent">
        <RefreshCw :size="14" /> Retry
      </button>
    </div>

    <div v-if="loading" class="topics-state">
      <RefreshCw class="spin" :size="22" />
      <p>Loading your content...</p>
    </div>

    <div v-else-if="filteredContent.length" class="content-grid">
      <article
        v-for="piece in filteredContent"
        :key="piece.id"
        class="content-card"
      >
        <div class="topic-card-top">
          <div class="content-icon">
            <Clapperboard :size="20" />
          </div>

          <div class="topic-actions">
            <button
              title="Edit content"
              aria-label="Edit content"
              @click="openEditModal(piece)"
            >
              <Pencil :size="16" />
            </button>
            <button
              title="Delete content"
              aria-label="Delete content"
              @click="contentToDelete = piece"
            >
              <Trash2 :size="16" />
            </button>
          </div>
        </div>

        <div class="content-card-meta">
          <span class="content-type">{{ formatLabel(piece.content_type) }}</span>
          <span class="content-topic">{{ topicName(piece.topic_id) }}</span>
        </div>

        <h2>{{ piece.title }}</h2>

        <p class="topic-description">
          {{ piece.description || 'No description added yet.' }}
        </p>

        <div class="content-card-footer">
          <span class="topic-status">
            {{ formatLabel(piece.status) }}
          </span>

          <span class="content-duration">
            <Clock3 :size="13" />
            {{ formatDuration(piece.target_duration_seconds) }}
          </span>
        </div>
      </article>
    </div>

    <div v-else-if="!contentPieces.length" class="topics-empty">
      <div class="empty-icon">
        <Clapperboard :size="24" />
      </div>
      <h2>Your content workspace starts here.</h2>
      <p>Create a lesson, demo or short video under one of your topics.</p>

      <button
        v-if="topics.length"
        class="primary-button"
        @click="openCreateModal"
      >
        <Plus :size="17" /> Create your first content piece
      </button>

      <p v-else>
        Create a topic first before adding content.
      </p>
    </div>

    <div v-else class="topics-empty">
      <h2>No matching content</h2>
      <p>Try changing your search or filters.</p>
    </div>

    <!-- Create / Edit modal -->
    <div
      v-if="modalOpen"
      class="modal-backdrop"
      @click.self="modalOpen = false"
    >
      <form class="topic-modal" @submit.prevent="saveContent">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">CONTENT LIBRARY</p>
            <h2>
              {{ editingContent ? 'Edit content' : 'Create content' }}
            </h2>
          </div>

          <button
            type="button"
            class="modal-close"
            @click="modalOpen = false"
          >
            <X :size="19" />
          </button>
        </div>

        <label class="form-field">
          <span>Topic</span>
          <select v-model="form.topic_id" required>
            <option disabled value="">Select a topic</option>
            <option
              v-for="topic in topics"
              :key="topic.id"
              :value="String(topic.id)"
            >
              {{ topic.title }}
            </option>
          </select>
        </label>

        <label class="form-field">
          <span>Content title</span>
          <input
            v-model="form.title"
            required
            maxlength="255"
            placeholder="e.g. Java: Your First Program"
          />
        </label>

        <label class="form-field">
          <span>Description <small>(optional)</small></span>
          <textarea
            v-model="form.description"
            rows="3"
            placeholder="What will this video cover?"
          />
        </label>

        <div class="content-form-row">
          <label class="form-field">
            <span>Content type</span>
            <select v-model="form.content_type">
              <option value="long_form">Long-form</option>
              <option value="short">Short</option>
              <option value="demo">Demo</option>
            </select>
          </label>

          <label class="form-field">
            <span>Target duration (seconds)</span>
            <input
              v-model="form.target_duration_seconds"
              type="number"
              min="1"
              step="1"
              placeholder="e.g. 480"
            />
          </label>
        </div>

        <label v-if="editingContent" class="form-field">
          <span>Status</span>
          <select v-model="form.status">
            <option
              v-for="status in statusOptions"
              :key="status.value"
              :value="status.value"
            >
              {{ status.label }}
            </option>
          </select>
        </label>

        <div class="modal-actions">
          <button
            type="button"
            class="secondary-button"
            @click="modalOpen = false"
          >
            Cancel
          </button>

          <button
            type="submit"
            class="primary-button"
            :disabled="
              saving ||
              !form.title.trim() ||
              !form.topic_id ||
              (
                form.target_duration_seconds !== '' &&
                (
                  !Number.isInteger(Number(form.target_duration_seconds)) ||
                  Number(form.target_duration_seconds) <= 0
                )
              )
            "
          >
            {{
              saving
                ? 'Saving...'
                : editingContent
                  ? 'Save changes'
                  : 'Create content'
            }}
          </button>
        </div>
      </form>
    </div>

    <!-- Delete confirmation -->
    <div
      v-if="contentToDelete"
      class="modal-backdrop"
      @click.self="contentToDelete = null"
    >
      <div class="topic-modal delete-modal">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">CONFIRM ACTION</p>
            <h2>Delete content?</h2>
          </div>

          <button
            class="modal-close"
            @click="contentToDelete = null"
          >
            <X :size="19" />
          </button>
        </div>

        <p>
          Are you sure you want to delete
          <strong>{{ contentToDelete.title }}</strong>?
          This action cannot be undone.
        </p>

        <div class="modal-actions">
          <button
            class="secondary-button"
            @click="contentToDelete = null"
          >
            Cancel
          </button>

          <button class="danger-button" @click="confirmDelete">
            <Trash2 :size="16" /> Delete content
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.content-filters {
  display: flex;
  align-items: center;
  gap: 10px;
}

.content-filter,
.form-field select {
  min-height: 39px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  outline: none;
  color: var(--text-primary);
  background: var(--surface);
  font: inherit;
  font-size: 12px;
}

.content-filter:focus,
.form-field select:focus {
  border-color: var(--accent);
}

.content-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: 18px;
}

.content-card {
  min-width: 0;
  padding: 21px;
  border: 1px solid var(--border);
  border-radius: 13px;
  background: var(--surface);
  transition: border-color 160ms ease, transform 160ms ease;
}

.content-card:hover {
  border-color: var(--accent);
  transform: translateY(-2px);
}

.content-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  color: #93c5fd;
  background: #1d4e783d;
}

.content-card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 19px;
}

.content-type,
.content-topic {
  padding: 5px 8px;
  border-radius: 5px;
  font-size: 10px;
  text-transform: capitalize;
}

.content-type {
  color: #c4b5fd;
  background: #51408b38;
}

.content-topic {
  color: var(--text-muted);
  background: var(--surface-hover);
}

.content-card h2 {
  margin: 15px 0 8px;
  color: var(--text-primary);
  font-size: 17px;
}

.content-card-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 22px;
  padding-top: 15px;
  border-top: 1px solid var(--border);
}

.content-duration {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-muted);
  font-size: 11px;
}

.content-form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.form-field select {
  width: 100%;
}

@media (max-width: 850px) {
  .content-filters {
    flex-wrap: wrap;
  }
}

@media (max-width: 600px) {
  .content-form-row {
    grid-template-columns: 1fr;
    gap: 0;
  }
}
</style>
