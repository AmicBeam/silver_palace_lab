<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ACTION_MAP, ACTIONS_BY_CHAR, createDefaultFormulaConfig, getCharacterActionGuideBuffs,
  getEffectiveDurationTicks, getForegroundReleaseTicks, isActionDurationEstimated,
  type ActionDef, type ActionHitTiming, type CharacterDef, type WeaponResourceTrack,
} from '@sp-lab/engine'
import CatalogFilterStrip from './CatalogFilterStrip.vue'
import { catalogSkillActions, catalogActionSubgroups } from './catalogSkillGroups'

const props = defineProps<{ character: CharacterDef; skillNodeId: number; maxSkillLevel: number }>()
const formula = createDefaultFormulaConfig()
const comboNumberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const multiplierFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const actions = catalogSkillActions(props.character.id).get(props.skillNodeId) ?? []
const groups = catalogActionSubgroups(props.skillNodeId, actions)
const groupId = ref(groups[0]?.id ?? '')
const skillLevel = ref(props.maxSkillLevel)
const selectedGroup = computed(() => groups.find(({ id }) => id === groupId.value))
const showStamina = computed(() => selectedGroup.value?.actions.some((action) => action.staminaCost || action.staminaThreshold))

const cooldownsByDuration = new Map<number, string[]>()
for (const { name, cooldownTicks } of actions) {
  if (cooldownTicks <= 0) continue
  const names = cooldownsByDuration.get(cooldownTicks) ?? []
  names.push(name)
  cooldownsByDuration.set(cooldownTicks, names)
}
const cooldowns = [...cooldownsByDuration].map(([ticks, names]) => ({
  ticks, names: names.length === actions.length ? [] : [...new Set(names)],
}))

const rows = computed(() => (selectedGroup.value?.actions ?? []).map((action) => {
  const duration = getEffectiveDurationTicks(action, formula)
  const release = getForegroundReleaseTicks(action, duration)
  const levelIndex = skillLevel.value - 1
  const scale = action.scalesLv1To20[levelIndex] ?? action.scalesLv1To20.at(-1) ?? 0
  const resonance = action.resonanceByHitLevel?.reduce((sum, curve) => sum + (curve[levelIndex] ?? curve[0] ?? 0), 0)
    ?? action.resonanceGain
  const hitScales = (action.directHitTimings ?? action.estimatedDirectHits ?? []).map(({ scales, source, flat }) => ({
    scale: scales[levelIndex] ?? scales[0] ?? 0,
    source,
    flat: flat?.[levelIndex] ?? flat?.[0],
  }))
  const sources = new Set(hitScales.map(({ source }) => source ?? 'attack'))
  const hitDetails = hitScales.length > 1 || hitScales.some(({ flat }) => flat)
    ? hitScales.map((hit, index) => '第 ' + (index + 1) + ' 击 · ' + formatMultiplier(hit.scale, hit.source, hit.flat)).join('\n')
    : undefined
  return { action, duration, release, scale, resonance, hitDetails, varyingScaleSources: sources.size > 1,
    scaleSource: hitScales[0]?.source }
}))

const sourceNames = { attack: '', defense: '防御力', maxHp: '生命上限', targetMaxHp: '目标生命上限' }

function formatMultiplier(scale: number, source: ActionHitTiming['source'] = 'attack', flat?: number) {
  const name = sourceNames[source]
  const base = name ? name + ' × ' : ''
  const fixed = flat ? ' + ' + comboNumberFormat.format(flat) : ''
  return base + multiplierFormat.format(scale * 100) + '%' + fixed
}

function resourceValue(gain: number, cost = 0) {
  const text = comboNumberFormat.format(gain)
  if (!cost) return text
  const consumed = '−' + comboNumberFormat.format(cost)
  return gain ? text + ' / ' + consumed : consumed
}

function signedResource(value: number): string {
  return (value > 0 ? '+' : '') + Number(value.toFixed(2))
}

function comboActionInput(input: string) {
  return input.replaceAll('LMB', '左键').replaceAll('RMB', '右键')
}

function resourceName(track: WeaponResourceTrack): string {
  const resource = props.character.weaponResource
  if (track === 'secondary') return resource?.secondaryName ?? ''
  if (track === 'reserve') return resource?.reserveName ?? ''
  if (track === 'auxiliary') return resource?.auxiliaryName ?? ''
  return resource?.name ?? ''
}

