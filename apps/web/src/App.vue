<script setup lang="ts">
import { onMounted } from 'vue'
import { DATA_META } from '@sp-lab/engine'
import { useLabStore, type NavPage } from './composables/useLabStore'
import BuildView from './components/BuildView.vue'
import TimelineView from './components/TimelineView.vue'
import PlazaView from './components/PlazaView.vue'
import OptimizerView from './components/OptimizerView.vue'
import CatalogView from './components/CatalogView.vue'
import SettingsModal from './components/SettingsModal.vue'
import PublishPlazaModal from './components/PublishPlazaModal.vue'
import WorkspacePlanBar from './components/WorkspacePlanBar.vue'

const store = useLabStore()

const navItems: Array<{ id: NavPage; label: string }> = [
  { id: 'plaza', label: '轴广场' },
  { id: 'optimizer', label: '仓库与寻优' },
  { id: 'build', label: '配装工作台' },
  { id: 'timeline', label: '排轴时间轴' },
  { id: 'catalog', label: '图鉴与连招' },
]

onMounted(() => {
  store.initFromIndexedDb()
})
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span>白银之城排轴实验室</span>
        <span class="brand-badge">{{ DATA_META.gameVersion }} · 假想实验</span>
      </div>

      <nav class="nav-tabs" aria-label="主导航">
        <button
          v-for="item in navItems"
          :key="item.id"
          type="button"
          class="nav-tab"
          :class="{ active: store.activePage.value === item.id }"
          @click="store.activePage.value = item.id"
        >
          <span>{{ item.label }}</span>
        </button>
      </nav>

      <div class="topbar-actions">
        <button
          type="button"
          class="btn btn-sm"
          @click="store.setTheme(store.theme.value === 'light' ? 'dark' : 'light')"
        >
          {{ store.theme.value === 'light' ? '夜间模式' : '浅色模式' }}
        </button>
        <button type="button" class="btn btn-sm" @click="store.settingsOpen.value = true">设置</button>
      </div>
    </header>

    <main class="main-container">
      <WorkspacePlanBar v-if="store.activePage.value === 'build' || store.activePage.value === 'timeline'" />
      <BuildView v-if="store.activePage.value === 'build'" />
      <TimelineView v-else-if="store.activePage.value === 'timeline'" />
      <PlazaView v-else-if="store.activePage.value === 'plaza'" />
      <OptimizerView v-else-if="store.activePage.value === 'optimizer'" />
      <CatalogView v-else />
    </main>

    <SettingsModal />
    <PublishPlazaModal />
  </div>
</template>
