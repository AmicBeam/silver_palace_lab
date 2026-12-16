<script setup lang="ts">
import type { ElementType } from '@sp-lab/engine'

defineProps<{
  label: string
  options: readonly { id: string; name: string; avatarUrl?: string; element?: ElementType }[]
  showLabel?: boolean
}>()
const selected = defineModel<string>({ required: true })
</script>

<template>
  <div class="catalog-filter" :class="{ 'with-label': showLabel }" role="group" :aria-label="label">
    <span v-if="showLabel" class="catalog-filter-label" aria-hidden="true">{{ label }}</span>
    <div class="catalog-filter-options">
      <button v-for="option in options" :key="option.id" type="button" class="catalog-chip"
        :class="option.element ? `elem-${option.element}` : 'catalog-chip-neutral'"
        :aria-pressed="selected === option.id" @click="selected = option.id">
        <img v-if="option.avatarUrl" :src="option.avatarUrl" alt="" loading="lazy" />
        {{ option.name }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.catalog-filter { min-width: 0; margin: 0 0 12px; }
.catalog-filter.with-label { display: grid; grid-template-columns: 3.5em minmax(0, 1fr); align-items: start; gap: 8px; margin: 0; }
.catalog-filter-label { padding-top: 7px; color: var(--text-secondary); font-size: 12px; }
.catalog-filter-options { display: flex; flex-wrap: wrap; gap: 6px; }
.catalog-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.catalog-chip-neutral { background: var(--bg-subtle); color: var(--text-primary); }
.catalog-chip[aria-pressed='true'] { border-color: currentColor; font-weight: 700; }
.catalog-chip-neutral[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-soft); }
.catalog-chip img { width: 22px; height: 22px; border-radius: 50%; object-fit: cover; }
</style>
