import { ACTIONS_BY_CHAR, ACTION_MAP, CATALYST_MAP, REACTOR_PIP_COST, canAutoScheduleAction } from './catalog'
import { computeTeamStats } from './stats'
import { estimateActionStunGain, getFirstStunRecoveryEndTick } from './stun'
import { clipTimelineToEnemyKill, getEnemyKillTick, getFiniteEnemyHp } from './enemyKill'
import { measureRotationResources, replayRotation, replenishRotation, resourceShortfall, rotationSettingsForObjective, teamUsesStunWindow } from './rotationModes'
import {
  ASHLEY_FINISHER_ID,
  ASHLEY_QUENCH_ACTION_ID,
  getAllowedForegroundActionsFromTimeline,
  getAshleyQuenchEndTick,
  getEffectiveDurationTicks,
  getHudStateAtTick,
  getPendingAshleyFinisherTick,
  normalizeRotationSteps,
  prepareInsertionTick,
  simulateTimeline,
} from './timeline'
import type { InsertableActionItem } from './timeline'
import { getForegroundReleaseTicks, toVisualRotationSteps, visualEndTickForBattleDuration, visualTickFromCalculation } from './timelineTiming'
import type { ActionDef, CursorHudState, EnemyDef, FormulaConfig, RotationObjective, RotationSearchDuration, RotationSearchPolicy, RotationStep, StrategySimulationResult, TeamMemberBuild, TeamStrategy, TimelineResult } from './types'

export const STUN_CYCLE_LIMIT_SEC = 180
const RESOURCE_ROUND_LIMIT_SEC = 60

export const ROTATION_SEARCH_POLICIES = [
  { id: 'damage', name: '综合输出轴', description: '比较连段、增益、切人和资源，优先提升整体输出。', breakWeight: 3, reactorWeight: 0.22, switchWeight: 0 },
  { id: 'break', name: '破韧爆发轴', description: '加快破韧，优先争取处决和晕眩期爆发。', breakWeight: 12, reactorWeight: 0.30, switchWeight: 0 },
  { id: 'swap', name: '奇袭速切轴', description: '在反应釜充足时比较奇袭、脱手动作和换人机会。', breakWeight: 5, reactorWeight: 0.44, switchWeight: 0.07 },
] as const

interface MoveOption extends InsertableActionItem {
  slot: number
  start: number
  score: number
  stunGain: number
  stunRemaining: number
  savesResource: boolean
  preparesTeam: boolean
}

interface SearchBranch {
  steps: RotationStep[]
  timeline: TimelineResult
}

interface TeamBuffAction {
  action: ActionDef
  buffIds: string[]
  setup?: { stateId: string; openerId: string; followUpId: string }
}

type SearchPlan = 'immediate' | 'prepare' | 'reserve' | 'rush' | 'delay' | 'recover' | 'save_ultimate'

function sharesPrefix(steps: readonly RotationStep[], prefix: readonly RotationStep[]): boolean {
  return prefix.every((step, index) => {
    const other = steps[index]
    return step.slot === other?.slot && step.startTick === other.startTick && step.actionId === other.actionId
  })
}

