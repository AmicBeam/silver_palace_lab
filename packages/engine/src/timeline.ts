import { cancelActionTail } from './actionHitSelection'
import { FIRTHO_SHORT_CHARGE, FIRTHO_SHORT_RELEASE_TICKS, isFirthoHeldSkill } from './firthoActions'
import { MORGANE_RETURN, MORGANE_ULTIMATE } from './morganeActions'
import {
  CYNTHIA_GROUND_ENHANCED, CYNTHIA_LEAP, CYNTHIA_LEAP_CONTINUE, isCynthiaAirborneLeap, isCynthiaContinuation, isCynthiaLeap,
} from './cynthiaLeaps'
import { createCharacterTalentEffects } from './characterTalentEffects'
import { createCatalystEffects } from './catalystEffects'
import { createReleaseEquipmentEffects } from './releaseEquipmentEffects'
import { getBaseSkillLevel } from './talents'
import { compileChargeSteps } from './chargeStages'
import {
  ACTIONS_BY_CHAR,
  ACTION_MAP,
  CHARGE_SEGMENT_MAP,
  CHARACTER_MAP,
  ELEMENTS,
  REVELATION_MAP,
  REACTOR_MAX,
  RESONANCE_SPECS,
  SUPERCONDUCT_HIT_LIMIT,
  SWITCH_CHARACTER_ACTION_ID,
  TEAM_STAMINA_MAX,
  TEAM_STAMINA_REGEN_PER_SEC,
  ZERO_DEGREE_HIT_SCALE,
  createOpeningReactorEnergy,
  getReactorPips,
  isPerfectDodgeAction,
  requiresChainSkillOnSwitch,
  getInputReleaseActionId,
} from './catalog'
import {
  absorbedResonancePoints, calculateHitDamage, calculateResonanceHit, getResonanceResistanceMultiplier,
  getRollProbability, resonanceHits,
} from './damage'
import type { HitDamageInput } from './damage'
import { resolveHitFlat, resolveHitSource } from './executionDamage'
import { ALF_MORGANE_ENTRY, ALF_SLIDE, ALF_SLIDE_SWITCH, alfSlideSwitchWarning, canStartAlfSlideSwitch } from './alfActions'
import { getRevelationResearchSkillBonus } from './revelationResearch'
import { consumeResonanceSnapshot, type ResonanceContribution } from './resonanceSnapshot'
import { RATE_BASE, clamp, trunc4 } from './fixed'
import { createMotiveBuffTracker } from './motiveBuffs'
import { createReleaseAffixEffects } from './releaseAffixEffects'
import { ashleyQuenchHit, cordeliaTalentHit, cynthiaFinisherSweetnessHit, cynthiaRollSugarChanges, cynthiaRollSweetnessHit,
  firthoVitality, grimmWarmupHit, gratiaShields, gunaFireflyHit, rexLightningHit, rosyFlowerHit } from './releaseActionResources'
import { createConstellationEffects } from './constellationEffects'
import { applyStatBonus, computeTeamStats, createZeroElemMap } from './stats'
import type { ComputedMemberStats } from './stats'
import {
  addPursuit, addStunGain, estimateActionStunGain, getHitResonanceGain, getResonanceEfficiencyMultiplier,
  getStunRemainingTicks, getStunWindowGauge, getTargetResonanceRate,
} from './stun'
import { getFiniteEnemyHp } from './enemyKill'
import { advanceWeaponResource, createWeaponResources, weaponResourceWarning } from './weaponResources'
import { isChampagneCounter, personalResourceGains } from './personalResourceGains'
import { actionForBattle, CORDELIA_RIDE, CORDELIA_STAMINA_PER_TICK, hasVariableResourceTiming, isCynthiaRoll } from './variableActionHits'
import { getContinuationReadyTicks } from './actionTimingProfiles'
import {
  appendVisualStep, buildVisualTimeline, calculationTickFromVisual, getChargeDurationTicks, getEffectiveDurationTicks,
  alignCoaxialSwitches, getActionCardTicks, getActionFollowUpOffset, getContinuationReadyAt, getEstimatedDirectHitTimings,
  getEarliestVisualStart, getForegroundReleaseTicks, isPersistentChannel, MIN_FOREGROUND_SWITCH_GAP_TICKS, nextSwitchReadyTick,
  getActionExitTicks, getDetachDurationTicks, getInterruptDurationTicks, getStepDurationTicks, isDetachFollowUp, resolveActionTiming, switchInputReadyTick,
  usesVisualTimeline, visualTickFromCalculation,
} from './timelineTiming'
export { getChargeDurationTicks, getEffectiveDurationTicks } from './timelineTiming'
import type {
  ActionDef,
  ActionDamageCalculation,
  ActionHitTiming,
  ActiveBuffInfo,
  CursorHudState,
  DamageBreakdown,
  ElementType,
  EnemyDef,
  FormulaConfig,
  RotationResourceState,
  RotationStep,
  StatMap,
  TeamMemberBuild,
  TimelineBuffSpan,
  TimelineEventResult,
  TimelineDirectHit,
  TimelineResonanceEvent,
  TimelineResult,
  UltimateEnergyTrace,
  WeaponResourceChange,
} from './types'

export const FOREGROUND_OVERLAP = '前一动作仍占用前台，尚未到合轴窗口'
export const REPEATED_ACTION_OVERLAP = '该动作仍在结算'
const SAME_SLOT_OVERLAP = '同一角色的前一动作尚未结束'
const DETACH_FOLLOW_UP = '须在脱手点接同一角色的处决、绝技或闪避'
const INTERRUPT_FOLLOW_UP = '须在打断点接同一角色的处决、绝技或闪避'
export const EXECUTION_OVERLAP = '处决须等前台动作收招'
export const SWITCH_REQUIRES_CHAIN = '前台角色反应釜已满，切人时须先发动奇袭技'
const SWITCH_TARGET_ALREADY_ACTING = '该角色仍在场上施放动作，切回时不会触发奇袭技'
const MORGANE_ENTRY_REQUIRED = '须在摩戈绝技结束时由自动切人带入阿芙'
const MORGANE_RETURN_REQUIRED = '须在巨花存在时从后台切回摩戈'
const MORGANE_SWITCH_REQUIRES_RETURN = '巨花存在时切回摩戈，须先发动「切回引爆」'

function morganeEntryPayer(previous: TimelineEventResult | undefined, slot: number, activeSlot: number | undefined,
  inputTick: number, visual: boolean) {
  if (!previous || previous.actionId !== MORGANE_ULTIMATE || previous.warnings.length || activeSlot !== slot) return
  const end = visual ? previous.visualEndTick ?? previous.endTick : previous.endTick
  if (inputTick === end) return previous.slot
}

function overlapsForeground(
  previous: TimelineEventResult | undefined, slot: number, tick: number, displayTick?: number,
): boolean {
  if (!previous) return false
  const priorAction = ACTION_MAP.get(previous.actionId)
  const start = displayTick === undefined ? previous.startTick : previous.visualStartTick ?? previous.startTick
  const end = displayTick === undefined ? previous.endTick : previous.visualEndTick ?? previous.endTick
  const input = displayTick ?? tick
  if (input >= end) return false
  if (slot === previous.slot) return true
  const offset = input - start
  const duration = end - start
  return getForegroundReleaseTicks(priorAction, duration, offset) > offset
}

function isActionStillRunning(event: TimelineEventResult | undefined, tick: number, displayTick?: number): boolean {
  if (!event) return false
  const start = displayTick === undefined ? event.startTick : event.visualStartTick ?? event.startTick
  const end = displayTick === undefined ? event.endTick : event.visualEndTick ?? event.endTick
  const input = displayTick ?? tick
  return start <= input && input < end
}

const BUFF_LINE_COLORS = ['#2b6cb0', '#d97706', '#059669', '#9333ea', '#e11d48', '#0891b2']

function pickBuffColor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return BUFF_LINE_COLORS[h % BUFF_LINE_COLORS.length]
}

export interface RuntimeBuff {
  id: string
  name: string
  sourceSlot: number
  sourceName: string
  targetSlot: number | 'team'
  startTick: number
  endTick: number
  stackCount?: number
  sharedAcrossSources?: boolean
  hidden?: boolean
  nextPulseTick?: number
  periodicHeal?: { amount: number; stepId?: string }
  periodicWeaponResource?: { interval: number; gain: WeaponResourceChange }
  stackSources?: readonly string[]
  stackOwnerSlots?: readonly number[]
  effects: {
    statBonuses?: Record<string, number>
    atkPct?: number
    hpPct?: number
    damageDeepening?: number
    defPct?: number
    flatAtk?: number
    critRate?: number
    critDmg?: number
    basicDmg?: number
    skillDmg?: number
    stunDmgBonus?: number
    allDmg?: number
    targetDamageTakenPct?: number
    targetDamageTakenElement?: ElementType
    targetResReduction?: Partial<Record<ElementType, number>>
    ultDmg?: number
    ultChargeEff?: number
    defIgnore?: number
    allResPen?: number
    ampRate?: number
    ampMult?: number
    elemDmg?: Partial<Record<ElementType, number>>
    resonanceRateBonus?: number
    blockStunAndResonance?: boolean
    reactorGainOnHit?: number
    reactorGainOnResonance?: number
  }
  summary: string
}

export interface TimelineCarryover {
  buffs: RuntimeBuff[]
  cooldowns: NonNullable<TimelineResult['initialCooldowns']>
  quenchEnds: Array<number | undefined>
  switchReadyTick?: number
}

interface TimelineReplayOptions {
  teamStats?: ReturnType<typeof computeTeamStats>
  effectiveSkillLevel?: number
  cyclic?: boolean
  startInStun?: boolean
  carryover?: TimelineCarryover
  captureCarryover?: (state: TimelineCarryover) => void
  trackNonBreakSlots?: ReadonlySet<number>
  initialActiveSlot?: number
  initialSwitchReadyTick?: number
  initialStamina?: { value: number; resumeTick: number }
  initialResources?: RotationResourceState
  captureResources?: (start: RotationResourceState, end: RotationResourceState) => void
  inspectBoundaries?: ReadonlyArray<{ visualTick: number; capture: (state: CursorHudState) => void }>
  onUltimateEnergyChange?: (slot: number, delta: number) => void
  analyzeUltimateRequirements?: boolean
  allowExecutionOutsideStun?: (stepId: string) => boolean
  stopOnWarning?: (message: string) => boolean
}

export const ASHLEY_QUENCH_BUFF_ID = 'ashley_ult_quench'
export const ASHLEY_QUENCH_ACTION_ID = '1501_15013001_Ultimate'
export const ASHLEY_FINISHER_ID = '1501_15013002_Ultimate'
const ASHLEY_AUTO_FINISHER_COMMAND_ID = '15013003'
const ASHLEY_QUENCH_HIT_INTERVAL = 10
const FAESSY_SHIELD_DEPOT_ID = 101403
const MORGANE_FLOWER_DETONATION_ID = 1556
const morganeFlowerEffects = new Map([
  [1554, '巨花持续攻击'],
  [MORGANE_FLOWER_DETONATION_ID, '巨花引爆'],
])

function gunaPracticeWindow(event: TimelineEventResult | undefined, slot: number, tick: number,
  intervals?: TimelineResult['timeStopIntervals']) {
  if (!event || event.slot !== slot || event.warnings.length) return undefined
  const window = ACTION_MAP.get(event.actionId)?.gunaPracticeWindow
  if (!window) return undefined
  const at = (offset: number) => event.visualStartTick === undefined ? event.startTick + offset
    : calculationTickFromVisual(event.visualStartTick + offset, intervals)
  return tick >= at(window.startTick) && tick < at(window.endTick) && tick <= event.endTick ? window : undefined
}

const ashleyQuenchCountdown = ACTION_MAP.get(ASHLEY_QUENCH_ACTION_ID)?.weaponResources?.find(({ track }) => track === 'primary')
const ashleyQuenchStartOffset = ashleyQuenchCountdown?.tick ?? 0
const ashleyQuenchDuration = Math.round((ashleyQuenchCountdown?.set ?? 12) * 10)

export function getAshleyQuenchEndTick(tick: number) {
  return tick + ashleyQuenchStartOffset + ashleyQuenchDuration
}

export function getPendingAshleyFinisherTick(events: readonly TimelineEventResult[], slot: number): number | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.slot !== slot || event.warnings.length) continue
    if (event.actionId === ASHLEY_FINISHER_ID) return
    if (event.ashleyQuenchEndTick !== undefined) return event.ashleyQuenchEndTick
    if (event.actionId === ASHLEY_QUENCH_ACTION_ID) return getAshleyQuenchEndTick(event.startTick)
  }
}

function stateGateWarning(action: ActionDef, buffs: readonly (Pick<RuntimeBuff, 'id' | 'sourceSlot' | 'endTick'> & { startTick?: number })[], slot: number, tick: number) {
  const gate = action.stateGate
  if (!gate) return
  const active = buffs.some((buff) => buff.id === gate.id && buff.sourceSlot === slot && (buff.startTick ?? tick) <= tick && tick < buff.endTick)
  if (active !== gate.active) return gate.active ? `需处于${gate.name}状态` : `${gate.name}状态下改用对应动作`
}

function isCynthiaGroundLeap(action: ActionDef) {
  return action.id === CYNTHIA_LEAP || action.id === CYNTHIA_LEAP_CONTINUE || action.id === CYNTHIA_GROUND_ENHANCED
}

function overlapsSameSkill(
  previous: TimelineEventResult | undefined, action: ActionDef, slot: number, tick: number, displayTick?: number,
) {
  if (!previous || previous.slot !== slot || isCynthiaGroundLeap(action) ||
      ACTION_MAP.get(previous.actionId)?.skillId !== action.skillId) return false
  const start = displayTick === undefined ? previous.startTick : previous.visualStartTick ?? previous.startTick
  const end = displayTick === undefined ? previous.endTick : previous.visualEndTick ?? previous.endTick
  const input = displayTick ?? tick
  return start <= input && input < end &&
    getActionFollowUpOffset(action, { ...previous, startTick: start }, slot, input) === undefined
}

function lastValidActionForSlot(events: readonly TimelineEventResult[], slot: number, throughTick = Infinity,
  visualTick = Infinity, skipWeavedBasics = false) {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.actionId !== SWITCH_CHARACTER_ACTION_ID && event.slot === slot && event.startTick <= throughTick && (event.visualStartTick ?? event.startTick) <= visualTick &&
        !event.warnings.length && !(skipWeavedBasics && ACTION_MAP.get(event.actionId)?.canWeaveIntoBasic)) return event
  }
}

export function canResumeComboFrom(actionId: string): boolean {
  const action = ACTION_MAP.get(actionId)
  return Boolean(action && !isCynthiaLeap(actionId) && !isAtomicForegroundLock(action))
}

function comboPredecessor(foreground: TimelineEventResult | undefined, personal: TimelineEventResult | undefined) {
  if (!personal || (personal.slot === foreground?.slot && foreground.actionId !== SWITCH_CHARACTER_ACTION_ID) ||
      canResumeComboFrom(personal.actionId)) return personal
}

export function isComboInputInTime(action: ActionDef, previous: TimelineEventResult, tick: number, inputTick: number,
  config: FormulaConfig) {
  if (action.followUpWindows) {
    return inputTick <= (previous.visualEndTick ?? previous.endTick) && getActionFollowUpOffset(action,
      { ...previous, startTick: previous.visualStartTick ?? previous.startTick }, previous.slot, inputTick) !== undefined
  }
  return tick <= previous.endTick || inputTick === startOfContinuation(previous, action, config)
}

function continuesCombo(action: ActionDef, previous: TimelineEventResult | undefined, tick: number, inputTick: number,
  config: FormulaConfig) {
  if (!previous || previous.warnings.length) return false
  if (previous.actionId === CORDELIA_RIDE && tick < previous.endTick) return false
  if (!isComboInputInTime(action, previous, tick, inputTick, config)) return false
  if (action.followUpWindows) return true
  const prior = ACTION_MAP.get(previous.actionId)
  return Boolean((action.enforceCombo || !action.isComboStarter) && prior &&
    matchesComboPredecessor(action, prior))
}

function followUpInputWarning(action: ActionDef, foreground: TimelineEventResult | undefined,
  personal: TimelineEventResult | undefined, slot: number, tick: number, allowComboResumes = true) {
  if (foreground?.actionId === ALF_SLIDE_SWITCH) {
    const warning = alfSlideSwitchWarning(tick - (foreground.visualStartTick ?? foreground.startTick), foreground.slot === slot)
    if (warning) return warning
  }
  const groundLeap = isCynthiaGroundLeap(action)
  const groundShield = action.id === '1502_15022011_SelfSkill'
  if (foreground && foreground.slot !== slot && !foreground.warnings.length && isCynthiaContinuation(foreground.actionId)) {
    return '跃击续接须保持前台，接完后才可切人'
  }
  if ((foreground?.slot !== slot || foreground.actionId === SWITCH_CHARACTER_ACTION_ID) && personal && isCynthiaLeap(personal.actionId) &&
      isCynthiaLeap(action.id) && action.followUpWindows) {
    return '跃击切人后不能续接，须等自然落地'
  }
  const previous = groundLeap ? personal : allowComboResumes || foreground?.slot === slot
    ? comboPredecessor(foreground, personal) : undefined
  const mustContinue = previous && isCynthiaContinuation(previous.actionId)
  if (!action.followUpWindows && !groundLeap && !groundShield && !mustContinue) return
  const prior = previous && !previous.warnings.length
    ? { ...previous, startTick: previous.visualStartTick ?? previous.startTick } : undefined
  const offset = getActionFollowUpOffset(action, prior, slot, tick)
  if (prior && mustContinue && offset === undefined) {
    return '跃击续接须在动作结束时接高亮或空中强化跃击'
  }
  if (action.followUpWindows && (offset === undefined ||
      tick > (prior?.visualEndTick ?? prior?.endTick ?? -1))) {
    return action.inputBranchReason ?? '需在前置动作的接键窗口内衔接'
  }
  if (groundShield &&
      getActionFollowUpOffset(ACTION_MAP.get('1502_15022012_SelfSkill'), prior, slot, tick) !== undefined) {
    return 'A5 接键窗口内，E 触发快速流动之盾'
  }
  if (groundLeap &&
      prior?.slot === slot && isCynthiaAirborneLeap(prior.actionId) &&
      tick < (prior.visualEndTick ?? prior.endTick)) {
    return '仍在跃击中，须等自然落地。要接下一跳，请选择前一跳的续接版本'
  }
}

function matchesComboPredecessor(action: ActionDef, previous: ActionDef) {
  return action.requiredPrevSkillIds.includes(previous.skillId) || action.requiredPrevActionIds?.includes(previous.id)
}

function getActionSkillLevelIndex(action: ActionDef, build: TeamMemberBuild, effectiveSkillLevel?: number): number {
  let category: keyof TeamMemberBuild['skillLevels'] = 'basic'
  if (action.skillType === 'SelfSkill') category = 'skill'
  else if (action.skillType === 'Ultimate') category = 'ultimate'
  else if (action.skillType === 'ChainSkill') category = 'chain'
  // The release skill growth table groups execution hits with basic attacks.
  const isSkill = ['BasicAttack', 'ChargeAttack', 'Execution', 'SelfSkill', 'Ultimate', 'ChainSkill'].includes(action.skillType)
  const bonus = isSkill && build.revelationId && REVELATION_MAP.has(build.revelationId) && build.revelationResearch
    ? getRevelationResearchSkillBonus(build.revelationResearch, category) : 0
  const lv = effectiveSkillLevel ?? getBaseSkillLevel(build, category) + bonus
  return Math.max(0, Math.min(action.scalesLv1To20.length - 1, lv - 1))
}

export const RED_SHOES_BUFF_ID = 'red_shoes_stacks'

function upsertRuntimeBuff(buffs: RuntimeBuff[], buffSpans: TimelineBuffSpan[], b: RuntimeBuff) {
  const sameEffect = (entry: Pick<RuntimeBuff, 'id' | 'sourceSlot' | 'targetSlot' | 'endTick'>) =>
    entry.id === b.id && entry.endTick >= b.startTick &&
    (b.sharedAcrossSources ? entry.targetSlot === b.targetSlot : entry.sourceSlot === b.sourceSlot || b.id === RED_SHOES_BUFF_ID)
  const idx = buffs.findIndex(sameEffect)
  if (b.id === RED_SHOES_BUFF_ID) {
    const previous = buffs[idx]
    const priorOwners = previous?.endTick > b.startTick ? previous.stackOwnerSlots ?? [] : []
    const owners = [...priorOwners, ...(b.stackOwnerSlots ?? Array.from({ length: b.stackCount ?? 1 }, () => b.sourceSlot))].slice(-3)
    b = { ...b, stackCount: owners.length, stackOwnerSlots: owners, effects: { elemDmg: { 燃烧: 0.04 * owners.length } },
      summary: `${owners.length}层 · 全队燃烧伤害+${4 * owners.length}% · 50秒` }
  }
  if (idx >= 0) buffs[idx] = b
  else buffs.push(b)
  if (b.hidden) return
  const existingSpan = [...buffSpans].reverse().find(sameEffect)
  if (existingSpan?.summary === b.summary && existingSpan.sourceSlot === b.sourceSlot) {
    existingSpan.endTick = Math.max(existingSpan.endTick, b.endTick)
  } else {
    const span = {
      id: b.id, name: b.name, sourceSlot: b.sourceSlot, sourceName: b.sourceName, targetSlot: b.targetSlot,
      ...(b.sharedAcrossSources && { sharedAcrossSources: true }),
      startTick: b.startTick, endTick: b.endTick, summary: b.summary, color: pickBuffColor(`${b.id}_${b.sourceSlot}`),
    }
    if (existingSpan?.startTick === b.startTick) {
      Object.assign(existingSpan, span)
    } else {
      if (existingSpan) existingSpan.endTick = b.startTick
      buffSpans.push(span)
    }
  }
}

