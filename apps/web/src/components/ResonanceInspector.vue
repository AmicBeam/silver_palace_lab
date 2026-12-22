<script setup lang="ts">
import { computed } from 'vue'
import type { ActiveBuffInfo, TimelineEventResult, TimelineResonanceEvent } from '@sp-lab/engine'
import { RESONANCE_DAMAGE_LABELS } from './rotationPresentation'

const props = defineProps<{
  resonance: TimelineResonanceEvent
  source?: Pick<TimelineEventResult, 'characterName' | 'actionName'>
  alternatives: TimelineResonanceEvent[]
  buffs: Array<ActiveBuffInfo & { stacks: number }>
}>()
const emit = defineEmits<{ select: [resonance: TimelineResonanceEvent] }>()
const time = (tick: number) => `${(tick / 10).toFixed(1)}s`
const multiplier = (value: number) => `${value.toFixed(3)}×`
const percent = (value: number) => `${(value * 100).toFixed(1)}%`
const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })

const stats = computed(() => {
  const { panel, hits, pipeline } = props.resonance
  const appliesTargetState = pipeline === 'element_abnormal'
  const entries: Array<{ label: string; value: string; title?: string }> = [
    { label: '贡献加权攻击力', value: numberFormat.format(panel.attack) },
    { label: '谐振暴击 / 净暴击率', value: `${percent(panel.ampRate)} / ${percent(panel.effectiveAmpRate)}` },
    { label: '谐振暴击倍率 / 期望乘数', value: `${percent(panel.ampMult)} / ${multiplier(panel.expectedAmpMult)}` },
    { label: '增伤 × 加深', value: `${multiplier(panel.generalDmgMult)} · ${multiplier(panel.elemDmgMult)}` },
    { label: '触发时元素净抗 × 谐振净抗', value: `${multiplier(panel.resNetMult)} · ${multiplier(panel.abnormalResMult)}` },
    { label: '终伤乘数', value: multiplier(panel.finalDmgMult) },
  ]
  if (props.resonance.absorbedPoints) entries.push({
    label: '吞噬另一目标的槽值', value: numberFormat.format(props.resonance.absorbedPoints) + ' 点',
  })
  if (panel.finalDmgFlat) entries.push({ label: '固定终伤', value: numberFormat.format(panel.finalDmgFlat) })
  if (panel.targetDamageTakenPct) entries.push({ label: '目标受到伤害加成', value: percent(panel.targetDamageTakenPct) })
  if (appliesTargetState && hits.some(({ isStunned }) => isStunned)) {
    entries.push({
      label: '额外晕眩易伤乘数',
      value: multiplier(1 + panel.stunVulnerability),
      title: '谐振瞬伤命中晕眩目标时采用的独立乘数。1.000× 表示没有额外增幅。',
    })
  }
  if (appliesTargetState && panel.unstunnedDamageReduction && hits.some(({ isStunned }) => !isStunned)) {
    entries.push({ label: '非晕眩命中减伤', value: percent(panel.unstunnedDamageReduction) })
  }
  if (panel.overflowResonance > 0) entries.push({
    label: '槽值结转', value: `${numberFormat.format(panel.overflowResonance)} 点`,
  })
  return entries
})

function chooseResonance(event: Event) {
  const id = (event.target as HTMLSelectElement).value
  const resonance = props.alternatives.find((candidate) => candidate.id === id)
  if (resonance) emit('select', resonance)
}
</script>

<template>
  <div class="resonance-details">
    <label v-if="alternatives.length > 1" class="resonance-choice">
      <span>{{ alternatives.length }} 次谐振触发</span>
      <select class="field-select" :value="resonance.id" @change="chooseResonance">
        <option v-for="event in alternatives" :key="event.id" :value="event.id">
          {{ time(event.triggerTick) }} · {{ event.effectName }} · {{ RESONANCE_DAMAGE_LABELS[event.pipeline] }} · {{ event.hits.length }} 段 · {{ numberFormat.format(event.damage) }}
        </option>
      </select>
    </label>
    <div class="resonance-heading">
      <div>
        <strong>{{ resonance.effectName }}</strong>
        <div class="muted resonance-source">
          {{ time(resonance.triggerTick) }}<template v-if="source"> · {{ source.characterName }} · {{ source.actionName }}</template>
        </div>
      </div>
      <span class="pill" :class="`elem-${resonance.element}`">{{ resonance.element }}</span>
    </div>
    <div class="resonance-total">
      <span>{{ RESONANCE_DAMAGE_LABELS[resonance.pipeline] }} · {{ resonance.hits.length }} 段</span>
      <strong>{{ numberFormat.format(resonance.damage) }}</strong>
    </div>
    <dl class="resonance-panel">
      <div v-for="stat in stats" :key="stat.label" :title="stat.title">
        <dt>{{ stat.label }}</dt>
        <dd>{{ stat.value }}</dd>
      </div>
    </dl>
    <section v-if="resonance.hits.length" class="resonance-section">
      <h3>结算明细{{ resonance.targetCount === 2 ? '（单体倍率，双目标合计伤害）' : '' }}</h3>
      <p v-if="resonance.targetCount === 2 && resonance.element === '燃烧'" class="muted">首行为两次主爆，次行为两次互相溅射。</p>
      <table>
        <thead><tr><th>时刻</th><th>结算倍率</th><th>伤害</th></tr></thead>
        <tbody>
          <tr v-for="(hit, index) in resonance.hits" :key="index">
            <td>{{ time(hit.tick) }}<span v-if="hit.isStunned" class="stunned-label">晕眩</span></td>
            <td>{{ multiplier(hit.effectiveScale) }}</td>
            <td>{{ numberFormat.format(hit.damage) }}</td>
          </tr>
        </tbody>
      </table>
    </section>
    <p v-else class="muted">本轴内没有结算命中。</p>
    <section v-if="buffs.length" class="resonance-section">
      <h3>生效增益</h3>
      <div v-for="buff in buffs" :key="`${buff.id}:${buff.sourceSlot}`" class="resonance-buff">
        <strong>{{ buff.name }}<template v-if="buff.stacks > 1"> ×{{ buff.stacks }}</template></strong>
        <div class="muted">{{ buff.summary }} · {{ buff.sourceName }}</div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.resonance-details { display: grid; gap: 10px; font-size: 12px; }
.resonance-choice { display: flex; gap: 8px; align-items: center; }
.resonance-choice select { min-width: 0; flex: 1; }
.resonance-heading,
.resonance-total,
.resonance-panel div { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.resonance-heading strong { font-size: 15px; }
.resonance-source { margin-top: 2px; }
.resonance-total { padding: 7px 9px; border-radius: 6px; background: var(--accent-soft); }
.resonance-total strong { color: var(--accent); font-size: 17px; font-variant-numeric: tabular-nums; }
.resonance-panel { margin: 0; }
.resonance-panel div { padding: 3px 0; }
.resonance-panel dt,
.resonance-section th { color: var(--text-secondary); }
.resonance-panel dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; }
.resonance-section { border-top: 1px solid var(--border-subtle); padding-top: 7px; }
.resonance-section h3 { margin: 0 0 4px; font-size: 12px; }
.resonance-section table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.resonance-section th,
.resonance-section td { text-align: right; padding: 3px 0; }
.resonance-section :is(th, td):first-child { text-align: left; }
.stunned-label { margin-left: 3px; color: var(--gold); font-size: 10px; }
.resonance-buff { margin-top: 4px; padding: 4px 7px; border-left: 2px solid var(--success); background: var(--bg-subtle); }
</style>
