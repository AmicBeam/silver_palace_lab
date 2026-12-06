import charactersRaw from './data/characters.json'
import motivesRaw from './data/motives.json'
import suitsRaw from './data/suits.json'
import revelationsRaw from './data/revelations.json'
import revelationAffixesRaw from './data/revelation-affixes.json'
import actionsRaw from './data/actions.json'
import enemiesRaw from './data/enemies.json'
import catalystsRaw from './data/catalysts.json'
import metaRaw from './data/meta.json'
import type {
  ActionDef,
  CatalystDef,
  CharacterDef,
  ElementType,
  EnemyDef,
  FormulaConfig,
  MotiveDef,
  RevelationDef,
  RevelationAffixDef,
  SuitDef,
  TeamMemberBuild,
} from './types'

export const ELEMENTS: ElementType[] = ['燃烧', '凝结', '电激', '重力', '辐射', '纯化', '腐化']

export const ELEMENT_ICON_MAP: Record<ElementType, string> = {
  燃烧: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterElement/icon_character_element_fire.png',
  凝结: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterElement/icon_character_element_ice.png',
  电激: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterElement/icon_character_element_thunder.png',
  重力: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterElement/icon_character_element_gravity.png',
  辐射: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterElement/icon_character_element_radiation.png',
  纯化: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterElement/icon_character_element_burst.png',
  腐化: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterElement/icon_character_element_radiation.png',
}

export const PROFESSION_ICON_MAP: Record<string, string> = {
  护卫: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterType/icon_character_charactertype_01.png',
  救星: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterType/icon_character_charactertype_02.png',
  亡者: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterType/icon_character_charactertype_03.png',
  凶手: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterType/icon_character_charactertype_04.png',
  英雄: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterType/icon_character_charactertype_05.png',
  证人: 'https://sp-cbt2.csxylic.com/icons/Character/CharacterType/icon_character_charactertype_06.png',
}

export const CHARACTERS = charactersRaw as unknown as CharacterDef[]

export function getTalentLevel(member: TeamMemberBuild, key: string, maxLevel: number): number {
  const level = member.talentLevels?.[key]
  return typeof level === 'number' && Number.isFinite(level)
    ? Math.max(0, Math.min(maxLevel, Math.trunc(level)))
    : member.enableTalents ? maxLevel : 0
}