function resourceChanges(action: ActionDef) {
  const resources = new Map<WeaponResourceTrack, { replacement?: string; delta: number; events: string[] }>()
  for (const { track, set, delta, tick } of action.weaponResources ?? []) {
    if (!resourceName(track)) continue
    if (set === undefined && !delta) continue
    const resource = resources.get(track) ?? { delta: 0, events: [] }
    const change = set === 0 ? '清空' : set !== undefined ? `设为 ${set}` : signedResource(delta ?? 0)
    if (set !== undefined) {
      resource.replacement = change
      resource.delta = 0
    }
    resource.delta += delta ?? 0
    resource.events.push(`${((tick ?? 0) / 10).toFixed(1)} 秒 ${change}${set !== undefined && delta ? ` ${signedResource(delta)}` : ''}`)
    resources.set(track, resource)
  }
  return [...resources].map(([track, { replacement, delta, events }]) => ({
    track,
    summary: [resourceName(track), replacement, delta ? signedResource(delta) : ''].filter(Boolean).join(' '),
    detail: events.join('\n'),
  }))
}

function actionPredecessorNames(action: ActionDef): string[] {
  const list = ACTIONS_BY_CHAR.get(action.characterId) ?? []
  const map = new Map(list.map((a) => [a.skillId, a.name]))
  return [...new Set([
    ...action.requiredPrevSkillIds.map((id) => map.get(id) ?? id),
    ...(action.requiredPrevActionIds ?? []).map((id) => ACTION_MAP.get(id)?.name ?? id),
  ])]
}

function switchTimingDescription(action: ActionDef, duration: number, release: number) {
  const recorded = (action.coaxialWindows ?? []).map(([start, end]) => `${(start / 10).toFixed(1)}–${(end / 10).toFixed(1)} 秒`)
  if (!recorded.length) return release < duration ? '动作起手后最早可切人的时刻' : '当前按收招后可切人计算'
  return `记录窗口 ${recorded.join('、')}。排轴保留 0.2 秒操作容错。`
}
</script>