function triggerBuiltinBuffs(
  buffs: RuntimeBuff[],
  upsert: (buff: RuntimeBuff) => void,
  tick: number,
  slot: number,
  build: TeamMemberBuild,
  action: ActionDef,
  computed: ComputedMemberStats,
): void {
  const character = CHARACTER_MAP.get(build.characterId ?? '')
  if (!character) return
  const ultimate = action.skillType === 'Ultimate' && action.ultCost > 0
  const add = (id: string, name: string, duration: number, targetSlot: number | 'team', effects: RuntimeBuff['effects'], summary: string) => {
    upsert({
      id, name, sourceSlot: slot, sourceName: character.name, targetSlot,
      startTick: tick, endTick: tick + duration, effects, summary,
    })
  }
  if (character.id === '1501' && ultimate) {
    const atkPct = Number(computed.talentPassive?.params[0] ?? 0) / 100
    const defIgnore = build.constellation >= 6 ? 0.55 : 0
    add(ASHLEY_QUENCH_BUFF_ID, '厄什栗·淬火', getAshleyQuenchEndTick(tick) - tick, slot,
      { atkPct, defIgnore }, '淬火状态 · 12秒')
    if (build.constellation >= 5) {
      add('ashley_quench_fire', '厄什栗·本性 V', 500, 'team', { elemDmg: { 燃烧: 0.15 } }, '全队燃烧伤害+15% · 50秒')
    }
  }
  if (character.id === '1006' && ultimate && build.constellation >= 5) {
    add('lorin_ultimate_thunder', '劳伦·本性 V', 500, 'team', { elemDmg: { 电激: 0.10 } }, '全队电激伤害+10% · 50秒')
  }
  if (character.id === '1509' && action.id === '1509_15094001_heavy_SelfSkill' && build.constellation >= 5) {
    add('tinsley_heavy_silver', '汀思黎·本性 V', 500, 'team', { elemDmg: { 纯化: 0.15 } }, '全队纯化伤害+15% · 50秒')
  }
  if (action.id === '1501_15014201_SelfSkill') {
    const ticks = Math.ceil(1020 / (12 * (build.constellation >= 1 ? 1.92 : 1)))
    add('ashley_flare_cooling', '烈焰灰烟', ticks, slot, {}, '烈焰灰烟回复中')
  }
  if (character.id === '1016' && ultimate) {
    add('guna_ultimate_deepening', '古科·绝技', 500, 'team', { damageDeepening: 0.08 }, '全队伤害加深+8% · 50秒')
  }
  if (character.id === '1502' && ultimate) {
    add('gratia_ultimate_deepening', '库拉蒂·绝技', 500, 'team', { damageDeepening: 0.08 }, '全队伤害加深+8% · 50秒')
  }
  if (character.id === '1504' && ultimate) {
    const { atk } = buildRuntimeStats(computed.stats, buffs, slot, tick).stats
    const critDmg = 0.4 + Math.min(20, Math.floor(atk / 100)) / 100
    add('rosy_ultimate_crit', '红蔷薇·绝技', 500, 'team', { critDmg }, `全队暴击伤害+${Math.round(critDmg * 100)}% · 50秒`)
  }
  if (character.id === '1504' && action.skillId === '15044002') {
    add('rosy_floral_rhythm', '深红烂漫', 500, 'team', { damageDeepening: 0.20 }, '全队伤害加深+20% · 50秒')
  }
  if (character.id === '1007' && ultimate) {
    add('argos_drunk', '醉意', 100, slot, {}, '可使用醉意派生 · 10秒')
  }
  if (action.id === '1005_10053002_SelfSkill') {
    add('grimm_follow_up', '爆炸新闻派生窗口', 100, slot, {}, '可使用持续追踪 · 10秒')
  }
}

interface CatalystRuntimeMods {
  resonanceRateBonus: number
  blockStunAndResonance: boolean
  reactorGainOnHit: number
  reactorGainOnResonance: number
}

function actionDamageCalculation(input: HitDamageInput, breakdown: DamageBreakdown, buffs: ActiveBuffInfo[]): ActionDamageCalculation {
  return {
    stats: input.stats,
    buffs,
    breakdown,
    baseScale: input.baseScale,
    flatSkillDamage: input.flatSkillDamage ?? 0,
    targetDamageTakenPct: input.targetDamageTakenPct ?? 0,
  }
}

function buildRuntimeStats(base: StatMap, buffs: RuntimeBuff[], slot: number, tick: number, resonanceElement?: ElementType,
  includeEndingQuench = false): {
  stats: StatMap
  activeInfos: ActiveBuffInfo[]
  resonanceBuffs: ActiveBuffInfo[]
  catalystMods: CatalystRuntimeMods
  targetDamageTakenPct: number
} {
  const s: StatMap = {
    ...base,
    elemDmg: { ...base.elemDmg },
    ...(base.elementDamageDeepening && { elementDamageDeepening: { ...base.elementDamageDeepening } }),
    resPen: { ...base.resPen },
  }
  const activeInfos: ActiveBuffInfo[] = []
  const resonanceBuffs: ActiveBuffInfo[] = []
  let targetDamageTakenPct = 0
  const catalystMods: CatalystRuntimeMods = {
    resonanceRateBonus: 0,
    blockStunAndResonance: false,
    reactorGainOnHit: 0,
    reactorGainOnResonance: 0,
  }
  for (const b of buffs) {
    const quenchFinalHit = includeEndingQuench && b.id === ASHLEY_QUENCH_BUFF_ID && b.sourceSlot === slot && tick === b.endTick
    if (tick < b.startTick || (tick >= b.endTick && !quenchFinalHit)) continue
    if (b.targetSlot !== 'team' && b.targetSlot !== slot) continue
    const info = {
      id: b.id,
      name: b.name,
      sourceSlot: b.sourceSlot,
      sourceName: b.sourceName,
      endTick: b.endTick,
      summary: b.summary,
    }
    if (!b.hidden) activeInfos.push(info)
    const { effects } = b
    if (resonanceElement && (effects.atkPct || effects.flatAtk || effects.allDmg || effects.damageDeepening || effects.allResPen ||
      effects.ampRate || effects.ampMult || effects.elemDmg?.[resonanceElement] || effects.targetDamageTakenPct || effects.statBonuses)) {
      resonanceBuffs.push(info)
    }
    for (const [key, value] of Object.entries(effects.statBonuses ?? {})) applyStatBonus(s, key, value, resonanceElement ?? '纯化')
    if (b.effects.atkPct) s.atkPct += b.effects.atkPct
    if (b.effects.hpPct) s.hpPct += b.effects.hpPct
    if (b.effects.damageDeepening) s.damageDeepening = (s.damageDeepening ?? 0) + b.effects.damageDeepening
    if (b.effects.defPct) s.defPct += b.effects.defPct
    if (b.effects.flatAtk) s.flatAtk += b.effects.flatAtk
    if (b.effects.critRate) s.critRate += b.effects.critRate
    if (b.effects.critDmg) s.critDmg += b.effects.critDmg
    if (b.effects.basicDmg) s.basicDmg += b.effects.basicDmg
    if (b.effects.skillDmg) s.skillDmg += b.effects.skillDmg
    if (b.effects.stunDmgBonus) s.stunDmgBonus += b.effects.stunDmgBonus
    if (b.effects.allDmg) s.allDmg += b.effects.allDmg
    if (!effects.targetDamageTakenElement || effects.targetDamageTakenElement === resonanceElement) {
      targetDamageTakenPct += effects.targetDamageTakenPct ?? 0
    }
    if (b.effects.ultDmg) s.ultDmg += b.effects.ultDmg
    if (b.effects.ultChargeEff) s.ultChargeEff += b.effects.ultChargeEff
    if (b.effects.defIgnore) s.defIgnore += b.effects.defIgnore
    if (b.effects.allResPen) {
      for (const el of ELEMENTS) s.resPen[el] = (s.resPen[el] ?? 0) + b.effects.allResPen
    }
    if (b.effects.ampRate) s.ampRate += b.effects.ampRate
    if (b.effects.ampMult) s.ampMult += b.effects.ampMult
    if (b.effects.elemDmg) {
      for (const [el, val] of Object.entries(b.effects.elemDmg)) {
        if (val) s.elemDmg[el as ElementType] += val
      }
    }
    if (b.effects.resonanceRateBonus) catalystMods.resonanceRateBonus += b.effects.resonanceRateBonus
    if (b.effects.blockStunAndResonance) catalystMods.blockStunAndResonance = true
    if (b.effects.reactorGainOnHit) catalystMods.reactorGainOnHit += b.effects.reactorGainOnHit
    if (b.effects.reactorGainOnResonance) catalystMods.reactorGainOnResonance += b.effects.reactorGainOnResonance
  }
  const extraAtk = trunc4(s.baseAtk * s.atkPct + s.flatAtk)
  s.atk = trunc4(s.baseAtk + extraAtk)
  if (s.hpPct !== base.hpPct || s.flatHp !== base.flatHp) s.hp = trunc4(s.baseHp + trunc4(s.baseHp * s.hpPct + s.flatHp))
  if (s.defPct !== base.defPct || s.flatDef !== base.flatDef) s.def = trunc4(s.baseDef + trunc4(s.baseDef * s.defPct + s.flatDef))
  return { stats: s, activeInfos, resonanceBuffs, catalystMods, targetDamageTakenPct }
}

/**
 * 0.1s discrete-event timeline simulator for Silver Palace (4-char standard / 假想实验).
 * - Actions use battle-timer seconds. Opening cinematics are displayed without adding to this clock.
 * - Produces full CursorHudState snapshots so the central top HUD updates live with the cursor!
 */
export function simulateTimeline(
  team: TeamMemberBuild[],
  steps: RotationStep[],
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  minimumEndTick = 0,
  previewWeaponResources = false,
  replay?: TimelineReplayOptions,
): TimelineResult {
  const clockActions = new Set(steps.filter(({ actionId, timeBasis }) => {
    const action = ACTION_MAP.get(actionId)
    return (timeBasis === 'display' && action?.skillType === 'Execution') ||
      ((timeBasis === 'display' || timeBasis === 'visual') && action?.slowChargeRate !== undefined)
  }).map(({ id }) => id))
  if (!clockActions.size) {
    return simulateTimelinePass(team, steps, enemy, formulaConfig, minimumEndTick, previewWeaponResources, replay)
  }

  // An input that could not start never changes the clock. Rebuild it before committing callbacks.
  const rejected = new Set<string>()
  for (;;) {
    const callbacks: Array<() => void> = []
    const result = simulateTimelinePass(team, steps, enemy, formulaConfig, minimumEndTick, previewWeaponResources, {
      ...replay,
      captureCarryover: replay?.captureCarryover && ((state) => {
        callbacks.push(() => replay.captureCarryover!(state))
      }),
      captureResources: replay?.captureResources && ((start, end) => {
        callbacks.push(() => replay.captureResources!(start, end))
      }),
      inspectBoundaries: replay?.inspectBoundaries?.map(({ visualTick, capture }) => ({
        visualTick, capture: (state) => callbacks.push(() => capture(state)),
      })),
      onUltimateEnergyChange: replay?.onUltimateEnergyChange && ((slot, delta) => {
        callbacks.push(() => replay.onUltimateEnergyChange!(slot, delta))
      }),
    }, rejected)
    const refused = result.warnings.find(({ stepId }) => stepId && clockActions.has(stepId) && !rejected.has(stepId))?.stepId
    if (!refused) {
      callbacks.forEach((apply) => apply())
      return result
    }
    rejected.add(refused)
  }
}

