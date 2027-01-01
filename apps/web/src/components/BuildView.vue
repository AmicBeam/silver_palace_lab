<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  CATALYSTS,
  CATALYST_MAP,
  CHARACTER_MAP,
  ENEMIES,
  MAX_CATALYSTS_PER_MEMBER,
  MOTIVES,
  MOTIVE_MAP,
  REACTOR_CATALYST_COSTS,
  REVELATIONS,
  REVELATION_MAP,
  GEAR_MAP,
  GEAR_LEVELS,
  GEAR_PIECES,
  GEAR_RARITIES,
  GEAR_REFINEMENT_LEVELS,
  GEAR_SLOTS,
  equipGear,
  findCycleStartAction,
  formatGearAttribute,
  getEquippedGear,
  getGearRefinement,
  getRevelationDisplayName,
  getMotiveBaseStats,
  getMotiveSubstats,
  getMotiveRefinement,
  getMotiveRefinementCap,
  getStandardSuitGear,
  getStandardRevelation,
  getBaseSkillLevel,
  getSkillLevelCap,
  getTalentNodes,
  SUIT_MAP,
  SUITS,
  computeMemberCatalystPower,
  computeTeamCatalystPower,
  getTeamCatalystPowerLimit,
} from '@sp-lab/engine'
import type { CatalystDef, GearPiece, GearSlot, RevelationResearch, TeamMemberBuild } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import AssetPicker, { type AssetPickerOption } from './AssetPicker.vue'
import LoadoutRankPanel from './LoadoutRankPanel.vue'
import BuildExportModal from './BuildExportModal.vue'
import ComparisonValue from './ComparisonValue.vue'
import RotationStatisticsDialog from './RotationStatisticsDialog.vue'
import PanelStatDialog, { type PanelMetric } from './PanelStatDialog.vue'
import RevelationResearchEditor from './RevelationResearchEditor.vue'

const store = useLabStore()
const activeSlot = ref(0)
const characterPicker = ref<InstanceType<typeof AssetPicker> | null>(null)
const changeDialog = ref<HTMLDialogElement | null>(null)
const pendingChange = ref<{ slot: number; nextId: string | null; count: number; removesCycleStart: boolean }>()
const centerPanelMode = ref<'member' | 'reactor'>('member')
const reactorTargetSlot = ref(0)
const reactorElemFilter = ref<string>('全部')
const draggedCatalyst = ref<string | null>(null)
const catalystOptimizerRunning = ref(false)
const catalystOptimizerStatus = ref('')
const showLoadoutRank = ref(false)
const exportModalOpen = ref(false)
const comparisonOpen = ref(false)
const selectedMetric = ref<PanelMetric | null>(null)
const slotList = ref<HTMLElement | null>(null)
const slotDrag = ref<{ pointerId: number; fromSlot: number; x: number; y: number; active: boolean; targetSlot?: number }>()
let suppressSlotClick = false

watch(store.team, (next, previous) => {
  if (next.length !== previous.length || previous.some(({ characterId }) =>
    !next.some((member) => member.characterId === characterId))) return
  for (const selection of [activeSlot, reactorTargetSlot]) {
    const characterId = previous.find(({ slot }) => slot === selection.value)?.characterId
    if (characterId) selection.value = next.find((member) => member.characterId === characterId)?.slot ?? selection.value
  }
})

function startSlotDrag(event: PointerEvent, fromSlot: number, handle = false) {
  suppressSlotClick = false
  if (!event.isPrimary || event.button !== 0 || (event.pointerType === 'touch' && !handle)) return
  const target = event.currentTarget as HTMLElement
  target.setPointerCapture(event.pointerId)
  slotDrag.value = { pointerId: event.pointerId, fromSlot, x: event.clientX, y: event.clientY, active: false }
}

function moveSlotDrag(event: PointerEvent) {
  const drag = slotDrag.value
  if (!drag || event.pointerId !== drag.pointerId) return
  if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return
  drag.active = true
  const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-team-slot]')
  drag.targetSlot = row && slotList.value?.contains(row) ? Number(row.dataset.teamSlot) : undefined
}

function finishSlotDrag(event: PointerEvent) {
  const drag = slotDrag.value
  if (!drag || event.pointerId !== drag.pointerId) return
  slotDrag.value = undefined
  if (!drag.active || event.type !== 'pointerup') return
  suppressSlotClick = true
  if (drag.targetSlot !== undefined) store.reorderTeamMember(drag.fromSlot, drag.targetSlot)
}

function onSlotClick(event: MouseEvent, slot: number) {
  if (suppressSlotClick && event.detail !== 0) {
    suppressSlotClick = false
    return
  }
  void selectMemberSlot(slot)
}

async function moveSlotWithKeyboard(event: KeyboardEvent, slot: number, direction: number) {
  const handle = event.currentTarget as HTMLButtonElement
  const index = store.team.value.findIndex((member) => member.slot === slot)
  const target = store.team.value[index + direction]
  if (!target || !store.reorderTeamMember(slot, target.slot)) return
  await nextTick()
  handle.focus()
}

async function selectMemberSlot(slot: number) {
  if (centerPanelMode.value === 'member' && activeSlot.value === slot) {
    showLoadoutRank.value = false
    await nextTick()
    if (centerPanelMode.value === 'member' && activeSlot.value === slot) {
      characterPicker.value?.openPicker()
    }
    return
  }
  activeSlot.value = slot
  centerPanelMode.value = 'member'
}

