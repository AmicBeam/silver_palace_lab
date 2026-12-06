<script setup lang="ts">
import { useLabStore } from '../composables/useLabStore'
import RotationLoadButtons from './RotationLoadButtons.vue'
import RotationObjectiveSelect from './RotationObjectiveSelect.vue'

const store = useLabStore()
</script>

<template>
  <div
    v-if="store.strategyModalOpen.value"
    class="modal-backdrop"
    @click.self="store.strategyModalOpen.value = false"
  >
    <div class="modal-panel strategy-modal-panel">
      <div class="card-title">
        <div>
          <strong>智能排轴</strong>
        </div>
        <div style="display: flex; gap: 8px; align-items: center">
          <RotationObjectiveSelect
            v-model="store.rotationObjective.value"
            :can-kill="store.canKillEnemy.value"
            :disabled="store.strategyRunning.value"
          />
          <button
            type="button"
            class="btn btn-sm btn-primary"
            :disabled="store.strategyRunning.value"
            @click="store.runAllStrategies()"
          >
            {{ store.strategyRunning.value ? '计算中...' : '生成候选排轴' }}
          </button>
          <button type="button" class="btn btn-sm" @click="store.strategyModalOpen.value = false">关闭</button>
        </div>
      </div>

      <div v-if="store.strategyResults.value?.current" class="strat-meta">
        <strong>当前轴</strong>
        <span>{{ store.strategyResults.value.current.timeline.dps.toLocaleString() }} DPS</span>
        <span>时长 {{ store.strategyResults.value.current.timeline.totalSeconds }}s</span>
        <span v-if="store.strategyResults.value.current.timeline.rotationBalance">
          {{ store.strategyResults.value.current.timeline.rotationBalance.sustainable ? '循环自检通过' : '循环自检未通过' }}
        </span>
        <span v-if="store.strategyResults.value.current.stunCycleCompleted === false">未完成首轮回韧</span>
        <span v-if="store.strategyResults.value.current.timeline.enemyKill">
          {{ store.strategyResults.value.current.timeline.enemyKill.tick === null ? '未击杀' : '已击杀' }}
        </span>
        <span v-if="store.strategyResults.value.current.timeline.warnings.length">有动作自检问题</span>
      </div>
      <p v-if="store.strategyResults.value && !store.strategyResults.value.candidates.length" class="muted" role="status">
        {{ store.strategyResults.value.current ? '本次未找到更优候选，已保留当前轴。' : '本次未找到可载入的候选轴。' }}
      </p>
      <div v-if="store.strategyResults.value?.candidates.length" class="strategy-cards">
        <div
          v-for="res in store.strategyResults.value.candidates"
          :key="res.strategy.id"
          class="strat-card"
        >
          <div class="strat-card-head">
            <strong>{{ res.strategy.name }}</strong>
            <span class="pill pill-accent">{{ res.timeline.dps.toLocaleString() }} DPS</span>
          </div>
          <p class="muted" style="margin: 4px 0 8px">{{ res.strategy.description }}</p>
          <div class="strat-meta muted">
            <span>时长 {{ res.timeline.totalSeconds }}s</span>
            <span v-if="res.timeline.enemyKill">
              {{ res.timeline.enemyKill.tick === null ? '180 秒内未击杀' : '已击杀' }}
            </span>
            <span v-if="res.timeline.rotationBalance">
              {{ res.timeline.rotationBalance.sustainable ? '循环自检通过' : '循环自检未通过' }}
            </span>
            <span v-if="res.stunCycleCompleted === false">未完成首轮回韧</span>
            <span>总伤 {{ res.timeline.totalDamage.toLocaleString() }}</span>
            <span>步数 {{ res.steps.length }}</span>
            <span>破韧 {{ res.timeline.stunCount }} 次</span>
            <span>谐振 {{ res.timeline.resonanceCount }} 次</span>
          </div>
          <RotationLoadButtons timeline-only style="margin-top: 10px" @load="store.applyStrategyToManualTimeline(res, $event)" />
        </div>
      </div>

    </div>
  </div>
</template>

<style scoped>
.strategy-modal-panel {
  width: min(1080px, 94vw);
  max-height: 88vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.strategy-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 10px;
}
.strat-card {
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
}
.strat-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.strat-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 12px;
}
</style>
