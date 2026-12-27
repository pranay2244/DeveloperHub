
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  Lightbulb,
  RefreshCw,
} from 'lucide-vue-next'

import {
  getTopics,
  createTopic,
  updateTopic,
  deleteTopic,
} from '../api/topics'

import type { Topic } from '../types/topics'

const topics = ref<Topic[]>([])
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const search = ref('')

const modalOpen = ref(false)
const editingTopic = ref<Topic | null>(null)
const topicToDelete = ref<Topic | null>(null)

const form = ref({
  title: '',
  description: '',
})

const filteredTopics = computed(() => {
  const query = search.value.trim().toLowerCase()

  if (!query) return topics.value

  return topics.value.filter(topic =>
    topic.title.toLowerCase().includes(query) ||
    (topic.description ?? '').toLowerCase().includes(query),
  )
})

async function loadTopics() {
  loading.value = true
  error.value = ''

  try {
    topics.value = await getTopics()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Unable to load topics.'
  } finally {
    loading.value = false
  }
}

function openCreateModal() {
  editingTopic.value = null
  form.value = { title: '', description: '' }
  modalOpen.value = true
}

function openEditModal(topic: Topic) {
  editingTopic.value = topic
  form.value = {
    title: topic.title,
    description: topic.description ?? '',
  }
  modalOpen.value = true
}

async function saveTopic() {
  if (!form.value.title.trim() || saving.value) return

  saving.value = true
  error.value = ''

  try {
    const payload = {
      title: form.value.title.trim(),
      description: form.value.description.trim() || null,
    }

    if (editingTopic.value) {
      await updateTopic(editingTopic.value.id, payload)
    } else {
      await createTopic(payload)
    }

    modalOpen.value = false
    await loadTopics()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Unable to save topic.'
  } finally {
    saving.value = false
  }
}

async function confirmDelete() {
  if (!topicToDelete.value) return

  try {
    await deleteTopic(topicToDelete.value.id)
    topicToDelete.value = null
    await loadTopics()
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Unable to delete topic.'
  }
}

onMounted(loadTopics)
</script>

<template>
  <section class="topics-page">
    <div class="page-heading">
      <div>
        <p class="eyebrow">CONTENT LIBRARY</p>
        <h1>Topics</h1>
        <p class="page-description">
          Organise your ideas and build your learning content library.
        </p>
      </div>

      <button class="primary-button" @click="openCreateModal">
        <Plus :size="17" />
        New topic
      </button>
    </div>

    <div class="topics-toolbar">
      <div class="topic-count">
        <strong>{{ topics.length }}</strong>
        <span>{{ topics.length === 1 ? 'topic' : 'topics' }} in your library</span>
      </div>

      <label class="topic-search">
        <Search :size="17" />
        <input v-model="search" placeholder="Search topics..." />
      </label>
    </div>

    <div v-if="error" class="topics-error">
      {{ error }}
      <button @click="loadTopics">
        <RefreshCw :size="14" /> Retry
      </button>
    </div>

    <div v-if="loading" class="topics-state">
      <RefreshCw class="spin" :size="22" />
      <p>Loading your topics...</p>
    </div>

    <div v-else-if="filteredTopics.length" class="topics-grid">
      <article v-for="topic in filteredTopics" :key="topic.id" class="topic-card">
        <div class="topic-card-top">
          <div class="topic-icon">
            <Lightbulb :size="20" />
          </div>

          <div class="topic-actions">
            <button title="Edit topic" aria-label="Edit topic" @click="openEditModal(topic)">
              <Pencil :size="16" />
            </button>
            <button title="Delete topic" aria-label="Delete topic" @click="topicToDelete = topic">
              <Trash2 :size="16" />
            </button>
          </div>
        </div>

        <h2>{{ topic.title }}</h2>
        <p class="topic-description">
          {{ topic.description || 'No description added yet.' }}
        </p>

        <div class="topic-card-footer">
          <span class="topic-status">{{ topic.status }}</span>
          <span class="topic-date">
            Updated {{ new Date(topic.updated_at).toLocaleDateString() }}
          </span>
        </div>
      </article>
    </div>

    <div v-else-if="!search" class="topics-empty">
      <div class="empty-icon"><Lightbulb :size="24" /></div>
      <h2>Your content library starts here.</h2>
      <p>Create your first topic to start organising lesson ideas.</p>
      <button class="primary-button" @click="openCreateModal">
        <Plus :size="17" /> Create your first topic
      </button>
    </div>

    <div v-else class="topics-empty">
      <h2>No matching topics</h2>
      <p>Try another search term.</p>
    </div>

    <div v-if="modalOpen" class="modal-backdrop" @click.self="modalOpen = false">
      <form class="topic-modal" @submit.prevent="saveTopic">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">CONTENT LIBRARY</p>
            <h2>{{ editingTopic ? 'Edit topic' : 'Create a topic' }}</h2>
          </div>
          <button type="button" class="modal-close" @click="modalOpen = false">
            <X :size="19" />
          </button>
        </div>

        <label class="form-field">
          <span>Topic title</span>
          <input v-model="form.title" required maxlength="255" placeholder="e.g. Java Fundamentals" />
        </label>

        <label class="form-field">
          <span>Description <small>(optional)</small></span>
          <textarea v-model="form.description" rows="4" placeholder="What will you teach in this topic?" />
        </label>

        <div class="modal-actions">
          <button type="button" class="secondary-button" @click="modalOpen = false">
            Cancel
          </button>
          <button type="submit" class="primary-button" :disabled="saving || !form.title.trim()">
            {{ saving ? 'Saving...' : editingTopic ? 'Save changes' : 'Create topic' }}
          </button>
        </div>
      </form>
    </div>

    <div v-if="topicToDelete" class="modal-backdrop" @click.self="topicToDelete = null">
      <div class="topic-modal delete-modal">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">CONFIRM ACTION</p>
            <h2>Delete topic?</h2>
          </div>
          <button class="modal-close" @click="topicToDelete = null">
            <X :size="19" />
          </button>
        </div>

        <p>
          Are you sure you want to delete
          <strong>{{ topicToDelete.title }}</strong>?
          This action cannot be undone.
        </p>

        <div class="modal-actions">
          <button class="secondary-button" @click="topicToDelete = null">
            Cancel
          </button>
          <button class="danger-button" @click="confirmDelete">
            <Trash2 :size="16" /> Delete topic
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
