<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ACTION_MAP, type ActionContribution, type MemberContribution, type RotationStatistics } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import ComparisonValue from './ComparisonValue.vue'

const props = defineProps<{ mode: 'build' | 'timeline' }>()
const emit = defineEmits<{ close: [] }>()
const store = useLabStore()
const dialog = ref<HTMLDialogElement | null>(null)
const statistics = store.rotationStatistics
const snapshot = store.baselineSnapshot
const baseline = computed(() => snapshot.value?.statistics)
const ignoreStunWindow = store.ignoreStunWindowForEfficiency
const memberId = ref('')
const actionMetricMode = ref<'share' | 'rate'>('share')

onMounted(() => dialog.value?.showModal())

const percent = (part: number, total: number) => total > 0 ? part / total * 100 : 0
const rate = (amount: number, seconds: number) => seconds > 0 ? amount / seconds : null
const damageRate = (member?: MemberContribution) => rate(member?.damage ?? 0, member?.fieldSeconds ?? 0)
const totalResonanceGain = (member?: MemberContribution) => member?.actions.reduce((sum, action) => sum + (action.resonanceGain ?? 0), 0) ?? 0
const stunRate = (member?: MemberContribution) => rate(
  member?.stunApplied ?? 0,
  (ignoreStunWindow.value ? member?.normalFieldSeconds : member?.fieldSeconds) ?? 0,
)

function comparisonRows<T extends { id: string; name: string }>(current: T[], previous: T[] = []) {
  const now = new Map(current.map((item) => [item.id, item]))
  const before = new Map(previous.map((item) => [item.id, item]))
  return [...new Set([...now.keys(), ...before.keys()])].map((id) => ({
    id,
    name: now.get(id)?.name ?? before.get(id)!.name,
    current: now.get(id),
    previous: before.get(id),
  }))
}

const members = computed(() => comparisonRows(statistics.value.members, baseline.value?.members))
const person = computed(() => members.value.find(({ id }) => id === memberId.value))
const resonanceGainTotal = computed(() => totalResonanceGain(person.value?.current))
const previousResonanceGainTotal = computed(() => {
  const member = person.value?.previous
  return member?.resonanceCount === undefined ? undefined : totalResonanceGain(member)
})
const actions = computed(() => comparisonRows(person.value?.current?.actions ?? [], person.value?.previous?.actions)
  .sort((a, b) => (b.current?.directDamage ?? b.previous?.directDamage ?? 0) - (a.current?.directDamage ?? a.previous?.directDamage ?? 0)))
const actionMetrics = computed(() => [
  { field: 'directDamage', label: '伤害', share: '伤害占比', rate: '每秒伤害',
    total: person.value?.current?.damage ?? 0, previous: baseline.value && (person.value?.previous?.damage ?? 0) },
  { field: 'resonanceGain', label: '谐振累积', share: '累积占比', rate: '每秒谐振累积',
    total: resonanceGainTotal.value, previous: previousResonanceGainTotal.value,
    hint: '动作命中注入的谐振值，包含满槽触发前的溢出值' },
  { field: 'stunApplied', label: '削韧', share: '削韧占比', rate: '每秒削韧',
    total: person.value?.current?.stunApplied ?? 0, previous: baseline.value && (person.value?.previous?.stunApplied ?? 0) },
] as const)
const actionMetricUnit = computed(() => actionMetricMode.value === 'share' ? '%' : '')

function actionMetricValue(action: ActionContribution | undefined, field: 'directDamage' | 'resonanceGain' | 'stunApplied', total: number) {
  const amount = action?.[field] ?? 0
  return actionMetricMode.value === 'share' ? percent(amount, total) : rate(amount, action?.fieldSeconds ?? 0)
}

function actionFieldTime(action: ActionContribution | undefined) {
  return action ? action.fieldSeconds ?? null : 0
}
const title = computed(() => props.mode === 'build' ? '配装对比' : '排轴统计')
const minimumEfficiencyHint = '按当前轴每次绝技前的回能计算，计入队友分成、固定回能和已触发的效率增益。循环轴一并检查跨轮回能。'
const efficiencyPercent = (value?: number | null) => value == null ? null : value * 100