function simulateTimelinePass(
  team: TeamMemberBuild[],
  steps: RotationStep[],
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  minimumEndTick: number,
  previewWeaponResources: boolean,
  replay?: TimelineReplayOptions,
  rejectedClockActions?: ReadonlySet<string>,
): TimelineResult {
  const { members, distinctElements } = replay?.teamStats ?? computeTeamStats(team, enemy)
  const { steps: sortedSteps, errors: chargeErrors } = compileChargeSteps(
    resolveActionTiming([...steps].sort((a, b) => a.startTick - b.startTick)))
  let lockedForegroundUntil = 0
  const visualTimeline = usesVisualTimeline(steps) ? buildVisualTimeline(sortedSteps, formulaConfig, undefined, rejectedClockActions) : undefined
  const calculationTick = (tick: number) => calculationTickFromVisual(tick, visualTimeline?.intervals)

  const slotUlt = [0, 0, 0, 0]
  const slotUltMax = [100, 100, 100, 100]
  const slotReactor = createOpeningReactorEnergy(team, formulaConfig, replay?.initialResources)
  const modeMultiplier = formulaConfig.offensiveAssist ? 0.96 : 1
  const weapon = createWeaponResources(team, formulaConfig.initialRotationResources, replay?.initialResources,
    (slot, track, tick, before, after) => {
      if (track === 'primary' && after < before) talentEffects.onPressureSpent(slot, tick)
      if (track === 'primary' && after > before) constellationEffects.onPrimaryGain(slot, tick, after - before)
      if (track === 'secondary' && before < after && after === weapon.maxima.secondary[slot]) {
        talentEffects.onSecondaryResourceFull(slot, tick)
        const gain = affixEffects.depotFullReactorGain(slot, FAESSY_SHIELD_DEPOT_ID)
        if (gain) grantReactorEnergy(slot, gain)
      }
    },
  )
  const ashleyQuenchEndTicks = [...(replay?.carryover?.quenchEnds ?? [])]
  const ashleyQuenchSchedules: Array<((throughTick: number) => void) | undefined> = []
  const slotCooldowns: Array<Record<string, number>> = Array.from({ length: 4 }, (_, slot) =>
    ({ ...replay?.carryover?.cooldowns[slot] }))

  const teamElementSet = new Set<ElementType>(distinctElements)
  for (const m of team) {
    const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
    if (ch && m.slot >= 0 && m.slot < 4) {
      slotUltMax[m.slot] = ch.ultMax
      // 假想实验开局全队 4 人满绝技能量
      const initial = replay?.initialResources?.[m.slot]?.ultimate ?? formulaConfig.initialRotationResources?.[ch.id]?.ultimate
      slotUlt[m.slot] = initial !== undefined && Number.isFinite(initial)
        ? clamp(initial, 0, ch.ultMax) : enemy.initialFullUlt ? ch.ultMax : 0
    }
  }
  const readResources = () => slotUlt.map((ultimate, slot) => ({
    ultimate, reactor: slotReactor[slot],
    primary: weapon.values.primary[slot], secondary: weapon.values.secondary[slot], auxiliary: weapon.values.auxiliary[slot], reserve: weapon.values.reserve[slot],
  }))
  const openingResources = replay?.captureResources && readResources()
  const ultimateEnergyTraces: Record<number, UltimateEnergyTrace> | undefined = replay?.analyzeUltimateRequirements
    ? Object.fromEntries([...members].map(([slot, { stats }]) => [slot, {
        opening: slotUlt[slot], capacity: slotUltMax[slot], currentEfficiency: stats.ultChargeEff, changes: [],
      }]))
    : undefined
  const changeUltimateEnergy = (slot: number, delta: number, scalable?: { gain: number; efficiency: number }) => {
    replay?.onUltimateEnergyChange?.(slot, delta)
    const trace = ultimateEnergyTraces?.[slot]
    if (trace) {
      if (delta < 0) trace.changes.push({ cost: -delta })
      else if (scalable) trace.changes.push({ gain: scalable.gain, efficiencyBonus: scalable.efficiency - trace.currentEfficiency })
      else if (delta > 0) trace.changes.push({ gain: delta })
    }
    slotUlt[slot] = clamp(slotUlt[slot] + delta, 0, slotUltMax[slot])
  }

  let teamStamina = replay?.initialStamina?.value ?? TEAM_STAMINA_MAX
  let staminaResumeTick = replay?.initialStamina?.resumeTick ?? 0
  let executionReadyTick = 0
  const stunPhaseTicks = Math.round(enemy.stunDurationSec * 10)
  const stunDurationTicks = stunPhaseTicks + Math.round((enemy.weakDurationSec ?? 0) * 10)
  const startInStun = Boolean(replay?.startInStun && stunDurationTicks > 0)
  let enemyStun = startInStun ? enemy.maxStun : 0
  // §2.5: Both target modifiers start at 100% and receive identical increments.
  let enemyPursuit = 1
  let enemyStunStartTick = startInStun ? 0 : -1
  let enemyStunEndTick = startInStun ? stunDurationTicks : -1
  let enemyStunPhaseEndTick = startInStun ? stunPhaseTicks : -1
  let stunLockEndTick = -1
  let executedInCurrentStun = false
  const enemyResonance = createZeroElemMap()
  const resonanceContributions = new Map<ElementType, ResonanceContribution[]>()
  const buffs: RuntimeBuff[] = []
  const buffSpans: TimelineBuffSpan[] = []
  const incomingHits = new Set((formulaConfig.incomingHitTicks ?? []).filter((tick) => Number.isInteger(tick) && tick >= 0))
  const pendingCheckpoints = new Set(incomingHits)
  const gunaSlot = team.find(({ characterId }) => characterId === '1016')?.slot
  const grimmSlot = team.find(({ characterId }) => characterId === '1005')?.slot
  const resonances: TimelineResonanceEvent[] = []
  type PendingResonanceHit = {
    tick: number; visualTick?: number; normalDamage: number; stunnedDamage: number; effectiveScale: number; resonance: TimelineResonanceEvent
    order: number; scale: number; input: Parameters<typeof calculateResonanceHit>[0]
  }
  type OverloadActivation = { event: TimelineEventResult; damage: PendingResonanceHit }
  type OverloadEvent = { tick: number; visualTick: number; order: number; activation?: OverloadActivation }
  const pendingResonance = new Map<TimelineEventResult, PendingResonanceHit[]>()
  const trackOverload = teamElementSet.has('电激') || sortedSteps.some(({ actionId }) => ACTION_MAP.get(actionId)?.element === '电激')
  const overloadEvents: OverloadEvent[] = []
  let overloadOrder = 0
  const scheduleResonanceHit = (event: TimelineEventResult, hit: PendingResonanceHit) => {
    const scheduled = pendingResonance.get(event)
    if (scheduled) scheduled.push(hit)
    else pendingResonance.set(event, [hit])
  }
  let pendingBuffs: RuntimeBuff[] = []
  const targetDebuffs: RuntimeBuff[] = []
  const resistanceDebuffs: RuntimeBuff[] = []
  const planHealingPulses = (first: number, last: number) => {
    for (let pulse = first; pulse <= last; pulse += 10) pendingCheckpoints.add(pulse)
  }
  const registerBuff = (buff: RuntimeBuff, tick: number) => {
    if (buff.effects.targetDamageTakenPct || buff.effects.targetResReduction) {
      const previous = [...targetDebuffs].reverse().find((entry) => entry.id === buff.id && entry.sourceSlot === buff.sourceSlot)
      if (previous && previous.endTick > buff.startTick) previous.endTick = buff.startTick
      const effect = { ...buff }
      targetDebuffs.push(effect)
      if (effect.effects.targetResReduction) resistanceDebuffs.push(effect)
    }
    if (buff.startTick > tick) {
      pendingBuffs.push(buff)
      pendingCheckpoints.add(buff.startTick)
      if (buff.effects.stunDmgBonus) pendingCheckpoints.add(buff.endTick)
      return
    }
    upsertRuntimeBuff(buffs, buffSpans, buff)
    if (buff.periodicHeal && buff.nextPulseTick !== undefined) {
      planHealingPulses(buff.nextPulseTick, buff.endTick)
    }
    if (buff.periodicWeaponResource && buff.nextPulseTick !== undefined) {
      for (let pulse = buff.nextPulseTick; pulse <= buff.endTick; pulse += buff.periodicWeaponResource.interval) {
        pendingCheckpoints.add(pulse)
      }
    }
    if (buff.effects.stunDmgBonus || buff.effects.statBonuses?.stunDmgBonus) pendingCheckpoints.add(buff.endTick)
  }
  const talentEffects = createCharacterTalentEffects(members, buffs, registerBuff)
  const affixEffects = createReleaseAffixEffects(team, buffs, registerBuff)
  const constellationEffects = createConstellationEffects(team, buffs, registerBuff)
  const releaseEquipment = createReleaseEquipmentEffects(team, buffs, registerBuff, members)
  function onHealingApplied(slot: number, target: number, tick: number, restored = true, sourceStats?: StatMap) {
    const build = team.find((member) => member.slot === slot)
    const computed = members.get(slot)
    if (build && computed) {
      affixEffects.trigger(slot, tick, 'heal')
      const stats = sourceStats ?? buildRuntimeStats(computed.stats, buffs, slot, tick).stats
      releaseEquipment.onHeal(build, computed, target, tick, stats, restored)
    }
  }
  function applyTeamShield(build: TeamMemberBuild, computed: ComputedMemberStats, tick: number, action?: ActionDef, event?: TimelineEventResult) {
    if (action?.teamShield) {
      const { name, durationTicks } = action.teamShield
      let { summary } = action.teamShield
      if (action.characterId === '1502') {
        const level = getActionSkillLevelIndex(action, build, replay?.effectiveSkillLevel)
        const { scale, flat } = gratiaShields[Number(build.constellation >= 1)]
        const stats = buildRuntimeStats(computed.stats, buffs, build.slot, tick).stats
        const amount = stats.hp * scale[level] / 100 + flat[level]
        summary = `全队护盾 ${Math.round(amount)} · 50秒`
      }
      const shieldId = action.characterId === '1502' ? '1502_15022011_SelfSkill' : action.id
      registerBuff({ id: shieldId, name, summary, effects: {}, sourceSlot: build.slot,
        sourceName: CHARACTER_MAP.get(action.characterId)!.name, targetSlot: 'team',
        startTick: tick, endTick: tick + durationTicks }, tick)
    }
    if (action?.id === '1014_1014400201_release_SelfSkill' && build.constellation >= 1) {
      const stats = buildRuntimeStats(computed.stats, buffs, build.slot, tick).stats
      const amount = (35 + 0.0415 * stats.def) * (1 + (stats.healBonus ?? 0))
      registerBuff({ id: 'faessy_relaxed_healing', name: '松弛心态 · 持续治疗', sourceSlot: build.slot,
        sourceName: '菲斯', targetSlot: 'team', startTick: tick, endTick: tick + 100, nextPulseTick: tick + 10,
        periodicHeal: { amount, stepId: event?.stepId }, effects: {}, summary: '全队每秒治疗一次 · 10秒' }, tick)
    }
    affixEffects.trigger(build.slot, tick, 'shield')
    releaseEquipment.onShield(build, computed, activeSlot, tick, [...members.keys()])
  }
  const expireBuff = (buff: RuntimeBuff, tick: number) => {
    buff.endTick = tick
    const span = [...buffSpans].reverse().find((entry) => entry.id === buff.id &&
      entry.sourceSlot === buff.sourceSlot && entry.endTick > tick)
    if (span) span.endTick = tick
  }
  const catalysts = createCatalystEffects(team, buffs, registerBuff, expireBuff, (tick) => pendingCheckpoints.add(tick), onHealingApplied)
  let roses: Array<{ stepId: string; ready: number; expires: number; detonate: (tick: number) => void }> = []
  const resolveRoseBlooms = (tick: number, fireStepId?: string) => {
    const detonated = roses.filter(({ stepId, ready, expires }) => tick >= expires ||
      (fireStepId !== undefined && tick >= ready && (fireStepId !== stepId || tick > ready)))
    if (!detonated.length) return
    roses = roses.filter((rose) => !detonated.includes(rose))
    for (const { expires, detonate } of detonated) detonate(Math.min(tick, expires))
  }
  function applyCharacterHitEffects(action: ActionDef, build: TeamMemberBuild, slot: number, tick: number) {
    const sourceName = CHARACTER_MAP.get(action.characterId)!.name
    const resistanceDebuff = action.id === '1010_10103001_Ultimate' && build.constellation >= 5
      ? { element: '辐射' as const, percent: 15 }
      : action.id === '1013_10132001_ChargeAttack' && build.constellation >= 1
        ? { element: '重力' as const, percent: 10 } : undefined
    if (resistanceDebuff) {
      const { element, percent } = resistanceDebuff
      registerBuff({ id: `target_res_${action.characterId}`, name: `${sourceName}·本性`,
        sourceSlot: slot, sourceName, targetSlot: 'team', startTick: tick, endTick: tick + 500,
        effects: { targetResReduction: { [element]: percent / 100 } },
        summary: `目标${element}抗性-${percent}% · 50秒` }, tick)
    }
    if (action.skillId === '15051101' || (action.characterId === '1505' && build.constellation >= 2 &&
      action.skillType === 'Ultimate' && action.ultCost > 0)) {
      const percent = build.constellation >= 1 ? 30 : 15
      registerBuff({ id: 'cynthia_sweetness', name: '甜度过量', sourceSlot: slot, sourceName, targetSlot: 'team',
        startTick: tick, endTick: tick + 400, effects: { targetDamageTakenPct: percent / 100 },
        summary: `敌人受到伤害+${percent}% · 40秒` }, tick)
    }
    const fullChampagne = action.characterId === '1007' && action.skillId === '10074003'
    const weakened = fullChampagne || (action.characterId === '1007' && action.skillId === '10074001')
    const grimmTracking = action.id === '1005_10053003_SelfSkill'
    const gunaFlies = action.id === '1016_10164101_SelfSkill'
    if (weakened || grimmTracking || gunaFlies) {
      const [id, name, element, percent] = weakened
        ? ['argos_champagne', fullChampagne ? '酩酊' : '微醺', '凝结',
          fullChampagne ? (build.constellation >= 1 ? 20 : 10) : 5] as const
        : grimmTracking
          ? ['grimm_tracking', '持续追踪', '电激', build.constellation >= 1 ? 20 : 10] as const
          : ['guna_flies', '超自然探索', '纯化', 10] as const
      registerBuff({ id, name, sourceSlot: slot, sourceName,
        targetSlot: 'team', startTick: tick, endTick: tick + 500,
        effects: { targetDamageTakenPct: percent / 100, targetDamageTakenElement: element },
        summary: `敌人受到${element}伤害+${percent}% · 50秒` }, tick)
    }
  }
  const afterCharacterAction = (action: ActionDef, build: TeamMemberBuild, slot: number, startTick: number, endTick: number, hit: boolean) => {
    const char = CHARACTER_MAP.get(action.characterId)!
    const add = (id: string, name: string, duration: number, effects: RuntimeBuff['effects'], summary: string, target: number | 'team' = slot) => {
      registerBuff({ id, name, sourceSlot: slot, sourceName: char.name, targetSlot: target,
        startTick: endTick, endTick: endTick + duration, effects, summary }, startTick)
    }
    if (action.id === '1505_15052011_SelfSkill' || action.id === '1505_15052010_enhanced_SelfSkill') {
      registerBuff({ id: 'cynthia_fluffy', name: '毛茸茸', sourceSlot: slot, sourceName: char.name,
        targetSlot: 'team', startTick, endTick: startTick + 500,
        effects: { damageDeepening: 0.12, ...(build.constellation >= 5 && { allDmg: 0.15 }) },
        summary: `全队伤害加深+12%${build.constellation >= 5 ? ' · 全队伤害+15%' : ''} · 50秒` }, startTick)
    }
    if (action.id === '1005_10053003_SelfSkill') {
      for (const buff of [...buffs, ...buffSpans]) {
        if (buff.id === 'grimm_follow_up' && buff.sourceSlot === slot && buff.endTick > startTick) buff.endTick = startTick
      }
    }
    if (action.skillId === '10054001') {
      add('grimm_headline', '冲击头条', 150, { elemDmg: { 电激: 0.40 } }, '电激伤害+40% · 15秒')
    }
    if (char.id === '1008') {
      const assets = action.skillType === 'ChainSkill' && build.constellation >= 1 ? 4
        : action.skillId === '10083001' && build.constellation >= 3 ? 6
        : action.skillId === '10084002' && build.constellation >= 3 ? 1
        : hit && action.skillId === '10081041' && build.constellation >= 1 ? 1 : 0
      if (assets) {
        weapon.apply({ ...action, weaponResources: [{ track: 'primary', delta: assets, tick: endTick - startTick }] },
          slot, startTick, endTick - startTick)
      }
    }
  }
  const motiveBuffs = createMotiveBuffTracker(team, registerBuff, buffs)
  if (!replay?.cyclic) {
    for (const slot of members.keys()) affixEffects.trigger(slot, 0, 'battle')
  }
  for (const buff of replay?.carryover?.buffs ?? []) {
    registerBuff({ ...buff }, 0)
    if (buff.nextPulseTick !== undefined) pendingCheckpoints.add(buff.nextPulseTick)
  }
  const memberBySlot = new Map(team.filter(({ characterId }) => characterId).map((member) => [member.slot, member]))
  let activeSlot = replay?.initialActiveSlot ?? memberBySlot.keys().next().value ?? 0
  let switchReadyTick = replay?.initialSwitchReadyTick ?? replay?.carryover?.switchReadyTick ?? 0
  weapon.setActiveSlot(activeSlot)

  const events: TimelineEventResult[] = []
  const latestChannelBySlot = new Map<number, TimelineEventResult>()
  const slotCardEnds = new Map<number, number>()
  const lastCastBySlot = new Map<number, TimelineEventResult>()
  let lastForegroundEvent: TimelineEventResult | undefined
  const warnings: Array<{ tick: number; stepId?: string; message: string }> = []
  const slotDamage: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 }

  let directDamage = 0
  let resonanceDamage = 0
  const maxEnemyHp = getFiniteEnemyHp(enemy)
  const enemyHpRatio = (pending = 0) => maxEnemyHp === undefined ? 1 : Math.max(0, 1 - (directDamage + resonanceDamage + pending) / maxEnemyHp)
  let reportedKill = false
  function reportKill(slot: number, tick: number, pending = 0) {
    if (reportedKill || enemyHpRatio(pending) > 0) return
    reportedKill = true
    affixEffects.trigger(slot, tick, 'kill')
  }
  let stunWindowDamage = 0
  let stunCount = 0
  let resonanceCount = 0
  let lastEndTick = 0
  let prevTick = 0
  const pendingDirectHits: Array<{ tick: number; visualTick: number; apply: () => void }> = []
  function enemyWithResistanceDebuffs(element: ElementType, tick: number) {
    let reduction = 0
    for (const effect of resistanceDebuffs) {
      if (effect.startTick <= tick && tick < effect.endTick) reduction += effect.effects.targetResReduction?.[element] ?? 0
    }
    return reduction ? { ...enemy, resistances: { ...enemy.resistances,
      [element]: (enemy.resistances[element] ?? 0.1) - reduction } } : enemy
  }
  function queueActionEvent(tick: number, visualTick: number, apply: () => void) {
    pendingDirectHits.push({ tick, visualTick, apply })
    pendingCheckpoints.add(tick)
  }
  const rideStaminaTicks = new Set<number>()
  const pendingForcedSwitches = new Map<number, { from: number; to: number }>()
  const morganeFlowerBursts = new Map<number, (tick: number, visualTick: number) => void>()
  const activeFirthoHealing = new Map<number, { amount: number }>()

  const snapshots: CursorHudState[] = []
  const pendingTalentEnergy: Array<{ tick: number; slot: number; energy: number; ultimate?: boolean }> = []
  function scheduleTalentEnergy(event: (typeof pendingTalentEnergy)[number]) {
    pendingTalentEnergy.push(event)
    pendingTalentEnergy.sort((left, right) => left.tick - right.tick)
    pendingCheckpoints.add(event.tick)
  }

  const advanceTime = (toTick: number) => {
    if (toTick < prevTick) return
    const readyBuffs = pendingBuffs.filter((buff) => buff.startTick <= toTick)
    if (readyBuffs.length) {
      pendingBuffs = pendingBuffs.filter((buff) => buff.startTick > toTick)
      for (const buff of readyBuffs.sort((a, b) => a.startTick - b.startTick)) registerBuff(buff, toTick)
    }
    while (pendingTalentEnergy[0] && pendingTalentEnergy[0].tick <= toTick) {
      const { slot, energy, ultimate } = pendingTalentEnergy.shift()!
      if (ultimate) changeUltimateEnergy(slot, energy)
      else grantReactorEnergy(slot, energy)
    }
    if (toTick === prevTick) return
    catalysts.advance(toTick)
    teamStamina = staminaAfterRecovery(teamStamina, prevTick, toTick, staminaResumeTick)
    if (enemyStunEndTick >= 0 && toTick >= enemyStunEndTick) {
      enemyStunStartTick = -1
      enemyStunEndTick = -1
      enemyStunPhaseEndTick = -1
      stunLockEndTick = -1
      enemyStun = 0
      enemyPursuit = 1
      executedInCurrentStun = false
    }
    prevTick = toTick
  }

  const recordSnapshot = (tick: number, visualTick?: number) => {
    const isStunned = tick >= enemyStunStartTick && tick < enemyStunEndTick
    const isStunLocked = isStunned && tick < stunLockEndTick
    const remainTicks = isStunned ? getStunRemainingTicks(tick, enemyStunEndTick, stunLockEndTick) : 0
    const activeBuffInfos: ActiveBuffInfo[] = buffs
      .filter((b) => !b.hidden && tick >= b.startTick && tick < b.endTick)
      .map((b) => ({
        id: b.id,
        name: b.name,
        sourceSlot: b.sourceSlot,
        sourceName: b.sourceName,
        endTick: b.endTick,
        summary: b.summary,
      }))
    snapshots.push({
      tick,
      visualTick,
      timeSec: Number((tick / 10).toFixed(1)),
      activeSlot,
      switchReadyTick,
      ...(morganeFlowerBursts.size && { morganeFlowerSlots: [...morganeFlowerBursts.keys()] }),
      enemyStun: isStunned ? getStunWindowGauge(enemy.maxStun, remainTicks, stunDurationTicks) : Math.round(enemyStun),
      enemyMaxStun: enemy.maxStun,
      enemyStunned: isStunned,
      enemyStunLocked: isStunLocked,
      enemyStunStartTick,
      enemyStunPhaseEndTick,
      enemyWeakened: isStunned && tick >= enemyStunPhaseEndTick,
      enemyStunEndTick,
      enemyStunDurationTicks: stunDurationTicks,
      enemyExecutionAvailable: isStunned && tick < enemyStunPhaseEndTick &&
        !executedInCurrentStun && tick >= executionReadyTick,
      enemyExecutionUsed: executedInCurrentStun,
      executionReadyTick,
      enemyStunLockEndTick: stunLockEndTick,
      enemyStunRemainSec: Number((remainTicks / 10).toFixed(1)),
      enemyVulnerabilityPct: enemyPursuit * 100,
      enemyResonance: { ...enemyResonance },
      enemyResonanceThreshold: enemy.resonanceThreshold,
      reactorEnergy: slotReactor[activeSlot],
      reactorMax: REACTOR_MAX,
      reactorPips: getReactorPips(slotReactor[activeSlot]),
      slotReactor: [...slotReactor],
      slotHealthRatio: slotReactor.map((_, slot) => catalysts.getHealthRatio(slot, tick)),
      distinctElements,
      teamStamina,
      teamStaminaMax: TEAM_STAMINA_MAX,
      staminaResumeTick,
      slotUlt: [...slotUlt],
      slotUltMax: [...slotUltMax],
      slotResource: [...weapon.values.primary],
      slotResourceMax: weapon.maxima.primary,
      slotSecondaryResource: [...weapon.values.secondary],
      slotSecondaryResourceMax: weapon.maxima.secondary,
      slotReserveResource: [...weapon.values.reserve],
      slotReserveResourceMax: weapon.maxima.reserve,
      slotAuxiliaryResource: [...weapon.values.auxiliary],
      slotAuxiliaryResourceMax: weapon.maxima.auxiliary,
      slotResourceRates: weapon.ratesAt(tick),
      activeBuffs: activeBuffInfos,
    })
  }

  const grantReactorEnergy = (slot: number, gain: number) => {
    slotReactor[slot] = clamp(slotReactor[slot] + gain, 0, REACTOR_MAX)
  }

  const grantHitEnergy = (slot: number, reactorGain: number, ultGain: number, ultChargeEff: number) => {
    if (reactorGain) grantReactorEnergy(slot, reactorGain)
    if (ultGain <= 0) return
    changeUltimateEnergy(slot, trunc4(ultGain * ultChargeEff),
      ultimateEnergyTraces && { gain: ultGain, efficiency: ultChargeEff })
    // §4.2.3: teammates share the unscaled base gain.
    const shared = trunc4(ultGain * formulaConfig.offFieldUltShareRatio)
    if (shared > 0) {
      for (const member of team) {
        if (member.characterId && member.slot !== slot) {
          changeUltimateEnergy(member.slot, shared)
        }
      }
    }
  }

  const talentReactorGain = (slot: number, tick: number, trigger: 'basicReactor' | 'stunReactor') => {
    const refill = members.get(slot)?.talentPassive?.[trigger]
    if (!refill || (slotCooldowns[slot][trigger] ?? 0) > tick) return 0
    const [energy, cooldown] = refill
    slotCooldowns[slot][trigger] = tick + cooldown
    return energy
  }

  const applyEnemyStun = (slot: number, gain: number, stunStartTick: number) => {
    if (enemyStunStartTick >= 0 || gain <= 0) return 0
    const previousStun = enemyStun
    enemyStun = addStunGain(enemyStun, gain, enemy.maxStun)
    if (enemyStun >= enemy.maxStun) {
      stunCount += 1
      const energy = talentReactorGain(slot, stunStartTick, 'stunReactor')
      if (energy) {
        if (stunStartTick <= prevTick) grantReactorEnergy(slot, energy)
        else {
          scheduleTalentEnergy({ tick: stunStartTick, slot, energy })
        }
      }
      if (executionReadyTick > stunStartTick) {
        executionReadyTick = Math.max(stunStartTick, executionReadyTick - Math.round((enemy.executionStunReductionSec ?? 0) * 10))
      }
      enemyStunStartTick = stunStartTick
      enemyStunPhaseEndTick = stunStartTick + stunPhaseTicks
      enemyStunEndTick = stunStartTick + stunDurationTicks
      executedInCurrentStun = false
    }
    return Math.round((enemyStun - previousStun) * RATE_BASE) / RATE_BASE
  }

  // Each hit adds a snapshot. Only the contributions used to fill one threshold are consumed.
  const resolveResonanceBuildup = (
    event: TimelineEventResult, build: TeamMemberBuild, current: ReturnType<typeof buildRuntimeStats>,
    gain: number, triggerTick: number, visualTick: number, isStunned: boolean,
  ) => {
    if (gain <= 0) return
    const { slot, element } = event
    const { stats: liveStats, resonanceBuffs, catalystMods, targetDamageTakenPct } = current
    const buildup = event.resonanceBuildup ??= { before: enemyResonance[element], hits: [] }
    const threshold = enemy.resonanceThreshold
    if (!(threshold > 0)) return
    const queue = resonanceContributions.get(element) ?? []
    resonanceContributions.set(element, queue)
    queue.push({ points: gain, slot, stats: liveStats, buffs: resonanceBuffs })
    enemyResonance[element] += gain
    const triggerTarget = enemyResonance[element] >= threshold ? enemyWithResistanceDebuffs(element, triggerTick) : enemy
    while (enemyResonance[element] >= threshold) {
      enemyResonance[element] -= threshold
      const snapshot = consumeResonanceSnapshot(queue, threshold, element)
      const frozenStats = snapshot.stats
      if (catalystMods.reactorGainOnResonance > 0) {
        grantReactorEnergy(slot, catalystMods.reactorGainOnResonance)
      }
      const burstInput = {
        modeMultiplier,
        element,
        pipeline: 'element_abnormal' as const,
        triggerLevel: build.level,
        triggerStats: frozenStats,
        enemy: triggerTarget,
        isStunned,
        targetDamageTakenPct,
      }
      const spec = RESONANCE_SPECS[element]
      const hits = element === '凝结' && event.characterId === '1008' && members.get(slot)?.talentPassive
        ? [...spec.hits, [20, ZERO_DEGREE_HIT_SCALE] as const, [23, ZERO_DEGREE_HIT_SCALE] as const]
        : resonanceHits(element, enemy)
      const firstScale = hits[0]?.[1] ?? 0
      const firstHit = calculateResonanceHit(burstInput, firstScale)
      const resonance: TimelineResonanceEvent = {
        ...(enemy.targetCount === 2 && { targetCount: 2, absorbedPoints: absorbedResonancePoints(element, enemy) }),
        id: `${event.stepId}:${resonanceCount}`, stepId: event.stepId, slot, triggerTick, visualTick,
        element, effectName: spec.name, pipeline: burstInput.pipeline, damage: 0, hits: [],
        panel: {
          attack: firstHit.sourceStat,
          contributors: snapshot.contributors,
          ampRate: frozenStats.ampRate,
          ampMult: frozenStats.ampMult,
          effectiveAmpRate: getRollProbability(frozenStats.ampRate),
          expectedAmpMult: firstHit.critOrAmpMult,
          generalDmgMult: firstHit.generalDmgMult,
          elemDmgMult: firstHit.elemDmgMult,
          resNetMult: firstHit.resNetMult,
          abnormalResMult: getResonanceResistanceMultiplier(enemy.abnormalRes, frozenStats.resonancePen),
          finalDmgMult: firstHit.stage3FinalMult,
          finalDmgFlat: frozenStats.finalDmgFlat,
          targetDamageTakenPct,
          stunVulnerability: enemy.stunVulnerability ?? 0,
          unstunnedDamageReduction: enemy.unstunnedDamageReduction ?? 0,
          overflowResonance: enemyResonance[element] % threshold,
        },
        activeBuffs: snapshot.buffs,
      }
      resonances.push(resonance)
      const isOverload = element === '电激'
      let rDmg = 0
      let previousDamage: { scale: number; normalDamage: number; stunnedDamage: number; effectiveScale: number } | undefined
      for (const [offset, scale] of hits) {
        if (offset === 0 && !isOverload) {
          const hit = scale === firstScale ? firstHit : calculateResonanceHit(burstInput, scale)
          rDmg += hit.expectedDamage
          if (trackOverload && hit.expectedDamage > 0) {
            overloadEvents.push({ tick: triggerTick, visualTick, order: overloadOrder++ })
          }
          resonance.hits.push({
            tick: triggerTick, visualTick, damage: hit.expectedDamage, effectiveScale: hit.effectiveScale, isStunned,
          })
          continue
        }
        if (previousDamage?.scale !== scale) {
          const normal = !isStunned && scale === firstScale
            ? firstHit : calculateResonanceHit({ ...burstInput, isStunned: false }, scale)
          const stunned = isStunned && scale === firstScale
            ? firstHit : calculateResonanceHit({ ...burstInput, isStunned: true }, scale)
          previousDamage = {
            scale,
            normalDamage: normal.expectedDamage,
            stunnedDamage: stunned.expectedDamage,
            effectiveScale: normal.effectiveScale,
          }
        }
        const { normalDamage, stunnedDamage, effectiveScale } = previousDamage
        const order = trackOverload || isOverload ? overloadOrder++ : 0
        const pending = { tick: triggerTick + offset, normalDamage, stunnedDamage, effectiveScale, resonance, order, scale, input: burstInput }
        if (isOverload) {
          overloadEvents.push({ tick: triggerTick, visualTick, order, activation: { event, damage: pending } })
        } else {
          scheduleResonanceHit(event, pending)
        }
      }
      resonanceDamage += rDmg
      resonance.damage += rDmg
      resonanceCount += 1
      slotDamage[slot] = (slotDamage[slot] ?? 0) + rDmg
      if (isStunned) stunWindowDamage += rDmg
      event.damage += rDmg
      event.triggeredResonance ??= { element, effectName: spec.name, damage: 0 }
      event.triggeredResonance.damage += rDmg
      affixEffects.trigger(slot, triggerTick, 'resonance', undefined, 1, undefined, element)
      reportKill(slot, triggerTick)
    }
    buildup.hits.push({ visualTick, gain, after: enemyResonance[element] })
  }

  const advanceWithResources = (tick: number) => {
    weapon.advanceThrough(tick, (changeTick) => {
      advanceTime(changeTick)
      recordSnapshot(changeTick)
    })
    advanceTime(tick)
  }

  function triggerGrimmWarmup(entry: TimelineEventResult) {
    if (grimmSlot === undefined || entry.slot === grimmSlot || weapon.values.secondary[grimmSlot] < 1) return
    const member = memberBySlot.get(grimmSlot)!
    const grimm = members.get(grimmSlot)!
    const action = ACTION_MAP.get('1005_10053002_SelfSkill')!
    const percent = member.constellation >= 2 ? 15 : 5
    const cast = entry.startTick
    weapon.apply({ ...action, weaponResources: [{ track: 'secondary', delta: -1 }] }, grimmSlot, cast, 0)
    registerBuff({ id: `grimm_collaboration_${entry.slot}`, name: '协作报道', sourceSlot: grimmSlot, sourceName: '格林',
      targetSlot: entry.slot, startTick: cast, endTick: cast + 200,
      effects: { elemDmg: { 电激: percent / 100 } }, summary: `电激伤害+${percent}% · 20秒` }, cast)
    const tick = cast + 1
    const visualTick = visualTickFromCalculation(tick, visualTimeline?.intervals, 'before')
    queueActionEvent(tick, visualTick, () => {
      const [, , , , resonanceLevels, scales] = grimmWarmupHit
      const level = getActionSkillLevelIndex(action, member, replay?.effectiveSkillLevel)
      const current = buildRuntimeStats(grimm.stats, buffs, grimmSlot, tick, '电激')
      const stunned = tick >= enemyStunStartTick && tick < enemyStunEndTick
      const input: HitDamageInput = { modeMultiplier, stats: current.stats, enemy: enemyWithResistanceDebuffs('电激', tick),
        attackerLevel: member.level, baseScale: scales[level] ?? scales[0], element: '电激', pipeline: 'normal_direct',
        skillType: 'SelfSkill', sourceStat: current.stats.atk, isStunned: stunned, targetDefenseLoss: enemyPursuit,
        targetDamageTakenPct: current.targetDamageTakenPct, isCrit: 'expected' }
      const damage = calculateHitDamage(input)
      const hit: TimelineDirectHit = { sourceSlot: grimmSlot, sourceName: '格林·预热摄制', sourceElement: '电激', tick, visualTick, damage: damage.expectedDamage,
        pipeline: damage.pipeline,
        effectiveScale: damage.effectiveScale, nonCritDamage: damage.nonCritDamage, critDamage: damage.critDamage, isStunned: stunned,
        ...(formulaConfig.captureActionDetails && { calculation: actionDamageCalculation(input, damage, current.activeInfos) }) }
      if (!entry.directHits) {
        const base = entry.breakdown
        entry.directHits = [{ tick: cast, visualTick: entry.visualStartTick ?? cast, damage: base.expectedDamage, pipeline: base.pipeline,
          effectiveScale: base.effectiveScale, nonCritDamage: base.nonCritDamage, critDamage: base.critDamage, isStunned: entry.isStunnedHit }]
      }
      entry.directHits.push(hit)
      entry.damage += hit.damage
      directDamage += hit.damage
      slotDamage[grimmSlot] += hit.damage
      if (stunned) stunWindowDamage += hit.damage
      if (hit.damage > 0) {
        overloadEvents.push({ tick, visualTick, order: overloadOrder++ })
        reportKill(grimmSlot, tick)
      }
      if (!current.catalystMods.blockStunAndResonance) {
        const gain = getHitResonanceGain(resonanceLevels[level] ?? resonanceLevels[0],
          getResonanceEfficiencyMultiplier((current.stats.resonanceEfficiency ?? 0) + current.catalystMods.resonanceRateBonus),
          1)
        hit.resonanceGain = gain
        const warmup = { ...entry, slot: grimmSlot, characterId: '1005', characterName: '格林',
          element: '电激' as const, damage: 0, resonanceBuildup: undefined, triggeredResonance: undefined }
        resolveResonanceBuildup(warmup, member, current, gain, tick, visualTick, stunned)
      }
    })
    pendingDirectHits.sort((left, right) => left.visualTick - right.visualTick)
  }

  const settleDirectHitsThrough = (tick: number, visualTick: number) => {
    while (pendingDirectHits.length) {
      const next = pendingDirectHits[0]
      if (next.tick > tick || next.visualTick > visualTick) break
      pendingDirectHits.shift()
      next.apply()
      recordSnapshot(next.tick, next.visualTick)
    }
  }

  function scheduleFirthoVitality(action: ActionDef, event: TimelineEventResult, build: TeamMemberBuild, computed: ComputedMemberStats,
    skillLevel: number) {
    const { slot, startTick, endTick, durationTicks, characterName } = event
    const healTick = action.id === FIRTHO_SHORT_CHARGE ? startTick + FIRTHO_SHORT_RELEASE_TICKS : endTick
    const { costValue, costIntervalTicks, costPulseCount, heals } = firthoVitality
    const count = Math.min(costPulseCount, Math.floor(getChargeDurationTicks(action, durationTicks) / costIntervalTicks))
    const firstPulse = startTick + costIntervalTicks
    const existing = buffs.find((buff) => buff.id === 'firtho_needle_team_atk' && buff.sourceSlot === slot &&
      buff.startTick <= firstPulse && buff.endTick > firstPulse)
    const ampRate = build.constellation >= 2 ? 0.12 : 0
    const visualAt = (tick: number) => visualTickFromCalculation(tick, visualTimeline?.intervals, 'before')
    const recordHealth = (kind: 'cost' | 'heal', tick: number, targetSlot: number, targetName: string, maxHp: number,
      { before, after }: { before: number; after: number }, offered = 0) => {
      if (!formulaConfig.captureActionDetails) return
      const healthChanges = event.healthChanges ??= []
      healthChanges.push({ kind, tick, visualTick: visualAt(tick), targetSlot, targetName, maxHp,
        before: before * maxHp, after: after * maxHp,
        overheal: kind === 'heal' ? Math.max(0, offered - (after - before) * maxHp) : 0 })
    }
    for (let pulse = 1; pulse <= count; pulse++) {
      const tick = startTick + pulse * costIntervalTicks
      const layers = Math.min(costPulseCount, (existing?.stackCount ?? 0) + pulse)
      registerBuff({ id: 'firtho_needle_team_atk', name: '第二心脏 · 针剂药效', sourceSlot: slot, sourceName: characterName,
        targetSlot: 'team', startTick: tick, endTick: tick + 500, stackCount: layers, effects: { atkPct: layers * 0.015, ampRate },
        summary: `全队攻击力+${layers * 1.5}%${ampRate ? ' · 谐振暴击+12%' : ''} · 50秒` }, startTick)
      queueActionEvent(tick, visualAt(tick), () => {
        const maxHp = buildRuntimeStats(computed.stats, buffs, slot, tick).stats.hp
        // The public asset exports the amount but omits its unit and whether the cost can be lethal.
        const change = catalysts.changeHealth(slot, tick, -costValue / 100, 1 / maxHp)
        recordHealth('cost', tick, slot, characterName, maxHp, change)
      })
    }
    const scaleHeal = ([, scales, flatValues]: (typeof heals)[number], source: StatMap) =>
      (source.hp * (scales[skillLevel] ?? scales[0]) + (flatValues[skillLevel] ?? flatValues[0])) * (1 + (source.healBonus ?? 0))
    function healParty(tick: number, baseHeal: number, source: StatMap) {
      for (const [targetSlot, target] of members) {
        const stats = targetSlot === slot ? source : buildRuntimeStats(target.stats, buffs, targetSlot, tick).stats
        const offered = Math.max(0, baseHeal * (1 + (stats.receivedHealBonus ?? 0)))
        if (offered === 0) continue
        const change = catalysts.changeHealth(targetSlot, tick, offered / stats.hp)
        recordHealth('heal', tick, targetSlot, CHARACTER_MAP.get(target.characterId)!.name, stats.hp, change, offered)
        onHealingApplied(slot, targetSlot, tick, change.after > change.before, source)
      }
    }
    const periodicHeal = { amount: 0 }
    queueActionEvent(healTick, visualAt(healTick), () => {
      // Guide §1.5 freezes the source panel when the periodic effect is applied.
      const source = buildRuntimeStats(computed.stats, buffs, slot, healTick).stats
      periodicHeal.amount = scaleHeal(heals[1], source)
      activeFirthoHealing.set(slot, periodicHeal)
      healParty(healTick, scaleHeal(heals[0], source), source)
    })
    for (let second = 1; second <= 12; second++) {
      const tick = healTick + second * 10
      queueActionEvent(tick, visualAt(tick), () => {
        if (activeFirthoHealing.get(slot) !== periodicHeal) return
        const source = buildRuntimeStats(computed.stats, buffs, slot, tick).stats
        healParty(tick, periodicHeal.amount, source)
        if (second === 12) activeFirthoHealing.delete(slot)
      })
    }
    pendingDirectHits.sort((left, right) => left.visualTick - right.visualTick)
  }

  const recordCheckpointsThrough = (tick: number, visualTick = Infinity) => {
    const checkpointTicks = [...pendingCheckpoints].filter((checkpoint) => checkpoint <= tick).sort((a, b) => a - b)
    for (const checkpoint of checkpointTicks) {
      advanceWithResources(checkpoint)
      if (rideStaminaTicks.delete(checkpoint)) {
        teamStamina = Math.max(0, teamStamina - CORDELIA_STAMINA_PER_TICK)
        if (teamStamina === 0) staminaResumeTick = checkpoint + 20
      }
      const next = pendingDirectHits[0]
      const limit = checkpoint === tick ? visualTick : Infinity
      settleDirectHitsThrough(checkpoint, limit)
      resolveRoseBlooms(checkpoint)
      for (const buff of buffs) {
        if (buff.nextPulseTick !== checkpoint || checkpoint > buff.endTick) continue
        if (buff.periodicWeaponResource) {
          const { interval, gain } = buff.periodicWeaponResource
          weapon.applyChange(buff.sourceSlot, checkpoint, gain)
          buff.nextPulseTick = checkpoint + interval <= buff.endTick ? checkpoint + interval : undefined
        }
        if (!buff.periodicHeal) continue
        const { amount, stepId } = buff.periodicHeal
        buff.nextPulseTick = checkpoint + 10 <= buff.endTick ? checkpoint + 10 : undefined
        const event = formulaConfig.captureActionDetails && stepId ? events.find((entry) => entry.stepId === stepId) : undefined
        for (const [targetSlot, target] of members) {
          const stats = buildRuntimeStats(target.stats, buffs, targetSlot, checkpoint).stats
          const offered = Math.max(0, amount * (1 + (stats.receivedHealBonus ?? 0)))
          const { before, after } = catalysts.changeHealth(targetSlot, checkpoint, offered / stats.hp)
          if (event) {
            const healthChanges = event.healthChanges ??= []
            healthChanges.push({ kind: 'heal', tick: checkpoint,
              visualTick: visualTickFromCalculation(checkpoint, visualTimeline?.intervals, 'before'),
              targetSlot, targetName: CHARACTER_MAP.get(target.characterId)!.name, maxHp: stats.hp,
              before: before * stats.hp, after: after * stats.hp, overheal: Math.max(0, offered - (after - before) * stats.hp) })
          }
          onHealingApplied(buff.sourceSlot, targetSlot, checkpoint, after > before)
        }
      }
      const forcedSwitch = pendingForcedSwitches.get(checkpoint)
      if (forcedSwitch) {
        pendingForcedSwitches.delete(checkpoint)
        if (activeSlot === forcedSwitch.from) {
          catalysts.onSwitch(activeSlot, checkpoint)
          motiveBuffs.onSwitch(activeSlot, checkpoint)
          activeSlot = forcedSwitch.to
          // This transition is part of Morgane's ultimate.
          switchReadyTick = 0
          weapon.setActiveSlot(activeSlot)
          recordSnapshot(checkpoint)
        }
      }
      if (incomingHits.delete(checkpoint)) {
        const actor = members.get(activeSlot)
        const passive = actor?.talentPassive
        const canBlock = actor?.characterId === '1505' && passive && (slotCooldowns[activeSlot].talentBlock ?? 0) <= checkpoint
        if (canBlock) {
          slotCooldowns[activeSlot].talentBlock = checkpoint + Number(passive.params[0]) * 10
          registerBuff({ id: 'cynthia_talent_block', name: passive.name, sourceSlot: activeSlot, sourceName: '馨西亚二世',
            targetSlot: activeSlot, startTick: checkpoint, endTick: checkpoint + 1, effects: {}, summary: '抵挡一次伤害' }, checkpoint)
        } else {
          const damage = clamp(formulaConfig.incomingHitHpFraction ?? 0, 0, 1)
          const needle = buffs.find((buff) => buff.id === 'firtho_needle_team_atk' && buff.startTick <= checkpoint && buff.endTick > checkpoint)
          const reduction = needle ? (members.get(needle.sourceSlot)?.talentPassive ? 0.15 : 0) +
            ((memberBySlot.get(needle.sourceSlot)?.constellation ?? 0) >= 1 ? 0.10 : 0) : 0
          catalysts.onTaken(activeSlot, checkpoint, damage * (1 - reduction))
          affixEffects.trigger(activeSlot, checkpoint, 'taken')
        }
      }
      if (next?.tick !== checkpoint) recordSnapshot(checkpoint)
      if (pendingDirectHits[0]?.tick !== checkpoint) pendingCheckpoints.delete(checkpoint)
    }
  }

  recordSnapshot(0)
  const exitWarnings = new Map<string, string>()

  const switchForeground = (slot: number, tick: number, visualTick: number, action?: ActionDef) => {
    const switched = activeSlot !== slot
    switchReadyTick = nextSwitchReadyTick(switchReadyTick, tick, switched, action)
    if (!switched) return
    if (rideStaminaTicks.size) {
      rideStaminaTicks.clear()
      staminaResumeTick = tick
    }
    catalysts.onSwitch(activeSlot, tick)
    motiveBuffs.onSwitch(activeSlot, tick)
    activeSlot = slot
    weapon.setActiveSlot(slot)
    morganeFlowerBursts.get(slot)?.(tick, visualTick)
  }

  const previousStepBySlot = new Map<number, RotationStep>()
  let boundaryIndex = 0
  const boundaries = replay?.inspectBoundaries ?? []
  for (const [index, step] of sortedSteps.entries()) {
    const previousStep = previousStepBySlot.get(step.slot)
    previousStepBySlot.set(step.slot, step)
    const build = team.find((m) => m.slot === step.slot)
    const computed = members.get(step.slot)
    const ch = build?.characterId ? CHARACTER_MAP.get(build.characterId) : null
    const catalogAction = ACTION_MAP.get(step.actionId)
    if (!build || !computed || !ch || !catalogAction) continue

    while (boundaries[boundaryIndex] && step.startTick >= boundaries[boundaryIndex].visualTick) {
      const boundary = boundaries[boundaryIndex++]
      const tick = calculationTick(boundary.visualTick)
      recordCheckpointsThrough(tick, boundary.visualTick)
      advanceWithResources(tick)
      recordSnapshot(tick, boundary.visualTick)
      boundary.capture(snapshots.at(-1)!)
    }
    const visualSpan = visualTimeline?.spans.get(step.id)
    const startTick = calculationTick(Math.max(0, Math.round(step.startTick)))
    recordCheckpointsThrough(startTick, step.startTick)
    advanceWithResources(startTick)

    const next = sortedSteps[index + 1]
    const nextInput = next && getActionFollowUpOffset(ACTION_MAP.get(next.actionId), step, next.slot, next.startTick)
    const detach = getDetachDurationTicks(catalogAction, formulaConfig, step)
    const interrupt = getInterruptDurationTicks(catalogAction, formulaConfig, step)
    const cardDuration = getActionCardTicks(catalogAction, formulaConfig, step)
    const followUpOffset = nextInput !== undefined && nextInput >= cardDuration ? nextInput : undefined
    const durationTicks = visualSpan ? calculationTick(visualSpan.endTick) - startTick
      : Math.min(followUpOffset ?? Infinity, getStepDurationTicks(catalogAction, formulaConfig, step))
    const cast = actionForBattle(catalogAction, durationTicks, weapon.values.primary[step.slot], teamStamina, build.constellation)
    const action = interrupt !== undefined ? cancelActionTail(cast, interrupt, {
      estimatedTimings: getEstimatedDirectHitTimings(cast, getEffectiveDurationTicks(catalogAction, formulaConfig, step.durationTicksOverride)),
      battleDuration: durationTicks,
    }) : detach !== undefined || followUpOffset === undefined || isCynthiaContinuation(cast.id)
      ? cast : cancelActionTail(cast, followUpOffset)
    const firthoHeldSkill = isFirthoHeldSkill(action)
    const visualPosition = visualSpan ? { visualStartTick: step.startTick, visualEndTick: visualSpan.endTick } : {}
    const endTick = startTick + durationTicks
    if (endTick > lastEndTick) lastEndTick = endTick
    if (step.interruptAtTicks !== undefined || step.detachAtRelease) {
      const manual = step.interruptAtTicks !== undefined
      const exit = interrupt ?? detach
      const followUp = sortedSteps.slice(index + 1).find(({ slot }) => slot === step.slot)
      if (exit === undefined) {
        exitWarnings.set(step.id, manual ? '打断时间超出该动作可设置的范围' : '该动作没有可用的脱手点')
      } else if (followUp?.startTick !== step.startTick + exit || !isDetachFollowUp(ACTION_MAP.get(followUp.actionId))) {
        exitWarnings.set(step.id, manual ? INTERRUPT_FOLLOW_UP : DETACH_FOLLOW_UP)
      }
    }
    const detachPosition = {
      ...(detach !== undefined && { detachDurationTicks: detach }),
      ...(interrupt !== undefined && { interruptDurationTicks: interrupt }),
    }

    const reactorBefore = slotReactor[step.slot]
    const autoEntry = action.id === ALF_MORGANE_ENTRY
    const morganeReturn = action.id === MORGANE_RETURN
    const mustReturnMorgane = activeSlot !== step.slot && morganeFlowerBursts.has(step.slot)
    const switchOnly = action.id === SWITCH_CHARACTER_ACTION_ID
    const displayTick = visualSpan && step.startTick
    const personal = lastCastBySlot.get(step.slot)
    const returningToRunningAction = activeSlot !== step.slot && isActionStillRunning(personal, startTick, displayTick)
    const foregroundCast = lastForegroundEvent?.actionId === SWITCH_CHARACTER_ACTION_ID
      ? lastCastBySlot.get(activeSlot) : lastForegroundEvent
    const autoEntryPayer = autoEntry ? morganeEntryPayer(lastForegroundEvent, step.slot, activeSlot,
      visualSpan ? step.startTick : startTick, !!visualSpan) : undefined
    const reactorPayer = autoEntryPayer ?? (action.skillType === 'ChainSkill' ? activeSlot : step.slot)
    const payerBefore = slotReactor[reactorPayer]
    const payerName = reactorPayer === step.slot ? undefined : memberBySlot.get(reactorPayer)?.characterId
    const reactorPayerName = (payerName && CHARACTER_MAP.get(payerName)?.name) || ch.name
    const ultBefore = slotUlt[step.slot]
    const isStunned = startTick >= enemyStunStartTick && startTick < enemyStunEndTick
    const stunBefore = isStunned
      ? getStunWindowGauge(enemy.maxStun, getStunRemainingTicks(startTick, enemyStunEndTick, stunLockEndTick), stunDurationTicks)
      : enemyStun

    const successfulParry = action.skillType === 'Parry'
    const dodging = action.skillType === 'Dodge'
    const isAshleyFinisher = action.id === ASHLEY_FINISHER_ID
    const autoFinisher = isAshleyFinisher && ashleyQuenchEndTicks[step.slot] === startTick
    const practiceWindow = action.gunaPractice ? gunaPracticeWindow(
      events.at(-1), step.slot, startTick, visualTimeline?.intervals,
    ) : undefined
    let blockedReason = chargeErrors.get(step.id) ?? action.combatUnavailableReason
    if (!blockedReason && switchOnly && activeSlot === step.slot) blockedReason = '该角色已经在前台'
    if (!blockedReason && autoEntry && autoEntryPayer === undefined) blockedReason = MORGANE_ENTRY_REQUIRED
    if (!blockedReason && morganeReturn && !mustReturnMorgane) blockedReason = MORGANE_RETURN_REQUIRED
    if (!blockedReason && !morganeReturn && mustReturnMorgane) blockedReason = MORGANE_SWITCH_REQUIRES_RETURN
    if (!blockedReason && switchOnly && lastForegroundEvent &&
        (lastForegroundEvent.interruptDurationTicks ?? lastForegroundEvent.detachDurationTicks) !== undefined &&
        (lastForegroundEvent.visualEndTick ?? lastForegroundEvent.endTick) === (visualSpan ? step.startTick : startTick)) {
      blockedReason = lastForegroundEvent.interruptDurationTicks === undefined ? DETACH_FOLLOW_UP : INTERRUPT_FOLLOW_UP
    }
    if (!blockedReason && action.skillId === `${ch.id}_dodge`) {
      const release = previousStep && getActionExitTicks(ACTION_MAP.get(previousStep.actionId), formulaConfig, previousStep)
      if (!previousStep || release === undefined || previousStep.startTick + release !== step.startTick) {
        blockedReason = '须在同一角色的脱手点或打断点使用闪避'
      }
    }
    if (!blockedReason && !previewWeaponResources && (action.requiredConstellation ?? 0) > build.constellation) {
      blockedReason = `需本性 ${action.requiredConstellation}`
    }
    if (!blockedReason && action.gunaPractice && (!practiceWindow || activeSlot !== step.slot ||
      (weapon.values.auxiliary[step.slot] <= 0 && !practiceWindow.enthusiasm))) {
      blockedReason = '需在古科动作的实践窗口内使用，并有学术预演或额外热忱可结算'
    }
    if (!blockedReason && !previewWeaponResources && startTick < lockedForegroundUntil) {
      blockedReason = '前一动作仍在持续蓄力或收招'
    }
    if (!blockedReason && !previewWeaponResources) {
      const previousCast = isPersistentChannel(action) ? latestChannelBySlot.get(step.slot) : foregroundCast
      if (returningToRunningAction && action.skillType === 'ChainSkill' && !autoEntry) {
        blockedReason = SWITCH_TARGET_ALREADY_ACTING
      } else if (overlapsSameSkill(previousCast, action, step.slot, startTick, displayTick)) {
        blockedReason = REPEATED_ACTION_OVERLAP
      } else if (!switchOnly && (displayTick ?? startTick) < (slotCardEnds.get(step.slot) ?? 0)) {
        blockedReason = followUpInputWarning(action, lastForegroundEvent,
          personal, step.slot, step.startTick) ?? SAME_SLOT_OVERLAP
      } else if (!switchOnly && personal && (displayTick ?? startTick) < startOfContinuation(personal, action, formulaConfig)) {
        blockedReason = '前一动作的续招输入尚未解锁'
      } else if (overlapsForeground(foregroundCast, step.slot, startTick, displayTick)) {
        blockedReason = action.skillType === 'Execution' ? EXECUTION_OVERLAP : FOREGROUND_OVERLAP
      }
    }
    const switchInputTick = switchInputReadyTick(switchReadyTick, action)
    if (!blockedReason && !previewWeaponResources && activeSlot !== step.slot && startTick < switchInputTick) {
      blockedReason = `切人冷却中（剩 ${((switchInputTick - startTick) / 10).toFixed(1)}s）`
    }
    if (!blockedReason && !previewWeaponResources && action.id === ALF_SLIDE_SWITCH &&
        !canStartAlfSlideSwitch(startTick, switchReadyTick, activeSlot === step.slot)) {
      blockedReason = '须在阿芙已在前台且能及时切人时使用'
    }
    if (!blockedReason && !previewWeaponResources && action.skillType !== 'ChainSkill' && !morganeReturn &&
      !(switchOnly && returningToRunningAction) &&
      requiresChainSkillOnSwitch(activeSlot, step.slot, slotReactor[activeSlot])) {
      blockedReason = SWITCH_REQUIRES_CHAIN
    }
    let resumedComboFrom: string | undefined
    if (!blockedReason && !previewWeaponResources && !autoFinisher && !switchOnly) {
      const foreground = lastForegroundEvent
      const priorInput = lastValidActionForSlot(events, step.slot, startTick, step.startTick)
      const priorBasic = ch.id === '1007' && action.skillType === 'BasicAttack'
        ? lastValidActionForSlot(events, step.slot, startTick, step.startTick, true) : priorInput
      blockedReason = followUpInputWarning(action, foreground, priorInput, step.slot, step.startTick) ??
        stateGateWarning(action, buffs, step.slot, startTick) ?? weaponResourceWarning(action, {
        primary: weapon.values.primary[step.slot],
        secondary: weapon.values.secondary[step.slot],
        auxiliary: weapon.values.auxiliary[step.slot], reserve: weapon.values.reserve[step.slot],
      })
      const previous = comboPredecessor(foreground, priorBasic)
      const linked = continuesCombo(action, previous, startTick, step.startTick, formulaConfig)
      if (!blockedReason && action.enforceCombo && !linked) blockedReason = '需在前置动作后衔接'
      if (linked && (foreground?.slot !== step.slot || foreground.actionId === SWITCH_CHARACTER_ACTION_ID)) resumedComboFrom = previous?.stepId
    }
    if (!blockedReason && action.skillType === 'ChainSkill' && !autoEntry && !previewWeaponResources &&
      activeSlot === step.slot && memberBySlot.size > 1) {
      blockedReason = '该角色当前已在前台，需切人触发奇袭技'
    }
    if (!blockedReason && action.reactorCost > payerBefore) {
      blockedReason = `${reactorPayerName}反应釜未满（${payerBefore.toFixed(1)}/${action.reactorCost}）`
    }
    if (!blockedReason && action.ultCost > slotUlt[step.slot] && !replay?.analyzeUltimateRequirements) {
      blockedReason = `绝技能量不足（当前 ${slotUlt[step.slot].toFixed(1)}/${action.ultCost}）`
    }
    const dodgeVisualTick = step.startTick + (action.dodgeStaminaSpendTick ?? 0)
    const dodgeSpendTick = action.dodgeStaminaSpendTick === undefined ? startTick
      : visualSpan ? calculationTick(dodgeVisualTick) : startTick + action.dodgeStaminaSpendTick
    if (!blockedReason && action.staminaThreshold !== undefined &&
        !canUseStamina(staminaAfterRecovery(teamStamina, startTick, dodgeSpendTick, staminaResumeTick), action.staminaThreshold)) {
      blockedReason = '战术耐力不足'
    }
    if (!blockedReason && (action.requiresStunned || action.skillType === 'Execution') && startTick < executionReadyTick) {
      blockedReason = `处决冷却中（剩 ${((executionReadyTick - startTick) / 10).toFixed(1)}s）`
    }
    if (blockedReason || switchOnly) {
      if (blockedReason) {
        warnings.push({ tick: startTick, stepId: step.id, message: `${ch.name} ${action.name}: ${blockedReason}` })
        if (replay?.stopOnWarning?.(blockedReason)) break
      }
      const event: TimelineEventResult = {
        stepId: step.id, slot: step.slot, characterId: ch.id, characterName: ch.name,
        actionId: action.id, actionName: action.name, shortName: action.shortName, skillType: action.skillType,
        element: action.element, startTick, endTick, durationTicks, damage: 0,
        ...(CHARGE_SEGMENT_MAP.get(action.id)?.nextOffset !== undefined && { chargePreparation: true }),
        ...visualPosition,
        ...detachPosition,
        breakdown: {
          pipeline: action.pipeline, sourceStat: 0, defenseRatio: 0, postDefBase: 0,
          effectiveScale: 0, generalDmgMult: 1, elemDmgMult: 1, resNetMult: 1, critOrAmpMult: 1,
          stage2Mult: 1, stage3FinalMult: 1, expectedDamage: 0, nonCritDamage: 0, critDamage: 0,
        },
        isStunnedHit: false, reactorBefore, reactorAfter: reactorBefore, ultBefore, ultAfter: ultBefore,
        stunBefore: Math.round(stunBefore), stunAfter: Math.round(stunBefore),
        stunApplied: 0, stunPotentialWhileStunned: 0,
        warnings: blockedReason ? [blockedReason] : [],
        weaponResourceBlocked: !!blockedReason && !action.combatUnavailableReason, activeBuffs: [],
      }
      events.push(event)
      if (!blockedReason) {
        switchForeground(step.slot, startTick, step.startTick)
        lastForegroundEvent = event
        recordSnapshot(startTick, visualPosition.visualStartTick)
      }
      pendingCheckpoints.add(endTick)
      continue
    }
    if (action.locksForeground || action.skillType === 'Ultimate') lockedForegroundUntil = endTick
    else if (action.chargeStages?.length) {
      const hold = getForegroundLockTicks(action, durationTicks)
      lockedForegroundUntil = visualSpan ? calculationTick(step.startTick + hold) : startTick + hold
    }
    if (gunaSlot !== undefined && (activeSlot === gunaSlot || step.slot === gunaSlot)) {
      if (practiceWindow) {
        weapon.values.secondary[gunaSlot] = clamp(weapon.values.secondary[gunaSlot] + weapon.values.auxiliary[gunaSlot],
          0, weapon.maxima.secondary[gunaSlot])
        weapon.values.primary[gunaSlot] = clamp(weapon.values.primary[gunaSlot] + (practiceWindow.enthusiasm ?? 0),
          0, weapon.maxima.primary[gunaSlot])
      }
      weapon.clearTrack(gunaSlot, 'auxiliary')
    }
    switchForeground(step.slot, startTick, step.startTick, autoEntry ? action : undefined)
    if (action.skillType === 'Ultimate') {
      queueActionEvent(endTick, visualSpan?.endTick ?? endTick, () => { switchReadyTick = 0 })
      pendingDirectHits.sort((a, b) => a.visualTick - b.visualTick)
    }
    const pendingQuenchEnd = ashleyQuenchEndTicks[step.slot]
    const pausesQuench = action.id === '1501_15014102_ChargeAttack' && build.constellation >= 2 &&
      pendingQuenchEnd !== undefined && startTick < pendingQuenchEnd
    if (pausesQuench) {
      ashleyQuenchEndTicks[step.slot] = pendingQuenchEnd + durationTicks
      ashleyQuenchSchedules[step.slot]?.(pendingQuenchEnd + durationTicks)
      for (const buff of [...buffs, ...buffSpans]) {
        if (buff.id === ASHLEY_QUENCH_BUFF_ID && buff.sourceSlot === step.slot && buff.endTick === pendingQuenchEnd) {
          buff.endTick += durationTicks
        }
      }
    }
    // A teammate's ultimate can mask the challenge clock while the roll continues in the background.
    const rollsForSugar = isCynthiaRoll(action)
    const resourceChanges = rollsForSugar ? cynthiaRollSugarChanges(visualSpan?.duration ?? durationTicks) : action.weaponResources ?? []
    const additionalResources: WeaponResourceChange[] = []
    if (build.constellation >= 2 && action.id === '1501_15014002_SelfSkill') {
      additionalResources.push({ track: 'auxiliary', delta: 40, tick: durationTicks })
    }
    if (build.constellation >= 2 && action.id === '1501_15014201_SelfSkill') {
      additionalResources.push({ track: 'secondary', delta: 60 })
    }
    if (build.constellation >= 1 && action.id === '1503_15032101_ChainSkill') {
      additionalResources.push({ track: 'primary', delta: 120 })
    }
    if (build.constellation >= 2 && (action.skillId === '15034011' || action.skillId === '15034021') &&
        (slotCooldowns[step.slot].rexRageRefund ?? 0) <= startTick) {
      additionalResources.push({ track: 'primary', delta: 60 })
      slotCooldowns[step.slot].rexRageRefund = startTick + 100
    }
    const timeAdjustsResources = visualSpan && action.timeStopMaskTicks === undefined && resourceChanges.length && !hasVariableResourceTiming(action)
    const doublesPetals = build.constellation >= 4 && action.characterId === '1504' && action.skillType === 'BasicAttack'
    const durationAdjusted = rollsForSugar || timeAdjustsResources || doublesPetals || additionalResources.length
      ? { ...action, weaponResources: [
          ...resourceChanges.map((change) => ({ ...change,
            tick: timeAdjustsResources ? calculationTick(step.startTick + (change.tick ?? 0)) - startTick : change.tick,
            delta: doublesPetals && change.track === 'primary' && (change.delta ?? 0) > 0 ? change.delta! * 2 : change.delta,
          })), ...additionalResources,
        ] }
      : action
    const weaponPrimaryBeforeCast = weapon.values.primary[step.slot]
    if (visualSpan && action.slowChargeRate !== undefined && action.chargeTicks && resourceChanges.length) {
      const release = step.startTick + action.chargeTicks
      const releaseTick = calculationTick(release)
      // Several visual ticks can share a battle tick. Pay exactly on the release, after any earlier visuals.
      weapon.apply({ ...durationAdjusted, weaponResources: [] }, step.slot, startTick, durationTicks)
      queueActionEvent(releaseTick, release, () => {
        weapon.apply({ ...action, weaponResources: resourceChanges.map((change) => ({ ...change, tick: 0 })) },
          step.slot, releaseTick, 0)
      })
      pendingDirectHits.sort((a, b) => a.visualTick - b.visualTick)
    } else {
      weapon.apply(pausesQuench ? { ...durationAdjusted, suppressRegenTrack: 'primary' } : durationAdjusted,
        step.slot, startTick, durationTicks)
    }
    if (action.gunaPracticeWindow) {
      const expires = visualSpan ? calculationTick(step.startTick + action.gunaPracticeWindow.endTick)
        : startTick + action.gunaPracticeWindow.endTick
      weapon.expireTrack(step.slot, 'auxiliary', Math.min(expires, endTick + 1))
    }
    const stepWarnings: string[] = []

    if (action.reactorCost > 0) slotReactor[reactorPayer] -= action.reactorCost
    const reactorPayment = action.reactorCost > 0
      ? { slot: reactorPayer, characterName: reactorPayerName, before: payerBefore, after: slotReactor[reactorPayer] }
      : undefined
    if (action.ultCost > 0) changeUltimateEnergy(step.slot, -action.ultCost)

    if (action.requiresStunned || action.skillType === 'Execution') {
      const assumesExecutionWindow = action.skillType === 'Execution' && replay?.allowExecutionOutsideStun?.(step.id)
      const inRequiredPhase = isStunned && (action.skillType !== 'Execution' || startTick < enemyStunPhaseEndTick)
      if (!inRequiredPhase && !assumesExecutionWindow) {
        stepWarnings.push('处决技要求敌人处于晕眩状态')
      } else if (isStunned && executedInCurrentStun) {
        stepWarnings.push('本次晕眩周期已施放过处决技（单次破韧仅可处决 1 次）')
      } else {
        executionReadyTick = startTick + Math.round((enemy.executionCooldownSec ?? 0) * 10)
        if (isStunned) {
          executedInCurrentStun = true
          // 处决期间眩晕条完全锁定暂停倒计时（处决动画不消耗剩余晕眩时间）
          stunLockEndTick = endTick
          enemyStunEndTick += durationTicks
          if (startTick < enemyStunPhaseEndTick) enemyStunPhaseEndTick += durationTicks
        }
      }
    }

    if (action.cooldownTicks > 0) {
      const cdEnd = slotCooldowns[step.slot][action.skillType] ?? 0
      if (startTick < cdEnd) {
        stepWarnings.push(`${action.name} 冷却未就绪（剩余 ${((cdEnd - startTick) / 10).toFixed(1)}s）`)
      }
      slotCooldowns[step.slot][action.skillType] = startTick + action.cooldownTicks
    }

    const applyStamina = (tick: number, pausesRecovery: boolean) => {
      teamStamina = clamp(teamStamina - action.staminaCost, 0, TEAM_STAMINA_MAX)
      if (pausesRecovery) staminaResumeTick = Math.max(staminaResumeTick, endTick)
      if (teamStamina > 0 && action.staminaCost < 0) staminaResumeTick = tick
      else if (teamStamina === 0 && action.staminaCost > 0) staminaResumeTick = tick + 20
    }
    if (action.id === CORDELIA_RIDE && action.staminaCost > 0) {
      const rideEnd = startTick + action.staminaCost / CORDELIA_STAMINA_PER_TICK
      staminaResumeTick = Math.max(staminaResumeTick, rideEnd)
      for (let tick = startTick + 1; tick <= rideEnd; tick++) {
        rideStaminaTicks.add(tick)
        pendingCheckpoints.add(tick)
      }
    } else if (action.staminaCost < 0 && action.staminaRecoveryTick !== undefined) {
      if (action.staminaRecoveryTick <= durationTicks) {
        const tick = startTick + action.staminaRecoveryTick
        queueActionEvent(tick, visualTickFromCalculation(tick, visualTimeline?.intervals, 'before'), () => {
          teamStamina = clamp(teamStamina - action.staminaCost, 0, TEAM_STAMINA_MAX)
          staminaResumeTick = tick
        })
      }
    } else if (action.dodgeStaminaSpendTick !== undefined) {
      queueActionEvent(dodgeSpendTick, dodgeVisualTick, () => {
        applyStamina(dodgeSpendTick, true)
        if (!stepWarnings.length) affixEffects.trigger(step.slot, dodgeSpendTick, 'stamina', action)
      })
    } else if (action.staminaCost !== 0) applyStamina(startTick, dodging)

    if (!stepWarnings.length && !action.gunaPractice && !morganeReturn) {
      if (!dodging) catalysts.onCast(step.slot, action, startTick, endTick)
      if (action.id === '1006_10068011_Ultimate' && build.constellation >= 6) {
        // Public atoms 51006602/3 activate buff 100610 for 5 seconds and return 15 every 250 ms.
        registerBuff({ id: 'lorin_street_experience', name: '街头经验回复', sourceSlot: step.slot, sourceName: ch.name,
          targetSlot: step.slot, startTick, endTick: startTick + 50, nextPulseTick: startTick + 2.5, hidden: true,
          periodicWeaponResource: { interval: 2.5, gain: { track: 'secondary', delta: 15 } }, effects: {},
          summary: '每 0.25 秒回复 15 点街头经验 · 5 秒' }, startTick)
      }
      if (action.id === '1507_15075001_Execution') weapon.applyChange(step.slot, startTick, { track: 'primary', delta: 30 })
      if (action.staminaCost > 0 && action.dodgeStaminaSpendTick === undefined) affixEffects.trigger(step.slot, startTick, 'stamina', action)
      if (successfulParry) {
        affixEffects.trigger(step.slot, startTick, 'parry', action)
        constellationEffects.onParry(step.slot, startTick)
      }
      if (isPerfectDodgeAction(action)) affixEffects.trigger(step.slot, startTick, 'dodge', action)
      if (successfulParry) releaseEquipment.onCast({ build, action, computed, tick: startTick, frontSlot: activeSlot,
        stats: buildRuntimeStats(computed.stats, buffs, step.slot, startTick).stats })
    }

    let consumedUltimateDmg = 0
    // Trigger action start buffs
    if (!stepWarnings.length && !successfulParry && !dodging && !action.gunaPractice && !morganeReturn) {
      if (action.characterId === '1509' && action.ultCost > 0) {
        consumedUltimateDmg = affixEffects.consumeTinsleyUltimateBonus(step.slot, startTick, expireBuff)
      }
      triggerBuiltinBuffs(buffs, (buff) => registerBuff(buff, startTick), startTick, step.slot, build, action, computed)
      if (action.skillType === 'ChainSkill' && enemy.envChainDamageBuff) {
        const { amount, durationSec } = enemy.envChainDamageBuff
        registerBuff({
          id: 'environment_chain_damage', name: '奇袭增伤', sourceSlot: step.slot, sourceName: enemy.name,
          targetSlot: step.slot, startTick, endTick: startTick + Math.round(durationSec * 10),
          effects: { allDmg: amount }, summary: `伤害 +${Math.round(amount * 100)}% · ${durationSec} 秒`,
        }, startTick)
      }
      if (action.teamBuff && !action.teamBuff.afterLastHit) {
        const { name, summary, effects, durationTicks } = action.teamBuff
        registerBuff({ id: action.skillId, name, summary, effects, sourceSlot: step.slot, sourceName: ch.name,
          targetSlot: 'team', startTick, endTick: startTick + durationTicks }, startTick)
      }
      affixEffects.trigger(step.slot, startTick, 'cast', action)
      const skillReactorGain = affixEffects.actionReactorGain(step.slot, 'cast', action,
        autoFinisher ? ASHLEY_AUTO_FINISHER_COMMAND_ID : action.skillId)
      if (skillReactorGain) grantReactorEnergy(step.slot, skillReactorGain)
      affixEffects.beginSkillReactorCast(step.slot, action)
      const constellationUlt = constellationEffects.onCast(step.slot, action, startTick, endTick)
      if (constellationUlt) changeUltimateEnergy(step.slot, constellationUlt)
      if (firthoHeldSkill && build.constellation >= 4) {
        const chargeTicks = Math.min(16, getChargeDurationTicks(action, endTick - startTick))
        for (let elapsed = 2; elapsed <= chargeTicks; elapsed += 2) {
          scheduleTalentEnergy({ slot: step.slot, tick: startTick + elapsed, energy: 2, ultimate: true })
        }
      }
      motiveBuffs.onCast(step.slot, action, startTick)
      const kiteRefund = releaseEquipment.onCast({ build, action, computed, tick: startTick, frontSlot: activeSlot,
        stats: buildRuntimeStats(computed.stats, buffs, step.slot, startTick).stats })
      if (kiteRefund) changeUltimateEnergy(step.slot, kiteRefund)
      talentEffects.onCast(step.slot, action, startTick, weaponPrimaryBeforeCast)
      if (action.id === ASHLEY_QUENCH_ACTION_ID) {
        ashleyQuenchEndTicks[step.slot] = getAshleyQuenchEndTick(startTick)
      }
    }

    // Compute live runtime stats
    const openingStats = buildRuntimeStats(computed.stats, buffs, step.slot, startTick, action.element)
    const { activeInfos, catalystMods, targetDamageTakenPct } = openingStats
    const liveStats = catalysts.hitStats(step.slot, action, startTick, openingStats.stats)
    openingStats.stats = liveStats
    if (computed.activeSuitId === '2' && !computed.suitThresholdMet && liveStats.ampRate >= 0.5) liveStats.ampMult += 0.288
    if (isAshleyFinisher) {
      ashleyQuenchEndTicks[step.slot] = undefined
      ashleyQuenchSchedules[step.slot] = undefined
      for (const buff of [...buffs, ...buffSpans]) {
        if (buff.id === ASHLEY_QUENCH_BUFF_ID && buff.sourceSlot === step.slot && buff.endTick > startTick) {
          buff.endTick = startTick
        }
      }
    }
    const skillLevelIndex = getActionSkillLevelIndex(action, build, replay?.effectiveSkillLevel)
    const baseScale = action.scalesLv1To20[skillLevelIndex] ?? action.scalesLv1To20[0] ?? 1
    const visualStart = visualPosition.visualStartTick ?? startTick
    const visualDuration = (visualSpan?.endTick ?? endTick) - visualStart
    const ownPause = visualTimeline?.intervals.find(({ stepId, slowRate }) => stepId === step.id && slowRate === undefined)
    // A teammate's mask can compress the battle clock without moving this action's estimated hits on the timeline.
    const estimatesUseVisualClock = visualSpan && !ownPause && action.hitTimingClock !== 'battle'
    // Detaching frees the lane without changing when the original action's hits land.
    const originalDuration = detach !== undefined ? getEffectiveDurationTicks(action, formulaConfig, step.durationTicksOverride) : undefined
    const estimatedTimings = getEstimatedDirectHitTimings(action, originalDuration ??
      (estimatesUseVisualClock ? visualDuration : durationTicks))
    const executionPaused = action.skillType === 'Execution' && (visualSpan?.duration === 0 || step.timeBasis === 'battle')
    const cinematicUltimateHits = action.skillType === 'Ultimate' && action.timeStopMaskTicks !== undefined &&
      durationTicks === 0 && !action.hitsContinueAfterAction
    const rawTimings = action.directHitTimings ?? estimatedTimings
    // The previous execution offsets were measured in battle ticks. Settle them in order at the end of the pause.
    const timings = executionPaused ? rawTimings?.map((timing) => ({ ...timing, tick: visualDuration }))
      : cinematicUltimateHits ? rawTimings?.map((timing) => ({ ...timing, tick: 0 })) : rawTimings
    const battleHitClock = !executionPaused && (cinematicUltimateHits || action.hitTimingClock === 'battle' ||
      (!action.directHitTimings && !estimatesUseVisualClock && Boolean(estimatedTimings)))
    const hitDuration = originalDuration ?? (battleHitClock ? durationTicks : visualDuration)
    const directTimings = !stepWarnings.length && timings?.length &&
      (action.hitsContinueAfterAction || timings.every(({ tick }) => tick <= hitDuration))
      ? timings : undefined
    const canBuildPursuit = !stepWarnings.length && !successfulParry && (action.pipeline === 'normal_direct' ||
      action.pipeline === 'followup_direct' || action.pipeline === 'true_damage')
    const canDischargeOverload = trackOverload && !stepWarnings.length && (canBuildPursuit || action.pipeline === 'element_abnormal')
    const buildupHits = action.buildupHits ?? [[0, action.resonanceGain, 1]]
    const resonanceAtLevel = (index: number, base: number) => {
      const curve = action.resonanceByHitLevel?.[index]
      return curve?.[skillLevelIndex] ?? curve?.[0] ?? base
    }
    const canAccumulateResonance = buildupHits.some(([, resonance], index) => resonanceAtLevel(index, resonance) > 0)
    const fallbackHits: Array<{ resonanceGain: number; hasDamageScale: boolean }> = []
    let weightedDefenseLoss = 0
    let hitWeight = 0
    let actionPursuit = enemyPursuit
    if (canBuildPursuit && !directTimings) {
      const canBuildResonance = !catalystMods.blockStunAndResonance && canAccumulateResonance
      const resonanceMultiplier = canBuildResonance
        ? getResonanceEfficiencyMultiplier((liveStats.resonanceEfficiency ?? 0) + catalystMods.resonanceRateBonus)
        : 1
      for (const [index, [pursuit, baseResonance, weight]] of buildupHits.entries()) {
        const resonance = resonanceAtLevel(index, baseResonance)
        const targetRate = getTargetResonanceRate(action.pipeline, isStunned, actionPursuit)
        const resonanceGain = canBuildResonance && resonance > 0
          ? getHitResonanceGain(resonance, resonanceMultiplier, targetRate) : 0
        if (canDischargeOverload || resonanceGain > 0) {
          fallbackHits.push({ resonanceGain, hasDamageScale: weight > 0 })
        }
        if (isStunned) {
          weightedDefenseLoss += actionPursuit * weight
          hitWeight += weight
        }
        actionPursuit = addPursuit(actionPursuit, liveStats.breakBoost, pursuit)
      }
      enemyPursuit = actionPursuit
    }

    const equipmentHitModifiers = (hitTick: number, stats: StatMap, hitAction = action, damageId?: number) => {
      const modifiers = releaseEquipment.hitModifiers(
        build, hitAction, hitTick, stats, catalysts.getHealthRatio(step.slot, hitTick), members,
        (slot) => {
          const base = members.get(slot)?.stats
          return base ? buildRuntimeStats(base, buffs, slot, hitTick).stats.atk : 0
        },
      )
      return { ...modifiers, extraGeneralDmgPct: modifiers.extraGeneralDmgPct +
        talentEffects.extraSkillDamage(step.slot, hitAction, hitTick, damageId) }
    }
    // Calculate Direct Action Damage
    const motiveHitStats = motiveBuffs.hitStats(step.slot, startTick, liveStats, activeSlot,
      catalysts.getHealthRatio(step.slot, startTick))
    const specialHitStats = constellationEffects.hitStats(step.slot, action, startTick, consumedUltimateDmg
      ? { ...motiveHitStats, ultDmg: motiveHitStats.ultDmg + consumedUltimateDmg } : motiveHitStats)
    const hitInput = {
      modeMultiplier,
      pipeline: action.pipeline,
      attackerLevel: build.level,
      sourceStat: motiveHitStats.atk,
      baseScale,
      element: action.element,
      skillType: action.skillType,
      isAssistantAttack: action.isAssistantAttack,
      stats: directTimings ? specialHitStats : affixEffects.hitStats(step.slot, action, specialHitStats, enemyHpRatio()),
      enemy: enemyWithResistanceDebuffs(action.element, startTick),
      isStunned,
      nonBreakCoefficient: ch.nonBreakCoefficient,
      targetDefenseLoss: hitWeight > 0 ? weightedDefenseLoss / hitWeight : actionPursuit,
      targetDamageTakenPct,
      isCrit: 'expected' as const,
      captureNonBreakDamage: formulaConfig.captureActionDetails || replay?.trackNonBreakSlots?.has(step.slot),
      ...equipmentHitModifiers(startTick, liveStats),
    }
    const breakdown = calculateHitDamage(hitInput)

    const hitDamage = !stepWarnings.length && action.hitCount > 0 ? breakdown.expectedDamage : 0
    if (stepWarnings.length || action.hitCount === 0) {
      breakdown.expectedDamage = 0
      breakdown.critDamage = 0
      breakdown.nonCritDamage = 0
    }
    if (!directTimings) {
      directDamage += hitDamage
      if (hitDamage > 0) reportKill(step.slot, startTick)
      slotDamage[step.slot] = (slotDamage[step.slot] ?? 0) + hitDamage
      if (isStunned) stunWindowDamage += hitDamage
    }

    // Separate hit grants from fixed refunds and actions with unverified timings.
    const timedReactor = directTimings?.reduce((total, hit) => total + (hit.reactorGain ?? 0), 0) ?? 0
    const timedUlt = directTimings?.some((hit) => hit.ultGain !== undefined)
    const timedStun = directTimings?.some((hit) => hit.stunGain !== undefined)
    const fixedReactor = action.reactorGain - timedReactor
    const skillHitReactor = affixEffects.actionReactorGain(step.slot, 'hit', action)
    const normalTalentReactor = !directTimings && hitDamage > 0 && action.skillType === 'BasicAttack'
      ? talentReactorGain(step.slot, startTick, 'basicReactor') : 0
    const catalystReactor = !directTimings && !dodging && action.element === '燃烧' ? catalystMods.reactorGainOnHit : 0
    if (!stepWarnings.length) {
      grantHitEnergy(step.slot, successfulParry ? enemy.parryReactorGain ?? 0 :
        (Math.abs(fixedReactor) > 0.00051 ? fixedReactor : 0) + catalystReactor + normalTalentReactor +
          (!directTimings && hitDamage > 0 ? skillHitReactor * action.hitCount +
            affixEffects.firstSkillHitReactorGain(step.slot, startTick, action) : 0),
        timedUlt ? 0 : action.ultGain, liveStats.ultChargeEff)
    }

    const stunPotential = !timedStun && !stepWarnings.length && !catalystMods.blockStunAndResonance && action.stunGain > 0
      ? estimateActionStunGain(action, liveStats.stunGainRate ?? 0, enemy)
      : 0
    const stunApplied = applyEnemyStun(step.slot, stunPotential, endTick)

    for (const msg of stepWarnings) {
      warnings.push({ tick: startTick, stepId: step.id, message: `${ch.name} ${action.name}: ${msg}` })
    }
    if (replay?.stopOnWarning && stepWarnings.some(replay.stopOnWarning)) break

    let reactorAfter = slotReactor[step.slot]
    const event: TimelineEventResult = {
      stepId: step.id,
      slot: step.slot,
      characterId: ch.id,
      characterName: ch.name,
      actionId: action.id,
      actionName: action.name,
      shortName: action.shortName,
      skillType: action.skillType,
      element: action.element,
      startTick,
      endTick,
      durationTicks,
      ...visualPosition,
      ...detachPosition,
      ...(resumedComboFrom && { resumedComboFrom }),
      ashleyQuenchEndTick: pausesQuench ? ashleyQuenchEndTicks[step.slot] : undefined,
      damage: directTimings ? 0 : hitDamage,
      breakdown,
      ...(formulaConfig.captureActionDetails && !stepWarnings.length && {
        calculation: actionDamageCalculation(hitInput, breakdown, activeInfos),
      }),
      isStunnedHit: isStunned,
      reactorBefore: Number(reactorBefore.toFixed(1)),
      reactorAfter: Number(slotReactor[step.slot].toFixed(1)),
      reactorPayment,
      ultBefore: Number(ultBefore.toFixed(1)),
      ultAfter: Number(slotUlt[step.slot].toFixed(1)),
      stunBefore: Math.round(stunBefore),
      stunAfter: Math.round(isStunned ? stunBefore : enemyStun),
      stunApplied,
      stunPotentialWhileStunned: isStunned ? stunPotential : 0,
      selfCheckNote: autoFinisher ? '共燃于烬在淬火结束时自动触发' : undefined,
      warnings: stepWarnings,
      matchedRuleId: step.matchedRuleId,
      matchedRuleLabel: step.matchedRuleLabel,
      activeBuffs: activeInfos,
    }
    events.push(event)
    if (!stepWarnings.length) {
      for (const { offset, amount } of affixEffects.skillFrameReactorGains(step.slot, action)) {
        const visibleDuration = detach !== undefined
          ? getEffectiveDurationTicks(catalogAction, formulaConfig, step.durationTicksOverride)
          : visualSpan ? visualSpan.endTick - step.startTick : durationTicks
        if (offset > visibleDuration) continue
        const apply = () => {
          const before = slotReactor[step.slot]
          grantReactorEnergy(step.slot, amount)
          reactorAfter += slotReactor[step.slot] - before
          event.reactorAfter = Number(reactorAfter.toFixed(1))
        }
        if (offset === 0) apply()
        else {
          const visualTick = step.startTick + offset
          const tick = visualSpan ? calculationTick(visualTick) : startTick + offset
          queueActionEvent(tick, visualTick, apply)
          pendingDirectHits.sort((left, right) => left.visualTick - right.visualTick)
        }
      }
      if (isPersistentChannel(action)) latestChannelBySlot.set(step.slot, event)
      slotCardEnds.set(step.slot, visualSpan?.cardEndTick ??
        (executionPaused ? endTick : Math.max(endTick, startTick + cardDuration)))
      lastCastBySlot.set(step.slot, event)
      lastForegroundEvent = event
    }
    if (!stepWarnings.length && action.skillType === 'ChainSkill') triggerGrimmWarmup(event)

    if (!directTimings) {
      const qualifiesForOverload = canDischargeOverload && hitDamage > 0
      for (const { resonanceGain, hasDamageScale } of fallbackHits) {
        if (qualifiesForOverload && hasDamageScale) {
          overloadEvents.push({ tick: startTick, visualTick: visualStart, order: overloadOrder++ })
        }
        resolveResonanceBuildup(event, build, openingStats, resonanceGain, startTick, visualStart, isStunned)
      }
      if (qualifiesForOverload) {
        // Untimed attacks share the same tick used for their aggregated direct damage.
        for (let index = fallbackHits.length; index < action.hitCount; index++) {
          overloadEvents.push({ tick: startTick, visualTick: visualStart, order: overloadOrder++ })
        }
      }
      event.reactorAfter = Number(slotReactor[step.slot].toFixed(1))
    }
    if (!stepWarnings.length && !successfulParry && !action.gunaPractice) {
      if (!directTimings && hitDamage > 0) applyCharacterHitEffects(action, build, step.slot, startTick)
      if (!directTimings && action.teamShield) applyTeamShield(build, computed, startTick, action, event)
      if (!directTimings && hitDamage > 0 && action.element === '燃烧') resolveRoseBlooms(startTick, step.id)
      afterCharacterAction(action, build, step.slot, startTick, endTick, hitDamage > 0)
      if (!directTimings && hitDamage > 0) {
        affixEffects.trigger(step.slot, startTick, 'hit', action, action.hitCount)
        constellationEffects.onHit(step.slot, action, startTick, 0)
        motiveBuffs.onHit(step.slot, action, startTick, action.hitCount)
        talentEffects.onHit(step.slot, action, startTick)
        releaseEquipment.onHit({ build, action, computed, tick: startTick, frontSlot: activeSlot, stats: liveStats }, action.hitCount)
        catalysts.onHit(step.slot, action, startTick, action.hitCount)
      }
    }

    if (directTimings) {
      const hitAction = action
      const hits: NonNullable<TimelineEventResult['directHits']> = []
      const morganeUltimate = hitAction.id === MORGANE_ULTIMATE
      let morganeDetonationPending = hitAction.id === '1507_15071071_pain_ChargeAttack'
      const roseFinisher = hitAction.id === '1504_15044002_SelfSkill'
      const isCordeliaBasic = /^(10111011|10111021|10111031|10111041)$/.test(hitAction.skillId)
      const conditionalHits = hitAction.id === '1505_15051051_BasicAttack'
        ? cynthiaFinisherSweetnessHit
        : hitAction.characterId === '1505' && hitAction.skillId === '15051041' && build.constellation >= 6 ? cynthiaRollSweetnessHit : undefined
      let ultAfter = slotUlt[step.slot]
      let mainHitCount = 0
      event.directHits = hits
      event.isStunnedHit = false
      type Hit = { scale: number; pursuit: number; resonance: number; timing: ActionHitTiming; backgroundEffect?: string }
      const batches = new Map<number, Hit[]>()
      const ownPauseEnd = ownPause?.endTick ?? visualStart
      for (const [index, timing] of directTimings.entries()) {
        const visualTick = !battleHitClock ? visualStart + timing.tick : timing.tick === 0 ? ownPauseEnd
          : visualTickFromCalculation(startTick + timing.tick, visualTimeline?.intervals, 'before')
        const scale = timing.scales[skillLevelIndex] ?? timing.scales[0]
        const [pursuit, baseResonance] = buildupHits[index] ?? [0, 0]
        const backgroundEffect = morganeUltimate && timing.damageId !== undefined
          ? morganeFlowerEffects.get(timing.damageId)
          : undefined
        const hit = { scale, pursuit, resonance: resonanceAtLevel(index, baseResonance), timing, backgroundEffect }
        const batch = batches.get(visualTick)
        if (batch) batch.push(hit)
        else batches.set(visualTick, [hit])
      }
      if (hitAction.id === '1014_1014400201_release_SelfSkill' && build.constellation >= 1) {
        // Reserve the ticks before advancing across a long gap that contains both the shield and its heals.
        const shieldTick = calculationTick(batches.keys().next().value!)
        planHealingPulses(shieldTick + 10, shieldTick + 100)
      }
      const settleHits = (tick: number, visualTick: number, batch: readonly Hit[], effectAction = hitAction,
        quenchPulse = false) => {
        const attachedHit = effectAction !== hitAction
        const reactorBeforeHit = slotReactor[step.slot]
        const ultBeforeHit = slotUlt[step.slot]
        const current = buildRuntimeStats(computed.stats, buffs, step.slot, tick, effectAction.element, quenchPulse)
        if (computed.activeSuitId === '2' && !computed.suitThresholdMet && current.stats.ampRate >= 0.5) current.stats.ampMult += 0.288
        let batchDamage = 0
        let landedHits = 0
        let stunnedDamage = 0
        const firstBatch = mainHitCount === 0 && !attachedHit
        const canBuildOnHit = canBuildPursuit && !current.catalystMods.blockStunAndResonance &&
          (canAccumulateResonance || batch.some(({ resonance }) => resonance > 0))
        const efficiency = canBuildOnHit
          ? getResonanceEfficiencyMultiplier((current.stats.resonanceEfficiency ?? 0) + current.catalystMods.resonanceRateBonus)
          : 1
        for (const [index, hit] of batch.entries()) {
          const { scale, pursuit, resonance, timing } = hit
          const { reactorGain = 0, ultGain = 0, stunGain = 0 } = timing
          const stunned = tick >= enemyStunStartTick && tick < enemyStunEndTick
          const pipeline = timing.pipeline ?? hitInput.pipeline
          const defenseLossBeforeHit = enemyPursuit
          const targetRate = getTargetResonanceRate(pipeline, stunned, defenseLossBeforeHit)
          if (canBuildPursuit) enemyPursuit = addPursuit(enemyPursuit, current.stats.breakBoost, pursuit)
          const motiveStats = motiveBuffs.hitStats(step.slot, tick, current.stats, activeSlot,
            catalysts.getHealthRatio(step.slot, tick))
          const baseStats = catalysts.hitStats(step.slot, effectAction, tick, motiveStats)
          const hitIndex = attachedHit ? 0 : mainHitCount++
          const specialStats = constellationEffects.hitStats(step.slot, effectAction, tick, consumedUltimateDmg
            ? { ...baseStats, ultDmg: baseStats.ultDmg + consumedUltimateDmg } : baseStats)
          const affixStats = affixEffects.hitStats(step.slot, effectAction, specialStats, enemyHpRatio(batchDamage), hitIndex)
          const trackedBasic = build.constellation >= 6 && hitAction.characterId === '1005' &&
            hitAction.skillType === 'BasicAttack' && current.activeInfos.some((buff) => buff.id === 'grimm_tracking')
          const hitStats = trackedBasic ? { ...affixStats, basicDmg: affixStats.basicDmg + 0.5 } : affixStats
          const morganePainBonus = build.constellation >= 3 && hitAction.id === '1507_15071071_pain_ChargeAttack' &&
            timing.damageId === 1508 ? 0.42 : 0
          const directHitInput = { ...hitInput, ...equipmentHitModifiers(tick, hitStats, effectAction, timing.damageId),
            enemy: enemyWithResistanceDebuffs(effectAction.element, tick),
            stats: morganePainBonus ? { ...hitStats, finalDmgPct: (hitStats.finalDmgPct ?? 0) + morganePainBonus } : hitStats,
            skillType: effectAction.skillType, isAssistantAttack: effectAction.isAssistantAttack,
            pipeline, sourceStat: resolveHitSource(timing.source, hitStats, enemy),
            baseScale: scale, flatSkillDamage: resolveHitFlat(timing, skillLevelIndex, build.level),
            isStunned: stunned, targetDefenseLoss: defenseLossBeforeHit,
            targetDamageTakenPct: current.targetDamageTakenPct }
          const damage = calculateHitDamage(directHitInput)
          if (canDischargeOverload && damage.expectedDamage > 0) {
            overloadEvents.push({ tick, visualTick, order: overloadOrder++ })
          }
          hits.push({ tick, visualTick, damage: damage.expectedDamage, isStunned: stunned, pipeline: damage.pipeline,
            effectiveScale: damage.effectiveScale, nonCritDamage: damage.nonCritDamage, critDamage: damage.critDamage,
            ...(formulaConfig.captureActionDetails && {
              ...(hit.backgroundEffect && { backgroundEffect: hit.backgroundEffect }),
              calculation: actionDamageCalculation(directHitInput, damage, current.activeInfos),
            }),
          })
          if (hits.length === 1) {
            event.breakdown = formulaConfig.captureActionDetails ? { ...damage } : damage
            event.activeBuffs = current.activeInfos
          } else {
            event.breakdown.expectedDamage += damage.expectedDamage
            event.breakdown.nonCritDamage += damage.nonCritDamage
            event.breakdown.critDamage += damage.critDamage
            event.breakdown.effectiveScale += damage.effectiveScale
            if (damage.nonBreakDamage !== undefined) {
              event.breakdown.nonBreakDamage = (event.breakdown.nonBreakDamage ?? 0) + damage.nonBreakDamage
            }
          }
          batchDamage += damage.expectedDamage
          if (damage.expectedDamage > 0) landedHits++
          if (stunned) {
            event.isStunnedHit = true
            stunnedDamage += damage.expectedDamage
          }
          const catalystGain = firstBatch && index === 0 && hitAction.element === '燃烧'
            ? current.catalystMods.reactorGainOnHit : 0
          const talentGain = damage.expectedDamage > 0 && hitAction.skillType === 'BasicAttack'
            ? talentReactorGain(step.slot, tick, 'basicReactor') : 0
          const skillReactor = !attachedHit && damage.expectedDamage > 0
            ? skillHitReactor + affixEffects.firstSkillHitReactorGain(step.slot, tick, hitAction) : 0
          const totalReactorGain = reactorGain + catalystGain + talentGain + skillReactor
          if (totalReactorGain || ultGain) grantHitEnergy(step.slot, totalReactorGain, ultGain, current.stats.ultChargeEff)
          if (stunGain && !current.catalystMods.blockStunAndResonance) {
            const gain = estimateActionStunGain({ stunGain }, current.stats.stunGainRate ?? 0, enemy)
            if (stunned) event.stunPotentialWhileStunned += gain
            else {
              event.stunApplied += applyEnemyStun(step.slot, gain, tick)
              event.stunAfter = Math.round(enemyStun)
            }
          }
          if (canBuildOnHit && resonance > 0) {
            resolveResonanceBuildup(event, build, baseStats === current.stats ? current : { ...current, stats: baseStats },
              getHitResonanceGain(resonance, efficiency, targetRate), tick, visualTick, stunned)
          }
          if (damage.expectedDamage > 0) {
            if (!attachedHit) {
              for (const gain of personalResourceGains(hitAction.id, timing.damageId, hitIndex)) {
                weapon.applyChange(step.slot, tick, gain)
              }
              if (isChampagneCounter(hitAction) && hitIndex === 0) {
                weapon.applyChange(step.slot, tick, { track: 'primary', delta: 6 })
              }
              if (build.constellation >= 6 && hitAction.id === '1014_1014200201_BasicAttack' &&
                  (timing.damageId === 1050 || timing.damageId === 1052) &&
                  (slotCooldowns[step.slot].faessyCounterRecovery ?? 0) <= tick) {
                weapon.applyChange(step.slot, tick, { track: 'primary', delta: 60 })
                slotCooldowns[step.slot].faessyCounterRecovery = tick + 8
              }
            }
            if (build.constellation >= 6 && hitAction.characterId === '1009' && timing.damageId === 1389) {
              weapon.apply({ ...hitAction, weaponResources: [{ track: 'primary', delta: 30 }] }, step.slot, tick, 0)
            }
            reportKill(step.slot, tick, batchDamage)
            affixEffects.trigger(step.slot, tick, 'hit', effectAction, 1, hitIndex)
            constellationEffects.onHit(step.slot, effectAction, tick, hitIndex)
            catalysts.onHit(step.slot, effectAction, tick)
            talentEffects.onHit(step.slot, effectAction, tick, hitIndex)
            releaseEquipment.onHit({ build, action: effectAction, computed, tick, frontSlot: activeSlot, stats: hitStats }, 1)
          }
        }
        reactorAfter += slotReactor[step.slot] - reactorBeforeHit
        ultAfter += slotUlt[step.slot] - ultBeforeHit
        event.reactorAfter = Number(reactorAfter.toFixed(1))
        event.ultAfter = Number(ultAfter.toFixed(1))
        event.damage += batchDamage
        directDamage += batchDamage
        slotDamage[step.slot] = (slotDamage[step.slot] ?? 0) + batchDamage
        stunWindowDamage += stunnedDamage
        if (batchDamage > 0 && effectAction.element === '燃烧') resolveRoseBlooms(tick, step.id)
        if (!attachedHit && roseFinisher && mainHitCount === directTimings.length && event.damage > 0) {
          addRoses(endTick, build.constellation >= 1 ? 6 : 3)
        }
        if (batchDamage > 0 && (firstBatch || (hitAction.characterId === '1505' &&
          hitAction.skillType === 'Ultimate' && build.constellation >= 2))) {
          applyCharacterHitEffects(hitAction, build, step.slot, tick)
        }
        if (morganeDetonationPending && landedHits > 0) {
          morganeDetonationPending = false
          talentEffects.onMorganeDetonation(step.slot, tick)
          if (build.constellation >= 1) {
            registerBuff({ id: 'morgane_pain_amp_mult', name: ch.constellations[0].name, sourceSlot: step.slot,
              sourceName: ch.name, targetSlot: 'team', startTick: tick, endTick: tick + 500, effects: { ampMult: 0.36 },
              summary: '全队谐振暴击倍率+36% · 50秒' }, tick)
          }
        }
        if (!attachedHit && landedHits > 0) {
          const sweet = conditionalHits && current.activeInfos.some(({ id }) => id === 'cynthia_sweetness')
          const cordelia = isCordeliaBasic && computed.talentPassive &&
            weapon.values.primary[step.slot] >= Number(computed.talentPassive.params[0])
          const rex = build.constellation >= 6 && hitAction.id === '1503_15034031_SelfSkill' && mainHitCount === directTimings.length
          const packet = sweet ? conditionalHits : cordelia ? cordeliaTalentHit : rex ? rexLightningHit : undefined
          if (packet) {
            const { hit, effectAction: followup } = summon(packet, hitAction.skillType)
            settleHits(tick, visualTick, Array<Hit>(cordelia || packet === cynthiaRollSweetnessHit ? landedHits : 1).fill(hit), followup)
          }
        }
        if (firstBatch && hitAction.teamShield) applyTeamShield(build, computed, tick, hitAction, event)
        if (!attachedHit && !morganeUltimate && landedHits > 0 && mainHitCount === directTimings.length && hitAction.teamBuff?.afterLastHit) {
          const { name, summary, effects, durationTicks } = hitAction.teamBuff
          registerBuff({ id: hitAction.skillId, name, summary, effects, sourceSlot: step.slot, sourceName: ch.name,
            targetSlot: 'team', startTick: tick, endTick: tick + durationTicks }, tick)
        }
        if (landedHits > 0) motiveBuffs.onHit(step.slot, effectAction, tick, landedHits)
      }
      const visualAt = (tick: number) => visualTickFromCalculation(tick, visualTimeline?.intervals, 'before')
      const summon = (packet: typeof rosyFlowerHit, kind: ActionDef['skillType']) => {
        const [damageId, reactorGain, ultGain, stunGain, resonanceByLevel, scales, pursuit] = packet
        const timing = { damageId, reactorGain, ultGain, stunGain, scales, tick: 0 }
        const effectAction = { ...hitAction, skillType: kind, directHitTimings: [timing], sourceIds: [String(damageId)] }
        const level = getActionSkillLevelIndex(effectAction, build, replay?.effectiveSkillLevel)
        const hit = { scale: scales[level] ?? scales[0], pursuit, timing, resonance: resonanceByLevel[level] ?? resonanceByLevel[0] }
        return { hit, effectAction }
      }
      const addRoses = (ready: number, count: number) => {
        const { hit, effectAction } = summon(rosyFlowerHit, 'Ultimate')
        const batch = Array<Hit>(count).fill({ ...hit, backgroundEffect: '蔷薇引爆' })
        const expires = ready + 50
        roses.push({ stepId: step.id, ready, expires, detonate: (tick) => {
          settleHits(tick, visualAt(tick), batch, effectAction)
          talentEffects.onRoseHits(step.slot, tick, count, build.constellation)
        } })
        pendingCheckpoints.add(expires)
      }
      for (const [visualTick, batch] of batches) {
        const tick = calculationTick(visualTick)
        const ordinaryHits = morganeUltimate ? batch.filter(({ timing }) => timing.damageId !== MORGANE_FLOWER_DETONATION_ID) : batch
        queueActionEvent(tick, visualTick, () => {
          if (!morganeUltimate || morganeFlowerBursts.get(step.slot) === detonateMorgane) settleHits(tick, visualTick, ordinaryHits)
          if (morganeUltimate && ordinaryHits.length !== batch.length) detonateMorgane(tick, visualTick)
        })
      }
      function detonateMorgane(tick: number, visualTick: number) {
        if (morganeFlowerBursts.get(step.slot) !== detonateMorgane) return
        morganeFlowerBursts.delete(step.slot)
        const burst = [...batches.values()].at(-1)?.find(({ timing }) => timing.damageId === MORGANE_FLOWER_DETONATION_ID)
        if (!burst) return
        settleHits(tick, visualTick, [burst])
        const buff = hitAction.teamBuff!
        registerBuff({ id: build!.constellation >= 3 ? 'constellation_1507_3_150705_team' : hitAction.skillId,
          name: buff.name, summary: build!.constellation >= 3 ? 'damageDeepening+12%' : buff.summary, effects: build!.constellation >= 3 ? { statBonuses: { damageDeepening: 0.12 } } : buff.effects,
          sourceSlot: step.slot, sourceName: ch!.name, targetSlot: 'team', startTick: tick, endTick: tick + buff.durationTicks }, tick)
      }
      if (morganeUltimate) {
        morganeFlowerBursts.set(step.slot, detonateMorgane)
        const party = [...members.keys()].sort((a, b) => a - b)
        const nextSlot = party[(party.indexOf(step.slot) + 1) % party.length]
        if (nextSlot !== step.slot) pendingForcedSwitches.set(endTick, { from: step.slot, to: nextSlot })
      }
      if (hitAction.id === '1504_15041005_Ultimate') addRoses(endTick, 8)
      else if (hitAction.id === '1504_15042003_SelfSkill' && build.constellation >= 3) addRoses(endTick, 1)
      // Reserve the expiry before stepping through the cast, even if the next action is much later.
      if (roseFinisher) pendingCheckpoints.add(endTick + 50)
      if (hitAction.id === '1016_10164101_SelfSkill' || hitAction.id === '1016_10163001_Ultimate') {
        const { hit, effectAction } = summon(gunaFireflyHit, 'SelfSkill')
        const count = hitAction.skillType === 'Ultimate' ? 5 : 3
        const visualTick = visualAt(endTick)
        queueActionEvent(endTick, visualTick, () => settleHits(endTick, visualTick, Array<Hit>(count).fill(hit), effectAction))
      }
      const quenchEnd = ashleyQuenchEndTicks[step.slot]
      if (hitAction.id === ASHLEY_QUENCH_ACTION_ID && quenchEnd !== undefined) {
        const [damageId, reactorGain, ultGain, stunGain, resonanceByLevel, scales, pursuit] = ashleyQuenchHit
        const timing = { damageId, reactorGain, ultGain, stunGain, scales, tick: ASHLEY_QUENCH_HIT_INTERVAL }
        const effectAction = { ...hitAction, directHitTimings: [timing], sourceIds: [String(damageId)] }
        const hit = { scale: scales[skillLevelIndex] ?? scales[0], pursuit, timing, backgroundEffect: '淬火持续燃烧',
          resonance: resonanceByLevel[skillLevelIndex] ?? resonanceByLevel[0] }
        let nextQuenchTick = startTick + ashleyQuenchStartOffset + ASHLEY_QUENCH_HIT_INTERVAL
        const scheduleQuench = (throughTick: number) => {
          for (; nextQuenchTick <= throughTick; nextQuenchTick += ASHLEY_QUENCH_HIT_INTERVAL) {
            const tick = nextQuenchTick
            const visualTick = visualTickFromCalculation(tick, visualTimeline?.intervals, 'before')
            // Checkpoints settle at the start of the finisher, before it clears Quench.
            queueActionEvent(tick, visualTick, () => {
              if (ashleyQuenchSchedules[step.slot] === scheduleQuench && tick <= (ashleyQuenchEndTicks[step.slot] ?? -1)) {
                settleHits(tick, visualTick, [hit], effectAction, true)
              }
            })
          }
          pendingDirectHits.sort((a, b) => a.visualTick - b.visualTick)
        }
        ashleyQuenchSchedules[step.slot] = scheduleQuench
        scheduleQuench(quenchEnd)
      } else pendingDirectHits.sort((a, b) => a.visualTick - b.visualTick)
      settleDirectHitsThrough(startTick, visualStart)
    }

    if (!stepWarnings.length && firthoHeldSkill) {
      scheduleFirthoVitality(action, event, build, computed, skillLevelIndex)
    }

    recordSnapshot(startTick, visualPosition.visualStartTick)
    pendingCheckpoints.add(endTick)
  }
  if (exitWarnings.size) {
    for (const event of events) {
      const message = exitWarnings.get(event.stepId)
      if (!message) continue
      event.pendingDetachFollowUp = (message === DETACH_FOLLOW_UP || message === INTERRUPT_FOLLOW_UP) && !event.warnings.length
      event.warnings.push(message)
      warnings.push({ tick: event.startTick, stepId: event.stepId, message: `${event.characterName} ${event.actionName}: ${message}` })
    }
    warnings.sort((a, b) => a.tick - b.tick)
  }
  recordCheckpointsThrough(lastEndTick)
  const minimumCalculationEndTick = calculationTick(minimumEndTick)
  if (minimumCalculationEndTick > lastEndTick) {
    lastEndTick = minimumCalculationEndTick
    recordCheckpointsThrough(lastEndTick)
    advanceWithResources(lastEndTick)
    recordSnapshot(lastEndTick)
  }
  if (openingResources) replay?.captureResources?.(openingResources, readResources())
  replay?.captureCarryover?.({
    buffs: [...buffs, ...pendingBuffs].filter(({ endTick }) => endTick > lastEndTick)
      .map((buff) => ({ ...buff, startTick: Math.max(0, buff.startTick - lastEndTick), endTick: buff.endTick - lastEndTick,
        ...(buff.nextPulseTick !== undefined && { nextPulseTick: buff.nextPulseTick - lastEndTick }),
      }))
      .sort((a, b) => a.sourceSlot - b.sourceSlot || a.id.localeCompare(b.id) || a.startTick - b.startTick),
    cooldowns: slotCooldowns.map((cooldowns) => Object.fromEntries(
      Object.entries(cooldowns).filter(([, end]) => end > lastEndTick).map(([id, end]) => [id, end - lastEndTick]),
    )),
    quenchEnds: ashleyQuenchEndTicks.map((end) => end !== undefined && end >= lastEndTick ? end - lastEndTick : undefined),
    ...(switchReadyTick > lastEndTick && { switchReadyTick: switchReadyTick - lastEndTick }),
  })

  const stunnedByTick = new Map<number, boolean>()
  const isStunnedAtResonanceHit = (tick: number, visualTick?: number) => {
    if (visualTick !== undefined) return getHudStateAtTick({ snapshots }, tick, visualTick)?.enemyStunned ?? false
    const cached = stunnedByTick.get(tick)
    if (cached !== undefined) return cached
    const isStunned = getHudStateAtTick({ snapshots }, tick)?.enemyStunned ?? false
    stunnedByTick.set(tick, isStunned)
    return isStunned
  }

  function resonanceDamageAt(hit: PendingResonanceHit, isStunned: boolean) {
    const targetDamageTakenPct = targetDebuffs.reduce((sum, buff) => sum +
      (hit.tick >= buff.startTick && hit.tick < buff.endTick && (buff.targetSlot === 'team' || buff.targetSlot === hit.resonance.slot) &&
        (!buff.effects.targetDamageTakenElement || buff.effects.targetDamageTakenElement === hit.resonance.element)
        ? buff.effects.targetDamageTakenPct ?? 0 : 0), 0)
    const liveTarget = enemyWithResistanceDebuffs(hit.resonance.element, hit.tick)
    if (targetDamageTakenPct === hit.input.targetDamageTakenPct && liveTarget === hit.input.enemy) {
      return isStunned ? hit.stunnedDamage : hit.normalDamage
    }
    return calculateResonanceHit({ ...hit.input, enemy: liveTarget, isStunned, targetDamageTakenPct }, hit.scale).expectedDamage
  }

  if (overloadEvents.some(({ activation }) => activation !== undefined)) {
    for (const pendingHits of pendingResonance.values()) {
      for (const hit of pendingHits) {
        const { tick, order } = hit
        if (tick > lastEndTick || resonanceDamageAt(hit, isStunnedAtResonanceHit(tick)) <= 0) continue
        overloadEvents.push({ tick, visualTick: visualTickFromCalculation(tick, visualTimeline?.intervals), order })
      }
    }
    overloadEvents.sort((a, b) => a.tick - b.tick || a.visualTick - b.visualTick || a.order - b.order)
    const windowTicks = Math.round(RESONANCE_SPECS.电激.durationSec * 10)
    let overloads: Array<OverloadActivation & { expiresAt: number; remaining: number }> = []
    for (const { tick, visualTick, activation } of overloadEvents) {
      overloads = overloads.filter(({ expiresAt, remaining }) => tick < expiresAt && remaining > 0)
      if (activation) {
        overloads.push({ ...activation, expiresAt: tick + windowTicks, remaining: SUPERCONDUCT_HIT_LIMIT })
        continue
      }
      for (const overload of overloads) {
        scheduleResonanceHit(overload.event, { ...overload.damage, tick, visualTick })
        overload.remaining--
      }
    }
  }

  for (const [event, pendingHits] of pendingResonance) {
    const resonance = event.triggeredResonance!
    resonance.hits ??= []
    pendingHits.sort((a, b) => a.tick - b.tick)
    for (const hit of pendingHits) {
      const { tick, visualTick, effectiveScale, resonance: burst } = hit
      if (tick > lastEndTick) break
      const isStunned = isStunnedAtResonanceHit(tick, visualTick)
      const damage = resonanceDamageAt(hit, isStunned)
      resonance.hits.push({ tick, damage, isStunned })
      resonance.damage += damage
      burst.damage += damage
      burst.hits.push({ tick, visualTick: visualTick ?? visualTickFromCalculation(tick, visualTimeline?.intervals), damage, effectiveScale, isStunned })
      event.damage += damage
      slotDamage[event.slot] += damage
      resonanceDamage += damage
      if (isStunned) stunWindowDamage += damage
    }
  }

  const totalDamage = directDamage + resonanceDamage
  const totalSeconds = Math.max(0.1, Number((lastEndTick / 10).toFixed(1)))
  const dps = lastEndTick > 0 ? Math.round(totalDamage / totalSeconds) : 0
  const slotShare: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 }
  for (const s of [0, 1, 2, 3]) {
    slotShare[s] = totalDamage > 0 ? Number(((slotDamage[s] / totalDamage) * 100).toFixed(1)) : 0
  }

  return {
    totalTicks: lastEndTick,
    ...((enemy.executionKillReductionSec ?? 0) > 0 && {
      executionKillReductionTicks: Math.round(enemy.executionKillReductionSec! * 10),
    }),
    ...(visualTimeline && {
      visualTotalTicks: Math.max(visualTickFromCalculation(lastEndTick, visualTimeline.intervals),
        ...Array.from(visualTimeline.spans.values(), (span) => span.endTick)),
      timeStopIntervals: visualTimeline.intervals,
    }),
    totalSeconds,
    totalDamage,
    directDamage,
    resonanceDamage,
    stunWindowDamage,
    dps,
    distinctElements,
    stunCount,
    resonanceCount,
    slotDamage,
    slotShare,
    events,
    resonances,
    buffSpans,
    snapshots,
    warnings,
    initialCooldowns: replay?.carryover?.cooldowns,
    ...(ultimateEnergyTraces && { ultimateEnergyTraces }),
  }
}