function openReactorPanel() {
  centerPanelMode.value = 'reactor'
  showLoadoutRank.value = false
}

function onBuildKeyDown(ev: KeyboardEvent) {
  if (store.activePage.value !== 'build') return
  if (store.settingsOpen.value || exportModalOpen.value || comparisonOpen.value || selectedMetric.value || pendingChange.value) return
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
const skillFields = [
  { key: 'basic', label: '普攻' },
  { key: 'skill', label: '技能' },
  { key: 'ultimate', label: '绝技' },
  { key: 'chain', label: '奇袭技' },
] as const
const currentTalents = computed(() => currentMember.value ? getTalentNodes(currentMember.value) : [])
const currentPassive = computed(() => currentTalents.value.find((talent) => talent.passive))
const activeTalentIds = computed(() => currentTalents.value.filter(({ active }) => active).map(({ id }) => id))
const attributeTalentGroups = computed(() => {
  const member = currentMember.value
  if (!member) return []
  const groups = new Map<string, ReturnType<typeof getTalentNodes>>()
  for (const node of currentTalents.value) {
    if (!node.key) continue
    const group = groups.get(node.key) ?? []
    group.push(node)
    groups.set(node.key, group)
  }
  return Array.from(groups, ([key, nodes]) => {
    const ids = new Set(nodes.map(({ id }) => id))
    const otherIds = activeTalentIds.value.filter((id) => !ids.has(id))
    const selected = nodes.filter(({ active }) => active)
    const additional = getTalentNodes({ ...member, talentNodeIds: [...otherIds, ...ids] })
      .filter(({ id, active }) => active && ids.has(id) && !activeTalentIds.value.includes(id))
    const available = [...selected, ...additional]
    const options = Array.from({ length: nodes.length + 1 }, (_, count) => {
      const picked = available.slice(0, count)
      const enabled = picked.length === count
      const value = picked.reduce((total, node) => total + node.value, 0)
      const bonus = formatGearAttribute({ key, value }).valueText
      return {
        count, enabled, ids: [...otherIds, ...picked.map(({ id }) => id)],
        label: `${count}/${nodes.length}${enabled ? ` · ${bonus}` : ''}`,
      }
    })
    return { key, label: formatGearAttribute({ key, value: 0 }).label, count: selected.length, options }
  })
})
const incomingHitSeconds = computed(() => (store.formulaConfig.value.incomingHitTicks ?? []).map((tick) => tick / 10).join('、'))
function setIncomingHitSeconds(value: string) {
  const times = value.trim() ? value.trim().split(/[\s,，、]+/).map(Number) : []
  store.formulaConfig.value.incomingHitTicks = [...new Set(times.filter((time) => Number.isFinite(time) && time >= 0)
    .map((time) => Math.round(time * 10)))].sort((left, right) => left - right)
}
function setTalentCount(options: { enabled: boolean; ids: number[] }[], count: number) {
  const option = options[count]
  if (option?.enabled) setTalentNodes(option.ids)
}

function setTalentNodes(ids: number[]) {
  const member = currentMember.value
  if (!member) return
  member.talentNodeIds = getTalentNodes({ ...member, talentNodeIds: ids }).filter((node) => node.active).map((node) => node.id)
}

const currentComputed = computed(() => store.teamStats.value.members.get(activeSlot.value) ?? null)
const currentRev = computed(() =>
  currentMember.value?.revelationId ? REVELATION_MAP.get(currentMember.value.revelationId) ?? null : null,
)
const currentMotive = computed(() => MOTIVE_MAP.get(currentMember.value?.motiveId ?? ''))
const currentMotiveMaxRefinement = computed(() => currentMotive.value ? getMotiveRefinementCap(currentMotive.value) : 5)
const currentMotiveEffect = computed(() => {
  const member = currentMember.value
  const motive = MOTIVE_MAP.get(member?.motiveId ?? '')
  return motive && member ? getMotiveRefinement(motive, member.motiveRefinement)?.desc : undefined
})

const matchingMotives = computed(() => {
  if (!currentChar.value) return MOTIVES
  return MOTIVES.filter((m) => m.profession === currentChar.value!.profession)
})

function characterIdentity(id: string | null): string | null {
  return id === '1002' ? '1001' : id
}

function isCharacterInOtherSlot(slot: number, id: string): boolean {
  const identity = characterIdentity(id)
  return store.team.value.some((member) => (
    member.slot !== slot && characterIdentity(member.characterId) === identity
  ))
}

const characterPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '（空槽位）', sublabel: '不编入角色' },
  ...store.visibleCharacters.value.filter((c) => (
    c.id === currentMember.value?.characterId || !isCharacterInOtherSlot(activeSlot.value, c.id)
  )).map((c) => ({
    value: c.id,
    label: c.name,
    iconUrl: c.avatarUrl,
    rarity: c.rarity,
    badgeIcons: [c.elementIconUrl, c.professionIconUrl].filter(Boolean),
    tag: c.element,
    tagClass: `elem-${c.element}`,
    sublabel: [c.title, c.profession, c.roleTags?.join('、') ?? c.roleTag, `绝技上限 ${c.ultMax}`].filter(Boolean).join(' · '),
    meta: `Lv.80 攻 ${Math.floor(c.statsLv80.atk)} · 生 ${Math.floor(c.statsLv80.hp)}`,
  })),
])

const motivePickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无动机', sublabel: '不装配角色动机' },
  ...matchingMotives.value.map((m) => {
    const build = currentMember.value
    const level = build?.motiveLevel ?? build?.level ?? 80
    const { atk, hp } = getMotiveBaseStats(m, level, build?.motiveBreakStage)
    const substats = getMotiveSubstats(m, build?.motiveRefinement ?? 1).map((stat) => {
      const { label, valueText } = formatGearAttribute(stat)
      return `${label} ${valueText}`
    })
    return {
      value: m.id,
      label: m.name,
      iconUrl: m.iconUrl,
      rarity: m.rarity,
      badgeIcons: [m.professionIconUrl].filter(Boolean),
      tag: m.profession,
      sublabel: [`Lv.${level} 攻 ${Math.floor(atk)} · 生 ${Math.floor(hp)}`, ...substats].join(' · '),
      meta: getMotiveRefinement(m, currentMember.value?.motiveRefinement ?? 1)?.desc ?? '',
    }
  }),
])

const suitPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无套装', sublabel: '逐件选择行装' },
  ...SUITS.map((s) => ({
    value: s.id,
    label: s.name,
    iconUrl: s.iconUrl,
    tag: s.threshold ? s.threshold.desc : '无阈值',
    tagClass: s.threshold ? 'pill-gold' : '',
    sublabel: s.effectText === 'None' ? undefined : s.effectText,
  })),
])

const revelationPickerOptions = computed<AssetPickerOption[]>(() => [
  { value: null, label: '无启示', sublabel: '不装配 5 号位启示' },
  ...REVELATIONS.map((r) => ({
    value: r.id,
    label: getRevelationDisplayName(r),
    iconUrl: r.iconUrl,
    tag: r.mainStat.label,
    sublabel: r.substats.map((s) => s.label).join(' / '),
    meta: r.passiveText,
  })),
])

function selectRevelation(id: string | null) {
  const member = currentMember.value
  if (!member) return
  member.revelationId = id === currentRev.value?.id ? id :
    getStandardRevelation(id, currentRev.value?.rarity ?? 5)?.id ?? id
}

function changeRevelationRarity(rarity: number) {
  const member = currentMember.value
  const variant = getStandardRevelation(member?.revelationId, rarity)
  if (member && variant) member.revelationId = variant.id
}

function updateMemberResearch(research: RevelationResearch) {
  const member = currentMember.value
  if (!member) return
  member.revelationResearch = research
}

async function onCharacterChange(slot: number, nextId: string | null) {
  const member = store.team.value[slot]
  if (!member || member.characterId === nextId || (nextId && isCharacterInOtherSlot(slot, nextId))) return
  const actions = store.steps.value.filter((step) => step.slot === slot)
  if (!actions.length) {
    store.replaceTeamCharacter(slot, nextId)
    return
  }
  const settings = store.rotationSettings.value
  pendingChange.value = {
    slot, nextId, count: actions.length,
    removesCycleStart: settings.mode === 'opening_cycle' &&
      findCycleStartAction(store.steps.value, settings.cycleStartTick)?.slot === slot,
  }
  await nextTick()
  changeDialog.value?.showModal()
}

function changeCharacterLevel(level: number) {
  const member = currentMember.value
  if (!member || !Number.isFinite(level)) return
  member.level = Math.max(1, Math.min(80, Math.trunc(level)))
  delete member.breakStage
  if (member.motiveLevel === undefined) delete member.motiveBreakStage
}

function changeMotiveLevel(level: number) {
  const member = currentMember.value
  if (!member || !Number.isFinite(level)) return
  member.motiveLevel = Math.max(1, Math.min(80, Math.trunc(level)))
  delete member.motiveBreakStage
}

function changeMotive(id: string | null) {
  const member = currentMember.value
  if (!member || member.motiveId === id) return
  member.motiveId = id
  delete member.motiveBreakStage
}

const currentGear = computed(() => currentMember.value ? getEquippedGear(currentMember.value) : [])
const gearSlots = computed(() => GEAR_SLOTS.map((slot) => {
  const piece = currentGear.value.find((item) => item.slot === slot)
  return {
    slot,
    piece,
    refinement: getGearRefinement(currentMember.value?.gearRefinements?.[slot]),
    attributes: piece ? [...piece.main, ...piece.sub].map(formatGearAttribute) : [],
  }
}))
const currentSuitId = computed(() => currentComputed.value?.activeSuitId ?? null)
const currentSuitEffect = computed(() => currentSuitId.value
  ? suitPickerOptions.value.find(({ value }) => value === currentSuitId.value)?.sublabel
  : undefined,
)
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
type GearTier = { level: number; rarity: number }
const defaultGearTier = { level: GEAR_LEVELS[0], rarity: GEAR_RARITIES[0] }
const emptyGearTiers = ref<Record<string, GearTier>>({})
const emptyGearTier = computed(() => emptyGearTiers.value[currentMember.value?.characterId ?? ''] ?? defaultGearTier)

