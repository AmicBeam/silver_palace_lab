<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  ACTIONS_BY_CHAR,
  ACTION_MAP,
  CATALYSTS,
  CATALYST_MAP,
  CATALYST_PREREQUISITES,
  CHARACTER_MAP,
  ORDERED_RELEASE_ROSTER,
  COMBAT_ROLE_TAGS,
  DATA_META,
  ELEMENTS,
  GEAR_LEVELS,
  GEAR_REFINEMENT_LEVELS,
  GEAR_SLOTS,
  GUIDE_ROSTER,
  ENEMY_MAP,
  MOTIVES,
  MOTIVE_MAP,
  PROFESSION_ICON_MAP,
  REVELATIONS,
  REVELATION_ENCHANTMENT_PROTECTION,
  SUITS,
  createDefaultFormulaConfig,
  createDefaultMemberBuild,
  getCharacterCatalogComboGuides,
  getCharacterActionGuideBuffs,
  getCharacterSingleActionGuides,
  getEffectiveDurationTicks,
  getForegroundReleaseTicks,
  isActionDurationEstimated,
  getRevelationDisplayName,
  getRevelationProtectionTerms,
  getSkillLevelCap,
  getStandardSuitGear,
  previewCharacterCombo,
  formatGearAttribute,
  refineGear,
  isBreakRole,
  type ActionDef,
  type CharacterComboGuide,
  type MotiveDef,
  type WeaponResourceTrack,
} from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import catalystAcquisition from '../data/release-catalyst-sources.json'
import motiveAcquisition from '../data/release-motive-sources.json'
import CatalogFilterStrip from './CatalogFilterStrip.vue'
import CatalogCharacterProfile from './CatalogCharacterProfile.vue'
import CatalogSkillLevelSelect from './CatalogSkillLevelSelect.vue'

const catalogTabs = [
  { id: 'characters', label: '角色信息和天赋' },
  { id: 'combos', label: '角色连招与派生链' },
  { id: 'actions', label: '动作详细信息' },
  { id: 'motives', label: '动机' },
  { id: 'suits', label: '行装套装' },
  { id: 'revelations', label: '启示' },
  { id: 'catalysts', label: '催化剂' },
] as const
type CatalogTab = typeof catalogTabs[number]['id']
const catalogTabKey = 'sp-lab-catalog-tab'

function loadCatalogTab(): CatalogTab {
  try {
    const saved = localStorage.getItem(catalogTabKey)
    return catalogTabs.find(({ id }) => id === saved)?.id ?? catalogTabs[0].id
  } catch {
    return catalogTabs[0].id
  }
}

const store = useLabStore()
const tab = ref(loadCatalogTab())
const suitRefinement = ref<number>(5)
const catalogSuits = computed(() => SUITS.map((suit) => {
  const pieces = getStandardSuitGear(suit.id)
  return {
    ...suit,
    pieces: GEAR_SLOTS.flatMap((slot) => {
      const piece = pieces.find((candidate) => candidate.slot === slot)
      if (!piece) return []
      const { main, sub } = refineGear(piece, suitRefinement.value)
      return [{ slot, main: main.map(formatGearAttribute), sub: sub.map(formatGearAttribute) }]
    }),
  }
}))
const catalogRevelations = REVELATIONS.map((revelation) => ({
  revelation,
  protectionTerms: getRevelationProtectionTerms(revelation.enchantmentPools),
}))
watch(tab, (entry) => {
  try {
    localStorage.setItem(catalogTabKey, entry)
  } catch {
    // Catalog navigation works even when browser storage is unavailable.
  }
}, { flush: 'sync' })
const isCharacterTab = computed(() => tab.value === 'combos' || tab.value === 'actions' || tab.value === 'characters')
const preferredCharacterId = ref(store.activeDetectiveId.value)
const filterElement = ref('')
const filterProfession = ref('')
const filterRoleTag = ref('')
const filterOptions = (names: readonly string[]) => [{ id: '', name: '全部' }, ...names.map((name) => ({ id: name, name }))]
const elementOptions = [{ id: '', name: '全部' }, ...ELEMENTS.map((name) => ({ id: name, name, element: name }))]
const professionOptions = filterOptions(Object.keys(PROFESSION_ICON_MAP)).map((option) =>
  ({ ...option, avatarUrl: PROFESSION_ICON_MAP[option.id] }))