/** Read the latest action state and advance the stun timer to the cursor, including gaps. */
function canUseStamina(stamina: number, threshold: number): boolean {
  return stamina >= threshold
}

function staminaAfterRecovery(stamina: number, fromTick: number, toTick: number, resumeTick: number) {
  const elapsed = Math.max(0, toTick - Math.max(fromTick, resumeTick)) / 10
  return Math.min(TEAM_STAMINA_MAX, stamina + elapsed * TEAM_STAMINA_REGEN_PER_SEC)
}

export function getHudStateAtTick(result: Pick<TimelineResult, 'snapshots' | 'timeStopIntervals'>, tick: number, visualTick?: number): CursorHudState | null {
  if (!result.snapshots.length) return null
  let best = result.snapshots[0]
  for (const snap of result.snapshots) {
    if (snap.tick > tick) break
    if (snap.tick === tick && visualTick !== undefined && snap.visualTick !== undefined && snap.visualTick > visualTick) break
    best = snap
  }
  const cursorTick = Math.max(best.tick, tick)
  const elapsed = (cursorTick - best.tick) / 10
  const isStunned = cursorTick >= best.enemyStunStartTick && cursorTick < best.enemyStunEndTick
  const stunExpired = best.enemyStunEndTick >= 0 && cursorTick >= best.enemyStunEndTick
  const remainTicks = isStunned ? getStunRemainingTicks(cursorTick, best.enemyStunEndTick, best.enemyStunLockEndTick) : 0
  const gauge = isStunned ? getStunWindowGauge(best.enemyMaxStun, remainTicks, best.enemyStunDurationTicks)
    : stunExpired ? 0 : best.enemyStun
  return {
    ...best,
    tick: cursorTick,
    timeSec: cursorTick / 10,
    enemyStun: gauge,
    enemyStunned: isStunned,
    enemyWeakened: isStunned && cursorTick >= best.enemyStunPhaseEndTick,
    enemyStunLocked: isStunned && (cursorTick < best.enemyStunLockEndTick || (visualTick !== undefined &&
      Boolean(result.timeStopIntervals?.some((interval) =>
        interval.execution && visualTick >= interval.startTick && visualTick < interval.endTick)))),
    enemyExecutionAvailable: isStunned && cursorTick < best.enemyStunPhaseEndTick &&
      !best.enemyDefeated && !best.enemyExecutionUsed &&
      cursorTick >= best.executionReadyTick,
    enemyStunRemainSec: remainTicks / 10,
    enemyVulnerabilityPct: stunExpired ? 100 : best.enemyVulnerabilityPct,
    teamStamina: staminaAfterRecovery(best.teamStamina, best.tick, cursorTick, best.staminaResumeTick),
    slotResource: advanceWeaponResource(best.slotResource, best.slotResourceRates.primary, best.slotResourceMax, elapsed),
    slotSecondaryResource: advanceWeaponResource(best.slotSecondaryResource, best.slotResourceRates.secondary, best.slotSecondaryResourceMax, elapsed),
    slotReserveResource: best.slotReserveResource,
    slotAuxiliaryResource: advanceWeaponResource(best.slotAuxiliaryResource, best.slotResourceRates.auxiliary, best.slotAuxiliaryResourceMax, elapsed),
    activeBuffs: best.activeBuffs.filter((buff) => buff.endTick > cursorTick),
  }
}

