import { assistNextAction, isAssistControl } from './offensiveAssist'
import { CORDELIA_RIDE } from './variableActionHits'
import { isCynthiaContinuation } from './cynthiaLeaps'
import { ALF_CONTINUOUS_SHOT, ALF_SLIDE, ALF_SLIDE_DODGE, ALF_SLIDE_SWITCH } from './alfActions'
import { ACTIONS_BY_CHAR, ACTION_MAP, CATALYST_MAP, CHARACTER_MAP, REACTOR_PIP_COST, canAutoScheduleAction, isBreakRole } from './catalog'
import { computeTeamStats } from './stats'
import { canScheduleCatalogAction, canStartCatalogAction, getCharacterComboGuides } from './characterCombos'
import { estimateActionStunGain, getFirstStunEndTick } from './stun'
import { clipTimelineToEnemyKill, getEnemyKillTick, getFiniteEnemyHp } from './enemyKill'
import { measureRotationResources, replayRotation, resourceShortfall, rotationSettingsForObjective, teamUsesStunWindow } from './rotationModes'
import {
  ASHLEY_FINISHER_ID,
  ASHLEY_QUENCH_ACTION_ID,
  canResumeComboFrom,
  getAllowedForegroundActionsFromTimeline,
  getAshleyQuenchEndTick,
  getEffectiveDurationTicks,
  getHudStateAtTick,
  getPendingAshleyFinisherTick,
  isComboInputInTime,
  EXECUTION_OVERLAP, FOREGROUND_OVERLAP, REPEATED_ACTION_OVERLAP, SWITCH_REQUIRES_CHAIN,
  normalizeRotationSteps,
  prepareInsertionTick,
  simulateTimeline,
} from './timeline'
import type { InsertableActionItem } from './timeline'
import { alignCoaxialSwitches, appendVisualStep, buildVisualTimeline, calculationTickFromVisual, FOREGROUND_SWITCH_COOLDOWN_TICKS,
  getComboActionDurationTicks, getEarliestVisualStart, getForegroundReleaseTicks, moveSelectedStepEarlier,
  switchInputReadyTick, toVisualRotationSteps, visualEndTickForBattleDuration, visualTickFromCalculation } from './timelineTiming'
import { getContinuationOffsets, getContinuationReadyTicks } from './actionTimingProfiles'
import type { ActionDef, CursorHudState, EnemyDef, FormulaConfig, RotationObjective, RotationSearchDuration, RotationSearchMode, RotationSearchPolicy, RotationStep, StrategySimulationResult, TeamMemberBuild, TeamStrategy, TimelineBuffSpan, TimelineResult } from './types'

export const STUN_CYCLE_LIMIT_SEC = 180
export const STANDARD_ROTATION_LIMIT_SEC = 60
const STANDARD_ROTATION_TARGET_TICKS = 500
const STANDARD_HANDOFF_WEIGHT = 0.65
const RESOURCE_ROUND_LIMIT_SEC = 60
const FUNDED_OPENING_LIMIT_TICKS = 750
const LONG_TEAM_BUFF_TICKS = 400
const BURST_SETUP_LIMIT_TICKS = 150

export const ROTATION_SEARCH_POLICIES = [
  { id: 'standard', name: '50秒标准轴', description: '以 50 秒为目标，在 60 秒内比较增益、回能、合轴与整轮输出。', breakWeight: 3, reactorWeight: 0.22, switchWeight: 0 },
] as const

export const OFFENSIVE_ASSIST_POLICY = {
  ...ROTATION_SEARCH_POLICIES[0], id: 'assist', name: '进攻辅助',
  description: '沿用 50 秒标准轴的搜索和配装规则，仅限制 A、E 的出招。全队伤害降低 4%。',
} as const

const legacyPolicies = [
  { id: 'damage', name: '综合输出轴', description: '比较连段、增益、切人和资源，优先提升整体输出。', breakWeight: 3, reactorWeight: 0.22, switchWeight: 0 },
  { id: 'break', name: '破韧爆发轴', description: '加快破韧，优先争取处决和晕眩期爆发。', breakWeight: 12, reactorWeight: 0.30, switchWeight: 0 },
  { id: 'swap', name: '奇袭速切轴', description: '在反应釜充足时比较奇袭、脱手动作和换人机会。', breakWeight: 5, reactorWeight: 0.44, switchWeight: 0.07 },
] as const
type SearchPolicy = typeof OFFENSIVE_ASSIST_POLICY | typeof ROTATION_SEARCH_POLICIES[number] | typeof legacyPolicies[number]

type BeamApproach = 'long' | 'window' | 'prepare'

interface BeamSetup {
  kind: string
  value: number
}

interface MoveOption extends InsertableActionItem {
  slot: number
  start: number
  score: number
  stunGain: number
  stunRemaining: number
  ultProgress: number
  cycleEnergy: number
  savesResource: boolean
  preparesTeam: boolean
  activatesTeamBuff: boolean
  beamSetup?: BeamSetup
  deferBurst?: boolean
}

interface SearchBranch {
  steps: RotationStep[]
  timeline: TimelineResult
}

/** Diagnostics for the beam search over legal rotation prefixes. */
export interface BeamSearchStats {
  prefixes: number
  replays: number
  checkOpeningResources?: boolean
  bestDraft?: { dps: number; seconds: number; warning: string }
  onDraft?: (candidate: StrategySimulationResult, team: TeamMemberBuild[]) => void
}

interface BeamChoice extends SearchBranch {
  kind: string
  priority: number
}

function getAppendTick(steps: RotationStep[], timeline: TimelineResult, config: FormulaConfig, slot: number, requested: number, actionId?: string) {
  const last = timeline.events.at(-1)
  const earliest = last && last.slot !== slot
    ? last.startTick + getForegroundReleaseTicks(ACTION_MAP.get(last.actionId), last.durationTicks)
    : last?.endTick ?? 0
  return prepareInsertionTick(steps, config, slot, Math.max(requested, earliest), actionId)
}

interface TeamBuffAction {
  action: ActionDef
  buffKeys: string[]
  setup?: { stateId: string; openerId: string }
}

function buffEffectKey({ id, sourceSlot, targetSlot, sharedAcrossSources }: TimelineBuffSpan) {
  return sharedAcrossSources ? `shared:${targetSlot}:${id}` : `${sourceSlot}:${id}`
}

export function hasBuffCoverage(spans: readonly TimelineBuffSpan[], key: string, start: number, end: number) {
  let coveredUntil = start
  // The replay emits buff spans in trigger order, including source changes at the same tick.
  for (const buff of spans) {
    if (buff.startTick > coveredUntil || buff.endTick <= coveredUntil || buffEffectKey(buff) !== key) continue
    coveredUntil = buff.endTick
    if (coveredUntil >= end) return true
  }
  return false
}

type SearchPlan = 'immediate' | 'prepare' | 'reserve' | 'rush' | 'align' | 'team_burst' | 'save_ultimate' | 'practice' | 'linked' | 'linked_save_ultimate' | 'carry_field'

function sharesPrefix(steps: readonly RotationStep[], prefix: readonly RotationStep[]): boolean {
  return prefix.every((step, index) => {
    const other = steps[index]
    return step.slot === other?.slot && step.startTick === other.startTick && step.actionId === other.actionId
  })
}

function spendsWeaponResource(action: ActionDef, hud: CursorHudState, slot: number): boolean {
  if (!action.weaponResources?.length) return false
  const values = { primary: hud.slotResource, secondary: hud.slotSecondaryResource, auxiliary: hud.slotAuxiliaryResource, reserve: hud.slotReserveResource }
  const maxima = { primary: hud.slotResourceMax, secondary: hud.slotSecondaryResourceMax, auxiliary: hud.slotAuxiliaryResourceMax, reserve: hud.slotReserveResourceMax }
  return action.weaponResources.some(({ track, delta, set }) => {
    const maximum = maxima[track][slot]
    const spent = set === undefined ? -(delta ?? 0) : values[track][slot] - set
    return maximum > 0 && spent >= maximum / 2
  })
}

function isBuffStarter(action: ActionDef, support: TeamBuffAction, hud: CursorHudState, slot: number): boolean {
  const { setup } = support
  if (setup && !hud.activeBuffs.some((buff) => buff.sourceSlot === slot && buff.id === setup.stateId)) {
    return action.id === setup.openerId
  }
  return action.id === support.action.id || support.action.requiredPrevSkillIds.includes(action.skillId)
}

type ComparableRotation = {
  timeline: Pick<TimelineResult, 'dps' | 'warnings' | 'enemyKill' | 'rotationBalance'>
  stunCycleCompleted?: boolean
}

function isBurstDamageDealer(characterId: string | null | undefined): boolean {
  return ['战技输出', '谐振输出'].includes(CHARACTER_MAP.get(characterId ?? '')?.roleTag ?? '')
}

export function teamActionCoverage(events: TimelineResult['events']) {
  const used = new Set<number>()
  const ultimates = new Set<string>()
  const burstUltimates = new Set<string>()
  const latestEndBySlot = new Map<number, number>()
  let overlaps = 0
  for (const event of events) {
    if (event.warnings.length) continue
    used.add(event.slot)
    if ((ACTION_MAP.get(event.actionId)?.ultCost ?? 0) > 0) {
      ultimates.add(event.characterId)
      if (event.isStunnedHit) burstUltimates.add(event.characterId)
    }
    if (event.endTick > event.startTick) {
      for (const [slot, end] of latestEndBySlot) {
        if (slot === event.slot || end <= event.startTick) continue
        overlaps++
        break
      }
      latestEndBySlot.set(event.slot, Math.max(event.endTick, latestEndBySlot.get(event.slot) ?? 0))
    }
  }
  return { used: used.size, ultimates: ultimates.size, burstUltimates: burstUltimates.size, overlaps }
}

