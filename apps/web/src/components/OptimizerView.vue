<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CATALYST_MAP, CHARACTER_MAP, ROTATION_SEARCH_POLICIES, computeTeamCatalystPower, getTeamCatalystPowerLimit, teamActionCoverage } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import { engineWorkerReady } from '../workers/engineClient'
import RotationLoadButtons from './RotationLoadButtons.vue'
import RotationObjectiveSelect from './RotationObjectiveSelect.vue'
import RotationSearchModeSelect from './RotationSearchModeSelect.vue'

const store = useLabStore()
const catalystPowerLimit = computed(() => getTeamCatalystPowerLimit(store.formulaConfig.value.maxTeamCatalystPower))
const expandedCandidateKey = ref<string | null>()
watch(store.optimizerRunning, (running) => {
  if (running) expandedCandidateKey.value = undefined
})
watch(() => store.optimizerOptions.searchMode, () => {
  store.optimizerResult.value = null
  store.optimizerStandings.value = null
  store.optimizerError.value = ''
})
const displayedEntries = computed(() => {
  const result = store.optimizerResult.value ?? store.optimizerStandings.value
  if (!result) return []
  const entries = result.pairs ?? result.candidates.map((candidate) => ({
    rank: candidate.rank, teams: [candidate], harmonicDps: undefined,
  }))
  if (!entries.length && result.draft) {
    return [{ rank: 0, teams: [result.draft], harmonicDps: undefined, key: 'draft', draft: true }]
  }
  return entries.map((entry) => ({
    ...entry, draft: false, key: entry.teams.map(({ team }) => team.map(({ characterId }) => characterId).join(',')).join('/'),
  }))
})
const draftCoverage = computed(() => {
  const [entry] = displayedEntries.value
  return entry?.draft ? teamActionCoverage(entry.teams[0].timeline.events) : undefined
})
const openCandidateKey = computed(() => {
  const key = expandedCandidateKey.value
  if (key === null || displayedEntries.value.some((entry) => entry.teams.some((_, index) => key === `${entry.key}:${index}`))) return key
  return displayedEntries.value.length ? `${displayedEntries.value[0].key}:0` : undefined
})
const searchProgress = computed<{ label: string; completed?: number; total?: number; unitLabel?: string }>(() => {
  const progress = store.optimizerProgress.value
  if (!progress) return { label: engineWorkerReady.value ? '等待计算开始' : '正在加载计算引擎' }
  if (progress.phase === 'ranking') return { ...progress, label: '整理榜单', unitLabel: '项' }
  const phaseLabel = progress.phase === 'matching' ? (progress.unit === 'teams' ? '枚举四人阵容' : '枚举双队配对')
    : progress.phase === 'screening' ? '初筛候选队伍' : '排轴回放与配装'
  return {
    ...progress,
    label: progress.expandedBreakerSearch ? `放宽压制人数 · ${phaseLabel}` : phaseLabel,
    unitLabel: progress.unit === 'teams' ? '队' : '组双队',
  }
})
function equippedCatalystNames(ids?: string[]): string {
  return (ids ?? []).map((id) => CATALYST_MAP.get(id)?.name).filter(Boolean).join('、') || '—'
}

const signedDps = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' })
</script>

