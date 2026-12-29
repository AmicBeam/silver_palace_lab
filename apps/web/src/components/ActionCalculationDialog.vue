<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ACTION_MAP, CYNTHIA_CANDY_HOLD } from '@sp-lab/engine'
import type { ActionDamageCalculation, DamagePipeline, TimelineEventResult } from '@sp-lab/engine'
import { actionNumber, actionPanelRows, actionPercent, actionTime } from './actionPanel'

const props = defineProps<{
  event: TimelineEventResult
  resources: Array<{ label: string; value: string }>
  detachPoint?: number
  detached?: boolean
  interruptRange?: { min: number; max: number }
  interruptAt?: number
  dodgePoint?: number
  candyHold?: number | null
}>()
const emit = defineEmits<{
  close: []
  jump: [visualTick: number]
  detach: [enabled: boolean]
  interrupt: [ticks?: number]
  dodgeCancel: []
  candyHold: [ticks: number]
}>()
const candyHoldChoices = Array.from({ length: CYNTHIA_CANDY_HOLD.max - CYNTHIA_CANDY_HOLD.min + 1 },
  (_, index) => CYNTHIA_CANDY_HOLD.min + index)
const interruptChoices = computed(() => {
  const range = props.interruptRange
  return range ? Array.from({ length: range.max - range.min + 1 }, (_, index) => range.min + index) : []
})

function changeInterrupt(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  emit('interrupt', value ? Number(value) : undefined)
}
const dialog = ref<HTMLDialogElement | null>(null)
let pressedBackdrop = false
onMounted(() => dialog.value?.showModal())

function closeDialog() {
  dialog.value?.close()
  emit('close')
}

function isOutsideDialog({ clientX, clientY }: MouseEvent) {
  const bounds = dialog.value?.getBoundingClientRect()
  return Boolean(bounds && (clientX < bounds.left || clientX >= bounds.right ||
    clientY < bounds.top || clientY >= bounds.bottom))
}

function trackBackdropPress(event: PointerEvent) {
  pressedBackdrop = isOutsideDialog(event)
}

function closeOnBackdrop(event: MouseEvent) {
  if (pressedBackdrop && isOutsideDialog(event)) closeDialog()
}

const pipelineLabels: Record<DamagePipeline, string> = {
  normal_direct: '常规直伤', followup_direct: '追击直伤', element_abnormal: '元素异常伤害',
  abnormal_dot: '异常持续伤害', normal_dot: '常规持续伤害', true_damage: '真实伤害', heal: '治疗',
}
const multiplier = (value: number) => `${value.toFixed(4)}×`
const action = computed(() => ACTION_MAP.get(props.event.actionId))
const directDamage = computed(() => props.event.damage - (props.event.triggeredResonance?.damage ?? 0))
const healthTotals = computed(() => (props.event.healthChanges ?? []).reduce((totals, change) => {
  if (change.kind === 'cost') totals.cost += change.before - change.after
  else {
    totals.healing += change.after - change.before
    totals.overheal += change.overheal
  }
  return totals
}, { cost: 0, healing: 0, overheal: 0 }))

const settlements = computed(() => {
  const { directHits, calculation, isStunnedHit } = props.event
  if (directHits) return directHits.map((hit) => ({ ...hit, timed: true }))
  if (!calculation) return []
  return [{ timed: false, sourceName: undefined, sourceElement: undefined, tick: props.event.startTick, visualTick: props.event.visualStartTick ?? props.event.startTick,
    damage: directDamage.value, isStunned: isStunnedHit, calculation }]
})

