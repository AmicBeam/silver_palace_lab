import charactersRaw from './data/characters.json'
import characterBanners from './data/characterBanners.json'
import limitedCharacterReleaseOrder from './data/limitedCharacterReleaseOrder.json'
import releaseMotives from './data/release-motives.json'
import suitsRaw from './data/release-suits.json'
import releaseEquipment from './data/release-equipment.json'
import releaseRoster from './data/release-roster.json'
import releaseCharacterMotives from './data/release-character-motives.json'
import newReleaseCharacters from './data/release-new-characters.json'
import actionsRaw from './data/actions.json'
import releaseActionScales from './data/release-action-scales.json'
import enemiesRaw from './data/enemies.json'
import catalystsRaw from './data/release-catalysts.json'
import metaRaw from './data/meta.json'
import guideRoster from './data/guide-v3-roster.json'
import guideExperiments from './data/guide-v3-experiments.json'
import { clamp } from './fixed'
import { applyExecutionProfile } from './executionDamage'
import { applyReleaseActionResources } from './releaseActionResources'
import { alfPublicActions } from './alfActions'
import { applyPublicSkillActions } from './publicSkillActions'
import { formatGearAttribute } from './gear'
import { getCharacterGrowth, getCharacterTalentPassive, getReleaseTalentAttributes, NORMAL_HIT_BASE_REACTOR } from './talents'
import type {
  ActionDef,
  ActionHitTiming,
  CatalystDef,
  CharacterDef,
  ElementType,
  EnemyDef,
  FormulaConfig,
  MotiveDef,
  RevelationDef,
  RotationResource,
  RotationResourceState,
  SuitDef,
  TeamMemberBuild,
} from './types'

export const ELEMENTS: ElementType[] = ['燃烧', '凝结', '电激', '重力', '辐射', '纯化', '腐化']

export const ELEMENT_ICON_MAP: Record<ElementType, string> = {
  燃烧: '/game-icons/Icon/Character/CharacterElement/icon_character_element_fire.webp',
  凝结: '/game-icons/Icon/Character/CharacterElement/icon_character_element_ice.webp',
  电激: '/game-icons/Icon/Character/CharacterElement/icon_character_element_thunder.webp',
  重力: '/game-icons/Icon/Character/CharacterElement/icon_character_element_gravity.webp',
  辐射: '/game-icons/Icon/Character/CharacterElement/icon_character_element_radiation.webp',
  纯化: '/game-icons/Icon/Character/CharacterElement/icon_character_element_burst.webp',
  腐化: '/game-icons/Icon/Character/CharacterElement/icon_character_element_corrosion.webp',
}

export const PROFESSION_ICON_MAP: Record<string, string> = {
  护卫: '/game-icons/Icon/Character/CharacterType/icon_character_charactertype_01.webp',
  救星: '/game-icons/Icon/Character/CharacterType/icon_character_charactertype_02.webp',
  亡者: '/game-icons/Icon/Character/CharacterType/icon_character_charactertype_03.webp',
  凶手: '/game-icons/Icon/Character/CharacterType/icon_character_charactertype_04.webp',
  英雄: '/game-icons/Icon/Character/CharacterType/icon_character_charactertype_05.webp',
  证人: '/game-icons/Icon/Character/CharacterType/icon_character_charactertype_06.webp',
}

export interface ReleaseCharacterInfo {
  id: string
  name: string
  title: string
  defaultSkillCount?: number
  runtimeExports?: number
  skills: { category: string; name: string; description: string }[]
  rarity: number
  element: ElementType
  profession: CharacterDef['profession']
  rawBase: CharacterDef['rawBase']
  baseCombatStats: Omit<CharacterDef['statsLv80'], 'hp' | 'atk' | 'def' | 'stunDmgBonus'>
  roleTags: Exclude<CharacterDef['roleTag'], ''>[]
  ultMax: number
  constellations: CharacterDef['constellations']
}

