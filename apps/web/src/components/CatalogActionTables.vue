<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ActionHitTiming, CharacterDef } from '@sp-lab/engine'
import CatalogFilterStrip from './CatalogFilterStrip.vue'
import { catalogSkillActions, catalogActionSubgroups } from './catalogSkillGroups'

const props = defineProps<{ character: CharacterDef; skillNodeId: number; maxSkillLevel: number }>()
const emit = defineEmits<{ openAction: [id: string] }>()
const comboNumberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const multiplierFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const actions = catalogSkillActions(props.character.id).get(props.skillNodeId) ?? []
const groups = catalogActionSubgroups(props.skillNodeId, actions)
const groupId = ref(groups[0]?.id ?? '')
const skillLevel = ref(props.maxSkillLevel)
const selectedGroup = computed(() => groups.find(({ id }) => id === groupId.value))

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
  return { action, scale, resonance, hitDetails, varyingScaleSources: sources.size > 1,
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
            <th scope="col">详情</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ action: a, scale, resonance, hitDetails, varyingScaleSources, scaleSource } in rows" :key="a.id">
            <td><span class="catalog-item"><img v-if="a.iconUrl" :src="a.iconUrl" class="skill-ic" alt="" /><strong>{{ a.name }}</strong></span></td>
            <td class="action-multiplier" :title="hitDetails">
              {{ !a.hitCount ? '—' : varyingScaleSources ? '逐击倍率' : formatMultiplier(scale, scaleSource) }}
              <small v-if="a.hitCount" class="muted">· {{ a.hitCount }} 击</small>
            </td>
            <td class="action-multiplier">{{ resourceValue(a.reactorGain, a.reactorCost) }}</td>
            <td class="action-multiplier">{{ resourceValue(a.ultGain, a.ultCost) }}</td>
            <td class="action-multiplier">{{ resourceValue(a.stunGain) }}</td>
            <td class="action-multiplier">{{ resourceValue(resonance) }}</td>
            <td>
              <button type="button" class="btn btn-sm" :aria-label="'查看动作详情 ' + a.name"
                @click="emit('openAction', a.id)">查看详情</button>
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
</style>
