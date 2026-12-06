<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  CATALYSTS,
  CATALYST_MAP,
  CHARACTER_MAP,
  ELEMENT_ICON_MAP,
  ENEMIES,
  MAX_CATALYSTS_PER_MEMBER,
  MOTIVES,
  MOTIVE_MAP,
  REACTOR_CATALYST_COSTS,
  REVELATIONS,
  REVELATION_MAP,
  REVELATION_AFFIXES,
  GEAR_MAP,
  GEAR_LEVELS,
  GEAR_PIECES,
  GEAR_RARITIES,
  GEAR_SLOTS,
  equipGear,
  formatGearAttribute,
  getEquippedGear,
  getMotiveBaseStats,
  getMotiveRefinement,
  getStandardSuitGear,
  getTalentLevel,
  SUITS,
  computeMemberCatalystPower,
  computeTeamCatalystPower,
  getTeamCatalystPowerLimit,
  pickBestMotiveForProfession,
} from '@sp-lab/engine'
import type { CatalystDef, GearSlot } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import AssetPicker, { type AssetPickerOption } from './AssetPicker.vue'
import LoadoutRankPanel from './LoadoutRankPanel.vue'
import BuildExportModal from './BuildExportModal.vue'
import ComparisonValue from './ComparisonValue.vue'
import RotationStatisticsDialog from './RotationStatisticsDialog.vue'
import PanelStatDialog, { type PanelMetric } from './PanelStatDialog.vue'
import reactorIcon from '../assets/icon_submodule_jeweled_team_jeweled.png'

const store = useLabStore()
const activeSlot = ref(0)
const centerPanelMode = ref<'member' | 'reactor'>('member')
const reactorTargetSlot = ref(0)
const reactorElemFilter = ref<string>('全部')
const draggedCatalyst = ref<string | null>(null)
const catalystOptimizerRunning = ref(false)
const catalystOptimizerStatus = ref('')
const showLoadoutRank = ref(false)
const showTalents = ref(false)
const exportModalOpen = ref(false)
const comparisonOpen = ref(false)
const selectedMetric = ref<PanelMetric | null>(null)

function selectMemberSlot(slot: number) {
  activeSlot.value = slot
  centerPanelMode.value = 'member'
}

function openReactorPanel() {
  centerPanelMode.value = 'reactor'
  showLoadoutRank.value = false
}

function onBuildKeyDown(ev: KeyboardEvent) {
  if (store.activePage.value !== 'build') return
  if (store.settingsOpen.value || exportModalOpen.value || comparisonOpen.value || selectedMetric.value) return
  const target = ev.target as HTMLElement | null
  if (target && (target.tagName === 'TEXTAREA' || target.isContentEditable)) return
  const mod = ev.ctrlKey || ev.metaKey
  if (!mod) return
  const key = ev.key.toLowerCase()
  if (key === 'z' && !ev.shiftKey) {
    if (store.undoTeam()) ev.preventDefault()
  } else if (key === 'y' || (key === 'z' && ev.shiftKey)) {
    if (store.redoTeam()) ev.preventDefault()
  }
}

onMounted(() => window.addEventListener('keydown', onBuildKeyDown))
onUnmounted(() => window.removeEventListener('keydown', onBuildKeyDown))

const currentMember = computed(() => store.team.value[activeSlot.value])
const currentChar = computed(() =>
  currentMember.value?.characterId ? CHARACTER_MAP.get(currentMember.value.characterId) ?? null : null,
)
const currentTalents = computed(() => {
  const member = currentMember.value
  return Object.entries(currentChar.value?.talentAttributes ?? {}).map(([key, nodes]) => {
    const max = nodes.length
    const level = getTalentLevel(member, key, max)
    let bonus = 0
    const options = nodes.map((value, index) => {
      bonus += value
      return `${index + 1}/${max} · ${formatGearAttribute({ key, value: bonus }).valueText}`
    })
    return {
      key, max, level, label: formatGearAttribute({ key, value: 0 }).label,
      options: [`0/${max}`, ...options],
    }
  })
})
const talentProgress = computed(() => {
  const selected = currentTalents.value.reduce((total, { level }) => total + level, 0)
  const available = currentTalents.value.reduce((total, { max }) => total + max, 0)
  return `${selected}/${available}`
})

function setTalentLevel(key: string, level: number) {
  const member = currentMember.value
  member.talentLevels = { ...member.talentLevels, [key]: level }
}

const currentComputed = computed(() => store.teamStats.value.members.get(activeSlot.value) ?? null)
const currentRev = computed(() =>
  currentMember.value?.revelationId ? REVELATION_MAP.get(currentMember.value.revelationId) ?? null : null,
)
const currentMotiveEffect = computed(() => {
  const member = currentMember.value
  const motive = MOTIVE_MAP.get(member?.motiveId ?? '')
  return motive && member ? getMotiveRefinement(motive, member.motiveRefinement)?.desc : undefined
})

const matchingMotives = computed(() => {
  if (!currentChar.value) return MOTIVES
  return MOTIVES.filter((m) => m.profession === currentChar.value!.profession)
})

const characterPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '（空槽位）', sublabel: '不编入角色' },
  ...store.visibleCharacters.value.map((c) => ({
    value: c.id,
    label: c.name,
    iconUrl: c.avatarUrl,
    rarity: c.rarity,
    badgeIcons: [c.elementIconUrl, c.professionIconUrl].filter(Boolean),
    tag: c.element,
    tagClass: `elem-${c.element}`,
    sublabel: [c.profession, c.roleTag, `绝技上限 ${c.ultMax}`].filter(Boolean).join(' · '),
    meta: `Lv.80 攻 ${Math.floor(c.statsLv80.atk)} · 生 ${Math.floor(c.statsLv80.hp)}`,
  })),
])

const motivePickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无动机', sublabel: '不装配角色动机' },
  ...matchingMotives.value.map((m) => {
    const level = currentMember.value?.level ?? 80
    const { atk, hp } = getMotiveBaseStats(m, level)
    return {
      value: m.id,
      label: m.name,
      iconUrl: m.iconUrl,
      rarity: m.rarity,
      badgeIcons: [m.professionIconUrl].filter(Boolean),
      tag: m.profession,
      sublabel: `Lv.${level} 攻 ${Math.floor(atk)} · 生 ${Math.floor(hp)}`,
      meta: getMotiveRefinement(m, currentMember.value?.motiveRefinement ?? 1)?.desc ?? '',
    }
  }),
])

const suitPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无套装', sublabel: '不装配演绎套装' },
  ...SUITS.map((s) => ({
    value: s.id,
    label: s.name,
    iconUrl: s.iconUrl,
    tag: s.threshold ? s.threshold.desc : '无阈值',
    tagClass: s.threshold ? 'pill-gold' : '',
    sublabel: s.effectText,
  })),
])

const revelationPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无启示', sublabel: '不装配 5 号位启示' },
  ...REVELATIONS.map((r) => ({
    value: r.id,
    label: r.name,
    iconUrl: r.iconUrl,
    tag: `Lv.${r.level} · ${r.mainStat.label}`,
    sublabel: r.substats.map((s) => s.label).join(' / '),
    meta: r.passiveText,
  })),
])

const revelationAffixOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '未附记' },
  ...REVELATION_AFFIXES
    .filter((affix) => !affix.characterId || affix.characterId === currentMember.value?.characterId)
    .map((affix) => ({ value: affix.id, label: affix.description, rarity: affix.rarity, meta: affix.name })),
])

function onCharacterChange(slot: number, nextId: string | null) {
  const member = store.team.value[slot]
  if (!member) return
  if (!nextId) {
    member.characterId = null
    return
  }
  if (member.characterId !== nextId) {
    member.revelationAffixId = null
    delete member.talentLevels
  }
  member.characterId = nextId
  const ch = CHARACTER_MAP.get(nextId)
  if (ch) {
    const curMotive = member.motiveId ? MOTIVES.find((m) => m.id === member.motiveId) : null
    if (!curMotive || curMotive.profession !== ch.profession) {
      const bestMotive = pickBestMotiveForProfession(ch.profession)
      member.motiveId = bestMotive ? bestMotive.id : null
    }
  }
}

const currentGear = computed(() => currentMember.value ? getEquippedGear(currentMember.value) : [])
const currentSuitId = computed(() => currentComputed.value?.activeSuitId ?? null)
const currentSuitTotals = computed(() => {
  if (!currentSuitId.value) return []
  const totals = { ...currentComputed.value?.suitBonuses }
  for (const piece of currentGear.value) {
    for (const { key, value } of [...piece.main, ...piece.sub]) {
      totals[key] = (totals[key] ?? 0) + value
    }
  }
  return Object.entries(totals).filter(([, value]) => value !== 0)
    .map(([key, value]) => ({
      key,
      ...formatGearAttribute({ key, value, compact: true }),
      preciseValue: formatGearAttribute({ key, value }).valueText,
    }))
})
const showIndividualGear = computed(() =>
  !currentSuitId.value && (currentMember.value?.gearIds !== undefined || currentGear.value.length > 0),
)
function sharedGearValue(key: 'level' | 'rarity', fallback: number): number {
  const [first, ...rest] = currentGear.value
  return first ? rest.every((piece) => piece[key] === first[key]) ? first[key] : 0 : fallback
}
const currentGearLevel = computed(() => sharedGearValue('level', 80))
const currentGearRarity = computed(() => sharedGearValue('rarity', 5))
const gearOptions = new Map(GEAR_SLOTS.map((slot) => [slot, [
  { value: null, label: '未装备' },
  ...GEAR_PIECES.filter((item) => item.slot === slot)
    .sort((a, b) => b.level - a.level || b.rarity - a.rarity)
    .map((item) => ({
      value: item.id,
      label: item.name,
      sublabel: `Lv.${item.level} · ${item.rarity}★`,
      meta: [...item.main, ...item.sub].map((attribute) => formatGearAttribute(attribute).label).join(' / '),
    })),
]]))

function applyGearSuit(id: string | null, level = currentGearLevel.value || 80, rarity = currentGearRarity.value || 5) {
  const member = currentMember.value
  if (!member) return
  if (!id && !currentSuitId.value) {
    if (!member.gearIds) equipGear(member, currentGear.value)
    return
  }
  equipGear(member, getStandardSuitGear(id, 4, rarity, level))
}

function selectGearPiece(slot: GearSlot, id: string | null) {
  if (!currentMember.value) return
  const preserved = currentGear.value.filter((item) => item.slot !== slot)
  const piece = id ? GEAR_MAP.get(id) : undefined
  equipGear(currentMember.value, piece?.slot === slot ? [...preserved, piece] : preserved)
}

const comparisonBaseline = computed(() => store.baselineSnapshot.value?.statistics)

const teamElementSet = computed(() => new Set(store.teamStats.value.distinctElements))

const teamCatalystPower = computed(() => computeTeamCatalystPower(store.team.value))
const catalystPowerLimit = computed(() => getTeamCatalystPowerLimit(store.formulaConfig.value.maxTeamCatalystPower))
const totalEquippedCatalysts = computed(() =>
  store.team.value.reduce((acc, m) => acc + (m.catalystIds?.length ?? 0), 0),
)

const filteredCatalysts = computed(() =>
  CATALYSTS.filter((c) => reactorElemFilter.value === '全部' || c.element === reactorElemFilter.value),
)
const reactorElemTabs = ['全部', '通用', '燃烧', '凝结', '重力']

function getCatalystOwner(catId: string): { slot: number; name: string } | null {
  for (const m of store.team.value) {
    if ((m.catalystIds ?? []).includes(catId)) {
      const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
      return { slot: m.slot, name: ch?.name ?? `位置${m.slot + 1}` }
    }
  }
  return null
}

function isCatalystElementUnlocked(cat: CatalystDef): boolean {
  return cat.element === '通用' || teamElementSet.value.has(cat.element)
}

function canSetCatalysts(slot: number, ids: string[], movedId?: string): boolean {
  const previous = store.team.value[slot].catalystIds ?? []
  const owner = movedId ? getCatalystOwner(movedId) : null
  let power = teamCatalystPower.value - computeMemberCatalystPower(previous) + computeMemberCatalystPower(ids)
  if (owner && owner.slot !== slot) {
    const source = store.team.value[owner.slot].catalystIds ?? []
    power += computeMemberCatalystPower(source.filter((id) => id !== movedId)) - computeMemberCatalystPower(source)
  }
  return power <= Math.max(catalystPowerLimit.value, teamCatalystPower.value)
}