export const MOTIVES = motivesRaw as unknown as MotiveDef[]
export const SUITS = suitsRaw as unknown as SuitDef[]
export const REVELATIONS = revelationsRaw as unknown as RevelationDef[]
export const REVELATION_AFFIXES = revelationAffixesRaw as unknown as RevelationAffixDef[]
const unpackedActions = (actionsRaw as unknown as ActionDef[]).map((action) => {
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
export const ACTIONS = [...unpackedActions, ...parryActions]

export function canAutoScheduleAction(action: ActionDef): boolean {
  return !action.combatUnavailableReason && !action.requiresEnemyAttack &&
    action.skillType !== 'Parry' && !action.inputKey.startsWith('Shift')
}

export const ENEMIES = enemiesRaw as unknown as EnemyDef[]
export const CATALYSTS = catalystsRaw as unknown as CatalystDef[]
export const REACTOR_CATALYST_COSTS = [1, 2, 4] as const
export const MAX_CATALYSTS_PER_MEMBER = 3
export const DEFAULT_TEAM_CATALYST_POWER = 14
export const MAX_TEAM_CATALYST_POWER = 4 * REACTOR_CATALYST_COSTS.reduce((total, cost) => total + cost, 0)

export function getTeamCatalystPowerLimit(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_TEAM_CATALYST_POWER, Math.max(0, Math.round(value)))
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

export const CHARACTER_MAP = new Map<string, CharacterDef>(CHARACTERS.map((c) => [c.id, c]))
export const MOTIVE_MAP = new Map<string, MotiveDef>(MOTIVES.map((m) => [m.id, m]))
export const SUIT_MAP = new Map<string, SuitDef>(SUITS.map((s) => [s.id, s]))
export const REVELATION_MAP = new Map<string, RevelationDef>(REVELATIONS.map((r) => [r.id, r]))
export const REVELATION_AFFIX_MAP = new Map(REVELATION_AFFIXES.map((affix) => [affix.id, affix]))

export function getRevelationAffix(member: TeamMemberBuild): RevelationAffixDef | undefined {
  if (!member.revelationId || !REVELATION_MAP.has(member.revelationId) || !member.revelationAffixId) return
  const affix = REVELATION_AFFIX_MAP.get(member.revelationAffixId)
  return affix && (!affix.characterId || affix.characterId === member.characterId) ? affix : undefined
}
export const ACTION_MAP = new Map<string, ActionDef>(ACTIONS.map((a) => [a.id, a]))
// Older saved rotations used a separate ID for the same finisher at quench expiry.
ACTION_MAP.set('1501_15013003_Ultimate', ACTION_MAP.get('1501_15013002_Ultimate')!)
ACTION_MAP.set('1503_15032001_SelfSkill', ACTION_MAP.get('1503_15034011_SelfSkill')!)
ACTION_MAP.set('1503_15032002_SelfSkill', ACTION_MAP.get('1503_15034021_SelfSkill')!)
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
  if (act.combatUnavailableReason) continue
  const list = ACTIONS_BY_CHAR.get(act.characterId) ?? []
  list.push(act)
  ACTIONS_BY_CHAR.set(act.characterId, list)
}

export interface ResonanceEffectSpec {
  element: ElementType
  name: string
  hits: ReadonlyArray<readonly [offsetTick: number, scale: number]>
  durationSec: number
  supportsOverflowBonus: boolean
  description: string
}

export const ZERO_DEGREE_HIT_SCALE = 0.46816
export const ZERO_DEGREE_HIT_COUNT = 5
export const SUPERCONDUCT_HIT_SCALE = 0.936315
export const SUPERCONDUCT_HIT_LIMIT = 5

/** DT_DamageInfo 10121–10128 and 《白银之城数据机制导论》§2.3. */
export const RESONANCE_SPECS: Record<ElementType, ResonanceEffectSpec> = {
  燃烧: {
    element: '燃烧',
    name: '极温',
    hits: [[0, 3.9]], // The guide's single-target value, pending confirmation of the native blast rules.
    durationSec: 0,
    supportsOverflowBonus: false,
    description: '瞬发爆炸主爆 3.90（溅射 1.95 忽略自身）；余量不折算。',
  },
  凝结: {
    element: '凝结',
    name: '零度',
    hits: Array.from({ length: ZERO_DEGREE_HIT_COUNT }, (_, hit) => [5 + 3 * hit, ZERO_DEGREE_HIT_SCALE]),
    durationSec: 1.7,
    supportsOverflowBonus: false,
    description: '减速 + 5 次穿透合计 2.3408（约 1.7s 跳完）。',
  },
  电激: {
    element: '电激',
    name: '超导',
    hits: [[1, SUPERCONDUCT_HIT_SCALE]], // Summoned_Trap_LightningDebuff_Damage strikes after its 0.1 s Loop.
    durationSec: 5.0,
    supportsOverflowBonus: false,
    description: '过载期间后续攻击命中时追加电激，最多 5 次，每次倍率 0.936315。',
  },
  重力: {
    element: '重力',
    name: '暗星',
    hits: [[0, 1.87263 + 1.4044725 * 5]], // Keep the existing aggregate until the active wave count and scales are verified.
    durationSec: 6.55,
    supportsOverflowBonus: true,
    description: '引力波召唤物，每溢出 200 点谐振值 +1% 伤害。当前按总伤估算。',
  },
  辐射: {
    element: '辐射',
    name: '衰变',
    hits: [[0, 0.936315 * 10]], // Keep the existing aggregate until the active pulse count and scale are verified.
    durationSec: 6.5,
    supportsOverflowBonus: true,
    description: '高频辐射场，每溢出 200 点谐振值 +1% 伤害。当前按总伤估算。',
  },
  纯化: {
    element: '纯化',
    name: '净化',
    hits: [[0, 1.560525], [0, 1.560525]], // The native second-trap scheduling is not in the export.
    durationSec: 2.0,
    supportsOverflowBonus: true,
    description: '两段冲击各 1.560525，每溢出 200 点谐振值 +1% 伤害。两段间隔待核对。',
  },
  腐化: {
    element: '腐化',
    name: '解离',
    hits: [[2, 0.62421], [6, 0.62421], [10, 0.62421], [14, 4.36947]],
    durationSec: 1.4,
    supportsOverflowBonus: false,
    description: '3 跳侵蚀 + 收尾核爆合计 6.2421。',
  },
}

/** Phase Transition (相变): >= 3 distinct elements => +42.7% Stage-3 Final DMG */
export const PHASE_TRANSITION_FINAL_DMG = 0.427
export const REACTOR_MAX = 200
export const REACTOR_PIP_COST = 66.6667
export const TEAM_STAMINA_MAX = 100
export const TEAM_STAMINA_REGEN_PER_SEC = 10

export function createDefaultFormulaConfig(): FormulaConfig {
  return {
    // 《白银之城数据机制导论》(2026/12/06) §4.2.3: 同/异元素后台统一分摊 50%，且不吃前台与后台双方「绝技准备效率」
    offFieldUltShareRatio: 0.5,
    useEnhancedAmplitude: false,
    includeHitstopInDuration: true, // Always include DT_AttackEffect self hitstop duration by default
    initialReactorEnergy: 0, // Battle starts with 0/200 reactor energy (builds up via hits)
    maxTeamCatalystPower: DEFAULT_TEAM_CATALYST_POWER,
    durationOverrides: {},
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

/** Default starter 4-char team: 侦探(重力) + 厄什栗(燃烧) + 库拉蒂(凝结) + 红蔷薇(燃烧) -> triggers 3-element 相变! */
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