<template>
  <section class="card">
    <div class="card-title">
      <span>仓库智能寻优 · 最优 DPS 打法榜单</span>
    </div>

    <div class="solver-controls">
      <RotationSearchModeSelect v-model="store.optimizerOptions.searchMode" :disabled="store.optimizerRunning.value" />
      <label title="以 50 秒为目标，最多 60 秒">
        <span class="muted">排轴权重</span>
        <select v-model="store.optimizerOptions.rotationPolicy" class="field-select" :disabled="store.optimizerRunning.value">
          <option v-for="policy in ROTATION_SEARCH_POLICIES" :key="policy.id" :value="policy.id">{{ policy.name }}</option>
        </select>
      </label>
      <RotationObjectiveSelect
        v-model="store.rotationObjective.value"
        :can-kill="store.canKillEnemy.value"
        :disabled="store.optimizerRunning.value"
      />
      <label>
        <span class="muted">榜单数量</span>
        <input
          v-model.number="store.optimizerOptions.topK"
          type="number"
          min="1"
          max="10"
          class="field-input"
          style="width: 70px"
          :disabled="store.optimizerRunning.value"
        />
      </label>
      <label class="two-team-toggle" title="同一种动机只装备一次，双队共用此限制">
        <input v-model="store.optimizerOptions.disallowDuplicateMotives" type="checkbox" :disabled="store.optimizerRunning.value" />
        <span>不装备重复动机</span>
      </label>
      <label class="two-team-toggle">
        <input v-model="store.optimizerOptions.twoTeams" type="checkbox" :disabled="store.optimizerRunning.value" />
        <span>同时寻优两队</span>
      </label>
      <label class="two-team-toggle" title="每支队伍各带一名具有治疗标签的角色">
        <input v-model="store.optimizerOptions.requireSurvivalSlot" type="checkbox" :disabled="store.optimizerRunning.value" />
        <span>必带一名生存位</span>
      </label>
      <label class="two-team-toggle" title="开启时优先为晕眩期留资源。关闭时按整轮输出来比较打法。">
        <input v-model="store.optimizerOptions.holdResourcesForStun" type="checkbox" :disabled="store.optimizerRunning.value" />
        <span>保留资源到晕眩期</span>
      </label>
      <label class="two-team-toggle" title="允许搜索常规动作脱手后切出，并在有效窗口内切回续段。馨西亚二世的跃击须连续在场衔接。">
        <input v-model="store.optimizerOptions.allowComboResumes" type="checkbox" :disabled="store.optimizerRunning.value" />
        <span>允许切回续段</span>
      </label>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="store.optimizerRunning.value"
        @click="store.runBoxOptimizer()"
      >
        {{ store.optimizerRunning.value ? '寻优中…' : '开始计算最优 DPS 打法' }}
      </button>
    </div>
    <div v-if="store.optimizerRunning.value" class="optimizer-progress">
      <div id="optimizer-progress-status" class="optimizer-progress-label" role="status">
        <span>{{ searchProgress.label }}</span>
        <span v-if="searchProgress.total !== undefined" class="muted">
          已完成 {{ searchProgress.completed?.toLocaleString() }} / {{ searchProgress.total.toLocaleString() }} {{ searchProgress.unitLabel }}
        </span>
      </div>
      <progress
        :value="searchProgress.completed ?? 0"
        :max="searchProgress.total || 1"
        aria-label="寻优进度"
        aria-describedby="optimizer-progress-status"
      />
    </div>
    <p v-if="store.optimizerOptions.twoTeams" class="muted pair-note">
      两队各 4 人，角色互不重复，按两队 DPS 的调和平均值排名。必带角色可在任一队。
    </p>

    <p v-if="store.optimizerError.value" class="empty-opt" role="alert">{{ store.optimizerError.value }}</p>
    <p v-if="store.optimizerRunning.value && store.optimizerProgress.value?.phase === 'refining' && !displayedEntries.length"
      class="muted pending-draft">正在寻找可回放的首轮动作。</p>
    <div v-if="!store.optimizerRunning.value && !store.optimizerResult.value && !store.optimizerError.value" class="empty-opt">
      点击「开始计算最优 DPS 打法」，按仓库中的角色、动机、行装、启示和催化剂模拟并排名。
    </div>

    <div v-else-if="store.optimizerResult.value || displayedEntries.length">
      <div v-if="store.optimizerResult.value?.message" class="empty-opt">
        <p role="status">{{ store.optimizerResult.value.message }}</p>
        <button
          v-if="store.optimizerResult.value.canSearchMore"
          type="button"
          class="btn btn-primary"
          title="搜索直伤队和谐振队模板之外的阵容"
          @click="store.runBoxOptimizer('other')"
        >更多寻优</button>
      </div>
      <p v-if="store.optimizerResult.value" class="muted" style="margin: 8px 0 12px">
        已筛查 {{ store.optimizerResult.value.evaluatedTeams }} 套队伍 ·
        {{ store.optimizerResult.value.evaluatedStrategies }} 个策略结果 · 耗时
        {{ store.optimizerResult.value.elapsedMs }} ms（目标：{{ store.enemy.value.name }}）
      </p>
      <p v-else-if="!draftCoverage" class="muted" style="margin: 8px 0 12px">
        {{ store.optimizerRunning.value ? '当前榜单 · 按已完成方案排序' : '已完成的方案' }}
      </p>

      <div class="leaderboard-list">
        <section v-for="entry in displayedEntries" :key="entry.key" :class="{ 'lb-pair': entry.harmonicDps !== undefined }">
          <header v-if="entry.harmonicDps !== undefined" class="pair-heading">
            <strong>#{{ entry.rank }} · 双队组合</strong>
            <span>调和平均 DPS <strong>{{ entry.harmonicDps.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) }}</strong></span>
          </header>
          <div
            v-for="(cand, idx) in entry.teams"
            :key="`${entry.key}:${idx}`"
            class="lb-card"
          >
            <div class="lb-head" @click="expandedCandidateKey = openCandidateKey === `${entry.key}:${idx}` ? null : `${entry.key}:${idx}`">
              <div class="lb-rank">{{ entry.draft ? '草案' : entry.harmonicDps === undefined ? `#${cand.rank}` : `队 ${idx + 1}` }}</div>
              <div class="lb-avatars">
                <img
                  v-for="m in cand.team"
                  :key="m.slot"
                  :src="CHARACTER_MAP.get(m.characterId!)?.avatarUrl"
                  class="avatar"
                  :title="CHARACTER_MAP.get(m.characterId!)?.name"
                  alt=""
                />
              </div>
              <div class="lb-main">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap">
                  <strong>{{ cand.gearAssignments.map((g) => g.characterName).join(' / ') }}</strong>
                  <span class="pill">{{ cand.strategy.name }}</span>
                  <span v-if="cand.timeline.rotationBalance" class="pill">
                    {{ cand.timeline.rotationBalance.sustainable ? '资源闭合' : '资源未闭合' }}
                  </span>
                  <template v-if="entry.draft && draftCoverage">
                    <span class="pill">首轮可回放</span>
                    <span v-if="draftCoverage.overlaps === 0" class="pill">未合轴</span>
                  </template>
                  <span v-if="cand.timeline.rotationBalance" class="pill" title="本轮成功释放绝技的角色数">
                    绝技 {{ teamActionCoverage(cand.timeline.events).ultimates }}/{{ cand.team.length }}
                  </span>
                </div>
                <div class="muted">
                  时长 {{ cand.timeline.totalSeconds }}s · 总伤 {{ cand.timeline.totalDamage.toLocaleString() }} · 破韧 {{ cand.timeline.stunCount }} 次 · 谐振
                  {{ cand.timeline.resonanceCount }} 次
                  · 催化剂功率 {{ computeTeamCatalystPower(cand.team) }} / {{ catalystPowerLimit }}
                </div>
                <div v-if="cand.timeline.enemyKill" class="muted">
                  {{ cand.timeline.enemyKill.tick === null ? '60 秒内未击杀' : '已击杀' }}
                </div>
                <div v-else-if="cand.stunCycleCompleted === false" class="muted">未完成首轮虚弱窗口</div>
              </div>
              <div class="lb-dps">
                <strong style="color: var(--accent); font-size: 18px">{{ cand.timeline.dps.toLocaleString() }}</strong>
                <span class="muted">期望 DPS</span>
              </div>
            </div>

            <div v-if="openCandidateKey === `${entry.key}:${idx}`" class="lb-detail">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>角色</th>
                    <th>分配动机</th>
                    <th>行装套装</th>
                    <th>分配启示</th>
                    <th>催化剂</th>
                    <th>伤害占比</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="g in cand.gearAssignments" :key="g.slot">
                    <td>
                      <strong>{{ g.characterName }}</strong>
                      <span v-if="!cand.steps.some(({ slot }) => slot === g.slot)" class="pill idle-tag">未出手</span>
                    </td>
                    <td>{{ g.motiveName }}</td>
                    <td>{{ g.suitName }}</td>
                    <td>{{ g.revelationName }}</td>
                    <td>{{ equippedCatalystNames(cand.team.find(({ slot }) => slot === g.slot)?.catalystIds) }}</td>
                    <td>{{ cand.timeline.slotShare[g.slot] }}%</td>
                  </tr>
                </tbody>
              </table>

              <RotationLoadButtons style="margin-top: 10px" @load="store.loadCandidateIntoWorkspace(cand, $event)" />
              <details v-if="cand.idleReplacements?.length" class="idle-replacements">
                <summary>同轴替换未出手角色（{{ cand.idleReplacements.length }}）</summary>
                <div class="idle-replacements-scroll">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>替换位置</th>
                        <th>替换角色</th>
                        <th>替换后 DPS</th>
                        <th>变化</th>
                        <th>作战状态</th>
                        <th>载入方案</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="trial in cand.idleReplacements" :key="`${trial.member.slot}:${trial.member.characterId}`">
                        <td>{{ cand.gearAssignments.find(({ slot }) => slot === trial.member.slot)?.characterName }}</td>
                        <td><strong>{{ CHARACTER_MAP.get(trial.member.characterId ?? '')?.name }}</strong></td>
                        <td>{{ trial.dps.toLocaleString() }}</td>
                        <td>{{ trial.dps === cand.timeline.dps ? '持平' : signedDps.format(trial.dps - cand.timeline.dps) }}</td>
                        <td>
                          <span v-if="trial.sustainable !== undefined" class="pill">
                            {{ trial.sustainable ? '循环自检通过' : '循环自检未通过' }}
                          </span>
                        </td>
                        <td><RotationLoadButtons @load="store.loadCandidateIntoWorkspace(cand, $event, trial)" /></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          </div>
        </section>
      </div>
    </div>
  </section>
