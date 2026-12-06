<script setup lang="ts">
import type { RotationObjective } from '@sp-lab/engine'

defineProps<{ canKill: boolean; disabled?: boolean }>()
const objective = defineModel<RotationObjective>({ required: true })
</script>

<template>
  <label class="rotation-objective">
    <span class="muted">排轴目标</span>
    <select v-model="objective" class="field-select" :disabled="disabled">
      <option value="repeatable">可循环单轮</option>
      <option value="kill" :disabled="!canKill">击杀</option>
    </select>
  </label>
</template>

<style scoped>
.rotation-objective { display: flex; align-items: center; gap: 8px; }
</style>
