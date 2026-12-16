<script setup lang="ts">
import type { RotationSearchMode } from '@sp-lab/engine'

defineProps<{ disabled?: boolean }>()
const mode = defineModel<RotationSearchMode>({ required: true })
</script>

<template>
  <label class="rotation-search-mode">
    <span class="muted">搜索方式</span>
    <select v-model="mode" class="field-select" :disabled="disabled">
      <option value="quick">快速搜索</option>
      <option value="deep">深度搜索</option>
    </select>
  </label>
</template>

<style scoped>
.rotation-search-mode { display: flex; align-items: center; gap: 8px; }
</style>
