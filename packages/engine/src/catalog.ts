import characterBanners from './data/characterBanners.json'
import releaseCharacterMotives from './data/release-character-motives.json'
import newReleaseCharacters from './data/release-new-characters.json'
import actionsRaw from './data/actions.json'
import enemiesRaw from './data/enemies.json'
import metaRaw from './data/meta.json'
import guideRoster from './data/guide-v3-roster.json'
import guideExperiments from './data/guide-v3-experiments.json'
import { clamp } from './fixed'
import { applyExecutionProfile } from './executionDamage'
import { addAshleySweepVariants, annotateActionTiming, applyReleaseActionResources } from './releaseActionResources'
import { ALF_MORGANE_ENTRY, addAlfMorganeEntry, addAlfSlideVariants, alfPublicActions } from './alfActions'
import { addFirthoShortCharge } from './firthoActions'
import { addMorganeReturn } from './morganeActions'
import {
  CYNTHIA_HIGHLIGHT_CONTINUE, CYNTHIA_HIGHLIGHT_LEAP, CYNTHIA_LEAP, CYNTHIA_LEAP_CONTINUE, cynthiaLeapWindows,
} from './cynthiaLeaps'
import { CYNTHIA_CANDY_BOMB, cynthiaCandyBombVariants } from './cynthiaCandyBomb'
import { cancelActionTail } from './actionHitSelection'
import { addGratiaChargeVariants, applyPublicSkillActions } from './publicSkillActions'
import { addChampagneCounters, usesHitResourceGains } from './personalResourceGains'
import { applyActionTimingPreset } from './actionTimingProfiles'
import { getCharacterGrowth, getReleaseTalentAttributes, NORMAL_HIT_BASE_REACTOR } from './talents'
import type {
  ActionDef,
  CharacterDef,
  ElementType,
  EnemyDef,
  FormulaConfig,
  MotiveDef,
  RevelationDef,
  RotationResource,
  RotationResourceState,
  TeamMemberBuild,
} from './types'
import { characterRecords, RELEASE_ROSTER } from './roster'
import { MOTIVES, REVELATIONS, SUITS } from './equipmentCatalog'

export { RELEASE_ROSTER, ORDERED_RELEASE_ROSTER, type ReleaseCharacterInfo } from './roster'
export * from './equipmentCatalog'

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