export interface InsertableActionItem {
  action: ActionDef
  durationTicks: number
  allowed: boolean
  isComboFollowUp: boolean
  comboPredecessorId?: string
  resumesCombo?: boolean
  continuationReadyTick?: number
  reason?: string
}

function startOfContinuation(event: TimelineEventResult, next: ActionDef, config: FormulaConfig) {
  return (event.visualStartTick ?? event.startTick) + getContinuationReadyTicks(ACTION_MAP.get(event.actionId), next, config)
}

function isUltimateStartingAt(step: RotationStep, tick: number) {
  return step.startTick === tick && ACTION_MAP.get(step.actionId)?.skillType === 'Ultimate'
}

/**
 * Evaluate which foreground actions for `slot` are currently allowed to be inserted at `cursorTick`,
 * based on exact battle state at `cursorTick` (unpacked DT_Command combo prerequisites, reactor pips,
 * active foreground slot, ult gauge, enemy stunned state, and skill cooldowns).
 */
export function getAllowedForegroundActionsAtTick(
  team: TeamMemberBuild[],
  steps: RotationStep[],
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  slot: number,
  cursorTick: number,
): InsertableActionItem[] {
  const priorSteps = steps.filter((step) => step.startTick < cursorTick ||
    (step.startTick === cursorTick && step.actionId === SWITCH_CHARACTER_ACTION_ID) ||
    (isUltimateStartingAt(step, cursorTick) &&
      getEffectiveDurationTicks(ACTION_MAP.get(step.actionId)!, formulaConfig, step.durationTicksOverride) === 0))
  const last = priorSteps.at(-1)
  const prefix = last?.actionId === ALF_SLIDE && last.slot !== slot
    ? resolveActionTiming([...priorSteps, { id: '', slot, actionId: '', startTick: cursorTick }]).slice(0, -1)
    : priorSteps
  const sim = simulateTimeline(team, prefix, enemy, formulaConfig, cursorTick)
  return getAllowedForegroundActionsFromTimeline(team, sim, enemy, formulaConfig, slot,
    calculationTickFromVisual(cursorTick, sim.timeStopIntervals), cursorTick)
}

