<script setup lang="ts">
import { computed } from 'vue'
import { CHARACTER_MAP, getCombosForCharacter } from '@sp-lab/engine'
import type { StrategyCondition } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const store = useLabStore()

const activeSim = computed(() => {
  const strat = store.activeStrategy.value
  if (!strat) return null
  return store.strategyResults.value.find((r) => r.strategy.id === strat.id) ?? store.strategyResults.value[0] ?? null
})

const PHASE_LABELS: Record<string, string> = {
  opening: '开局',
  stun_window: '晕眩爆发期',
  normal: '常规循环',
  fallback: '常驻兜底',
}

function formatConditions(conds: StrategyCondition[]): string {
  return conds
    .map((c) => {
      switch (c.type) {
        case 'always':
          return '始终成立'
        case 'enemy_stunned':
          return '敌人处于晕眩态'
        case 'enemy_stun_ratio_below':
          return `破韧进度 < ${Math.round((c.value ?? 0.9) * 100)}%`
        case 'reactor_pips_at_least':
          return `反应釜 ≥ ${c.value ?? 1} 格`
        case 'ult_ready':
          return '绝技充能满且就绪'
        case 'skill_cd_ready':
          return '战技 CD 就绪'
        case 'time_below':
          return `时间 < ${c.value ?? 10}s`
        default:
          return c.type
      }
    })
    .join(' 且 ')
}

function moveRule(index: number, delta: number) {
  const strat = store.activeStrategy.value
  if (!strat) return
  const target = index + delta
  if (target < 0 || target >= strat.rules.length) return
  const copy = [...strat.rules]
  const tmp = copy[index]
  copy[index] = copy[target]
  copy[target] = tmp
  copy.forEach((r, i) => {
    r.priority = i + 1
  })
  strat.rules = copy
}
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
          <strong>智能排轴（纯前端 JS / Web Worker 策略模拟）</strong>
          <span class="muted" style="margin-left: 8px; font-weight: 400">
            一键生成候选轴并导入当前时间轴微调
          </span>
        </div>
        <div style="display: flex; gap: 8px; align-items: center">
          <label style="display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 400">
            <span>模拟时长(s)</span>
            <input
              v-model.number="store.strategyTargetSec.value"
              type="number"
              min="20"
              max="180"
              step="5"
              class="field-input"
              style="width: 68px"
            />
          </label>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            :disabled="store.strategyRunning.value"
            @click="store.runAllStrategies()"
          >
            {{ store.strategyRunning.value ? '计算中...' : '对比全套策略' }}
          </button>
          <button type="button" class="btn btn-sm" @click="store.strategyModalOpen.value = false">关闭</button>
        </div>
      </div>

      <div class="strategy-cards">
        <div
          v-for="(res, idx) in store.strategyResults.value"
          :key="res.strategy.id"
          class="strat-card"
          :class="{ active: store.activeStrategyIndex.value === idx }"
          @click="store.activeStrategyIndex.value = idx"
        >
          <div class="strat-card-head">
            <strong>#{{ idx + 1 }} {{ res.strategy.name }}</strong>
            <span class="pill pill-accent">{{ res.timeline.dps.toLocaleString() }} DPS</span>
          </div>
          <p class="muted" style="margin: 4px 0 8px">{{ res.strategy.description }}</p>
          <div class="strat-meta muted">
            <span>总伤 {{ res.timeline.totalDamage.toLocaleString() }}</span>
            <span>步数 {{ res.steps.length }}</span>
            <span>破韧 {{ res.timeline.stunCount }} 次</span>
            <span>谐振 {{ res.timeline.resonanceCount }} 次</span>
          </div>
          <div style="margin-top: 10px; display: flex; gap: 6px">
            <button
              type="button"
              class="btn btn-sm btn-primary"
              @click.stop="store.applyStrategyToManualTimeline(res)"
            >
              导入到排轴时间轴
            </button>
          </div>
        </div>
      </div>

      <div v-if="store.activeStrategy.value" class="rule-section">
        <div class="rule-head">
          <strong>队伍调度策略表（{{ store.activeStrategy.value.name }}）</strong>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            :disabled="store.strategyRunning.value"
            @click="store.runActiveStrategy()"
          >
            按修改重跑此策略
          </button>
        </div>
        <div style="overflow-x: auto">
          <table class="data-table">
            <thead>
              <tr>
                <th>启用</th>
                <th>优先级</th>
                <th>阶段</th>
                <th>角色</th>
                <th>触发条件</th>
                <th>执行连招</th>
                <th>命中</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(rule, idx) in store.activeStrategy.value.rules" :key="rule.id">
                <td><input v-model="rule.enabled" type="checkbox" /></td>
                <td style="white-space: nowrap">
                  <strong>P{{ rule.priority }}</strong>
                  <button type="button" class="btn btn-sm" style="margin-left: 4px" @click="moveRule(idx, -1)">↑</button>
                  <button type="button" class="btn btn-sm" @click="moveRule(idx, 1)">↓</button>
                </td>
                <td>
                  <span class="pill" :class="rule.phase === 'stun_window' ? 'pill-gold' : ''">
                    {{ PHASE_LABELS[rule.phase] ?? rule.phase }}
                  </span>
                </td>
                <td>
                  <div style="display: flex; align-items: center; gap: 6px">
                    <img
                      v-if="store.team.value[rule.slot]?.characterId"
                      :src="CHARACTER_MAP.get(store.team.value[rule.slot].characterId!)?.avatarUrl"
                      class="mini-av"
                      alt=""
                    />
                    <strong>
                      {{
                        store.team.value[rule.slot]?.characterId
                          ? CHARACTER_MAP.get(store.team.value[rule.slot].characterId!)?.name
                          : `位${rule.slot + 1}`
                      }}
                    </strong>
                  </div>
                </td>
                <td>{{ formatConditions(rule.conditions) }}</td>
                <td>
                  <select
                    v-if="store.team.value[rule.slot]?.characterId"
                    v-model="rule.comboId"
                    class="field-select"
                    style="min-width: 140px"
                  >
                    <option
                      v-for="cb in getCombosForCharacter(store.team.value[rule.slot].characterId!)"
                      :key="cb.id"
                      :value="cb.id"
                    >
                      {{ cb.name.split('·')[1] || cb.name }}
                    </option>
                  </select>
                </td>
                <td>
                  <span class="pill pill-accent">{{ activeSim?.ruleHits[rule.id] ?? 0 }} 次</span>
                </td>
                <td class="muted">{{ rule.note }}</td>
              </tr>
            </tbody>
          </table>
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
  cursor: pointer;
}
.strat-card.active {
  border-color: var(--accent);
  background: var(--accent-soft);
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
.rule-section {
  border-top: 1px solid var(--border-subtle);
  padding-top: 12px;
}
.rule-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.mini-av {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  object-fit: cover;
}
</style>
