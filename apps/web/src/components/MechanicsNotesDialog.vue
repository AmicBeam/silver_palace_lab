<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ACTIONS_BY_CHAR, CHARACTERS, createDefaultFormulaConfig, getEffectiveDurationTicks, isActionDurationEstimated, type ActionDef } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'

const emit = defineEmits<{ close: [] }>()
const store = useLabStore()
const dataNotes = ref<HTMLDialogElement>()
onMounted(() => dataNotes.value?.showModal())
const estimateCharacterId = ref('')
const defaultFormula = createDefaultFormulaConfig()
const isHitEstimated = (action: ActionDef) => Boolean(action.hitCount && (action.estimatedDirectHits?.length || action.hitTimingEstimated))
function estimatedTiming(action: ActionDef): string {
  const fields = []
  if (isActionDurationEstimated(action)) fields.push(`默认耗时 ${(getEffectiveDurationTicks(action, defaultFormula) / 10).toFixed(1)} 秒`)
  if (action.hitstopSec || action.timeStopMaskTicks) fields.push('顿帧或时停')
  if (isHitEstimated(action)) fields.push('命中时点')
  if (action.switchTimingEstimated) fields.push('切人时点')
  return fields.join(' · ')
}
const isEstimated = (action: ActionDef) => !action.combatUnavailableReason && Boolean(estimatedTiming(action))
const estimateCharacters = computed(() => CHARACTERS.filter(({ id }) =>
  ((id !== '1001' && id !== '1002') || id === store.activeDetectiveId.value) && ACTIONS_BY_CHAR.get(id)?.some(isEstimated)))
const estimatedActions = computed(() => (ACTIONS_BY_CHAR.get(estimateCharacterId.value) ?? []).filter(isEstimated))
const pendingMechanics = [
  ['动作时长与命中', '已定位公测帧的动作按 0.1 秒刻结算。缺少可对齐的命中时点时，单段暂放在有效动作时长的 50%，多段均匀分布在 25% 到 75%。蓄力招式从松手后计算。切人窗口待核时沿用现有估算，缺少估算则暂按动作结束可切人。'],
  ['侦探', '蓄力强化 E 后的 10% 绝技伤害加成暂未计入。公测技能文案与当前解包尚未确认这项增益及其持续时间。'],
  ['法索', '长按技能的扣血字段为 5。单位和扣血下限待实测，暂按每次消耗 5% 生命上限，并保留至少 1 点生命。'],
  ['阿芙', '散弹暂按同刻命中。绝技沿用已有走表时长和时停上限。拙稚的一击后的自动走火缺少计时和命中数据。'],
  ['红蔷薇、古科', '单目标按生成数量结算。深红烂漫暂在收招时生成花朵，飞萤暂在古科收招时命中。绝技飞萤暂用战技飞萤的倍率，技能 Lv.1 每只为攻击力的 10%。实际覆盖和到达时间仍待实测。'],
  ['劳伦、馨西亚二世', '摇闪暂占 0.3 秒。滚动 A4 默认 2.5 秒，提前松手按设定的命中时点截取，并按实际滚动时长给糖分。实际摇闪窗口和滚动命中节奏仍待实测。'],
  ['馨西亚二世跃击', '排轴中普通跃击自然落地 3.4 秒、续接 1.6 秒，高亮跃击自然落地 5.0 秒、续接 1.3 秒。续接动作在结束时接高亮或空中强化跃击。游戏内转盘亮区和最快连按节奏待实测。'],
  ['厄什栗', '淬火生效满 1 秒结算首跳，之后每秒一跳。与共燃于烬同刻到期的伤害按约定先结算。首跳时点和非满弹扫射的收尾帧仍待实测。'],
  ['考狄莱', '骑乘暂按 0.3 秒时首次命中一次，此后转速恢复翻倍，收尾暂用 1 秒。实际翻倍时长和对同一目标的命中次数仍待实测。'],
  ['梭闪', '特约专送暂沿用普通素白信笺的三段伤害。A4 后的免耗窗口和专送是否有独立伤害段仍待实测。'],
  ['菲斯', '持续射击按每 0.05 秒消耗 6 点慵懒感并结算一次，映射到 0.1 秒轴刻。摸鱼按 A2 至 A4 收招后起算。实际摸鱼起始帧和松手或资源耗尽时最后一发是否命中仍待实测。'],
  ['摩戈', '巨花暂按每 0.5 秒一跳。回场引爆和周期伤害同刻时，暂先结算周期伤害。战技引导逐 0.2 秒扣思绪并结算。50 至 150 点各档的实际收招帧仍待实测。'],
  ['汀思黎', '钢弹满 3 颗时补一发重弹。当前按两种弹药独立留存计算，触发时是否会扣掉钢弹仍待实测。'],
  ['格林', '预热摄制暂按队友奇袭后 0.1 秒命中。'],
  ['库拉蒂', '公测指令支持霜盾格挡结束接 A3、成功化解接独立的反击 A3。守护之力的积攒和格挡释放过程仍待接入。'],
  ['雷可司', '本性 III 已计入动作积攒的怒意。每秒自然恢复的怒意是否也叠攻仍待实测。'],
] as const
</script>