function satisfiesMainDamageDealerUltimate(timeline: TimelineResult, team: TeamMemberBuild[]): boolean {
  let main: TeamMemberBuild | undefined
  for (const member of team) {
    if (!isBurstDamageDealer(member.characterId)) continue
    if (!main || (timeline.slotDamage[member.slot] ?? 0) > (timeline.slotDamage[main.slot] ?? 0)) main = member
  }
  const mainSlot = main?.slot
  return mainSlot === undefined || timeline.events.some(({ slot, actionId, warnings }) =>
    slot === mainSlot && !warnings.length && (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
}

function teamPlay(timeline: TimelineResult) {
  const buffs = new Set<number>()
  const credited = new Set<string>()
  for (const buff of timeline.buffSpans) {
    if (buff.targetSlot !== 'team' || ACTION_MAP.get(buff.id)?.teamShield || !timeline.events.some((event) => !event.warnings.length &&
      event.slot === buff.sourceSlot && event.skillType !== 'Ultimate' &&
      buff.startTick >= event.startTick && buff.startTick <= event.endTick)) continue
    const key = buffEffectKey(buff)
    if (!credited.has(key)) buffs.add(buff.sourceSlot)
    credited.add(key)
  }
  return { ...teamActionCoverage(timeline.events), buffs: buffs.size }
}

export function compareRotationResults(a: ComparableRotation, b: ComparableRotation): number {
  const byValidity = Number(Boolean(a.timeline.warnings.length)) - Number(Boolean(b.timeline.warnings.length))
  if (byValidity) return byValidity
  const aKill = a.timeline.enemyKill
  const bKill = b.timeline.enemyKill
  if (aKill && bKill) {
    const byTime = (aKill.tick ?? Number.MAX_SAFE_INTEGER) - (bKill.tick ?? Number.MAX_SAFE_INTEGER)
    if (byTime) return byTime
  }
  const first = a.timeline.rotationBalance
  const second = b.timeline.rotationBalance
  if (first && second) {
    const closed = (result: ComparableRotation) =>
      result.timeline.rotationBalance?.sustainable && result.stunCycleCompleted !== false
    const byClosure = Number(Boolean(closed(b))) - Number(Boolean(closed(a)))
    if (byClosure) return byClosure
    const byBalance = Number(second.sustainable) - Number(first.sustainable)
    if (byBalance) return byBalance
    if (a.stunCycleCompleted !== undefined && b.stunCycleCompleted !== undefined) {
      const byRecovery = Number(b.stunCycleCompleted) - Number(a.stunCycleCompleted)
      if (byRecovery) return byRecovery
    }
    if (!first.sustainable) {
      const shortfalls = (balance: typeof first) => balance.repeatability?.warnings.length ??
        balance.resources.filter((resource) => resourceShortfall(resource) > 0).length
      const byDeficits = shortfalls(first) - shortfalls(second)
      if (byDeficits) return byDeficits
    }
    return b.timeline.dps - a.timeline.dps
  }
  return Number(b.stunCycleCompleted ?? false) - Number(a.stunCycleCompleted ?? false) || b.timeline.dps - a.timeline.dps
}

/** A recommendation must replay without action errors and meet its selected objective. */
export function canRecommendRotation(
  result: StrategySimulationResult, requireRepeatable = result.rotationSettings?.mode === 'repeatable', team?: TeamMemberBuild[],
): boolean {
  const { timeline } = result
  if (!timeline.events.length || timeline.warnings.length || !withinSearchLimit(result)) return false
  if (isCynthiaContinuation(timeline.events.at(-1)!.actionId)) return false
  if (!requireRepeatable) return true
  return timeline.rotationBalance?.sustainable === true && teamActionCoverage(timeline.events).overlaps > 0 &&
    (result.holdResourcesForStun !== false || !team || satisfiesMainDamageDealerUltimate(timeline, team))
}

function withinSearchLimit(rotation: StrategySimulationResult) {
  return rotation.timeline.totalTicks <= (rotation.searchLimitTicks ?? Infinity)
}

/** Rank cooperation and output after checking whether the round can repeat. */
export function compareTeamPlans(a: StrategySimulationResult, b: StrategySimulationResult, team: TeamMemberBuild[]): number {
  const byLengthLimit = Number(withinSearchLimit(b)) - Number(withinSearchLimit(a))
  if (byLengthLimit) return byLengthLimit
  const holdResourcesForStun = a.holdResourcesForStun !== false && b.holdResourcesForStun !== false
  const aKill = a.timeline.enemyKill?.tick
  const bKill = b.timeline.enemyKill?.tick
  if (aKill != null && aKill === bKill && !a.timeline.warnings.length && !b.timeline.warnings.length) {
    const aBreak = a.timeline.snapshots.find(({ enemyStunned }) => enemyStunned)?.enemyStunStartTick
    const bBreak = b.timeline.snapshots.find(({ enemyStunned }) => enemyStunned)?.enemyStunStartTick
    if (aBreak !== undefined && bBreak !== undefined && aBreak !== bBreak) return aBreak - bBreak
  }
  const legalRepeatable = a.rotationSettings?.mode === 'repeatable' && b.rotationSettings?.mode === 'repeatable' &&
    !a.timeline.warnings.length && !b.timeline.warnings.length
  if (legalRepeatable) {
    const byRepeatability = Number(b.timeline.rotationBalance?.sustainable === true) -
      Number(a.timeline.rotationBalance?.sustainable === true)
    if (byRepeatability) return byRepeatability
  }
  if (legalRepeatable && team.filter(({ characterId }) => characterId).length >= 3) {
    const left = teamPlay(a.timeline)
    const right = teamPlay(b.timeline)
    if (a.timeline.rotationBalance?.sustainable && b.timeline.rotationBalance?.sustainable) {
      const byOverlap = Number(right.overlaps > 0) - Number(left.overlaps > 0)
      if (byOverlap) return byOverlap
      if (!holdResourcesForStun && left.overlaps > 0) {
        const byMainUltimate = Number(satisfiesMainDamageDealerUltimate(b.timeline, team)) -
          Number(satisfiesMainDamageDealerUltimate(a.timeline, team))
        if (byMainUltimate) return byMainUltimate
        return b.timeline.dps - a.timeline.dps || right.ultimates - left.ultimates || a.timeline.totalTicks - b.timeline.totalTicks
      }
      if (left.overlaps > 0 && a.stunCycleCompleted === b.stunCycleCompleted) {
        // Reward broader ultimate coverage and cleaner endings while retaining the DPS tradeoff.
        const score = ({ timeline }: StrategySimulationResult, ultimates: number) => {
          const output = timeline.dps * (1 + 0.02 * ultimates)
          const stunEnd = timeline.snapshots.reduce((end, state) => Math.max(end, state.enemyStunEndTick), 0)
          if (!stunEnd) return output
          const tail = Math.max(0, timeline.totalTicks - stunEnd)
          const tailActions = timeline.events.filter(({ startTick }) => startTick >= stunEnd).length
          return output / (1 + (tail + 2 * tailActions) / 3000)
        }
        return score(b, right.ultimates) - score(a, left.ultimates) || a.timeline.totalTicks - b.timeline.totalTicks ||
          a.timeline.events.length - b.timeline.events.length
      }
      if (left.overlaps > 0) return compareRotationResults(a, b)
    }
    const byParticipation = right.used - left.used
    if (byParticipation) return byParticipation
    if (a.timeline.rotationBalance?.sustainable === b.timeline.rotationBalance?.sustainable) {
      const byTeamPlay = right.ultimates - left.ultimates || right.buffs - left.buffs ||
        (holdResourcesForStun ? right.burstUltimates - left.burstUltimates : 0) ||
        Math.min(4, right.overlaps) - Math.min(4, left.overlaps)
      if (byTeamPlay) return byTeamPlay
      if (!a.timeline.rotationBalance?.sustainable) return b.timeline.dps - a.timeline.dps
    }
  }
  if (a.rotationSettings?.mode === 'repeatable' && b.rotationSettings?.mode === 'repeatable' &&
    a.timeline.rotationBalance?.sustainable && b.timeline.rotationBalance?.sustainable &&
    !a.timeline.warnings.length && !b.timeline.warnings.length && a.stunCycleCompleted === b.stunCycleCompleted) {
    const aimsForStun = holdResourcesForStun && teamUsesStunWindow(team)
    const ultimateCoverage = (rotation: StrategySimulationResult) => {
      const casts = rotation.timeline.events.filter(({ actionId }) => (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
      if (!aimsForStun) return Number(casts.length > 0)
      if (casts.some(({ characterId, isStunnedHit }) => isStunnedHit && isBurstDamageDealer(characterId))) return 3
      return casts.some(({ isStunnedHit }) => isStunnedHit) ? 2 : Number(casts.length > 0)
    }
    const byCoverage = ultimateCoverage(b) - ultimateCoverage(a)
    if (byCoverage) return byCoverage
  }
  if (!a.timeline.rotationBalance && !b.timeline.rotationBalance && !a.timeline.enemyKill && !b.timeline.enemyKill &&
    a.stunCycleCompleted && b.stunCycleCompleted && !a.timeline.warnings.length && !b.timeline.warnings.length &&
    holdResourcesForStun && teamUsesStunWindow(team)) {
    const windowCasts = (result: StrategySimulationResult) => result.timeline.events.filter(({ actionId, isStunnedHit }) =>
      isStunnedHit && (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0).length
    const difference = windowCasts(b) - windowCasts(a)
    if (difference) return difference
  }
  return compareRotationResults(a, b)
}

export interface RotationImprovementRequest {
  currentOffensiveAssist?: boolean
  team: TeamMemberBuild[]
  enemy: EnemyDef
  formulaConfig: FormulaConfig
  objective: RotationObjective
  steps: RotationStep[]
  endTick: number
  preferredPolicy?: RotationSearchPolicy
  searchMode?: RotationSearchMode
  holdResourcesForStun?: boolean
  allowComboResumes?: boolean
}

export interface RotationImprovementCandidate extends StrategySimulationResult {
  team?: TeamMemberBuild[]
}

// Apply the input preset at the action boundary. The planner still scores all
// legal swaps, ultimates, executions and non-A/E controls in the same search.
function searchActions(...args: Parameters<typeof getAllowedForegroundActionsFromTimeline>) {
  const choices = getAllowedForegroundActionsFromTimeline(...args)
  const [team, timeline, , config, slot, tick, visualTick, allowResume] = args
  if (!config.offensiveAssist) return choices
  const hud = getHudStateAtTick(timeline, tick, visualTick)
  const character = team.find(member => member.slot === slot)?.characterId
  if (!character || !hud) return []
  const events = visualTick === undefined ? timeline.events :
    timeline.events.filter(event => (event.visualStartTick ?? event.startTick) <= visualTick)
  const next = assistNextAction(character, slot, events, hud, choices, Boolean(allowResume))
  return choices.filter(({ action }) => isAssistControl(action) || action.id === next)
}

// A manual reference or a multi-step edit can bypass the individual move picker.
// Re-evaluate changed A/E inputs against their actual prefix before accepting it.
export function firstAssistInputIssue(team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig,
  steps: RotationStep[], allowResume = false, source?: StrategySimulationResult) {
  const rules = config.offensiveAssist ? config : { ...config, offensiveAssist: true }
  const previous = new Map(source?.steps.map((step, i) => [step.id, { step, prior: source.steps[i - 1] }]))
  let stats: ReturnType<typeof computeTeamStats> | undefined
  for (const [i, step] of steps.entries()) {
    const action = ACTION_MAP.get(step.actionId)
    const issue = { stepId: step.id, slot: step.slot, startTick: step.startTick, actionId: step.actionId }
    if (!action) return { ...issue, expectedActionId: undefined }
    if (isAssistControl(action)) continue
    const old = previous.get(step.id)
    const prior = steps[i - 1]
    if (old && old.step.actionId === step.actionId && old.step.slot === step.slot &&
        old.prior?.id === prior?.id && old.prior?.actionId === prior?.actionId) continue
    stats ??= computeTeamStats(team, enemy)
    const prefix = simulateTimeline(team, steps.slice(0, i), enemy, rules, 0, false, { teamStats: stats })
    const visual = step.timeBasis === 'display' ? step.startTick : undefined
    const tick = visual === undefined ? step.startTick : calculationTickFromVisual(visual, prefix.timeStopIntervals)
    const expected = searchActions(team, prefix, enemy, rules, step.slot, tick, visual, allowResume)
      .find(item => item.allowed && !isAssistControl(item.action))
    if (expected?.action.id !== step.actionId) return { ...issue, expectedActionId: expected?.action.id }
  }
}

function followsAssistInputs(team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig,
  steps: RotationStep[], allowResume = false, source?: StrategySimulationResult) {
  return (!config.offensiveAssist && !source?.rotationSettings?.offensiveAssist) ||
    !firstAssistInputIssue(team, enemy, config, steps, allowResume, source)
}

/** Local refinements may keep switch-back links already present in the edited rotation. */
function preservesComboResumes(timeline: TimelineResult, source: StrategySimulationResult): boolean {
  if (source.allowComboResumes) return true
  return timeline.events.every(({ stepId, actionId, resumedComboFrom }) => !resumedComboFrom ||
    source.timeline.events.some((event) => event.stepId === stepId && event.actionId === actionId &&
      event.resumedComboFrom === resumedComboFrom))
}

/** Try adding a cast without replacing the rest of the actual winning rotation. */
export function compareUltimateInsertions(
  team: TeamMemberBuild[], rotation: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
) {
  let best = rotation
  const energyLimited = new Set<number>()
  const settings = rotation.rotationSettings
  if (!rotation.steps.length || !(settings?.mode === 'repeatable' || settings?.stopAtKill)) return { best, energyLimited }
  if (rotation.steps.some(({ actionId }) => {
    const action = ACTION_MAP.get(actionId)
    return action && !canAutoScheduleAction(action)
  })) return { best, energyLimited }
  const steps = toVisualRotationSteps(rotation.steps, config)
  const end = rotation.timeline.totalTicks
  const ids = new Set(steps.map(({ id }) => id))
  let castId = 'inserted_ultimate'
  while (ids.has(castId) || ids.has(`${castId}_finish`)) castId += '_'
  const pause = rotation.timeline.timeStopIntervals
  const boundaries = new Set([
    ...steps.map(({ startTick }) => startTick),
    ...rotation.timeline.events.map(({ endTick, visualEndTick }) => visualEndTick ?? visualTickFromCalculation(endTick, pause)),
    ...rotation.timeline.snapshots.filter(({ tick, enemyStunStartTick }) => tick === enemyStunStartTick)
      .map(({ tick }) => visualTickFromCalculation(tick, pause)),
    visualEndTickForBattleDuration(steps, config, end),
  ])
  const casts = team.flatMap(({ slot, characterId }) => {
    const ultimates = (ACTIONS_BY_CHAR.get(characterId ?? '') ?? []).filter((action) => action.ultCost > 0 && canAutoScheduleAction(action))
    return ultimates.length ? [{ slot, ultimates, starts: new Set<number>() }] : []
  })
  for (const targetTick of boundaries) {
    const tick = Math.max(0, Math.round(targetTick))
    const layout = buildVisualTimeline(steps.filter((step) => step.startTick < tick), config)
    for (const { slot, starts } of casts) starts.add(getEarliestVisualStart(layout, slot, tick))
  }
  const teamStats = computeTeamStats(team, enemy)
  const isEnergyWarning = (message: string) => message.includes('绝技能量不足')
  const replay = (trial: RotationStep[], allowEarlyStop = true) => replayRotation(team, trial, enemy, config,
    0, settings, undefined, {
      teamStats, stopOnOpeningWarning: allowEarlyStop ? (message) => !isEnergyWarning(message) : undefined,
    })

  for (const { slot, ultimates, starts } of casts) {
    const replayed = new Set<string>()
    for (const startTick of starts) {
      for (const action of ultimates) {
        const inserted: RotationStep = { id: castId, slot, actionId: action.id, startTick, timeBasis: 'display' }
        let trial = normalizeRotationSteps([...steps, inserted], config, [castId])
        const key = JSON.stringify(trial)
        if (replayed.has(key)) continue
        replayed.add(key)
        // Ashley's first replay can still be repaired by adding its scheduled follow-up.
        let timeline = replay(trial, action.id !== ASHLEY_QUENCH_ACTION_ID)
        const cast = timeline.events.find(({ stepId, actionId }) => stepId === castId && actionId === action.id)
        if (!cast) continue
        if (action.id === ASHLEY_QUENCH_ACTION_ID && timeline.enemyKill?.tick == null) {
          const hasFinisher = timeline.events.some(({ slot: actor, actionId, startTick }) =>
            actor === slot && actionId === ASHLEY_FINISHER_ID && startTick > cast.startTick)
          if (!hasFinisher) {
            const expiry = getPendingAshleyFinisherTick(timeline.events, slot) ?? getAshleyQuenchEndTick(cast.startTick)
            const finishId = `${castId}_finish`
            const finishAt = visualTickFromCalculation(expiry, timeline.timeStopIntervals)
            trial = normalizeRotationSteps([...trial, {
              id: finishId, slot, actionId: ASHLEY_FINISHER_ID, startTick: finishAt, timeBasis: 'display',
            }], config, [finishId])
            timeline = replay(trial)
          }
        }
        if (!preservesComboResumes(timeline, rotation)) continue
        const included = new Set(timeline.events.map(({ stepId }) => stepId))
        const recovery = rotation.stunCycleCompleted === undefined ? 0 : getFirstStunEndTick(timeline.snapshots)
        const candidate: StrategySimulationResult = {
          ...rotation,
          steps: timeline.enemyKill?.tick != null ? trial.filter(({ id }) => included.has(id)) : trial,
          timeline,
          stunCycleCompleted: rotation.stunCycleCompleted === undefined ? undefined : recovery > 0 && recovery <= timeline.totalTicks,
          strategy: { ...rotation.strategy, targetDurationSec: timeline.totalSeconds },
        }
        if (!timeline.warnings.length && withinSearchLimit(candidate) && compareTeamPlans(candidate, best, team) < 0 &&
            followsAssistInputs(team, enemy, config, candidate.steps, rotation.allowComboResumes, rotation)) best = candidate
        const warnings = [...timeline.warnings, ...(timeline.rotationBalance?.repeatability?.warnings ?? [])]
        if (!warnings.length || warnings.some(({ message }) => !isEnergyWarning(message))) continue
        if (settings.stopAtKill && timeline.dps <= rotation.timeline.dps &&
          (timeline.enemyKill?.tick ?? Infinity) >= (rotation.timeline.enemyKill?.tick ?? Infinity)) continue
        for (const { stepId } of warnings) {
          const failedSlot = trial.find(({ id }) => id === stepId)?.slot
          if (failedSlot !== undefined) energyLimited.add(failedSlot)
        }
      }
    }
  }
  return { best, energyLimited }
}

/** Simulate actions in idle or detached windows and replay the whole round before accepting a gain. */
export function compareCatalogInsertions(
  team: TeamMemberBuild[], rotation: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig, passes = 3,
): StrategySimulationResult {
  if (team.filter(({ characterId }) => characterId).length < 2 || !rotation.steps.length ||
      rotation.timeline.warnings.length || rotation.steps.some(({ actionId }) =>
        !ACTION_MAP.has(actionId) || !canScheduleCatalogAction(ACTION_MAP.get(actionId)!))) return rotation
  const stats = computeTeamStats(team, enemy)
  const support = team.flatMap(({ slot, characterId }) => getCharacterComboGuides(characterId ?? '')
    .filter(({ buffs }) => buffs?.length).map((guide) => ({ slot, guide })))
  const settings = rotation.rotationSettings
  const simulate = (steps: RotationStep[]) =>
    simulateTimeline(team, steps, enemy, config, 0, false, { teamStats: stats })
  let best = rotation
  for (let pass = 0; pass < passes; pass++) {
    const baseline = best
    const end = baseline.timeline.totalTicks
    const steps = toVisualRotationSteps(baseline.steps, config)
    const intervals = baseline.timeline.timeStopIntervals
    const prefix = buildVisualTimeline([], config)
    let id = `gap_${pass}`
    while (steps.some((step) => step.id.startsWith(id))) id += '_'
    const trials: { steps: RotationStep[]; score: number; support: boolean }[] = []
    for (const [index, next] of steps.entries()) {
      const previous = steps[index - 1]
      const beforeNext = next.startTick - 1
      const floor = previous ? previous.startTick + 2 : 0
      const nextAction = ACTION_MAP.get(next.actionId)!
      const local: typeof trials = []
      let beforeBoundary: TimelineResult | undefined
      for (const { slot, characterId } of team) {
        if (!characterId) continue
        const startTick = getEarliestVisualStart(prefix, slot, floor)
        const allowSupportDelay = slot !== previous?.slot && slot !== next.slot && startTick <= next.startTick
        if (startTick > beforeNext && !allowSupportDelay) continue
        const tick = calculationTickFromVisual(startTick, intervals)
        if (tick >= end) continue
        const last = previous && baseline.timeline.events.find(({ stepId }) => stepId === previous.id)
        const insertionState = config.offensiveAssist || tick === calculationTickFromVisual(next.startTick, intervals)
          ? beforeBoundary ??= simulate(steps.slice(0, index)) : baseline.timeline
        const available = searchActions(team, insertionState, enemy, config, slot, tick,
          startTick, rotation.allowComboResumes ?? false)
          .filter((item) => {
            const previousId = last?.slot === slot && isComboInputInTime(item.action, last, tick, startTick, config)
              ? last.actionId : undefined
            return item.allowed && (rotation.allowComboResumes || !item.resumesCombo) &&
              canStartCatalogAction(item.action, item.comboPredecessorId ?? previousId)
          })
        const supportRoutes = support.filter((entry) => entry.slot === slot && (allowSupportDelay || startTick < beforeNext))
          .map(({ guide }) => guide.actions)
        const paths = available.filter(({ action }) => action.ultCost === 0 && action.skillType !== 'Execution' && action.id !== ALF_SLIDE)
          .map(({ action }) => ({ actions: [action], support: false }))
        for (const actions of supportRoutes) {
          if (available.some(({ action }) => action.id === actions[0].id)) paths.push({ actions, support: true })
        }
        for (const { actions, support: isSupport } of paths) {
          const nextPredecessor = slot === next.slot ? actions.at(-1)?.id : rotation.allowComboResumes
            ? steps.slice(0, index).reverse().find((step) => step.slot === next.slot)?.actionId : undefined
          if (!canStartCatalogAction(nextAction, nextPredecessor)) continue
          const layout = { spans: new Map(prefix.spans), intervals: [...prefix.intervals] }
          let start = startTick
          const inserted = actions.map((action, offset): RotationStep => {
            const step = { id: `${id}_${offset}`, slot, actionId: action.id, startTick: start, timeBasis: 'display' as const }
            appendVisualStep(layout, step, config)
            start += getComboActionDurationTicks(action, config, actions[offset + 1])
            return step
          })
          const ready = getEarliestVisualStart(layout, next.slot, next.startTick, true, nextAction)
          const delay = Math.max(0, ready - next.startTick)
          if (delay > 0 && (!isSupport || !allowSupportDelay || delay > 40)) continue
          const score = actions.reduce((sum, action) =>
            sum + (action.scalesLv1To20[0] ?? 0) + action.stunGain / Math.max(1, enemy.maxStun), 0)
          const suffix = delay > 0 ? steps.slice(index).map((step) => ({ ...step, startTick: step.startTick + delay })) : steps.slice(index)
          const trial = [...steps.slice(0, index), ...inserted, ...suffix]
          if (alignCoaxialSwitches(trial, config).delay) continue
          local.push({ steps: trial,
            score: (score + (isSupport ? 1 : 0)) / (1 + delay / 10), support: isSupport })
        }
      }
      // Keep a candidate from each kind of opening before the global shortlist.
      local.sort((a, b) => b.score - a.score)
      const normal = local.find((trial) => !trial.support)
      const buff = local.find((trial) => trial.support)
      if (normal) trials.push(normal)
      if (buff) trials.push(buff)
      appendVisualStep(prefix, next, config, steps[index + 1]?.startTick)
    }
    const normal = trials.filter((trial) => !trial.support).sort((a, b) => b.score - a.score).slice(0, 20)
    const buffs = trials.filter((trial) => trial.support).sort((a, b) => b.score - a.score).slice(0, 12)
    const maxHp = settings?.stopAtKill ? getFiniteEnemyHp(enemy) : undefined
    const shortlist = [...buffs, ...normal].flatMap((trial) => {
      let sample = simulate(trial.steps)
      if (maxHp !== undefined) sample = clipTimelineToEnemyKill(sample, maxHp)
      return sample.warnings.length ? [] : [{ ...trial, sample }]
    }).sort((a, b) => compareRotationResults({ timeline: a.sample }, { timeline: b.sample }))
    const strongestBuff = shortlist.find((entry) => entry.support)
    const finalists = new Set(shortlist.slice(0, 6))
    if (strongestBuff) finalists.add(strongestBuff)
    for (const trial of finalists) {
      const timeline = settings ? replayRotation(team, trial.steps, enemy, config, 0, settings) : trial.sample
      if (timeline.warnings.length || !preservesComboResumes(timeline, rotation) ||
          (baseline.stunCycleCompleted && timeline.stunCount > baseline.timeline.stunCount)) continue
      const recovery = baseline.stunCycleCompleted === undefined ? 0 : getFirstStunEndTick(timeline.snapshots)
      const included = timeline.enemyKill?.tick != null ? new Set(timeline.events.map(({ stepId }) => stepId)) : undefined
      const candidate = { ...baseline, steps: included ? trial.steps.filter(({ id }) => included.has(id)) : trial.steps, timeline,
        strategy: { ...baseline.strategy, targetDurationSec: timeline.totalSeconds },
        stunCycleCompleted: baseline.stunCycleCompleted === undefined ? undefined : recovery > 0 && recovery <= timeline.totalTicks,
      }
      if (withinSearchLimit(candidate) && compareTeamPlans(candidate, best, team) < 0 &&
          followsAssistInputs(team, enemy, config, candidate.steps, baseline.allowComboResumes, baseline)) best = candidate
    }
    if (best === baseline) break
  }
  return best
}

function compareCycleEndings(
  team: TeamMemberBuild[], rotation: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
): { best: StrategySimulationResult; shortest?: StrategySimulationResult } {
  if (rotation.rotationSettings?.mode !== 'repeatable' || !rotation.stunCycleCompleted ||
      team.filter(({ characterId }) => characterId).length !== 4 ||
      rotation.steps.some(({ actionId }) => {
        const action = ACTION_MAP.get(actionId)
        return !action || !canScheduleCatalogAction(action)
      })) return { best: rotation }
  const stunEnd = getFirstStunEndTick(rotation.timeline.snapshots)
  if (!stunEnd) return { best: rotation }
  const steps = toVisualRotationSteps(rotation.steps, config)
  const events = new Map(rotation.timeline.events.map((event) => [event.stepId, event]))
  const firstStunEnding = Math.max(1, steps.findIndex((step) =>
    (events.get(step.id)?.endTick ?? 0) >= stunEnd))
  const teamStats = computeTeamStats(team, enemy)
  const considered = new Set<string>()
  let best = rotation
  let shortest: StrategySimulationResult | undefined
  function consider(trial: RotationStep[]) {
    const key = trial.map(({ id, actionId, startTick }) => `${id}:${actionId}:${startTick}`).join('|')
    if (considered.has(key) || alignCoaxialSwitches(trial, config).delay) return
    considered.add(key)
    const timeline = replayRotation(team, trial, enemy, config, 0, rotation.rotationSettings, undefined, { teamStats })
    if (!preservesComboResumes(timeline, rotation)) return
    // The editor permits some manually selected attack stages. A generated route still needs the catalog chain.
    if (timeline.events.some(({ actionId, slot, startTick, visualStartTick, resumedComboFrom }, index, events) => {
      const action = ACTION_MAP.get(actionId)
      if (!action) return true
      const previous = resumedComboFrom ? events.find(({ stepId }) => stepId === resumedComboFrom) : events[index - 1]
      const previousId = previous?.slot === slot &&
        (resumedComboFrom || isComboInputInTime(action, previous, startTick, visualStartTick ?? startTick, config))
        ? previous.actionId : undefined
      return !canStartCatalogAction(action, previousId)
    })) return
    const end = getFirstStunEndTick(timeline.snapshots)
    const candidate = {
      ...rotation, steps: trial, timeline,
      stunCycleCompleted: end > 0 && end <= timeline.totalTicks,
      strategy: { ...rotation.strategy, targetDurationSec: timeline.totalSeconds },
    }
    if (!candidate.stunCycleCompleted || !canRecommendRotation(candidate, undefined, team) ||
        !followsAssistInputs(team, enemy, config, trial, rotation.allowComboResumes, rotation)) return
    if (compareTeamPlans(candidate, best, team) < 0) best = candidate
    if (timeline.dps >= rotation.timeline.dps && timeline.totalTicks < rotation.timeline.totalTicks &&
        (!shortest || timeline.totalTicks < shortest.timeline.totalTicks ||
          (timeline.totalTicks === shortest.timeline.totalTicks && timeline.dps > shortest.timeline.dps))) shortest = candidate
  }
  function removeFiller(branch: RotationStep[], id: string) {
    const index = branch.findIndex((step) => step.id === id)
    if (index < 0) return
    const trial = branch.filter((step) => step.id !== id)
    const compacted = moveSelectedStepEarlier(trial, config, trial[index]?.id ?? null)
    consider(compacted?.steps ?? trial)
  }
  const endings = steps.slice(firstStunEnding).map((_, index) => firstStunEnding + index + 1)
  for (const count of new Set([...endings.slice(0, 12), ...endings.slice(-4)])) {
    consider(steps.slice(0, count))
  }

  // Compare leaving a gap empty, or spending the released time on the rest of the route.
  const shortEndings = endings.slice(0, 5).map((count) => steps.slice(0, count))
  const lateFillers = steps.filter((step) => {
    const event = events.get(step.id)
    return event && event.startTick >= stunEnd - 10 &&
      !(ACTION_MAP.get(event.actionId)?.ultCost || event.skillType === 'Execution')
  }).slice(0, 10)
  for (const branch of [...shortEndings, best.steps]) {
    for (const filler of lateFillers) removeFiller(branch, filler.id)
  }
  const overlapFillers = best.steps.filter((step, index, branch) => {
    const event = events.get(step.id)
    const before = events.get(branch[index - 1]?.id)
    return event && !(ACTION_MAP.get(event.actionId)?.ultCost || event.skillType === 'Execution') &&
      (/^(overlap|gap)_/.test(step.id) || (before && before.slot !== event.slot && before.endTick > event.startTick))
  }).slice(0, 12)
  for (const filler of overlapFillers) removeFiller(best.steps, filler.id)
  const compareCastTiming = rotation.holdResourcesForStun === false
  for (let pass = 0; pass < (compareCastTiming ? 3 : 2); pass++) {
    const before = best
    const ordered = toVisualRotationSteps(before.steps, config)
    for (const [index, step] of ordered.entries()) {
      const compacted = moveSelectedStepEarlier(ordered, config, step.id)
      if (compacted) consider(compacted.steps)
      if (!compareCastTiming) continue
      const action = ACTION_MAP.get(step.actionId)!
      if (action.ultCost === 0 && action.skillType !== 'Execution') continue
      // Moving one cast past a nearby teammate may expose a different buffered switch window.
      for (const offset of [-2, -1, 1, 2]) {
        const destination = index + offset
        if (!ordered[destination] || ordered[destination].slot === step.slot) continue
        const changed = ordered.filter((_, position) => position !== index)
        changed.splice(destination, 0, step)
        const first = Math.min(destination, index)
        const trial = changed.slice(0, first)
        const layout = buildVisualTimeline(trial, config)
        let shift = 0
        for (let position = first; position < changed.length; position++) {
          const move = changed[position]
          const originalStart = ordered[position].startTick
          const startTick = getEarliestVisualStart(layout, move.slot, originalStart + shift, true, ACTION_MAP.get(move.actionId))
          shift = startTick - originalStart
          const scheduled = { ...move, startTick }
          appendVisualStep(layout, scheduled, config)
          trial.push(scheduled)
        }
        consider(trial)
      }
    }
    if (before === best) break
  }
  if (best !== rotation) {
    const compacted = best.steps
    for (const filler of lateFillers) removeFiller(compacted, filler.id)
  }
  if (compareCastTiming) {
    const ending = best
    const ordered = toVisualRotationSteps(ending.steps, config)
    const layout = buildVisualTimeline(ordered, config)
    const previous = ordered.at(-1)!
    const prevEvent = ending.timeline.events.find(({ stepId }) => stepId === previous.id)
    const endTick = visualEndTickForBattleDuration(ordered, config, ending.timeline.totalTicks)
    let id = 'compact_tail'
    while (ordered.some((step) => step.id === id)) id += '_'
    // Use any remaining time without making the closed round longer.
    for (const { slot, characterId } of team) {
      if (!characterId) continue
      const startTick = getEarliestVisualStart(layout, slot, previous.startTick + 1)
      if (startTick >= endTick) continue
      const tick = calculationTickFromVisual(startTick, layout.intervals)
      const actions = searchActions(team, ending.timeline, enemy, config, slot, tick,
        startTick, rotation.allowComboResumes ?? false)
      for (const { action, allowed, durationTicks, comboPredecessorId, resumesCombo } of actions) {
        const previousId = prevEvent?.slot === slot && isComboInputInTime(action, prevEvent, tick, startTick, config)
          ? prevEvent.actionId : undefined
        if (!allowed || action.id === ALF_SLIDE || !canScheduleCatalogAction(action) || startTick + durationTicks > endTick ||
            (resumesCombo && !rotation.allowComboResumes) ||
            !canStartCatalogAction(action, comboPredecessorId ?? previousId)) continue
        consider([...ordered, { id, slot, actionId: action.id, startTick, timeBasis: 'display' }])
      }
    }
  }
  return { best, shortest }
}

export function searchRotationCandidates(
  team: TeamMemberBuild[], enemy: EnemyDef, formulaConfig: FormulaConfig,
  objective: RotationObjective, preferredPolicy?: RotationSearchPolicy,
  { checkUltimates = compareUltimateInsertions, searchMode, holdResourcesForStun, allowComboResumes }: {
    checkUltimates?: typeof compareUltimateInsertions; searchMode?: RotationSearchMode
    holdResourcesForStun?: boolean; allowComboResumes?: boolean
  } = {},
): StrategySimulationResult[] {
  if (preferredPolicy === 'assist') formulaConfig = { ...formulaConfig, offensiveAssist: true }
  if (searchMode === 'quick') {
    return searchTeamRotations(team, enemy, formulaConfig, objective, true, preferredPolicy ?? 'standard', {
      holdResourcesForStun, allowComboResumes, beamSearch: { prefixes: 0, replays: 0 },
    })
  }
  const plans = searchTeamRotations(team, enemy, formulaConfig, objective, false, preferredPolicy,
    { fundedOpening: true, holdResourcesForStun, allowComboResumes })
  if (holdResourcesForStun === false && objective === 'repeatable' &&
      !plans.some(({ strategy }) => strategy.id.endsWith('_window_funded_cycle'))) {
    // The funded candidate normally keeps the same window route the focused search would use.
    // If it could not close, retain the focused search's other valid routes too.
    const windowPlans = searchTeamRotations(team, enemy, formulaConfig, objective, false, preferredPolicy,
      { fundedOpening: true, holdResourcesForStun: true, allowComboResumes })
    plans.push(...windowPlans.filter((plan) => canRecommendRotation(plan, true, team)).map((plan) => ({
      ...plan, holdResourcesForStun: false, strategy: {
        ...plan.strategy, id: `${plan.strategy.id}_window`, name: `${plan.strategy.name} · 晕眩窗口对照`,
      },
    })))
  }
  const candidates = plans.filter((plan) => withinSearchLimit(plan) && plan.timeline.events.length > 0 && !plan.timeline.warnings.length)
  const checkedUltimates = new Set<StrategySimulationResult>()
  for (const [index, candidate] of candidates.entries()) {
    if (candidate.strategy.id.endsWith('_funded_cycle') &&
        (holdResourcesForStun !== false || satisfiesMainDamageDealerUltimate(candidate.timeline, team))) {
      const refined = compareCycleEndings(team, candidate, enemy, formulaConfig).best
      candidates[index] = refined
      checkedUltimates.add(refined)
      continue
    }
    const inserted = checkUltimates(team, candidate, enemy, formulaConfig).best
    if (inserted === candidate) checkedUltimates.add(candidate)
    const tuned = compareCatalogInsertions(team, inserted, enemy, formulaConfig, index === 0 ? 6 : 2)
    candidates[index] = compareCycleEndings(team, tuned, enemy, formulaConfig).best
  }
  candidates.sort((a, b) => compareTeamPlans(a, b, team))
  if (candidates[0] && !checkedUltimates.has(candidates[0])) {
    candidates[0] = checkUltimates(team, candidates[0], enemy, formulaConfig).best
  }
  if (candidates[0]) {
    const prepared = compareOpeningBuffs(team, candidates[0], enemy, formulaConfig)
    candidates[0] = compareChargedSupportReplacements(team, prepared, enemy, formulaConfig)
  }
  return candidates
}

/** Reorder existing support casts and close idle gaps before comparing complete replays. */
export function compareOpeningBuffs(
  team: TeamMemberBuild[], rotation: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
): StrategySimulationResult {
  if (rotation.rotationSettings?.mode !== 'repeatable' || !rotation.steps.length ||
      rotation.timeline.warnings.some(({ message }) =>
        ![FOREGROUND_OVERLAP, REPEATED_ACTION_OVERLAP, EXECUTION_OVERLAP].some((reason) => message.endsWith(reason)))) return rotation
  const events = new Map(rotation.timeline.events.filter(({ warnings }) => !warnings.length).map((event) => [event.stepId, event]))
  const steps = toVisualRotationSteps(rotation.steps, config).filter(({ id }) => events.has(id))
  if (!steps.length) return rotation
  const teamStats = computeTeamStats(team, enemy)
  let best = rotation
  function consider(trial: RotationStep[]) {
    const aligned = alignCoaxialSwitches(trial, config).steps
    const timeline = replayRotation(team, aligned, enemy, config, 0, rotation.rotationSettings, undefined, { teamStats })
    if (!preservesComboResumes(timeline, rotation)) return
    const recovery = getFirstStunEndTick(timeline.snapshots)
    const candidate = {
      ...rotation, steps: aligned, timeline,
      stunCycleCompleted: rotation.stunCycleCompleted === undefined ? undefined : recovery > 0 && recovery <= timeline.totalTicks,
      strategy: { ...rotation.strategy, targetDurationSec: timeline.totalSeconds },
    }
    if (canRecommendRotation(candidate, true, team) && compareTeamPlans(candidate, best, team) < 0 &&
        followsAssistInputs(team, enemy, config, candidate.steps, rotation.allowComboResumes, rotation)) best = candidate
  }
  if (steps.length !== rotation.steps.length) consider(steps)

  const burst = steps.find((step) => {
    const action = ACTION_MAP.get(step.actionId)
    return action && action.ultCost > 0 && isBurstDamageDealer(action.characterId)
  })
  const support = new Map<number, RotationStep>()
  if (burst) {
    const burstTick = events.get(burst.id)!.startTick
    const covered = new Set(rotation.timeline.buffSpans.filter((buff) =>
      buff.sharedAcrossSources && buff.startTick <= burstTick && buff.endTick > burstTick).map(buffEffectKey))
    for (const step of steps.slice(steps.indexOf(burst) + 1)) {
      const event = events.get(step.id)!
      if (step.slot === burst.slot || support.has(step.slot) || event.skillType === 'Execution') continue
      const effects = rotation.timeline.buffSpans.filter((buff) =>
        buff.sourceSlot === step.slot && buff.targetSlot === 'team' &&
        buff.startTick >= event.startTick && buff.startTick <= event.endTick && !covered.has(buffEffectKey(buff)))
      if (!effects.length) continue
      support.set(step.slot, step)
      for (const buff of effects) if (buff.sharedAcrossSources) covered.add(buffEffectKey(buff))
    }
  }
  const idleBefore = new Map<string, number>()
  let idle = 0
  let coveredUntil = 0
  for (const step of steps) {
    const event = events.get(step.id)!
    idle += Math.max(0, step.startTick - coveredUntil)
    idleBefore.set(step.id, idle)
    coveredUntil = Math.max(coveredUntil, event.visualEndTick ?? event.endTick)
  }
  const castOrder = [...support.values()]
  const openings = castOrder.map((step) => [step])
  if (castOrder.length > 1) openings.push(castOrder)
  if (idle > 0) openings.push([])
  for (const setup of openings) {
    const order = [...setup, ...steps.filter((step) => !setup.includes(step))]
    const layout = buildVisualTimeline([], config)
    const trial: RotationStep[] = []
    for (const [index, step] of order.entries()) {
      const floor = trial.at(-1)?.startTick ?? 0
      const desired = index < setup.length ? floor : Math.max(floor, step.startTick - idleBefore.get(step.id)!)
      const startTick = getEarliestVisualStart(layout, step.slot, desired, true, ACTION_MAP.get(step.actionId))
      const move = { ...step, startTick }
      trial.push(move)
      appendVisualStep(layout, move, config)
    }
    consider(trial)
  }
  return best
}

/** Compare a support's charged buff in place of their tap, including any newly required chain entry. */
function compareChargedSupportReplacements(
  team: TeamMemberBuild[], rotation: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
): StrategySimulationResult {
  if (rotation.rotationSettings?.mode !== 'repeatable' || !canRecommendRotation(rotation, true, team)) return rotation
  const alternatives = new Map(team.flatMap(({ slot, characterId }) => {
    const role = CHARACTER_MAP.get(characterId ?? '')?.roleTag
    if (!role?.endsWith('支援') && !role?.endsWith('治疗')) return []
    const actions = getCharacterComboGuides(characterId ?? '').flatMap(({ actions, buffs }) => {
      const [action] = actions
      return actions.length === 1 && buffs?.length && action.skillType === 'SelfSkill' &&
        (action.chargeTicks ?? 0) > 0 && canStartCatalogAction(action) ? [action] : []
    })
    return actions.length ? [[slot, actions] as const] : []
  }))
  if (!alternatives.size) return rotation
  const base = toVisualRotationSteps(rotation.steps, config)
  const initialSlot = team.find(({ characterId }) => characterId)?.slot
  const teamStats = computeTeamStats(team, enemy)
  const seen = new Set<string>()
  let best = rotation

  function evaluate(trial: RotationStep[], sourceSlot: number, entryBudget = 1) {
    const { steps } = alignCoaxialSwitches(trial, config, initialSlot)
    const signature = steps.map(({ slot, actionId, startTick }) => `${slot}:${actionId}:${startTick}`).join('|')
    if (seen.has(signature)) return
    seen.add(signature)
    const opening = simulateTimeline(team, steps, enemy, config, 0, false, { teamStats, stopOnWarning: () => true })
    const warning = opening.warnings[0]
    if (warning) {
      if (!entryBudget || !warning.message.endsWith(SWITCH_REQUIRES_CHAIN)) return
      const at = steps.findIndex(({ id }) => id === warning.stepId)
      const blocked = steps[at]
      if (!blocked) return
      const characterId = team.find(({ slot }) => slot === blocked.slot)?.characterId ?? ''
      for (const chain of ACTIONS_BY_CHAR.get(characterId) ?? []) {
        if (chain.skillType !== 'ChainSkill' || chain.reactorCost <= 0 || !canStartCatalogAction(chain)) continue
        let id = 'support_chain'
        while (steps.some((step) => step.id === id)) id += '_'
        const entry = { ...blocked, id, actionId: chain.id, durationTicksOverride: undefined }
        evaluate([...steps.slice(0, at), entry, ...steps.slice(at)], sourceSlot, entryBudget - 1)
      }
      return
    }
    if (opening.dps <= best.timeline.dps || opening.totalTicks > (rotation.searchLimitTicks ?? Infinity) ||
        !preservesComboResumes(opening, rotation) || !opening.buffSpans.some((buff) =>
          buff.sourceSlot === sourceSlot && buff.targetSlot === 'team' && buff.startTick < opening.totalTicks &&
          !hasBuffCoverage(rotation.timeline.buffSpans, buffEffectKey(buff), buff.startTick, Math.min(buff.endTick, opening.totalTicks)))) return
    const timeline = replayRotation(team, steps, enemy, config, 0, rotation.rotationSettings, undefined, { teamStats })
    const recovery = getFirstStunEndTick(timeline.snapshots)
    const candidate = { ...rotation, steps, timeline,
      stunCycleCompleted: rotation.stunCycleCompleted === undefined ? undefined : recovery > 0 && recovery <= timeline.totalTicks,
      strategy: { ...rotation.strategy, targetDurationSec: timeline.totalSeconds },
    }
    if (canRecommendRotation(candidate, true, team) && compareTeamPlans(candidate, best, team) < 0 &&
        followsAssistInputs(team, enemy, config, candidate.steps, rotation.allowComboResumes, rotation)) best = candidate
  }

  for (const [index, step] of base.entries()) {
    const original = ACTION_MAP.get(step.actionId)
    if (original?.skillType !== 'SelfSkill' || original.chargeTicks || !canStartCatalogAction(original)) continue
    for (const action of alternatives.get(step.slot) ?? []) {
      if (base.some(({ slot, actionId }) => slot === step.slot && actionId === action.id)) continue
      const duration = getEffectiveDurationTicks(action, config)
      const next = base[index + 1]
      const release = next?.slot === step.slot ? duration : getForegroundReleaseTicks(action, duration)
      const delay = next ? Math.max(0, step.startTick + release - next.startTick) : 0
      const replacement = { ...step, actionId: action.id, durationTicksOverride: undefined }
      for (const shift of new Set([0, delay])) {
        const suffix = base.slice(index + 1).map((move) => ({ ...move, startTick: move.startTick + shift }))
        evaluate([...base.slice(0, index), replacement, ...suffix], step.slot)
      }
    }
  }
  return best
}

export function retryRepeatableRotations(
  team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig, preferredPolicy: RotationSearchPolicy = 'damage',
  options?: { withoutStunWindow?: true; openingHint?: CursorHudState; holdResourcesForStun?: boolean; allowComboResumes?: boolean },
): StrategySimulationResult[] {
  const extended = options?.withoutStunWindow ? { withoutStunWindow: true as const, openingHint: options.openingHint } : undefined
  const retries = searchTeamRotations(team, enemy, config, 'repeatable', Boolean(extended), preferredPolicy, {
    retryResourceCycle: extended ?? true,
    holdResourcesForStun: options?.holdResourcesForStun,
    allowComboResumes: options?.allowComboResumes,
  })
  return extended ? retries : retries.map((candidate) => compareCycleEndings(team, candidate, enemy, config).best)
}

export function findRotationImprovements({
  team, enemy, formulaConfig, objective, steps, endTick, preferredPolicy, searchMode, holdResourcesForStun, allowComboResumes, currentOffensiveAssist,
}: RotationImprovementRequest, {
  adjustLoadout, prepareLoadout,
}: {
  adjustLoadout?: (draft: StrategySimulationResult, current?: StrategySimulationResult) => RotationImprovementCandidate | undefined
  prepareLoadout?: () => TeamMemberBuild[] | undefined
} = {}) {
  const duration = objective === 'kill' && getFiniteEnemyHp(enemy) === undefined ? 'repeatable' : objective
  const requireRepeatable = duration === 'repeatable'
  const canSearch = !requireRepeatable || team.filter(({ characterId }) => characterId).length === 4
  const assist = preferredPolicy === 'assist'
  const standard = preferredPolicy === 'standard' || assist
  const rotationSettings = { ...rotationSettingsForObjective(duration), ...(assist && { offensiveAssist: true }) }
  const timeline = steps.length ? replayRotation(team, steps, enemy, formulaConfig, endTick,
    { ...rotationSettings, offensiveAssist: currentOffensiveAssist }) : undefined
  if (assist) formulaConfig = { ...formulaConfig, offensiveAssist: true }
  const recovery = timeline ? getFirstStunEndTick(timeline.snapshots) : 0
  const current = timeline ? {
    timeline,
    stunCycleCompleted: requireRepeatable && teamUsesStunWindow(team)
      ? recovery > 0 && recovery <= timeline.totalTicks : undefined,
  } satisfies ComparableRotation : null
  const reference: StrategySimulationResult | undefined = current && Boolean(currentOffensiveAssist) === assist &&
    followsAssistInputs(team, enemy, formulaConfig, steps, allowComboResumes) ? {
    ...current, steps, rotationSettings, ruleHits: {}, holdResourcesForStun, allowComboResumes,
    ...(standard && { searchLimitTicks: STANDARD_ROTATION_LIMIT_SEC * 10 }),
    strategy: {
      id: 'current_ultimate', name: '当前轴 · 优化衔接', description: '比较上拐顺序、动作衔接和循环收益。',
      archetype: 'custom', targetDurationSec: current.timeline.totalSeconds, rules: [],
    },
  } : undefined
  if (searchMode === 'quick') {
    if (!canSearch) return { current, candidates: [], message: '可循环单轮需要四人组队。' }
    const search = (builds: TeamMemberBuild[]) =>
      searchRotationCandidates(builds, enemy, formulaConfig, duration, preferredPolicy, {
        searchMode, holdResourcesForStun, allowComboResumes,
      }).filter((candidate) => canRecommendRotation(candidate, requireRepeatable, builds))
    const candidates: RotationImprovementCandidate[] = search(team)
    const draft = candidates[0]
    if (draft) {
      const adjusted = adjustLoadout?.(draft, reference)
      if (adjusted && canRecommendRotation(adjusted, requireRepeatable, adjusted.team ?? team)) candidates.push(adjusted)
    } else if (requireRepeatable) {
      const prepared = prepareLoadout?.()
      if (prepared) candidates.push(...search(prepared).map((candidate) => ({ ...candidate, team: prepared })))
    }
    const compare = (a: StrategySimulationResult, b: StrategySimulationResult) => compareTeamPlans(a, b, team)
    const eligibleReference = reference && canRecommendRotation(reference, requireRepeatable, team)
    return {
      current,
      candidates: candidates.sort(compare).filter((candidate) => !eligibleReference || compare(candidate, reference) < 0),
      message: !candidates.length && !eligibleReference
        ? '快速搜索未找到通过自检的候选轴，可以切换到深度搜索。' : undefined,
    }
  }
  const prepared = canSearch && reference ? compareOpeningBuffs(team, reference, enemy, formulaConfig) : undefined
  const repaired = prepared !== reference && prepared && canRecommendRotation(prepared, requireRepeatable, team)
    ? prepared : undefined
  const retry = (builds: TeamMemberBuild[], draft?: StrategySimulationResult) =>
    retryRepeatableRotations(builds, enemy, formulaConfig, preferredPolicy, {
      holdResourcesForStun, allowComboResumes, ...(standard && {
        withoutStunWindow: true as const, openingHint: draft?.timeline.snapshots.at(-1),
      }),
    })
  // An axis with rejected actions is a poor starting point for gear or local timing changes.
  const initialRetry = !repaired && canSearch && requireRepeatable && standard && timeline?.warnings.length
    ? retry(team) : undefined
  const closedRetry = initialRetry?.filter((candidate) => canRecommendRotation(candidate, true, team)) ?? []
  const candidates = repaired && timeline?.warnings.length ? [repaired] : closedRetry.length ? closedRetry
    : canSearch ? searchRotationCandidates(team, enemy, formulaConfig, duration, preferredPolicy, { holdResourcesForStun, allowComboResumes }) : []
  if (repaired && !candidates.includes(repaired)) candidates.push(repaired)
  const byTeamPlan = (a: StrategySimulationResult, b: StrategySimulationResult) => compareTeamPlans(a, b, team)
  const finish = (current: Pick<StrategySimulationResult, 'timeline' | 'stunCycleCompleted'> | null,
    reference?: StrategySimulationResult) => {
    const eligible: RotationImprovementCandidate[] = candidates.filter((candidate) => canRecommendRotation(candidate, requireRepeatable, team))
    const needsRetry = !eligible.length && canSearch && requireRepeatable &&
      (teamUsesStunWindow(team) || standard) &&
      !(reference && canRecommendRotation(reference, true, team))
    const retries = needsRetry ? initialRetry ?? retry(team, candidates[0]) : []
    eligible.push(...retries.filter((candidate) => canRecommendRotation(candidate, true, team)))
    const draft = eligible[0] ?? candidates[0] ?? retries[0] ?? reference
    const includeEquippedCycles = (builds: TeamMemberBuild[], plans: StrategySimulationResult[]) => {
      const isEligible = (candidate: StrategySimulationResult) => canRecommendRotation(candidate, true, builds)
      const closed = plans.filter(isEligible)
      if (!closed.length) closed.push(...retry(builds, plans[0]).filter(isEligible))
      for (const candidate of closed) {
        eligible.push({ ...candidate, team: builds,
          strategy: { ...candidate.strategy, id: `${candidate.strategy.id}_gear`, name: `${candidate.strategy.name} · 调整配装` },
        })
      }
    }
    const hasClosedDraft = eligible.length > 0
    if (!eligible.length && needsRetry) {
      const preparedTeam = prepareLoadout?.()
      if (preparedTeam) {
        const plans = searchRotationCandidates(preparedTeam, enemy, formulaConfig, duration, preferredPolicy, { holdResourcesForStun, allowComboResumes })
        includeEquippedCycles(preparedTeam, plans)
      }
    }
    const equipped = canSearch && draft && (hasClosedDraft || !eligible.length) ? adjustLoadout?.(draft, reference) : undefined
    if (equipped && canRecommendRotation(equipped, requireRepeatable, equipped.team ?? team)) {
      eligible.push(equipped)
    } else if (!eligible.length && needsRetry && equipped?.team) includeEquippedCycles(equipped.team, [equipped])
    eligible.sort(byTeamPlan)
    const improvements = reference && withinSearchLimit(reference)
      ? eligible.filter((candidate) => byTeamPlan(candidate, reference) < 0) : eligible
    return {
      current,
      candidates: improvements,
      message: !canSearch ? '可循环单轮需要四人组队。'
        : requireRepeatable && !eligible.length && !(reference && canRecommendRotation(reference, true, team))
          ? '本次未找到有合轴且通过循环自检的候选轴。' : undefined,
    }
  }
  if (!reference || !canSearch || (repaired && timeline?.warnings.length)) return finish(current, reference)
  const { best: shortened, shortest } = compareCycleEndings(team, reference, enemy, formulaConfig)
  const withUltimate = compareUltimateInsertions(team, shortened, enemy, formulaConfig).best
  const inserted = compareCatalogInsertions(team, withUltimate, enemy, formulaConfig, 6)
  const tuned = compareChargedSupportReplacements(team, inserted, enemy, formulaConfig)
  if (tuned !== reference) candidates.push(tuned)
  if (shortest && shortest !== tuned) candidates.push({ ...shortest,
    strategy: { ...shortest.strategy, id: 'current_compact', name: '当前轴 · 紧凑收尾' },
  })
  candidates.sort(byTeamPlan)
  return finish(current, reference)
}

/** Search every member's currently legal actions against the same engine used by the manual axis. */
export function searchTeamRotations(
  team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig,
  duration: RotationSearchDuration, compact = false, preferredPolicy?: RotationSearchPolicy,
  options?: { extraChainSlot?: number; conserveUltimate?: boolean; screenOnly?: boolean | 'warehouse'; retryResourceCycle?: true | { withoutStunWindow: true; openingHint?: CursorHudState }; fundedOpening?: boolean; holdResourcesForStun?: boolean; allowComboResumes?: boolean; beamSearch?: BeamSearchStats },
): StrategySimulationResult[] {
  const assist = preferredPolicy === 'assist'
  if (assist) config = { ...config, offensiveAssist: true }
  const schedule = (action: ActionDef) => assist && !isAssistControl(action)
    ? canAutoScheduleAction(action) : canScheduleCatalogAction(action)
  const startAction = (action: ActionDef, previous?: string) => assist && !isAssistControl(action)
    ? canAutoScheduleAction(action) : canStartCatalogAction(action, previous)
  const extraChainSlot = options?.extraChainSlot
  const holdResourcesForStun = options?.holdResourcesForStun !== false
  const allowComboResumes = options?.allowComboResumes === true
  const ordinary = allowComboResumes && !options?.beamSearch ? searchTeamRotations(team, enemy, config, duration, compact, preferredPolicy, {
    ...options, allowComboResumes: false,
  }) : []
  const members = team.filter((member) => member.characterId && ACTIONS_BY_CHAR.has(member.characterId))
  if (!members.length) return []

  const killHp = duration === 'kill' ? getFiniteEnemyHp(enemy) : undefined
  const repeatable = duration === 'repeatable' || (duration === 'kill' && killHp === undefined)
  const compareExecution = repeatable || killHp !== undefined
  const extendedCycle = typeof options?.retryResourceCycle === 'object' ? options.retryResourceCycle : undefined
  const withoutStunWindow = Boolean(extendedCycle)
  const usesStunWindow = !withoutStunWindow && teamUsesStunWindow(members)
  const resourceRound = repeatable && !usesStunWindow
  const untilRecovery = (repeatable && usesStunWindow) || duration === 'stun_cycle'
  if (options?.retryResourceCycle && !(repeatable && (untilRecovery || withoutStunWindow) && members.length === 4)) return []
  const standard = preferredPolicy === 'standard' || assist
  const normalLimit = untilRecovery || withoutStunWindow || killHp !== undefined ? STUN_CYCLE_LIMIT_SEC
    : typeof duration === 'number' && Number.isFinite(duration) ? Math.max(5, Math.min(180, duration)) : RESOURCE_ROUND_LIMIT_SEC
  const seconds = standard ? Math.min(normalLimit, STANDARD_ROTATION_LIMIT_SEC) : normalLimit
  const limit = Math.round(seconds * 10)
  const scoreCoaxial = standard && members.length > 1
  function estimatedForegroundTicks(action: ActionDef, duration: number) {
    if (!scoreCoaxial) return duration
    const release = getForegroundReleaseTicks(action, duration)
    // Discount the detached tail while retaining time for same-character follow-ups and switch cooldown.
    return Math.max(Math.min(duration, FOREGROUND_SWITCH_COOLDOWN_TICKS),
      duration - (duration - release) * STANDARD_HANDOFF_WEIGHT)
  }
  const ashleySlot = members.find((member) => member.characterId === '1501')?.slot
  const gunaSlot = members.find((member) => member.characterId === '1016')?.slot
  const gunaCharge = ACTION_MAP.get('1016_10162102_ChargeAttack')!
  const finisherDuration = getEffectiveDurationTicks(ACTION_MAP.get(ASHLEY_FINISHER_ID)!, config)
  const teamStats = computeTeamStats(team, enemy)
  const { members: computedMembers } = teamStats
  const simulate = (steps: RotationStep[], end = 0, previewResources = false, trackNonBreakSlots?: ReadonlySet<number>) =>
    simulateTimeline(team, steps, enemy, config, end, previewResources, { teamStats, trackNonBreakSlots })
  const opening = simulate([])
  const openingHud = opening.snapshots[0]
  const ultimateCosts = new Map(members.flatMap(({ slot, characterId }) => {
    const costs = (ACTIONS_BY_CHAR.get(characterId!) ?? []).filter(({ ultCost }) => ultCost > 0).map(({ ultCost }) => ultCost)
    return costs.length ? [[slot, Math.min(...costs)] as const] : []
  }))
  const ultimateProgress = (hud: CursorHudState, energyAt: (slot: number) => number, slots?: ReadonlySet<number>) => {
    let progress = 0
    for (const [slot, cost] of ultimateCosts) {
      if (slots && !slots.has(slot)) continue
      const before = Math.min(cost, hud.slotUlt[slot])
      if (before >= cost) continue
      const after = Math.min(cost, energyAt(slot))
      progress += Math.max(0, after - before) / cost
    }
    return progress
  }
  const replayedUltimateProgress = (before: TimelineResult, after: TimelineResult, slots?: ReadonlySet<number>) => {
    const tick = Math.max(before.totalTicks, after.totalTicks)
    const energy = getHudStateAtTick(after, tick)!.slotUlt
    return ultimateProgress(getHudStateAtTick(before, tick)!, (slot) => energy[slot], slots)
  }
  const energyFromAction = (slot: number, actor: number, gain: number) =>
    gain * (slot === actor ? computedMembers.get(actor)?.stats.ultChargeEff ?? 1 : config.offFieldUltShareRatio)
  const hasReadyOpeningUltimate = members.some(({ slot }) => openingHud.slotUlt[slot] >= openingHud.slotUltMax[slot])
  const burstSlots = members.filter(({ characterId }) => isBurstDamageDealer(characterId)).map(({ slot }) => slot)
  const supportSlots = new Set(members.filter(({ characterId }) => {
    const role = CHARACTER_MAP.get(characterId!)?.roleTag
    return role?.endsWith('支援') || role?.endsWith('治疗')
  }).map(({ slot }) => slot))
  const breakerSlots = new Set(members.filter(({ characterId }) =>
    isBreakRole(CHARACTER_MAP.get(characterId!)?.roleTag)).map(({ slot }) => slot))
  const beamBreakers = options?.beamSearch ? breakerSlots : undefined
  const burstReady = (hud: CursorHudState) => (burstSlots.length ? burstSlots : members.map(({ slot }) => slot))
    .some((slot) => hud.slotUlt[slot] >= hud.slotUltMax[slot])
  const blockingCatalystSlots = new Set(members.filter((member) =>
    (member.catalystIds ?? []).some((id) => CATALYST_MAP.get(id)?.effects.blockStunAndResonance)).map(({ slot }) => slot))
  const stunGain = (action: InsertableActionItem['action'], slot: number) =>
    estimateActionStunGain(action, computedMembers.get(slot)?.stats.stunGainRate ?? 0, enemy)
  const actionDamage = new Map<string, number>()
  const pursuitDamage = new Map<string, number>()
  const defenseLossBonus = (key: string, defenseLossPct: number) => (pursuitDamage.get(key) ?? 0) * (defenseLossPct / 100 - 1)
  const buildsSecondaryResource = new Set<string>()
  const followUpDamage = new Map<string, number>()
  const modeFollowUpDamage = new Map<number, number>()
  const teamBuffActions = new Map<number, TeamBuffAction[]>()
  const beamBuffTimings = new Map<string, { key: string; duration: number; delay: number }[]>()
  const nonBreakPreview = new Map<string, number>()
  const damageSlots = new Set([...burstSlots, ...breakerSlots])
  const comboPaths = new Map<number, ActionDef[][]>()
  const chargePaths = new Map<number, ActionDef[][]>()
  const openingBuffs = new Map(opening.buffSpans.map((buff) => [buffEffectKey(buff), buff.endTick]))
  let typicalDps = 1
  for (const member of members) {
    const actions = ACTIONS_BY_CHAR.get(member.characterId!) ?? []
    const paths = getCharacterComboGuides(member.characterId!).map(({ actions }) => actions).filter((path) => path.length > 1)
    comboPaths.set(member.slot, paths)
    const quickCharges = paths.filter((path) => {
      const action = path.at(-1)!
      return Boolean(action.followUpWindows) || (action.chargeTicks === 0 && action.enforceCombo && !action.isComboStarter)
    })
    if (quickCharges.length) chargePaths.set(member.slot, quickCharges)
    const support: TeamBuffAction[] = []
    for (const action of actions) {
      if (!schedule(action)) continue
      const previewStep = { id: 'preview', slot: member.slot, actionId: action.id, startTick: 0 }
      const sample = action.skillType === 'Execution'
        ? simulateTimeline(team, [previewStep], enemy, config, 0, true, { teamStats, startInStun: true })
        : action.skillType === 'ChainSkill'
          ? simulateTimeline(team, [previewStep], enemy, { ...config, initialRotationResources: {},
            initialReactorEnergy: REACTOR_PIP_COST }, 0, true, { teamStats })
          : simulate([previewStep], 0, true, beamBreakers)
      const key = `${member.slot}:${action.id}`
      actionDamage.set(key, sample.totalDamage)
      const event = sample.events[0]
      const pursuit = event?.directHits?.reduce((sum, hit) =>
        sum + (hit.pipeline === 'followup_direct' ? hit.damage : 0), 0) ??
        (event?.breakdown.pipeline === 'followup_direct' ? event.damage : 0)
      if (pursuit > 0) pursuitDamage.set(key, pursuit)
      const effectPreview = options?.beamSearch && action.teamBuff && action.hitsContinueAfterAction
        ? simulate([previewStep], action.durationTicks + Math.min(action.teamBuff.durationTicks, 150), true)
        : sample
      const buffs = effectPreview.buffSpans.filter((buff) => buff.targetSlot === 'team' && buff.sourceSlot === member.slot &&
        !(action.teamShield && buff.name === action.teamShield.name) &&
        buff.endTick > (openingBuffs.get(buffEffectKey(buff)) ?? 0))
      if (buffs.length) {
        support.push({ action, buffKeys: [...new Set(buffs.map(buffEffectKey))] })
        if (options?.beamSearch) {
          const longest = new Map<string, { key: string; duration: number; delay: number }>()
          for (const buff of buffs) {
            const key = buffEffectKey(buff)
            const duration = buff.endTick - buff.startTick
            const previous = longest.get(key)
            if (!previous || duration > previous.duration) longest.set(key, { key, duration, delay: buff.startTick })
          }
          beamBuffTimings.set(key, [...longest.values()])
        }
      }
      if (options?.beamSearch && breakerSlots.has(member.slot) && event?.breakdown.nonBreakDamage) {
        nonBreakPreview.set(key, event.breakdown.nonBreakDamage)
      }
      if (action.ashleyMode === 'flare') {
        modeFollowUpDamage.set(member.slot, Math.max(modeFollowUpDamage.get(member.slot) ?? 0, sample.totalDamage))
      }
      const initial = opening.snapshots[0].slotSecondaryResource[member.slot]
      if ((sample.snapshots.at(-1)?.slotSecondaryResource[member.slot] ?? initial) > initial ||
          action.weaponResources?.some((change) => (change.delta ?? 0) > 0 || (change.set ?? 0) > 0)) {
        buildsSecondaryResource.add(key)
      }
      if (action.skillType === 'SelfSkill' || action.skillType === 'BasicAttack') {
        typicalDps = Math.max(typicalDps, sample.dps)
      }
      for (const previousSkill of action.requiredPrevSkillIds) {
        const key = `${member.slot}:${previousSkill}`
        followUpDamage.set(key, Math.max(followUpDamage.get(key) ?? 0, sample.totalDamage))
      }
    }
    if (support.length) teamBuffActions.set(member.slot, support)
  }

  // Plan resource-gated buffs from the same action costs and gains that the simulator validates.
  type BuffResource = { buffKey: string; duration: number; track: 'primary' | 'secondary' | 'auxiliary' | 'reserve'; required: number }
  const beamBuffResources = new Map<number, BuffResource[]>()
  const beamLongBuffs = new Map<number, Set<string>>()
  if (options?.beamSearch) {
    for (const [slot, actions] of teamBuffActions) {
      const resources = new Map<string, BuffResource>()
      const longBuffs = new Set<string>()
      for (const { action } of actions) {
        for (const { key: buffKey, duration } of beamBuffTimings.get(`${slot}:${action.id}`) ?? []) {
          if (duration >= LONG_TEAM_BUFF_TICKS) longBuffs.add(buffKey)
          for (const { track, min } of action.weaponResources ?? []) {
            if (!min || action.ultCost > 0) continue
            const key = `${buffKey}:${track}`
            if ((resources.get(key)?.required ?? Infinity) > min) resources.set(key, { buffKey, duration, track, required: min })
          }
        }
      }
      if (resources.size) beamBuffResources.set(slot, [...resources.values()])
      if (longBuffs.size) beamLongBuffs.set(slot, longBuffs)
    }
  }

  function forecastBeamSetup(action: ActionDef, slot: number, start: number, duration: number, horizon: number,
    timeline: TimelineResult, hud: CursorHudState, fired: ReadonlySet<number>, approach: BeamApproach) {
    let best: BeamSetup | undefined
    for (const buff of beamBuffTimings.get(`${slot}:${action.id}`) ?? []) {
      const begins = start + buff.delay
      if (begins >= horizon || buff.duration <= 10 ||
          hasBuffCoverage(timeline.buffSpans, buff.key, begins, Math.min(horizon, begins + Math.min(60, buff.duration)))) continue
      const enduring = buff.duration >= LONG_TEAM_BUFF_TICKS
      const remaining = Math.min(buff.duration, horizon - start - buff.delay)
      const recoversBeforeBurst = [...damageSlots].some((target) => !fired.has(target) &&
        target !== slot && (ultimateCosts.get(target) ?? Infinity) <= hud.slotUlt[target] * 1.2 &&
        (!breakerSlots.has(target) || !hud.enemyStunned || hud.enemyStunEndTick <= start + buff.duration - 15))
      const alignsWithBurst = recoversBeforeBurst && start >= 35 && remaining >= 15
      const value = enduring ? 0.9 + 0.8 * remaining / LONG_TEAM_BUFF_TICKS
        : alignsWithBurst ? (approach === 'window' ? 1.8 : 0.95) * Math.min(1, remaining / 35) : 0.08
      if (value > (best?.value ?? 0)) best = { kind: `${enduring ? 'long' : 'short'}:${buff.key}`, value }
    }
    if (best) return best
    const values = { primary: hud.slotResource, secondary: hud.slotSecondaryResource,
      auxiliary: hud.slotAuxiliaryResource, reserve: hud.slotReserveResource }
    for (const { buffKey, duration: buffDuration, track, required } of beamBuffResources.get(slot) ?? []) {
      const current = values[track][slot]
      if (current >= required || start + duration + 20 >= horizon ||
          hasBuffCoverage(timeline.buffSpans, buffKey, start, Math.min(horizon, start + 60))) continue
      const gain = (action.weaponResources ?? []).reduce((total, change) => change.track !== track ? total
        : change.set === undefined ? total + (change.delta ?? 0) : Math.max(total, change.set - current), 0)
      if (gain <= 0) continue
      const progress = Math.min(gain, required - current) / required
      const value = (buffDuration >= LONG_TEAM_BUFF_TICKS ? 1.2 : 0.65) * progress
      if (value > (best?.value ?? 0)) best = { kind: `prepare:${buffKey}`, value }
    }
    return best
  }

  const makeStep = (length: number, slot: number, actionId: string, startTick: number): RotationStep =>
    ({ id: `search_${length + 1}`, slot, actionId, startTick, timeBasis: 'battle' })

  function extend(branch: SearchBranch, step: RotationStep, replay = simulate): SearchBranch | undefined {
    const action = ACTION_MAP.get(step.actionId)
    if (!action || !schedule(action)) return
    if (!searchActions(team, branch.timeline, enemy, config, step.slot, step.startTick,
      undefined, allowComboResumes)
      .some((item) => item.allowed && (allowComboResumes || !item.resumesCombo) && item.action.id === step.actionId)) return
    const steps = [...branch.steps, step]
    const timeline = replay(steps)
    const event = timeline.events.find(({ stepId }) => stepId === step.id)
    if (!event || event.warnings.length) return
    return { steps, timeline }
  }

  type UltimateBudget = { net: number; needed: number; spent: number }
  const beamBudgets = new WeakMap<TimelineResult, UltimateBudget[]>()
  function simulatePolicy(
    policy: SearchPolicy,
    initial: SearchBranch,
    plan: SearchPlan = 'immediate',
    visit?: (branch: SearchBranch, options: MoveOption[], horizon: number) => void | false,
    earliestNextTick = 0,
    fundedBurstSlot?: number,
    timing?: {
      onOverlap?: (unfilled: SearchBranch) => void
      onlySlot?: number
      openingEnergy?: FormulaConfig
      openingSlot?: number
      expandResourceCycle?: boolean
      delayBreakForEnergy?: boolean
      maxTimelineTicks?: number
      alignFundedBurst?: boolean
      carriedOpening?: CursorHudState
      ultimateSlots?: ReadonlySet<number>
      prioritizeCycleEnergy?: boolean
      beamSearch?: {
        stopAt: number
        approach: BeamApproach
        cache?: Map<string, TimelineResult>
        offer?: (choice: BeamChoice) => void
        checkpoint?: (branch: SearchBranch, remainingEnergyGap: number) => void
      }
    },
  ): StrategySimulationResult | undefined {
    const holdForWindow = timing?.alignFundedBurst ?? holdResourcesForStun
    const planningConfig = timing?.openingEnergy ?? config
    const coordinatesTeam = plan === 'team_burst'
    const budgetsCycle = coordinatesTeam && members.length === 4 && repeatable
    const beam = timing?.beamSearch
    const ultimateSlots = timing?.ultimateSlots
    const carried = timing?.carriedOpening
    const carriedConfig = carried && {
      ...config, initialRotationResources: {
        ...config.initialRotationResources,
        ...Object.fromEntries(members.map(({ characterId, slot }) => [characterId!, {
          ...config.initialRotationResources?.[characterId!],
          ultimate: carried.slotUlt[slot], primary: carried.slotResource[slot],
          secondary: carried.slotSecondaryResource[slot], auxiliary: carried.slotAuxiliaryResource[slot],
          reserve: carried.slotReserveResource[slot],
        }])),
      },
    }
    const simulateCarried = (steps: RotationStep[]) => carried && carriedConfig && simulateTimeline(
      team, steps, enemy, carriedConfig, 0, false, {
        teamStats, initialActiveSlot: carried.activeSlot,
        initialSwitchReadyTick: Math.max(0, (carried.switchReadyTick ?? 0) - carried.tick),
      },
    )
    function matchesCarried(steps: RotationStep[]) {
      const replay = simulateCarried(steps)
      return !replay || (!replay.warnings.length && replay.events.length === steps.length &&
        replay.events.every(({ stepId, actionId }, i) => stepId === steps[i].id && actionId === steps[i].actionId))
    }
    const cycleBudgets = beam ? beamBudgets : new WeakMap<TimelineResult, UltimateBudget[]>()
    function simulateBranch(steps: RotationStep[], end = 0): TimelineResult {
      const cache = beam?.cache
      const key = cache ? `${end}|${steps.map(({ id, slot, actionId, startTick }) =>
        `${id}:${slot}:${actionId}:${startTick}`).join('|')}` : ''
      const cached = cache?.get(key)
      if (cached) return cached
      if (beam && options?.beamSearch) options.beamSearch.prefixes++
      if (!beam && !budgetsCycle && !timing?.openingEnergy) return simulate(steps, end)
      const budget: UltimateBudget[] = Array.from({ length: 4 }, () => ({ net: 0, needed: 0, spent: 0 }))
      const timeline = simulateTimeline(team, steps, enemy, planningConfig, end, false, {
        teamStats, initialActiveSlot: timing?.openingSlot,
        stopOnWarning: beam ? () => true : undefined,
        trackNonBreakSlots: beam ? beamBreakers : undefined,
        onUltimateEnergyChange: budgetsCycle ? (slot, delta) => {
          const resource = budget[slot]
          resource.net += delta
          if (delta < 0) {
            resource.needed = Math.max(resource.needed, -resource.net)
            resource.spent -= delta
          }
        } : undefined,
      })
      if (budgetsCycle) cycleBudgets.set(timeline, budget)
      if (cache) {
        if (cache.size >= 96) cache.delete(cache.keys().next().value!)
        cache.set(key, timeline)
      }
      return timeline
    }
    const steps = [...initial.steps]
    let timeline = budgetsCycle && steps.length && !cycleBudgets.has(initial.timeline) ? simulateBranch(steps) : initial.timeline
    let wait = 0
    let firstSpendTick = initial.timeline.events.find(({ actionId, ammoSpent }) => spendsRoundResource(ACTION_MAP.get(actionId), ammoSpent))?.startTick
    let firstBreakOpportunity: number | undefined
    const maxStunCount = withoutStunWindow ? Infinity : timing?.expandResourceCycle ? 2 : 1
    function cycleEnergyGaps(result: TimelineResult) {
      if (!budgetsCycle) return []
      const budget = cycleBudgets.get(result)
      const end = result.snapshots.at(-1)!
      return [...ultimateCosts].flatMap(([slot, cost]) => {
        if (ultimateSlots && !ultimateSlots.has(slot)) return []
        const entry = budget?.[slot]
        const gap = entry?.spent
          ? entry.needed - end.slotUlt[slot]
          : cost - (entry?.net ?? 0)
        return [{ slot, cost, gap: Math.max(0, gap) }]
      })
    }
    const cycleGap = (gaps: ReturnType<typeof cycleEnergyGaps>) =>
      gaps.reduce((total, { cost, gap }) => total + (gap / cost) ** 2, 0)
    const alignsBurst = holdForWindow && (plan === 'align' || coordinatesTeam)
    const wantsSetup = plan === 'prepare' || plan === 'reserve' || alignsBurst || coordinatesTeam
    const carryField = plan === 'carry_field'
    const usesCombos = plan === 'linked' || plan === 'linked_save_ultimate' || alignsBurst || coordinatesTeam || carryField
    const baseEnergyWeight = repeatable && members.length > 1
      ? (timing?.prioritizeCycleEnergy ? 2.5 : coordinatesTeam || carryField ? 1.5 : 0.65) : 0
    const savesUltimate = plan === 'save_ultimate' || plan === 'linked_save_ultimate' || Boolean(options?.conserveUltimate)
    const compareQuickPrefixes = (resourceRound && !withoutStunWindow) || plan === 'linked_save_ultimate'
    const recoveryBoundary = () => untilRecovery && timeline.stunCount
      ? getFirstStunEndTick(timeline.snapshots)
      : 0
    let recoveryEnd = recoveryBoundary()
    let nextCycleCheck = 0
    const recoveryExtension = budgetsCycle ? (timing?.expandResourceCycle ? 420 : 180) : 0
    const searchHorizon = () => Math.min(limit, timing?.maxTimelineTicks ?? limit, recoveryEnd
      ? recoveryEnd + recoveryExtension
      : limit)
    while (wait < limit && steps.length < limit) {
      if (killHp !== undefined && getEnemyKillTick(timeline, killHp) !== undefined) break
      const horizon = searchHorizon()
      const last = timeline.events.at(-1)
      if (beam && (last?.endTick ?? 0) >= beam.stopAt) break
      const previous = last && ACTION_MAP.get(last.actionId)
      const fired = new Set(coordinatesTeam ? timeline.events.filter(({ actionId, warnings }) =>
        !warnings.length && (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0).map(({ slot }) => slot) : [])
      if ((last?.startTick ?? 0) + wait >= horizon) break
      const gaps = cycleEnergyGaps(timeline)
      const initialCycleGap = cycleGap(gaps)
      const energyWeight = beam
        ? 0.42 + 2.1 * Math.min(1, Math.max(0, (timeline.totalTicks - 220) / 210)) * Math.min(1, initialCycleGap * 4)
        : baseEnergyWeight
      const wantsEnergyBeforeBreak = holdForWindow && budgetsCycle && !timeline.stunCount &&
        initialCycleGap > (timing?.delayBreakForEnergy ? 1e-8 : 0.25)
      const breakWeight = beam && !holdForWindow ? policy.breakWeight * 0.35 : resourceRound ? 0 : wantsEnergyBeforeBreak
        ? policy.breakWeight * (timing?.delayBreakForEnergy ? -0.5 : 0.25) : policy.breakWeight
      const cycleProgress = (result: TimelineResult) => budgetsCycle
        ? initialCycleGap - cycleGap(cycleEnergyGaps(result)) : 0
      const expiry = ashleySlot === undefined ? undefined : getPendingAshleyFinisherTick(timeline.events, ashleySlot)
      const finishAt = expiry === undefined ? undefined : Math.min(expiry, horizon - finisherDuration)
      const carriedPrefix = simulateCarried(steps)
      if (beam && carriedPrefix?.warnings.length) break
      const moves: MoveOption[] = []
      const probes: MoveOption[] = []
      const actionEnd = compareExecution ? last?.endTick ?? 0 : 0
      for (const member of members) {
        if (timing?.onlySlot !== undefined && member.slot !== timing.onlySlot) continue
        const switches = Boolean(last && last.slot !== member.slot)
        const release = switches && last
          ? last.startTick + getForegroundReleaseTicks(previous, last.durationTicks)
          : last?.endTick ?? 0
        const requested = Math.max(release + wait, earliestNextTick)
        const target = finishAt !== undefined && release <= finishAt ? Math.min(requested, finishAt) : requested
        const earliest = getAppendTick(steps, timeline, config, member.slot, target)
        const earliestHud = getHudStateAtTick(timeline, earliest)!
        const starts = new Set([earliest])
        const switchReady = earliestHud.activeSlot !== member.slot && earliest < (earliestHud.switchReadyTick ?? 0)
          ? getAppendTick(steps, timeline, config, member.slot, earliestHud.switchReadyTick!) : undefined
        if (switchReady !== undefined) starts.add(switchReady)
        const ultimateReady = switchInputReadyTick(earliestHud.switchReadyTick ?? 0, { skillType: 'Ultimate' })
        const ultimateEntry = earliestHud.activeSlot !== member.slot && earliest < ultimateReady
          ? getAppendTick(steps, timeline, config, member.slot, ultimateReady) : undefined
        if (ultimateEntry !== undefined) starts.add(ultimateEntry)
        const executionEntry = earliest < actionEnd && (earliestHud.enemyStunned || timeline.stunCount)
          ? getAppendTick(steps, timeline, config, member.slot, actionEnd) : undefined
        if (executionEntry !== undefined) starts.add(executionEntry)
        const linkedStarts = new Set<number>()
        const comboLead = last?.slot === member.slot ? last : allowComboResumes
          ? [...timeline.events].reverse().find((event) => event.slot === member.slot && !event.warnings.length) : undefined
        if (comboLead && !comboLead.warnings.length && (comboLead === last || canResumeComboFrom(comboLead.actionId))) {
          for (const action of ACTIONS_BY_CHAR.get(member.characterId!) ?? []) {
            const window = action.followUpWindows?.[comboLead.actionId]
            if (!window) continue
            const offset = window.preferred + (isCynthiaContinuation(comboLead.actionId) ? 0 : wait)
            const start = Math.max(comboLead.startTick + offset, earliestNextTick,
              comboLead === last ? 0 : switchReady ?? earliest)
            if ((comboLead !== last || start < earliest) && start < comboLead.startTick + window.end) {
              linkedStarts.add(start)
              starts.add(start)
            }
          }
        }
        const continuationStarts = new Set<number>()
        if (comboLead && !comboLead.warnings.length) {
          const pending = ACTION_MAP.get(comboLead.actionId)
          for (const offset of getContinuationOffsets(pending, planningConfig, earliest - comboLead.startTick)) {
            const start = comboLead.startTick + offset
            if (start <= earliest || starts.has(start) || (switchReady !== undefined && start < switchReady)) continue
            continuationStarts.add(start)
            starts.add(start)
          }
        }
        const front = earliestHud.activeSlot
        const chargedDuringRelease = last && switches && earliest < last.endTick && earliestHud.slotReactor[front] < REACTOR_PIP_COST
          ? timeline.snapshots.find((state) => state.tick > earliest && state.tick <= last.endTick &&
            state.activeSlot === front && state.slotReactor[front] >= REACTOR_PIP_COST)?.tick
          : undefined
        const entryStart = chargedDuringRelease === undefined ? undefined
          : getAppendTick(steps, timeline, config, member.slot, chargedDuringRelease)
        if (entryStart !== undefined) starts.add(entryStart)
        const scheduledStun = earliestHud.enemyStunStartTick
        if ((wantsSetup || (compareExecution && visit)) && finishAt === undefined && scheduledStun > earliest && scheduledStun < horizon) {
          starts.add(getAppendTick(steps, timeline, config, member.slot, scheduledStun))
        }
        let rideResumeTick: number | undefined
        if (comboLead?.actionId === CORDELIA_RIDE && comboLead !== last && earliest < comboLead.endTick) {
          const start = getAppendTick(steps, timeline, config, member.slot, Math.max(comboLead.endTick, switchReady ?? earliest))
          if (!starts.has(start)) {
            rideResumeTick = start
            starts.add(start)
          }
        }
        for (const start of starts) {
          const hud = start === earliest ? earliestHud : getHudStateAtTick(timeline, start)!
          const stunBlocked = hud.activeBuffs.some((buff) => buff.sourceSlot === member.slot && buff.id.startsWith('catalyst_') &&
            CATALYST_MAP.get(buff.id.slice('catalyst_'.length))?.effects.blockStunAndResonance)
          const upcomingBuffs = plan === 'immediate' ? [] : (teamBuffActions.get(member.slot) ?? []).filter(({ buffKeys }) =>
            buffKeys.some((key) => !hasBuffCoverage(timeline.buffSpans, key, start, Math.min(horizon, start + 50))))
          const carriedActions = carriedPrefix && carriedConfig && new Set(getAllowedForegroundActionsFromTimeline(
            team, carriedPrefix, enemy, carriedConfig, member.slot, start, undefined, allowComboResumes,
          ).filter(({ allowed }) => allowed).map(({ action }) => action.id))
          for (const available of searchActions(team, timeline, enemy, planningConfig,
            member.slot, start, undefined, allowComboResumes)) {
            const action = available.action
            const item = action.skillType === 'Execution' ? { ...available, durationTicks: 0 } : available
            if (carriedActions && !carriedActions.has(action.id)) continue
            if (item.resumesCombo && !allowComboResumes) continue
            const resumesRide = start === rideResumeTick && item.resumesCombo && item.comboPredecessorId === CORDELIA_RIDE
            if (start === rideResumeTick && !resumesRide) continue
            if (linkedStarts.has(start) && start !== earliest && start !== switchReady &&
                (!comboLead || !action.followUpWindows?.[comboLead.actionId])) continue
            if (continuationStarts.has(start) && comboLead && start !== comboLead.startTick +
                getContinuationReadyTicks(ACTION_MAP.get(comboLead.actionId), action, planningConfig)) continue
            const mayFinishWindowCast = holdForWindow && action.ultCost > 0 && Boolean(recoveryEnd) && hud.enemyStunned && start < horizon
            const actionHorizon = mayFinishWindowCast
              ? Math.min(limit, horizon + item.durationTicks) : horizon
            const previousId = last?.slot === member.slot && isComboInputInTime(action, last, start,
              visualTickFromCalculation(start, timeline.timeStopIntervals), planningConfig) ? last.actionId : undefined
            if (!item.allowed || !startAction(action, item.comboPredecessorId ?? previousId) || start + item.durationTicks > actionHorizon) continue
            const delayedEntry = resumesRide || start === switchReady || (start === entryStart && action.skillType === 'ChainSkill') ||
              (start === ultimateEntry && action.skillType === 'Ultimate')
            if (!wantsSetup && start !== earliest && action.skillType !== 'Execution' && !delayedEntry && !linkedStarts.has(start)) continue
            if (action.ultCost > 0 && (savesUltimate || (ultimateSlots && !ultimateSlots.has(member.slot)) ||
                (fundedBurstSlot !== undefined && member.slot !== fundedBurstSlot))) continue
            if (budgetsCycle && action.ultCost > 0 && fired.has(member.slot)) continue
            if (action.id === ASHLEY_QUENCH_ACTION_ID && start + item.durationTicks + finisherDuration >= horizon) continue
            if (finishAt !== undefined) {
              const isFinisher = action.id === ASHLEY_FINISHER_ID
              if (isFinisher ? start !== finishAt : start + item.durationTicks > finishAt || start >= finishAt) continue
            }
            const damageKey = `${member.slot}:${action.id}`
            const direct = (actionDamage.get(damageKey) ?? 0) +
              (hud.enemyStunned ? defenseLossBonus(damageKey, hud.enemyVulnerabilityPct) : 0)
            const startsStunBlock = action.skillType === 'ChainSkill' && blockingCatalystSlots.has(member.slot)
            const gain = hud.enemyStunned || stunBlocked || startsStunBlock ? 0 : stunGain(action, member.slot)
            const breakValue = breakWeight * gain / Math.max(1, enemy.maxStun)
            const reactor = hud.slotReactor[member.slot]
            const reactorPayer = action.skillType === 'ChainSkill' ? hud.activeSlot : member.slot
            const paidByActor = reactorPayer === member.slot ? action.reactorCost : 0
            const reactorValue = policy.reactorWeight * Math.min(hud.reactorMax - reactor + paidByActor, action.reactorGain) / REACTOR_PIP_COST
            const executeValue = action.skillType === 'Execution' ? 1.5 : 0
            const continuation = Math.min(typicalDps, followUpDamage.get(`${member.slot}:${action.skillId}`) ?? 0) * 0.12
            const resourceGain = buildsSecondaryResource.has(`${member.slot}:${action.id}`) ? 0.08 : 0
            const entersMode = action.ashleyMode === 'normal' && action.ultCost > 0 &&
              action.weaponResources?.some((change) => change.track === 'primary' && (change.set ?? 0) > 0)
            const modeChange = entersMode ? Math.min(typicalDps * 2, modeFollowUpDamage.get(member.slot) ?? 0) : 0
            const swapValue = switches && (action.reactorCost > 0 || release < (last?.endTick ?? 0)) ? policy.switchWeight : 0
            const ultProgress = energyWeight && action.ultGain > 0 ? ultimateProgress(hud, (slot) =>
              hud.slotUlt[slot] + energyFromAction(slot, member.slot, action.ultGain), ultimateSlots) : 0
            const expectedCycleEnergy = budgetsCycle && action.ultCost === 0 && action.ultGain > 0
              ? initialCycleGap - cycleGap(gaps.map(({ slot, cost, gap }) => ({
                slot, cost, gap: Math.max(0, gap - energyFromAction(slot, member.slot, action.ultGain)),
              }))) : 0
            const foregroundEnd = start + estimatedForegroundTicks(action, item.durationTicks)
            const previousEnd = beam && last
              ? Math.min(last.endTick, last.startTick + getForegroundReleaseTicks(previous, last.durationTicks))
              : last?.startTick ?? 0
            const durationSec = Math.max(0, foregroundEnd - previousEnd) / 10
            // Admit hybrids and their legal setup even when their immediate damage alone ranks lower.
            const setup = upcomingBuffs.find((support) => isBuffStarter(action, support, hud, member.slot))
            const setupValue = setup ? typicalDps * 0.15 * Math.min(5, (horizon - start - item.durationTicks) / 10) : 0
            const beamSetup = beam && forecastBeamSetup(action, member.slot, start, item.durationTicks, horizon, timeline, hud, fired, beam.approach)
            const priority = beam?.approach === 'window' ? 'short' : beam?.approach
            const setupWeight = priority && beamSetup?.kind.startsWith(priority) ? 1.4 : 0.85
            const supportCanSetUp = beam && action.ultCost > 0 && !damageSlots.has(member.slot) &&
              upcomingBuffs.some(({ action: source }) => source.ultCost === 0) && start < 45
            const deferBurst = beam && action.ultCost > 0 && damageSlots.has(member.slot) && start < BURST_SETUP_LIMIT_TICKS &&
              [...beamLongBuffs].some(([target, keys]) => {
                if (target === member.slot || burstSlots.includes(target)) return false
                if (breakerSlots.has(target) && (!burstSlots.includes(member.slot) || fired.has(target))) return false
                return !timeline.buffSpans.some((buff) => keys.has(buffEffectKey(buff)) &&
                  buff.startTick <= start + item.durationTicks && buff.endTick > start)
              })
            const extra = continuation + modeChange + (beam ? typicalDps * (beamSetup?.value ?? 0) * setupWeight : setupValue) + typicalDps *
              (breakValue + reactorValue + executeValue + resourceGain + swapValue +
                energyWeight * (ultProgress + expectedCycleEnergy))
            const researchRemaining = gunaSlot === member.slot ? 300 - hud.slotSecondaryResource[member.slot] : 0
            const gunaGain = action.gunaPractice ? hud.slotAuxiliaryResource[member.slot]
              : action.gunaPracticeWindow ? (action.weaponResources ?? []).reduce((sum, change) =>
                sum + (change.track === 'auxiliary' ? change.delta ?? 0 : 0), 0) * 0.5 : 0
            const researchValue = gunaSlot !== member.slot || start + item.durationTicks + gunaCharge.durationTicks > horizon
              ? 0 : (actionDamage.get(`${member.slot}:${gunaCharge.id}`) ?? 0) * (plan === 'practice' ? 2 : 0.5) *
                (action.id === gunaCharge.id && plan === 'practice' ? 1 : Math.min(researchRemaining, gunaGain) / 300)
            const ultimateBurst = holdForWindow && action.ultCost > 0 && hud.enemyStunned ? typicalDps * (alignsBurst ? 0.6 : 0.25) : 0
            const quickShotValue = beam && action.id === ALF_SLIDE_DODGE
              ? typicalDps * 0.42 * Math.min(1, reactor / REACTOR_PIP_COST + 0.5) : 0
            const hasLowAmmo = beam && CHARACTER_MAP.get(member.characterId!)?.weaponResource?.mode === 'ammo' &&
              hud.slotResource[member.slot] < Math.min(3, hud.slotResourceMax[member.slot])
            const ammoGain = hasLowAmmo ? (action.weaponResources ?? []).reduce((gain, change) =>
              change.track === 'primary' ? gain + Math.max(0, change.set === undefined ? change.delta ?? 0
                : change.set - hud.slotResource[member.slot]) : gain, 0) : 0
            const score = (direct + extra + researchValue + ultimateBurst + quickShotValue +
              typicalDps * (0.16 * ammoGain - (supportCanSetUp ? 0.6 : 0))) / (0.3 + durationSec)
            const spendsResource = holdForWindow && wantsSetup && !resourceRound && !hud.enemyStunned && (
              action.ultCost > 0 ||
              (action.reactorCost > 0 && hud.slotReactor[reactorPayer] - action.reactorCost +
                (paidByActor ? action.reactorGain : 0) < REACTOR_PIP_COST) ||
              spendsWeaponResource(action, hud, member.slot)
            )
            const candidates = !wantsSetup && start !== earliest && !delayedEntry ? probes : moves
            candidates.push({ ...item, slot: member.slot, start, score, stunGain: gain,
              ultProgress, cycleEnergy: expectedCycleEnergy,
              stunRemaining: hud.enemyMaxStun - hud.enemyStun,
              activatesTeamBuff: Boolean(beam ? beamSetup : setup && action.ultCost === 0), beamSetup: beamSetup || undefined,
              deferBurst: Boolean(deferBurst),
              preparesTeam: Boolean(setup) || resourceGain > 0 ||
                (action.ultGain > 0 && hud.slotUlt[member.slot] + action.ultGain >= hud.slotUltMax[member.slot] &&
                  hud.slotUlt[member.slot] < hud.slotUltMax[member.slot]),
              savesResource: !spendsResource || ((plan === 'prepare' || coordinatesTeam) && Boolean(setup)) })
          }
        }
      }

      if (visit?.({ steps, timeline }, probes.length ? [...moves, ...probes] : moves, horizon) === false) break
      // Estimate whether ordinary attacks can reach the next window before the search horizon.
      // This gate only builds alternative rotations. Completed, replayed rotations still compete on actual damage.
      const canSave = holdForWindow && wantsSetup && !resourceRound && moves.some((option) => {
        if (!option.savesResource || option.stunGain <= 0) return false
        const readyIn = (option.start + option.durationTicks - (last?.startTick ?? 0)) *
          Math.max(1, option.stunRemaining / option.stunGain)
        return readyIn < horizon - (last?.startTick ?? 0) && (plan !== 'prepare' || readyIn <= 50)
      })
      const beforeBreak = !withoutStunWindow && !timeline.stunCount && !recoveryEnd
      const canBreak = (option: MoveOption) => option.stunGain > 0 && option.stunGain >= option.stunRemaining
      if (alignsBurst && beforeBreak && moves.some(canBreak)) firstBreakOpportunity ??= last?.endTick ?? 0
      const setupBeforeBreak = alignsBurst && beforeBreak && firstBreakOpportunity !== undefined
        ? moves.filter((option) => option.start + option.durationTicks <= firstBreakOpportunity! + 50 &&
          !canBreak(option) && option.action.ultCost === 0 &&
          (option.preparesTeam || (option.action.ultGain > 0 && !burstReady(getHudStateAtTick(timeline, option.start)!))))
        : []
      const rush = plan === 'rush' && beforeBreak
      const savesBreakForEnergy = timing?.delayBreakForEnergy && wantsEnergyBeforeBreak && moves.some((option) =>
        !canBreak(option) && option.cycleEnergy > 0 && option.action.ultCost === 0)
      const rank = (option: MoveOption) => {
        if (rush) {
          const ticks = Math.max(1, option.start + option.durationTicks - (last?.endTick ?? 0))
          return (canBreak(option) ? 2 : 0) + option.stunGain / Math.max(1, enemy.maxStun) * 10 / ticks
        }
        if (alignsBurst && beforeBreak && canBreak(option) && burstReady(getHudStateAtTick(timeline, option.start)!)) {
          return option.score + typicalDps * 0.4
        }
        return option.score
      }
      let available = setupBeforeBreak.length && !coordinatesTeam ? setupBeforeBreak
        : coordinatesTeam || rush || !canSave || (alignsBurst && firstBreakOpportunity !== undefined) ? moves
          : moves.filter(({ savesResource }) => savesResource)
      if (savesBreakForEnergy) available = available.filter((option) => !canBreak(option))
      const preBreakUltimate = (option: MoveOption) => alignsBurst && coordinatesTeam && beforeBreak && !fired.has(option.slot) &&
        option.action.ultCost > 0 && (breakerSlots.has(option.slot) && canBreak(option) ||
          budgetsCycle && !canBreak(option) && !burstSlots.includes(option.slot))
      if (alignsBurst && beforeBreak && available.some((option) => option.action.ultCost === 0)) {
        available = available.filter((option) => option.action.ultCost === 0 || preBreakUltimate(option) ||
          (beam && nonBreakPreview.has(`${option.slot}:${option.action.id}`)))
      }
      if (coordinatesTeam && !beam) {
        const setup = available.filter(({ activatesTeamBuff, start }) => activatesTeamBuff && start < horizon - 30)
        const early = available.filter(preBreakUltimate)
        const burst = alignsBurst ? available.filter(({ action, slot, start }) => action.ultCost > 0 && !fired.has(slot) &&
          !beforeBreak && getHudStateAtTick(timeline, start)?.enemyStunned) : []
        if (setup.length) available = setup
        else if (burst.length) available = burst
        else if (early.length) available = early
        else if (!holdForWindow || !beforeBreak) {
          const remaining = available.filter(({ action, slot }) => action.ultCost > 0 && !fired.has(slot))
          if (remaining.length) available = remaining
        }
      }
      let fieldOptions = moves.filter(({ action }) => action.id !== ALF_SLIDE)
      if (carryField && available.some(({ slot, action }) =>
        burstSlots.includes(slot) && (actionDamage.get(`${slot}:${action.id}`) ?? 0) > 0)) {
        // Keep support buffs and switches available while the carry supplies shared energy.
        const keepsMove = ({ slot, action, activatesTeamBuff }: MoveOption) =>
          !supportSlots.has(slot) || activatesTeamBuff ||
          (action.skillType !== 'BasicAttack' && action.skillType !== 'ChargeAttack')
        available = available.filter(keepsMove)
        fieldOptions = fieldOptions.filter(keepsMove)
      }
      if (finishAt !== undefined && !beam) {
        const quenchAttacks = available.filter(({ slot, start, action }) =>
          slot === ashleySlot && start < finishAt && action.id !== ASHLEY_FINISHER_ID)
        if (quenchAttacks.length) available = quenchAttacks
      }
      if (last?.actionId === '1011_10113001_Ultimate') {
        const a4 = moves.find(({ slot, start, action }) =>
          slot === last.slot && start === last.endTick && action.id === '1011_10111041_BasicAttack')
        if (a4) available = [a4]
      }
      const slideToShoot = available.find(({ action }) => action.id === ALF_SLIDE)
      const ordered = available.filter(({ action }) => action.id !== ALF_SLIDE)
        .sort((a, b) => rank(b) - rank(a) || b.score - a.score)
      const ranked = ordered.slice(0, beam ? 1 : compact ? 2 : 4)
      const slideDodge = ordered.find(({ action }) => action.id === ALF_SLIDE_DODGE)
      if (slideDodge && !ranked.includes(slideDodge)) ranked.push(slideDodge)
      const slideSwitch = ordered.find(({ action }) => action.id === ALF_SLIDE_SWITCH)
      if (slideSwitch && !ranked.includes(slideSwitch)) ranked.push(slideSwitch)
      if (allowComboResumes) {
        const resumed = ordered.find((option) => option.resumesCombo)
        if (resumed && !ranked.includes(resumed)) ranked.push(resumed)
      }
      if (beam) {
        const setup = ordered.find(({ action, beamSetup }) => action.ultCost === 0 && beamSetup?.kind.startsWith('long:'))
        const preparation = ordered.find(({ beamSetup }) => beamSetup?.kind.startsWith('prepare:'))
        const burstSupport = ordered.find(({ beamSetup }) => beamSetup?.kind.startsWith('short:'))
        const damage = ordered.find(({ slot, action }) => burstSlots.includes(slot) && action.ultCost === 0)
        const breakerDamage = ordered.find(({ slot, action }) => breakerSlots.has(slot) && action.ultCost === 0)
        const burst = ordered.find(({ slot, action, deferBurst }) =>
          damageSlots.has(slot) && action.ultCost > 0 && !deferBurst)
        const breakerBurst = ordered.find(({ slot, action, deferBurst }) =>
          breakerSlots.has(slot) && action.ultCost > 0 && !deferBurst)
        for (const option of [setup, preparation, burstSupport, damage, breakerDamage, burst, breakerBurst]) {
          if (option && !ranked.includes(option)) ranked.push(option)
        }
      }
      if (last) {
        const overlapOptions = coordinatesTeam && beforeBreak
          ? fieldOptions.filter((option) => option.action.ultCost === 0 && (!savesBreakForEnergy || !canBreak(option))) : fieldOptions
        const partners = new Set<number>()
        const handoffs = overlapOptions.filter((option) => option.slot !== last.slot && option.start < last.endTick)
          .sort((a, b) => rank(b) - rank(a) || b.score - a.score)
        for (const handoff of handoffs) {
          if (partners.has(handoff.slot)) continue
          partners.add(handoff.slot)
          if (!ranked.includes(handoff)) ranked.push(handoff)
          if ((compact || beam) && partners.size >= (beam ? 1 : 2)) break
        }
      }
      const windowUltimates = savesUltimate || !holdForWindow ? [] : ordered.filter((option) => option.action.ultCost > 0 &&
        getHudStateAtTick(timeline, option.start)?.enemyStunned)
      const windowUltimate = windowUltimates.find(({ slot }) => burstSlots.includes(slot)) ?? windowUltimates[0]
      if (windowUltimate && !ranked.includes(windowUltimate)) ranked.push(windowUltimate)
      if (killHp !== undefined) {
        const remaining = killHp - timeline.totalDamage
        const lethal = moves.filter(({ action, slot }) => action.id !== ALF_SLIDE &&
          (actionDamage.get(`${slot}:${action.id}`) ?? 0) >= remaining)
          .sort((a, b) => a.start - b.start || b.score - a.score)[0]
        if (lethal && !ranked.includes(lethal)) ranked.splice(compact ? 1 : 3, 1, lethal)
      }
      let best: { step: RotationStep; linkedSteps?: RotationStep[]; result: typeof timeline; score: number; goal: number } | undefined
      const alternatives: Array<NonNullable<typeof best> & { setup?: BeamSetup; deferBurst?: boolean }> | undefined = beam?.offer ? [] : undefined
      function compareMove(choice: NonNullable<typeof best> & { setup?: BeamSetup; deferBurst?: boolean }) {
        alternatives?.push(choice)
        return !best || choice.goal < best.goal || (choice.goal === best.goal && choice.score > best.score) ? choice : best
      }
      const openerReplays = new Map<string, TimelineResult>()
      const openerKey = ({ slot, actionId, startTick }: RotationStep) => `${slot}:${actionId}:${startTick}`
      for (const option of ranked) {
        const step = makeStep(steps.length, option.slot, option.action.id, option.start)
        // Ranked moves already passed the foreground placement check against this exact prefix.
        const result = simulateBranch([...steps, step])
        if (usesCombos || slideToShoot) openerReplays.set(openerKey(step), result)
        const event = result.events.at(-1)
        if (!event || event.warnings.length || (budgetsCycle && result.stunCount > maxStunCount) ||
          (carried && !beam && !matchesCarried([...steps, step]))) continue
        const previousEnd = beam && last
          ? Math.min(last.endTick, last.startTick + getForegroundReleaseTicks(previous, last.durationTicks))
          : last?.startTick ?? 0
        const elapsed = Math.max(0, event.startTick + estimatedForegroundTicks(option.action, event.durationTicks) - previousEnd) / 10 + 0.3
        const vulnerability = getHudStateAtTick(timeline, event.startTick)?.enemyVulnerabilityPct ?? 100
        const damageKey = `${step.slot}:${step.actionId}`
        const preview = (actionDamage.get(damageKey) ?? 0) + (event.isStunnedHit ? defenseLossBonus(damageKey, vulnerability) : 0)
        const energy = energyWeight && option.action.ultCost === 0
          ? replayedUltimateProgress(timeline, result, ultimateSlots) - option.ultProgress + cycleProgress(result) - option.cycleEnergy : 0
        let timingValue = 0
        if (beam && damageSlots.has(option.slot)) {
          const shortBuffs = result.buffSpans.filter((buff) => buff.targetSlot === 'team' && buff.sourceSlot !== option.slot &&
            buff.endTick - buff.startTick > 10 && buff.endTick - buff.startTick < LONG_TEAM_BUFF_TICKS &&
            !beamLongBuffs.get(buff.sourceSlot)?.has(buffEffectKey(buff)) && buff.endTick > event.startTick)
          const shortCoverage = shortBuffs.length ? (event.directHits ?? []).reduce((sum, { tick, damage }) => sum +
            (shortBuffs.some(({ startTick, endTick }) => tick >= startTick && tick < endTick) ? damage : 0), 0) : 0
          const outsideStun = breakerSlots.has(option.slot) ? event.breakdown.nonBreakDamage ?? 0 : 0
          const burst = option.action.ultCost > 0
          timingValue = shortCoverage * (burst ? 0.18 : 0.08) + outsideStun * (burst ? 0.45 : 0.18)
        }
        const score = option.score + (event.damage - preview + typicalDps * energyWeight * energy + timingValue) / elapsed
        const killTick = killHp === undefined ? undefined : getEnemyKillTick(result, killHp)
        const breakTick = rush && result.stunCount
          ? result.snapshots.find((hud) => hud.enemyStunned)?.enemyStunStartTick
          : undefined
        const coreCast = burstSlots.includes(option.slot)
        const alignedCast = alignsBurst && untilRecovery && event.isStunnedHit && option.action.ultCost > 0 &&
          (!beam || !breakerSlots.has(option.slot)) &&
          (coordinatesTeam || !repeatable || fundedBurstSlot === option.slot || burstSlots.length === 0 || coreCast)
        const applyingSetup = !beam && coordinatesTeam && option.activatesTeamBuff && option.start < horizon - 30
        const setupKind = option.beamSetup?.kind
        const primeSupport = beam && option.start < 42 && !damageSlots.has(option.slot) && option.action.ultCost === 0 &&
          (setupKind?.startsWith('long:') || (beam.approach === 'prepare' && setupKind?.startsWith('prepare:')))
        const openShortWindow = beam?.approach === 'window' && setupKind?.startsWith('short:') &&
          (option.beamSetup?.value ?? 0) >= 1.2 && !damageSlots.has(option.slot)
        const castHud = beam && option.action.ultCost > 0 && nonBreakPreview.has(damageKey)
          ? getHudStateAtTick(timeline, event.startTick) : undefined
        const deferBreakBurst = beam?.approach !== 'long' && castHud?.enemyStunned &&
          !event.breakdown.nonBreakDamage && castHud.enemyStunEndTick + option.durationTicks < horizon
        const deferBurst = option.deferBurst || deferBreakBurst
        const goal = applyingSetup || primeSupport ? -3
          : openShortWindow ? -2
          : alignedCast && !deferBurst ? (coreCast ? -2 : -1)
          : !beam && preBreakUltimate(option) ? -1
          : killTick ?? breakTick ?? (beam ? Number(Boolean(deferBurst)) : Number.MAX_SAFE_INTEGER)
        const better = rush && goal === Number.MAX_SAFE_INTEGER ? rank(option) * typicalDps + score * 0.01 : score
        if (!isCynthiaContinuation(option.action.id)) best = compareMove({ step, result, score: better, goal, setup: option.beamSetup, deferBurst })
      }
      if (usesCombos || slideToShoot) {
        const paths = new Map<string, { opener: MoveOption; actions: ActionDef[]; score: number; quick: boolean }>()
        function addPath(opener: MoveOption, actions: ActionDef[], quick: boolean) {
          if ((savesUltimate || (ultimateSlots && !ultimateSlots.has(opener.slot)) || (alignsBurst && beforeBreak) ||
              (fundedBurstSlot !== undefined && opener.slot !== fundedBurstSlot)) &&
            actions.some(({ ultCost }) => ultCost > 0)) return
          const ticks = actions.reduce((sum, action, index) =>
            sum + getComboActionDurationTicks(action, config, actions[index + 1]), 0)
          const damage = actions.reduce((sum, action) => sum + (actionDamage.get(`${opener.slot}:${action.id}`) ?? 0), 0)
          paths.set(`${opener.slot}:${actions.map(({ id }) => id).join('/')}`, {
            opener, actions, score: damage / Math.max(1, ticks / 10), quick,
          })
        }
        for (const [slot, combos] of usesCombos ? comboPaths : []) {
          const slotMoves = available.filter((move) => move.slot === slot)
          for (const combo of combos) {
            const quick = chargePaths.get(slot)?.includes(combo) ?? false
            for (let offset = 0; offset < combo.length - 1; offset++) {
              if (offset && ((quick && !compareQuickPrefixes) || last?.slot !== slot || last.actionId !== combo[offset - 1].id)) continue
              const opener = slotMoves.find((move) => move.action.id === combo[offset].id)
              if (!opener || opener.start + opener.durationTicks >= horizon) continue
              addPath(opener, combo.slice(offset), quick)
              if (!quick || offset) continue
              // Compare spending a full personal gauge first to leave room for the combo's gains.
              const spend = slotMoves.find((move) => {
                if (!move.action.weaponResources?.some(({ track, min }) => track === 'primary' && min)) return false
                const hud = getHudStateAtTick(timeline, move.start)!
                return hud.slotResource[slot] >= hud.slotResourceMax[slot] && spendsWeaponResource(move.action, hud, slot)
              })
              if (spend) addPath(spend, [spend.action, ...combo], true)
            }
          }
        }
        const rankedPaths = [...paths.values()].sort((a, b) => b.score - a.score)
        // Fast charge paths are easily pruned by standalone previews of their setup moves.
        const quickPaths = rankedPaths.filter(({ quick }) => quick)
        const finalists = [...(beam ? quickPaths.slice(0, 1) : quickPaths),
          ...rankedPaths.filter(({ quick }) => !quick).slice(0, beam ? 1 : compact ? 2 : 3)]
        if (slideToShoot) {
          finalists.push({ opener: slideToShoot, actions: [slideToShoot.action, ACTION_MAP.get(ALF_CONTINUOUS_SHOT)!],
            score: 0, quick: false })
        }
        function considerPath(fork: SearchBranch, opener: MoveOption, ending: number) {
          if (isCynthiaContinuation(fork.steps.at(-1)!.actionId)) return
          if (budgetsCycle && fork.timeline.stunCount > maxStunCount) return
          if (savesBreakForEnergy && fork.timeline.stunCount > timeline.stunCount) return
          if (!beam && !matchesCarried(fork.steps)) return
          const { slot } = opener
          const end = getHudStateAtTick(fork.timeline, ending)!
          const before = getHudStateAtTick(timeline, opener.start)!
          const stun = end.enemyStunStartTick > before.enemyStunStartTick ? before.enemyMaxStun - before.enemyStun
            : Math.max(0, end.enemyStun - before.enemyStun)
          const reactor = Math.max(0, end.slotReactor[slot] - before.slotReactor[slot])
          const energy = (energyWeight ? replayedUltimateProgress(timeline, fork.timeline) : 0) +
            cycleProgress(fork.timeline)
          const extra = typicalDps * (breakWeight * stun / Math.max(1, enemy.maxStun) +
            policy.reactorWeight * reactor / REACTOR_PIP_COST + energyWeight * energy)
          const setup = beam ? opener.beamSetup : undefined
          const setupValue = (setup?.value ?? 0) * typicalDps
          const score = (fork.timeline.totalDamage - timeline.totalDamage + extra + setupValue) /
            ((ending - (last?.startTick ?? 0)) / 10 + 0.3)
          const goal = (killHp === undefined ? undefined : getEnemyKillTick(fork.timeline, killHp)) ??
            (beam ? Number(opener.deferBurst) : Number.MAX_SAFE_INTEGER)
          if (beam?.offer || !best || goal < best.goal || (goal === best.goal && score > best.score)) {
            const linkedSteps = fork.steps.slice(steps.length)
            best = compareMove({ step: linkedSteps[0], linkedSteps, result: fork.timeline, score, goal, setup, deferBurst: opener.deferBurst })
          }
        }
        for (const { opener, actions, quick } of finalists) {
          const { slot } = opener
          let start = opener.start
          if (quick && !compareQuickPrefixes && !assist) {
            // Replay the complete fast branch in one pass for time-sensitive objectives.
            const added = actions.map((action, index) => {
              const step = makeStep(steps.length + index, slot, action.id, start)
              start += getComboActionDurationTicks(action, config, actions[index + 1])
              return step
            })
            if (start > horizon || (finishAt !== undefined && start > finishAt)) continue
            const trial = [...steps, ...added]
            if (alignCoaxialSwitches(trial, config, timing?.openingSlot).delay) continue
            const result = simulateBranch(trial)
            if (!result.warnings.length) considerPath({ steps: trial, timeline: result }, opener, start)
            continue
          }
          let fork: SearchBranch = { steps, timeline }
          for (const [index, action] of actions.entries()) {
            const ending = start + getEffectiveDurationTicks(action, config)
            const nextAt = start + getComboActionDurationTicks(action, config, actions[index + 1])
            if (nextAt > horizon || (finishAt !== undefined && nextAt > finishAt)) break
            if (index) {
              const item = searchActions(team, fork.timeline, enemy, planningConfig,
                slot, start, undefined, allowComboResumes)
                .find((candidate) => candidate.action.id === action.id)
              if (!item?.allowed || (item.resumesCombo && !allowComboResumes)) break
            }
            const step = makeStep(fork.steps.length, slot, action.id, start)
            const cached = index === 0 ? openerReplays.get(openerKey(step)) : undefined
            const tested = extend(fork, step, cached ? () => cached : simulateBranch)
            if (!tested) break
            fork = tested
            start = nextAt
            if (index && ending <= horizon && (finishAt === undefined || ending <= finishAt)) considerPath(fork, opener, ending)
          }
        }
      }
      if (!best) {
        wait += 5
        if ((last?.endTick ?? 0) + wait >= horizon) break
        continue
      }
      let added = best.linkedSteps ?? [best.step]
      const nextStep = added[0]
      if (beam?.offer && alternatives) {
        const baseBuffs = new Set(timeline.buffSpans.map(buffEffectKey))
        for (const alternative of alternatives) {
          if (alternative === best || alternative.deferBurst) continue
          const path = alternative.linkedSteps ?? [alternative.step]
          const action = ACTION_MAP.get(alternative.step.actionId)!
          const buff = alternative.result.buffSpans.find((buff) => !baseBuffs.has(buffEffectKey(buff)))
          const handoff = last && alternative.step.slot !== last.slot && alternative.step.startTick < last.endTick
          const exitsShotgun = action.id === ALF_SLIDE_DODGE || action.id === ALF_SLIDE_SWITCH
          if (!alternative.setup && !buff && !handoff && !exitsShotgun && action.ultCost === 0 &&
              action.skillType !== 'ChainSkill' && path.length === 1) continue
          const kind = alternative.setup?.kind ?? (buff ? `buff:${buffEffectKey(buff)}` :
            `${alternative.step.slot}:${exitsShotgun ? action.id : action.ultCost > 0 ? 'ultimate' : action.skillType === 'ChainSkill' ? 'chain' : 'follow'}`)
          beam.offer({ steps: [...steps, ...path], timeline: alternative.result, kind,
            priority: alternative.score / typicalDps + (alternative.setup?.value ?? 0) })
        }
      }
      const baseline = best.result
      const openedWindow = last && nextStep.startTick >= last.endTick
      const idleGap = nextStep.startTick - (last?.endTick ?? 0) >= 5
      if (!beam && (openedWindow || idleGap)) {
        const options = fieldOptions.flatMap((option) => {
          const { action, start, slot, durationTicks } = option
          if (slot === nextStep.slot || start >= nextStep.startTick || action.ultCost > 0 || action.skillType === 'Execution') return []
          if (savesBreakForEnergy && canBreak(option)) return []
          const covered = last && slot !== last.slot ? Math.max(0, last.endTick - start) : 0
          if (!idleGap && !covered) return []
          const gap = nextStep.startTick - start
          const release = getForegroundReleaseTicks(action, durationTicks, gap)
          const delay = release - gap
          if (delay > covered) return []
          return [{ option, delay }]
        }).sort((a, b) => a.delay - b.delay || b.option.score - a.option.score)
        const candidates = new Map<number, MoveOption>()
        for (const { option } of options) if (!candidates.has(option.slot)) candidates.set(option.slot, option)
        const highestScore = [...options].sort((a, b) => b.option.score - a.option.score)[0]?.option
        const alternatives = new Set(candidates.values())
        if (highestScore) alternatives.add(highestScore)
        const plannedStunHits = new Set(baseline.events.slice(steps.length).filter(({ isStunnedHit }) => isStunnedHit)
          .map(({ stepId }) => stepId))
        const baselineKill = killHp === undefined ? Infinity : getEnemyKillTick(baseline, killHp) ?? Infinity
        const baselineBreak = baseline.snapshots.at(-1)?.enemyStunStartTick ?? -1
        const windowDamage = Math.max(0, baseline.totalDamage - timeline.totalDamage)
        const windowTicks = Math.max(1, baseline.totalTicks - (last?.startTick ?? 0))
        const valuesCycleTime = repeatable && members.length === 4
        const damagePerTick = valuesCycleTime ? Math.max(timeline.dps, baseline.dps) / 10 : windowDamage / windowTicks
        let bestInsertionGain = 0
        for (const option of alternatives) {
          const inserted = { ...makeStep(steps.length, option.slot, option.action.id, option.start), id: `overlap_${steps.length + 1}` }
          const prefix = extend({ steps, timeline }, inserted, simulateBranch)
          if (!prefix) continue
          const shiftedStart = getAppendTick(prefix.steps, prefix.timeline, config, nextStep.slot, nextStep.startTick, nextStep.actionId)
          const delay = shiftedStart - nextStep.startTick
          const coveredTicks = Math.max(0, (last?.endTick ?? 0) - option.start)
          if (delay > coveredTicks || (finishAt !== undefined && delay > 0)) continue
          const continuation = (best.linkedSteps ?? [best.step]).map((step) => ({ ...step, startTick: step.startTick + delay }))
          if (continuation.at(-1)!.startTick >= horizon) continue
          const trial = [...prefix.steps, ...continuation]
          if (assist && !isAssistControl(ACTION_MAP.get(nextStep.actionId)!) &&
              !searchActions(team, prefix.timeline, enemy, planningConfig, nextStep.slot, shiftedStart, undefined, allowComboResumes)
                .some(item => item.allowed && item.action.id === nextStep.actionId)) continue
          if (alignCoaxialSwitches(trial, config, timing?.openingSlot).delay) continue
          const replay = simulateBranch(trial)
          const breakTick = replay.snapshots.at(-1)?.enemyStunStartTick ?? -1
          if (replay.warnings.length || (carried && !matchesCarried([...prefix.steps, ...continuation])) ||
            (untilRecovery && replay.stunCount > maxStunCount) ||
            (savesBreakForEnergy && replay.stunCount > baseline.stunCount) ||
            (rush && baselineBreak !== -1 && (breakTick === -1 || breakTick > baselineBreak)) ||
            (killHp !== undefined && (getEnemyKillTick(replay, killHp) ?? Infinity) > baselineKill) ||
            replay.events.some(({ stepId, isStunnedHit }) => plannedStunHits.has(stepId) && !isStunnedHit)) continue
          const energy = (energyWeight ? replayedUltimateProgress(baseline, replay, ultimateSlots) : 0) +
            cycleProgress(replay) - cycleProgress(baseline)
          const extraTicks = Math.max(valuesCycleTime ? delay : 0, replay.totalTicks - baseline.totalTicks)
          const gain = replay.totalDamage - baseline.totalDamage + typicalDps * energyWeight * energy -
            damagePerTick * extraTicks
          if (gain <= bestInsertionGain) continue
          bestInsertionGain = gain
          best.result = replay
          added = [inserted, ...continuation]
        }
        if (best.result !== baseline) {
          timing?.onOverlap?.({ steps: [...steps, ...(best.linkedSteps ?? [best.step])], timeline: baseline })
        }
      }
      steps.push(...added)
      timeline = best.result
      wait = 0
      earliestNextTick = 0
      recoveryEnd = recoveryBoundary()
      if (beam?.checkpoint && timeline.totalTicks >= 240 && timeline.totalTicks < beam.stopAt) {
        beam.checkpoint({ steps: [...steps], timeline }, cycleGap(cycleEnergyGaps(timeline)))
      }
      if (!beam && budgetsCycle && (withoutStunWindow || (recoveryEnd > 0 && timeline.totalTicks >= recoveryEnd)) &&
          (timeline.totalTicks >= nextCycleCheck || (!withoutStunWindow && cycleGap(cycleEnergyGaps(timeline)) < 1e-8))) {
        const { ultimates, overlaps } = teamActionCoverage(timeline.events)
        // Keep exploring for broader coverage before ending an unfinished search early.
        if (ultimates === (ultimateSlots?.size ?? members.length) && overlaps > 0) {
          nextCycleCheck = timeline.totalTicks + 10
          const projected = alignCoaxialSwitches(toVisualRotationSteps(steps, config), config, timing?.openingSlot).steps
          const checked = replayRotation(team, projected, enemy, config, 0, { mode: 'repeatable' }, undefined, { teamStats })
          if (checked.rotationBalance?.sustainable && (withoutStunWindow || (checked.stunCount >= 1 && checked.stunCount <= maxStunCount))) break
        }
      }
      if (resourceRound && !withoutStunWindow && !(extraChainSlot !== undefined && visit)) {
        const events = timeline.events.slice(-added.length)
        firstSpendTick ??= events.find(({ actionId, ammoSpent }) => spendsRoundResource(ACTION_MAP.get(actionId), ammoSpent))?.startTick
        const minimum = standard ? STANDARD_ROTATION_TARGET_TICKS : usesCombos ? 200 : 80
        const completedPass = timeline.totalTicks >= (firstSpendTick === undefined ? 200 : Math.max(minimum, firstSpendTick + 20))
        if (completedPass && measureRotationResources(team, timeline)
          .every((item) => item.resource === 'reactor' || !resourceShortfall(item))) break
        if (!standard && !usesCombos && firstSpendTick !== undefined &&
            timeline.totalTicks >= Math.max(100, firstSpendTick + 80)) break
      }
      if (timeline.totalTicks >= searchHorizon()) break
    }

    if (!steps.length) return
    const end = beam ? timeline.totalTicks : Math.min(budgetsCycle ? Math.max(recoveryEnd, timeline.totalTicks)
      : recoveryEnd || (resourceRound ? timeline.totalTicks : limit), limit)
    const completed = recoveryEnd > 0 && recoveryEnd <= limit
    const strategy: TeamStrategy = {
      id: `search_${policy.id}${carryField ? '_carry_field' : budgetsCycle ? '_cycle' : ''}`,
      name: carryField ? `${policy.name} · 主输出多站场` : budgetsCycle ? `${policy.name} · 合轴循环` : policy.name,
      description: carryField ? '让主输出补普攻或蓄力，按实际命中结算后台充能，同时保留辅助增益、奇袭和绝技。'
        : budgetsCycle ? '按技能命中、合轴搭档和绝技能量安排动作，回放验证下一轮。'
          : policy.id === 'break' && !holdForWindow ? '加快破韧，优先争取处决。' : policy.description,
      archetype: 'custom', targetDurationSec: end / 10, rules: [],
    }
    return {
      strategy, steps, timeline: timeline.totalTicks === end ? timeline : simulateBranch(steps, end), ruleHits: {}, holdResourcesForStun, allowComboResumes,
      ...(standard && { searchLimitTicks: limit }),
      stunCycleCompleted: untilRecovery ? completed : undefined,
    }
  }

  function spendsRoundResource(action?: ActionDef, ammoSpent = 0): boolean {
    return (action?.ultCost ?? 0) > 0 || (action?.reactorCost ?? 0) > 0 || ammoSpent > 0 ||
      Boolean(action?.weaponResources?.some(({ delta, set }) => (delta ?? 0) < 0 || set === 0))
  }

  function projectResult(result: StrategySimulationResult): StrategySimulationResult {
    let steps = alignCoaxialSwitches(toVisualRotationSteps(result.steps, config), config).steps
    const projected = simulate(steps)
    if (killHp !== undefined) {
      const included = new Set(projected.events.filter((event) => event.startTick <= limit).map(({ stepId }) => stepId))
      steps = steps.filter(({ id }) => included.has(id))
      const uncut = simulate(steps)
      const timeline = clipTimelineToEnemyKill(uncut, killHp)
      const participants = new Set(timeline.events.map(({ stepId }) => stepId))
      return { ...result, timeline, steps: steps.filter(({ id }) => participants.has(id)),
        rotationSettings: { mode: 'single', stopAtKill: true, ...(assist && { offensiveAssist: true }) },
        strategy: { ...result.strategy, targetDurationSec: timeline.totalSeconds } }
    }
    const recoveryEnd = untilRecovery ? getFirstStunEndTick(projected.snapshots) : 0
    const burstEnd = recoveryEnd ? projected.events.reduce((end, event) => event.startTick < recoveryEnd &&
      event.isStunnedHit && (ACTION_MAP.get(event.actionId)?.ultCost ?? 0) > 0 ? Math.max(end, event.endTick) : end, recoveryEnd) : 0
    const end = Math.min((burstEnd && repeatable) || options?.beamSearch ? Math.max(burstEnd, projected.totalTicks)
      : burstEnd || (resourceRound ? projected.totalTicks : limit), limit)
    const included = new Set(projected.events.filter((event) => event.endTick <= end).map(({ stepId }) => stepId))
    steps = steps.filter(({ id }) => included.has(id))
    if (repeatable) {
      const rotationSettings = { ...rotationSettingsForObjective('repeatable'), ...(assist && { offensiveAssist: true }) }
      let timeline = replayRotation(team, steps, enemy, config, 0, rotationSettings, undefined, { teamStats })
      const nextRoundWarning = timeline.rotationBalance?.repeatability?.warnings[0]
      const closing = timeline.snapshots.at(-1)
      if (standard && !timeline.warnings.length && closing && nextRoundWarning && nextRoundWarning.tick < FOREGROUND_SWITCH_COOLDOWN_TICKS &&
          nextRoundWarning.message.includes('切人冷却中')) {
        // The next round keeps the active character and any unfinished switch cooldown.
        const aligned = alignCoaxialSwitches(steps, config, closing.activeSlot)
        if (aligned.delay > 0) {
          const checked = replayRotation(team, aligned.steps, enemy, config, 0, rotationSettings, undefined, { teamStats })
          if (!checked.warnings.length && checked.totalTicks <= limit && checked.rotationBalance?.sustainable) {
            steps = aligned.steps
            timeline = checked
          }
        }
      }
      const recovery = untilRecovery ? getFirstStunEndTick(timeline.snapshots) : 0
      return { ...result, steps, timeline, rotationSettings,
        strategy: { ...result.strategy, targetDurationSec: timeline.totalSeconds },
        stunCycleCompleted: untilRecovery ? recovery > 0 && recovery <= timeline.totalTicks : undefined }
    }
    const timeline = simulate(steps, visualEndTickForBattleDuration(steps, config, end))
    return {
      ...result, steps, timeline, strategy: { ...result.strategy, targetDurationSec: end / 10 },
      stunCycleCompleted: untilRecovery ? recoveryEnd > 0 && recoveryEnd <= limit : undefined,
    }
  }

  type SetupBranch = { branch: SearchBranch; coverage: number }
  const knownBuffs = new Set([...teamBuffActions.values()].flatMap((actions) => actions.flatMap(({ buffKeys }) => buffKeys)))

  function collectSetups(
    prefix: SearchBranch, options: MoveOption[], horizon: number,
    openings: Map<string, SetupBranch>, overlaps: Map<string, SetupBranch>,
  ) {
    const currentBuffs = knownBuffs.size > 1 ? prefix.timeline.buffSpans.filter((buff) =>
      buff.endTick > (prefix.timeline.events.at(-1)?.startTick ?? 0) &&
      knownBuffs.has(buffEffectKey(buff))) : []
    for (const [slot, support] of teamBuffActions) {
      const available = options.filter((option) => option.slot === slot)
      for (const { action, buffKeys, setup } of support) {
        const missingBuffKeys = buffKeys.filter((key) =>
          !openings.has(key) || (!overlaps.has(key) && currentBuffs.some((buff) => buffEffectKey(buff) !== key)))
        if (!missingBuffKeys.length) continue
        const direct = available.find((option) => option.action.id === action.id)
        let starter = direct ?? available.find((option) => action.requiredPrevSkillIds.includes(option.action.skillId))
        const needsSetup = setup && !(
          starter && getHudStateAtTick(prefix.timeline, starter.start)?.activeBuffs.some(
            (buff) => buff.id === setup.stateId && buff.sourceSlot === slot,
          )
        )
        if (needsSetup) starter = available.find((option) => option.action.id === setup.openerId)
        if (!starter) continue
        let branch = extend(prefix, makeStep(prefix.steps.length, slot, starter.action.id, starter.start))
        if (!branch) continue
        const followUpIds = starter === direct && !needsSetup ? [] : [action.id]
        for (const actionId of followUpIds) {
          const start = prepareInsertionTick(branch.steps, config, slot, branch.timeline.events.at(-1)!.endTick)
          const follow: InsertableActionItem | undefined = searchActions(team, branch.timeline,
            enemy, config, slot, start, undefined, allowComboResumes)
            .find((item) => item.action.id === actionId)
          branch = follow?.allowed && (allowComboResumes || !follow.resumesCombo) && start + follow.durationTicks <= horizon
            ? extend(branch, makeStep(branch.steps.length, slot, actionId, start))
            : undefined
          if (!branch) break
        }
        if (!branch) continue
        for (const key of missingBuffKeys) {
          const priorEnd = prefix.timeline.buffSpans.reduce((end, span) =>
            buffEffectKey(span) === key ? Math.max(end, span.endTick) : end, 0)
          const buff = branch.timeline.buffSpans.find((span) =>
            span.sourceSlot === slot && buffEffectKey(span) === key && span.endTick > priorEnd)
          if (!buff) continue
          const coverage = Math.min(horizon, buff.endTick) - Math.max(priorEnd, branch.timeline.totalTicks, buff.startTick)
          if (coverage > 0 && !openings.has(key)) openings.set(key, { branch, coverage })
          if (overlaps.has(key)) continue
          const overlap = currentBuffs.reduce((best, prior) => buffEffectKey(prior) === key ? best :
            Math.max(best, Math.min(horizon, buff.endTick, prior.endTick) -
              Math.max(branch.timeline.totalTicks, buff.startTick, prior.startTick)), 0)
          if (overlap > 0) overlaps.set(key, { branch, coverage: overlap })
        }
      }
    }
  }

  function planFundedOpening(policy: SearchPolicy, alignFundedBurst = holdResourcesForStun, attempts = 3) {
    if (!options?.fundedOpening || !repeatable || !untilRecovery || members.length !== 4 || !hasReadyOpeningUltimate) return
    // With stun holding, budget a later Q for damage dealers and earlier Qs for setup and break.
    // All resulting routes are validated with the actual opening and carried resources.
    const initialRotationResources = { ...config.initialRotationResources, ...Object.fromEntries(
      members.map(({ characterId, slot }) => {
        const reserve = !alignFundedBurst ? 1 : burstSlots.includes(slot) ? 0.5 : breakerSlots.has(slot) ? 0.85 : 0.75
        return [characterId!, { ...config.initialRotationResources?.[characterId!], ultimate: openingHud.slotUlt[slot] * reserve }]
      }),
    ) }
    let openingSlot = openingHud.activeSlot
    const checkedOpenings = new Set<string>()
    for (let attempt = 0; attempt < attempts; attempt++) {
      const key = JSON.stringify([openingSlot, initialRotationResources])
      if (checkedOpenings.has(key)) return
      checkedOpenings.add(key)
      const openingEnergy = { ...config, initialRotationResources }
      const start = simulateTimeline(team, [], enemy, openingEnergy, 0, false, { teamStats, initialActiveSlot: openingSlot })
      const draft = simulatePolicy(policy, { steps: [], timeline: start }, 'team_burst', undefined, 0, undefined,
        { openingEnergy, openingSlot, maxTimelineTicks: FUNDED_OPENING_LIMIT_TICKS, alignFundedBurst })
      if (!draft) return
      const projected = projectResult(draft)
      if (projected.stunCycleCompleted && canRecommendRotation(projected, undefined, team)) {
        const windowAlternative = alignFundedBurst && !holdResourcesForStun
        return { ...projected, strategy: {
          ...projected.strategy,
          id: windowAlternative ? `search_${policy.id}_window_funded_cycle` : `search_${policy.id}_funded_cycle`,
          name: windowAlternative ? `${policy.name} · 晕眩窗口对照` : projected.strategy.name,
        } }
      }
      const { timeline } = projected
      const warnings = timeline.rotationBalance?.repeatability?.warnings
      const end = timeline.snapshots.at(-1)
      if (!end || !warnings?.length) return
      const hasOtherShortfall = warnings.some(({ message }) => !message.includes('绝技能量不足'))
      openingSlot = end.activeSlot
      for (const { characterId, slot } of members) {
        const previous = initialRotationResources[characterId!]
        initialRotationResources[characterId!] = hasOtherShortfall ? {
          ...previous,
          primary: end.slotResource[slot], secondary: end.slotSecondaryResource[slot], auxiliary: end.slotAuxiliaryResource[slot], reserve: end.slotReserveResource[slot],
        } : {
          ...previous, ultimate: Math.min(previous.ultimate ?? openingHud.slotUlt[slot], end.slotUlt[slot]),
        }
      }
    }
  }

  function searchWithBeam(policy: SearchPolicy, stats: BeamSearchStats) {
    type Prefix = SearchBranch & { openingEnergy?: FormulaConfig; approach: BeamApproach }
    const width = 3
    const finished: StrategySimulationResult[] = []
    let closest: StrategySimulationResult[] = []
    const reviewed = new Set<string>()
    const normalReplays = new Map<string, TimelineResult>()
    const conservativeReplays = new Map<string, TimelineResult>()
    // Try an opening that can rebuild regenerating weapon resources before spending them.
    // The normal opening and all final replays still use the actual configuration.
    const conservative: FormulaConfig = { ...config, initialRotationResources: {
      ...config.initialRotationResources, ...Object.fromEntries(members.map(({ characterId }) => {
        const resource = CHARACTER_MAP.get(characterId!)?.weaponResource
        return [characterId!, {
          ...config.initialRotationResources?.[characterId!],
          ...(resource?.auxiliaryBackstageRegenPerSec && { auxiliary: 0 }),
        }]
      })),
    } }
    const conservativeOpening = simulateTimeline(team, [], enemy, conservative, 0, false, { teamStats })
    let beam: Prefix[] = [
      { steps: [], timeline: opening, approach: 'long' },
      { steps: [], timeline: opening, approach: 'window' },
      { steps: [], timeline: conservativeOpening, openingEnergy: conservative, approach: 'prepare' },
    ]
    const key = ({ steps }: SearchBranch) => steps.map(({ slot, actionId, startTick }) => `${slot}:${actionId}:${startTick}`).join('|')
    function assess(candidate: StrategySimulationResult) {
      if (repeatable && (candidate.timeline.totalTicks < 240 || !satisfiesMainDamageDealerUltimate(candidate.timeline, team))) return
      const signature = key(candidate)
      if (reviewed.has(signature)) return
      reviewed.add(signature)
      stats.replays++
      const replayed = projectResult(candidate)
      if (!allowComboResumes && replayed.timeline.events.some(({ resumedComboFrom }) => resumedComboFrom)) return
      stats.onDraft?.(replayed, team)
      if (!canRecommendRotation(replayed, repeatable, team)) {
        if (!stats.bestDraft || replayed.timeline.dps > stats.bestDraft.dps) {
          stats.bestDraft = {
            dps: replayed.timeline.dps, seconds: replayed.timeline.totalSeconds,
            warning: replayed.timeline.warnings[0]?.message ??
              replayed.timeline.rotationBalance?.repeatability?.warnings[0]?.message ?? '',
          }
        }
        if (!replayed.timeline.warnings.length && replayed.timeline.rotationBalance?.repeatability?.warnings.length) {
          closest.push(replayed)
          const closingScore = ({ timeline }: StrategySimulationResult) => {
            const firstFailure = timeline.rotationBalance!.repeatability!.warnings[0].tick
            return timeline.dps * (1 + Math.min(firstFailure, timeline.totalTicks) / Math.max(1, timeline.totalTicks) * 0.2)
          }
          closest = closest.sort((a, b) => closingScore(b) - closingScore(a)).slice(0, width)
        }
        return
      }
      finished.push({ ...replayed, strategy: { ...replayed.strategy,
        id: `search_${policy.id}_beam_${finished.length + 1}`, name: `${policy.name} · 快速搜索`,
      } })
    }
    function tryOpeningResources(carriedOpening: CursorHudState) {
      const parts = new Map<number, SearchBranch>()
      const draft = simulatePolicy(policy, { steps: [], timeline: opening }, 'team_burst', undefined, 0, undefined, {
        carriedOpening, expandResourceCycle: true, beamSearch: {
          stopAt: limit, approach: 'prepare',
          checkpoint(branch, remainingEnergyGap) {
            if (remainingEnergyGap > 0.2) return
            const band = Math.floor(branch.timeline.totalTicks / 20)
            const previous = parts.get(band)
            if (!previous || branch.timeline.dps > previous.timeline.dps) parts.set(band, branch)
          },
        },
      })
      if (draft && !draft.timeline.warnings.length) {
        for (const part of [...parts.values()].sort((a, b) => b.timeline.dps - a.timeline.dps)) assess({ ...draft, ...part })
        assess(draft)
      }
    }
    if (stats.checkOpeningResources) {
      // Keep a combo-led opening alongside the more conservative carryover forecast.
      const linked = simulatePolicy(policy, { steps: [], timeline: opening }, 'linked')
      if (linked) assess(linked)
      const starts = conservativeOpening.snapshots[0]
      tryOpeningResources({
        ...starts,
        slotUlt: starts.slotUlt.map((energy, slot) => energy * (burstSlots.includes(slot) ? 1 : 0.85)),
        slotSecondaryResource: starts.slotSecondaryResource.map((energy, slot) => breakerSlots.has(slot) ? energy * 0.65 : energy),
      })
      const attemptedOpening = closest[0]?.timeline.snapshots.at(-1)
      if (!finished.length && attemptedOpening) tryOpeningResources(attemptedOpening)
      return finished.sort((a, b) => compareTeamPlans(a, b, team)).slice(0, width)
    }
    function comparePrefixes(a: SearchBranch, b: SearchBranch, stopAt: number) {
      function score({ timeline }: SearchBranch) {
        const { overlaps } = teamActionCoverage(timeline.events)
        const latest = timeline.snapshots.at(-1)!
        const usedUltimates = new Set(timeline.events.filter(({ actionId }) => (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
          .map(({ slot }) => slot))
        const energy = [...usedUltimates].reduce((total, slot) =>
          total + Math.min(1, latest.slotUlt[slot] / (ultimateCosts.get(slot) ?? 1)), 0)
        const longBuffs = new Set(timeline.buffSpans.filter((buff) => buff.targetSlot === 'team' &&
          beamLongBuffs.get(buff.sourceSlot)?.has(buffEffectKey(buff)) && buff.endTick > latest.tick + 40)
          .map(buffEffectKey))
        return timeline.totalDamage / Math.max(stopAt, timeline.totalTicks, 1) * 10 +
          typicalDps * (0.11 * Math.min(5, longBuffs.size) + 0.05 * energy + 0.025 * Math.min(4, overlaps))
      }
      return score(b) - score(a)
    }
    function openingOrder({ timeline }: SearchBranch) {
      const important = timeline.events.filter(({ slot, actionId, skillType }) =>
        ACTION_MAP.get(actionId)!.ultCost > 0 || skillType === 'ChainSkill' ||
        teamBuffActions.get(slot)?.some(({ action }) => action.id === actionId))
      return important.slice(0, 4).map(({ slot, actionId }) => `${slot}:${actionId}`).join('|')
    }
    for (const stopAt of [...new Set([130, 290, 430, limit].map((tick) => Math.min(tick, limit)))]) {
      const forks = new Map<string, BeamChoice & Prefix>()
      const endings = new Map<number, { branch: SearchBranch; score: number }>()
      const completed = new Map<string, Prefix & StrategySimulationResult>()
      function continueFrom(prefix: Prefix, collect = false) {
        const { openingEnergy, approach } = prefix
        const offer = (choice: BeamChoice) => {
          const slot = `${approach}:${choice.kind}`
          const previous = forks.get(slot)
          if (!previous || choice.priority > previous.priority) forks.set(slot, { ...choice, openingEnergy, approach })
        }
        const checkpoint = (branch: SearchBranch, remainingEnergyGap: number) => {
          const { timeline } = branch
          if (!repeatable || !satisfiesMainDamageDealerUltimate(timeline, team)) return
          const band = Math.floor(timeline.totalTicks / 40)
          const score = timeline.dps - typicalDps * 0.25 * remainingEnergyGap
          const earlier = endings.get(band)
          if (!earlier || score > earlier.score) endings.set(band, { branch, score })
        }
        const draft = simulatePolicy(policy, prefix, 'team_burst', undefined, 0, undefined, {
          openingEnergy, expandResourceCycle: true, beamSearch: {
            stopAt, offer: collect ? offer : undefined, checkpoint, approach,
            cache: openingEnergy ? conservativeReplays : normalReplays,
          },
        })
        if (!draft || draft.timeline.warnings.length || draft.steps.length <= prefix.steps.length) return
        completed.set(`${approach}:${key(draft)}`, { ...draft, openingEnergy, approach })
        if (repeatable || stopAt === limit || (killHp !== undefined && getEnemyKillTick(draft.timeline, killHp) !== undefined)) assess(draft)
      }
      for (const prefix of beam) continueFrom(prefix, true)
      const rankedForks = [...forks.values()].sort((a, b) => b.priority - a.priority)
      const longOrPrep = rankedForks.find(({ kind }) => kind.startsWith('long:') || kind.startsWith('prepare:'))
      const shortOrHandoff = rankedForks.find(({ kind }) => !kind.startsWith('long:') && !kind.startsWith('prepare:'))
      for (const fork of [longOrPrep, shortOrHandoff]) if (fork) continueFrom(fork)
      const ordered = [...completed.values()].sort((a, b) => comparePrefixes(a, b, stopAt))
      if (ordered[0]) {
        for (const { branch } of endings.values()) {
          assess({ ...ordered[0], ...branch })
        }
      }
      const byApproach = new Map<Prefix['approach'], Prefix>()
      for (const candidate of ordered) {
        if (!byApproach.has(candidate.approach)) byApproach.set(candidate.approach, candidate)
      }
      const openings = new Set([...byApproach.values()].map(openingOrder))
      beam = [...byApproach.values()]
      for (const candidate of ordered) {
        if (beam.length >= width) break
        const order = openingOrder(candidate)
        if (openings.has(order)) continue
        openings.add(order)
        beam.push(candidate)
      }
      if (!beam.length || (killHp !== undefined && finished.some(({ timeline }) => timeline.enemyKill?.tick != null))) break
    }
    const attemptedOpening = closest[0]?.timeline.snapshots.at(-1)
    if (!finished.length && attemptedOpening) tryOpeningResources(attemptedOpening)
    return finished.sort((a, b) => compareTeamPlans(a, b, team)).slice(0, width)
  }

  const results: StrategySimulationResult[] = []
  const preferred = [...ROTATION_SEARCH_POLICIES, OFFENSIVE_ASSIST_POLICY, ...legacyPolicies].find(({ id }) => id === preferredPolicy)
  const policies = preferred ? [preferred] : compact ? legacyPolicies.slice(0, 1) : legacyPolicies
  for (const policy of policies) {
    if (options?.beamSearch) {
      if (!repeatable || members.length === 4) results.push(...searchWithBeam(policy, options.beamSearch))
      continue
    }
    if (options?.retryResourceCycle) {
      let bestCycle: StrategySimulationResult | undefined
      let draftCycle: StrategySimulationResult | undefined
      for (const delayBreakForEnergy of withoutStunWindow || !holdResourcesForStun ? [false] : [false, true]) {
        let nextOpening = extendedCycle?.openingHint ?? openingHud
        const checkedOpenings = new Set<string>()
        for (let attempt = 0; attempt < (withoutStunWindow ? 2 : 5); attempt++) {
          const resources = Object.fromEntries(members.map(({ characterId, slot }) => [characterId!, {
            ultimate: 0,
            primary: withoutStunWindow ? Math.min(openingHud.slotResource[slot], nextOpening.slotResource[slot])
              : nextOpening.slotResource[slot],
            secondary: withoutStunWindow ? Math.min(openingHud.slotSecondaryResource[slot], nextOpening.slotSecondaryResource[slot])
              : nextOpening.slotSecondaryResource[slot],
            auxiliary: withoutStunWindow ? Math.min(openingHud.slotAuxiliaryResource[slot], nextOpening.slotAuxiliaryResource[slot])
              : nextOpening.slotAuxiliaryResource[slot],
            reserve: withoutStunWindow ? Math.min(openingHud.slotReserveResource[slot], nextOpening.slotReserveResource[slot])
              : nextOpening.slotReserveResource[slot],
          }]))
          const openingSlot = withoutStunWindow ? openingHud.activeSlot : nextOpening.activeSlot
          const key = JSON.stringify([openingSlot, resources])
          if (checkedOpenings.has(key)) break
          checkedOpenings.add(key)
          // Budget each cast from the hits in this draft, starting with the carried personal gauges.
          const openingEnergy: FormulaConfig = {
            ...config, initialRotationResources: { ...config.initialRotationResources, ...resources },
          }
          const start = simulateTimeline(team, [], enemy, openingEnergy, 0, false, { teamStats, initialActiveSlot: openingSlot })
          const draft = simulatePolicy(policy, { steps: [], timeline: start }, 'team_burst', undefined, 0, undefined,
            { openingEnergy, openingSlot, expandResourceCycle: true, delayBreakForEnergy })
          if (!draft) break
          const replay = projectResult(draft)
          if (canRecommendRotation(replay, undefined, team)) {
            bestCycle = replay
            break
          }
          if (withoutStunWindow && !replay.timeline.warnings.length &&
              (!draftCycle || compareTeamPlans(replay, draftCycle, team) < 0)) draftCycle = replay
          const end = replay.timeline.snapshots.at(-1)
          if (!end) break
          nextOpening = end
        }
        if (bestCycle) break
      }
      if (!bestCycle && withoutStunWindow && standard && burstSlots.length) {
        const damage = draftCycle?.timeline.slotDamage
        const main = burstSlots.reduce((best, slot) => (damage?.[slot] ?? 0) > (damage?.[best] ?? 0) ? slot : best)
        const shortfalls = new Map(draftCycle?.timeline.rotationBalance?.resources.filter(({ resource }) => resource === 'ultimate')
          .map((entry) => [entry.slot, resourceShortfall(entry)]))
        const relativeShortfall = (slot: number) => (shortfalls.get(slot) ?? 0) / (ultimateCosts.get(slot) ?? 1)
        const others = [...ultimateCosts.keys()].filter((slot) => slot !== main).sort((a, b) =>
          relativeShortfall(b) - relativeShortfall(a) ||
          (computedMembers.get(a)?.stats.ultChargeEff ?? 0) - (computedMembers.get(b)?.stats.ultChargeEff ?? 0))
        // Compare a stronger energy priority on the full route with routes that budget fewer casts.
        const targets = [undefined, ...(others.length > 1 ? [[main, ...others.slice(1)]] : []), [main]]
        for (const slots of targets) {
          const draft = simulatePolicy(policy, { steps: [], timeline: opening }, 'team_burst', undefined, 0, undefined,
            { expandResourceCycle: true, ultimateSlots: slots && new Set(slots), prioritizeCycleEnergy: !slots })
          if (!draft) continue
          const projected = projectResult(draft)
          if (canRecommendRotation(projected, true, team) && (!bestCycle || compareTeamPlans(projected, bestCycle, team) < 0)) {
            bestCycle = projected
          }
        }
      }
      if (!bestCycle && withoutStunWindow && draftCycle) {
        let carried = draftCycle.timeline.snapshots.at(-1)
        for (let attempt = 0; carried && attempt < 6; attempt++) {
          const draft = simulatePolicy(policy, { steps: [], timeline: opening }, 'team_burst', undefined, 0, undefined,
            { carriedOpening: carried, expandResourceCycle: true })
          if (!draft) break
          const projected = projectResult(draft)
          if (canRecommendRotation(projected, true, team)) {
            bestCycle = projected
            break
          }
          carried = projected.timeline.snapshots.at(-1)
        }
      }
      const result = bestCycle ?? draftCycle
      if (result) results.push(result)
      continue
    }
    const branches = new Map<string, SetupBranch>()
    const overlaps = new Map<string, SetupBranch>()
    const openingBranch = { steps: [], timeline: opening }
    if (options?.screenOnly) {
      const screenSupportOpening = options.screenOnly === 'warehouse' && repeatable &&
        untilRecovery && members.length === 4 && teamBuffActions.size > 0
      const coordinated = screenSupportOpening ? simulatePolicy(policy, openingBranch, 'team_burst',
        undefined, 0, undefined, { maxTimelineTicks: FUNDED_OPENING_LIMIT_TICKS }) : undefined
      const trial = coordinated ?? simulatePolicy(policy, openingBranch, resourceRound ? 'immediate' : 'rush')
      const linked = chargePaths.size ? simulatePolicy(policy, openingBranch, 'linked') : undefined
      const chargedOpening = resourceRound && chargePaths.size && hasReadyOpeningUltimate
      const saved = chargedOpening ? simulatePolicy(policy, openingBranch, 'linked_save_ultimate') : undefined
      const drafts = [trial, linked, saved].flatMap((candidate) => candidate ? [projectResult(candidate)] : [])
        .sort(compareRotationResults)
      const [winner] = drafts
      if (winner) results.push(winner)
      if (screenSupportOpening && winner) {
        // A rough loadout can fail the second-round check even with a stronger support opening.
        const bestOpening = drafts.reduce((best, draft) => !draft.timeline.warnings.length &&
          draft.timeline.dps > best.timeline.dps ? draft : best, winner)
        if (bestOpening !== winner) results.push(bestOpening)
      }
      continue
    }
    // Keep a verified window-based cycle as an option and rank it with the active preference.
    const windowAlternative = !holdResourcesForStun ? planFundedOpening(policy, true) : undefined
    if (windowAlternative) results.push(windowAlternative)
    const windowCoversTeam = standard && windowAlternative &&
      teamActionCoverage(windowAlternative.timeline.events).ultimates === members.length
    const funded = planFundedOpening(policy, holdResourcesForStun, windowCoversTeam ? 1 : 3)
    if (funded) {
      results.push(funded)
      continue
    }
    if (windowCoversTeam) {
      // A legal four-cast round is already available. Compare one route that favors the carry's field time.
      const draft = simulatePolicy(policy, { steps: [], timeline: opening }, 'carry_field')
      const projected = draft && projectResult(draft)
      if (projected && canRecommendRotation(projected, true, team)) results.push(projected)
      continue
    }
    type ActionTrial = { prefix: SearchBranch; option: MoveOption; plan: SearchPlan }
    const executions = new Map<string, ActionTrial & { position: number }>()
    const ultimates = new Map<string, ActionTrial>()
    function collectActionTrials(prefix: SearchBranch, options: MoveOption[], plan: SearchPlan = 'immediate') {
      if (repeatable || killHp !== undefined) {
        for (const option of options) {
          if (option.action.ultCost <= 0) continue
          const late = `${option.slot}:late`
          const preferred = `${option.slot}:preferred`
          const latest = (ultimates.get(late)?.option.start ?? -1) < option.start
          const previous = ultimates.get(preferred)?.option
          const bestPreferred = holdResourcesForStun
            ? (previous?.score ?? -Infinity) < option.score && getHudStateAtTick(prefix.timeline, option.start)?.enemyStunned
            : option.start < (previous?.start ?? Infinity)
          if (!latest && !bestPreferred) continue
          const trial = { prefix: { steps: [...prefix.steps], timeline: prefix.timeline }, option, plan }
          if (latest) ultimates.set(late, trial)
          if (bestPreferred) ultimates.set(preferred, trial)
        }
      }
      if (!compareExecution || prefix.timeline.events.some(({ skillType }) => skillType === 'Execution')) return
      for (const option of options) {
        if (option.action.skillType !== 'Execution') continue
        const hud = getHudStateAtTick(prefix.timeline, option.start)!
        const age = option.start - hud.enemyStunStartTick
        const remaining = hud.enemyStunEndTick - option.start
        const nearOpening = age <= remaining
        const key = `${option.slot}:${nearOpening ? 'opening' : 'closing'}`
        const position = nearOpening ? age : remaining
        const previous = executions.get(key)
        if (previous && (position > previous.position || (position === previous.position && option.score <= previous.option.score))) continue
        executions.set(key, { prefix: { steps: [...prefix.steps], timeline: prefix.timeline }, option, position, plan })
      }
    }
    let best: StrategySimulationResult | undefined
    let coordinatedDraft: StrategySimulationResult | undefined
    let bestUnprojected: RotationStep[] = []
    let bestPlan: SearchPlan = 'immediate'
    const considered = new Set<string>()
    const consider = (result?: StrategySimulationResult, plan: SearchPlan = 'immediate') => {
      if (!result) return
      function replayCandidate(candidate: StrategySimulationResult) {
        const key = candidate.steps.map(({ slot, actionId, startTick }) => `${slot}:${actionId}:${startTick}`).join('|')
        if (considered.has(key)) return
        considered.add(key)
        const projected = projectResult(candidate)
        if (!best || compareTeamPlans(projected, best, team) < 0) {
          best = projected
          bestUnprojected = candidate.steps
          bestPlan = plan
        }
        return projected
      }
      const projected = replayCandidate(result)
      if (plan === 'team_burst') coordinatedDraft ??= projected
      if (resourceRound && projected && !projected.timeline.rotationBalance?.sustainable) {
        // Check earlier end points already reached by the same planned sequence.
        let damage = 0
        const breakpoints = result.timeline.events.flatMap((event, index) => {
          damage += event.damage
          if (event.endTick < 200 || index + 1 >= result.steps.length) return []
          return [{ count: index + 1, score: damage / event.endTick }]
        }).sort((a, b) => b.score - a.score).slice(0, 12)
        for (const { count } of breakpoints) replayCandidate({ ...result, steps: result.steps.slice(0, count) })
      }
    }
    function compareExecutors() {
      if (!compareExecution || members.length < 2 && !executions.size) return
      const trials: ActionTrial[] = []
      const replayedSlots = new Set<number>()
      const executionId = best?.timeline.events.find(({ skillType }) => skillType === 'Execution')?.stepId
      const index = bestUnprojected.findIndex(({ id }) => id === executionId)
      const limitPerSlot = compact && index >= 0
      if (index >= 0 && members.length > 1) {
        const reference = bestUnprojected[index]
        replayedSlots.add(reference.slot)
        const steps = bestUnprojected.slice(0, index)
        const prefix = { steps, timeline: simulate(steps) }
        // Compare different actors from the same setup as the incumbent rotation.
        simulatePolicy(policy, prefix, bestPlan, (_, options) => {
          for (const option of options) {
            if (option.action.skillType === 'Execution' && option.slot !== reference.slot) {
              trials.push({ prefix, option, plan: bestPlan })
            }
          }
          return false
        }, reference.startTick)
      }
      trials.push(...executions.values())
      const replayed = new Set<string>()
      for (const { prefix, option, plan } of trials) {
        if (limitPerSlot && replayedSlots.has(option.slot)) continue
        const step = makeStep(prefix.steps.length, option.slot, option.action.id, option.start)
        const candidate = [...prefix.steps, step]
        const key = plan + candidate.map(({ slot, actionId, startTick }) => `|${slot}:${actionId}:${startTick}`).join('')
        if (replayed.has(key) || sharesPrefix(bestUnprojected, candidate)) continue
        replayed.add(key)
        const branch = extend(prefix, step)
        if (!branch) continue
        replayedSlots.add(option.slot)
        consider(simulatePolicy(policy, branch, plan), plan)
      }
    }
    function compareUltimates() {
      if (!best || !ultimates.size) return
      const usedSlots = new Set(best.timeline.events.filter(({ actionId }) => (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
        .map(({ slot }) => slot))
      for (const { slot } of members) {
        const preferred = ultimates.get(`${slot}:preferred`)
        const late = ultimates.get(`${slot}:late`)
        const usedInStun = best.timeline.events.some(({ actionId, slot: actor, isStunnedHit }) => actor === slot &&
          isStunnedHit && (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
        if (usedSlots.has(slot) && (!holdResourcesForStun || usedInStun || !usesStunWindow)) continue
        if (preferred) replayUltimate(preferred)
        if (late && late !== preferred && !usedSlots.has(slot)) replayUltimate(late)
      }
    }
    function replayUltimate({ prefix, option, plan }: ActionTrial) {
      const step = makeStep(prefix.steps.length, option.slot, option.action.id, option.start)
      const branch = extend(prefix, step)
      if (branch) {
        const otherCasts = prefix.timeline.events.some(({ actionId, slot }) => slot !== option.slot &&
          (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
        consider(simulatePolicy(policy, branch, plan, undefined, 0, repeatable && !otherCasts ? option.slot : undefined), plan)
      }
    }
    if (extraChainSlot !== undefined) {
      let chainPrefix: SearchBranch | undefined
      simulatePolicy(policy, openingBranch, 'immediate', (prefix, options) => {
        if (chainPrefix) return
        const chain = options.filter((option) => option.slot === extraChainSlot && option.action.skillType === 'ChainSkill')
          .sort((a, b) => b.score - a.score)[0]
        if (chain) chainPrefix = extend(prefix, makeStep(prefix.steps.length, chain.slot, chain.action.id, chain.start))
        if (chainPrefix) return false
      })
      const plan = resourceRound ? 'linked' : 'immediate'
      if (chainPrefix) consider(simulatePolicy(policy, chainPrefix, plan,
        (prefix, options) => collectActionTrials(prefix, options, plan)), plan)
      compareUltimates()
      compareExecutors()
      if (best) results.push(best)
      continue
    }
    let unfilled: SearchBranch | undefined
    const base = simulatePolicy(policy, openingBranch, 'immediate', (prefix, options, horizon) => {
      collectSetups(prefix, options, horizon, branches, overlaps)
      collectActionTrials(prefix, options)
    }, 0, undefined, { onOverlap: (alternative) => { unfilled ??= alternative } })
    const ranked = [...branches.values()].sort((a, b) => b.coverage - a.coverage)
      .filter(({ branch }) => !base || !sharesPrefix(base.steps, branch.steps))
    // Keep at least one opening per support, even if another support's buff lasts longer.
    const candidates = new Map<number, SearchBranch>()
    for (const { branch } of ranked) {
      const slot = branch.steps.at(-1)!.slot
      if (!candidates.has(slot)) candidates.set(slot, branch)
    }
    consider(base)
    if (unfilled) consider(simulatePolicy(policy, unfilled))
    const plans: SearchPlan[] = resourceRound ? []
      : !holdResourcesForStun ? [...(killHp !== undefined || untilRecovery ? ['rush' as const] : []),
        ...(teamBuffActions.size > 1 ? ['prepare' as const] : [])]
      : killHp !== undefined ? ['rush', ...(usesStunWindow ? ['align' as const] : [])]
      : usesStunWindow && untilRecovery ? ['align', 'rush', ...(compact ? [] : ['reserve' as const])]
      : base?.timeline.stunCount ? (compact ? ['reserve'] : ['prepare', 'reserve'])
      : teamBuffActions.size > 1 ? ['prepare'] : []
    if (repeatable && members.length >= 3 && untilRecovery && !options?.conserveUltimate) plans.push('team_burst')
    if (gunaSlot !== undefined) plans.push('practice')
    if (comboPaths.size) plans.push('linked')
    if (policy === policies[0] && burstSlots.length && supportSlots.size) plans.push('carry_field')
    for (const plan of plans) {
      consider(simulatePolicy(policy, openingBranch, plan, (prefix, options) => collectActionTrials(prefix, options, plan)), plan)
    }
    if (gunaSlot !== undefined) {
      const guide = comboPaths.get(gunaSlot)?.find((path) => path[0].skillType === 'ChainSkill' &&
        path.at(-1)?.id === gunaCharge.id)
      if (guide) {
        let branch: SearchBranch | undefined = openingBranch
        for (const action of guide) {
          const start = branch.timeline.events.at(-1)?.endTick ?? 0
          branch = extend(branch, makeStep(branch.steps.length, gunaSlot, action.id, start))
          if (!branch) break
        }
        if (branch) consider(simulatePolicy(policy, branch, 'practice'), 'practice')
      }
    }
    const firstSetup = candidates.values().next().value
    for (const branch of candidates.values()) {
      consider(simulatePolicy(policy, branch, 'immediate', (prefix, options, horizon) => {
        if (branch === firstSetup && knownBuffs.size > 1) collectSetups(prefix, options, horizon, branches, overlaps)
        collectActionTrials(prefix, options)
      }))
    }
    const combined = [...overlaps.values()].sort((a, b) => b.coverage - a.coverage).find(({ branch }) =>
      !sharesPrefix(bestUnprojected, branch.steps))
    if (combined) consider(simulatePolicy(policy, combined.branch, 'immediate',
      (prefix, options) => collectActionTrials(prefix, options)))
    if (repeatable && comboPaths.size && hasReadyOpeningUltimate && !options?.conserveUltimate) {
      const repeatsStandaloneCharge = [...chargePaths].some(([slot, paths]) => {
        const actions = bestUnprojected.filter((step) => step.slot === slot).map(({ actionId }) => ACTION_MAP.get(actionId)!)
        const finishers = paths.map((path) => path.at(-1))
        return actions.filter((action) => action.skillType === 'ChargeAttack' && (action.chargeTicks ?? 0) > 0).length >= 2 &&
          !actions.some((action) => finishers.includes(action))
      })
      if (resourceRound || repeatsStandaloneCharge) {
        const plan = 'linked_save_ultimate'
        consider(simulatePolicy(policy, openingBranch, plan, (prefix, options) => collectActionTrials(prefix, options, plan)), plan)
      }
    }
    const balance = best?.timeline.rotationBalance
    if (repeatable && !balance?.sustainable && balance?.repeatability?.warnings.some(
      ({ message }) => message.includes('绝技能量不足'),
    )) consider(simulatePolicy(policy, openingBranch, 'save_ultimate',
      (prefix, options) => collectActionTrials(prefix, options, 'save_ultimate')), 'save_ultimate')
    compareUltimates()
    compareExecutors()
    if (repeatable && members.length === 4 && coordinatedDraft && !(best && canRecommendRotation(best, undefined, team)) &&
        coordinatedDraft.timeline.rotationBalance?.repeatability?.warnings.some(({ message }) => message.includes('绝技能量不足'))) {
      // Compare a fresh route using the previous draft's next opening as a planning estimate.
      // Projecting the route still checks the real initial state and each successive round.
      const nextOpening = coordinatedDraft.timeline.snapshots.at(-1)!.slotUlt
      const planningConfig: FormulaConfig = { ...config, initialRotationResources: {
        ...config.initialRotationResources,
        ...Object.fromEntries(members.map(({ slot, characterId }) => [characterId!, {
          ...config.initialRotationResources?.[characterId!], ultimate: nextOpening[slot],
        }])),
      } }
      const opening = simulateTimeline(team, [], enemy, planningConfig, 0, false, { teamStats })
      consider(simulatePolicy(policy, { steps: [], timeline: opening }, 'team_burst',
        undefined, 0, undefined, { openingEnergy: planningConfig }), 'team_burst')
    }
    if (holdResourcesForStun && repeatable && untilRecovery && !options?.conserveUltimate && best?.timeline.rotationBalance?.sustainable &&
      !best.timeline.events.some(({ actionId, isStunnedHit }) => isStunnedHit && (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)) {
      const ready = [...ultimates.values()].filter(({ option }) => option.action.ultCost > 0)
      const tried = new Set<number>()
      for (const { option } of ready) {
        if (tried.has(option.slot) || tried.size === 2) continue
        tried.add(option.slot)
        consider(simulatePolicy(policy, openingBranch, 'align', undefined, 0, option.slot), 'align')
      }
    }
    if (repeatable && members.length > 1 && members.length < 4 && !best?.timeline.rotationBalance?.sustainable) {
      // Keep a legal fallback when a required entry cannot repeat in the same multi-character sequence.
      const activeSlot = openingHud.activeSlot
      const fallbackSlot = usesStunWindow && !teamUsesStunWindow(members.filter(({ slot }) => slot === activeSlot))
        ? members.find((member) => teamUsesStunWindow([member]))?.slot ?? activeSlot : activeSlot
      const plan = 'linked_save_ultimate'
      consider(simulatePolicy(policy, openingBranch, plan, undefined, 0, undefined, { onlySlot: fallbackSlot }), plan)
    }
    if (standard && options?.fundedOpening && repeatable && members.length === 4 && !windowAlternative &&
        !(best && canRecommendRotation(best, true, team))) {
      const [closed] = retryRepeatableRotations(team, enemy, config, policy.id, {
        withoutStunWindow: true, holdResourcesForStun, allowComboResumes, openingHint: best?.timeline.snapshots.at(-1),
      })
      if (closed && canRecommendRotation(closed, true, team)) {
        results.push({ ...closed, strategy: { ...closed.strategy, id: `${closed.strategy.id}_funded_cycle` } })
        continue
      }
    }
    if (best) results.push(best)
  }
  const ranked = [...ordinary, ...results].filter((result) => withinSearchLimit(result) &&
    (allowComboResumes || !result.timeline.events.some(({ resumedComboFrom }) => resumedComboFrom)))
    .sort((a, b) => compareTeamPlans(a, b, team))
  if (!allowComboResumes) return ranked

  const distinct = new Set<string>()
  return ranked.filter(({ steps }) => {
    const key = steps.map(({ slot, actionId, startTick }) => `${slot}:${actionId}:${startTick}`).join('|')
    if (distinct.has(key)) return false
    distinct.add(key)
    return true
  }).slice(0, Math.max(ordinary.length, results.length))
}