export const RELEASE_ROSTER = releaseRoster as unknown as ReleaseCharacterInfo[]
const bannersByCharacter = characterBanners as Record<string, CharacterDef['banner']>
const limitedReleaseRank = new Map((limitedCharacterReleaseOrder as string[]).map((id, index) => [id, index]))

function rosterGroup(id: string): number {
  if (id === '1001') return 0
  if (id === '1002') return 1
  const banner = bannersByCharacter[id]
  return banner === 'limited' || (!banner && limitedReleaseRank.has(id)) ? 2 : 3
}

export const ORDERED_RELEASE_ROSTER = [...RELEASE_ROSTER].sort((a, b) => {
  const group = rosterGroup(a.id)
  return group - rosterGroup(b.id) || (group === 2
    ? (limitedReleaseRank.get(a.id) ?? -1) - (limitedReleaseRank.get(b.id) ?? -1)
    : b.rarity - a.rarity)
})

export const RELEASE_CHARACTER_MOTIVES = releaseCharacterMotives as Record<string, {
  motiveId: string
  source: 'affinity' | 'trial'
}>
const releaseCharacterById = new Map(RELEASE_ROSTER.map((character) => [character.id, character]))
const newReleases = newReleaseCharacters as unknown as Array<{
  character: CharacterDef
  actions: ActionDef[]
  combos: { name: string; actions: string[]; opening?: Partial<Record<RotationResource, number>> }[]
}>
export const RELEASE_CHARACTER_COMBOS = newReleases.map(({ character, combos }) => ({ characterId: character.id, combos }))
const newCharacters = newReleases.map(({ character }) => ({ ...character,
  elementIconUrl: ELEMENT_ICON_MAP[character.element], professionIconUrl: PROFESSION_ICON_MAP[character.profession],
}))
export const CHARACTERS = [...charactersRaw as unknown as CharacterDef[], ...newCharacters].map((character): CharacterDef => {
  const release = releaseCharacterById.get(character.id)
  if (!release) return character
  const { name, title, roleTags, rarity, profession, element, rawBase, baseCombatStats, ultMax, constellations } = release
  const [hp, atk, def] = getCharacterGrowth({ level: 80 })
  const banner = bannersByCharacter[character.id]
  return {
    ...character, name, title, roleTag: roleTags[0] ?? '', roleTags, rarity, banner, profession, element, rawBase, ultMax, constellations,
    ...(character.id === '1004' && { weaponResource: { mode: 'ammo', name: '备用弹药', max: 6, initial: 6, regenPerSec: 0,
      secondaryName: '专属弹药', secondaryMax: 6, secondaryInitial: 0, auxiliaryMax: 1 } }),
    statsLv80: { ...character.statsLv80, ...baseCombatStats, hp: rawBase.hp * hp, atk: rawBase.atk * atk, def: rawBase.def * def },
    talentAttributes: getReleaseTalentAttributes(character.id) ?? character.talentAttributes,
    normalReactorRefund: getCharacterTalentPassive(character.id)?.basicReactor?.[0] ?? character.normalReactorRefund,
  }
})

export function isBreakRole(role: CharacterDef['roleTag'] | undefined): boolean {
  return role === '破势压制' || role === '战技压制' || role === '谐振压制'
}
export const REACTOR_MAX = 100
export const REACTOR_PIP_COST = 100

export function requiresChainSkillOnSwitch(activeSlot: number, nextSlot: number, reactor: number): boolean {
  return activeSlot !== nextSlot && reactor >= REACTOR_PIP_COST
}

export function createOpeningReactorEnergy(
  team: TeamMemberBuild[], config: FormulaConfig, carryover?: RotationResourceState,
): number[] {
  const values = [0, 0, 0, 0]
  const openingSlot = team.find(({ characterId }) => characterId)?.slot
  for (const { slot, characterId } of team) {
    if (!characterId || slot < 0 || slot >= values.length) continue
    const initial = carryover?.[slot]?.reactor ?? config.initialRotationResources?.[characterId]?.reactor
    const value = initial ?? (slot === openingSlot ? config.initialReactorEnergy : undefined)
    values[slot] = value !== undefined && Number.isFinite(value) ? clamp(value, 0, REACTOR_MAX) : 0
  }
  return values
}