<template>
  <dialog ref="dataNotes" class="mechanics-dialog modal-panel" aria-labelledby="mechanics-dialog-title" @close="emit('close')">
    <div class="card-title">
      <span id="mechanics-dialog-title">待确认机制</span>
      <form method="dialog"><button type="submit" class="btn btn-sm" autofocus>关闭</button></form>
    </div>
    <section class="mechanics-body" aria-labelledby="mechanics-estimates-title">
      <h2 id="mechanics-estimates-title">当前估算与待核对项</h2>
      <dl class="mechanics-list">
        <div v-for="[character, note] in pendingMechanics" :key="character">
          <dt>{{ character }}</dt><dd>{{ note }}</dd>
        </div>
      </dl>
      <details class="mechanics-action-details">
        <summary>按角色查看动作估算</summary>
        <label class="mechanics-character">
          <span>角色</span>
          <select v-model="estimateCharacterId" class="field-input">
            <option disabled value="">选择角色</option>
            <option v-for="character in estimateCharacters" :key="character.id" :value="character.id">{{ character.name }}</option>
          </select>
        </label>
        <table v-if="estimatedActions.length" class="data-table">
          <thead><tr><th scope="col">动作</th><th scope="col">估算字段</th></tr></thead>
          <tbody>
            <tr v-for="action in estimatedActions" :key="action.id">
              <th scope="row">{{ action.name }}</th>
              <td>{{ estimatedTiming(action) }}</td>
            </tr>
          </tbody>
        </table>
      </details>
    </section>
  </dialog>
</template>

<style scoped>
.mechanics-dialog { margin: auto; color: inherit; width: min(680px, calc(100% - 32px)); max-width: none; }
.mechanics-dialog::backdrop { background: rgb(0 0 0 / 55%); }
.mechanics-body { max-height: min(65vh, 560px); overflow-y: auto; padding-right: 8px; }
.mechanics-body h2 { font-size: 14px; margin: 4px 0; }
.mechanics-list { margin: 0; }
.mechanics-list > div { padding: 10px 0; border-bottom: 1px solid var(--border-subtle); }
.mechanics-list > div:last-child { border-bottom: 0; }
.mechanics-list dt { font-weight: 650; }
.mechanics-list dd { margin: 3px 0 0; }
.mechanics-action-details { border-top: 1px solid var(--border-subtle); padding-top: 10px; }
.mechanics-action-details summary { cursor: pointer; font-weight: 650; }
.mechanics-character { display: flex; align-items: center; gap: 8px; margin: 10px 0; }
</style>
