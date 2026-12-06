<script setup lang="ts">
import { getFiniteEnemyHp } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import RotationLoadButtons from './RotationLoadButtons.vue'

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
          <span class="muted" style="margin-left: 8px; font-weight: 400">
            生成可载入工作区的候选轴
          </span>
        </div>
        <div style="display: flex; gap: 8px; align-items: center">
          <label style="display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 400">
            <span>模拟时长</span>
            <select v-model="store.strategyDurationMode.value" class="field-select" :disabled="store.strategyRunning.value">
              <option v-if="getFiniteEnemyHp(store.enemy.value) !== undefined" value="kill">击杀敌人</option>
              <option value="stun_cycle">整套眩晕循环</option>
              <option value="fixed">固定秒数</option>
            </select>
            <input
              v-if="store.strategyDurationMode.value === 'fixed'"
              v-model.number="store.strategyTargetSec.value"
              type="number"
              min="20"
              max="180"
              step="5"
              class="field-input"
              aria-label="固定秒数"
              :disabled="store.strategyRunning.value"
              style="width: 68px"
            />
          </label>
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

      <div class="strategy-cards">
        <div
          v-for="res in store.strategyResults.value"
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
            <span v-if="res.stunCycleCompleted === false">搜索上限内未完成首轮回韧</span>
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
