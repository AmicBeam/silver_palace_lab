import { ACTIONS_BY_CHAR, ACTION_MAP, CATALYST_MAP, REACTOR_PIP_COST } from './catalog'
import { computeTeamStats } from './stats'
import { estimateActionStunGain, getFirstStunRecoveryEndTick } from './stun'
import { clipTimelineToEnemyKill, getEnemyKillTick, getFiniteEnemyHp } from './enemyKill'
import {
  ASHLEY_FINISHER_ID,
  ASHLEY_QUENCH_ACTION_ID,
  getAllowedForegroundActionsFromTimeline,
  getEffectiveDurationTicks,
  getHudStateAtTick,
  getPendingAshleyFinisherTick,
  prepareInsertionTick,
  simulateTimeline,
} from './timeline'
import type { InsertableActionItem } from './timeline'
import { getForegroundReleaseTicks, toVisualRotationSteps, visualEndTickForBattleDuration } from './timelineTiming'
import type { ActionDef, CursorHudState, EnemyDef, FormulaConfig, RotationSearchDuration, RotationSearchPolicy, RotationStep, StrategySimulationResult, TeamMemberBuild, TeamStrategy, TimelineResult } from './types'

export const STUN_CYCLE_LIMIT_SEC = 180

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

type SearchPlan = 'immediate' | 'prepare' | 'reserve'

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

function canSchedule(action: ActionDef): boolean {
  // Reactive counters require an enemy attack, which this rotation search does not schedule.
  return action.skillType !== 'Parry' && !action.inputKey.startsWith('Shift')
}

export function compareRotationResults(a: StrategySimulationResult, b: StrategySimulationResult): number {
  const aKill = a.timeline.enemyKill
  const bKill = b.timeline.enemyKill
  if (aKill && bKill) {
    const byTime = (aKill.tick ?? Number.MAX_SAFE_INTEGER) - (bKill.tick ?? Number.MAX_SAFE_INTEGER)
    if (byTime) return byTime
  }
  return Number(b.stunCycleCompleted ?? false) - Number(a.stunCycleCompleted ?? false) || b.timeline.dps - a.timeline.dps
}

