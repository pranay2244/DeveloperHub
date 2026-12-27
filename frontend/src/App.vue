<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import DashboardView from './modules/codeacademy/views/DashboardView.vue'
import TopicsView from './modules/codeacademy/views/TopicsView.vue'
import ContentView from './modules/codeacademy/views/ContentView.vue'
import ProductionView from './modules/codeacademy/views/ProductionView.vue'

type ModuleId = 'gamecut' | 'codeacademy'
type ServiceState = 'checking' | 'online' | 'offline'

const activeModule = ref<ModuleId | null>(null)
const currentPath = ref(window.location.pathname)
const gameCutState = ref<ServiceState>('checking')
const codeAcademyState = ref<ServiceState>('checking')
const lastChecked = ref<Date | null>(null)

const moduleDetails = {
  gamecut: {
    name: 'GameCut',
    eyebrow: 'VIDEO PRODUCTION',
    description: 'Turn raw gameplay recordings into polished videos with an AI-assisted editing workflow.',
    port: '8001',
    endpoint: '/api/gamecut/health',
    features: ['Recording library', 'Production workflows', 'Human vision review', 'Transcription and evidence'],
    initials: 'GC',
  },
  codeacademy: {
    name: 'CodeAcademy',
    eyebrow: 'LEARNING STUDIO',
    description: 'Plan, produce and manage structured technical learning content from one workspace.',
    port: '8000',
    endpoint: '/api/codeacademy/health',
    features: ['Topic management', 'Content production', 'Lesson presentations', 'Publishing workflow'],
    initials: 'CA',
  },
} as const

const currentModule = computed(() => activeModule.value ? moduleDetails[activeModule.value] : null)
const codeAcademyView = computed(() => {
  const path = currentPath.value
  if (path.endsWith('/topics')) return TopicsView
  if (path.endsWith('/content')) return ContentView
  if (path.endsWith('/production')) return ProductionView
  return DashboardView
})

let refreshTimer: ReturnType<typeof setInterval> | undefined

async function checkService(endpoint: string): Promise<ServiceState> {
  try {
    const response = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(3500) })
    return response.ok ? 'online' : 'offline'
  } catch {
    return 'offline'
  }
}

async function refreshServices() {
  const [gamecut, codeacademy] = await Promise.all([
    checkService(moduleDetails.gamecut.endpoint),
    checkService(moduleDetails.codeacademy.endpoint),
  ])
  gameCutState.value = gamecut
  codeAcademyState.value = codeacademy
  lastChecked.value = new Date()
}

function openModule(module: ModuleId) {
  window.history.pushState({ module }, '', `/${module}`)
  handlePopState()
}

function navigateCodeAcademy(path: string) {
  window.history.pushState({}, '', path)
  handlePopState()
}

function goHome() {
  window.history.pushState({}, '', '/')
  handlePopState()
}

function handlePopState() {
  currentPath.value = window.location.pathname
  const segment = currentPath.value.split('/').filter(Boolean)[0]
  activeModule.value = segment === 'gamecut' || segment === 'codeacademy' ? segment : null
}

function stateLabel(state: ServiceState) {
  return state === 'online' ? 'Online' : state === 'checking' ? 'Checking' : 'Offline'
}

onMounted(() => {
  handlePopState()
  window.addEventListener('popstate', handlePopState)
  void refreshServices()
  refreshTimer = setInterval(() => void refreshServices(), 15000)
})