</template>

<style scoped>
.solver-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: flex-end;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-subtle);
}
.two-team-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.pair-note { margin: 8px 0 0; }
.optimizer-progress {
  display: grid;
  gap: 8px;
  padding: 12px 0;
}
.optimizer-progress-label {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 12px;
  font-size: 13px;
}
.optimizer-progress progress {
  display: block;
  width: 100%;
  height: 10px;
  appearance: none;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--bg-subtle);
  overflow: hidden;
}
.optimizer-progress progress::-webkit-progress-bar {
  background: var(--bg-subtle);
}
.optimizer-progress progress::-webkit-progress-value {
  background: var(--accent);
}
.optimizer-progress progress::-moz-progress-bar {
  background: var(--accent);
}
.empty-opt {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-secondary);
}
.empty-opt p { margin: 0; }
.empty-opt button { margin-top: 12px; }
.leaderboard-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.lb-pair {
  display: grid;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--bg-subtle);
}
.pair-heading {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px 12px;
  font-size: 13px;
}
.pair-heading span strong { color: var(--accent); }
.lb-card {
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  overflow: hidden;
  background: var(--bg-surface);
}
.lb-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  cursor: pointer;
  background: var(--bg-subtle);
}
.lb-rank {
  font-size: 16px;
  font-weight: 800;
  color: var(--accent);
  min-width: 28px;
}
.lb-avatars {
  display: flex;
  gap: 4px;
}
.lb-main {
  flex: 1;
  min-width: 0;
}
.lb-dps {
  text-align: right;
  display: flex;
  flex-direction: column;
}
.lb-detail {
  padding: 12px;
  border-top: 1px solid var(--border-subtle);
}
.pending-draft { margin: 8px 0; }
.idle-tag { margin-left: 6px; }
.idle-replacements {
  margin-top: 12px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 10px;
}
.idle-replacements summary {
  cursor: pointer;
  font-weight: 600;
}
.idle-replacements-scroll {
  margin-top: 8px;
  overflow-x: auto;
}
.hints-box {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--success-soft);
  font-size: 12px;
}
.hint-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 6px;
}
</style>
