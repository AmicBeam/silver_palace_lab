<script setup lang="ts">
import { onMounted } from 'vue'
import { DATA_META } from '@sp-lab/engine'
import { useLabStore, type NavPage } from './composables/useLabStore'
import BuildView from './components/BuildView.vue'
import TimelineView from './components/TimelineView.vue'
import PlazaView from './components/PlazaView.vue'
import CompareView from './components/CompareView.vue'
import OptimizerView from './components/OptimizerView.vue'
import CatalogView from './components/CatalogView.vue'
import SettingsModal from './components/SettingsModal.vue'
import PublishPlazaModal from './components/PublishPlazaModal.vue'

const store = useLabStore()

const navItems: Array<{ id: NavPage; label: string }> = [
  { id: 'build', label: '配装工作台' },
  { id: 'timeline', label: '排轴时间轴' },
  { id: 'plaza', label: '轴广场' },
  { id: 'compare', label: '阵容对比' },
  { id: 'optimizer', label: '我的仓库与寻优' },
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
          <span
            v-if="item.id === 'compare' && store.compareEntries.value.length"
            class="pill pill-accent"
            style="margin-left: 4px; padding: 0 5px; font-size: 10px"
          >
            {{ store.compareEntries.value.length }}
          </span>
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
      <BuildView v-if="store.activePage.value === 'build'" />
      <TimelineView v-else-if="store.activePage.value === 'timeline'" />
      <PlazaView v-else-if="store.activePage.value === 'plaza'" />
      <CompareView v-else-if="store.activePage.value === 'compare'" />
      <OptimizerView v-else-if="store.activePage.value === 'optimizer'" />
      <CatalogView v-else />
    </main>

    <SettingsModal />
    <PublishPlazaModal />
  </div>
</template>