const roleOptions = filterOptions(COMBAT_ROLE_TAGS)
const filteredRoster = computed(() => ORDERED_RELEASE_ROSTER.filter(({ element, profession, roleTags }) =>
  (!filterElement.value || element === filterElement.value) &&
  (!filterProfession.value || profession === filterProfession.value) &&
  (!filterRoleTag.value || roleTags.some((role) => role === filterRoleTag.value)),
))
const characterOptions = computed(() => filteredRoster.value.map(({ id, name }) => ({ id, name, avatarUrl: CHARACTER_MAP.get(id)?.avatarUrl })))
const selectedProfile = computed(() => filteredRoster.value.find(({ id }) => id === preferredCharacterId.value) ?? filteredRoster.value[0])
const selectedCharacterId = computed({
  get: () => selectedProfile.value?.id ?? '',
  set: (id) => { preferredCharacterId.value = id },
})
const selectedProfileStats = computed(() => {
  const character = selectedProfile.value
  const guideName = character?.id === '1001' ? '女侦探' : character?.id === '1002' ? '男侦探' : character?.name
  return GUIDE_ROSTER.find(({ name }) => name === guideName)
})

const motiveProfession = ref('')
const motiveSource = ref('')
const allProfessions = [...new Map(MOTIVES.map((motive) => [motive.profession, motive.professionIconUrl])).entries()]
const motiveOptions = [{ id: '', name: '全部身份' }, ...allProfessions.map(([name, avatarUrl]) => ({ id: name, name, avatarUrl }))]
const sourceMethods: Record<string, { category: string; label?: string }> = motiveAcquisition.methods
const motiveSources = new Map(Object.entries(motiveAcquisition.sources).map(([id, methods]) =>
  [id, methods.map((method) => sourceMethods[method])],
))
const unconfirmedSource = '待确认'
const sourceCategories = [...new Set(Object.values(sourceMethods).map(({ category }) => category)), unconfirmedSource]
const motiveSourceOptions = [{ id: '', name: '全部途径' }, ...sourceCategories.map((name) => ({ id: name, name }))]
const focusedMotiveId = ref('')

function matchesMotiveSource(id: string) {
  if (!motiveSource.value) return true
  const sources = motiveSources.get(id)
  return sources ? sources.some(({ category }) => category === motiveSource.value) : motiveSource.value === unconfirmedSource
}

const filteredMotives = computed(() => MOTIVES.filter(({ id, profession }) =>
  (!motiveProfession.value || profession === motiveProfession.value) && matchesMotiveSource(id),
))

function motiveEffectParts({ refinements }: MotiveDef) {
  const first = refinements.find(({ level }) => level === 1)?.desc ?? ''
  const fifth = refinements.find(({ level }) => level === 5)?.desc
  if (!fifth) return [{ text: first, changes: false }]

  const valuePattern = /([+-]?\d+(?:\.\d+)?[%％]?)/
  const firstParts = first.split(valuePattern)
  const fifthParts = fifth.split(valuePattern)
  const sameWording = firstParts.length === fifthParts.length &&
    firstParts.every((part, index) => index % 2 === 1 || part === fifthParts[index])
  if (!sameWording) return [{ text: first, changes: false }]

  return firstParts.map((part, index) => {
    const changes = index % 2 === 1 && part !== fifthParts[index]
    const space = changes && /\p{Script=Han}$/u.test(firstParts[index - 1]) ? ' ' : ''
    return { text: changes ? `${space}${part} / ${fifthParts[index]}` : part, changes }
  })
}

const motiveEffects = new Map(MOTIVES.map((motive) => [motive.id, motiveEffectParts(motive)]))

async function openMotive(id: string) {
  const motive = MOTIVE_MAP.get(id)
  if (!motive) return
  motiveProfession.value = motive.profession
  if (!matchesMotiveSource(id)) motiveSource.value = ''
  focusedMotiveId.value = id
  tab.value = 'motives'
  await focusCatalogRow(`catalog-motive-${id}`)
}

async function openAction(id: string) {
  tab.value = 'actions'
  await focusCatalogRow(`catalog-action-${id}`)
}

async function focusCatalogRow(rowId: string) {
  await nextTick()
  const row = document.getElementById(rowId)
  row?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'center', inline: 'nearest' })
}
const catalystElement = ref('')
const catalystOptions = [{ id: '', name: '全部属性' }, ...[...new Set(CATALYSTS.map(({ element }) => element))]
  .map((name) => ({ id: name, name }))]
const catalystSource = ref('')
const catalystSources = new Map(Object.entries(catalystAcquisition.sources))
const catalystSourceOptions = [{ id: '', name: '全部途径' },
  ...[...new Set([...catalystSources.values()].map(({ category }) => category))].map((name) => ({ id: name, name }))]
