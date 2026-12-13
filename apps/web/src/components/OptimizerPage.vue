<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref } from 'vue'
import { usePlayerBoxStore } from '../composables/usePlayerBoxStore'
import { warmOptimizerWorker } from '../workers/engineClient'
import WarehouseView from './WarehouseView.vue'
import SolverLoadStatus from './SolverLoadStatus.vue'

const { initializePlayerBoxes } = usePlayerBoxStore()
const ready = ref(false)
const imagesReady = ref(false)
const Solver = defineAsyncComponent({
  loader: async () => {
    try {
      const [{ default: view }, { useLabStore }] = await Promise.all([
        import('./OptimizerView.vue'),
        import('../composables/useLabStore'),
      ])
      await useLabStore().initFromIndexedDb()
      return view
    } finally {
      imagesReady.value = true
    }
  },
  delay: 0,
  loadingComponent: SolverLoadStatus,
  errorComponent: SolverLoadStatus,
})

onMounted(async () => {
  await initializePlayerBoxes()
  ready.value = true
  warmOptimizerWorker()
})
</script>

<template>
  <div class="opt-grid">
    <WarehouseView v-if="ready" :images-ready="imagesReady" />
    <section v-else class="card muted" role="status">正在读取本地仓库…</section>
    <Solver v-if="ready" />
  </div>
</template>

<style scoped>
.opt-grid {
  display: grid;
  grid-template-columns: 520px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

@media (max-width: 1120px) {
  .opt-grid { grid-template-columns: 1fr; }
}
</style>