function sharedGearValue(key: keyof GearTier): number {
  const [first, ...rest] = currentGear.value
  if (!first) return emptyGearTier.value[key]
  return rest.every((piece) => piece[key] === first[key]) ? first[key] : 0
}
const currentGearLevel = computed(() => sharedGearValue('level'))
const currentGearRarity = computed(() => sharedGearValue('rarity'))
const gearOptions = computed(() => new Map(GEAR_SLOTS.map((slot) => {
  const equipped = currentGear.value.find((item) => item.slot === slot)
  const level = currentGearLevel.value || equipped?.level || emptyGearTier.value.level
  const rarity = currentGearRarity.value || equipped?.rarity || emptyGearTier.value.rarity
  const options: AssetPickerOption[] = [{ value: null, label: '未装备' }]
  for (const item of GEAR_PIECES) {
    if (item.slot !== slot || item.level !== level || item.rarity !== rarity) continue
    const suit = SUIT_MAP.get(item.suitId)
    options.push({
      value: item.id,
      label: suit ? `${item.name}（${suit.name}）` : item.name,
      selectedLabel: item.name,
      meta: [...item.main, ...item.sub].map((attribute) => formatGearAttribute(attribute).label).join(' / '),
    })
  }
  return [slot, options] as const
})))

function equipGearInSlots(member: TeamMemberBuild, pieces: readonly GearPiece[]) {
  const refinements = member.gearRefinements
  equipGear(member, pieces)
  member.gearRefinements = refinements
}

function applyGearSuit(id: string | null) {
  const member = currentMember.value
  if (!member) return
  const level = currentGearLevel.value || emptyGearTier.value.level
  const rarity = currentGearRarity.value || emptyGearTier.value.rarity
  if (!id && !currentSuitId.value) {
    if (!member.gearIds) equipGearInSlots(member, currentGear.value)
    return
  }
  if (!id && member.characterId) emptyGearTiers.value[member.characterId] = { level, rarity }
  equipGearInSlots(member, getStandardSuitGear(id, 4, rarity, level))
}

function changeGearTier(key: keyof GearTier, value: number) {
  const member = currentMember.value
  if (!member?.characterId) return
  const level = currentGearLevel.value || emptyGearTier.value.level
  const rarity = currentGearRarity.value || emptyGearTier.value.rarity
  emptyGearTiers.value[member.characterId] = { level, rarity, [key]: value }
  if (!currentGear.value.length) return
  equipGearInSlots(member, currentGear.value.map((piece) => {
    const tier = { level: piece.level, rarity: piece.rarity, [key]: value }
    const variant = getStandardSuitGear(piece.suitId, 4, tier.rarity, tier.level).find(({ slot }) => slot === piece.slot)
    return variant ?? piece
  }))
}

function selectGearPiece(slot: GearSlot, id: string | null) {
  const member = currentMember.value
  if (!member) return
  const preserved = currentGear.value.filter((item) => item.slot !== slot)
  const piece = id ? GEAR_MAP.get(id) : undefined
  if (!piece && !preserved.length && currentGear.value[0] && member.characterId) {
    const { level, rarity } = currentGear.value[0]
    emptyGearTiers.value[member.characterId] = { level, rarity }
  }
  equipGearInSlots(member, piece?.slot === slot ? [...preserved, piece] : preserved)
}

function setGearRefinement(slot: GearSlot, level: number) {
  const member = currentMember.value
  if (!member) return
  const refinements = { ...member.gearRefinements }
  const refinement = getGearRefinement(level)
  if (refinement > 0) refinements[slot] = refinement
  else delete refinements[slot]
  member.gearRefinements = Object.keys(refinements).length ? refinements : undefined
}

const comparisonBaseline = computed(() => store.baselineSnapshot.value?.statistics)

const teamCatalystPower = computed(() => computeTeamCatalystPower(store.team.value))
const catalystPowerLimit = computed(() => getTeamCatalystPowerLimit(store.formulaConfig.value.maxTeamCatalystPower))
const totalEquippedCatalysts = computed(() =>
  store.team.value.reduce((acc, m) => acc + (m.catalystIds?.length ?? 0), 0),
)

const filteredCatalysts = computed(() =>
  CATALYSTS.filter((c) => reactorElemFilter.value === '全部' || c.element === reactorElemFilter.value),
)
const reactorElemTabs = ['全部', ...new Set(['通用', ...CATALYSTS.map(({ element }) => element)])]