/** Reuse a simulated prefix when evaluating several actions at the same decision point. */
export function getAllowedForegroundActionsFromTimeline(
  team: TeamMemberBuild[],
  sim: TimelineResult,
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  slot: number,
  cursorTick: number,
  cursorVisualTick?: number,
  allowComboResumes = true,
): InsertableActionItem[] {
  const member = team.find((m) => m.slot === slot)
  if (!member?.characterId) return []
  const charId = member.characterId

  const hud = getHudStateAtTick(sim, cursorTick, cursorVisualTick)

  // Compute cooldown end ticks for this slot from priorSteps
  const cdEndByType: Record<string, number> = { ...sim.initialCooldowns?.[slot] }
  for (const ev of sim.events) {
    if (ev.slot !== slot || ev.weaponResourceBlocked) continue
    const act = ACTION_MAP.get(ev.actionId)
    if (act && act.cooldownTicks > 0) {
      cdEndByType[act.skillType] = Math.max(cdEndByType[act.skillType] ?? 0, ev.startTick + act.cooldownTicks)
    }
  }

  // Last foreground action before cursorTick for combo-chain gating (from DT_Command PreSkill/PreSkills)
  let lastEvent: TimelineEventResult | undefined
  for (let i = sim.events.length - 1; i >= 0; i--) {
    const event = sim.events[i]
    if ((!event.warnings.length || event.pendingDetachFollowUp) && event.startTick <= cursorTick &&
        (cursorVisualTick === undefined || (event.visualStartTick ?? event.startTick) <= cursorVisualTick)) {
      lastEvent = event
      break
    }
  }
  const prevAction = lastEvent ? ACTION_MAP.get(lastEvent.actionId) ?? null : null
  const inputTick = lastEvent?.visualStartTick === undefined ? cursorTick
    : cursorVisualTick ?? visualTickFromCalculation(cursorTick, sim.timeStopIntervals)
  const personal = lastValidActionForSlot(sim.events, slot, cursorTick, inputTick)
  const basic = charId === '1007' ? lastValidActionForSlot(sim.events, slot, cursorTick, inputTick, true) : personal
  const usePersonalCombo = allowComboResumes || lastEvent?.slot === slot
  const precedingInput = usePersonalCombo ? comboPredecessor(lastEvent, personal) : undefined
  const precedingBasic = usePersonalCombo ? comboPredecessor(lastEvent, basic) : undefined
  const chargeLock = lastEvent && prevAction?.chargeStages?.length
    ? getForegroundLockTicks(prevAction, lastEvent.durationTicks) : 0
  const chargeEnd = lastEvent && chargeLock
    ? lastEvent.visualStartTick !== undefined
      ? calculationTickFromVisual(lastEvent.visualStartTick + chargeLock, sim.timeStopIntervals)
      : lastEvent.startTick + chargeLock
    : 0
  const displayTick = lastEvent?.visualStartTick === undefined ? undefined : inputTick
  const returningToRunningAction = hud && hud.activeSlot !== slot && isActionStillRunning(personal, cursorTick, displayTick)
  const foregroundCast = lastEvent?.actionId === SWITCH_CHARACTER_ACTION_ID
    ? lastValidActionForSlot(sim.events, lastEvent.slot, cursorTick, inputTick) : lastEvent
  const mask = displayTick === undefined ? undefined : sim.timeStopIntervals?.find(({ stepId, slowRate }) =>
    stepId === personal?.stepId && slowRate === undefined)
  const personalCardEnd = personal ? Math.max(
    displayTick === undefined ? personal.endTick : personal.visualEndTick ?? personal.endTick,
    mask?.execution ? mask.endTick
      : personal.skillType === 'Execution' && personal.durationTicks === 0 ? personal.endTick
      : (personal.visualStartTick ?? personal.startTick) +
        (personal.interruptDurationTicks ?? personal.detachDurationTicks ?? getActionCardTicks(ACTION_MAP.get(personal.actionId), formulaConfig)) +
        (mask ? mask.endTick - mask.startTick : 0),
  ) : 0
  const actions = ACTIONS_BY_CHAR.get(charId) ?? []
  const atDetachPoint = (lastEvent?.interruptDurationTicks ?? lastEvent?.detachDurationTicks) !== undefined && lastEvent &&
    (lastEvent.visualEndTick ?? lastEvent.endTick) === inputTick
  const canFollowDetach = atDetachPoint && lastEvent?.slot === slot
  const candidates = canFollowDetach ? [...actions, ACTION_MAP.get(`${charId}_dodge`)!] : actions
  let latestChannel: TimelineEventResult | undefined
  if (actions.some(isPersistentChannel)) {
    for (let i = sim.events.length - 1; i >= 0; i--) {
      const event = sim.events[i]
      if (event.slot === slot && !event.warnings.length && event.startTick <= cursorTick &&
          (displayTick === undefined || (event.visualStartTick ?? event.startTick) <= displayTick) &&
          isPersistentChannel(ACTION_MAP.get(event.actionId))) {
        latestChannel = event
        break
      }
    }
  }
  // Detect active burst-state buffs for this character at cursorTick (e.g. 厄什栗 12s 淬火爆发)
  const hasBurstState = Boolean(
    hud?.activeBuffs.some((b) => b.sourceSlot === slot && b.id === ASHLEY_QUENCH_BUFF_ID),
  )

  const validTeamCount = team.filter((m) => m.characterId).length
  const mustReturnMorgane = hud?.activeSlot !== slot && hud?.morganeFlowerSlots?.includes(slot)
  const mustEnterWithChain = hud && requiresChainSkillOnSwitch(hud.activeSlot, slot, hud.slotReactor[hud.activeSlot])
  const canAutoFinishAshley = charId === '1501' && getPendingAshleyFinisherTick(sim.events, slot) === cursorTick
  const skillIdToName = new Map<string, string>()
  for (const a of actions) {
    if (!skillIdToName.has(a.skillId)) skillIdToName.set(a.skillId, a.name)
  }

  const rawItems: InsertableActionItem[] = candidates.map((action) => {
    const durationTicks = getEffectiveDurationTicks(action, formulaConfig)
    let allowed = true
    let isComboFollowUp = false
    let reason: string | undefined

    if (atDetachPoint && (!canFollowDetach || !isDetachFollowUp(action))) {
      return { action, durationTicks, allowed: false, isComboFollowUp,
        reason: lastEvent?.interruptDurationTicks === undefined ? DETACH_FOLLOW_UP : INTERRUPT_FOLLOW_UP }
    }
    if ((action.requiredConstellation ?? 0) > member.constellation) {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: `需本性 ${action.requiredConstellation}` }
    }
    if (cursorTick < chargeEnd) {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: '前一动作仍在蓄力' }
    }
    if (returningToRunningAction && action.skillType === 'ChainSkill' && action.id !== ALF_MORGANE_ENTRY) {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: SWITCH_TARGET_ALREADY_ACTING }
    }
    if (overlapsSameSkill(isPersistentChannel(action) ? latestChannel : foregroundCast, action, slot, cursorTick, displayTick)) {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: REPEATED_ACTION_OVERLAP }
    }
    const releasesPrior = lastEvent?.slot === slot && action.followUpWindows &&
      getInputReleaseActionId(lastEvent.actionId, action.id, inputTick - (lastEvent.visualStartTick ?? lastEvent.startTick))
    if (!releasesPrior && personal && (displayTick ?? cursorTick) < personalCardEnd) {
      return { action, durationTicks, allowed: false, isComboFollowUp,
        reason: followUpInputWarning(action, lastEvent, personal, slot, inputTick, allowComboResumes) ?? SAME_SLOT_OVERLAP }
    }
    const continuationReadyTick = personal ? startOfContinuation(personal, action, formulaConfig) : 0
    if ((displayTick ?? cursorTick) < continuationReadyTick) {
      return { action, durationTicks, allowed: false, isComboFollowUp, continuationReadyTick, reason: '前一动作的续招输入尚未解锁' }
    }
    if (!releasesPrior && overlapsForeground(foregroundCast, slot, cursorTick, displayTick)) {
      return { action, durationTicks, allowed: false, isComboFollowUp,
        reason: action.skillType === 'Execution' ? EXECUTION_OVERLAP : FOREGROUND_OVERLAP }
    }
    if (hud && hud.activeSlot !== slot && cursorTick < switchInputReadyTick(hud.switchReadyTick ?? 0, action)) {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: '切人冷却中' }
    }
    if (action.id === ALF_SLIDE_SWITCH && (validTeamCount < 2 || !hud ||
        !canStartAlfSlideSwitch(cursorTick, hud.switchReadyTick ?? 0, hud.activeSlot === slot))) {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: '须在阿芙已在前台且能及时切给队友时使用' }
    }

    if (action.id === MORGANE_RETURN) {
      return { action, durationTicks, allowed: !!mustReturnMorgane, isComboFollowUp,
        ...(mustReturnMorgane ? {} : { reason: MORGANE_RETURN_REQUIRED }) }
    }
    if (mustReturnMorgane) {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: MORGANE_SWITCH_REQUIRES_RETURN }
    }
    if (mustEnterWithChain && action.skillType !== 'ChainSkill') {
      return { action, durationTicks, allowed: false, isComboFollowUp, reason: SWITCH_REQUIRES_CHAIN }
    }

    if (action.gunaPractice) {
      const window = gunaPracticeWindow(lastEvent, slot, cursorTick, sim.timeStopIntervals)
      const ready = Boolean(window && hud?.activeSlot === slot && (hud.slotAuxiliaryResource[slot] > 0 || window.enthusiasm))
      return { action, durationTicks, allowed: ready, isComboFollowUp: ready,
        ...(ready ? {} : { reason: '需在古科动作的实践窗口内使用，并有学术预演或额外热忱可结算' }) }
    }

    if (hud && !(action.id === ASHLEY_FINISHER_ID && canAutoFinishAshley)) {
      reason = followUpInputWarning(action, lastEvent, personal, slot, inputTick, allowComboResumes) ??
        stateGateWarning(action, hud.activeBuffs, slot, cursorTick) ?? weaponResourceWarning(action, {
        primary: hud.slotResource[slot],
        secondary: hud.slotSecondaryResource[slot],
        auxiliary: hud.slotAuxiliaryResource[slot], reserve: hud.slotReserveResource[slot],
      })
      allowed = reason === undefined
    }

    const previous = action.skillType === 'BasicAttack' ? precedingBasic : precedingInput
    isComboFollowUp = allowed && continuesCombo(action, previous, cursorTick, inputTick, formulaConfig)
    if (allowed && !isComboFollowUp && !action.isComboStarter &&
        (action.requiredPrevSkillIds.length || action.requiredPrevActionIds?.length)) {
      allowed = false
      const reqNames = action.requiredPrevSkillIds
        .map((sid) => skillIdToName.get(sid) ?? sid)
        .concat((action.requiredPrevActionIds ?? []).map((id) => ACTION_MAP.get(id)?.name ?? id)).slice(0, 3)
      reason = `需先施放前置连段：${reqNames.join(' / ')}`
    }

    if (allowed && action.staminaThreshold !== undefined && !canUseStamina(hud
      ? staminaAfterRecovery(hud.teamStamina, cursorTick, cursorTick + (action.dodgeStaminaSpendTick ?? 0), hud.staminaResumeTick)
      : TEAM_STAMINA_MAX, action.staminaThreshold)) {
      allowed = false
      reason = '战术耐力不足'
    }
    // 2. Resource / Cooldown / State gating
    if (allowed && action.skillType === 'ChainSkill') {
      const autoEntry = action.id === ALF_MORGANE_ENTRY
      const payer = autoEntry ? morganeEntryPayer(lastEvent, slot, hud?.activeSlot, inputTick, displayTick !== undefined) : hud?.activeSlot
      const reactor = payer === undefined ? 0 : hud?.slotReactor[payer] ?? 0
      if (autoEntry && payer === undefined) {
        allowed = false
        reason = MORGANE_ENTRY_REQUIRED
      } else if (!autoEntry && validTeamCount > 1 && hud?.activeSlot === slot) {
        allowed = false
        reason = '该角色当前已在前台，需切人触发奇袭技'
      } else if (reactor < action.reactorCost) {
        allowed = false
        reason = `前台角色反应釜未满（${reactor.toFixed(1)}/${action.reactorCost}）`
      }
    } else if (allowed && action.skillType === 'Ultimate' && action.ultCost > 0) {
      const curUlt = hud?.slotUlt[slot] ?? 0
      const maxUlt = hud?.slotUltMax[slot] ?? action.ultCost
      const cdEnd = cdEndByType.Ultimate ?? 0
      if (curUlt < maxUlt) {
        allowed = false
        reason = `绝技充能未满（${curUlt.toFixed(1)}/${maxUlt}）`
      } else if (cursorTick < cdEnd) {
        allowed = false
        reason = `绝技冷却中（剩 ${((cdEnd - cursorTick) / 10).toFixed(1)}s）`
      }
    } else if (allowed && (action.requiresStunned || action.skillType === 'Execution')) {
      if (!hud?.enemyStunned) {
        allowed = false
        reason = `敌人未晕眩（当前破韧 ${hud?.enemyStun ?? 0}/${enemy.maxStun}）`
      } else if (hud.executionReadyTick > cursorTick) {
        allowed = false
        reason = `处决冷却中（剩 ${((hud.executionReadyTick - cursorTick) / 10).toFixed(1)}s）`
      } else if (!hud.enemyExecutionAvailable) {
        allowed = false
        reason = '本次晕眩周期已施放过处决技（处决后剩余晕眩期可继续打易伤输出）'
      }
    } else if (allowed && action.cooldownTicks > 0 && !isComboFollowUp) {
      const cdEnd = cdEndByType[action.skillType] ?? 0
      if (cursorTick < cdEnd) {
        allowed = false
        reason = `冷却中（剩 ${((cdEnd - cursorTick) / 10).toFixed(1)}s）`
      }
    }

    return { action, durationTicks, allowed, isComboFollowUp, reason,
      ...(isComboFollowUp && { comboPredecessorId: previous?.actionId, resumesCombo: lastEvent?.slot !== slot }),
    }
  })

  // Resolve each input group to the action valid in the current combo or burst state.
  const scoreItemForKey = (item: InsertableActionItem): number => {
    let score = 0
    const a = item.action
    if (item.isComboFollowUp) score += 1000
    if (a.requiredConstellation) score += 100
    if (hasBurstState && (a.ashleyMode === 'flare' || a.name.includes('爆发普攻'))) score += 600
    if (a.comboSource === 'dt_command') score += 400
    if (a.weaponResources?.some((change) => change.min && change.set === undefined && (change.delta ?? 0) < 0 &&
        (a.inputKey === '长按 LMB' || a.inputKey === 'E'))) score += 500
    if (a.inputKey === '长按 LMB' && a.weaponResources?.some((change) => change.min && change.set === 0)) score += 500
    if (a.inputKey === 'LMB') {
      if (a.name === '普攻 A1' || a.name === 'A1') score += 300
      if (a.skillType === 'BasicAttack') score += 50
    } else if (a.inputKey === 'E') {
      if (a.skillType === 'SelfSkill') score += 200
      if (a.name === '战技 E' || a.name === '技能 E') score += 150
    } else if (a.inputKey === '长按 LMB') {
      if (a.skillType === 'ChargeAttack') score += 200
      if (a.name.includes('Z1') || a.name === '蓄力攻击' || a.name === '普攻蓄力') score += 100
    } else if (a.inputKey === 'Q') {
      if (a.skillType === 'Ultimate') score += 200
      if (a.name === '绝技 Q') score += 100
    } else if (a.inputKey === '处决') {
      if (a.name === '处决技') score += 200
    } else if (a.inputKey === 'Shift') {
      if (a.name === '极限闪反') score += 200
    }
    // Tie-break toward lower skillId (primary skill entry)
    const numericId = Number.parseInt(a.skillId.replace(/\D/g, ''), 10) || 99999999
    score -= numericId * 1e-9
    return score
  }

  const inputGroup = ({ inputGroup, inputKey, skillType }: ActionDef) => inputGroup ?? (inputKey || skillType)
  const bestByKey = new Map<string, InsertableActionItem>()
  for (const item of rawItems) {
    if (!item.allowed) continue
    const k = inputGroup(item.action)
    const cur = bestByKey.get(k)
    if (!cur || scoreItemForKey(item) > scoreItemForKey(cur)) {
      bestByKey.set(k, item)
    }
  }

  return rawItems.map((item) => {
    if (!item.allowed) return item
    const k = inputGroup(item.action)
    const winner = bestByKey.get(k)
    if (winner && winner.action.id !== item.action.id) {
      const reason = item.action.inputBranchReason ?? (winner.isComboFollowUp && prevAction
        ? `「${prevAction.name}」后该按键触发「${winner.action.name}」`
        : hasBurstState && winner.action.name.includes('爆发普攻')
          ? `淬火状态下该按键触发「${winner.action.name}」`
          : '未知解包动作')
      return {
        ...item,
        allowed: false,
        reason,
      }
    }
    return item
  })
}

