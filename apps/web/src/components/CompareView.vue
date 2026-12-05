<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  CHARACTER_MAP,
  MOTIVE_MAP,
  SUIT_MAP,
  evaluateTeamStrategies,
} from '@sp-lab/engine'
import { useLabStore, type CompareEntry } from '../composables/useLabStore'

const store = useLabStore()
const customLabel = ref('')
const baselineId = ref<string | null>(null)
const sortBy = ref<'dps' | 'totalDamage' | 'resonanceDamage' | 'stunCount'>('dps')

const sortedEntries = computed<CompareEntry[]>(() => {
  const list = [...store.compareEntries.value]
  list.sort((a, b) => b.summary[sortBy.value] - a.summary[sortBy.value])
  return list
})

const effectiveBaseline = computed<CompareEntry | null>(() => {
  if (!sortedEntries.value.length) return null
  if (baselineId.value) {
    const found = sortedEntries.value.find((e) => e.id === baselineId.value)
    if (found) return found
  }
  return sortedEntries.value[sortedEntries.value.length - 1] ?? sortedEntries.value[0]
})

const maxDps = computed(() => Math.max(1, ...sortedEntries.value.map((e) => e.summary.dps)))

function addCurrent() {
  store.addCurrentToCompare(customLabel.value)
  customLabel.value = ''
}

function importCurrentStrategies() {
  const sims = evaluateTeamStrategies(
    store.team.value,
    store.enemy.value,
    store.formulaConfig.value,
    store.strategyTargetSec.value,
  )
  for (const sim of sims) {
    const entry: CompareEntry = {
      id: `cmp_strat_${sim.strategy.id}_${Date.now()}_${Math.random().toString(36).slice(2, 4)}`,
      label: `${sim.strategy.name}（${store.enemy.value.category}）`,
      createdAt: new Date().toLocaleTimeString(),
      enemyId: store.enemyId.value,
      enemyName: store.enemy.value.name,
      team: JSON.parse(JSON.stringify(store.team.value)),
      steps: JSON.parse(JSON.stringify(sim.steps)),
      summary: {
        dps: sim.timeline.dps,
        totalDamage: sim.timeline.totalDamage,
        directDamage: sim.timeline.directDamage,
        resonanceDamage: sim.timeline.resonanceDamage,
        stunWindowDamage: sim.timeline.stunWindowDamage,
        totalSeconds: sim.timeline.totalSeconds,
        stunCount: sim.timeline.stunCount,
        resonanceCount: sim.timeline.resonanceCount,
        phaseTransitionActive: sim.timeline.phaseTransitionActive,
        slotDamage: { ...sim.timeline.slotDamage },
        slotShare: { ...sim.timeline.slotShare },
      },
    }
    store.compareEntries.value = [entry, ...store.compareEntries.value].slice(0, 12)
  }
}

function importOptimizerTop() {
  const cands = store.optimizerResult.value?.candidates ?? []
  for (const cand of cands.slice(0, 4)) {
    const names = cand.team
      .map((m) => (m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : null))
      .filter(Boolean)
      .join('/')
    const entry: CompareEntry = {
      id: `cmp_opt_${cand.rank}_${Date.now()}_${Math.random().toString(36).slice(2, 4)}`,
      label: `寻优#${cand.rank} · ${names}`,
      createdAt: new Date().toLocaleTimeString(),
      enemyId: store.enemyId.value,
      enemyName: store.enemy.value.name,
      team: JSON.parse(JSON.stringify(cand.team)),
      steps: JSON.parse(JSON.stringify(cand.steps)),
      summary: {
        dps: cand.timeline.dps,
        totalDamage: cand.timeline.totalDamage,
        directDamage: cand.timeline.directDamage,
        resonanceDamage: cand.timeline.resonanceDamage,
        stunWindowDamage: cand.timeline.stunWindowDamage,
        totalSeconds: cand.timeline.totalSeconds,
        stunCount: cand.timeline.stunCount,
        resonanceCount: cand.timeline.resonanceCount,
        phaseTransitionActive: cand.timeline.phaseTransitionActive,
        slotDamage: { ...cand.timeline.slotDamage },
        slotShare: { ...cand.timeline.slotShare },
      },
    }
    store.compareEntries.value = [entry, ...store.compareEntries.value].slice(0, 12)
  }
}

function deltaPct(entry: CompareEntry): string {
  const base = effectiveBaseline.value
  if (!base || base.summary.dps <= 0) return '100.0%'
  const pct = (entry.summary.dps / base.summary.dps) * 100
  if (entry.id === base.id) return '基准 100%'
  const diff = pct - 100
  return `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%`
}
</script>