const catalystRows = CATALYSTS.map((catalyst) => ({ catalyst, source: catalystSources.get(catalyst.id) }))
const filteredCatalysts = computed(() => catalystRows.filter(({ catalyst, source }) =>
  (!catalystElement.value || catalyst.element === catalystElement.value) &&
  (!catalystSource.value || source?.category === catalystSource.value),
))

const catalogFormula = createDefaultFormulaConfig()
const catalogEnemy = { ...ENEMY_MAP.get('dummy_zero_def')!, maxStun: 1_000_000, resonanceThreshold: 1_000_000 }
const skillLevel = ref(getSkillLevelCap({ level: 80 }))
const multiplierFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

watch(
  () => store.activeDetectiveId.value,
  (nextId, prevId) => {
    if (preferredCharacterId.value === prevId) preferredCharacterId.value = nextId
  },
)

const selectedComboChar = computed(() => CHARACTER_MAP.get(selectedCharacterId.value))
const selectedCharCombos = computed(() =>
  selectedComboChar.value ? getCharacterCatalogComboGuides(selectedComboChar.value.id) : [],
)
const selectedSingleActions = computed(() =>
  selectedComboChar.value ? getCharacterSingleActionGuides(selectedComboChar.value.id) : [],
)
const expandedCombo = ref<string | null>(null)
watch(selectedCharacterId, () => { expandedCombo.value = null })
const comboBuild = computed(() => {
  const id = selectedComboChar.value?.id
  if (!id) return
  return {
    ...createDefaultMemberBuild(0, id),
    motiveId: null, suitId: null, suitPieceCount: 0, revelationId: null, enableTalents: false,
  }
})
const comboPreview = computed(() => {
  const guide = [...selectedCharCombos.value, ...selectedSingleActions.value].find(({ id }) => id === expandedCombo.value)
  return guide && comboBuild.value
    ? previewCharacterCombo(guide, comboBuild.value, catalogEnemy, catalogFormula, { effectiveSkillLevel: skillLevel.value })
    : undefined
})
const comboNumberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 })
const comboGroups = computed(() => [
  { name: '角色连招', guides: selectedCharCombos.value },
  { name: '绝技、奇袭与其他单动作', guides: selectedSingleActions.value },
])
type ComboPrefix = ReturnType<typeof previewCharacterCombo>['prefixes'][number]
const comboSummaries = computed(() => {
  const build = comboBuild.value
  if (!build || tab.value !== 'combos') return new Map<string, ComboPrefix>()
  return new Map(comboGroups.value.flatMap(({ guides }) => guides.map((guide) => [
    guide.id, previewCharacterCombo(guide, build, catalogEnemy, catalogFormula, {
      fullOnly: true, effectiveSkillLevel: skillLevel.value,
    }).prefixes[0],
  ] as const)))
})
const comboMetrics = [
  { key: 'multiplierPerSecond', label: '每秒倍率', unit: '%' },
  { key: 'stunPerSecond', label: '每秒破韧', unit: '' },
  { key: 'resonancePerSecond', label: '每秒谐振累积', unit: '' },
  { key: 'ultimatePerSecond', label: '每秒绝技回能', unit: '' },
] as const
type ComboMetric = typeof comboMetrics[number]
type ComboTiming = ComboPrefix['timing'][number]
const primaryMetric = computed(() => {
  const role = selectedComboChar.value?.roleTag
  return isBreakRole(role) ? comboMetrics[1] : role?.startsWith('谐振') ? comboMetrics[2] : comboMetrics[0]
})
function metricNumber(timing: ComboTiming, metric: ComboMetric) {
  const value = timing[metric.key] * (metric.unit === '%' ? 100 : 1)
  return timing.seconds > 0 && Number.isFinite(value) ? Math.round(value * 10) / 10 : undefined
}
function metricValue(timing: ComboTiming, metric: ComboMetric) {
  const value = metricNumber(timing, metric)
  return value === undefined ? '—' : `${comboNumberFormat.format(value)}${metric.unit}`
}
function orderedTimings(timing: readonly ComboTiming[] = []) {
  return [...timing].reverse()
}
function comboBenefits(guide: CharacterComboGuide) {
  const known = [...(guide.buffs ?? [])]
  const normalize = (value: string) => value.replace(/\s|全队|自身/g, '')
  for (const benefit of comboSummaries.value.get(guide.id)?.buffs ?? []) {
    const key = normalize(benefit.split('·')[0])
    if (key && !known.some((entry) => normalize(entry).includes(key))) known.push(benefit)
  }
  return known
}