function isAtomicForegroundLock(action?: ActionDef | null): boolean {
  return Boolean(action && (action.locksForeground || action.skillType === 'Ultimate' || action.skillType === 'Execution'))
}

function getForegroundLockTicks(action: ActionDef | undefined, durationTicks: number): number {
  if (isAtomicForegroundLock(action)) return durationTicks
  const charge = getChargeDurationTicks(action, durationTicks)
  // A runtime window can let a charge finish in the background after the release input has been buffered.
  return charge ? Math.min(charge, getForegroundReleaseTicks(action, durationTicks)) : 0
}

/**
 * Snap insertion tick out of any same-slot action or active atomic Ultimate/Execution lock
 * (adapted from NTE prepareInsertionTick, excluding NTE-only 0s time-stop / ring-entry).
 */
export function prepareInsertionTick(
  steps: RotationStep[],
  formulaConfig: FormulaConfig,
  slot: number,
  targetTick: number,
  actionId?: string,
  initialSlot?: number,
): number {
  const nextAction = actionId ? ACTION_MAP.get(actionId) : undefined
  let tick = Math.max(0, Math.round(targetTick))
  const existingActionAtTick = (step: RotationStep) =>
    (step.actionId === SWITCH_CHARACTER_ACTION_ID && step.startTick === tick) || (isUltimateStartingAt(step, tick) &&
    nextAction?.skillType !== 'Ultimate') || (step.timeBasis === 'battle' && step.startTick === tick &&
    ACTION_MAP.get(step.actionId)?.skillType === 'Execution')
  const preparePrefix = (sorted: RotationStep[]) => {
    const prior = sorted.filter((step) => step.startTick < tick || existingActionAtTick(step))
    const last = prior.at(-1)
    if (!nextAction?.followUpWindows && !(last?.actionId === ALF_SLIDE && last.slot !== slot)) return prior
    const input = { id: '', slot, actionId: nextAction?.id ?? '', startTick: tick }
    return resolveActionTiming([...prior, input]).slice(0, -1)
  }
  if (usesVisualTimeline(steps)) {
    const prior = preparePrefix([...steps].sort((a, b) => a.startTick - b.startTick))
    return getEarliestVisualStart(buildVisualTimeline(prior, formulaConfig, initialSlot), slot, tick, true, nextAction)
  }
  let sorted = resolveActionTiming([...steps].sort((a, b) => a.startTick - b.startTick))
  if (nextAction?.followUpWindows) {
    const source = preparePrefix(sorted).at(-1)
    if (source) sorted = sorted.map((step) => step.id === source.id ? source : step)
  }
  for (let pass = 0; pass <= sorted.length; pass++) {
    let previousSlot = initialSlot
    let switchReady = 0
    for (const step of sorted) {
      if (step.startTick > tick || (step.startTick === tick && !existingActionAtTick(step))) break
      switchReady = nextSwitchReadyTick(switchReady, step.startTick,
        previousSlot !== undefined && previousSlot !== step.slot, ACTION_MAP.get(step.actionId))
      previousSlot = step.slot
    }
    const ready = switchInputReadyTick(switchReady, nextAction)
    if (previousSlot === undefined || previousSlot === slot || tick >= ready) break
    tick = ready
  }
  for (let pass = 0; pass < sorted.length + 1; pass++) {
    let pushed = false
    let previous: RotationStep | undefined
    let personal: RotationStep | undefined
    for (const s of sorted) {
      const act = ACTION_MAP.get(s.actionId)
      const dur = act ? getStepDurationTicks(act, formulaConfig, s) : 10
      const start = Math.max(0, Math.round(s.startTick))
      if (start < tick) previous = s
      if (s.slot === slot && (start < tick || existingActionAtTick(s))) personal = s
      const end = start + (s.slot === slot && dur > 0 ? Math.max(dur, getActionCardTicks(act, formulaConfig, s))
        : getForegroundLockTicks(act, dur))
      if ((start < tick || existingActionAtTick(s)) && tick < end) {
        tick = end
        pushed = true
      }
    }
    const ready = getContinuationReadyAt(personal, nextAction, formulaConfig)
    if (ready > tick) {
      tick = ready
      pushed = true
    }
    const action = previous && ACTION_MAP.get(previous.actionId)
    if (previous && previous.slot !== slot) {
      const duration = action ? getStepDurationTicks(action, formulaConfig, previous) : 10
      const release = previous.startTick + getForegroundReleaseTicks(action, duration, tick - previous.startTick)
      pushed ||= release > tick
      tick = release
    }
    if (!pushed) break
  }
  return tick
}

