<script setup lang="ts">
import { onMounted } from 'vue'
import { DATA_META } from '@sp-lab/engine'
import { useLabStore, type NavPage } from './composables/useLabStore'
import BuildView from './components/BuildView.vue'
import TimelineView from './components/TimelineView.vue'
import StrategyView from './components/StrategyView.vue'
import OptimizerView from './components/OptimizerView.vue'
import CatalogView from './components/CatalogView.vue'
import SettingsModal from './components/SettingsModal.vue'

const store = useLabStore()

const navItems: Array<{ id: NavPage; label: string }> = [
  { id: 'build', label: '配装工作台' },
  { id: 'timeline', label: '手动排轴' },
  { id: 'strategy', label: '智能排轴（策略表）' },
  { id: 'optimizer', label: '我的仓库与寻优' },
  { id: 'catalog', label: '图鉴与耗时表' },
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
          {{ item.label }}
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
      <StrategyView v-else-if="store.activePage.value === 'strategy'" />
      <OptimizerView v-else-if="store.activePage.value === 'optimizer'" />
      <CatalogView v-else />
    </main>

    <SettingsModal />
  </div>
</template>