function getCatalystOwner(catId: string): { slot: number; name: string } | null {
  for (const m of store.team.value) {
    if ((m.catalystIds ?? []).includes(catId)) {
      const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
      return { slot: m.slot, name: ch?.name ?? `位置${m.slot + 1}` }
    }
  }
  return null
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
    const ids = member?.catalystIds ?? []
    if (!member?.characterId || !CATALYST_MAP.has(id)) return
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
        </h2>

        <div
          ref="slotList"
          class="slot-list"
          @pointermove="moveSlotDrag"
          @pointerup="finishSlotDrag"
          @pointercancel="finishSlotDrag"
          @lostpointercapture="finishSlotDrag"
        >
          <div
            v-for="m in store.team.value"
            :key="m.characterId ?? `empty-${m.slot}`"
            :data-team-slot="m.slot"
            class="slot-order-row"
            @dragstart.prevent
            :class="{
              'slot-dragging': slotDrag?.active && slotDrag.fromSlot === m.slot,
              'slot-drop-before': slotDrag?.active && slotDrag.targetSlot === m.slot && slotDrag.fromSlot > m.slot,
              'slot-drop-after': slotDrag?.active && slotDrag.targetSlot === m.slot && slotDrag.fromSlot < m.slot,
            }"
          >
            <button
              type="button"
              class="slot-card"
              :class="{ active: centerPanelMode === 'member' && activeSlot === m.slot }"
              @pointerdown="startSlotDrag($event, m.slot)"
              @click="onSlotClick($event, m.slot)"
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
            <button
              type="button"
              class="slot-reorder-handle"
              :aria-label="`调整${m.characterId ? CHARACTER_MAP.get(m.characterId)?.name : `槽位 ${m.slot + 1}`}的顺序`"
              title="按住拖动调整顺序，也可用上下方向键"
              @pointerdown="startSlotDrag($event, m.slot, true)"
              @keydown.up.prevent="moveSlotWithKeyboard($event, m.slot, -1)"
              @keydown.down.prevent="moveSlotWithKeyboard($event, m.slot, 1)"
            >
              <span aria-hidden="true">⠿</span>
            </button>
          </div>

          <!-- 5th Row: Dedicated 4-Character Reactor Catalyst Configuration Entry -->
          <button
            type="button"
            class="slot-card reactor-entry-row"
            :class="{ active: centerPanelMode === 'reactor' }"
            @click="openReactorPanel"
          >
            <img class="reactor-entry-icon" :src="'./game-icons/Sprites/CommonSubModule/Gem/icon_submodule_jeweled_team_jeweled.webp'" alt="" />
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
            <span>{{ store.enemy.value.targetCount === 2 ? '单体生命值 × 目标数' : '敌人生命值' }}</span>
            <strong>{{ store.enemy.value.maxHp ? store.enemy.value.maxHp.toLocaleString() : '无限血（木桩）' }}{{ store.enemy.value.targetCount === 2 ? ' × 2' : '' }}</strong>
          </div>
          <div class="stat-tile">
            <span>晕眩上限 / 时长</span>
            <strong>{{ store.enemy.value.maxStun }} / {{ store.enemy.value.stunDurationSec }}s</strong>
          </div>
          <div class="stat-tile">
            <span>谐振满槽 / {{ store.enemy.value.envChainDamageBuff ? '奇袭后增伤' : '环境攻' }}</span>
            <strong>{{ store.enemy.value.resonanceThreshold }} / +{{ Math.round((store.enemy.value.envChainDamageBuff?.amount ?? store.enemy.value.envTeamAtkPct) * 100) }}%</strong>
          </div>
        </div>
        <p class="muted" style="margin: 8px 0 0">{{ store.enemy.value.note }}</p>
        <label class="field" style="margin-top: 8px">
          <span class="field-label">前台受击时刻（秒）</span>
          <input type="text" class="field-input" :value="incomingHitSeconds" placeholder="例如 3.5、8"
            @change="setIncomingHitSeconds(($event.target as HTMLInputElement).value)" />
        </label>
        <label v-if="incomingHitSeconds" class="field" style="margin-top: 8px">
          <span class="field-label">每次受击扣血（生命上限 %）</span>
          <input type="number" class="field-input" min="0" max="100" step="0.1"
            :value="(store.formulaConfig.value.incomingHitHpFraction ?? 0) * 100"
            @change="store.formulaConfig.value.incomingHitHpFraction = Math.max(0, Math.min(100, Number(($event.target as HTMLInputElement).value))) / 100" />
        </label>
      </section>
    </aside>

    <!-- Center Column: Dedicated 4-Character Reactor Panel OR Active Character Build Editor -->
    <section class="card" v-if="centerPanelMode === 'reactor'">
      <div class="card-title reactor-header">
        <div class="reactor-heading">
          <span>全队反应釜催化剂配置</span>
          <span class="pill pill-accent">全队总功率 {{ teamCatalystPower }} / {{ catalystPowerLimit }}</span>
          <span class="pill">单人槽位阶梯功率 1 / 2 / 4</span>
        </div>
        <div class="reactor-actions">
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
          <button type="button" class="btn btn-sm btn-primary"
            :disabled="catalystOptimizerRunning || !store.steps.value.length" @click="optimizeCatalysts">
            {{ catalystOptimizerRunning ? '装配计算中…' : '智能装配' }}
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
          }"
          :aria-disabled="
            !store.team.value[reactorTargetSlot]?.characterId ||
            Boolean(getCatalystOwner(cat.id) && getCatalystOwner(cat.id)!.slot !== reactorTargetSlot) ||
            (!(store.team.value[reactorTargetSlot]?.catalystIds ?? []).includes(cat.id) &&
              ((store.team.value[reactorTargetSlot]?.catalystIds?.length ?? 0) >= MAX_CATALYSTS_PER_MEMBER ||
                !canSetCatalysts(reactorTargetSlot, [...(store.team.value[reactorTargetSlot]?.catalystIds ?? []), cat.id])))
          "
          draggable="true"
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
            <span class="muted">{{ cat.simulationNote ?? cat.tags.join(' · ') }}</span>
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
            <span class="field-label">角色（含属性 / 身份贴图）</span>
            <AssetPicker
              :key="activeSlot"
              ref="characterPicker"
              :model-value="currentMember.characterId"
              :options="characterPickerOptions"
              placeholder="选择出战角色"
              :columns="2"
              @update:model-value="onCharacterChange(activeSlot, $event)"
            />
          </div>
          <label>
            <span class="field-label">角色等级（1–80）</span>
            <input :value="currentMember.level" type="number" min="1" max="80" class="field-input"
              @change="changeCharacterLevel(($event.target as HTMLInputElement).valueAsNumber)" />
          </label>
          <label>
            <span class="field-label">本性（0–6 阶）</span>
            <input v-model.number="currentMember.constellation" type="number" min="0" max="6" class="field-input" />
          </label>
        </div>

        <template v-if="currentChar">
          <div class="skill-level-row">
            <label v-for="skill in skillFields" :key="skill.key">
              <span class="field-label">{{ skill.label }}基础等级</span>
              <select class="field-select" :value="getBaseSkillLevel(currentMember, skill.key)"
                @change="currentMember.skillLevels[skill.key] = Number(($event.target as HTMLSelectElement).value)">
                <option v-for="level in getSkillLevelCap(currentMember)" :key="level" :value="level">{{ level }}</option>
              </select>
            </label>
          </div>
          <div v-if="currentTalents.length" id="talent-levels" class="talent-tree" role="group" aria-labelledby="talent-level-label">
            <div class="talent-passive-row">
              <span id="talent-level-label" class="field-label">天赋树</span>
              <div v-if="currentPassive?.passive" class="talent-passive-info">
                <span class="talent-level"><strong>{{ currentPassive.passive.name }}</strong> · 被动</span>
                <span v-if="currentPassive.active && currentPassive.passive.teamUltChargeEff" class="pill">
                  全队绝技准备效率 {{ formatGearAttribute({ key: 'ultChargeEff', value: currentPassive.passive.teamUltChargeEff }).valueText }}
                </span>
                <button class="talent-help" type="button" aria-label="被动效果与解锁条件" aria-describedby="talent-passive-tooltip"
                  @click="($event.currentTarget as HTMLButtonElement).focus()" @keydown.esc="($event.currentTarget as HTMLButtonElement).blur()">?</button>
                <div id="talent-passive-tooltip" class="talent-tooltip" role="tooltip">
                  <p>{{ currentPassive.passive.description }}</p>
                  <small>角色 Lv.{{ currentPassive.requiredLevel }} 解锁<template v-if="currentPassive.parents.length"> · 需节点 {{ currentPassive.parents.join('、') }}</template></small>
                </div>
              </div>
            </div>
            <div class="talent-levels">
              <label v-for="group in attributeTalentGroups" :key="group.key" class="talent-level">
                <span>{{ group.label }}</span>
                <select class="field-select" :value="group.count" @change="setTalentCount(group.options, Number(($event.target as HTMLSelectElement).value))">
                  <option v-for="option in group.options" :key="option.count" :value="option.count" :disabled="!option.enabled">{{ option.label }}</option>
                </select>
              </label>
            </div>
          </div>

          <!-- Motive picker filtered by character identity -->
          <div class="form-row-picker">
            <div>
              <span class="field-label">
                动机（身份须匹配「{{ currentChar.profession }}」· 可选 {{ matchingMotives.length }} 件）
              </span>
              <AssetPicker
                :model-value="currentMember.motiveId"
                :options="motivePickerOptions"
                placeholder="选择同身份动机"
                @update:model-value="changeMotive"
              />
            </div>
            <label>
              <span class="field-label">动机等级</span>
              <input :value="currentMember.motiveLevel ?? currentMember.level" type="number" min="1" max="80" class="field-input"
                @change="changeMotiveLevel(($event.target as HTMLInputElement).valueAsNumber)" />
            </label>
            <label v-if="currentMotive">
              <span class="field-label">共感等阶</span>
              <select class="field-select" :value="getMotiveRefinement(currentMotive, currentMember.motiveRefinement)?.level ?? 1"
                @change="currentMember.motiveRefinement = Number(($event.target as HTMLSelectElement).value)">
                <option v-for="level in currentMotiveMaxRefinement" :key="level" :value="level">{{ level }} 阶</option>
              </select>
            </label>
            <p v-if="currentMotiveEffect" class="muted equipment-effect">{{ currentMotiveEffect }}</p>
          </div>

          <div class="revelation-box">
            <div class="gear-set-row" :class="{ 'gear-set-row--with-tier': currentSuitId || showIndividualGear }">
              <div>
                <span class="field-label">行装四件套</span>
                <AssetPicker
                  :model-value="currentSuitId"
                  :options="suitPickerOptions"
                  placeholder="选择整套行装"
                  multiline-sublabel
                  hide-selected-sublabel
                  @update:model-value="applyGearSuit"
                />
              </div>
              <label v-if="currentSuitId || showIndividualGear">
                <span class="field-label">{{ currentSuitId ? '整套装等' : '行装装等' }}</span>
                <select class="field-select" :value="currentGearLevel"
                  @change="changeGearTier('level', Number(($event.target as HTMLSelectElement).value))">
                  <option v-if="!currentGearLevel" :value="0" disabled>混搭</option>
                  <option v-for="level in GEAR_LEVELS" :key="level" :value="level">Lv.{{ level }}</option>
                </select>
              </label>
              <label v-if="currentSuitId || showIndividualGear">
                <span class="field-label">{{ currentSuitId ? '整套品质' : '行装品质' }}</span>
                <select class="field-select" :value="currentGearRarity"
                  @change="changeGearTier('rarity', Number(($event.target as HTMLSelectElement).value))">
                  <option v-if="!currentGearRarity" :value="0" disabled>混搭</option>
                  <option v-for="rarity in GEAR_RARITIES" :key="rarity" :value="rarity">{{ rarity }} 星</option>
                </select>
              </label>
            </div>
            <p v-if="currentSuitEffect || currentComputed?.suitThresholdDesc" class="muted equipment-effect">
              {{ currentSuitEffect }}
              <span
                v-if="currentComputed?.suitThresholdDesc"
                class="pill suit-threshold-status"
                :class="currentComputed.suitThresholdMet ? 'pill-success' : 'pill-danger'"
                :title="currentComputed.suitThresholdDesc"
              >{{ currentComputed.suitThresholdMet ? '已达标' : '尚未达标' }}</span>
            </p>
            <div v-if="currentSuitTotals.length" class="gear-set-totals" aria-label="四件套总加成"
              title="四件行装属性与当前生效的常驻套装加成">
              <span class="field-label">四件套总加成</span>
              <span v-for="stat in currentSuitTotals" :key="stat.key" class="pill" :title="`${stat.label} ${stat.preciseValue}`">
                {{ stat.label }} <strong>{{ stat.valueText }}</strong>
              </span>
            </div>
            <div class="gear-piece-grid">
              <div v-for="{ slot, piece, refinement, attributes } in gearSlots" :key="slot" class="gear-piece">
                <template v-if="showIndividualGear">
                  <span class="field-label">{{ slot }}</span>
                  <AssetPicker
                    :model-value="piece?.id ?? null"
                    :options="gearOptions.get(slot) ?? []"
                    placeholder="选择具体行装"
                    hide-empty-icon
                    @update:model-value="selectGearPiece(slot, $event)"
                  />
                </template>
                <label class="gear-refinement">
                  <span class="field-label">{{ showIndividualGear ? '精炼' : `${slot}精炼` }}</span>
                  <select class="field-select" :aria-label="`${slot}精炼`" :value="refinement"
                    @change="setGearRefinement(slot, Number(($event.target as HTMLSelectElement).value))">
                    <option v-for="level in GEAR_REFINEMENT_LEVELS" :key="level" :value="level">Lv.{{ level }}</option>
                  </select>
                </label>
                <div v-if="showIndividualGear && attributes.length" class="gear-attributes">
                  <span v-for="stat in attributes" :key="stat.label">
                    {{ stat.label }} {{ stat.valueText }}
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div class="revelation-box">
            <div class="revelation-picker-row" :class="{ 'has-quality': currentRev?.rarity }">
              <div>
                <span class="field-label">启示（5 号位）</span>
                <AssetPicker
                  :model-value="currentRev?.familyId ?? null"
                  :options="revelationPickerOptions"
                  placeholder="选择 5 号位启示"
                  @update:model-value="selectRevelation"
                />
              </div>
              <label v-if="currentRev?.rarity">
                <span class="field-label">启示品质</span>
                <select class="field-select" :value="currentRev.rarity"
                  @change="changeRevelationRarity(Number(($event.target as HTMLSelectElement).value))">
                  <option v-for="rarity in GEAR_RARITIES" :key="rarity" :value="rarity">{{ rarity }} 星</option>
                </select>
              </label>
            </div>
            <div v-if="currentRev" class="revelation-stats">
              <span class="field-label">
                主属性 · {{ currentRev.mainStat.label }} {{ formatGearAttribute(currentRev.mainStat).valueText }}
              </span>
              <div class="revelation-refinements">
              <label v-for="(sub, idx) in currentRev.substats" :key="sub.label">
                <span class="field-label">
                  {{ sub.label }} {{ formatGearAttribute({ key: sub.key, value: sub.levels[currentMember.revelationStudyLevels[idx] ?? 0] ?? 0 }).valueText }}
                </span>
                <input
                  v-model.number="currentMember.revelationStudyLevels[idx]"
                  type="range"
                  min="0"
                  max="5"
                  step="1"
                  style="width: 100%"
                />
                <span class="muted">精炼 Lv.{{ currentMember.revelationStudyLevels[idx] }}</span>
              </label>
              </div>
            </div>
            <p v-if="currentRev" class="muted equipment-effect">{{ currentRev.passiveText }}</p>
          </div>
          <div class="revelation-box">
            <RevelationResearchEditor
              :pools="currentRev?.enchantmentPools"
              :model-value="currentMember.revelationResearch"
              @update:model-value="updateMemberResearch"
            />
            <p v-if="!currentRev && currentMember.revelationResearch?.some(Boolean)"
              class="muted" style="margin: 6px 0 0">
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
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'def'">
            <span>防御力</span>
            <strong>{{ currentComputed.displayPanel.def.toLocaleString() }}</strong>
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
            <span>谐振暴击 / 倍率</span>
            <strong>
              {{ (currentComputed.stats.ampRate * 100).toFixed(1) }}% /
              {{ (currentComputed.stats.ampMult * 100).toFixed(0) }}%
            </strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'stun'">
            <span>破势伤害 / 击破增势</span>
            <strong>
              {{ (currentComputed.stats.stunDmgBonus * 100).toFixed(0) }}% /
              {{ Math.round(currentComputed.stats.breakBoost) }}
            </strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'ult'">
            <span>绝技准备效率</span>
            <strong>{{ (currentComputed.stats.ultChargeEff * 100).toFixed(0) }}%</strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'allDamage'">
            <span>通用伤害加成</span>
            <strong>+{{ (currentComputed.stats.allDmg * 100).toFixed(1) }}%</strong>
          </button>
          <button type="button" class="stat-tile stat-source-button" aria-haspopup="dialog" @click="selectedMetric = 'skillDamage'">
            <span>招式伤害加成</span>
            <strong>技能 +{{ (currentComputed.stats.skillDmg * 100).toFixed(2) }}%</strong>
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
            <span>{{ store.enemy.value.targetCount === 2 ? '双目标合计 DPS' : '期望 DPS' }}</span>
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

    <dialog v-if="pendingChange" ref="changeDialog" class="modal-panel change-character-dialog"
      aria-labelledby="change-character-title" aria-describedby="change-character-info" @close="pendingChange = undefined">
      <h2 id="change-character-title" class="card-title">
        <template v-if="pendingChange.nextId">将{{ currentChar?.name ?? '空槽位' }}换成{{ CHARACTER_MAP.get(pendingChange.nextId)?.name }}？</template>
        <template v-else>移除{{ currentChar?.name }}？</template>
      </h2>
      <p id="change-character-info">
        将清空第 {{ pendingChange.slot + 1 }} 行的 <strong>{{ pendingChange.count }} 个动作</strong>，其他行保持不变。
        <span v-if="pendingChange.removesCycleStart">这行包含循环起点，需要重新指定。</span>
      </p>
      <form method="dialog">
        <button type="submit" class="btn" autofocus>取消</button>
        <button type="submit" class="btn btn-danger" @click="store.replaceTeamCharacter(pendingChange.slot, pendingChange.nextId)">
          {{ pendingChange.nextId ? '确认更换' : '确认移除' }}
        </button>
      </form>
    </dialog>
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
.change-character-dialog {
  max-width: min(400px, calc(100% - 32px));
  color: var(--text-primary);
}
.change-character-dialog::backdrop {
  background: rgba(10, 15, 25, 0.55);
}
.change-character-dialog form {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}
.snapshot-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.equipment-effect {
  margin: 0;
  line-height: 1.5;
}
.form-row-picker > .equipment-effect {
  grid-column: 1 / -1;
}
.revelation-box > .equipment-effect {
  margin-top: 6px;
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
.slot-order-row {
  position: relative;
}
.slot-order-row .slot-card {
  padding-right: 40px;
  user-select: none;
}
.slot-reorder-handle {
  position: absolute;
  top: 50%;
  right: 6px;
  transform: translateY(-50%);
  display: grid;
  place-items: center;
  width: 30px;
  height: 38px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font-size: 20px;
  cursor: grab;
  touch-action: none;
}
.slot-reorder-handle:hover,
.slot-reorder-handle:focus-visible {
  background: var(--accent-soft);
  color: var(--accent);
}
.slot-reorder-handle:active {
  cursor: grabbing;
}
.slot-dragging {
  opacity: 0.55;
}
.slot-drop-before::after,
.slot-drop-after::after {
  content: '';
  position: absolute;
  inset-inline: 8px;
  height: 2px;
  background: var(--accent);
  border-radius: 1px;
  pointer-events: none;
}
.slot-drop-before::after {
  top: -5px;
}
.slot-drop-after::after {
  bottom: -5px;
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
.form-row-char {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) 115px 115px;
  gap: 10px;
  align-items: end;
}
.form-row-picker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(2, minmax(78px, 105px));
  gap: 10px;
  align-items: end;
}
.form-row-picker:has(> label:only-of-type) {
  grid-template-columns: minmax(0, 1fr) minmax(78px, 105px);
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
.talent-tree {
  display: grid;
  gap: 8px;
}
.talent-levels,
.talent-passive-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.talent-passive-row {
  position: relative;
}
.talent-passive-info {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.talent-help {
  width: 21px;
  height: 21px;
  padding: 0;
  border: 1px solid var(--border-subtle);
  border-radius: 50%;
  background: var(--bg-surface);
  color: var(--text-secondary);
  cursor: help;
  font-size: 12px;
  font-weight: 650;
}
.talent-tooltip {
  position: absolute;
  z-index: 12;
  top: 100%;
  inset-inline-start: 0;
  box-sizing: border-box;
  width: min(32rem, 100%);
  padding: 8px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: var(--bg-surface);
  box-shadow: var(--shadow-md);
  color: var(--text-primary);
  font-size: 12px;
  pointer-events: none;
  visibility: hidden;
}
.talent-passive-info:hover .talent-tooltip,
.talent-passive-info:focus-within .talent-tooltip {
  visibility: visible;
}
.talent-tooltip p {
  white-space: pre-line;
  margin: 0 0 4px;
}
.talent-tooltip small {
  color: var(--text-secondary);
}
.talent-passive-row .field-label {
  margin: 0;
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
  padding: 4px 8px;
  font-size: inherit;
}
.suit-threshold-status {
  margin-inline-start: 6px;
  vertical-align: middle;
  white-space: nowrap;
}
.revelation-box {
  padding: 12px;
  border-radius: 10px;
  background: var(--bg-subtle);
}
.revelation-picker-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  align-items: start;
}
.revelation-picker-row.has-quality {
  grid-template-columns: minmax(0, 1fr) minmax(68px, .22fr);
}
.revelation-stats {
  margin-top: 9px;
}
.revelation-refinements {
  margin-top: 6px;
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
.reactor-header {
  flex-wrap: wrap;
}
.reactor-heading {
  display: flex;
  flex: 1 1 180px;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.reactor-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  margin-left: auto;
  overflow-x: auto;
}
.reactor-actions > .btn {
  flex: none;
  padding-inline: 6px;
  white-space: nowrap;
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
.catalyst-card.occupied {
  opacity: 0.52;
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
.gear-set-row--with-tier {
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
.gear-refinement { display: block; }
.gear-refinement:not(:first-child) { margin-top: 6px; }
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
