<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  value: number | null
  baseline?: number | null
  digits?: number
  unit?: string
}>(), { digits: 0, unit: '' })

const number = (value: number, digits = props.digits) => value.toLocaleString('zh-CN', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
})
const signed = (value: number, digits: number) => {
  const rounded = Number(value.toFixed(digits))
  return `${rounded > 0 ? '+' : ''}${number(rounded, digits)}`
}
const difference = computed(() => props.value === null || props.baseline == null ? null : props.value - props.baseline)
const change = computed(() => {
  if (difference.value === null || props.baseline == null) return ''
  if (!props.baseline && difference.value) {
    return props.unit === '%' ? `${signed(difference.value, 1)} 个百分点 · 新增` : '新增'
  }
  const relative = props.baseline ? difference.value / props.baseline * 100 : 0
  return props.unit === '%'
    ? `${signed(difference.value, 1)} 个百分点 · ${signed(relative, 1)}%`
    : `${signed(relative, 1)}%`
})
</script>

<template>
  <span class="comparison-value">
    <span>{{ value === null ? '—' : number(value) + unit }}</span>
    <small
      v-if="change && baseline != null"
      :class="{ positive: (difference ?? 0) > 0, negative: (difference ?? 0) < 0 }"
      :title="`快照 ${number(baseline)}${unit}`"
    >{{ change }}</small>
  </span>
</template>

<style scoped>
.comparison-value {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}
small { font-size: 0.72rem; font-weight: 500; color: var(--text-muted); }
.positive { color: var(--success); }
.negative { color: var(--danger); }
</style>
