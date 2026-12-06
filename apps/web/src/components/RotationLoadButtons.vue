<script setup lang="ts">
export type RotationDestination = 'build' | 'timeline'

defineProps<{ timelineOnly?: boolean }>()
const emit = defineEmits<{ load: [destination: RotationDestination] }>()
</script>

<template>
  <div class="rotation-load-buttons">
    <button v-if="!timelineOnly" type="button" class="btn btn-sm load-build" @click.stop="emit('load', 'build')">载入并跳转配装</button>
    <button type="button" class="btn btn-sm btn-primary" @click.stop="emit('load', 'timeline')">载入并跳转排轴</button>
  </div>
</template>

<style scoped>
.rotation-load-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.load-build, .load-build:hover:not(:disabled) {
  background: var(--success-soft);
  border-color: var(--success);
  color: var(--success);
}
.load-build:hover:not(:disabled) { filter: brightness(0.94); }
</style>