export function getTalentLevel(member: TeamMemberBuild, key: string, maxLevel: number): number {
  const level = member.talentLevels?.[key]
  return typeof level === 'number' && Number.isFinite(level)
    ? Math.max(0, Math.min(maxLevel, Math.trunc(level)))
    : member.enableTalents ? maxLevel : 0
}

export const MOTIVES = (releaseMotives as unknown as { items: MotiveDef[] }).items.map((motive) => ({
  ...motive, substatLabel: formatGearAttribute({ key: motive.substatKey, value: 0 }).label,
}))
export const SUITS = suitsRaw as unknown as SuitDef[]
type DecodedRevelation = [
  id: string, familyId: string, name: string, iconUrl: string, rarity: number,
  affixId: number, main: [string, number], sub: [string, number[]][],
  passiveText: string, enchantmentPools: number[], level: number, equipmentAffix: [string, number] | null,
]

const activeRevelations = (releaseEquipment as unknown as { revelations: DecodedRevelation[] }).revelations
  .filter((entry) => entry[10] === 1 && entry[7].length === 1).map(([
  id, familyId, name, iconUrl, rarity, affixId, [mainKey, mainValue], sub, passiveText, enchantmentPools, level, equipmentAffix,
]): RevelationDef => ({
  id, familyId, name, iconUrl, rarity, affixId, level, equipmentAffix,
  mainStat: { key: mainKey, label: formatGearAttribute({ key: mainKey, value: 0 }).label, value: mainValue },
  substats: sub.map(([key, levels]) => ({ key, label: formatGearAttribute({ key, value: 0 }).label, levels })),
  passiveText, passiveBonuses: affixId === 9021 || affixId === 9061 ? { breakBoost: 200 }
    : affixId === 9211 ? { atkPct: 0.12 } : {},
  enchantmentPools,
}))

const revelationFamiliesById = new Map<string, RevelationDef[]>()
for (const revelation of activeRevelations) {
  const variants = revelationFamiliesById.get(revelation.familyId) ?? []
  variants[revelation.rarity - 1] = revelation
  revelationFamiliesById.set(revelation.familyId, variants)
}
export const REVELATIONS = activeRevelations.filter(({ rarity }) => rarity === 5)
  .sort((a, b) => a.level - b.level)
const ultimateCosts = new Map(CHARACTERS.map(({ id, ultMax }) => [id, ultMax]))
type CombatOverlay = Partial<Pick<ActionDef, 'scalesLv1To20' | 'buildupHits' |
  'reactorGain' | 'ultGain' | 'stunGain' | 'resonanceGain'>> & { hits?: Partial<ActionHitTiming>[] }