export const RELEASE_CHARACTER_MOTIVES = releaseCharacterMotives as Record<string, {
  motiveId: string
  source: 'affinity' | 'trial'
}>
const bannersByCharacter = characterBanners as Record<string, CharacterDef['banner']>
const releaseCharacterById = new Map(RELEASE_ROSTER.map((character) => [character.id, character]))
const newReleases = newReleaseCharacters as unknown as Array<{
  characterId: string
  actions: ActionDef[]
  combos: {
    name: string; actions: string[]; condition?: string; opening?: Partial<Record<RotationResource, number>>
    usage?: 'catalog' | 'rotation'
  }[]
}>
export const RELEASE_CHARACTER_COMBOS = newReleases.map(({ characterId, combos }) => ({ characterId, combos }))
export const GUIDE_ROSTER = guideRoster as Array<{
  name: string
  hp: number
  atk: number
  defense: number
  breakBase: number
  breakMax: number
  coefficient: number
}>
const guideCharacterByName = new Map(GUIDE_ROSTER.map((entry) => [entry.name, entry]))
export const CHARACTERS = characterRecords.map((character): CharacterDef => {
  const { id } = character
  const { name, title, roleTags, rarity, profession, element, rawBase, baseCombatStats, ultMax, constellations } =
    releaseCharacterById.get(id)!
  const guideName = id === '1001' ? '女侦探' : id === '1002' ? '男侦探' : name
  const [hp, atk, def] = getCharacterGrowth({ level: 80 })
  return {
    ...character, name, title, roleTag: roleTags[0] ?? '', roleTags, rarity, banner: bannersByCharacter[id],
    profession, element, rawBase, ultMax, constellations,
    elementIconUrl: character.elementIconUrl ?? ELEMENT_ICON_MAP[element],
    professionIconUrl: character.professionIconUrl ?? PROFESSION_ICON_MAP[profession],
    ...(id === '1004' && { weaponResource: { mode: 'ammo', name: '备用弹药', max: 6, initial: 6, regenPerSec: 0,
      secondaryName: '专属弹药', secondaryMax: 6, secondaryInitial: 0, auxiliaryMax: 1 } }),
    statsLv80: { ...baseCombatStats, hp: rawBase.hp * hp, atk: rawBase.atk * atk, def: rawBase.def * def },
    talentAttributes: getReleaseTalentAttributes(id) ?? {},
    nonBreakCoefficient: Math.round(100 * guideCharacterByName.get(guideName)!.coefficient) / 10_000,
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

const ultimateCosts = new Map(CHARACTERS.map(({ id, ultMax }) => [id, ultMax]))
type ActionReference = Omit<ActionDef, 'scalesLv1To20' | 'reactorGain' | 'ultGain' | 'stunGain' | 'resonanceGain' | 'directHitTimings'>
  & { directHitTimings?: Array<Omit<NonNullable<ActionDef['directHitTimings']>[number], 'scales'>> }
const unpackedActions = (actionsRaw as unknown as ActionReference[]).map((reference) => {
  // The reference supplies action shapes and timing. Damage and gains are populated from public packets below.
  const raw: ActionDef = {
    ...reference, scalesLv1To20: Array<number>(20).fill(0), reactorGain: 0, ultGain: 0, stunGain: 0, resonanceGain: 0,
    directHitTimings: reference.directHitTimings?.map((timing) => ({ ...timing, scales: [] })),
  }
  if (raw.skillType === 'Execution') return applyExecutionProfile(raw)
  const rawHitReactor = NORMAL_HIT_BASE_REACTOR[raw.id]
  const action = {
    ...raw,
    ...(rawHitReactor !== undefined && { reactorGain: rawHitReactor }),
    ...(rawHitReactor !== undefined && {
      directHitTimings: raw.directHitTimings?.map((timing) => ({ ...timing, reactorGain: rawHitReactor })),
    }),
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
  ...(character.id === '1004' && { weaponResources: [{ track: 'primary', delta: 2 }] }),
  inputKey: 'RMB',
  comboSource: 'heuristic',
  iconUrl: '',
  sourceIds: [],
}))

function addCynthiaLeapContinuations(action: ActionDef): ActionDef[] {
  if (action.id !== CYNTHIA_LEAP && action.id !== CYNTHIA_HIGHLIGHT_LEAP) return [action]
  const highlight = action.id === CYNTHIA_HIGHLIGHT_LEAP
  const id = highlight ? CYNTHIA_HIGHLIGHT_CONTINUE : CYNTHIA_LEAP_CONTINUE
  const durationTicks = cynthiaLeapWindows[id].preferred
  return [action, {
    ...cancelActionTail(action, durationTicks), id,
    name: highlight ? '高亮跃击 · 续接' : '跃击 · 续接',
    shortName: highlight ? '高亮续接' : '跃击续接',
    durationTicks, baseValidHitTimeSec: durationTicks / 10,
    inputGroup: 'cynthia_leap_continue',
    locksForeground: true,
    switchTimingEstimated: false,
    coaxialWindows: undefined,
    foregroundReleaseTicks: undefined,
    foregroundSwitchLockTicks: undefined,
  }]
}

const detachDodges: ActionDef[] = parryActions.map((action) => ({
  ...action,
  id: `${action.characterId}_dodge`, skillId: `${action.characterId}_dodge`,
  name: '闪避', shortName: '闪避', skillType: 'Dodge', inputKey: 'Shift',
  durationTicks: 4, staminaCost: 20, staminaThreshold: 1, weaponResources: undefined,
}))

export const SWITCH_CHARACTER_ACTION_ID = 'manual_switch'

export const OLD_ASHLEY_PURSUIT_STEP = '1501_15014202_BasicAttack'
const legacyAshleyPursuit = unpackedActions.find(({ id }) => id === OLD_ASHLEY_PURSUIT_STEP)!

export const ACTIONS = [...addAlfSlideVariants(addAshleySweepVariants(applyPublicSkillActions(alfPublicActions(unpackedActions))
  .filter(({ id }) => id !== OLD_ASHLEY_PURSUIT_STEP).map(applyReleaseActionResources))),
  ...newReleases.flatMap(({ actions }) => actions.map(applyReleaseActionResources)), ...parryActions, ...detachDodges]
  .flatMap(addGratiaChargeVariants).map(annotateActionTiming).map(applyActionTimingPreset).flatMap(addCynthiaLeapContinuations)
  .flatMap(addFirthoShortCharge).flatMap(addAlfMorganeEntry).flatMap(addMorganeReturn)
  .map((action) => usesHitResourceGains(action.id) && action.weaponResources
    ? { ...action, weaponResources: action.weaponResources.filter(({ delta }) => !(delta && delta > 0)) }
    : action)
  .flatMap(addChampagneCounters)

export function isPerfectDodgeAction(action: ActionDef): boolean {
  return action.inputKey.startsWith('极限闪避后') || action.id.endsWith('_perfect_dodge')
}

export function canAutoScheduleAction(action: ActionDef): boolean {
  // Cordelia's dash attack can be performed without an incoming enemy attack.
  return action.durationSource !== 'placeholder' && !action.combatUnavailableReason && !action.requiresEnemyAttack &&
    action.id !== SWITCH_CHARACTER_ACTION_ID && action.id !== ALF_MORGANE_ENTRY &&
    action.skillType !== 'Parry' && (!action.inputKey.startsWith('Shift') || action.id === '1011_10111001_BasicAttack')
}

export const ENEMIES = enemiesRaw as unknown as EnemyDef[]
export interface DataMeta {
  gameVersion: string
  guideRevision: string
  syncedAt: string
  sources: string[]
}

export const DATA_META = metaRaw as DataMeta
export const GUIDE_EXPERIMENT_ROOMS = guideExperiments

export const CHARACTER_MAP = new Map<string, CharacterDef>(CHARACTERS.map((c) => [c.id, c]))
export const ACTION_MAP = new Map<string, ActionDef>(ACTIONS.map((a) => [a.id, a]))
const candyBomb = ACTION_MAP.get(CYNTHIA_CANDY_BOMB)
if (candyBomb) {
  for (const variant of cynthiaCandyBombVariants(candyBomb)) ACTION_MAP.set(variant.id, variant)
}
// A manual input shared by all party slots, kept out of the character and search action lists.
ACTION_MAP.set(SWITCH_CHARACTER_ACTION_ID, {
  ...parryActions[0], id: SWITCH_CHARACTER_ACTION_ID, skillId: SWITCH_CHARACTER_ACTION_ID, characterId: '',
  name: '切人', shortName: '切人', inputKey: '切人', skillType: 'AssistantAttack',
  durationTicks: 0, durationSource: 'unpacked_clock', weaponResources: undefined,
})
// Accept the obsolete ID in saved plans. Timing normalization drops the duplicate input.
ACTION_MAP.set(OLD_ASHLEY_PURSUIT_STEP, { ...legacyAshleyPursuit, combatUnavailableReason: '追击由淬火战技自动触发' })

const inputReleaseVariants = new Map<string, Map<number, string>>()
const explicitReleaseVariants = new Map<string, Map<number, string>>()
const cynthiaRoll = '1505_15051041_BasicAttack'

function registerReleaseVariant(source: ActionDef, ticks: number, label: string): ActionDef {
  const variant: ActionDef = {
    ...(source.id === cynthiaRoll ? source : cancelActionTail(source, ticks)),
    id: `${source.id}__release_${ticks}`,
    name: `${source.name} · ${label}`,
    shortName: `${source.shortName}·${label}`,
    durationTicks: ticks,
    durationSource: 'unpacked_clock',
    baseValidHitTimeSec: ticks / 10,
    locksForeground: true,
    coaxialWindows: undefined,
    foregroundReleaseTicks: undefined,
  }
  ACTION_MAP.set(variant.id, variant)
  return variant
}

for (const action of [...ACTIONS]) {
  if (action.followUpWindows) {
    action.followUpWindows = { ...action.followUpWindows }
    for (const [sourceId, window] of Object.entries(action.followUpWindows)) {
      const source = ACTION_MAP.get(sourceId)
      if (!source) continue
      const variants = new Map<number, string>()
      inputReleaseVariants.set(`${action.id}/${sourceId}`, variants)
      for (let tick = window.start; tick < Math.min(window.end, source.durationTicks); tick++) {
        const variant = registerReleaseVariant(source, tick, '速接')
        action.followUpWindows[variant.id] = { start: tick, end: tick + 1, preferred: tick }
        variants.set(tick, variant.id)
        if (source.id === '1502_15021051_BasicAttack' && tick === window.preferred) {
          variant.inputGroup = variant.id
          ACTIONS.push(variant)
        }
      }
    }
  }
  if (action.id === cynthiaRoll || action.gunaPracticeWindow) {
    const window = action.gunaPracticeWindow
    const start = Math.max(1, window?.startTick ?? 1, (action.chargeTicks ?? 0) + 1)
    const end = Math.min(action.durationTicks, window?.endTick ?? Infinity)
    const variants = new Map<number, string>()
    for (let tick = start; tick < end; tick++) {
      variants.set(tick, registerReleaseVariant(action, tick, window ? '转实践' : '提前松开').id)
    }
    explicitReleaseVariants.set(action.id, variants)
  }
}

export function getInputReleaseActionId(previousActionId: string, nextActionId: string, offset: number) {
  return inputReleaseVariants.get(`${nextActionId}/${previousActionId}`)?.get(offset)
}

export function getExplicitReleaseActionId(actionId: string, offset: number) {
  return explicitReleaseVariants.get(actionId)?.get(offset)
}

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
    // The field opens at 0.20 s and pulses again 0.35 s and 0.85 s after opening.
    hits: [[2, 1.87263], [6, 1.4044725], [11, 1.4044725]],
    durationSec: 1.05,
    description: '满槽后约 0.20 秒首爆，约 0.55、1.05 秒各脉冲一次，共三段，合计 468.16%。',
  },
  辐射: {
    element: '辐射',
    name: '衰变',
    // Damage row 4559 repeats every 15 frames from the first hit at 0.40 s.
    hits: [4, 7, 9, 12, 14].map((tick) => [tick, 0.936315]),
    durationSec: 1.4,
    description: '满槽后 0.40 秒起，每 0.25 秒结算一次，共 5 跳，每跳 93.63%，合计 468.15%。',
  },
  纯化: {
    element: '纯化',
    name: '净化',
    hits: [[1, 1.560525], [11, 1.560525]],
    durationSec: 1.1,
    description: '满槽后第 0.1 秒和第 1.1 秒各结算一次，每段基础倍率 156.0525%。',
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
  return ENEMY_MAP.get('thought_exp_max_neutral') ?? ENEMIES[0]
}