/** Search every member's currently legal actions against the same engine used by the manual axis. */
export function searchTeamRotations(
  team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig,
  duration: RotationSearchDuration, compact = false, preferredPolicy?: RotationSearchPolicy,
  warehouse?: { extraChainSlot?: number; conserveUltimate?: boolean },
): StrategySimulationResult[] {
  const extraChainSlot = warehouse?.extraChainSlot
  const members = team.filter((member) => member.characterId && ACTIONS_BY_CHAR.has(member.characterId))
  if (!members.length) return []

  const killHp = duration === 'kill' ? getFiniteEnemyHp(enemy) : undefined
  const untilRecovery = duration === 'stun_cycle' || (duration === 'kill' && killHp === undefined)
  const seconds = untilRecovery || killHp !== undefined ? STUN_CYCLE_LIMIT_SEC
    : typeof duration === 'number' && Number.isFinite(duration) ? Math.max(5, Math.min(180, duration)) : 60
  const limit = Math.round(seconds * 10)
  const ashleySlot = members.find((member) => member.characterId === '1501')?.slot
  const finisherDuration = getEffectiveDurationTicks(ACTION_MAP.get(ASHLEY_FINISHER_ID)!, config)
  const opening = simulateTimeline(team, [], enemy, config)
  const { members: computedMembers, distinctElements } = computeTeamStats(team, enemy)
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
      if (action.skillType === 'Parry') continue
      const sample = simulateTimeline(team, [{ id: 'preview', slot: member.slot, actionId: action.id, startTick: 0 }], enemy, config, 0, true)
      const key = `${member.slot}:${action.id}`
      actionDamage.set(key, sample.totalDamage)
      const buffIds = sample.buffSpans.filter((buff) => buff.targetSlot === 'team' && buff.sourceSlot === member.slot &&
        buff.endTick > (openingBuffs.get(`${buff.sourceSlot}:${buff.id}`) ?? 0)).map((buff) => buff.id)
      if (canSchedule(action) && buffIds.length) {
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
    const steps = [...branch.steps, step]
    const timeline = simulateTimeline(team, steps, enemy, config)
    const event = timeline.events.find(({ stepId }) => stepId === step.id)
    if (!event || event.warnings.length) return
    return { steps, timeline }
  }

  function simulatePolicy(
    policy: typeof ROTATION_SEARCH_POLICIES[number],
    initial: SearchBranch,
    plan: SearchPlan = 'immediate',
    visit?: (branch: SearchBranch, options: MoveOption[], horizon: number) => void | false,
  ): StrategySimulationResult | undefined {
    const steps = [...initial.steps]
    let timeline = initial.timeline
    let wait = 0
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
      const expiry = ashleySlot === undefined ? undefined : getPendingAshleyFinisherTick(timeline.events, ashleySlot)
      const finishAt = expiry === undefined ? undefined : Math.min(expiry, horizon - finisherDuration)
      const options: MoveOption[] = []
      for (const member of members) {
        if (expiry !== undefined && member.slot !== ashleySlot) continue
        const switches = Boolean(last && last.slot !== member.slot)
        const release = switches && last
          ? last.startTick + getForegroundReleaseTicks(previous, last.durationTicks)
          : last?.endTick ?? 0
        const target = finishAt !== undefined && release <= finishAt ? Math.min(release + wait, finishAt) : release + wait
        const earliest = prepareInsertionTick(steps, config, member.slot, target)
        const earliestHud = getHudStateAtTick(timeline, earliest)!
        const starts = [earliest]
        const scheduledStun = earliestHud.enemyStunStartTick
        if (plan !== 'immediate' && finishAt === undefined && scheduledStun > earliest && scheduledStun < horizon) {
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
            if (!item.allowed || !canSchedule(action) || start + item.durationTicks > horizon) continue
            if (warehouse?.conserveUltimate && action.ultCost > 0) continue
            if (action.id === ASHLEY_QUENCH_ACTION_ID && start + item.durationTicks + finisherDuration >= horizon) continue
            if (finishAt !== undefined) {
              const isFinisher = action.id === ASHLEY_FINISHER_ID
              if (isFinisher ? start !== finishAt : start + item.durationTicks > finishAt || start >= finishAt) continue
            }
            const direct = actionDamage.get(`${member.slot}:${action.id}`) ?? 0
            const startsStunBlock = action.skillType === 'ChainSkill' && blockingCatalystSlots.has(member.slot)
            const gain = hud.enemyStunned || stunBlocked || startsStunBlock ? 0 : stunGain(action, member.slot)
            const breakValue = policy.breakWeight * gain / Math.max(1, enemy.maxStun)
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
            const spendsResource = plan !== 'immediate' && !hud.enemyStunned && (
              action.ultCost > 0 ||
              (action.reactorCost > 0 && hud.reactorEnergy - action.reactorCost + action.reactorGain < REACTOR_PIP_COST - 0.2) ||
              spendsWeaponResource(action, hud, member.slot)
            )
            options.push({ ...item, slot: member.slot, start, score, stunGain: gain,
              stunRemaining: hud.enemyMaxStun - hud.enemyStun,
              savesResource: !spendsResource || (plan === 'prepare' && Boolean(setup)) })
          }
        }
      }

      if (visit?.({ steps, timeline }, options, horizon) === false) break
      // Estimate whether ordinary attacks can reach the next window before the search horizon.
      // This gate only builds alternative rotations. Completed, replayed rotations still compete on actual damage.
      const canSave = plan !== 'immediate' && options.some((option) => {
        if (!option.savesResource || option.stunGain <= 0) return false
        const readyIn = (option.start + option.durationTicks - (last?.startTick ?? 0)) *
          Math.max(1, option.stunRemaining / option.stunGain)
        return readyIn < horizon - (last?.startTick ?? 0) && (plan === 'reserve' || readyIn <= 50)
      })
      const ranked = (canSave ? options.filter(({ savesResource }) => savesResource) : options)
        .sort((a, b) => b.score - a.score).slice(0, compact ? 2 : 4)
      if (killHp !== undefined) {
        const remaining = killHp - timeline.totalDamage
        const lethal = options.filter(({ action, slot }) => (actionDamage.get(`${slot}:${action.id}`) ?? 0) >= remaining)
          .sort((a, b) => a.start - b.start || b.score - a.score)[0]
        if (lethal && !ranked.includes(lethal)) ranked.splice(compact ? 1 : 3, 1, lethal)
      }
      let best: { step: RotationStep; result: typeof timeline; score: number; killTick?: number } | undefined
      for (const option of ranked) {
        const step = makeStep(steps.length, option.slot, option.action.id, option.start)
        const result = simulateTimeline(team, [...steps, step], enemy, config)
        const event = result.events.at(-1)
        if (!event || event.warnings.length) continue
        const elapsed = (event.endTick - (last?.startTick ?? 0)) / 10 + 0.3
        const vulnerability = getHudStateAtTick(timeline, event.startTick)?.enemyVulnerabilityPct ?? 100
        const preview = (actionDamage.get(`${step.slot}:${step.actionId}`) ?? 0) * (event.isStunnedHit ? vulnerability / 100 : 1)
        const score = option.score + (event.damage - preview) / elapsed
        const killTick = killHp === undefined ? undefined : getEnemyKillTick(result, killHp)
        const goal = killTick ?? Number.MAX_SAFE_INTEGER
        const bestGoal = best?.killTick ?? Number.MAX_SAFE_INTEGER
        if (!best || goal < bestGoal || (goal === bestGoal && score > best.score)) best = { step, result, score, killTick }
      }
      if (!best) {
        wait += 5
        if ((last?.endTick ?? 0) + wait >= horizon) break
        continue
      }
      steps.push(best.step)
      timeline = best.result
      wait = 0
      recoveryEnd = recoveryBoundary()
      if (timeline.totalTicks >= Math.min(recoveryEnd || limit, limit)) break
    }

    if (!steps.length) return
    const end = Math.min(recoveryEnd || limit, limit)
    const completed = recoveryEnd > 0 && recoveryEnd <= limit
    const strategy: TeamStrategy = {
      id: `search_${policy.id}`, name: policy.name, description: policy.description,
      archetype: 'custom', targetDurationSec: end / 10, rules: [],
    }
    return {
      strategy, steps, timeline: simulateTimeline(team, steps, enemy, config, end), ruleHits: {},
      stunCycleCompleted: untilRecovery ? completed : undefined,
    }
  }

  function projectResult(result: StrategySimulationResult): StrategySimulationResult {
    let steps = toVisualRotationSteps(result.steps, config)
    const projected = simulateTimeline(team, steps, enemy, config)
    if (killHp !== undefined) {
      const included = new Set(projected.events.filter((event) => event.startTick <= limit).map(({ stepId }) => stepId))
      steps = steps.filter(({ id }) => included.has(id))
      const uncut = simulateTimeline(team, steps, enemy, config, visualEndTickForBattleDuration(steps, config, limit))
      const timeline = clipTimelineToEnemyKill(uncut, killHp)
      const participants = new Set(timeline.events.map(({ stepId }) => stepId))
      return { ...result, timeline, steps: steps.filter(({ id }) => participants.has(id)),
        rotationSettings: { mode: 'single', stopAtKill: true },
        strategy: { ...result.strategy, targetDurationSec: timeline.totalSeconds } }
    }
    const recoveryEnd = untilRecovery ? getFirstStunRecoveryEndTick(projected.snapshots) : 0
    const end = Math.min(recoveryEnd || limit, limit)
    const included = new Set(projected.events.filter((event) => event.endTick <= end).map(({ stepId }) => stepId))
    steps = steps.filter(({ id }) => included.has(id))
    const timeline = simulateTimeline(team, steps, enemy, config, visualEndTickForBattleDuration(steps, config, end))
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
    if (extraChainSlot !== undefined) {
      let chainPrefix: SearchBranch | undefined
      simulatePolicy(policy, openingBranch, 'immediate', (prefix, options) => {
        if (chainPrefix) return
        const chain = options.filter((option) => option.slot === extraChainSlot && option.action.skillType === 'ChainSkill')
          .sort((a, b) => b.score - a.score)[0]
        if (chain) chainPrefix = extend(prefix, makeStep(prefix.steps.length, chain.slot, chain.action.id, chain.start))
        if (chainPrefix) return false
      })
      const alternative = chainPrefix && simulatePolicy(policy, chainPrefix)
      if (alternative) results.push(projectResult(alternative))
      continue
    }
    const base = simulatePolicy(policy, openingBranch, 'immediate', (prefix, options, horizon) =>
      collectSetups(prefix, options, horizon, branches, overlaps))
    const ranked = [...branches.values()].sort((a, b) => b.coverage - a.coverage)
      .filter(({ branch }) => !base || !sharesPrefix(base.steps, branch.steps))
    const uniqueBranches = [...new Set(ranked.filter(({ hasSetup }) => !hasSetup).map(({ branch }) => branch))]
    const candidates = new Set(uniqueBranches.slice(0, compact ? 2 : 3))
    // Give a state-dependent setup a full replay even if direct buffs cover more of the horizon.
    const setupCandidate = ranked.find(({ hasSetup }) => hasSetup)
    if (setupCandidate) candidates.add(setupCandidate.branch)
    let best: StrategySimulationResult | undefined
    let bestUnprojected: RotationStep[] = []
    const consider = (result?: StrategySimulationResult) => {
      if (!result) return
      const projected = projectResult(result)
      const warningOrder = Number(Boolean(projected.timeline.warnings.length)) - Number(Boolean(best?.timeline.warnings.length))
      if (!best || warningOrder < 0 || (warningOrder === 0 && compareRotationResults(projected, best) < 0)) {
        best = projected
        bestUnprojected = result.steps
      }
    }
    consider(base)
    const plans: SearchPlan[] = base?.timeline.stunCount ? (compact ? ['reserve'] : ['prepare', 'reserve'])
      : teamBuffActions.size > 1 ? ['prepare'] : []
    for (const plan of plans) {
      consider(simulatePolicy(policy, openingBranch, plan))
    }
    const firstSetup = candidates.values().next().value
    for (const branch of candidates) {
      consider(simulatePolicy(policy, branch, 'immediate', branch === firstSetup && knownBuffs.size > 1
        ? (prefix, options, horizon) => collectSetups(prefix, options, horizon, branches, overlaps)
        : undefined))
    }
    const combined = [...overlaps.values()].sort((a, b) => b.coverage - a.coverage).find(({ branch }) =>
      !sharesPrefix(bestUnprojected, branch.steps))
    if (combined) consider(simulatePolicy(policy, combined.branch))
    if (best) results.push(best)
  }
  return results.sort(compareRotationResults)
}
