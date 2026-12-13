<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { ComputedMemberStats, ElementType } from '@sp-lab/engine'

export type PanelMetric = 'atk' | 'hp' | 'def' | 'crit' | 'amplitude' | 'ult' | 'stun' | 'allDamage' | 'skillDamage' | 'elementDamage' | 'finalDamage'

const props = defineProps<{
  member: ComputedMemberStats
  characterName: string
  element: ElementType
  metric: PanelMetric
}>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
onMounted(() => dialog.value?.showModal())

function formatValue(value: number, percent: boolean, digits = 2) {
  const text = (percent ? value * 100 : value).toLocaleString('zh-CN', { maximumFractionDigits: digits })
  return percent ? `${text}%` : text
}

function formatContribution(value: number, percent: boolean, digits?: number) {
  return `${value > 0 ? '+' : ''}${formatValue(value, percent, digits)}`
}

const detail = computed(() => {
  const { stats, statSources, displayPanel } = props.member
  function section(key: string, title: string, value: number, percent = true) {
    const sources = new Map<string, number>()
    for (const row of statSources?.[key] ?? []) {
      sources.set(row.label, (sources.get(row.label) ?? 0) + row.value)
    }
    return { key, title, value, percent, sources: [...sources].map(([label, amount]) => ({ label, amount })) }
  }

  const main = {
    atk: { title: '攻击力', base: 'baseAtk', ratio: 'atkPct', flat: 'flatAtk' },
    hp: { title: '生命值', base: 'baseHp', ratio: 'hpPct', flat: 'flatHp' },
    def: { title: '防御力', base: 'baseDef', ratio: 'defPct', flat: 'flatDef' },
  } as const
  const metric = props.metric
  if (metric === 'atk' || metric === 'hp' || metric === 'def') {
    const { title, base, ratio, flat } = main[metric]
    return {
      title,
      total: displayPanel[metric],
      exactTotal: stats[metric],
      formula: `基础${title} +（基础${title} × 百分比加成 + 固定加成）`,
      sections: [
        section(base, `基础${title}`, stats[base], false),
        section(ratio, '百分比加成', stats[ratio]),
        section(flat, '固定加成', stats[flat], false),
      ],
    }
  }

  const entries = {
    crit: [
      section('critRate', '暴击率', stats.critRate),
      section('critDmg', '暴击伤害', stats.critDmg),
    ],
    amplitude: [
      section('ampRate', '谐振暴击', stats.ampRate),
      section('ampMult', '谐振暴击倍率', stats.ampMult),
    ],
    ult: [section('ultChargeEff', '绝技准备效率', stats.ultChargeEff)],
    stun: [
      section('stunDmgBonus', '破势伤害', stats.stunDmgBonus),
      section('breakBoost', '击破增势', stats.breakBoost, false),
    ],
    allDamage: [section('allDmg', '通用伤害加成', stats.allDmg)],
    skillDamage: [
      section('basicDmg', '普攻伤害', stats.basicDmg), section('chargeDmg', '蓄力攻击伤害', stats.chargeDmg),
      section('skillDmg', '技能伤害', stats.skillDmg), section('ultDmg', '绝技伤害', stats.ultDmg),
      section('chainDmg', '奇袭技伤害', stats.chainDmg),
    ],
    elementDamage: [section(`elemDmg_${props.element}`, `${props.element}伤害加成`, stats.elemDmg[props.element])],
    finalDamage: [section('finalDmgPct', '最终伤害加成', stats.finalDmgPct)],
  }
  const sections = entries[metric]
  return { title: sections.map(({ title }) => title).join(' / '), sections }
})
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="modal-panel panel-detail" aria-labelledby="panel-detail-title" @close="emit('close')">
      <header class="panel-detail-header">
        <h2 id="panel-detail-title">{{ characterName }} · {{ detail.title }}来源</h2>
        <button type="button" class="btn btn-sm" autofocus @click="dialog?.close()">关闭</button>
      </header>
      <div class="panel-detail-content">
        <div v-if="detail.total !== undefined" class="panel-formula">
          <div>
            <span>面板{{ detail.title }}</span>
            <strong :title="formatValue(detail.exactTotal, false, 4)">{{ detail.total.toLocaleString('zh-CN') }}</strong>
          </div>
          <p>{{ detail.formula }}，面板取整</p>
        </div>
        <section v-for="section in detail.sections" :key="section.key" class="stat-sources">
          <header>
            <h3>{{ section.title }}</h3>
            <strong :title="formatValue(section.value, section.percent, 4)">{{ formatValue(section.value, section.percent) }}</strong>
          </header>
          <dl v-if="section.sources.length">
            <div v-for="source in section.sources" :key="source.label">
              <dt>{{ source.label }}</dt>
              <dd :title="formatContribution(source.amount, section.percent, 4)">
                {{ formatContribution(source.amount, section.percent) }}
              </dd>
            </div>
          </dl>
          <p v-else class="muted">当前为 0</p>
        </section>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.panel-detail {
  box-sizing: border-box;
  width: min(620px, 94vw);
  max-width: 94vw;
  max-height: 88vh;
  margin: auto;
  padding: 0;
  color: var(--text-primary);
}
.panel-detail[open] { display: flex; flex-direction: column; }
.panel-detail::backdrop { background: rgb(5 12 25 / 58%); }
.panel-detail-header, .panel-formula > div, .stat-sources header, .stat-sources dl > div {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
}
.panel-detail-header {
  align-items: center;
  padding: 13px 17px;
  border-bottom: 1px solid var(--border-subtle);
}
.panel-detail-header h2, .stat-sources h3 { margin: 0; font-size: 1rem; }
.panel-detail-content {
  overflow: auto;
  display: grid;
  gap: 11px;
  padding: 14px 17px 18px;
}
.panel-formula, .stat-sources {
  padding: 10px 12px;
  border: 1px solid var(--border-subtle);
  border-radius: 9px;
}
.panel-formula { background: var(--bg-subtle); }
.panel-formula strong { font-size: 1.3rem; }
.panel-formula p, .stat-sources p { margin: 5px 0 0; font-size: 0.8rem; color: var(--text-secondary); }
.stat-sources dl { margin: 6px 0 0; font-size: 0.82rem; }
.stat-sources dl > div { padding: 5px 0; border-top: 1px solid var(--border-subtle); }
.stat-sources dt { min-width: 0; overflow-wrap: anywhere; color: var(--text-secondary); }
.stat-sources dd { margin: 0; text-align: right; }
.stat-sources strong, .stat-sources dd, .panel-formula strong { font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
