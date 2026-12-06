import { ACTIONS_BY_CHAR, ACTION_MAP, CATALYST_MAP, REACTOR_PIP_COST } from './catalog'
import { computeTeamStats } from './stats'
import { estimateActionStunGain, getFirstStunRecoveryEndTick } from './stun'
import {
  ASHLEY_FINISHER_ID,
  ASHLEY_QUENCH_ACTION_ID,
  ASHLEY_QUENCH_BUFF_ID,
  getAllowedForegroundActionsFromTimeline,
  getChargeDurationTicks,
  getEffectiveDurationTicks,
  getHudStateAtTick,
  getPendingAshleyFinisherTick,
  prepareInsertionTick,
  simulateTimeline,
} from './timeline'
import type { InsertableActionItem } from './timeline'
import { toVisualRotationSteps, visualEndTickForBattleDuration } from './timelineTiming'
import type { ActionDef, EnemyDef, FormulaConfig, RotationSearchDuration, RotationStep, StrategySimulationResult, TeamMemberBuild, TeamStrategy, TimelineResult } from './types'

export const STUN_CYCLE_LIMIT_SEC = 180

const policies = [
  { id: 'damage', name: '综合输出轴', description: '比较连段、增益、切人和资源，优先提升整体输出。', breakWeight: 3, reactorWeight: 0.22, switchWeight: 0 },
  { id: 'break', name: '破韧爆发轴', description: '加快破韧，优先争取处决和晕眩期爆发。', breakWeight: 12, reactorWeight: 0.30, switchWeight: 0 },
  { id: 'swap', name: '奇袭速切轴', description: '在反应釜充足时比较奇袭、脱手动作和换人机会。', breakWeight: 5, reactorWeight: 0.44, switchWeight: 0.07 },
]

interface MoveOption extends InsertableActionItem {
  slot: number
  start: number
  score: number
}

interface SearchBranch {
  steps: RotationStep[]
  timeline: TimelineResult
}

function canSchedule(action: ActionDef): boolean {
  // Reactive counters require an enemy attack, which this rotation search does not schedule.
  return action.skillType !== 'Parry' && !action.inputKey.startsWith('Shift')
}

export function compareRotationResults(a: StrategySimulationResult, b: StrategySimulationResult): number {
  return Number(b.stunCycleCompleted ?? false) - Number(a.stunCycleCompleted ?? false) || b.timeline.dps - a.timeline.dps
}

