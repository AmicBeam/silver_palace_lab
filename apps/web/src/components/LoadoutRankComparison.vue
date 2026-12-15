<script setup lang="ts">
defineProps<{
  item: {
    pctOfBaseline: number
    personalPctOfBaseline: number | null
    pctOfBest: number
    deltaDps: number
    rotationCheck?: { label: string; detail?: string }
    stockIssue?: string
  }
  first: boolean
}>()
</script>

<template>
  <div class="bar-cell">
    <div class="progress-track">
      <div class="progress-fill" :style="{ width: `${item.pctOfBest}%`, background: first ? 'var(--gold)' : 'var(--accent)' }" />
    </div>
    <span class="pct-val" :class="item.deltaDps >= 0 ? 'pos' : 'neg'">
      {{ item.pctOfBaseline.toFixed(1) }}%
    </span>
  </div>
  <small
    class="personal-dps"
    :title="item.personalPctOfBaseline === null
      ? '当前配装下该角色没有伤害，无法计算相对百分比'
      : '当前排轴中，该角色的 DPS 相对当前配装'"
  >
    个人 DPS {{ item.personalPctOfBaseline === null ? '—' : `${item.personalPctOfBaseline.toFixed(1)}%` }}
  </small>
  <div v-if="item.rotationCheck || item.stockIssue" class="comparison-issue">
    <strong v-if="item.rotationCheck">{{ item.rotationCheck.label }}</strong>
    <small v-if="item.rotationCheck?.detail">{{ item.rotationCheck.detail }}</small>
    <small v-if="item.stockIssue">{{ item.stockIssue }}</small>
  </div>
</template>

<style scoped>
.comparison-issue {
  display: grid;
  gap: 3px;
  margin-top: 4px;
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
.personal-dps {
  display: block;
  margin-top: 2px;
  color: var(--text-muted);
  text-align: right;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.pos {
  color: var(--success);
}
.neg {
  color: var(--danger);
}
</style>
