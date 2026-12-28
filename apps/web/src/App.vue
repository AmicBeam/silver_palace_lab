<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, type Component } from 'vue'
import meta from '../../../packages/engine/src/data/meta.json'
import { createPagePrefetcher } from './composables/pagePrefetch'
import { activePage, openSharedPage, pageLoadingProgress, setTheme, settingsOpen, theme, type NavPage } from './composables/workspaceNavigation'
import PageLoadStatus from './components/PageLoadStatus.vue'
import RotationSkillDialog from './components/RotationSkillDialog.vue'
import { loadWithProgress, shellProgress } from './loadingProgress'
import { canPublish, publishDialog, refreshPublications } from './composables/plazaPublishing'
import { shortSharesEnabled, structuredToySharing } from './storage/shareLocation'

const loadWorkspace = () => import('./composables/useLabStore')
const updateDate = __SITE_BUILD_DATE__
const notesOpen = ref(false)
const feedbackOpen = ref(false)
const feedbackAvailable = shortSharesEnabled || structuredToySharing || import.meta.env.DEV
type PageModule = { default: Component }

const pageLoaders = {
  plaza: () => import('./components/PlazaView.vue'),
  optimizer: () => import('./components/OptimizerPage.vue'),
  build: () => import('./components/BuildWorkspaceView.vue'),
  timeline: () => import('./components/TimelineView.vue'),
  catalog: () => import('./components/CatalogView.vue'),
} satisfies Record<NavPage, () => Promise<PageModule>>

const pageModules = new Map<NavPage, Promise<PageModule>>()
const loadedPages = new Set<NavPage>()
const prefetchAttempts = new Set<NavPage>()
let firstPageLoad = true
const pagePrefetch = createPagePrefetcher(() => {
  if (activePage.value === 'optimizer' || !loadedPages.has(activePage.value)) return
  const next = navItems.find(({ id }) => !pageModules.has(id) && !prefetchAttempts.has(id))
  if (!next) return

  prefetchAttempts.add(next.id)
  return () => getPageModule(next.id)
})

function getPageModule(page: NavPage): Promise<PageModule> {
  const cached = pageModules.get(page)
  if (cached) return cached

  const request = pageLoaders[page]().then((view) => {
    loadedPages.add(page)
    return view
  }, (error) => {
    pageModules.delete(page)
    throw error
  })
  pageModules.set(page, request)
  return request
}

function loadPage(page: NavPage) {
  return defineAsyncComponent({
    loader: async () => {
      const start = firstPageLoad ? shellProgress : 0
      firstPageLoad = false
      pageLoadingProgress[page] = start
      await nextTick()
      return loadWithProgress(async () => {
        if (page === 'optimizer') return (await getPageModule(page)).default
        const [view, { useLabStore }] = await Promise.all([getPageModule(page), loadWorkspace()])
        void useLabStore().initFromIndexedDb()
        pagePrefetch.schedule()
        return view.default
      }, (completed, total) => {
        pageLoadingProgress[page] = start + Math.floor(completed * (100 - start) / total)
      })
    },
    loadingComponent: PageLoadStatus,
    errorComponent: PageLoadStatus,
    delay: 0,
  })
}

const pages = {
  plaza: loadPage('plaza'),
  optimizer: loadPage('optimizer'),
  build: loadPage('build'),
  timeline: loadPage('timeline'),
  catalog: loadPage('catalog'),
} satisfies Record<NavPage, Component>
const currentPage = computed(() => pages[activePage.value])

const PublishPlazaModal = canPublish
  ? defineAsyncComponent(() => import('./components/PublishPlazaModal.vue'))
  : null
onMounted(() => { void refreshPublications() })
const SettingsModal = defineAsyncComponent(() => import('./components/SettingsModal.vue'))
const MechanicsNotesDialog = defineAsyncComponent(() => import('./components/MechanicsNotesDialog.vue'))
const FeedbackDialog = defineAsyncComponent(() => import('./components/FeedbackDialog.vue'))