const damageParts = [
  { label: '直伤', amount: (s: RotationStatistics | MemberContribution) => s.directDamage },
  { label: '谐振伤害', amount: (s: RotationStatistics | MemberContribution) => s.resonanceDamage },
  { label: '晕眩期间', amount: (s: RotationStatistics | MemberContribution) => s.stunWindowDamage },
  { label: '非晕眩期间', amount: (s: RotationStatistics | MemberContribution) => s.damage - s.stunWindowDamage },
]
const damageScope = computed(() => person.value ? person.value.current : statistics.value)
const baselineScope = computed(() => person.value ? person.value.previous : baseline.value)
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="modal-panel statistics-dialog" aria-labelledby="rotation-statistics-title" @close="emit('close')">
      <header class="card-title stats-header">
        <h2 id="rotation-statistics-title">{{ title }}</h2>
        <div class="stats-controls">
          <span v-if="snapshot" class="muted">快照 {{ new Date(snapshot.savedAt).toLocaleTimeString('zh-CN') }}</span>
          <button type="button" class="btn btn-sm btn-primary" @click="store.saveComparisonSnapshot()">
            {{ snapshot ? '更新快照' : '保存为对比快照' }}
          </button>
          <button v-if="snapshot" type="button" class="btn btn-sm" @click="store.clearComparisonSnapshot()">清除快照</button>
          <button type="button" class="btn btn-sm" @click="dialog?.close()">关闭</button>
        </div>
      </header>

      <div class="stats-scroll">
        <div class="stats-controls scope-controls" role="group" aria-label="统计范围">
          <button type="button" class="btn btn-sm" :aria-pressed="!person" :class="{ 'btn-primary': !person }" @click="memberId = ''">
            队伍
          </button>
          <button
            v-for="entry in members"
            :key="entry.id"
            type="button"
            class="btn btn-sm"
            :aria-pressed="person?.id === entry.id"
            :class="{ 'btn-primary': person?.id === entry.id }"
            @click="memberId = entry.id"
          >{{ entry.name }}</button>
        </div>

        <div class="stats-summary" aria-label="统计总览">
          <div class="stat-tile">
            <span>总伤害</span>
            <ComparisonValue :value="damageScope?.damage ?? 0" :baseline="baseline ? baselineScope?.damage ?? 0 : undefined" />
          </div>
          <div v-if="!person" class="stat-tile">
            <span>DPS</span>
            <ComparisonValue :value="statistics.dps" :baseline="baseline?.dps" />
          </div>
          <div class="stat-tile">
            <span>实际削韧</span>
            <ComparisonValue :value="damageScope?.stunApplied ?? 0" :baseline="baseline ? baselineScope?.stunApplied ?? 0 : undefined" />
          </div>
          <div class="stat-tile">
            <span>{{ person ? '站场时间' : '轴长' }}</span>
            <ComparisonValue
              :value="person ? person.current?.fieldSeconds ?? 0 : statistics.duration"
              :baseline="baseline ? (person ? person.previous?.fieldSeconds ?? 0 : baseline.duration) : undefined"
              :digits="1"
              unit=" 秒"
            />
          </div>
          <div v-if="person && mode === 'timeline'" class="stat-tile" :title="minimumEfficiencyHint">
            <span>绝技准备效率（最低 / 当前）</span>
            <span class="efficiency-values">
              <span v-if="person.current?.ultimateEfficiency?.minimum === null">无法满足</span>
              <ComparisonValue v-else :value="efficiencyPercent(person.current?.ultimateEfficiency?.minimum)" :digits="1" unit="%" />
              <span class="muted">/</span>
              <ComparisonValue :value="efficiencyPercent(person.current?.ultimateEfficiency?.current)" :digits="1" unit="%" />
            </span>
          </div>
        </div>

        <section class="damage-parts" aria-label="伤害构成">
          <div v-for="part in damageParts" :key="part.label" class="stat-tile">
            <span>{{ part.label }}</span>
            <meter min="0" max="100" :value="damageScope ? percent(part.amount(damageScope), damageScope.damage) : 0" :aria-label="part.label" />
            <ComparisonValue
              :value="damageScope ? percent(part.amount(damageScope), damageScope.damage) : 0"
              :baseline="baseline ? (baselineScope ? percent(part.amount(baselineScope), baselineScope.damage) : 0) : undefined"
              :digits="1"
              unit="%"
            />
          </div>
        </section>

        <section v-if="!person" aria-labelledby="team-contribution-heading">
          <div class="contribution-heading">
            <h3 id="team-contribution-heading">角色贡献</h3>
            <label class="stun-option">
              <input v-model="ignoreStunWindow" type="checkbox" />
              每秒削韧不记眩晕期
            </label>
          </div>
          <div class="table-scroll">
            <table aria-label="角色贡献">
              <thead>
                <tr>
                  <th scope="col">角色</th>
                  <th scope="col">伤害占比</th>
                  <th scope="col">晕眩贡献占比</th>
                  <th scope="col">站场时间</th>
                  <th scope="col">每秒站场伤害</th>
                  <th scope="col">每秒站场削韧</th>
                  <th v-if="mode === 'timeline'" scope="col" :title="minimumEfficiencyHint">最低绝技准备效率</th>
                  <th v-if="mode === 'timeline'" scope="col">当前绝技准备效率</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in members" :key="entry.id">
                  <th scope="row"><button type="button" class="member-link" @click="memberId = entry.id">{{ entry.name }}</button></th>
                  <td><ComparisonValue :value="percent(entry.current?.damage ?? 0, statistics.damage)" :baseline="baseline && percent(entry.previous?.damage ?? 0, baseline.damage)" :digits="1" unit="%" /></td>
                  <td><ComparisonValue :value="percent(entry.current?.stunApplied ?? 0, statistics.stunApplied)" :baseline="baseline && percent(entry.previous?.stunApplied ?? 0, baseline.stunApplied)" :digits="1" unit="%" /></td>
                  <td><ComparisonValue :value="entry.current?.fieldSeconds ?? 0" :baseline="baseline && (entry.previous?.fieldSeconds ?? 0)" :digits="1" unit=" 秒" /></td>
                  <td><ComparisonValue :value="damageRate(entry.current)" :baseline="baseline && damageRate(entry.previous)" :digits="1" /></td>
                  <td><ComparisonValue :value="stunRate(entry.current)" :baseline="baseline && stunRate(entry.previous)" :digits="1" /></td>
                  <td v-if="mode === 'timeline'">
                    <span v-if="entry.current?.ultimateEfficiency?.minimum === null">无法满足</span>
                    <ComparisonValue v-else :value="efficiencyPercent(entry.current?.ultimateEfficiency?.minimum)"
                      :baseline="efficiencyPercent(entry.previous?.ultimateEfficiency?.minimum)" :digits="1" unit="%" />
                  </td>
                  <td v-if="mode === 'timeline'"><ComparisonValue :value="efficiencyPercent(entry.current?.ultimateEfficiency?.current)"
                    :baseline="efficiencyPercent(entry.previous?.ultimateEfficiency?.current)" :digits="1" unit="%" /></td>
                </tr>
                <tr v-if="!members.length"><td :colspan="mode === 'timeline' ? 8 : 6" class="muted">队伍为空</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section v-else aria-labelledby="action-contribution-heading">
          <div class="contribution-heading">
            <h3 id="action-contribution-heading">动作贡献</h3>
            <div class="stats-controls" role="group" aria-label="动作贡献显示方式">
              <button type="button" class="btn btn-sm" :aria-pressed="actionMetricMode === 'share'"
                :class="{ 'btn-primary': actionMetricMode === 'share' }" @click="actionMetricMode = 'share'">占比</button>
              <button type="button" class="btn btn-sm" :aria-pressed="actionMetricMode === 'rate'"
                :class="{ 'btn-primary': actionMetricMode === 'rate' }" @click="actionMetricMode = 'rate'">效率</button>
            </div>
          </div>
          <div class="table-scroll">
            <table aria-label="动作贡献">
              <thead>
                <tr>
                  <th scope="col">动作</th>
                  <th scope="col">次数</th>
                  <th scope="col" title="该动作实际占用前台的总时间，以战斗计时为准">前台时长</th>
                  <template v-for="metric in actionMetrics" :key="metric.field">
                    <th scope="col" :title="'hint' in metric ? metric.hint : undefined">{{ metric.label }}</th>
                    <th scope="col" :title="actionMetricMode === 'rate' ? '贡献值 ÷ 该动作的前台总时长' : undefined">
                      {{ metric[actionMetricMode] }}
                    </th>
                  </template>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in actions" :key="entry.id">
                  <th scope="row">{{ ACTION_MAP.get(entry.id)?.name ?? entry.name }}</th>
                  <td><ComparisonValue :value="entry.current?.count ?? 0" :baseline="baseline && (entry.previous?.count ?? 0)" /></td>
                  <td><ComparisonValue :value="actionFieldTime(entry.current)" :baseline="baseline && actionFieldTime(entry.previous)" :digits="1" unit=" 秒" /></td>
                  <template v-for="metric in actionMetrics" :key="metric.field">
                    <td><ComparisonValue :value="entry.current?.[metric.field] ?? 0" :baseline="metric.previous === undefined ? undefined : entry.previous?.[metric.field] ?? 0" /></td>
                    <td><ComparisonValue
                      :value="actionMetricValue(entry.current, metric.field, metric.total)"
                      :baseline="metric.previous === undefined ? undefined : actionMetricValue(entry.previous, metric.field, metric.previous)"
                      :digits="1" :unit="actionMetricUnit"
                    /></td>
                  </template>
                </tr>
                <tr v-if="!actions.length"><td colspan="9" class="muted">此角色没有动作记录</td></tr>
              </tbody>
              <tfoot v-if="person.current?.resonanceCount || person.current?.resonanceDamage || person.previous?.resonanceCount || person.previous?.resonanceDamage">
                <tr>
                  <th scope="row">谐振伤害</th>
                  <td title="谐振槽填满的次数"><ComparisonValue :value="person.current?.resonanceCount ?? 0" :baseline="person.previous?.resonanceCount" /></td>
                  <td class="muted">—</td>
                  <td><ComparisonValue :value="person.current?.resonanceDamage ?? 0" :baseline="baseline && (person.previous?.resonanceDamage ?? 0)" /></td>
                  <td v-if="actionMetricMode === 'share'"><ComparisonValue :value="percent(person.current?.resonanceDamage ?? 0, person.current?.damage ?? 0)" :baseline="baseline && percent(person.previous?.resonanceDamage ?? 0, person.previous?.damage ?? 0)" :digits="1" unit="%" /></td>
                  <td v-else class="muted">—</td>
                  <td colspan="4" class="muted">—</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.statistics-dialog {
  box-sizing: border-box;
  width: min(1120px, 94vw);
  max-width: 94vw;
  max-height: 90vh;
  margin: auto;
  padding: 0;
  color: var(--text-primary);
}
.statistics-dialog[open] { display: flex; flex-direction: column; }
.statistics-dialog::backdrop { background: rgb(5 12 25 / 58%); }
.stats-header { flex-wrap: wrap; gap: 10px; padding: 14px 18px; margin: 0; border-bottom: 1px solid var(--border-subtle); }
h2, h3 { margin: 0; font-size: 1rem; }
.stats-scroll { display: grid; gap: 16px; overflow: auto; padding: 16px 18px 20px; }
.stats-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.efficiency-values { display: flex; align-items: baseline; gap: 5px; }
.stats-summary, .damage-parts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.damage-parts meter { display: block; width: 100%; height: 0.55rem; margin: 4px 0; accent-color: var(--accent); }
.stat-tile :deep(.comparison-value > span) { color: var(--text-primary); font-size: 1rem; font-weight: 650; }
.contribution-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
.stun-option { display: inline-flex; align-items: center; gap: 5px; font-size: 0.82rem; }
.table-scroll { overflow-x: auto; margin-top: 8px; }
table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
th, td { padding: 8px; border-bottom: 1px solid var(--border-subtle); text-align: left; vertical-align: top; }
th { white-space: nowrap; }
tfoot { background: var(--bg-subtle); }
.member-link { border: 0; padding: 0; background: none; color: var(--accent); cursor: pointer; font: inherit; text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 640px) {
  .stats-summary, .damage-parts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  th, td { padding: 7px 10px; }
}
</style>