/** Search every member's currently legal actions against the same engine used by the manual axis. */
export function searchTeamRotations(
  team: TeamMemberBuild[], enemy: EnemyDef, config: FormulaConfig,
  duration: RotationSearchDuration, compact = false,
): StrategySimulationResult[] {
  const members = team.filter((member) => member.characterId && ACTIONS_BY_CHAR.has(member.characterId))
  if (!members.length) return []

  const untilRecovery = duration === 'stun_cycle'
  const seconds = untilRecovery ? STUN_CYCLE_LIMIT_SEC : Number.isFinite(duration) ? Math.max(5, Math.min(180, duration)) : 60
  const limit = Math.round(seconds * 10)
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
  const teamBuffActions = new Map<number, Array<{ action: ActionDef; buffIds: string[] }>>()
  const openingBuffs = new Map(opening.buffSpans.map((buff) => [`${buff.sourceSlot}:${buff.id}`, buff.endTick]))
  let typicalDps = 1
  for (const member of members) {
    const actions = ACTIONS_BY_CHAR.get(member.characterId!) ?? []
    for (const action of actions) {
      if (action.skillType === 'Parry') continue
      const sample = simulateTimeline(team, [{ id: 'preview', slot: member.slot, actionId: action.id, startTick: 0 }], enemy, config, 0, true)
      const key = `${member.slot}:${action.id}`
      actionDamage.set(key, sample.totalDamage)
      const buffIds = sample.buffSpans.filter((buff) => buff.targetSlot === 'team' && buff.sourceSlot === member.slot &&
        buff.endTick > (openingBuffs.get(`${buff.sourceSlot}:${buff.id}`) ?? 0)).map((buff) => buff.id)
      if (canSchedule(action) && buffIds.length) {
        const support = teamBuffActions.get(member.slot) ?? []
        support.push({ action, buffIds })
        teamBuffActions.set(member.slot, support)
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
    policy: typeof policies[number],
    initial: SearchBranch,
    visit?: (branch: SearchBranch, options: MoveOption[], horizon: number) => void,
    keepQuenchSlot?: number,
  ): StrategySimulationResult | undefined {
    const steps = [...initial.steps]
    let timeline = initial.timeline
    let wait = 0
    const recoveryBoundary = () => untilRecovery && timeline.stunCount
      ? getFirstStunRecoveryEndTick(timeline.snapshots)
      : 0
    let recoveryEnd = recoveryBoundary()
    while (wait < limit && steps.length < limit) {
      const horizon = Math.min(recoveryEnd || limit, limit)
      const last = timeline.events.at(-1)
      const previous = last && ACTION_MAP.get(last.actionId)
      if ((last?.startTick ?? 0) + wait >= horizon) break
      const pendingFinisher = keepQuenchSlot === undefined ? undefined : getPendingAshleyFinisherTick(timeline.events, keepQuenchSlot)
      const finishAt = pendingFinisher !== undefined && pendingFinisher + finisherDuration <= horizon ? pendingFinisher : undefined
      const options: MoveOption[] = []
      for (const member of members) {
        const switches = Boolean(last && last.slot !== member.slot)
        const charge = last && getChargeDurationTicks(previous, last.durationTicks)
        const release = switches && last && (charge || previous?.foregroundReleaseTicks !== undefined)
          ? last.startTick + (charge || Math.min(previous?.foregroundReleaseTicks ?? 0, last.durationTicks))
          : last?.endTick ?? 0
        const target = finishAt !== undefined && release <= finishAt ? Math.min(release + wait, finishAt) : release + wait
        const start = prepareInsertionTick(steps, config, member.slot, target)
        const hud = getHudStateAtTick(timeline, start)!
        const stunBlocked = hud.activeBuffs.some((buff) => buff.sourceSlot === member.slot && buff.id.startsWith('catalyst_') &&
          CATALYST_MAP.get(buff.id.slice('catalyst_'.length))?.effects.blockStunAndResonance)
        for (const item of getAllowedForegroundActionsFromTimeline(team, timeline, enemy, config, member.slot, start)) {
          const action = item.action
          if (!item.allowed || !canSchedule(action) || start + item.durationTicks > horizon) continue
          if (finishAt !== undefined) {
            const isFinisher = member.slot === keepQuenchSlot && action.id === ASHLEY_FINISHER_ID
            if (isFinisher ? start !== finishAt : start + item.durationTicks > finishAt || start >= finishAt) continue
          }
          const direct = actionDamage.get(`${member.slot}:${action.id}`) ?? 0
          const startsStunBlock = action.skillType === 'ChainSkill' && blockingCatalystSlots.has(member.slot)
          const breakValue = hud.enemyStunned || stunBlocked || startsStunBlock ? 0 :
            policy.breakWeight * stunGain(action, member.slot) / Math.max(1, enemy.maxStun)
          const reactorValue = policy.reactorWeight * Math.min(hud.reactorMax - hud.reactorEnergy, action.reactorGain) / REACTOR_PIP_COST
          const executeValue = action.skillType === 'Execution' ? 1.5 : 0
          const continuation = Math.min(typicalDps, followUpDamage.get(`${member.slot}:${action.skillId}`) ?? 0) * 0.12
          const resourceGain = buildsSecondaryResource.has(`${member.slot}:${action.id}`) ? 0.08 : 0
          const entersMode = action.ashleyMode === 'normal' && action.ultCost > 0 &&
            action.weaponResources?.some((change) => change.track === 'primary' && (change.set ?? 0) > 0)
          const modeChange = entersMode ? Math.min(typicalDps * 2, modeFollowUpDamage.get(member.slot) ?? 0) : 0
          const spendsExpiringMode = action.ashleyMode === 'flare' && action.skillType === 'Ultimate' &&
            hud.slotResource[member.slot] <= 2.5
          const swapValue = switches && (action.reactorCost > 0 || release < (last?.endTick ?? 0)) ? policy.switchWeight : 0
          const durationSec = (start + item.durationTicks - (last?.startTick ?? 0)) / 10
          const extra = continuation + modeChange + typicalDps *
            (breakValue + reactorValue + executeValue + resourceGain + swapValue + (spendsExpiringMode ? 0.6 : 0))
          const score = (direct * (hud.enemyStunned ? hud.enemyVulnerabilityPct / 100 : 1) + extra) / (0.3 + durationSec)
          options.push({ ...item, slot: member.slot, start, score })
        }
      }

      visit?.({ steps, timeline }, options, horizon)
      let best: { step: RotationStep; result: typeof timeline; score: number } | undefined
      for (const option of options.sort((a, b) => b.score - a.score).slice(0, compact ? 2 : 4)) {
        const step = makeStep(steps.length, option.slot, option.action.id, option.start)
        const result = simulateTimeline(team, [...steps, step], enemy, config)
        const event = result.events.at(-1)
        if (!event || event.warnings.length) continue
        const elapsed = (event.endTick - (last?.startTick ?? 0)) / 10 + 0.3
        const vulnerability = getHudStateAtTick(timeline, event.startTick)?.enemyVulnerabilityPct ?? 100
        const preview = (actionDamage.get(`${step.slot}:${step.actionId}`) ?? 0) * (event.isStunnedHit ? vulnerability / 100 : 1)
        const score = option.score + (event.damage - preview) / elapsed
        if (!best || score > best.score) best = { step, result, score }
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

  const results: StrategySimulationResult[] = []
  const finisherDuration = getEffectiveDurationTicks(ACTION_MAP.get(ASHLEY_FINISHER_ID)!, config)
  for (const policy of compact ? policies.slice(0, 1) : policies) {
    // A setup can cost immediate damage but raise damage across many later actions.
    // Replan the full tail from legal team-buff setups and keep it only if the simulated result improves.
    const branches = new Map<string, { branch: SearchBranch; coverage: number }>()
    const base = simulatePolicy(policy, { steps: [], timeline: opening }, (prefix, options, horizon) => {
      for (const [slot, support] of teamBuffActions) {
        const available = options.filter((option) => option.slot === slot)
        for (const { action, buffIds } of support) {
          const missingBuffIds = buffIds.filter((id) => !branches.has(`${slot}:${id}`))
          if (!missingBuffIds.length) continue
          const direct = available.find((option) => option.action.id === action.id)
          const starter = direct ?? available.find((option) => action.requiredPrevSkillIds.includes(option.action.skillId))
          if (!starter) continue
          let branch = extend(prefix, makeStep(prefix.steps.length, slot, starter.action.id, starter.start))
          if (!branch) continue
          if (!direct) {
            const start = prepareInsertionTick(branch.steps, config, slot, starter.start + starter.durationTicks)
            const follow = getAllowedForegroundActionsFromTimeline(team, branch.timeline, enemy, config, slot, start)
              .find((item) => item.action.id === action.id)
            if (!follow?.allowed || start + follow.durationTicks > horizon) continue
            branch = extend(branch, makeStep(branch.steps.length, slot, action.id, start))
            if (!branch) continue
          }
          for (const id of missingBuffIds) {
            const priorEnd = prefix.timeline.buffSpans.reduce((end, span) =>
              span.id === id && span.sourceSlot === slot ? Math.max(end, span.endTick) : end, 0)
            const buff = branch.timeline.buffSpans.find((span) => span.id === id && span.sourceSlot === slot && span.endTick > priorEnd)
            if (!buff) continue
            const coverage = Math.min(horizon, buff.endTick) - Math.max(priorEnd, branch.timeline.totalTicks, buff.startTick)
            if (coverage > 0) branches.set(`${slot}:${id}`, { branch, coverage })
          }
        }
      }
    })
    const ranked = [...branches.values()].sort((a, b) => b.coverage - a.coverage).map(({ branch }) => branch)
    const candidates = [...new Set(ranked)].filter((branch) => !base || !branch.steps.every((step, index) => {
      const other = base.steps[index]
      return step.slot === other?.slot && step.startTick === other.startTick && step.actionId === other.actionId
    })).slice(0, compact ? 2 : 3)
    let best = base
    for (const branch of candidates) {
      const result = simulatePolicy(policy, branch)
      if (result && (!best || compareRotationResults(result, best) < 0)) best = result
    }
    if (best) {
      const earlyFinisher = best.timeline.events.find((event) => event.actionId === ASHLEY_FINISHER_ID &&
        event.activeBuffs.some((buff) => buff.id === ASHLEY_QUENCH_BUFF_ID &&
          buff.sourceSlot === event.slot && buff.endTick + finisherDuration <= limit))
      if (earlyFinisher) {
        const prefix = best.steps.slice(0, best.steps.findIndex((step) => step.id === earlyFinisher.stepId))
        const beforeFinisher = { steps: prefix, timeline: simulateTimeline(team, prefix, enemy, config) }
        const fullQuench = simulatePolicy(policy, beforeFinisher, undefined, earlyFinisher.slot)
        if (fullQuench) {
          const last = beforeFinisher.timeline.events.at(-1)
          const expiry = getPendingAshleyFinisherTick(beforeFinisher.timeline.events, earlyFinisher.slot)
          const releasedAtExpiry = fullQuench.timeline.events.some((event) => event.slot === earlyFinisher.slot &&
            event.actionId === ASHLEY_FINISHER_ID && event.startTick === expiry && event.selfCheckNote)
          // Keep the transformation when the alternative to a full, playable window is canceling it on entry.
          const avoidsImmediateCancel = last?.slot === earlyFinisher.slot && last.actionId === ASHLEY_QUENCH_ACTION_ID &&
            releasedAtExpiry && (!best.stunCycleCompleted || fullQuench.stunCycleCompleted)
          if (avoidsImmediateCancel || compareRotationResults(fullQuench, best) < 0) best = fullQuench
        }
      }
    }
    if (best) {
      let steps = toVisualRotationSteps(best.steps, config)
      const projected = simulateTimeline(team, steps, enemy, config)
      const recoveryEnd = untilRecovery ? getFirstStunRecoveryEndTick(projected.snapshots) : 0
      const end = Math.min(recoveryEnd || limit, limit)
      const included = new Set(projected.events.filter((event) => event.endTick <= end).map(({ stepId }) => stepId))
      steps = steps.filter(({ id }) => included.has(id))
      const timeline = simulateTimeline(team, steps, enemy, config, visualEndTickForBattleDuration(steps, config, end))
      results.push({
        ...best, steps, timeline, strategy: { ...best.strategy, targetDurationSec: end / 10 },
        stunCycleCompleted: untilRecovery ? recoveryEnd > 0 && recoveryEnd <= limit : undefined,
      })
    }
  }
  return results.sort(compareRotationResults)
}