const navItems: Array<{ id: NavPage; label: string }> = [
  { id: 'plaza', label: '轴广场' },
  { id: 'optimizer', label: '仓库与寻优' },
  { id: 'build', label: '配装工作台' },
  { id: 'timeline', label: '排轴时间轴' },
  { id: 'catalog', label: '图鉴与连招' },
]

onMounted(() => window.addEventListener('hashchange', openSharedPage))
onUnmounted(() => {
  pagePrefetch.stop()
  window.removeEventListener('hashchange', openSharedPage)
})
</script>

<template>
  <div class="app-shell">
    <header class="topbar" :class="{ 'topbar-with-feedback': feedbackAvailable }">
      <div class="brand">
        <span>白银之城排轴实验室</span>
        <span class="brand-badge">
          {{ meta.gameVersion }} · <time :datetime="updateDate" title="网站更新日期（北京时间）">{{ updateDate }}</time>
        </span>
      </div>

      <nav class="nav-tabs" aria-label="主导航">
        <button
          v-for="item in navItems"
          :key="item.id"
          type="button"
          class="nav-tab"
          :class="{ active: activePage === item.id }"
          :aria-current="activePage === item.id ? 'page' : undefined"
          @click="activePage = item.id"
        >
          <span>{{ item.label }}</span>
        </button>
      </nav>

      <div class="topbar-actions">
        <button
          type="button"
          class="btn btn-sm"
          @click="setTheme(theme === 'light' ? 'dark' : 'light')"
        >
          {{ theme === 'light' ? '夜间模式' : '浅色模式' }}
        </button>
        <button type="button" class="btn btn-sm" @click="settingsOpen = true">设置</button>
        <button type="button" class="btn btn-sm btn-danger" aria-haspopup="dialog" @click="notesOpen = true">待确认机制</button>
        <button v-if="feedbackAvailable" type="button" class="btn btn-sm" aria-haspopup="dialog" @click="feedbackOpen = true">反馈</button>
      </div>
    </header>

    <main class="main-container">
      <component :is="currentPage" />
    </main>

    <div class="corner-actions">
      <RotationSkillDialog />
    </div>

    <SettingsModal v-if="settingsOpen" />
    <PublishPlazaModal v-if="PublishPlazaModal && publishDialog" />
    <MechanicsNotesDialog v-if="notesOpen" @close="notesOpen = false" />
    <FeedbackDialog v-if="feedbackOpen" :show-submission="!structuredToySharing" @close="feedbackOpen = false" />
  </div>
</template>

<style scoped>
.main-container { padding-bottom: 60px; }
.corner-actions {
  position: fixed;
  right: max(12px, env(safe-area-inset-right));
  bottom: max(12px, env(safe-area-inset-bottom));
  z-index: 35;
  display: flex;
  align-items: center;
  gap: 8px;
}

@media (max-width: 960px) {
  .topbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px 10px;
    height: auto;
    padding: 8px 12px;
  }
  .topbar .brand { grid-row: 1; grid-column: 1; min-width: 0; }
  .topbar-actions { grid-row: 1; grid-column: 2; justify-content: flex-end; }
  .topbar-actions .btn { white-space: nowrap; }
  .nav-tabs { grid-row: 2; grid-column: 1 / -1; min-width: 0; }
}

@media (max-width: 420px) {
  .topbar-with-feedback { grid-template-columns: minmax(0, 1fr); }
  .topbar-with-feedback .topbar-actions { grid-row: 2; grid-column: 1; justify-content: flex-start; }
  .topbar-with-feedback .nav-tabs { grid-row: 3; }
}

@media (max-width: 540px) {
  .topbar .brand { flex-wrap: wrap; gap: 3px; white-space: normal; font-size: 13px; }
  .brand-badge time { white-space: nowrap; }
}
</style>
