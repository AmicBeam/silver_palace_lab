<script setup lang="ts">
import { ref, watch } from 'vue'
import { OFFENSIVE_ASSIST_POLICY, ROTATION_SEARCH_POLICIES, type RotationSearchMode, type RotationSearchPolicy } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import RotationLoadButtons from './RotationLoadButtons.vue'
import RotationObjectiveSelect from './RotationObjectiveSelect.vue'
import RotationSearchModeSelect from './RotationSearchModeSelect.vue'

const store = useLabStore()
const policy = ref<RotationSearchPolicy>(store.rotationSettings.value.offensiveAssist ? 'assist' : 'standard')
const policies = [...ROTATION_SEARCH_POLICIES, OFFENSIVE_ASSIST_POLICY]
const searchMode = ref<RotationSearchMode>('deep')
const holdResourcesForStun = ref(false)
const allowComboResumes = ref(false)
watch([policy, searchMode, holdResourcesForStun, allowComboResumes], () => { store.strategyResults.value = null })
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
            @click="store.runAllStrategies(policy, holdResourcesForStun, allowComboResumes, searchMode)"
          >
            {{ store.strategyRunning.value ? '计算中...' : '生成候选排轴' }}
          </button>
          <button type="button" class="btn btn-sm" @click="store.strategyModalOpen.value = false">关闭</button>
        </div>
      </div>

      <div class="strategy-options">
        <RotationSearchModeSelect v-model="searchMode" :disabled="store.strategyRunning.value" />
        <label class="strategy-option" :title="policies.find(entry => entry.id === policy)?.description">
          <span>策略倾向</span>
          <select v-model="policy" class="field-select" :disabled="store.strategyRunning.value">
            <option v-for="entry in policies" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
          </select>
        </label>
        <label class="strategy-option" title="开启时优先为晕眩期留资源。关闭时按整轮输出来比较打法。">
          <input v-model="holdResourcesForStun" type="checkbox" :disabled="store.strategyRunning.value" />
          <span>保留资源到晕眩期</span>
        </label>
        <label class="strategy-option" title="允许搜索常规动作脱手后切出，并在有效窗口内切回续段。馨西亚二世的跃击须连续在场衔接。">
          <input v-model="allowComboResumes" type="checkbox" :disabled="store.strategyRunning.value" />
          <span>允许切回续段</span>
        </label>
      </div>

      <div v-if="policy === 'assist'" class="muted">
        {{ OFFENSIVE_ASSIST_POLICY.description }} 切人、Q 和处决照常寻优。多条连招同时可用时，优先续段，再按预设顺序选择。
      </div>
      <div v-if="store.strategyResults.value?.current" class="strat-meta">
        <strong>当前轴</strong>
        <span>{{ store.strategyResults.value.current.timeline.dps.toLocaleString() }} DPS</span>
        <span>时长 {{ store.strategyResults.value.current.timeline.totalSeconds }}s</span>
        <span v-if="store.strategyResults.value.current.timeline.rotationBalance">
          {{ store.strategyResults.value.current.timeline.rotationBalance.sustainable ? '循环自检通过' : '循环自检未通过' }}
        </span>
        <span v-if="store.strategyResults.value.current.stunCycleCompleted === false">未完成首轮虚弱窗口</span>
        <span v-if="store.strategyResults.value.current.timeline.enemyKill">
          {{ store.strategyResults.value.current.timeline.enemyKill.tick === null ? '未击杀' : '已击杀' }}
        </span>
        <span v-if="store.strategyResults.value.current.timeline.warnings.length">有动作自检问题</span>
      </div>
      <p v-if="store.strategyResults.value && !store.strategyResults.value.candidates.length" class="muted" role="status">
        {{ store.strategyResults.value.message ?? (store.strategyResults.value.current
          ? '本次未找到更优候选，已保留当前轴。' : '本次未找到可载入的候选轴。') }}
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
              {{ res.timeline.enemyKill.tick === null ? '60 秒内未击杀' : '已击杀' }}
            </span>
            <span v-if="res.timeline.rotationBalance">
              {{ res.timeline.rotationBalance.sustainable ? '循环自检通过' : '循环自检未通过' }}
            </span>
            <span v-if="res.stunCycleCompleted === false">未完成首轮虚弱窗口</span>
            <span>总伤 {{ res.timeline.totalDamage.toLocaleString() }}</span>
            <span>步数 {{ res.steps.length }}</span>
            <span>破韧 {{ res.timeline.stunCount }} 次</span>
            <span>谐振 {{ res.timeline.resonanceCount }} 次</span>
          </div>
          <RotationLoadButtons :timeline-only="!res.team" style="margin-top: 10px" @load="store.applyStrategyToManualTimeline(res, $event)" />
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
.strategy-options, .strategy-option {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.strategy-options { gap: 12px 18px; }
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