<template>
  <div class="compare-shell">
    <!-- Top Control Bar -->
    <section class="card">
      <div class="card-title">
        <div>
          <span>阵容与排轴 DPS 横向对比（参考 ZZZ Analytics / 异环·战力云）</span>
          <span class="pill pill-accent" style="margin-left: 8px">已收录 {{ sortedEntries.length }} 套方案</span>
        </div>
        <div style="display: flex; gap: 6px; flex-wrap: wrap">
          <select v-model="sortBy" class="field-select" style="width: 150px">
            <option value="dps">按期望 DPS 排序</option>
            <option value="totalDamage">按总伤害排序</option>
            <option value="resonanceDamage">按谐振伤害排序</option>
            <option value="stunCount">按破韧次数排序</option>
          </select>
          <button
            v-if="sortedEntries.length"
            type="button"
            class="btn btn-sm btn-danger"
            @click="store.clearCompareEntries()"
          >
            清空对比列表
          </button>
        </div>
      </div>

      <div class="compare-actions-row">
        <input
          v-model="customLabel"
          class="field-input"
          style="width: 220px"
          placeholder="自定义方案标签（可选）"
        />
        <button type="button" class="btn btn-sm btn-primary" @click="addCurrent">
          + 加入当前配装与时间轴（{{ store.timelineResult.value.dps.toLocaleString() }} DPS）
        </button>
        <button type="button" class="btn btn-sm" @click="importCurrentStrategies">
          ⚡ 一键对比当前队伍 3 套智能策略
        </button>
        <button
          v-if="store.optimizerResult.value?.candidates.length"
          type="button"
          class="btn btn-sm"
          @click="importOptimizerTop"
        >
          导入仓库寻优 Top-4 对比
        </button>
      </div>
    </section>

    <!-- Empty State -->
    <section v-if="!sortedEntries.length" class="card empty-compare">
      <p style="margin: 0 0 10px; font-weight: 600">还没有加入对比的阵容或排轴方案</p>
      <p class="muted" style="margin: 0 0 14px">
        点击上方「+ 加入当前配装与时间轴」或「一键对比当前队伍 3 套智能策略」，即可像 ZZZ Analytics / 异环·战力云一样横向比较不同配队、动机、本性、演绎与排轴的 DPS 差距、直伤/谐振结构与角色输出占比。
      </p>
      <button type="button" class="btn btn-primary" @click="importCurrentStrategies">
        立即生成当前队伍 3 套策略横向对比
      </button>
    </section>

    <!-- Side-by-Side Ranking & Visual Bars -->
    <section v-else class="compare-list">
      <article
        v-for="(entry, idx) in sortedEntries"
        :key="entry.id"
        class="card compare-card"
        :class="{ baseline: effectiveBaseline?.id === entry.id }"
      >
        <div class="cmp-head">
          <div class="cmp-title-group">
            <span class="rank-badge">#{{ idx + 1 }}</span>
            <div>
              <strong>{{ entry.label }}</strong>
              <div class="muted" style="font-size: 11px">
                目标：{{ entry.enemyName }} · 轴长 {{ entry.summary.totalSeconds }}s · {{ entry.createdAt }}
              </div>
            </div>
          </div>

          <div class="cmp-kpi-group">
            <div class="cmp-dps-main">
              <strong style="color: var(--accent)">{{ entry.summary.dps.toLocaleString() }}</strong>
              <span class="muted">DPS</span>
            </div>
            <span
              class="pill"
              :class="
                effectiveBaseline?.id === entry.id
                  ? 'pill-gold'
                  : entry.summary.dps >= (effectiveBaseline?.summary.dps ?? 0)
                    ? 'pill-success'
                    : 'pill-danger'
              "
            >
              {{ deltaPct(entry) }}
            </span>
          </div>
        </div>

        <!-- Horizontal DPS Comparison Bar -->
        <div class="dps-bar-track">
          <div
            class="dps-bar-direct"
            :style="{
              width: `${(entry.summary.dps / maxDps) * (entry.summary.totalDamage > 0 ? (entry.summary.directDamage / entry.summary.totalDamage) * 100 : 100)}%`,
            }"
            :title="`常规直伤占比：${entry.summary.directDamage.toLocaleString()}`"
          />
          <div
            class="dps-bar-res"
            :style="{
              width: `${(entry.summary.dps / maxDps) * (entry.summary.totalDamage > 0 ? (entry.summary.resonanceDamage / entry.summary.totalDamage) * 100 : 0)}%`,
            }"
            :title="`元素谐振占比：${entry.summary.resonanceDamage.toLocaleString()}`"
          />
        </div>

        <!-- 4-Character Squad Strip with Icons + Share % -->
        <div class="cmp-squad-grid">
          <div v-for="m in entry.team" :key="m.slot" class="cmp-member-tile">
            <template v-if="m.characterId && CHARACTER_MAP.get(m.characterId)">
              <img :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl" class="cmp-av" alt="" />
              <div class="cmp-member-info">
                <div class="cmp-member-name">
                  <strong>{{ CHARACTER_MAP.get(m.characterId)!.name }}</strong>
                  <span class="muted">本性{{ m.constellation }}</span>
                </div>
                <div class="cmp-gear-line muted">
                  <img
                    v-if="m.motiveId && MOTIVE_MAP.get(m.motiveId)?.iconUrl"
                    :src="MOTIVE_MAP.get(m.motiveId)!.iconUrl"
                    class="cmp-gear-icon"
                    alt=""
                  />
                  <span>{{ m.motiveId ? MOTIVE_MAP.get(m.motiveId)?.name : '无动机' }}</span>
                  <span v-if="m.suitId">· {{ SUIT_MAP.get(m.suitId)?.name }}</span>
                </div>
                <div class="cmp-share-bar">
                  <div class="progress-track" style="flex: 1; height: 5px">
                    <div
                      class="progress-fill"
                      :style="{ width: `${entry.summary.slotShare[m.slot] ?? 0}%`, background: 'var(--accent)' }"
                    />
                  </div>
                  <span>{{ entry.summary.slotShare[m.slot] ?? 0 }}%</span>
                </div>
              </div>
            </template>
            <div v-else class="muted" style="font-size: 11px">空槽位</div>
          </div>
        </div>

        <!-- Metrics & Footer Actions -->
        <div class="cmp-footer">
          <div class="cmp-metrics muted">
            <span>总伤 <strong>{{ entry.summary.totalDamage.toLocaleString() }}</strong></span>
            <span>直伤 {{ entry.summary.directDamage.toLocaleString() }}</span>
            <span>谐振 {{ entry.summary.resonanceDamage.toLocaleString() }}</span>
            <span>晕眩窗伤 {{ entry.summary.stunWindowDamage.toLocaleString() }}</span>
            <span>破韧 {{ entry.summary.stunCount }} 次</span>
            <span>谐振 {{ entry.summary.resonanceCount }} 次</span>
            <span v-if="entry.summary.phaseTransitionActive" class="pill pill-gold">三色相变</span>
          </div>
          <div style="display: flex; gap: 6px; flex-wrap: wrap">
            <button
              type="button"
              class="btn btn-sm"
              :class="{ 'btn-primary': effectiveBaseline?.id === entry.id }"
              @click="baselineId = entry.id"
            >
              设为基准
            </button>
            <button type="button" class="btn btn-sm" @click="store.loadCompareEntry(entry.id, 'build')">
              载入配装
            </button>
            <button type="button" class="btn btn-sm" @click="store.loadCompareEntry(entry.id, 'timeline')">
              载入排轴
            </button>
            <button type="button" class="btn btn-sm btn-danger" @click="store.removeCompareEntry(entry.id)">
              移出
            </button>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>