function spendsWeaponResource(action: ActionDef, hud: CursorHudState, slot: number): boolean {
  if (!action.weaponResources?.length) return false
  const values = { primary: hud.slotResource, secondary: hud.slotSecondaryResource, auxiliary: hud.slotAuxiliaryResource }
  const maxima = { primary: hud.slotResourceMax, secondary: hud.slotSecondaryResourceMax, auxiliary: hud.slotAuxiliaryResourceMax }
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

export interface RotationImprovementRequest {
  team: TeamMemberBuild[]
  enemy: EnemyDef
  formulaConfig: FormulaConfig
  objective: RotationObjective
  steps: RotationStep[]
  endTick: number
}

/** Try adding a cast without replacing the rest of the actual winning rotation. */
export function compareUltimateInsertions(
  team: TeamMemberBuild[], rotation: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
) {
  let best = rotation
  const energyLimited = new Map<number, StrategySimulationResult[]>()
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
  const replay = (trial: RotationStep[]) => replayRotation(team, trial, enemy, config,
    visualEndTickForBattleDuration(trial, config, end), settings)

  for (const { slot, characterId } of team) {
    const ultimates = (ACTIONS_BY_CHAR.get(characterId ?? '') ?? []).filter((action) => action.ultCost > 0 && canAutoScheduleAction(action))
    if (!ultimates.length) continue
    const starts = new Set([...boundaries].map((tick) => prepareInsertionTick(steps, config, slot, tick)))
    for (const startTick of starts) {
      for (const action of ultimates) {
        const inserted: RotationStep = { id: castId, slot, actionId: action.id, startTick, timeBasis: 'display' }
        let trial = normalizeRotationSteps([...steps, inserted], config, [castId])
        let timeline = replay(trial)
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
        const included = new Set(timeline.events.map(({ stepId }) => stepId))
        const recovery = rotation.stunCycleCompleted === undefined ? 0 : getFirstStunRecoveryEndTick(timeline.snapshots)
        const candidate: StrategySimulationResult = {
          ...rotation,
          steps: timeline.enemyKill?.tick != null ? trial.filter(({ id }) => included.has(id)) : trial,
          timeline,
          stunCycleCompleted: rotation.stunCycleCompleted === undefined ? undefined : recovery > 0 && recovery <= timeline.totalTicks,
          strategy: { ...rotation.strategy, targetDurationSec: timeline.totalSeconds },
        }
        if (!timeline.warnings.length && compareRotationResults(candidate, best) < 0) best = candidate
        const warnings = [...timeline.warnings, ...(timeline.rotationBalance?.repeatability?.warnings ?? [])]
        if (!warnings.length || warnings.some(({ message }) => !message.includes('绝技能量不足'))) continue
        if (timeline.dps <= rotation.timeline.dps && (timeline.enemyKill?.tick ?? Infinity) >= (rotation.timeline.enemyKill?.tick ?? Infinity)) continue
        const failedSlots = new Set(warnings.map(({ stepId }) => trial.find(({ id }) => id === stepId)?.slot))
        for (const failedSlot of failedSlots) {
          if (failedSlot === undefined) continue
          const shortlist = energyLimited.get(failedSlot) ?? []
          energyLimited.set(failedSlot, [...shortlist, { ...candidate, steps: trial }].sort((a, b) => {
            const byKill = (a.timeline.enemyKill?.tick ?? Infinity) - (b.timeline.enemyKill?.tick ?? Infinity)
            return byKill || b.timeline.dps - a.timeline.dps
          }).slice(0, 3))
        }
      }
    }
  }
  return { best, energyLimited }
}

export function findRotationImprovements({
  team, enemy, formulaConfig, objective, steps, endTick,
}: RotationImprovementRequest) {
  const duration = objective === 'kill' && getFiniteEnemyHp(enemy) === undefined ? 'repeatable' : objective
  const candidates = searchTeamRotations(team, enemy, formulaConfig, duration)
    .filter(({ timeline }) => timeline.events.length > 0 && !timeline.warnings.length)
  if (!steps.length) {
    if (candidates[0]) candidates[0] = compareUltimateInsertions(team, candidates[0], enemy, formulaConfig).best
    return { current: null, candidates }
  }

  const rotationSettings = rotationSettingsForObjective(duration)
  const timeline = replayRotation(team, steps, enemy, formulaConfig, endTick, rotationSettings)
  const recovery = getFirstStunRecoveryEndTick(timeline.snapshots)
  const current = {
    timeline,
    stunCycleCompleted: duration === 'repeatable' && teamUsesStunWindow(team)
      ? recovery > 0 && recovery <= timeline.totalTicks : undefined,
  } satisfies ComparableRotation
  const currentResult: StrategySimulationResult = {
    ...current, steps, rotationSettings, ruleHits: {},
    strategy: {
      id: 'current_ultimate', name: '当前轴 · 补入绝技', description: '沿用当前手法的动作顺序，比较绝技的收益。',
      archetype: 'custom', targetDurationSec: timeline.totalSeconds, rules: [],
    },
  }
  const tuned = compareUltimateInsertions(team, currentResult, enemy, formulaConfig).best
  if (tuned !== currentResult) candidates.push(tuned)
  candidates.sort(compareRotationResults)
  return {
    current,
    candidates: candidates.filter((candidate) => {
      if (compareRotationResults(candidate, current) >= 0) return false
      // Among legal but unrepeatable rounds, fewer resource failures alone do not justify losing DPS.
      return duration !== 'repeatable' || timeline.warnings.length > 0 ||
        candidate.timeline.rotationBalance?.sustainable || candidate.timeline.dps >= timeline.dps
    }),
  }
}

/** Search every member's currently legal actions against the same engine used by the manual axis. */
export function searchTeamRotations(
  team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig,
  duration: RotationSearchDuration, compact = false, preferredPolicy?: RotationSearchPolicy,
  warehouse?: { extraChainSlot?: number; conserveUltimate?: boolean; screenOnly?: boolean },
): StrategySimulationResult[] {
  const extraChainSlot = warehouse?.extraChainSlot
  const members = team.filter((member) => member.characterId && ACTIONS_BY_CHAR.has(member.characterId))
  if (!members.length) return []

  const killHp = duration === 'kill' ? getFiniteEnemyHp(enemy) : undefined
  const repeatable = duration === 'repeatable' || (duration === 'kill' && killHp === undefined)
  const compareExecution = repeatable || killHp !== undefined
  const usesStunWindow = teamUsesStunWindow(members)
  const resourceRound = repeatable && !usesStunWindow
  const untilRecovery = (repeatable && usesStunWindow) || duration === 'stun_cycle'
  const seconds = untilRecovery || killHp !== undefined ? STUN_CYCLE_LIMIT_SEC
    : typeof duration === 'number' && Number.isFinite(duration) ? Math.max(5, Math.min(180, duration)) : RESOURCE_ROUND_LIMIT_SEC
  const limit = Math.round(seconds * 10)
  const ashleySlot = members.find((member) => member.characterId === '1501')?.slot
  const finisherDuration = getEffectiveDurationTicks(ACTION_MAP.get(ASHLEY_FINISHER_ID)!, config)
  const teamStats = computeTeamStats(team, enemy)
  const { members: computedMembers, distinctElements } = teamStats
  const simulate = (steps: RotationStep[], end = 0, previewResources = false) =>
    simulateTimeline(team, steps, enemy, config, end, previewResources, { teamStats })
  const opening = simulate([])
  const blockingCatalystSlots = new Set(members.filter((member) =>
    (member.catalystIds ?? []).some((id) => {
      const cat = CATALYST_MAP.get(id)
      return cat?.effects.blockStunAndResonance && (cat.element === '通用' || distinctElements.includes(cat.element))
    })).map(({ slot }) => slot))
  const stunGain = (action: InsertableActionItem['action'], slot: number) =>
    estimateActionStunGain(action, computedMembers.get(slot)?.stats.stunGainRate ?? 0, enemy)
  const actionDamage = new Map<string, number>()
  const buildsSecondaryResource = new Set<string>()
  const followUpDamage = new Map<string, number>()
  const modeFollowUpDamage = new Map<number, number>()
  const teamBuffActions = new Map<number, TeamBuffAction[]>()
  const openingBuffs = new Map(opening.buffSpans.map((buff) => [`${buff.sourceSlot}:${buff.id}`, buff.endTick]))
  let typicalDps = 1
  for (const member of members) {
    const actions = ACTIONS_BY_CHAR.get(member.characterId!) ?? []
    const support: TeamBuffAction[] = []
    for (const action of actions) {
      if (!canAutoScheduleAction(action)) continue
      const sample = simulate([{ id: 'preview', slot: member.slot, actionId: action.id, startTick: 0 }], 0, true)
      const key = `${member.slot}:${action.id}`
      actionDamage.set(key, sample.totalDamage)
      const buffIds = sample.buffSpans.filter((buff) => buff.targetSlot === 'team' && buff.sourceSlot === member.slot &&
        buff.endTick > (openingBuffs.get(`${buff.sourceSlot}:${buff.id}`) ?? 0)).map((buff) => buff.id)
      if (buffIds.length) {
        support.push({ action, buffIds })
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
    if (member.characterId === '1007') {
      support.push({
        action: ACTION_MAP.get('1007_10072002_ChargeAttack')!,
        buffIds: ['argos_weak_point_team'],
        setup: {
          stateId: 'argos_weak_point',
          openerId: '1007_10074001_SelfSkill',
          followUpId: '1007_10072001_ChargeAttack',
        },
      })
    }
    if (support.length) teamBuffActions.set(member.slot, support)
  }

  const makeStep = (length: number, slot: number, actionId: string, startTick: number): RotationStep =>
    ({ id: `search_${length + 1}`, slot, actionId, startTick })

  function extend(branch: SearchBranch, step: RotationStep): SearchBranch | undefined {
    const action = ACTION_MAP.get(step.actionId)
    if (!action || !canAutoScheduleAction(action)) return
    const steps = [...branch.steps, step]
    const timeline = simulate(steps)
    const event = timeline.events.find(({ stepId }) => stepId === step.id)
    if (!event || event.warnings.length) return
    return { steps, timeline }
  }

  function simulatePolicy(
    policy: typeof ROTATION_SEARCH_POLICIES[number],
    initial: SearchBranch,
    plan: SearchPlan = 'immediate',
    visit?: (branch: SearchBranch, options: MoveOption[], horizon: number) => void | false,
    earliestNextTick = 0,
  ): StrategySimulationResult | undefined {
    const steps = [...initial.steps]
    let timeline = initial.timeline
    let wait = 0
    let firstSpendTick = initial.timeline.events.find(({ actionId, ammoSpent }) => spendsRoundResource(ACTION_MAP.get(actionId), ammoSpent))?.startTick
    let firstBreakOpportunity: number | undefined
    const wantsSetup = plan === 'prepare' || plan === 'reserve' || plan === 'delay'
    const recoveryBoundary = () => untilRecovery && timeline.stunCount
      ? getFirstStunRecoveryEndTick(timeline.snapshots)
      : 0
    let recoveryEnd = recoveryBoundary()
    while (wait < limit && steps.length < limit) {
      if (killHp !== undefined && getEnemyKillTick(timeline, killHp) !== undefined) break
      const horizon = Math.min(recoveryEnd || limit, limit)
      const last = timeline.events.at(-1)
      const previous = last && ACTION_MAP.get(last.actionId)
      if ((last?.startTick ?? 0) + wait >= horizon) break
      const restoring = resourceRound && plan === 'recover' && firstSpendTick !== undefined
      const expiry = ashleySlot === undefined ? undefined : getPendingAshleyFinisherTick(timeline.events, ashleySlot)
      const finishAt = expiry === undefined ? undefined : Math.min(expiry, horizon - finisherDuration)
      const moves: MoveOption[] = []
      const probes: MoveOption[] = []
      for (const member of members) {
        if (expiry !== undefined && member.slot !== ashleySlot) continue
        const switches = Boolean(last && last.slot !== member.slot)
        const release = switches && last
          ? last.startTick + getForegroundReleaseTicks(previous, last.durationTicks)
          : last?.endTick ?? 0
        const requested = Math.max(release + wait, earliestNextTick)
        const target = finishAt !== undefined && release <= finishAt ? Math.min(requested, finishAt) : requested
        const earliest = prepareInsertionTick(steps, config, member.slot, target)
        const earliestHud = getHudStateAtTick(timeline, earliest)!
        const starts = [earliest]
        const scheduledStun = earliestHud.enemyStunStartTick
        if ((wantsSetup || (compareExecution && visit)) && finishAt === undefined && scheduledStun > earliest && scheduledStun < horizon) {
          starts.push(prepareInsertionTick(steps, config, member.slot, scheduledStun))
        }
        for (const start of starts) {
          const hud = start === earliest ? earliestHud : getHudStateAtTick(timeline, start)!
          const stunBlocked = hud.activeBuffs.some((buff) => buff.sourceSlot === member.slot && buff.id.startsWith('catalyst_') &&
            CATALYST_MAP.get(buff.id.slice('catalyst_'.length))?.effects.blockStunAndResonance)
          const upcomingBuffs = plan === 'immediate' ? [] : (teamBuffActions.get(member.slot) ?? []).filter(({ buffIds }) =>
            buffIds.some((id) => !timeline.buffSpans.some((buff) => buff.sourceSlot === member.slot &&
              buff.id === id && buff.endTick >= Math.min(horizon, start + 50))))
          for (const item of getAllowedForegroundActionsFromTimeline(team, timeline, enemy, config, member.slot, start)) {
            const action = item.action
            const actionHorizon = compareExecution && action.skillType === 'Execution' && recoveryEnd
              ? Math.min(limit, horizon + item.durationTicks) : horizon
            if (!item.allowed || !canAutoScheduleAction(action) || start + item.durationTicks > actionHorizon) continue
            if (!wantsSetup && start !== earliest && action.skillType !== 'Execution') continue
            if (warehouse?.conserveUltimate && action.ultCost > 0) continue
            if (action.id === ASHLEY_QUENCH_ACTION_ID && start + item.durationTicks + finisherDuration >= horizon) continue
            if (finishAt !== undefined) {
              const isFinisher = action.id === ASHLEY_FINISHER_ID
              if (isFinisher ? start !== finishAt : start + item.durationTicks > finishAt || start >= finishAt) continue
            }
            const direct = actionDamage.get(`${member.slot}:${action.id}`) ?? 0
            const startsStunBlock = action.skillType === 'ChainSkill' && blockingCatalystSlots.has(member.slot)
            const gain = hud.enemyStunned || stunBlocked || startsStunBlock ? 0 : stunGain(action, member.slot)
            const breakValue = resourceRound ? 0 : policy.breakWeight * gain / Math.max(1, enemy.maxStun)
            const reactorValue = policy.reactorWeight * Math.min(hud.reactorMax - hud.reactorEnergy, action.reactorGain) / REACTOR_PIP_COST
            const executeValue = action.skillType === 'Execution' ? 1.5 : 0
            const continuation = Math.min(typicalDps, followUpDamage.get(`${member.slot}:${action.skillId}`) ?? 0) * 0.12
            const resourceGain = buildsSecondaryResource.has(`${member.slot}:${action.id}`) ? 0.08 : 0
            const entersMode = action.ashleyMode === 'normal' && action.ultCost > 0 &&
              action.weaponResources?.some((change) => change.track === 'primary' && (change.set ?? 0) > 0)
            const modeChange = entersMode ? Math.min(typicalDps * 2, modeFollowUpDamage.get(member.slot) ?? 0) : 0
            const swapValue = switches && (action.reactorCost > 0 || release < (last?.endTick ?? 0)) ? policy.switchWeight : 0
            const durationSec = (start + item.durationTicks - (last?.startTick ?? 0)) / 10
            // Admit hybrids and their legal setup even when their immediate damage alone ranks lower.
            const setup = upcomingBuffs.find((support) => isBuffStarter(action, support, hud, member.slot))
            const setupValue = setup ? typicalDps * 0.15 * Math.min(5, (horizon - start - item.durationTicks) / 10) : 0
            const extra = continuation + modeChange + setupValue + typicalDps *
              (breakValue + reactorValue + executeValue + resourceGain + swapValue)
            const score = (direct * (hud.enemyStunned ? hud.enemyVulnerabilityPct / 100 : 1) + extra) / (0.3 + durationSec)
            const spendsResource = wantsSetup && !resourceRound && !hud.enemyStunned && (
              action.ultCost > 0 ||
              (action.reactorCost > 0 && hud.reactorEnergy - action.reactorCost + action.reactorGain < REACTOR_PIP_COST - 0.2) ||
              spendsWeaponResource(action, hud, member.slot)
            )
            const candidates = !wantsSetup && start !== earliest ? probes : moves
            candidates.push({ ...item, slot: member.slot, start, score, stunGain: gain,
              stunRemaining: hud.enemyMaxStun - hud.enemyStun,
              preparesTeam: Boolean(setup) || resourceGain > 0 ||
                (action.ultGain > 0 && hud.slotUlt[member.slot] + action.ultGain >= hud.slotUltMax[member.slot] &&
                  hud.slotUlt[member.slot] < hud.slotUltMax[member.slot]),
              savesResource: !spendsResource || (plan === 'prepare' && Boolean(setup)) })
          }
        }
      }

      if (visit?.({ steps, timeline }, probes.length ? [...moves, ...probes] : moves, horizon) === false) break
      // Estimate whether ordinary attacks can reach the next window before the search horizon.
      // This gate only builds alternative rotations. Completed, replayed rotations still compete on actual damage.
      const canSave = wantsSetup && !resourceRound && moves.some((option) => {
        if (!option.savesResource || option.stunGain <= 0) return false
        const readyIn = (option.start + option.durationTicks - (last?.startTick ?? 0)) *
          Math.max(1, option.stunRemaining / option.stunGain)
        return readyIn < horizon - (last?.startTick ?? 0) && (plan !== 'prepare' || readyIn <= 50)
      })
      const beforeBreak = !timeline.stunCount && !recoveryEnd
      const canBreak = (option: MoveOption) => option.stunGain > 0 && option.stunGain >= option.stunRemaining
      if (plan === 'delay' && beforeBreak && moves.some(canBreak)) firstBreakOpportunity ??= last?.endTick ?? 0
      const setupBeforeBreak = plan === 'delay' && beforeBreak && firstBreakOpportunity !== undefined
        ? moves.filter((option) => option.start < firstBreakOpportunity! + 40 && option.preparesTeam && !canBreak(option))
        : []
      const rush = plan === 'rush' && beforeBreak
      const rank = (option: MoveOption) => {
        if (rush) {
          const ticks = Math.max(1, option.start + option.durationTicks - (last?.endTick ?? 0))
          return (canBreak(option) ? 2 : 0) + option.stunGain / Math.max(1, enemy.maxStun) * 10 / ticks
        }
        if (restoring) return (option.action.ultGain - option.action.ultCost) / Math.max(1, option.durationTicks) +
          (option.preparesTeam ? 0.5 : 0) - (spendsRoundResource(option.action) ? 4 : 0)
        return option.score
      }
      const available = plan === 'save_ultimate' ? moves.filter(({ action }) => action.ultCost === 0)
        : setupBeforeBreak.length ? setupBeforeBreak
        : rush || !canSave || (plan === 'delay' && firstBreakOpportunity !== undefined) ? moves
          : moves.filter(({ savesResource }) => savesResource)
      const ranked = available.sort((a, b) => rank(b) - rank(a) || b.score - a.score).slice(0, compact ? 2 : 4)
      if (killHp !== undefined) {
        const remaining = killHp - timeline.totalDamage
        const lethal = moves.filter(({ action, slot }) => (actionDamage.get(`${slot}:${action.id}`) ?? 0) >= remaining)
          .sort((a, b) => a.start - b.start || b.score - a.score)[0]
        if (lethal && !ranked.includes(lethal)) ranked.splice(compact ? 1 : 3, 1, lethal)
      }
      let best: { step: RotationStep; result: typeof timeline; score: number; goal: number } | undefined
      for (const option of ranked) {
        const step = makeStep(steps.length, option.slot, option.action.id, option.start)
        const result = simulate([...steps, step])
        const event = result.events.at(-1)
        if (!event || event.warnings.length) continue
        const elapsed = (event.endTick - (last?.startTick ?? 0)) / 10 + 0.3
        const vulnerability = getHudStateAtTick(timeline, event.startTick)?.enemyVulnerabilityPct ?? 100
        const preview = (actionDamage.get(`${step.slot}:${step.actionId}`) ?? 0) * (event.isStunnedHit ? vulnerability / 100 : 1)
        const score = option.score + (event.damage - preview) / elapsed
        const killTick = killHp === undefined ? undefined : getEnemyKillTick(result, killHp)
        const breakTick = rush && result.stunCount
          ? result.snapshots.find((hud) => hud.enemyStunned)?.enemyStunStartTick
          : undefined
        const shortfall = restoring ? measureRotationResources(team, result).reduce((sum, resource) =>
          sum + resourceShortfall(resource) / Math.max(1, resource.start), 0) : undefined
        const goal = killTick ?? breakTick ?? shortfall ?? Number.MAX_SAFE_INTEGER
        const better = rush && goal === Number.MAX_SAFE_INTEGER ? rank(option) * typicalDps + score * 0.01 : score
        if (!best || goal < best.goal || (goal === best.goal && better > best.score)) best = { step, result, score: better, goal }
      }
      if (!best) {
        wait += 5
        if ((last?.endTick ?? 0) + wait >= horizon) break
        continue
      }
      let filler: RotationStep | undefined
      // Keep a timed burst at its planned tick, and test legal filler in the preceding idle time.
      if (best.step.startTick - (last?.endTick ?? 0) >= 5 && !rush && !restoring) {
        const { step: nextStep, result: nextResult } = best
        const planned = nextResult.events.find(({ stepId }) => stepId === nextStep.id)!
        const gapOptions = moves.filter(({ action, start, durationTicks, slot }) => {
          if (action.ultCost !== 0 || action.reactorCost !== 0 || start >= nextStep.startTick) return false
          const available = nextStep.startTick - start
          return (slot === nextStep.slot ? durationTicks : getForegroundReleaseTicks(action, durationTicks, available)) <= available
        }).sort((a, b) => b.score - a.score).slice(0, 3)
        for (const option of gapOptions) {
          const step = makeStep(steps.length, option.slot, option.action.id, option.start)
          const follow = makeStep(steps.length + 1, nextStep.slot, nextStep.actionId, nextStep.startTick)
          const replay = simulate([...steps, step, follow])
          const hit = replay.events.find(({ stepId }) => stepId === follow.id)
          if (!hit || replay.warnings.length || (planned.isStunnedHit && !hit.isStunnedHit) ||
            (untilRecovery && replay.stunCount > 1) || replay.totalDamage <= nextResult.totalDamage ||
            (repeatable && hasLargerResourceDeficit(nextResult, replay))) continue
          filler = step
          best = { ...best, step: follow, result: replay }
          break
        }
      }
      if (filler) steps.push(filler)
      steps.push(best.step)
      timeline = best.result
      wait = 0
      earliestNextTick = 0
      recoveryEnd = recoveryBoundary()
      if (resourceRound && !(extraChainSlot !== undefined && visit)) {
        const event = timeline.events.at(-1)!
        if (spendsRoundResource(ACTION_MAP.get(event.actionId), event.ammoSpent)) firstSpendTick ??= event.startTick
        const completedPass = firstSpendTick !== undefined ? timeline.totalTicks >= Math.max(80, firstSpendTick + 20)
          : timeline.totalTicks >= 200
        if (completedPass && measureRotationResources(team, timeline).every((item) => !resourceShortfall(item))) break
        if (plan !== 'recover' && firstSpendTick !== undefined && timeline.totalTicks >= Math.max(100, firstSpendTick + 80)) break
      }
      if (timeline.totalTicks >= Math.min(recoveryEnd || limit, limit)) break
    }

    if (!steps.length) return
    const end = Math.min(recoveryEnd || (resourceRound ? timeline.totalTicks : limit), limit)
    const completed = recoveryEnd > 0 && recoveryEnd <= limit
    const strategy: TeamStrategy = {
      id: `search_${policy.id}`, name: policy.name, description: policy.description,
      archetype: 'custom', targetDurationSec: end / 10, rules: [],
    }
    return {
      strategy, steps, timeline: timeline.totalTicks === end ? timeline : simulate(steps, end), ruleHits: {},
      stunCycleCompleted: untilRecovery ? completed : undefined,
    }
  }

  function spendsRoundResource(action?: ActionDef, ammoSpent = 0): boolean {
    return (action?.ultCost ?? 0) > 0 || ammoSpent > 0 ||
      Boolean(action?.weaponResources?.some(({ delta, set }) => (delta ?? 0) < 0 || set === 0))
  }

  function hasLargerResourceDeficit(current: TimelineResult, trial: TimelineResult): boolean {
    const baseline = measureRotationResources(team, current)
    return measureRotationResources(team, trial).some((resource, index) =>
      resourceShortfall(resource) > resourceShortfall(baseline[index]) + 0.05)
  }

  function projectResult(result: StrategySimulationResult): StrategySimulationResult {
    let steps = toVisualRotationSteps(result.steps, config)
    const projected = simulate(steps)
    if (killHp !== undefined) {
      const included = new Set(projected.events.filter((event) => event.startTick <= limit).map(({ stepId }) => stepId))
      steps = steps.filter(({ id }) => included.has(id))
      const uncut = simulate(steps, visualEndTickForBattleDuration(steps, config, limit))
      const timeline = clipTimelineToEnemyKill(uncut, killHp)
      const participants = new Set(timeline.events.map(({ stepId }) => stepId))
      return { ...result, timeline, steps: steps.filter(({ id }) => participants.has(id)),
        rotationSettings: { mode: 'single', stopAtKill: true },
        strategy: { ...result.strategy, targetDurationSec: timeline.totalSeconds } }
    }
    const recoveryEnd = untilRecovery ? getFirstStunRecoveryEndTick(projected.snapshots) : 0
    const end = Math.min(recoveryEnd || (resourceRound ? projected.totalTicks : limit), limit)
    const included = new Set(projected.events.filter((event) => event.endTick <= end).map(({ stepId }) => stepId))
    steps = steps.filter(({ id }) => included.has(id))
    const endTick = visualEndTickForBattleDuration(steps, config, end)
    if (repeatable) {
      const rotationSettings = rotationSettingsForObjective('repeatable')
      const completed = replenishRotation(team, steps, enemy, config, endTick, rotationSettings)
      const recovery = untilRecovery ? getFirstStunRecoveryEndTick(completed.timeline.snapshots) : 0
      return { ...result, ...completed, rotationSettings,
        strategy: { ...result.strategy, targetDurationSec: completed.timeline.totalSeconds },
        stunCycleCompleted: untilRecovery ? recovery > 0 && recovery <= completed.timeline.totalTicks : undefined }
    }
    const timeline = simulate(steps, endTick)
    return {
      ...result, steps, timeline, strategy: { ...result.strategy, targetDurationSec: end / 10 },
      stunCycleCompleted: untilRecovery ? recoveryEnd > 0 && recoveryEnd <= limit : undefined,
    }
  }

  type SetupBranch = { branch: SearchBranch; coverage: number; hasSetup: boolean }
  const knownBuffs = new Set([...teamBuffActions].flatMap(([slot, actions]) =>
    actions.flatMap(({ buffIds }) => buffIds.map((id) => `${slot}:${id}`))))

  function collectSetups(
    prefix: SearchBranch, options: MoveOption[], horizon: number,
    openings: Map<string, SetupBranch>, overlaps: Map<string, SetupBranch>,
  ) {
    const currentBuffs = knownBuffs.size > 1 ? prefix.timeline.buffSpans.filter((buff) =>
      buff.endTick > (prefix.timeline.events.at(-1)?.startTick ?? 0) &&
      knownBuffs.has(`${buff.sourceSlot}:${buff.id}`)) : []
    for (const [slot, support] of teamBuffActions) {
      const available = options.filter((option) => option.slot === slot)
      for (const { action, buffIds, setup } of support) {
        const missingBuffIds = buffIds.filter((id) => {
          const key = `${slot}:${id}`
          return !openings.has(key) || (!overlaps.has(key) && currentBuffs.some((buff) =>
            buff.sourceSlot !== slot || buff.id !== id))
        })
        if (!missingBuffIds.length) continue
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
        const followUpIds = needsSetup ? [setup.followUpId, action.id] : starter === direct ? [] : [action.id]
        for (const actionId of followUpIds) {
          const start = prepareInsertionTick(branch.steps, config, slot, branch.timeline.events.at(-1)!.endTick)
          const follow: InsertableActionItem | undefined = getAllowedForegroundActionsFromTimeline(team, branch.timeline, enemy, config, slot, start)
            .find((item) => item.action.id === actionId)
          branch = follow?.allowed && start + follow.durationTicks <= horizon
            ? extend(branch, makeStep(branch.steps.length, slot, actionId, start))
            : undefined
          if (!branch) break
        }
        if (!branch) continue
        for (const id of missingBuffIds) {
          const priorEnd = prefix.timeline.buffSpans.reduce((end, span) =>
            span.id === id && span.sourceSlot === slot ? Math.max(end, span.endTick) : end, 0)
          const buff = branch.timeline.buffSpans.find((span) => span.id === id && span.sourceSlot === slot && span.endTick > priorEnd)
          if (!buff) continue
          const coverage = Math.min(horizon, buff.endTick) - Math.max(priorEnd, branch.timeline.totalTicks, buff.startTick)
          const key = `${slot}:${id}`
          if (coverage > 0 && !openings.has(key)) openings.set(key, { branch, coverage, hasSetup: Boolean(setup) })
          if (overlaps.has(key)) continue
          const overlap = currentBuffs.reduce((best, prior) => prior.sourceSlot === slot && prior.id === id ? best :
            Math.max(best, Math.min(horizon, buff.endTick, prior.endTick) -
              Math.max(branch.timeline.totalTicks, buff.startTick, prior.startTick)), 0)
          if (overlap > 0) overlaps.set(key, { branch, coverage: overlap, hasSetup: Boolean(setup) })
        }
      }
    }
  }

  const results: StrategySimulationResult[] = []
  const preferred = ROTATION_SEARCH_POLICIES.find(({ id }) => id === preferredPolicy)
  const policies = preferred ? [preferred] : compact ? ROTATION_SEARCH_POLICIES.slice(0, 1) : ROTATION_SEARCH_POLICIES
  for (const policy of policies) {
    const branches = new Map<string, SetupBranch>()
    const overlaps = new Map<string, SetupBranch>()
    const openingBranch = { steps: [], timeline: opening }
    if (warehouse?.screenOnly) {
      const trial = simulatePolicy(policy, openingBranch, resourceRound ? 'recover' : 'rush')
      if (trial) results.push(projectResult(trial))
      continue
    }
    type ActionTrial = { prefix: SearchBranch; option: MoveOption; plan: SearchPlan }
    const executions = new Map<string, ActionTrial & { position: number }>()
    const ultimates = new Map<string, ActionTrial>()
    function collectActionTrials(prefix: SearchBranch, options: MoveOption[], plan: SearchPlan = 'immediate') {
      if (repeatable) {
        for (const option of options) {
          if (option.action.ultCost <= 0) continue
          const late = `${option.slot}:late`
          const burst = `${option.slot}:burst`
          const latest = (ultimates.get(late)?.option.start ?? -1) < option.start
          const bestBurst = (ultimates.get(burst)?.option.score ?? -Infinity) < option.score &&
            getHudStateAtTick(prefix.timeline, option.start)?.enemyStunned
          if (!latest && !bestBurst) continue
          const trial = { prefix: { steps: [...prefix.steps], timeline: prefix.timeline }, option, plan }
          if (latest) ultimates.set(late, trial)
          if (bestBurst) ultimates.set(burst, trial)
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
    let bestUnprojected: RotationStep[] = []
    let bestPlan: SearchPlan = 'immediate'
    const considered = new Set<string>()
    const consider = (result?: StrategySimulationResult, plan: SearchPlan = 'immediate') => {
      if (!result) return
      const key = result.steps.map(({ slot, actionId, startTick }) => `${slot}:${actionId}:${startTick}`).join('|')
      if (considered.has(key)) return
      considered.add(key)
      const projected = projectResult(result)
      if (!best || compareRotationResults(projected, best) < 0) {
        best = projected
        bestUnprojected = result.steps
        bestPlan = plan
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
        if (usedSlots.has(slot)) continue
        const burst = ultimates.get(`${slot}:burst`)
        const late = ultimates.get(`${slot}:late`)
        if (burst) replayUltimate(burst)
        if (late && late !== burst) replayUltimate(late)
      }
    }
    function replayUltimate({ prefix, option, plan }: ActionTrial) {
      const step = makeStep(prefix.steps.length, option.slot, option.action.id, option.start)
      const branch = extend(prefix, step)
      if (branch) consider(simulatePolicy(policy, branch, plan), plan)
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
      const plan = resourceRound ? 'recover' : 'immediate'
      if (chainPrefix) consider(simulatePolicy(policy, chainPrefix, plan,
        (prefix, options) => collectActionTrials(prefix, options, plan)), plan)
      compareUltimates()
      compareExecutors()
      if (best) results.push(best)
      continue
    }
    const base = simulatePolicy(policy, openingBranch, 'immediate', (prefix, options, horizon) => {
      collectSetups(prefix, options, horizon, branches, overlaps)
      collectActionTrials(prefix, options)
    })
    const ranked = [...branches.values()].sort((a, b) => b.coverage - a.coverage)
      .filter(({ branch }) => !base || !sharesPrefix(base.steps, branch.steps))
    const uniqueBranches = [...new Set(ranked.filter(({ hasSetup }) => !hasSetup).map(({ branch }) => branch))]
    const candidates = new Set(uniqueBranches.slice(0, compact ? 2 : 3))
    // Give a state-dependent setup a full replay even if direct buffs cover more of the horizon.
    const setupCandidate = ranked.find(({ hasSetup }) => hasSetup)
    if (setupCandidate) candidates.add(setupCandidate.branch)
    consider(base)
    const plans: SearchPlan[] = resourceRound ? ['recover']
      : usesStunWindow && (repeatable || killHp !== undefined) ? ['rush', 'delay', ...(compact ? [] : ['reserve' as const])]
      : base?.timeline.stunCount ? (compact ? ['reserve'] : ['prepare', 'reserve'])
      : teamBuffActions.size > 1 ? ['prepare'] : []
    for (const plan of plans) {
      consider(simulatePolicy(policy, openingBranch, plan, (prefix, options) => collectActionTrials(prefix, options, plan)), plan)
    }
    const firstSetup = candidates.values().next().value
    for (const branch of candidates) {
      consider(simulatePolicy(policy, branch, 'immediate', (prefix, options, horizon) => {
        if (branch === firstSetup && knownBuffs.size > 1) collectSetups(prefix, options, horizon, branches, overlaps)
        collectActionTrials(prefix, options)
      }))
    }
    const combined = [...overlaps.values()].sort((a, b) => b.coverage - a.coverage).find(({ branch }) =>
      !sharesPrefix(bestUnprojected, branch.steps))
    if (combined) consider(simulatePolicy(policy, combined.branch, 'immediate',
      (prefix, options) => collectActionTrials(prefix, options)))
    const balance = best?.timeline.rotationBalance
    if (repeatable && !balance?.sustainable && balance?.repeatability?.warnings.some(
      ({ message }) => message.includes('绝技能量不足'),
    )) consider(simulatePolicy(policy, openingBranch, 'save_ultimate',
      (prefix, options) => collectActionTrials(prefix, options, 'save_ultimate')), 'save_ultimate')
    compareUltimates()
    compareExecutors()
    if (best) results.push(best)
  }
  return results.sort(compareRotationResults)
}