function calculationRows({ baseScale, flatSkillDamage, targetDamageTakenPct, breakdown, stats }: ActionDamageCalculation) {
  return [
    { label: '伤害类型', value: pipelineLabels[breakdown.pipeline] },
    ...(breakdown.targetCount === 2 ? [{ label: '命中目标', value: '2 个，伤害合计' }] : []),
    { label: '伤害来源数值', value: actionNumber.format(breakdown.sourceStat) },
    { label: '防御承伤比', value: actionPercent(breakdown.defenseRatio) },
    { label: '防御后基数', value: actionNumber.format(breakdown.postDefBase) },
    { label: '原始倍率 / 有效倍率', value: `${actionPercent(baseScale)} / ${actionPercent(breakdown.effectiveScale)}` },
    { label: '固定技能伤害', value: actionNumber.format(flatSkillDamage) },
    { label: '目标受伤加成', value: actionPercent(targetDamageTakenPct) },
    { label: '增伤乘数', value: multiplier(breakdown.generalDmgMult) },
    { label: '伤害加深乘数', value: multiplier(breakdown.elemDmgMult) },
    { label: '抗性净区乘数', value: multiplier(breakdown.resNetMult) },
    { label: '暴击 / 谐振暴击期望乘数', value: multiplier(breakdown.critOrAmpMult) },
    { label: '破势增伤贡献', value: actionNumber.format(breakdown.nonBreakDamage ?? 0) },
    { label: '目标状态乘数', value: multiplier(breakdown.stage2Mult) },
    { label: '终伤乘数 / 固定终伤', value: `${multiplier(breakdown.stage3FinalMult)} / ${actionNumber.format(stats.finalDmgFlat)}` },
    { label: '暴击 / 非暴击伤害', value: `${actionNumber.format(breakdown.critDamage)} / ${actionNumber.format(breakdown.nonCritDamage)}` },
    { label: '结算期望伤害', value: actionNumber.format(breakdown.expectedDamage) },
  ]
}
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="modal-panel action-calculation-dialog"
      aria-labelledby="action-calculation-title"
      @pointerdown="trackBackdropPress"
      @click.self="closeOnBackdrop"
      @cancel.prevent="closeDialog"
    >
      <header class="action-dialog-header">
        <div>
          <h2 id="action-calculation-title">计算详情</h2>
          <strong>{{ event.characterName }} · {{ event.actionName }}</strong>
        </div>
        <button type="button" class="btn btn-sm" autofocus @click="closeDialog">关闭</button>
      </header>

      <dl class="calculation-grid action-overview">
        <div><dt>开始时刻</dt><dd>{{ actionTime(event.startTick) }}</dd></div>
        <div><dt>动作耗时</dt><dd>{{ actionTime(event.durationTicks) }}</dd></div>
        <div><dt>直伤期望</dt><dd>{{ actionNumber.format(directDamage) }}</dd></div>
        <div v-if="event.triggeredResonance"><dt>触发谐振伤害</dt><dd>{{ actionNumber.format(event.triggeredResonance.damage) }}</dd></div>
      </dl>

      <section v-if="candyHold !== undefined">
        <label>
          蓄力时间
          <select class="field-select" :value="candyHold ?? ''"
            @change="emit('candyHold', Number(($event.target as HTMLSelectElement).value))">
            <option v-if="candyHold === null" value="" disabled>旧轴 · 走表 0.2 秒</option>
            <option v-for="tick in candyHoldChoices" :key="tick" :value="tick">{{ actionTime(tick) }}</option>
          </select>
        </label>
        <p class="muted">蓄力期间挑战计时按 0.2 倍推进，已出手的队友动作照常结算。</p>
      </section>

      <section v-if="detachPoint !== undefined || detached">
        <label>
          <input type="checkbox" :checked="detached" @change="emit('detach', ($event.target as HTMLInputElement).checked)" />
          脱手<span v-if="detachPoint !== undefined">（{{ actionTime(detachPoint) }}）</span>
        </label>
        <p class="muted">在脱手点接同一角色的处决、Q 或闪避，原动作可继续结算。</p>
      </section>

      <section v-if="interruptRange || interruptAt !== undefined">
        <label>
          打断
          <select class="field-select" :value="interruptAt ?? ''" @change="changeInterrupt">
            <option value="">完整动作</option>
            <option v-if="interruptAt !== undefined && !interruptChoices.includes(interruptAt)" :value="interruptAt">
              {{ actionTime(interruptAt) }}（超出范围）
            </option>
            <option v-for="tick in interruptChoices" :key="tick" :value="tick">{{ actionTime(tick) }}</option>
          </select>
        </label>
        <p class="muted">从动作开始计时，在打断点接同一角色的处决、Q 或闪避。后续尚未发出的攻击会取消。</p>
        <button v-if="dodgePoint !== undefined" type="button" class="btn btn-sm" @click="emit('dodgeCancel')">
          接闪避取消后摇（{{ actionTime(dodgePoint) }}）
        </button>
      </section>

      <section>
        <h3>资源变化</h3>
        <dl class="calculation-grid">
          <div v-for="entry in resources" :key="entry.label"><dt>{{ entry.label }}</dt><dd>{{ entry.value }}</dd></div>
        </dl>
      </section>

      <section v-if="event.healthChanges?.length">
        <h3>生命与治疗</h3>
        <dl class="calculation-grid">
          <div><dt>生命消耗</dt><dd>{{ actionNumber.format(healthTotals.cost) }}</dd></div>
          <div><dt>实际治疗</dt><dd>{{ actionNumber.format(healthTotals.healing) }}</dd></div>
          <div><dt>溢出治疗</dt><dd>{{ actionNumber.format(healthTotals.overheal) }}</dd></div>
        </dl>
        <details>
          <summary>逐次结算</summary>
          <table class="data-table">
            <thead><tr><th scope="col">时刻</th><th scope="col">角色</th><th scope="col">结算</th><th scope="col">生命</th><th scope="col">溢出治疗</th></tr></thead>
            <tbody>
              <tr v-for="(change, index) in event.healthChanges" :key="index">
                <td>{{ actionTime(change.tick) }}</td><td>{{ change.targetName }}</td>
                <td>{{ change.kind === 'cost' ? '消耗' : '治疗' }} {{ actionNumber.format(Math.abs(change.after - change.before)) }}</td>
                <td :title="`生命上限 ${actionNumber.format(change.maxHp)}`">{{ actionNumber.format(change.before) }} → {{ actionNumber.format(change.after) }}</td>
                <td>{{ change.kind === 'heal' ? actionNumber.format(change.overheal) : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </details>
      </section>

      <section>
        <h3>命中与伤害结算<template v-if="event.directHits?.length">（{{ event.directHits.length }} 段）</template></h3>
        <p v-if="action?.estimatedDirectHits" class="muted">缺少原始时点，命中按动作时长估算。</p>
        <p v-else-if="action?.hitTimingEstimated" class="muted">命中时刻按当前模拟条件估算。</p>
        <p v-if="!settlements.length" class="muted">本动作没有结算伤害。</p>
        <details v-for="(hit, index) in settlements" :key="index" :open="index === 0" class="action-hit-calculation">
          <summary>
            <span v-if="hit.timed">{{ hit.sourceName || `第 ${index + 1} 段` }} · {{ actionTime(hit.tick) }}</span>
            <span v-else>{{ hit.damage ? '合并结算' : '起手面板' }}</span>
            <span v-if="hit.isStunned" class="pill">晕眩</span>
            <strong>{{ actionNumber.format(hit.damage) }}</strong>
          </summary>
          <template v-if="hit.calculation">
            <div v-if="hit.timed" class="action-hit-tools">
              <button type="button" class="btn btn-sm" @click="emit('jump', hit.visualTick)">定位到 {{ actionTime(hit.tick) }}</button>
            </div>
            <dl v-if="hit.timed || hit.damage" class="calculation-grid">
              <div v-for="entry in calculationRows(hit.calculation)" :key="entry.label"><dt>{{ entry.label }}</dt><dd>{{ entry.value }}</dd></div>
            </dl>
            <h4>角色面板</h4>
            <dl class="calculation-grid">
              <div v-for="entry in actionPanelRows(hit.calculation.stats, hit.sourceElement ?? event.element)" :key="entry.label"><dt>{{ entry.label }}</dt><dd>{{ entry.value }}</dd></div>
            </dl>
            <table v-if="hit.calculation.buffs.length" class="data-table action-buff-table">
              <caption>生效增益</caption>
              <thead>
                <tr>
                  <th scope="col">增益</th>
                  <th scope="col">效果</th>
                  <th scope="col">来源</th>
                  <th scope="col">到期时刻</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(buff, buffIndex) in hit.calculation.buffs" :key="buffIndex">
                  <th scope="row">{{ buff.name }}</th>
                  <td>{{ buff.summary || '—' }}</td>
                  <td>{{ buff.sourceName || '—' }}</td>
                  <td>{{ Number.isFinite(buff.endTick) ? actionTime(buff.endTick) : '持续生效' }}</td>
                </tr>
              </tbody>
            </table>
          </template>
        </details>
      </section>

      <section v-if="event.warnings.length || event.matchedRuleLabel || event.selfCheckNote">
        <h3>动作记录</h3>
        <p v-if="event.matchedRuleLabel">策略来源 {{ event.matchedRuleLabel }}</p>
        <p v-if="event.selfCheckNote">{{ event.selfCheckNote }}</p>
        <ul v-if="event.warnings.length"><li v-for="warning in event.warnings" :key="warning">{{ warning }}</li></ul>
      </section>
    </dialog>
  </Teleport>
</template>

<style scoped>
.action-calculation-dialog {
  width: min(780px, calc(100vw - 24px));
  max-width: none;
  max-height: min(85dvh, 860px);
  overflow: auto;
  color: var(--text-primary);
}
.action-calculation-dialog::backdrop { background: rgb(15 23 42 / 50%); }
.action-dialog-header { display: flex; justify-content: space-between; align-items: start; gap: 12px; }
.action-dialog-header h2 { margin: 0 0 4px; font-size: 18px; }
.action-calculation-dialog h3 { margin: 15px 0 6px; font-size: 14px; }
.action-calculation-dialog h4 { margin: 10px 0 4px; font-size: 12px; }
.action-calculation-dialog p, .action-calculation-dialog ul { margin: 6px 0; font-size: 12px; }
.calculation-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: 6px; margin: 0; }
.calculation-grid div { background: var(--bg-subtle); border-radius: 6px; padding: 5px 8px; min-width: 0; }
.calculation-grid dt { font-size: 11px; color: var(--text-secondary); }
.calculation-grid dd { margin: 2px 0 0; font-size: 13px; font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.action-overview { margin-top: 12px; }
.action-hit-calculation { border: 1px solid var(--border-subtle); border-radius: 8px; padding: 8px; margin-top: 6px; }
.action-hit-calculation summary { cursor: pointer; font-size: 13px; }
.action-hit-calculation summary strong { margin-left: 8px; color: var(--accent); }
.action-hit-calculation summary .pill { margin-left: 6px; }
.action-hit-tools { display: flex; justify-content: end; margin: 5px 0; }
.action-buff-table { font-size: 12px; }
.action-buff-table caption { text-align: left; padding: 10px 0 4px; font-weight: 700; }
.action-buff-table th, .action-buff-table td { padding: 5px 7px; vertical-align: top; overflow-wrap: anywhere; }
.action-buff-table tbody th { color: var(--text-primary); background: none; }
.action-buff-table tr > :last-child { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
</style>