async function optimizeCatalysts() {
  catalystOptimizerRunning.value = true
  catalystOptimizerStatus.value = ''
  try {
    const result = await store.runCatalystOptimizer()
    catalystOptimizerStatus.value = result
      ? `已完成装配 · 功率 ${result.power} · ${Math.round(result.dps).toLocaleString()} DPS`
      : '计算期间方案有改动，请重新装配。'
  } catch {
    catalystOptimizerStatus.value = '装配计算失败，请重试。'
  } finally {
    catalystOptimizerRunning.value = false
  }
}

function toggleCatalystForSlot(slot: number, cat: CatalystDef) {
  const member = store.team.value[slot]
  if (!member || !member.characterId) return
  if (!member.catalystIds) member.catalystIds = []
  const idx = member.catalystIds.indexOf(cat.id)
  if (idx >= 0) {
    member.catalystIds.splice(idx, 1)
    return
  }
  if (!isCatalystElementUnlocked(cat)) return
  const owner = getCatalystOwner(cat.id)
  if (owner && owner.slot !== member.slot) return
  if (member.catalystIds.length >= MAX_CATALYSTS_PER_MEMBER) return
  const updated = [...member.catalystIds, cat.id]
  if (canSetCatalysts(slot, updated)) member.catalystIds = updated
}

function removeCatalystFromSlot(slot: number, catId: string) {
  const member = store.team.value[slot]
  if (!member?.catalystIds) return
  member.catalystIds = member.catalystIds.filter((id) => id !== catId)
}

function startCatalystDrag(event: DragEvent, id: string) {
  if (!event.dataTransfer) return
  draggedCatalyst.value = id
  event.dataTransfer.setData('text/plain', id)
  event.dataTransfer.effectAllowed = 'move'
}