onUnmounted(() => {
  window.removeEventListener('popstate', handlePopState)
  if (refreshTimer) clearInterval(refreshTimer)
})
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <button class="brand" type="button" @click="goHome" aria-label="DeveloperHub home">
        <span class="brand-mark"><span></span><span></span><span></span></span>
        <span class="brand-name">developer<span>hub</span></span>
      </button>

      <div class="sidebar-label">WORKSPACE</div>
      <nav class="primary-nav" aria-label="Main navigation">
        <button class="nav-item" :class="{ active: !activeModule }" @click="goHome">
          <span class="nav-icon">⌂</span><span>Overview</span>
        </button>
        <button class="nav-item" :class="{ active: activeModule === 'gamecut' }" @click="openModule('gamecut')">
          <span class="nav-icon nav-icon-gamecut">▶</span><span>GameCut</span>
          <span class="nav-indicator" :class="gameCutState"></span>
        </button>
        <button class="nav-item" :class="{ active: activeModule === 'codeacademy' }" @click="openModule('codeacademy')">
          <span class="nav-icon nav-icon-academy">⌘</span><span>CodeAcademy</span>
          <span class="nav-indicator" :class="codeAcademyState"></span>
        </button>
      </nav>

      <div class="sidebar-bottom">
        <div class="node-card">
          <div class="node-topline"><span class="node-dot"></span><span>HOST MACHINE</span></div>
          <strong>Mac mini</strong>
          <span class="node-caption">Shared development node</span>
        </div>
        <div class="sidebar-footer"><span class="footer-pulse"></span> Local network workspace</div>
      </div>
    </aside>

    <main class="main-area">
      <header class="topbar">
        <div class="breadcrumbs"><span>Workspace</span><span class="crumb-slash">/</span><strong>{{ currentModule?.name ?? 'Overview' }}</strong></div>
        <div class="topbar-right">
          <span class="network-status"><span class="network-dot"></span> LAN connected</span>
          <div class="avatar" title="Developer workspace">D</div>
        </div>
      </header>

      <div v-if="!currentModule" class="page-content">
        <section class="welcome-row">
          <div>
            <div class="eyebrow"><span class="eyebrow-line"></span> YOUR DEVELOPMENT WORKSPACE</div>
            <h1>Build something<br /><span>great today.</span></h1>
            <p class="welcome-copy">One place for the tools and projects you're building. Pick up where you left off.</p>
          </div>
          <div class="welcome-orbit" aria-hidden="true">
            <div class="orbit orbit-one"></div><div class="orbit orbit-two"></div>
            <div class="orbit-core"><span class="brand-mark large"><span></span><span></span><span></span></span></div>
            <span class="orbit-node node-a"></span><span class="orbit-node node-b"></span><span class="orbit-node node-c"></span>
          </div>
        </section>

        <section class="section-block">
          <div class="section-heading">
            <div><div class="eyebrow">YOUR PROJECTS</div><h2>Workspaces</h2></div>
            <span class="section-meta">02 PROJECTS</span>
          </div>
          <div class="project-grid">
            <article class="project-card gamecut-card">
              <div class="card-top">
                <div class="project-symbol gamecut-symbol"><span>▶</span></div>
                <span class="project-tag">MEDIA · AI</span>
              </div>
              <div class="project-copy">
                <h3>GameCut</h3>
                <p>From gameplay capture to finished video. Your editing and production workspace.</p>
              </div>
              <div class="feature-list"><span>Recording library</span><span>Production pipeline</span><span>Vision review</span></div>
              <div class="card-bottom">
                <div class="service-state"><span class="state-dot" :class="gameCutState"></span><span>API {{ stateLabel(gameCutState) }}</span></div>
                <button class="open-button" @click="openModule('gamecut')">Open workspace <span>↗</span></button>
              </div>
            </article>

            <article class="project-card academy-card">
              <div class="card-top">
                <div class="project-symbol academy-symbol"><span>⌘</span></div>
                <span class="project-tag">EDUCATION · CONTENT</span>
              </div>
              <div class="project-copy">
                <h3>CodeAcademy</h3>
                <p>Shape technical knowledge into lessons, courses and learning content.</p>
              </div>
              <div class="feature-list"><span>Topic management</span><span>Content studio</span><span>Lesson workflow</span></div>
              <div class="card-bottom">
                <div class="service-state"><span class="state-dot" :class="codeAcademyState"></span><span>API {{ stateLabel(codeAcademyState) }}</span></div>
                <button class="open-button" @click="openModule('codeacademy')">Open workspace <span>↗</span></button>
              </div>
            </article>
          </div>
        </section>

        <section class="section-block system-section">
          <div class="section-heading">
            <div><div class="eyebrow">LOCAL INFRASTRUCTURE</div><h2>System status</h2></div>
            <span class="section-meta">{{ lastChecked ? `CHECKED ${lastChecked.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'CHECKING SERVICES' }}</span>
          </div>
          <div class="system-panel">
            <div class="system-item">
              <div class="system-icon hub-icon">◈</div>
              <div class="system-info"><strong>DeveloperHub UI</strong><span>Vue · Vite development server</span></div>
              <span class="system-port">:5173</span><span class="system-live"><i></i> Running</span>
            </div>
            <div class="system-item">
              <div class="system-icon gamecut-icon">▶</div>
              <div class="system-info"><strong>GameCut API</strong><span>FastAPI · Independent process</span></div>
              <span class="system-port">:8001</span><span class="system-live" :class="{ offline: gameCutState === 'offline' }"><i></i>{{ stateLabel(gameCutState) }}</span>
            </div>
            <div class="system-item">
              <div class="system-icon academy-icon">⌘</div>
              <div class="system-info"><strong>CodeAcademy API</strong><span>FastAPI · Independent process</span></div>
              <span class="system-port">:8000</span><span class="system-live" :class="{ offline: codeAcademyState === 'offline' }"><i></i>{{ stateLabel(codeAcademyState) }}</span>
            </div>
          </div>
          <p class="status-note">Service checks run automatically every 15 seconds. Backend status is checked through the local Vite proxy.</p>
        </section>
      </div>

      <div v-else class="page-content module-page">
        <button class="back-link" @click="goHome">← Back to overview</button>
        <div class="module-hero" :class="`${activeModule}-hero`">
          <div class="module-monogram">{{ currentModule.initials }}</div>
          <div>
            <div class="eyebrow">{{ currentModule.eyebrow }}</div>
            <h1>{{ currentModule.name }}</h1>
            <p>{{ currentModule.description }}</p>
          </div>
        </div>
        <section v-if="activeModule === 'codeacademy'" class="codeacademy-workspace">
          <nav class="codeacademy-nav" aria-label="CodeAcademy navigation">
            <button :class="{ active: codeAcademyView === DashboardView }" @click="navigateCodeAcademy('/codeacademy')">Overview</button>
            <button :class="{ active: codeAcademyView === TopicsView }" @click="navigateCodeAcademy('/codeacademy/topics')">Topics</button>
            <button :class="{ active: codeAcademyView === ContentView }" @click="navigateCodeAcademy('/codeacademy/content')">Content</button>
            <button :class="{ active: codeAcademyView === ProductionView }" @click="navigateCodeAcademy('/codeacademy/production')">Production</button>
          </nav>
          <component :is="codeAcademyView" />
        </section>
        <section v-else class="section-block module-details">
          <div class="section-heading"><div><div class="eyebrow">MODULE OVERVIEW</div><h2>Workspace services</h2></div></div>
          <div class="module-panel">
            <div class="module-panel-row"><span>Backend endpoint</span><code>127.0.0.1:{{ currentModule.port }}</code></div>
            <div class="module-panel-row"><span>Connection</span><strong :class="(activeModule === 'gamecut' ? gameCutState : codeAcademyState)">{{ stateLabel(activeModule === 'gamecut' ? gameCutState : codeAcademyState) }}</strong></div>
          </div>
          <div class="section-heading feature-heading"><div><div class="eyebrow">CAPABILITIES</div><h2>Inside this workspace</h2></div></div>
          <div class="capability-grid"><div v-for="feature in currentModule.features" :key="feature" class="capability"><span class="capability-check">↗</span>{{ feature }}</div></div>
          <div v-if="activeModule === 'gamecut'" class="vision-review-launch">
            <div><strong>Human Vision Review</strong><p>Review gameplay clips, annotate events and save verified observations.</p></div>
            <a href="/gamecut/vision-review/index.html">Open Vision Review ↗</a>
          </div>
          <div class="coming-soon"><span class="coming-icon">✳</span><div><strong>Workspace integration is next</strong><p>The hub shell is in place. Existing project screens and workflows will be connected here incrementally, without merging the two repositories or backend processes.</p></div></div>
        </section>
      </div>
    </main>
  </div>
</template>

<style>
.codeacademy-workspace { width: 100%; }
.vision-review-launch { display: flex; align-items: center; justify-content: space-between; gap: 18px; margin-top: 22px; padding: 20px; border: 1px solid #303849; border-radius: 10px; background: #151922; }
.vision-review-launch strong { color: #e5e7eb; font-size: 14px; }
.vision-review-launch p { margin: 6px 0 0; color: #929aaa; font-size: 12px; }
.vision-review-launch a { color: #a5b4fc; font-size: 12px; font-weight: 700; white-space: nowrap; }
@media (max-width: 650px) { .vision-review-launch { align-items: flex-start; flex-direction: column; } }
.codeacademy-nav { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 22px; }
.codeacademy-nav button { padding: 9px 14px; border: 1px solid #252b37; border-radius: 7px; color: #aeb6c5; background: #151922; cursor: pointer; font: inherit; font-size: 12px; }
.codeacademy-nav button.active, .codeacademy-nav button:hover { color: #c7d2fe; border-color: #6366f1; background: #242640; }
</style>