function ultimateEnergy(preview: ComboPrefix) {
  const gain = signedResource(preview.ultimateGain)
  const cost = preview.ultimateCost ? ` · 消耗 ${comboNumberFormat.format(preview.ultimateCost)}` : ''
  return `绝技回能 ${gain}${cost}`
}
function toggleCombo(guide: CharacterComboGuide) {
  expandedCombo.value = expandedCombo.value === guide.id ? null : guide.id
}
function comboActionInput(input: string) {
  return input.replaceAll('LMB', '左键').replaceAll('RMB', '右键')
}

const basicAttackOrder = ({ shortName }: ActionDef) => Number(/^A(\d+)$/.exec(shortName)?.[1] ?? Number.MAX_SAFE_INTEGER)

const selectedCharActions = computed(() => [...(ACTIONS_BY_CHAR.get(selectedCharacterId.value) ?? [])]
  .sort((a, b) => basicAttackOrder(a) - basicAttackOrder(b))
  .map((action) => {
    const duration = getEffectiveDurationTicks(action, catalogFormula)
    const release = getForegroundReleaseTicks(action, duration)
    const levelIndex = skillLevel.value - 1
    const scale = action.scalesLv1To20[levelIndex] ?? action.scalesLv1To20.at(-1) ?? 0
    const resonance = action.resonanceByHitLevel?.reduce((sum, curve) => sum + (curve[levelIndex] ?? curve[0] ?? 0), 0)
      ?? action.resonanceGain
    return { action, duration, release, scale, resonance }
  }))

function resourceName(track: WeaponResourceTrack): string {
  const resource = selectedComboChar.value?.weaponResource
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
    if (set !== undefined) resource.replacement = change
    resource.delta += delta ?? 0
    resource.events.push(`${((tick ?? 0) / 10).toFixed(1)} 秒 ${change}`)
    resources.set(track, resource)
  }
  return [...resources].map(([track, { replacement, delta, events }]) => ({
    track,
    summary: [resourceName(track), replacement, delta ? signedResource(delta) : ''].filter(Boolean).join(' '),
    detail: events.join('\n'),
  }))
}

function signedResource(value: number): string {
  return `${value > 0 ? '+' : ''}${Number(value.toFixed(2))}`
}