/**
 * NTE-inspired foreground collision push-out & downstream gap preservation for Silver Palace.
 * - Same character actions never overlap (covered actions are pushed forward cleanly).
 * - Atomic Ultimate / Execution animations lock the foreground for all teammates until completion.
 * - Cross-character starts maintain a minimum 0.2s quickswap stagger.
 * - Priority belongs to moved/inserted `priorityStepIds`, pushing overlapped steps behind them while
 *   preserving downstream spacing on pushed tracks.
 */
export function normalizeRotationSteps(
  steps: RotationStep[],
  formulaConfig: FormulaConfig,
  priorityStepIds: string[] = [],
  initialSlot?: number,
  preserveChronologicalOrder = false,
): RotationStep[] {
  if (steps.length <= 1) {
    return resolveActionTiming(steps.map((s) => ({ ...s, startTick: Math.max(0, Math.round(s.startTick)) })))
  }
  const cloned = resolveActionTiming(steps.map((s) => ({ ...s, startTick: Math.max(0, Math.round(s.startTick)) }))
    .sort((a, b) => a.startTick - b.startTick))
  const prioritySet = new Set(priorityStepIds)
  const originalStartTicks = new Map(cloned.map((s) => [s.id, s.startTick]))
  const visual = usesVisualTimeline(steps)
  const resolvedOrder = new Map<RotationStep, number>()

  const cmpSteps = (a: RotationStep, b: RotationStep) => {
    const dt = a.startTick - b.startTick
    if (dt !== 0 || visual) return dt
    const lockDelta =
      Number(isAtomicForegroundLock(ACTION_MAP.get(b.actionId))) -
      Number(isAtomicForegroundLock(ACTION_MAP.get(a.actionId)))
    return lockDelta || a.slot - b.slot
  }

  const applyOrder = (ordered: RotationStep[]) => {
    ordered.forEach((step, index) => resolvedOrder.set(step, index))
    if (visual) {
      const layout = buildVisualTimeline([], formulaConfig, initialSlot)
      for (const step of ordered) {
        if (step.actionId !== SWITCH_CHARACTER_ACTION_ID) {
          step.startTick = getEarliestVisualStart(layout, step.slot, step.startTick, true, ACTION_MAP.get(step.actionId))
        }
        appendVisualStep(layout, step, formulaConfig)
      }
      return
    }
    const slotBlockingEnd = new Map<number, number>()
    const lastBySlot = new Map<number, RotationStep>()
    const foregroundLocks: number[] = []
    let previous: RotationStep | undefined
    let prevDuration = 0
    let switchReady = 0

    for (const step of ordered) {
      const act = ACTION_MAP.get(step.actionId)
      const dur = act ? getStepDurationTicks(act, formulaConfig, step) : 10
      let start = Math.max(0, step.startTick)

      start = Math.max(start, slotBlockingEnd.get(step.slot) ?? 0,
        getContinuationReadyAt(lastBySlot.get(step.slot), act, formulaConfig))

      // 2. Atomic Ultimate / Execution foreground lock push-out
      let lockPush = Math.max(0, ...foregroundLocks.filter((endT) => start < endT))
      while (lockPush > start) {
        start = lockPush
        lockPush = Math.max(0, ...foregroundLocks.filter((endT) => start < endT))
      }

      // 3. Minimum stagger between different characters' action starts
      const fromSlot = previous?.slot ?? initialSlot
      const switched = fromSlot !== undefined && fromSlot !== step.slot
      if (previous && switched) {
        start = Math.max(start, switchInputReadyTick(switchReady, act))
        if (prevDuration > 0) start = Math.max(start, previous.startTick + MIN_FOREGROUND_SWITCH_GAP_TICKS)
        const previousAction = ACTION_MAP.get(previous.actionId)
        start = previous.startTick + getForegroundReleaseTicks(previousAction, prevDuration, start - previous.startTick)
      }

      step.startTick = start
      switchReady = nextSwitchReadyTick(switchReady, start, switched, act)
      slotBlockingEnd.set(step.slot, start + Math.max(dur, getActionCardTicks(act, formulaConfig, step)))
      lastBySlot.set(step.slot, step)
      previous = step
      prevDuration = dur
      const lockTicks = getForegroundLockTicks(act, dur)
      if (lockTicks > 0) {
        foregroundLocks.push(start + lockTicks)
      }
    }
  }

  const resolveOnce = () => {
    if (prioritySet.size === 0 || preserveChronologicalOrder) {
      applyOrder([...cloned].sort(cmpSteps))
      return
    }
    const prioSteps = cloned.filter((s) => prioritySet.has(s.id)).sort(cmpSteps)
    if (!prioSteps.length) {
      applyOrder([...cloned].sort(cmpSteps))
      return
    }
    const prioMin = Math.min(...prioSteps.map((s) => s.startTick))
    const insertAfterUltimate = ACTION_MAP.get(prioSteps[0].actionId)?.skillType !== 'Ultimate'
    const pre: RotationStep[] = []
    const post: RotationStep[] = []
    for (const s of cloned) {
      if (prioritySet.has(s.id)) continue
      if (s.startTick < prioMin || (insertAfterUltimate && isUltimateStartingAt(s, prioMin))) pre.push(s)
      else post.push(s)
    }
    pre.sort(cmpSteps)
    post.sort(cmpSteps)
    applyOrder([...pre, ...prioSteps, ...post])
  }

  const preserveGapsOnce = () => {
    const orderedByOrig = [...cloned].sort(
      (a, b) =>
        (originalStartTicks.get(a.id) ?? a.startTick) - (originalStartTicks.get(b.id) ?? b.startTick) ||
        a.slot - b.slot,
    )
    const carriedShiftBySlot = new Map<number, number>()
    for (const step of orderedByOrig) {
      const origTick = originalStartTicks.get(step.id) ?? step.startTick
      const carried = carriedShiftBySlot.get(step.slot) ?? 0
      if (prioritySet.has(step.id)) {
        carriedShiftBySlot.set(step.slot, 0)
        continue
      }
      step.startTick = Math.max(step.startTick, origTick + carried)
      carriedShiftBySlot.set(step.slot, Math.max(carried, step.startTick - origTick))
    }
  }

  const maxPasses = Math.max(2, cloned.length + 1)
  for (let pass = 0; pass < maxPasses; pass++) {
    const before = cloned.map((s) => `${s.id}:${s.startTick}`).join('|')
    resolveOnce()
    preserveGapsOnce()
    const after = cloned.map((s) => `${s.id}:${s.startTick}`).join('|')
    if (after === before) break
  }

  const ordered = cloned.sort((a, b) => a.startTick - b.startTick || resolvedOrder.get(a)! - resolvedOrder.get(b)!)
  return alignCoaxialSwitches(ordered, formulaConfig, initialSlot).steps
}

/** Compact steps sequentially from t=0 eliminating empty gaps (like NTE 「前移」). */
export function compactRotationSteps(
  steps: RotationStep[],
  formulaConfig: FormulaConfig,
): RotationStep[] {
  const sorted = [...steps].sort((a, b) => a.startTick - b.startTick)
  const slotEnds = new Map<number, number>()
  let previous: { step: RotationStep; action: ActionDef | undefined; duration: number } | undefined
  let switchReady = 0
  return sorted.map((step) => {
    const action = ACTION_MAP.get(step.actionId)
    const duration = action ? getStepDurationTicks(action, formulaConfig, step) : 10
    let startTick = slotEnds.get(step.slot) ?? 0
    if (previous && previous.step.slot !== step.slot) {
      startTick = Math.max(startTick, switchInputReadyTick(switchReady, action))
      const offset = startTick - previous.step.startTick
      startTick = previous.step.startTick + getForegroundReleaseTicks(previous.action, previous.duration, offset)
    }
    switchReady = nextSwitchReadyTick(switchReady, startTick, previous !== undefined && previous.step.slot !== step.slot, action)
    const next = { ...step, startTick }
    slotEnds.set(step.slot, startTick + Math.max(duration, getActionCardTicks(action, formulaConfig, step)))
    previous = { step: next, action, duration }
    return next
  })
}