const decodedCombat = releaseActionScales as unknown as Record<string, CombatOverlay>
const unpackedActions = (actionsRaw as unknown as ActionDef[]).map((raw) => {
  if (raw.skillType === 'Execution') return applyExecutionProfile(raw)
  const { hits, ...data } = decodedCombat[raw.id] ?? {}
  const rawHitReactor = NORMAL_HIT_BASE_REACTOR[raw.id]
  const action = {
    ...raw,
    ...data,
    ...(rawHitReactor !== undefined && { reactorGain: rawHitReactor }),
    ...((hits || rawHitReactor !== undefined) && { directHitTimings: raw.directHitTimings?.map((timing, index) => ({
      ...timing, ...hits?.[index],
      ...(rawHitReactor !== undefined && { reactorGain: rawHitReactor }),
    })) }),
    ...(raw.skillType === 'ChainSkill' && raw.reactorCost > 0 && { reactorCost: REACTOR_PIP_COST }),
    ...(raw.ultCost > 0 && { ultCost: ultimateCosts.get(raw.characterId) ?? raw.ultCost }),
  }
  if (!action.name.includes('蓄力') && !(action.skillType === 'ChargeAttack' && action.inputKey === '长按 LMB')) return action
  const chargeTicks = action.chargeTicks ?? 5
  if (action.id === '1009_10092001_ChargeAttack') return { ...action, chargeTicks }
  const name = action.name.startsWith('蓄力') ? action.name : `蓄力·${action.name.replace('蓄力', '')}`
  const shortName = action.shortName.startsWith('蓄力') ? action.shortName : `蓄力 ${action.shortName}`
  return { ...action, name, shortName, chargeTicks }
})
const parryActions = CHARACTERS.map((character): ActionDef => ({
  id: `${character.id}_parry_success`,
  skillId: 'parry_success',
  characterId: character.id,
  name: '化解成功',
  shortName: '化解',
  skillType: 'Parry',
  pipeline: 'normal_direct',
  element: character.element,
  isAssistantAttack: false,
  hitCount: 0,
  scalesLv1To20: [0],
  durationTicks: 2,
  baseValidHitTimeSec: 0,
  hitstopSec: 0,
  durationSource: 'placeholder',
  reactorCost: 0,
  ultCost: 0,
  staminaCost: 0,
  cooldownTicks: 0,
  reactorGain: 0,
  ultGain: 0,
  resonanceGain: 0,
  stunGain: 0,
  requiresStunned: false,
  isComboStarter: true,
  requiredPrevSkillIds: [],
  ...(['1001', '1002'].includes(character.id) && { weaponResources: [{ track: 'primary', delta: 5 }] }),
  inputKey: 'RMB',
  comboSource: 'heuristic',
  iconUrl: '',
  sourceIds: [],
}))
export const ACTIONS = [...applyPublicSkillActions(alfPublicActions(unpackedActions)).map(applyReleaseActionResources),
  ...newReleases.flatMap(({ actions }) => actions), ...parryActions]

export function canAutoScheduleAction(action: ActionDef): boolean {
  return !action.combatUnavailableReason && !action.requiresEnemyAttack &&
    action.skillType !== 'Parry' && !action.inputKey.startsWith('Shift')
}

export const ENEMIES = enemiesRaw as unknown as EnemyDef[]
export const CATALYSTS = catalystsRaw as unknown as CatalystDef[]
export const REACTOR_CATALYST_COSTS = [1, 2, 4] as const
export const MAX_CATALYSTS_PER_MEMBER = 3
export const DEFAULT_TEAM_CATALYST_POWER = 14
export const MIN_TEAM_CATALYST_POWER = 3
export const MAX_TEAM_CATALYST_POWER = 14

export function getTeamCatalystPowerLimit(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_TEAM_CATALYST_POWER, Math.max(MIN_TEAM_CATALYST_POWER, Math.round(value)))
    : DEFAULT_TEAM_CATALYST_POWER
}
export interface DataMeta {
  gameVersion: string
  guideRevision: string
  syncedAt: string
  counts: Record<string, number>
  sources: string[]
}

export const DATA_META = metaRaw as DataMeta
export const GUIDE_ROSTER = guideRoster
export const GUIDE_EXPERIMENT_ROOMS = guideExperiments

export const CHARACTER_MAP = new Map<string, CharacterDef>(CHARACTERS.map((c) => [c.id, c]))
export const MOTIVE_MAP = new Map<string, MotiveDef>(MOTIVES.map((m) => [m.id, m]))
export const SUIT_MAP = new Map<string, SuitDef>(SUITS.map((s) => [s.id, s]))
export const REVELATION_MAP = new Map(activeRevelations.map((revelation) => [revelation.id, revelation]))
export function clearUnsupportedRevelation(member: TeamMemberBuild): TeamMemberBuild {
  if (!member.revelationId || REVELATION_MAP.has(member.revelationId)) return member
  return { ...member, revelationId: null, revelationStudyLevels: [0, 0, 0], revelationResearch: undefined }
}

