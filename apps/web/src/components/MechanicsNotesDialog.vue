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
  if (action.durationSource === 'placeholder') fields.push('时长缺少已核定的动作帧')
  else if (isActionDurationEstimated(action)) {
    const label = action.durationSource === 'unpacked_clock' ? '含顿帧推算的耗时' : '待复核的默认耗时'
    fields.push(`${label} ${(getEffectiveDurationTicks(action, defaultFormula) / 10).toFixed(1)} 秒`)
  }
  if (isHitEstimated(action)) fields.push('命中时点')
  if (action.switchTimingEstimated) fields.push('切人时点')
  return fields.join(' · ')
}
const isEstimated = (action: ActionDef) =>
  action.skillId !== 'parry_success' && !action.combatUnavailableReason && Boolean(estimatedTiming(action))
const estimateCharacters = computed(() => CHARACTERS.filter(({ id }) =>
  ((id !== '1001' && id !== '1002') || id === store.activeDetectiveId.value) && ACTIONS_BY_CHAR.get(id)?.some(isEstimated)))
const estimatedActions = computed(() => (ACTIONS_BY_CHAR.get(estimateCharacterId.value) ?? []).filter(isEstimated))
const pendingMechanics = [
  ['动作时长与命中', '缺少可对齐的命中帧时，单段暂放在有效动作时长的 50%，多段均匀分布在 25% 到 75%，蓄力招式从松手起算。缺少切人窗口记录时，暂用估算时点或动作结束点。'],
  ['法索', '长按技能的扣血单位和最低血量待实测，暂按每次消耗 5% 生命上限，并保留至少 1 点生命。'],
  ['阿芙', '拙稚的一击后的自动走火时点与伤害待核。'],
  ['红蔷薇、古科', '深红烂漫暂在收招时生成花朵，飞萤暂在古科收招时命中。实际生成或到达时间，以及多目标覆盖，仍待实测。'],
  ['馨西亚二世跃击', '转盘亮区和最快续接时点待实测。排轴暂用普通跃击 1.6 秒、高亮跃击 1.3 秒的固定续接时点。'],
  ['厄什栗', '淬火生效满 1 秒结算首跳，之后每秒一跳。与共燃于烬同刻到期的伤害按约定先结算。首跳时点和非满弹扫射的收尾帧仍待实测。'],
  ['考狄莱', '蓄力二级的扫掠和分支收尾时点仍待复核。'],
  ['梭闪', 'A4 后特约专送的免耗输入窗口待实测。'],
  ['菲斯', '持续射击按每 0.05 秒消耗 6 点慵懒感并结算一次，映射到 0.1 秒轴刻。摸鱼按 A2 至 A4 收招后起算。实际摸鱼起始帧和松手或资源耗尽时最后一发是否命中仍待实测。'],
  ['摩戈', '回场引爆与巨花周期伤害同刻时，暂先结算周期伤害。战技 50 至 150 点思绪各档的实际收招帧仍待实测。'],
  ['格林', '预热摄制暂按队友奇袭后 0.1 秒命中。'],
  ['库拉蒂', '守护之力的积攒和格挡释放过程仍待接入。'],
  ['雷可司', '本性 III 是否会因怒意自然恢复而叠加攻击力，仍待实测。'],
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