<template>
  <div v-if="selectedGroup">
    <div class="skill-group-heading">
      <CatalogFilterStrip v-if="groups.length > 1" v-model="groupId" label="技能组" :options="groups" />
      <label class="skill-level">
        技能等级
        <select v-model.number="skillLevel" class="field-select">
          <option v-for="level in maxSkillLevel" :key="level" :value="level">Lv.{{ level }}</option>
        </select>
      </label>
    </div>
    <div class="skill-cooldown">
      <strong>冷却限制</strong>
      <span v-if="!cooldowns.length" class="muted">未记录固定冷却</span>
      <span v-for="{ ticks, names } in cooldowns" :key="ticks">
        {{ comboNumberFormat.format(ticks / 10) }} 秒<template v-if="names.length"> · {{ names.join('、') }}</template>
      </span>
    </div>
    <div class="catalog-table-scroll">
      <table class="data-table skill-group-table" :aria-label="selectedGroup.name + '分段数据'">
        <thead>
          <tr>
            <th scope="col">动作段</th>
            <th scope="col">倍率合计</th>
            <th scope="col" title="动作完整命中的基础值，消耗单列于同一格">反应釜</th>
            <th scope="col" title="动作完整命中的基础值，消耗单列于同一格">绝技回能</th>
            <th scope="col">破韧</th>
            <th scope="col">谐振累积</th>
            <th v-if="showStamina" scope="col">体力</th>
            <th scope="col">按键</th>
            <th scope="col">起手 / 前置连段</th>
            <th scope="col">专属资源与效果</th>
            <th scope="col">记录时长</th>
            <th scope="col">合轴起始点</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ action: a, duration, release, scale, resonance, hitDetails, varyingScaleSources, scaleSource } in rows" :key="a.id">
            <td><span class="catalog-item"><img v-if="a.iconUrl" :src="a.iconUrl" class="skill-ic" alt="" /><strong>{{ a.name }}</strong></span></td>
            <td class="action-multiplier" :title="hitDetails">
              {{ !a.hitCount ? '—' : varyingScaleSources ? '逐击倍率' : formatMultiplier(scale, scaleSource) }}
              <small v-if="a.hitCount" class="muted">· {{ a.hitCount }} 击</small>
            </td>
            <td class="action-multiplier">{{ resourceValue(a.reactorGain, a.reactorCost) }}</td>
            <td class="action-multiplier">{{ resourceValue(a.ultGain, a.ultCost) }}</td>
            <td class="action-multiplier">{{ resourceValue(a.stunGain) }}</td>
            <td class="action-multiplier">{{ resourceValue(resonance) }}</td>
            <td v-if="showStamina" class="action-multiplier">
              {{ resourceValue(-a.staminaCost) }}
              <small v-if="a.staminaThreshold" class="muted">需 ≥ {{ a.staminaThreshold }}</small>
            </td>
            <td><span class="keycap">{{ comboActionInput(a.inputKey) }}</span></td>
            <td>
              <span v-if="!a.isComboStarter && actionPredecessorNames(a).length" class="pill pill-gold">
                接在 {{ actionPredecessorNames(a).join(' / ') }} 之后
              </span>
              <span v-if="a.inputBranchReason || a.requiresEnemyAttack" class="pill pill-gold">{{ a.inputBranchReason ?? '需要敌人攻击触发' }}</span>
              <span v-if="a.combatUnavailableReason" class="pill pill-gold">{{ a.combatUnavailableReason }}</span>
              <span v-if="a.reactorCost" class="pill">切人时前台反应釜须满</span>
              <span v-if="a.ultCost" class="pill">绝技能量 ≥ {{ a.ultCost }}</span>
              <span v-if="a.requiresStunned" class="pill">敌人可处决</span>
              <span v-if="a.requiredConstellation" class="pill">本性 ≥ {{ a.requiredConstellation }}</span>
              <span v-if="a.ashleyMode" class="pill pill-gold">{{ a.ashleyMode === 'flare' ? '淬火状态' : '常态' }}</span>
              <span v-if="a.stateGate" class="pill pill-gold">{{ a.stateGate.active ? a.stateGate.name : `无${a.stateGate.name}` }}</span>
              <template v-for="(change, index) in a.weaponResources" :key="index">
                <span v-if="change.min !== undefined || change.max !== undefined || change.maxExclusive !== undefined" class="pill">
                  {{ resourceName(change.track) }}
                  <template v-if="change.min !== undefined">{{ change.min === 0.001 ? '> 0' : `≥ ${change.min}` }}</template>
                  <template v-if="change.maxExclusive !== undefined"> &lt; {{ change.maxExclusive }}</template>
                  <template v-else-if="change.max !== undefined"> ≤ {{ change.max }}</template>
                </span>
              </template>
            </td>
            <td class="resource-values">
              <span v-for="change in resourceChanges(a)" :key="change.track" :title="change.detail">{{ change.summary }}</span>
              <span v-for="benefit in getCharacterActionGuideBuffs(a)" :key="benefit" class="combo-effects">{{ benefit }}</span>
            </td>
            <td class="action-multiplier">
              {{ (duration / 10).toFixed(1) }} 秒
              <small v-if="isActionDurationEstimated(a)" class="muted">估算</small>
            </td>
            <td class="action-multiplier" :title="switchTimingDescription(a, duration, release)">
              {{ release < duration ? `${(release / 10).toFixed(1)} 秒` : '收招后' }}
              <small v-if="release >= duration && a.coaxialWindows?.length && !a.locksForeground && a.skillType !== 'Ultimate' && a.skillType !== 'Execution'"
                class="muted">容错内无提前点</small>
              <small v-else-if="a.switchTimingEstimated !== false" class="muted">{{ release < duration ? '估算' : '窗口待核' }}</small>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <p v-else class="muted">该角色的动作数据待校。</p>
</template>

<style scoped>
.skill-group-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.skill-group-heading :deep(.catalog-filter) { margin: 0; }
.skill-level { display: flex; align-items: center; gap: 6px; }
.skill-cooldown {
  display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline;
  margin: 8px 0; padding: 7px 10px; border-radius: 6px; background: var(--bg-subtle);
}
.catalog-table-scroll { overflow-x: auto; }
.catalog-item { display: inline-flex; align-items: center; gap: 7px; }
.skill-ic { width: 22px; height: 22px; object-fit: contain; }
.skill-group-table th, .skill-group-table td { padding: 5px 8px; white-space: nowrap; }
.action-multiplier { font-variant-numeric: tabular-nums; }
.resource-values > span + span::before { content: ' · '; color: var(--text-secondary); }
.combo-effects { color: var(--accent); }
.keycap {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  color: var(--text-secondary);
}
</style>