export function getStandardRevelation(id: string | null | undefined, rarity = 5): RevelationDef | undefined {
  if (!id) return
  const familyId = REVELATION_MAP.get(id)?.familyId
  return familyId ? revelationFamiliesById.get(familyId)?.[rarity - 1] : undefined
}

export function getRevelationDisplayName(revelation: RevelationDef): string {
  return revelation.name
}

export function getMaxRevelationStudyLevels(revelation?: RevelationDef): [number, number, number] {
  const maxLevel = (index: number) => Math.max(0, (revelation?.substats[index]?.levels.length ?? 1) - 1)
  return [maxLevel(0), maxLevel(1), maxLevel(2)]
}

export const ACTION_MAP = new Map<string, ActionDef>(ACTIONS.map((a) => [a.id, a]))
interface ChargeSegment {
  action: ActionDef
  source: ActionDef
  index: number
  level: number
  offset: number
  nextOffset?: number
}

export const CHARGE_SEGMENTS_BY_ACTION = new Map<string, ChargeSegment[]>()
export const CHARGE_SEGMENT_MAP = new Map<string, ChargeSegment>()
for (const source of ACTIONS) {
  const stages = source.chargeStages
  if (!stages || stages.length < 2 || source.combatUnavailableReason) continue
  const segments = stages.map(({ level, startTick: offset }, index): ChargeSegment => {
    const nextOffset = stages[index + 1]?.startTick
    const preparation = nextOffset !== undefined
    const action = {
      ...source,
      id: `${source.id}__charge_${level}`,
      name: `${source.name.replace(/ · (?:连续至|快速至)?\d+级$/, '')} · ${level}级蓄力${preparation ? '' : '出招'}`,
      shortName: `${level}级蓄力`,
      chargeStages: undefined,
      chargeTicks: preparation ? 0 : Math.max(0, (source.chargeTicks ?? 0) - offset),
      locksForeground: preparation || source.locksForeground,
      foregroundReleaseTicks: preparation || source.foregroundReleaseTicks === undefined ? undefined
        : Math.max(0, source.foregroundReleaseTicks - offset),
      coaxialWindows: preparation ? undefined : source.coaxialWindows?.filter(([, end]) => end > offset)
        .map(([start, end]): [number, number] => [Math.max(0, start - offset), end - offset]),
      ...(preparation && { iconUrl: '', hitCount: 0, cooldownTicks: 0 }),
    }
    const segment = { action, source, index, level, offset, nextOffset }
    ACTION_MAP.set(action.id, action)
    CHARGE_SEGMENT_MAP.set(action.id, segment)
    return segment
  })
  CHARGE_SEGMENTS_BY_ACTION.set(source.id, segments)
}

export const ENEMY_MAP = new Map<string, EnemyDef>(ENEMIES.map((e) => [e.id, e]))
export const CATALYST_MAP = new Map<string, CatalystDef>(CATALYSTS.map((c) => [c.id, c]))

/** Power cost for equipping N catalysts on a single character: 1st=1, 2nd=2, 3rd=4 (gemglobalconfig.json) */
export function computeMemberCatalystPower(catalystIds?: string[]): number {
  const count = Math.min(MAX_CATALYSTS_PER_MEMBER, catalystIds?.length ?? 0)
  let sum = 0
  for (let i = 0; i < count; i++) sum += REACTOR_CATALYST_COSTS[i] ?? 4
  return sum
}

export function computeTeamCatalystPower(team: TeamMemberBuild[]): number {
  return team.reduce((acc, m) => acc + computeMemberCatalystPower(m.catalystIds), 0)
}