function allowCatalystDrop(event: DragEvent, slot?: number, index?: number) {
  const id = draggedCatalyst.value
  if (!id) return
  if (slot !== undefined) {
    const member = store.team.value[slot]
    const catalyst = CATALYST_MAP.get(id)
    const ids = member?.catalystIds ?? []
    if (!member?.characterId || !catalyst || !isCatalystElementUnlocked(catalyst)) return
    if (index === undefined && ids.length >= MAX_CATALYSTS_PER_MEMBER && !ids.includes(id)) return
    if (!canSetCatalysts(slot, rearrangeCatalysts(ids, id, index), id)) return
  } else if (!getCatalystOwner(id)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}

function rearrangeCatalysts(ids: string[], id: string, index?: number): string[] {
  const updated = ids.filter((equippedId) => equippedId !== id)
  const insertAt = Math.min(index ?? updated.length, updated.length)
  updated.splice(insertAt, updated.length >= MAX_CATALYSTS_PER_MEMBER ? 1 : 0, id)
  return updated
}

function dropCatalyst(event: DragEvent, slot?: number, index?: number) {
  allowCatalystDrop(event, slot, index)
  const id = draggedCatalyst.value
  draggedCatalyst.value = null
  if (!id || !event.defaultPrevented) return
  const owner = getCatalystOwner(id)
  if (slot === undefined) {
    if (owner) removeCatalystFromSlot(owner.slot, id)
    return
  }
  const member = store.team.value[slot]
  const equipped = rearrangeCatalysts(member.catalystIds ?? [], id, index)
  if (owner && owner.slot !== slot) removeCatalystFromSlot(owner.slot, id)
  member.catalystIds = equipped
  reactorTargetSlot.value = slot
}

function clearAllTeamCatalysts() {
  for (const m of store.team.value) m.catalystIds = []
}
</script>

<template>
  <div class="build-grid">
    <!-- Left Column: Squad Summary & Enemy (假想实验 default) -->
    <aside class="col-stack">
      <section class="card">
        <h2 class="card-title">
          <span>4 人小队总览</span>
          <span v-if="store.teamStats.value.phaseTransitionActive" class="pill pill-gold">
            相变激活 +42.7% 终伤
          </span>
          <span v-else class="pill">
            {{ store.teamStats.value.distinctElements.length }} 色（需 3 色激活相变）
          </span>
        </h2>

        <div class="resonance-synergy-box">
          <div class="res-syn-head">
            <span class="res-syn-title">队伍谐振</span>
            <span class="muted" style="font-size: 11px">
              {{ store.teamStats.value.distinctElements.length }} 属性
              <template v-if="store.teamStats.value.phaseTransitionActive">· 相变已激活</template>
            </span>
          </div>
          <div class="res-syn-list">
            <div
              v-for="er in store.teamStats.value.elementResonances"
              :key="er.element"
              class="res-syn-chip"
              :class="{ 'same-elem': er.isSameElementGroup }"
              :title="`${er.element}谐振 · ${er.effectName}。 ${er.description} 同属性命中叠加同一个谐振槽。谐振伤害按该属性队员的平均谐振爆发结算。`"
            >
              <img :src="ELEMENT_ICON_MAP[er.element]" class="res-syn-icon" alt="" />
              <div class="res-syn-body">
                <div class="res-syn-top">
                  <strong>{{ er.element }} · {{ er.effectName }}</strong>
                  <span class="pill res-count-pill" :class="er.isSameElementGroup ? 'pill-accent' : ''">
                    {{ er.isSameElementGroup ? `同色 ×${er.count}` : '×1' }}
                  </span>
                </div>
                <div class="muted" style="font-size: 10.5px">
                  均爆发 {{ er.avgResonanceBurst.toFixed(2) }}× · 可用{{ er.element }}催化剂
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="slot-list">
          <button
            v-for="m in store.team.value"
            :key="m.slot"
            type="button"
            class="slot-card"
            :class="{ active: centerPanelMode === 'member' && activeSlot === m.slot }"
            @click="selectMemberSlot(m.slot)"
          >
            <div class="slot-avatar-wrap">
              <img
                v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
                :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
                class="avatar"
                alt=""
              />
              <div v-else class="avatar avatar-empty">+</div>
            </div>
            <div class="slot-info">
              <div class="slot-head">
                <strong>{{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `槽位 ${m.slot + 1}（空）` }}</strong>
                <div v-if="m.characterId && CHARACTER_MAP.get(m.characterId)" class="icon-badge-row">
                  <img
                    v-if="CHARACTER_MAP.get(m.characterId)!.elementIconUrl"
                    :src="CHARACTER_MAP.get(m.characterId)!.elementIconUrl"
                    class="mini-badge-icon"
                    :title="CHARACTER_MAP.get(m.characterId)!.element"
                    alt=""
                  />
                  <img
                    v-if="CHARACTER_MAP.get(m.characterId)!.professionIconUrl"
                    :src="CHARACTER_MAP.get(m.characterId)!.professionIconUrl"
                    class="mini-badge-icon"
                    :title="CHARACTER_MAP.get(m.characterId)!.profession"
                    alt=""
                  />
                  <span class="pill" :class="`elem-${CHARACTER_MAP.get(m.characterId)!.element}`">
                    {{ CHARACTER_MAP.get(m.characterId)!.element }}
                  </span>
                </div>
              </div>
              <div class="muted" v-if="store.teamStats.value.members.get(m.slot)">
                攻 {{ store.teamStats.value.members.get(m.slot)!.displayPanel.atk }} · 暴
                {{ (store.teamStats.value.members.get(m.slot)!.stats.critRate * 100).toFixed(1) }}% /
                {{ (store.teamStats.value.members.get(m.slot)!.stats.critDmg * 100).toFixed(0) }}%
                <span v-if="(m.catalystIds?.length ?? 0) > 0">
                  · 釜 {{ m.catalystIds!.map((id) => CATALYST_MAP.get(id)?.name).filter(Boolean).join('/') }}
                </span>
              </div>
            </div>
          </button>

          <!-- 5th Row: Dedicated 4-Character Reactor Catalyst Configuration Entry -->
          <button
            type="button"
            class="slot-card reactor-entry-row"
            :class="{ active: centerPanelMode === 'reactor' }"
            @click="openReactorPanel"
          >
            <img class="reactor-entry-icon" :src="reactorIcon" alt="" />
            <div class="slot-info">
              <div class="slot-head">
                <strong>反应釜催化剂配置</strong>
                <span class="pill pill-accent">功率 {{ teamCatalystPower }}</span>
              </div>
              <div class="muted">
                全队已装 {{ totalEquippedCatalysts }} / 12 槽 · 点击统一配置 4 人催化剂
              </div>
            </div>
          </button>
        </div>
      </section>

      <section class="card">
        <h2 class="card-title">敌对目标（默认假想实验）</h2>
        <select v-model="store.enemyId.value" class="field-select">
          <option v-for="en in ENEMIES" :key="en.id" :value="en.id">
            [{{ en.category }}] {{ en.name }}
          </option>
        </select>
        <div class="stat-grid" style="margin-top: 10px">
          <div class="stat-tile">
            <span>等级 / 防御</span>
            <strong>Lv.{{ store.enemy.value.level }} / {{ store.enemy.value.def }}</strong>
          </div>
          <div class="stat-tile">
            <span>敌人生命值</span>
            <strong>{{ store.enemy.value.maxHp ? store.enemy.value.maxHp.toLocaleString() : '无限血（木桩）' }}</strong>
          </div>
          <div class="stat-tile">
            <span>晕眩上限 / 时长</span>
            <strong>{{ store.enemy.value.maxStun }} / {{ store.enemy.value.stunDurationSec }}s</strong>
          </div>
          <div class="stat-tile">
            <span>谐振满槽 / 环境攻</span>
            <strong>{{ store.enemy.value.resonanceThreshold }} / +{{ Math.round(store.enemy.value.envTeamAtkPct * 100) }}%</strong>
          </div>
        </div>
        <p class="muted" style="margin: 8px 0 0">{{ store.enemy.value.note }}</p>
      </section>
    </aside>

    <!-- Center Column: Dedicated 4-Character Reactor Panel OR Active Character Build Editor -->
    <section class="card" v-if="centerPanelMode === 'reactor'">
      <div class="card-title">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
          <span>全队反应釜催化剂配置</span>
          <span class="pill pill-accent">全队总功率 {{ teamCatalystPower }} / {{ catalystPowerLimit }}</span>
          <span class="pill">单人槽位阶梯功率 1 / 2 / 4</span>
        </div>
        <div style="display: flex; gap: 6px; align-items: center">
          <button
            type="button"
            class="btn btn-sm"
            :disabled="store.teamUndoStack.value.length === 0"
            title="撤销配装改动 (Ctrl+Z)"
            @click="store.undoTeam()"
          >
            ↶ 撤销
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="store.teamRedoStack.value.length === 0"
            title="重做配装改动 (Ctrl+Y)"
            @click="store.redoTeam()"
          >
            ↷ 重做
          </button>
          <button type="button" class="btn btn-sm" @click="clearAllTeamCatalysts">清空全部</button>
          <button type="button" class="btn btn-sm"
            :disabled="catalystOptimizerRunning || !store.steps.value.length" @click="optimizeCatalysts">
            {{ catalystOptimizerRunning ? '装配计算中…' : '智能装配' }}
          </button>
          <button type="button" class="btn btn-sm btn-primary" @click="centerPanelMode = 'member'">
            返回角色配装
          </button>
        </div>
      </div>

      <p class="muted" style="margin: 0 0 10px; font-size: 12px">
        拖动催化剂可装配、换位或放回库存，也可选中角色后点击装配。同一种催化剂全队只能装备一次。
      </p>
      <p v-if="catalystOptimizerStatus" class="muted" role="status">{{ catalystOptimizerStatus }}</p>

      <!-- 4-Character Reactor Slots Overview Grid -->
      <div class="reactor-squad-grid">
        <div
          v-for="m in store.team.value"
          :key="m.slot"
          class="reactor-member-card"
          :class="{ active: reactorTargetSlot === m.slot, empty: !m.characterId }"
          @click="m.characterId && (reactorTargetSlot = m.slot)"
          @dragover="allowCatalystDrop($event, m.slot)"
          @drop="dropCatalyst($event, m.slot)"
        >
          <div class="rmc-head">
            <img
              v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
              :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
              class="mini-avatar"
              alt=""
            />
            <strong>
              {{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `位置 ${m.slot + 1}（空）` }}
            </strong>
            <span v-if="m.characterId && CHARACTER_MAP.get(m.characterId)" class="pill" :class="`elem-${CHARACTER_MAP.get(m.characterId)!.element}`">
              {{ CHARACTER_MAP.get(m.characterId)!.element }}
            </span>
            <span class="muted" style="margin-left: auto; font-size: 11px">
              功率 {{ computeMemberCatalystPower(m.catalystIds) }}
            </span>
          </div>

          <div class="rmc-slots">
            <div
              v-for="idx in MAX_CATALYSTS_PER_MEMBER"
              :key="idx"
              class="rmc-slot-pill"
              :draggable="Boolean(m.catalystIds?.[idx - 1])"
              @dragstart.stop="startCatalystDrag($event, m.catalystIds![idx - 1])"
              @dragend="draggedCatalyst = null"
              @dragover.stop="allowCatalystDrop($event, m.slot, idx - 1)"
              @drop.stop="dropCatalyst($event, m.slot, idx - 1)"
            >
              <template v-if="m.catalystIds && m.catalystIds[idx - 1]">
                <span class="rmc-cost">{{ REACTOR_CATALYST_COSTS[idx - 1] }}W</span>
                <strong class="rmc-cat-name">{{ CATALYST_MAP.get(m.catalystIds[idx - 1])?.name }}</strong>
                <button
                  type="button"
                  class="cat-rm-btn"
                  @click.stop="removeCatalystFromSlot(m.slot, m.catalystIds[idx - 1])"
                >
                  ×
                </button>
              </template>
              <template v-else>
                <span class="muted" style="font-size: 11px">空槽（+{{ REACTOR_CATALYST_COSTS[idx - 1] }}W）</span>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- Catalyst Library Picker for Selected Target Slot -->
      <div class="reactor-lib-head">
        <strong style="font-size: 13px">
          正在为「{{
            store.team.value[reactorTargetSlot]?.characterId
              ? CHARACTER_MAP.get(store.team.value[reactorTargetSlot]!.characterId!)?.name
              : `位置 ${reactorTargetSlot + 1}`
          }}」分配催化剂
        </strong>
        <div style="display: flex; gap: 5px; flex-wrap: wrap">
          <button
            v-for="tab in reactorElemTabs"
            :key="tab"
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': reactorElemFilter === tab }"
            @click="reactorElemFilter = tab"
          >
            {{ tab }}
          </button>
        </div>
      </div>

      <div class="catalyst-grid catalyst-grid-tall" @dragover="allowCatalystDrop($event)" @drop="dropCatalyst($event)">
        <button
          v-for="cat in filteredCatalysts"
          :key="cat.id"
          type="button"
          class="catalyst-card"
          :class="{
            equipped: (store.team.value[reactorTargetSlot]?.catalystIds ?? []).includes(cat.id),
            occupied: getCatalystOwner(cat.id) && getCatalystOwner(cat.id)!.slot !== reactorTargetSlot,
            locked: !isCatalystElementUnlocked(cat),
          }"
          :aria-disabled="
            !store.team.value[reactorTargetSlot]?.characterId ||
            !isCatalystElementUnlocked(cat) ||
            Boolean(getCatalystOwner(cat.id) && getCatalystOwner(cat.id)!.slot !== reactorTargetSlot) ||
            (!(store.team.value[reactorTargetSlot]?.catalystIds ?? []).includes(cat.id) &&
              ((store.team.value[reactorTargetSlot]?.catalystIds?.length ?? 0) >= MAX_CATALYSTS_PER_MEMBER ||
                !canSetCatalysts(reactorTargetSlot, [...(store.team.value[reactorTargetSlot]?.catalystIds ?? []), cat.id])))
          "
          :draggable="isCatalystElementUnlocked(cat)"
          :title="cat.desc"
          @dragstart="startCatalystDrag($event, cat.id)"
          @dragend="draggedCatalyst = null"
          @click="toggleCatalystForSlot(reactorTargetSlot, cat)"
        >
          <div class="cat-top">
            <strong>{{ cat.name }}</strong>
            <span
              class="pill cat-elem-pill"
              :class="cat.element === '通用' ? '' : `elem-${cat.element}`"
            >
              {{ cat.element }}
            </span>
          </div>
          <div class="cat-desc">{{ cat.desc }}</div>
          <div class="cat-foot">
            <span class="muted">{{ cat.tags.join(' · ') }}</span>
            <span
              v-if="(store.team.value[reactorTargetSlot]?.catalystIds ?? []).includes(cat.id)"
              class="cat-status ok"
            >
              已装配
            </span>
            <span
              v-else-if="getCatalystOwner(cat.id) && getCatalystOwner(cat.id)!.slot !== reactorTargetSlot"
              class="cat-status"
            >
              {{ getCatalystOwner(cat.id)!.name }} 已用
            </span>
            <span v-else-if="!isCatalystElementUnlocked(cat)" class="cat-status warn">
              需队含{{ cat.element }}
            </span>
          </div>
        </button>
      </div>
    </section>

    <section class="card" v-else-if="currentMember">
      <div class="card-title">
        <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 8px">
          <span>位置 {{ activeSlot + 1 }} 配装配置</span>
          <span v-if="currentChar" class="pill" :class="`elem-${currentChar.element}`">
            {{ currentChar.element }} · {{ currentChar.profession }}
          </span>
          <span v-if="currentChar?.roleTag" class="pill pill-accent">{{ currentChar.roleTag }}</span>
        </div>
        <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap">
          <button
            type="button"
            class="btn btn-sm"
            :disabled="store.teamUndoStack.value.length === 0"
            title="撤销配装改动 (Ctrl+Z)"
            @click="store.undoTeam()"
          >
            ↶ 撤销
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="store.teamRedoStack.value.length === 0"
            title="重做配装改动 (Ctrl+Y)"
            @click="store.redoTeam()"
          >
            ↷ 重做
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :disabled="!currentChar"
            @click="exportModalOpen = true"
          >
            🖼️ 导出全队长图
          </button>
          <button
            type="button"
            class="btn btn-sm"
            :class="{ 'btn-primary': showLoadoutRank }"
            :disabled="!currentChar"
            @click="showLoadoutRank = !showLoadoutRank"
          >
            {{ showLoadoutRank ? '返回配装编辑' : '🏆 单角色择优与排行' }}
          </button>
        </div>
      </div>

      <LoadoutRankPanel v-if="showLoadoutRank && currentChar" :slot-index="activeSlot" />

      <div v-else class="editor-sections">
        <!-- Row 1: Character (Visual Picker), Level, 本性 (0–6 阶) -->
        <div class="form-row-char">
          <div>
            <span class="field-label">角色（含属性 / 职业贴图）</span>
            <AssetPicker
              :model-value="currentMember.characterId"
              :options="characterPickerOptions"
              placeholder="选择出战角色"
              :columns="2"
              @update:model-value="onCharacterChange(activeSlot, $event)"
            />
          </div>
          <label>
            <span class="field-label">角色等级（1–80）</span>
            <input v-model.number="currentMember.level" type="number" min="1" max="80" class="field-input" />
          </label>
          <label>
            <span class="field-label">本性（0–6 阶）</span>
            <input v-model.number="currentMember.constellation" type="number" min="0" max="6" class="field-input" />
          </label>
        </div>

        <template v-if="currentChar">
          <!-- Skill Levels -->
          <div class="skill-level-row">
            <label>
              <span class="field-label">普攻等级</span>
              <input v-model.number="currentMember.skillLevels.basic" type="number" min="1" max="20" class="field-input" />
            </label>
            <label>
              <span class="field-label">技能等级</span>
              <input v-model.number="currentMember.skillLevels.skill" type="number" min="1" max="20" class="field-input" />
            </label>
            <label>
              <span class="field-label">绝技等级（上限 {{ currentChar.ultMax }}）</span>
              <input v-model.number="currentMember.skillLevels.ultimate" type="number" min="1" max="20" class="field-input" />
            </label>
            <label>
              <span class="field-label">奇袭技等级</span>
              <input v-model.number="currentMember.skillLevels.chain" type="number" min="1" max="20" class="field-input" />
            </label>
            <button v-if="currentTalents.length" type="button" class="btn btn-sm talent-toggle"
              :aria-expanded="showTalents" aria-controls="talent-levels" @click="showTalents = !showTalents">
              天赋树 <span class="muted">{{ talentProgress }}</span>
            </button>
          </div>
          <div v-if="currentTalents.length" v-show="showTalents" id="talent-levels" class="talent-levels">
            <label v-for="talent in currentTalents" :key="talent.key" class="talent-level">
              <span>{{ talent.label }}</span>
              <select :value="talent.level" class="field-select"
                @change="setTalentLevel(talent.key, Number(($event.target as HTMLSelectElement).value))">
                <option v-for="(option, level) in talent.options" :key="level" :value="level">{{ option }}</option>
              </select>
            </label>
          </div>

          <!-- Motive (Strictly profession-locked visual picker!) -->
          <div class="form-row-picker">
            <div>
              <span class="field-label">
                动机（严格匹配「{{ currentChar.profession }}」职业 · 可选 {{ matchingMotives.length }} 件）
              </span>
              <AssetPicker
                v-model="currentMember.motiveId"
                :options="motivePickerOptions"
                placeholder="选择同职业动机"
              />
            </div>
            <label>
              <span class="field-label">共感等阶（1–5）</span>
              <input v-model.number="currentMember.motiveRefinement" type="number" min="1" max="5" class="field-input" />
            </label>
            <p v-if="currentMotiveEffect" class="muted motive-effect">{{ currentMotiveEffect }}</p>
          </div>

          <div class="revelation-box">
            <div class="gear-set-row" :class="{ 'gear-set-row--suit': currentSuitId }">
              <div>
                <span class="field-label">演绎四件套</span>
                <AssetPicker
                  :model-value="currentSuitId"
                  :options="suitPickerOptions"
                  placeholder="选择整套行装"
                  multiline-sublabel
                  @update:model-value="applyGearSuit"
                />
              </div>
              <label v-if="currentSuitId">
                <span class="field-label">整套装等</span>
                <select class="field-select" :value="currentGearLevel"
                  @change="applyGearSuit(currentSuitId, Number(($event.target as HTMLSelectElement).value))">
                  <option v-if="!currentGearLevel" :value="0" disabled>混搭</option>
                  <option v-for="level in GEAR_LEVELS" :key="level" :value="level">Lv.{{ level }}</option>
                </select>
              </label>
              <label v-if="currentSuitId">
                <span class="field-label">整套品质</span>
                <select class="field-select" :value="currentGearRarity"
                  @change="applyGearSuit(currentSuitId, currentGearLevel || 80, Number(($event.target as HTMLSelectElement).value))">
                  <option v-if="!currentGearRarity" :value="0" disabled>混搭</option>
                  <option v-for="rarity in GEAR_RARITIES" :key="rarity" :value="rarity">{{ rarity }} 星</option>
                </select>
              </label>
            </div>
            <div v-if="currentSuitTotals.length" class="gear-set-totals" aria-label="四件套总加成"
              title="四件行装属性与当前生效的常驻套装加成">
              <span class="field-label">四件套总加成</span>
              <span v-for="stat in currentSuitTotals" :key="stat.key" class="pill" :title="`${stat.label} ${stat.preciseValue}`">
                {{ stat.label }} <strong>{{ stat.valueText }}</strong>
              </span>
            </div>
            <div v-if="showIndividualGear" class="gear-piece-grid">
              <div v-for="slot in GEAR_SLOTS" :key="slot" class="gear-piece">
                <span class="field-label">{{ slot }}</span>
                <AssetPicker
                  :model-value="currentGear.find((item) => item.slot === slot)?.id ?? null"
                  :options="gearOptions.get(slot) ?? []"
                  placeholder="选择具体行装"
                  @update:model-value="selectGearPiece(slot, $event)"
                />
                <div v-for="item in currentGear.filter((piece) => piece.slot === slot)" :key="item.id" class="gear-attributes">
                  <span v-for="stat in [...item.main, ...item.sub].map(formatGearAttribute)" :key="stat.label">
                    {{ stat.label }} {{ stat.valueText }}
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div v-if="currentComputed?.suitThresholdDesc" class="threshold-box">
            <span>4 件套阈值：{{ currentComputed.suitThresholdDesc }}</span>
            <span class="pill" :class="currentComputed.suitThresholdMet ? 'pill-success' : 'pill-danger'">
              {{ currentComputed.suitThresholdMet ? '已达标' : '尚未达标' }}
            </span>
          </div>

          <!-- 启示 (5th slot) visual picker + 3 independent study levels -->
          <div class="revelation-box">
            <div>
              <span class="field-label">启示（5 号位）</span>
              <AssetPicker
                v-model="currentMember.revelationId"
                :options="revelationPickerOptions"
                placeholder="选择 5 号位启示"
              />
            </div>
            <div v-if="currentRev" class="form-row-3" style="margin-top: 10px">
              <label v-for="(sub, idx) in currentRev.substats" :key="sub.label">
                <span class="field-label">
                  {{ sub.label }}：{{ (sub.levels[currentMember.revelationStudyLevels[idx]] * 100).toFixed(1) }}%
                </span>
                <input
                  v-model.number="currentMember.revelationStudyLevels[idx]"
                  type="range"
                  min="0"
                  max="5"
                  step="1"
                  style="width: 100%"
                />
                <span class="muted">已达研读 Lv.{{ currentMember.revelationStudyLevels[idx] }}</span>
              </label>
            </div>
            <p v-if="currentRev" class="muted" style="margin: 6px 0 0">{{ currentRev.passiveText }}</p>
          </div>
          <div class="revelation-box">
            <span class="field-label">附记（选择已获得的一条）</span>
            <AssetPicker
              :model-value="currentMember.revelationAffixId ?? null"
              :options="revelationAffixOptions"
              placeholder="选择附记"
              @update:model-value="currentMember.revelationAffixId = $event"
            />
            <p v-if="!currentRev && currentMember.revelationAffixId" class="muted" style="margin: 6px 0 0">
              装备启示后，已选附记生效。
            </p>
          </div>

        </template>
      </div>
    </section>

    <!-- Right Column: Exact Panel & DPS Overview -->
    <aside class="col-stack">
      <section class="card" v-if="currentComputed && currentChar">
        <h2 class="card-title">
          <div style="display: flex; align-items: center; gap: 6px">
            <img :src="currentChar.avatarUrl" class="mini-avatar" alt="" />
            <span>{{ currentChar.name }} 实时面板</span>
          </div>
        </h2>
        <div class="stat-grid">
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'atk'">
            <span>攻击力</span>
            <strong>{{ currentComputed.displayPanel.atk.toLocaleString() }}</strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'hp'">
            <span>生命值</span>
            <strong>{{ currentComputed.displayPanel.hp.toLocaleString() }}</strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'crit'">
            <span>暴击 / 暴伤</span>
            <strong>
              {{ (currentComputed.stats.critRate * 100).toFixed(1) }}% /
              {{ (currentComputed.stats.critDmg * 100).toFixed(0) }}%
            </strong>
            <span v-if="currentComputed.stats.critRate > 1" class="pill pill-danger" style="margin-top: 2px">
              暴击溢出 +{{ ((currentComputed.stats.critRate - 1) * 100).toFixed(1) }}%
            </span>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'amplitude'">
            <span>振幅系数 / 倍率</span>
            <strong>
              {{ (currentComputed.stats.ampRate * 100).toFixed(1) }}% /
              {{ (currentComputed.stats.ampMult * 100).toFixed(0) }}%
            </strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'ult'">
            <span>绝技准备效率</span>
            <strong>{{ (currentComputed.stats.ultChargeEff * 100).toFixed(0) }}%</strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'stun'">
            <span>晕眩加深 / 击破增势</span>
            <strong>
              {{ (currentComputed.stats.stunDmgBonus * 100).toFixed(0) }}% /
              {{ Math.round(currentComputed.stats.breakBoost) }}
            </strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'allDamage'">
            <span>通用伤害加成</span>
            <strong>+{{ (currentComputed.stats.allDmg * 100).toFixed(1) }}%</strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'elementDamage'">
            <span>{{ currentChar.element }}伤害加成</span>
            <strong>+{{ ((currentComputed.stats.elemDmg[currentChar.element] ?? 0) * 100).toFixed(1) }}%</strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'finalDamage'">
            <span>最终伤害加成</span>
            <strong>+{{ (currentComputed.stats.finalDmgPct * 100).toFixed(1) }}%</strong>
          </button>
        </div>
      </section>

      <section class="card">
        <div class="card-title">
          <span>当前排轴伤害总览</span>
          <div class="snapshot-actions">
            <button type="button" class="btn btn-sm" @click="comparisonOpen = true">配装对比</button>
            <button type="button" class="btn btn-sm" @click="store.saveComparisonSnapshot()">
              {{ comparisonBaseline ? '更新快照' : '基线快照' }}
            </button>
            <button v-if="comparisonBaseline" type="button" class="btn btn-sm" @click="store.clearComparisonSnapshot()">清除快照</button>
          </div>
        </div>
        <div class="stat-grid">
          <div class="stat-tile">
            <span>期望 DPS</span>
            <strong style="color: var(--accent)"><ComparisonValue :value="store.timelineResult.value.dps" :baseline="comparisonBaseline?.dps" /></strong>
          </div>
          <div class="stat-tile">
            <span>总伤害（{{ store.timelineResult.value.totalSeconds }}s）</span>
            <strong><ComparisonValue :value="store.timelineResult.value.totalDamage" :baseline="comparisonBaseline?.damage" /></strong>
          </div>
          <div class="stat-tile">
            <span>直伤 / 谐振伤害</span>
            <strong>
              {{ store.timelineResult.value.directDamage.toLocaleString() }} /
              {{ store.timelineResult.value.resonanceDamage.toLocaleString() }}
            </strong>
          </div>
          <div class="stat-tile">
            <span>破韧 / 谐振次数</span>
            <strong>{{ store.timelineResult.value.stunCount }} 次 / {{ store.timelineResult.value.resonanceCount }} 次</strong>
          </div>
        </div>

        <div class="share-list">
          <div v-for="m in store.team.value" :key="m.slot" class="share-row">
            <img
              v-if="m.characterId && CHARACTER_MAP.get(m.characterId)"
              :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl"
              class="mini-avatar"
              alt=""
            />
            <span class="share-name">{{ m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `空位${m.slot + 1}` }}</span>
            <div class="progress-track" style="flex: 1">
              <div
                class="progress-fill"
                :style="{ width: `${store.timelineResult.value.slotShare[m.slot] ?? 0}%`, background: 'var(--accent)' }"
              />
            </div>
            <span class="share-val">{{ store.timelineResult.value.slotShare[m.slot] ?? 0 }}%</span>
          </div>
        </div>
      </section>
    </aside>

    <BuildExportModal v-model:open="exportModalOpen" :slot-index="activeSlot" />
    <RotationStatisticsDialog v-if="comparisonOpen" mode="build" @close="comparisonOpen = false" />
    <PanelStatDialog
      v-if="selectedMetric && currentComputed && currentChar"
      :member="currentComputed"
      :character-name="currentChar.name"
      :element="currentChar.element"
      :metric="selectedMetric"
      @close="selectedMetric = null"
    />
  </div>