<style scoped>
.compare-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.compare-actions-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
}
.empty-compare {
  text-align: center;
  padding: 36px 24px;
}
.compare-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.compare-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.compare-card.baseline {
  border-color: var(--gold);
  box-shadow: 0 0 0 1px rgba(217, 119, 6, 0.25);
}
.cmp-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.cmp-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
}
.rank-badge {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 800;
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.cmp-kpi-group {
  display: flex;
  align-items: center;
  gap: 10px;
}
.cmp-dps-main {
  display: flex;
  align-items: baseline;
  gap: 4px;
  font-size: 20px;
}
.cmp-dps-main span {
  font-size: 12px;
}
.dps-bar-track {
  height: 12px;
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
  display: flex;
}
.dps-bar-direct {
  height: 100%;
  background: linear-gradient(90deg, #2563eb, #3b82f6);
}
.dps-bar-res {
  height: 100%;
  background: linear-gradient(90deg, #d97706, #f59e0b);
}
.cmp-squad-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
@media (max-width: 960px) {
  .cmp-squad-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.cmp-member-tile {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.cmp-av {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  object-fit: cover;
  flex-shrink: 0;
}
.cmp-member-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.cmp-member-name {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
}
.cmp-gear-line {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cmp-gear-icon {
  width: 14px;
  height: 14px;
  object-fit: cover;
  border-radius: 3px;
}
.cmp-share-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  font-weight: 600;
}
.cmp-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding-top: 6px;
  border-top: 1px solid var(--border-subtle);
}
.cmp-metrics {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
  font-size: 12px;
}
</style>
