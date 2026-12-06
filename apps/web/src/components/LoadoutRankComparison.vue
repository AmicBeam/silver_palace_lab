<script setup lang="ts">
defineProps<{
  item: {
    pctOfBaseline: number
    pctOfBest: number
    deltaDps: number
    rotationCheck?: { label: string; detail?: string }
    stockIssue?: string
  }
  first: boolean
}>()
</script>

<template>
  <div v-if="item.rotationCheck || item.stockIssue" class="comparison-issue">
    <strong>{{ item.rotationCheck?.label ?? '仓库不可装' }}</strong>
    <small v-if="item.rotationCheck?.detail">{{ item.rotationCheck.detail }}</small>
    <small v-if="item.stockIssue" :title="item.stockIssue">
      {{ item.rotationCheck ? '仓库不可装' : item.stockIssue }}
    </small>
  </div>
  <div v-else class="bar-cell">
    <div class="progress-track">
      <div class="progress-fill" :style="{ width: `${item.pctOfBest}%`, background: first ? 'var(--gold)' : 'var(--accent)' }" />
    </div>
    <span class="pct-val" :class="item.deltaDps >= 0 ? 'pos' : 'neg'">
      {{ item.pctOfBaseline.toFixed(1) }}%
    </span>
  </div>
</template>

<style scoped>
.comparison-issue {
  display: grid;
  gap: 3px;
  color: var(--text-secondary);
  font-size: 12px;
}
.comparison-issue small {
  color: var(--text-muted);
  font-size: 11px;
}
.bar-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}
.progress-track {
  flex: 1;
}
.pct-val {
  min-width: 48px;
  text-align: right;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.pos {
  color: var(--success);
}
.neg {
  color: var(--danger);
}
</style>