export const ACTIONS_BY_CHAR = new Map<string, ActionDef[]>()
for (const act of ACTIONS) {
  if (act.combatUnavailableReason || act.skillId === `${act.characterId}_dodge`) continue
  const list = ACTIONS_BY_CHAR.get(act.characterId) ?? []
  list.push(act)
  ACTIONS_BY_CHAR.set(act.characterId, list)
}

export interface ResonanceEffectSpec {
  element: ElementType
  name: string
  hits: ReadonlyArray<readonly [offsetTick: number, scale: number]>
  durationSec: number
  description: string
}

export const ZERO_DEGREE_HIT_SCALE = 0.46816
export const ZERO_DEGREE_HIT_COUNT = 5
export const SUPERCONDUCT_HIT_SCALE = 0.936315
export const SUPERCONDUCT_HIT_LIMIT = 5

/** v3.0 §3.4. Dark Star and Decay are clipped at 1 s after filling the gauge. */
export const RESONANCE_SPECS: Record<ElementType, ResonanceEffectSpec> = {
  燃烧: {
    element: '燃烧',
    name: '极温',
    hits: [[0, 3.90]], // Damage row 4542. Row 4551 splashes only other targets.
    durationSec: 0,
    description: '主目标当帧承受 390% 基础倍率，2 米内其他目标各承受 97.53% 溅射。',
  },
  凝结: {
    element: '凝结',
    name: '零度',
    hits: Array.from({ length: ZERO_DEGREE_HIT_COUNT }, (_, hit) => [5 + 3 * hit, ZERO_DEGREE_HIT_SCALE]),
    durationSec: 1.7,
    description: '0.5 秒开始，每 0.3 秒结算一段，共 5 段，基础总倍率 2.3408。',
  },
  电激: {
    element: '电激',
    name: '超导',
    hits: [[0, SUPERCONDUCT_HIT_SCALE]], // Damage row 4566, applied when a later hit discharges Overload.
    durationSec: 10,
    description: '10 秒内受到符合条件的伤害时追加电激，最多 5 次，每次倍率 0.936315。',
  },
  重力: {
    element: '重力',
    name: '暗星',
    // Damage rows 4561 (impact) and 4564 (pulse).
    hits: [[2, 1.87263], [6, 1.4044725]],
    durationSec: 1,
    description: '满槽后 1 秒截止。0.20 秒重击，0.55 秒脉冲，基础总倍率 327.71025%。',
  },
  辐射: {
    element: '辐射',
    name: '衰变',
    // Damage row 4559 repeats at 15-frame intervals within each round.
    hits: [[4, 0.936315], [7, 0.936315], [9, 0.936315]],
    durationSec: 1,
    description: '满槽后 1 秒截止。0.40、0.65、0.90 秒各跳一次，基础总倍率 280.8945%。',
  },
  纯化: {
    element: '纯化',
    name: '净化',
    hits: [[0, 1.560525], [11, 1.560525]],
    durationSec: 1.1,
    description: '无生成前摇，循环内首段及销毁时各结算一次，每段基础倍率 156.0525%。',
  },
  腐化: {
    element: '腐化',
    name: '解离',
    hits: [[2, 0.62421], [6, 0.62421], [10, 0.62421], [10, 4.36947]],
    durationSec: 1.0,
    description: '0.2、0.6、1.0 秒各结算 0.62421 倍伤害，第 1.0 秒追加 4.36947 倍终结爆炸。',
  },
}

/** v3.0 §6.4 uses strict thresholds for the first two reactor tiers. */
export function getReactorPips(energy: number): number {
  return Number(energy > 0) + Number(energy > 34) + Number(energy > 67)
}
export const TEAM_STAMINA_MAX = 100
export const TEAM_STAMINA_REGEN_PER_SEC = 10