function actionPredecessorNames(action: ActionDef): string[] {
  if (action.followUpWindows) return Object.keys(action.followUpWindows).map((id) => ACTION_MAP.get(id)?.name ?? id)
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
  <div class="card">
    <div class="card-title">
      <span>图鉴 · {{ DATA_META.gameVersion }}</span>
      <div class="catalog-tabs">
        <button v-for="entry in catalogTabs" :key="entry.id" type="button" class="btn btn-sm"
          :class="{ 'btn-primary': tab === entry.id }" @click="tab = entry.id">{{ entry.label }}</button>
      </div>
    </div>

    <template v-if="isCharacterTab">
      <div class="character-catalog-filters">
        <CatalogFilterStrip v-model="filterElement" label="属性" :options="elementOptions" show-label />
        <CatalogFilterStrip v-model="filterProfession" label="身份" :options="professionOptions" show-label />
        <CatalogFilterStrip v-model="filterRoleTag" label="作战标签" :options="roleOptions" show-label />
      </div>
      <CatalogFilterStrip v-if="characterOptions.length" v-model="selectedCharacterId" label="筛选角色" :options="characterOptions" />
      <div v-if="tab !== 'characters' && selectedComboChar" class="combo-char-head">
        <img :src="selectedComboChar.avatarUrl" class="avatar" alt="" />
        <strong>{{ selectedComboChar.name }}</strong>
        <span class="pill" :class="`elem-${selectedComboChar.element}`">{{ selectedComboChar.element }}</span>
        <span class="pill">{{ selectedComboChar.profession }}</span>
        <span v-if="selectedComboChar.roleTag" class="pill pill-accent">{{ selectedComboChar.roleTag }}</span>
        <CatalogSkillLevelSelect v-model="skillLevel" />
      </div>
    </template>

    <p v-if="isCharacterTab && !selectedProfile" class="muted">当前筛选条件下没有匹配的角色。</p>
    <p v-else-if="(tab === 'combos' || tab === 'actions') && !selectedComboChar" class="muted">该角色的动作数据待校。</p>
    <div v-else-if="tab === 'combos' && selectedComboChar" class="combo-detail-grid">
      <section v-for="group in comboGroups" :key="group.name" class="combo-panel combo-group">
        <h3>{{ group.name }}</h3>
        <div class="combo-list">
          <article v-for="cb in group.guides" :key="cb.id" class="combo-row">
            <button type="button" class="combo-toggle" :aria-expanded="expandedCombo === cb.id" @click="toggleCombo(cb)">
              <span class="combo-title">
                <strong>{{ cb.name }}</strong>
                <span v-if="cb.manual" class="pill">{{ cb.actions[0].combatUnavailableReason ? '待模拟' : '手动动作' }}</span>
                <span v-if="comboSummaries.get(cb.id) && !comboSummaries.get(cb.id)?.warning" class="combo-card-metric">
                  <small>{{ primaryMetric.label }}</small>
                  <span class="combo-mode-metrics">
                    <span v-for="timing in orderedTimings(comboSummaries.get(cb.id)?.timing)" :key="timing.label" class="combo-mode-metric">
                      <span>{{ timing.label }}</span>
                      <b class="combo-metric-value">{{ metricValue(timing, primaryMetric) }}</b>
                    </span>
                  </span>
                </span>
                <span class="combo-chevron" aria-hidden="true">{{ expandedCombo === cb.id ? '▾' : '▸' }}</span>
              </span>
              <span v-if="cb.condition" class="combo-condition">{{ cb.condition }}</span>
              <span v-if="comboBenefits(cb).length" class="combo-effects">{{ comboBenefits(cb).join(' · ') }}</span>
              <span v-if="cb.actions.length > 1" class="combo-seq">
                <template v-for="(action, index) in cb.actions" :key="index">
                  <span v-if="index" class="muted" aria-hidden="true">→</span>
                  <span class="combo-step" :title="comboActionInput(action.inputKey)">{{ action.shortName }}</span>
                </template>
              </span>
              <span v-else class="combo-seq">
                <span class="combo-step"><kbd>{{ comboActionInput(cb.actions[0].inputKey) }}</kbd></span>
              </span>
            </button>
            <div v-if="expandedCombo === cb.id && comboPreview" class="combo-preview">
              <p v-if="comboPreview.description" class="muted">{{ comboPreview.description }}</p>
              <p class="muted">起手 {{ comboPreview.starting.map(({ name, value }) => name + ' ' + comboNumberFormat.format(value)).join(' · ') }}</p>
              <section v-for="(prefix, i) in comboPreview.prefixes" :key="i" class="combo-prefix">
                <strong>{{ cb.actions.length === 1 ? '动作结算' : i + 1 === cb.actions.length ? '完整连招' : '打到 ' + prefix.name }}</strong>
                <p v-if="prefix.warning" class="combo-condition">{{ prefix.warning }}</p>
                <template v-else>
                  <div v-for="timing in orderedTimings(prefix.timing)" :key="timing.label" class="combo-metrics">
                    <span :title="timing.label === '合轴' ? '用到最后一招最早可切人的时间，脱手后的命中仍计入贡献' : '用到最后一招动作结束的时间'">
                      {{ timing.label }} <b>{{ comboNumberFormat.format(timing.seconds) }} 秒</b>
                    </span>
                    <span v-for="metric in comboMetrics" :key="metric.key"
                      :class="{ 'combo-primary-metric': primaryMetric.key === metric.key }">
                      {{ metric.label }} <b class="combo-metric-value">{{ metricValue(timing, metric) }}</b>
                    </span>
                  </div>
                  <p class="combo-energy" title="回能按入账前的产出合计，资源净变化会计入绝技能量上限">{{ ultimateEnergy(prefix) }}</p>
                  <p class="muted">资源净变动 {{ prefix.resources.length ? prefix.resources.map(({ name, delta }) => name + ' ' + signedResource(delta)).join(' · ') : '无' }}</p>
                  <p v-if="prefix.buffs.length" class="combo-effects">{{ prefix.buffs.join(' · ') }}</p>
                </template>
              </section>
            </div>
          </article>
        </div>
      </section>
    </div>

    <div v-else-if="tab === 'actions' && selectedComboChar" class="catalog-table-scroll">
      <table class="data-table">
        <thead>
          <tr>
            <th>动作</th>
            <th>按键</th>
            <th>起手 / 前置连段</th>
            <th>专属资源变化</th>
            <th>命中数</th>
            <th>倍率合计</th>
            <th title="动作完整命中的基础值。条件追加与引导档位见蓝字和连招结算。">反应釜 / 绝技 / 破韧 / 谐振</th>
            <th>记录时长</th>
            <th>合轴起始点</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ action: a, duration, release, scale, resonance } in selectedCharActions" :id="`catalog-action-${a.id}`" :key="a.id"
            class="catalog-action-row" tabindex="-1">
            <td><span class="catalog-item"><img v-if="a.iconUrl" :src="a.iconUrl" class="skill-ic" alt="" /><strong>{{ a.name }}</strong></span></td>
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
            <td>
              <div v-for="change in resourceChanges(a)" :key="change.track" :title="change.detail">{{ change.summary }}</div>
              <div v-for="benefit in getCharacterActionGuideBuffs(a)" :key="benefit" class="combo-effects">{{ benefit }}</div>
            </td>
            <td>{{ a.hitCount || '—' }}</td>
            <td class="action-multiplier">
              {{ a.hitCount ? `${multiplierFormat.format(scale * 100)}%` : '—' }}
            </td>
            <td class="muted action-multiplier">{{ [a.reactorGain, a.ultGain, a.stunGain, resonance].map((value) => comboNumberFormat.format(value)).join(' / ') }}</td>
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

    <CatalogCharacterProfile v-else-if="tab === 'characters' && selectedProfile" :key="selectedProfile.id" :character="selectedProfile"
      :simulation="selectedComboChar" :guide-stats="selectedProfileStats" @open-motive="openMotive" @open-action="openAction" />

    <div v-else-if="tab === 'motives'" class="catalog-table-scroll">
      <div class="catalog-filters">
        <CatalogFilterStrip v-model="motiveProfession" label="动机身份" :options="motiveOptions" />
        <CatalogFilterStrip v-model="motiveSource" label="获取途径" :options="motiveSourceOptions" show-label />
      </div>
      <table class="data-table">
        <thead>
          <tr>
            <th>动机</th>
            <th>星级 / 身份</th>
            <th scope="col" :title="`公测 ${motiveAcquisition.version} 配置与活动公告`">获取途径</th>
            <th>Lv.80 生命 / 攻击</th>
            <th>共感效果（1 / 5 阶）</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="m in filteredMotives" :id="`catalog-motive-${m.id}`" :key="m.id" tabindex="-1"
            :class="{ 'catalog-motive-focused': focusedMotiveId === m.id }">
            <td>
              <span class="catalog-item">
                <img :src="m.iconUrl" class="item-ic" alt="" loading="lazy" />
                <strong>{{ m.name }}</strong>
              </span>
            </td>
            <td>
              <div style="display: flex; align-items: center; gap: 5px">
                <span style="color: #d97706">{{ '★'.repeat(m.rarity) }}</span>
                <img :src="m.professionIconUrl" class="mini-ic" alt="" />
                <span class="pill">{{ m.profession }}</span>
              </div>
            </td>
            <td class="motive-source-cell">
              <ul v-if="motiveSources.has(m.id)" class="motive-source-list">
                <li v-for="source in motiveSources.get(m.id)" :key="source.label ?? source.category">
                  {{ source.label ?? source.category }}
                </li>
              </ul>
              <span v-else class="muted">{{ unconfirmedSource }}</span>
            </td>
            <td>{{ m.statsLv80.hp }} / {{ m.statsLv80.atk }}</td>
            <td class="muted">
              <template v-for="(part, index) in motiveEffects.get(m.id)" :key="index">
                <span v-if="part.changes" class="motive-refinement-value">{{ part.text }}</span>
                <template v-else>{{ part.text }}</template>
              </template>
            </td>
          </tr>
          <tr v-if="!filteredMotives.length">
            <td colspan="5" class="muted">没有符合筛选条件的动机</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else-if="tab === 'suits'">
      <div class="suit-catalog-toolbar">
        <label class="suit-catalog-select">
          <span>精炼等级</span>
          <select v-model.number="suitRefinement" class="field-select">
            <option v-for="level in GEAR_REFINEMENT_LEVELS" :key="level" :value="level">Lv.{{ level }}</option>
          </select>
        </label>
        <small class="muted">5★ · Lv.{{ GEAR_LEVELS[0] }}</small>
      </div>
      <div class="catalog-table-scroll">
        <table class="data-table" aria-label="行装套装图鉴">
          <thead>
            <tr>
              <th>行装套装</th>
              <th>部位加成</th>
              <th>阈值门槛</th>
              <th>2 / 4 件套效果</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in catalogSuits" :key="s.id">
              <td>
                <div class="catalog-item">
                  <img v-if="s.iconUrl" :src="s.iconUrl" class="item-ic" alt="" loading="lazy" />
                  <strong>{{ s.name }}</strong>
                </div>
              </td>
              <td>
                <dl class="suit-catalog-pieces">
                  <div v-for="piece in s.pieces" :key="piece.slot">
                    <dt>{{ piece.slot }}</dt>
                    <dd v-for="stat in piece.main" :key="stat.label">{{ stat.label }} {{ stat.valueText }}</dd>
                    <dd v-for="stat in piece.sub" :key="stat.label" class="muted">{{ stat.label }} {{ stat.valueText }}</dd>
                  </div>
                </dl>
              </td>
              <td>
                <span v-if="s.threshold" class="pill pill-gold">{{ s.threshold.desc }}</span>
                <span v-else class="muted">无阈值限制</span>
              </td>
              <td class="muted">{{ s.effectText }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else-if="tab === 'catalysts'">
      <div class="catalog-filters">
        <CatalogFilterStrip v-model="catalystElement" label="元素属性" :options="catalystOptions" show-label />
        <CatalogFilterStrip v-model="catalystSource" label="获取途径" :options="catalystSourceOptions" show-label />
      </div>
      <table class="data-table catalyst-table" aria-label="催化剂图鉴">
        <thead>
          <tr>
            <th scope="col">催化剂</th>
            <th scope="col" :title="`公测 ${catalystAcquisition.version} 配置`">获取途径</th>
            <th scope="col" class="catalyst-effect">效果与装配说明</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ catalyst, source } in filteredCatalysts" :key="catalyst.id">
            <td>
              <div class="catalog-item">
                <img v-if="catalyst.iconUrl" :src="catalyst.iconUrl" class="item-ic" alt="" loading="lazy" />
                <div>
                  <strong>{{ catalyst.name }}</strong>
                  <span class="pill" :class="`elem-${catalyst.element}`">{{ catalyst.element }}</span>
                </div>
              </div>
            </td>
            <td>
              <span v-if="!source" class="muted">{{ unconfirmedSource }}</span>
              <template v-else-if="'enemy' in source">
                <strong>{{ source.category }}</strong>
                <div>{{ source.location }}</div>
                <span class="muted">Lv.{{ source.level }} {{ source.enemy }}</span>
              </template>
              <template v-else-if="'reputation' in source">
                <strong>{{ source.quest }}</strong>
                <div class="muted">声望 {{ source.reputation }} 级</div>
              </template>
              <template v-else>
                <strong>{{ source.category }}</strong>
                <div>{{ source.chapter }}「{{ source.quest }}」</div>
              </template>
            </td>
            <td class="catalyst-effect">
              <div>{{ catalyst.desc }}</div>
              <small v-if="CATALYST_PREREQUISITES[catalyst.id]" class="muted">
                装配前置 {{ CATALYST_MAP.get(CATALYST_PREREQUISITES[catalyst.id])?.name }}
              </small>
              <small v-if="catalyst.simulationNote" class="muted">{{ catalyst.simulationNote }}</small>
            </td>
          </tr>
          <tr v-if="!filteredCatalysts.length">
            <td colspan="3" class="muted">没有符合筛选条件的催化剂</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-else>
      <p class="muted revelation-protection-help">附记连续 {{ REVELATION_ENCHANTMENT_PROTECTION }} 次抽到非有效词条后，下次从对应保底列表抽取。</p>
      <div class="catalog-table-scroll">
        <table class="data-table" aria-label="启示图鉴">
          <thead>
            <tr>
              <th>启示（5 号位）</th>
              <th>主属性</th>
              <th>副属性（精炼 Lv.0 → Lv.5）</th>
              <th>专属描述</th>
              <th>保底词条</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ revelation: r, protectionTerms } in catalogRevelations" :key="r.id">
              <td style="display: flex; align-items: center; gap: 8px">
                <img :src="r.iconUrl" class="item-ic" alt="" loading="lazy" />
                <strong>{{ getRevelationDisplayName(r) }}</strong>
              </td>
              <td>{{ r.mainStat.label }} {{ formatGearAttribute(r.mainStat).valueText }}</td>
              <td class="muted">
                <div v-for="sub in r.substats" :key="sub.label">
                  {{ sub.label }} {{ formatGearAttribute({ key: sub.key, value: sub.levels[0] }).valueText }}
                  → {{ formatGearAttribute({ key: sub.key, value: sub.levels.at(-1) ?? 0 }).valueText }}
                </div>
              </td>
              <td class="muted">{{ r.passiveText }}</td>
              <td>
                <ul v-if="protectionTerms.length" class="revelation-protection-list">
                  <li v-for="term in protectionTerms" :key="term.id" class="pill">{{ term.name }}</li>
                </ul>
                <span v-else class="muted">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.catalog-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.character-catalog-filters {
  display: grid;
  gap: 6px;
  padding: 9px 10px;
  margin-bottom: 12px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
}
.catalog-item { display: inline-flex; align-items: center; gap: 7px; }
.catalog-table-scroll { overflow-x: auto; }
.revelation-protection-help { margin: 0 0 8px; font-size: 12px; }
.revelation-protection-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 12rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.suit-catalog-toolbar, .suit-catalog-select { display: flex; align-items: center; gap: 8px; }
.suit-catalog-toolbar { margin-bottom: 12px; }
.suit-catalog-select select { width: auto; }
.suit-catalog-pieces { display: grid; grid-template-columns: repeat(2, max-content); gap: 8px 16px; margin: 0; }
.suit-catalog-pieces dt { font-weight: 600; }
.suit-catalog-pieces dd { margin: 0; }
.catalog-motive-focused td, .catalog-action-row:focus td { background: var(--accent-soft); }
.catalog-filters { display: grid; gap: 6px; margin-bottom: 12px; }
.catalog-filters :deep(.catalog-filter) { margin: 0; }
.motive-source-cell { min-width: 10rem; }
.motive-source-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.motive-refinement-value {
  color: var(--success);
  font-weight: 600;
  white-space: nowrap;
}
.action-multiplier { white-space: nowrap; font-variant-numeric: tabular-nums; }
.combo-char-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 14px; }
.combo-detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; gap: 14px; }
.combo-panel { min-width: 0; padding: 12px; border-radius: 10px; background: var(--bg-subtle); border: 1px solid var(--border-subtle); }
.catalyst-table { line-height: 1.6; }
.catalyst-table th:first-child { width: 8rem; }
.catalyst-table th:nth-child(2) { width: 13rem; }
.catalyst-table .catalog-item { white-space: nowrap; vertical-align: middle; }
.catalyst-table .catalog-item strong { display: block; margin-bottom: 3px; }
.catalyst-effect div { white-space: pre-line; }
.catalyst-effect small { display: block; margin-top: 4px; }
@media (max-width: 720px) {
  .catalyst-table, .catalyst-table thead, .catalyst-table tbody { display: block; }
  .catalyst-table tr { display: grid; grid-template-columns: 7.5rem 1fr; align-items: center; }
  .catalyst-table th:first-child, .catalyst-table th:nth-child(2) { width: auto; }
  .catalyst-table th.catalyst-effect { display: none; }
  .catalyst-table td:not(.catalyst-effect, [colspan]) { border-bottom: none; }
  .catalyst-table td.catalyst-effect, .catalyst-table td[colspan] { grid-column: 1 / -1; }
  .catalyst-table td.catalyst-effect { padding-top: 0; padding-bottom: 12px; }
}
@media (max-width: 840px) { .combo-detail-grid { grid-template-columns: 1fr; } }
.combo-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.combo-row {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.combo-group h3 { margin: 0 0 8px; font-size: 14px; }
.combo-toggle {
  width: 100%;
  border: 0;
  padding: 0;
  color: inherit;
  font: inherit;
  background: none;
  text-align: left;
  cursor: pointer;
}
.combo-title { display: flex; flex-wrap: wrap; align-items: center; gap: 5px 8px; }
.combo-card-metric {
  margin-left: auto;
  display: grid;
  grid-template-columns: auto auto;
  align-items: center;
  gap: 9px;
  color: var(--text-primary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.combo-card-metric small { font-size: inherit; }
.combo-mode-metrics {
  display: grid;
  grid-template-columns: auto auto;
  gap: 2px 5px;
  white-space: nowrap;
}
.combo-mode-metric { display: contents; }
.combo-mode-metric .combo-metric-value { text-align: right; }
.combo-chevron { color: var(--text-secondary); }
.combo-toggle .combo-condition, .combo-toggle .combo-effects { display: block; }
.combo-effects { color: var(--accent); font-size: 12px; margin: 4px 0 0; }
.combo-energy { display: block; color: var(--text-secondary); font-size: 12px; margin-top: 4px; }
.combo-preview { border-top: 1px solid var(--border-subtle); margin-top: 3px; padding-top: 6px; font-size: 12px; }
.combo-preview p { margin: 3px 0; overflow-wrap: anywhere; }
.combo-prefix { padding: 6px 0; }
.combo-prefix + .combo-prefix { border-top: 1px solid var(--border-subtle); }
.combo-metrics { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 3px 0; }
.combo-primary-metric { font-weight: 600; }
.combo-seq {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 3px;
}
.combo-condition {
  color: var(--accent);
  font-size: 12px;
  margin: 4px 0;
}
.combo-step {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 6px;
  border-radius: 5px;
  background: var(--bg-subtle);
  font-size: 11px;
}
.combo-step kbd {
  color: var(--accent);
  font: inherit;
  font-weight: 700;
}
.mini-ic {
  width: 18px;
  height: 18px;
  object-fit: contain;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.8);
  padding: 2px;
}
.skill-ic {
  width: 22px;
  height: 22px;
  object-fit: contain;
  border-radius: 5px;
  background: rgba(15, 23, 42, 0.82);
  padding: 2px;
}
.item-ic {
  width: 34px;
  height: 34px;
  object-fit: cover;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
}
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