</template>

<style scoped>
.snapshot-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.motive-effect {
  grid-column: 1 / -1;
  margin: 0;
  line-height: 1.5;
}
.stat-source-button {
  position: relative;
  align-content: start;
  border: 1px solid transparent;
  color: var(--text-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.stat-source-button::after {
  content: '›';
  position: absolute;
  inset: 5px 8px auto auto;
  color: var(--text-muted);
}
.stat-source-button:hover, .stat-source-button:focus-visible {
  border-color: var(--accent);
}
.build-grid {
  display: grid;
  grid-template-columns: 315px minmax(0, 1fr) 340px;
  gap: 16px;
  align-items: start;
}
@media (max-width: 1180px) {
  .build-grid {
    grid-template-columns: 1fr;
  }
}
.col-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.slot-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.resonance-synergy-box {
  margin-bottom: 10px;
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.res-syn-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
}
.res-syn-title {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--text-secondary);
}
.res-syn-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.res-syn-chip {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 7px;
  border-radius: 7px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}
.res-syn-chip.same-elem {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
  background: color-mix(in srgb, var(--accent) 7%, var(--bg-surface));
}
.res-syn-icon {
  width: 20px;
  height: 20px;
  object-fit: contain;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.8);
  padding: 2px;
  flex-shrink: 0;
}
.res-syn-body {
  flex: 1;
  min-width: 0;
}
.res-syn-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
}
.res-count-pill {
  font-size: 10px;
  padding: 1px 6px;
}
.slot-card {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  text-align: left;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  cursor: pointer;
}
.slot-card.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.slot-avatar-wrap {
  position: relative;
  flex-shrink: 0;
}
.slot-num {
  position: absolute;
  bottom: -2px;
  right: -3px;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: var(--text-primary);
  color: var(--bg-surface);
  font-size: 10px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.icon-badge-row {
  display: flex;
  align-items: center;
  gap: 4px;
}
.mini-badge-icon {
  width: 18px;
  height: 18px;
  object-fit: contain;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.78);
  padding: 2px;
}
.mini-avatar {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  object-fit: cover;
  border: 1px solid var(--border-subtle);
}
.avatar-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-weight: 700;
}
.slot-info {
  flex: 1;
  min-width: 0;
}
.slot-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.editor-sections {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.field-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 4px;
}
.form-row-char {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) 115px 115px;
  gap: 10px;
  align-items: end;
}
.form-row-picker {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) 150px;
  gap: 10px;
  align-items: end;
}
.form-row-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.skill-level-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(91px, 1fr));
  gap: 6px 10px;
  align-items: end;
}
.talent-toggle {
  min-height: 34px;
  padding-inline: 6px;
  white-space: nowrap;
}
.talent-levels {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-top: -7px;
}
.talent-level {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 5px;
  color: var(--text-secondary);
  font-size: 12px;
}
.talent-level .field-select {
  width: auto;
  min-width: 0;
  padding: 4px 5px;
  font-size: inherit;
}
.threshold-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--bg-subtle);
  font-size: 12px;
}
.revelation-box {
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
}
.catalyst-box {
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-subtle);
}
.catalyst-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.equipped-cat-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.cat-equipped-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.cat-rm-btn {
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-weight: 700;
  padding: 0 2px;
}
.catalyst-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
  gap: 7px;
  max-height: 245px;
  overflow-y: auto;
  padding-right: 2px;
}
.catalyst-grid-tall {
  max-height: 400px;
}
.reactor-entry-row {
  border-style: dashed;
}
.reactor-entry-icon {
  width: 38px;
  height: 38px;
  flex: 0 0 38px;
  object-fit: contain;
}
.reactor-squad-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.reactor-member-card {
  padding: 10px;
  border-radius: 10px;
  border: 1.5px solid var(--border-subtle);
  background: var(--bg-subtle);
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s;
}
.reactor-member-card.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.reactor-member-card.empty {
  opacity: 0.5;
  cursor: not-allowed;
}
.rmc-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
  font-size: 12.5px;
}
.rmc-slots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.rmc-slot-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 3px;
  padding: 4px 6px;
  border-radius: 7px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  font-size: 11px;
  min-height: 28px;
}
.rmc-cost {
  font-size: 9.5px;
  font-weight: 700;
  color: var(--accent);
  flex-shrink: 0;
}
.rmc-cat-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.rmc-slot-pill[draggable='true'], .catalyst-card[draggable='true'] {
  cursor: grab;
}
.reactor-lib-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.catalyst-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s;
}
.catalyst-card:hover:not([aria-disabled='true']) {
  border-color: var(--accent);
}
.catalyst-card.equipped {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.catalyst-card.occupied,
.catalyst-card.locked {
  opacity: 0.52;
}
.catalyst-card.locked {
  cursor: not-allowed;
}
.cat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 12px;
}
.cat-elem-pill {
  font-size: 10px;
  padding: 1px 6px;
}
.cat-desc {
  font-size: 10.5px;
  color: var(--text-secondary);
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.cat-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: 10px;
  margin-top: auto;
}
.cat-status {
  font-weight: 700;
  color: var(--text-muted);
}
.cat-status.ok {
  color: var(--accent);
}
.cat-status.warn {
  color: var(--danger);
}
.gear-piece-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(155px, 1fr));
  gap: 8px;
  margin-top: 10px;
}
.gear-set-row {
  display: grid;
  gap: 8px;
  align-items: end;
}
.gear-set-row--suit {
  grid-template-columns: minmax(140px, 1fr) repeat(2, minmax(78px, auto));
}
.gear-set-totals {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  margin-top: 9px;
}
.gear-set-totals .field-label {
  margin: 0;
}
.gear-set-totals .pill {
  background: var(--bg-surface);
}
.gear-piece {
  min-width: 0;
}
.gear-attributes {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 8px;
  margin-top: 5px;
  font-size: 11px;
  color: var(--text-muted);
}
.share-list {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.share-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.share-name {
  width: 72px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.share-val {
  width: 44px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
</style>