export function createDefaultFormulaConfig(): FormulaConfig {
  return {
    // 《白银之城数据机制导论》(2026/12/06) §4.2.3: 同/异元素后台统一分摊 50%，且不吃前台与后台双方「绝技准备效率」
    offFieldUltShareRatio: 0.5,
    useEnhancedAmplitude: false,
    includeHitstopInDuration: true, // Always include DT_AttackEffect self hitstop duration by default
    initialReactorEnergy: 0,
    maxTeamCatalystPower: DEFAULT_TEAM_CATALYST_POWER,
  }
}

export function pickBestMotiveForProfession(profession: string): MotiveDef | null {
  return MOTIVES.find((m) => m.profession === profession) ?? MOTIVES[0] ?? null
}

export function createDefaultMemberBuild(slot: number, characterId: string | null): TeamMemberBuild {
  const ch = characterId ? CHARACTER_MAP.get(characterId) : null
  const motive = ch ? pickBestMotiveForProfession(ch.profession) : null

  // Compute baseline critRate from character + talents + motive to pick a non-overflowing Revelation
  let preRevCrit = 0.05
  if (ch) {
    const talentCrit = ch.talentAttributes.critRate?.reduce((total, value) => total + value, 0) ?? 0
    preRevCrit = ch.statsLv80.critRate + talentCrit
    if (motive?.refinements[0]?.passiveBonuses?.critRate) {
      preRevCrit += motive.refinements[0].passiveBonuses.critRate
    }
  }

  // Pick a role-sensible Revelation that avoids overflowing 100% critRate
  const studyLevels: [number, number, number] = [3, 3, 3]
  const revCritBonus = (r: RevelationDef): number => {
    let sum = r.passiveBonuses?.critRate ?? 0
    if (r.mainStat.key === 'critRate') sum += r.mainStat.value
    r.substats.forEach((sub, idx) => {
      if (sub.key === 'critRate') sum += sub.levels[studyLevels[idx]] ?? 0
    })
    return sum
  }

  let rev = REVELATIONS[0] ?? null
  if (preRevCrit >= 0.45) {
    // High-crit carry: pick an allDmg / amp / critDmg revelation without massive redundant critRate
    rev =
      REVELATIONS.find((r) => r.mainStat.key === 'allDmg' && revCritBonus(r) === 0) ??
      REVELATIONS.find((r) => revCritBonus(r) <= 0.15) ??
      REVELATIONS[0] ??
      null
  } else if (ch?.profession === '护卫' || ch?.profession === '救星' || ch?.profession === '证人') {
    rev =
      REVELATIONS.find((r) => r.mainStat.key === 'ultChargeEff' || r.mainStat.key === 'hpPct') ??
      REVELATIONS[0] ??
      null
  }

  return {
    slot,
    characterId,
    level: 80,
    constellation: 0,
    skillLevels: { basic: 10, skill: 10, ultimate: 10, chain: 10 },
    motiveId: motive?.id ?? null,
    motiveRefinement: 1,
    suitId: SUITS[0]?.id ?? null,
    suitPieceCount: 4,
    revelationId: rev?.id ?? null,
    revelationStudyLevels: studyLevels,
    catalystIds: [],
    enableTalents: true,
  }
}

/** Default starter team: 侦探、厄什栗、库拉蒂、红蔷薇。 */
export function createDefaultTeam(): TeamMemberBuild[] {
  const m0 = createDefaultMemberBuild(0, '1001')
  m0.catalystIds = ['21501001'] // 沥青铀 (+6% 伤害)
  const m1 = createDefaultMemberBuild(1, '1501')
  m1.catalystIds = ['21501009'] // 火山灰 (燃烧回液滴)
  const m2 = createDefaultMemberBuild(2, '1502')
  m2.catalystIds = ['21501007'] // 冷却水 (奇袭返还25%液滴)
  const m3 = createDefaultMemberBuild(3, '1504')
  m3.catalystIds = ['21501012'] // 铅 (谐振积累+24%)
  return [m0, m1, m2, m3]
}

export function getDefaultEnemy(): EnemyDef {
  return ENEMY_MAP.get('thought_exp_max') ?? ENEMIES[0]
}
