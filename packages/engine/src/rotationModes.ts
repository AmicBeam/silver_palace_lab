import { CHARACTER_MAP } from './catalog'
import { clipTimelineToEnemyKill, getFiniteEnemyHp } from './enemyKill'
import { getFirstStunRecoveryEndTick } from './stun'
import { computeTeamStats } from './stats'
import { getAllowedForegroundActionsAtTick, getAllowedForegroundActionsFromTimeline, getHudStateAtTick, prepareInsertionTick, simulateTimeline } from './timeline'
import type { TimelineCarryover } from './timeline'
import { buildVisualTimeline, calculationTickFromVisual, toVisualRotationSteps, visualEndTickForBattleDuration } from './timelineTiming'
import type {
  EnemyDef, FormulaConfig, RotationObjective, RotationResource, RotationResourceBalance, RotationResourceState,
  RotationSettings, RotationStep, TeamMemberBuild, TimelineResult,
} from './types'

export function rotationSettingsForObjective(objective: RotationObjective): RotationSettings {
  return objective === 'kill' ? { mode: 'single', stopAtKill: true } : { mode: 'repeatable' }
}

export function teamUsesStunWindow(team: TeamMemberBuild[]): boolean {
  return team.some(({ characterId }) => characterId && CHARACTER_MAP.get(characterId)?.roleTag === '破势压制')
}

type ResourceField = 'slotUlt' | 'slotResource' | 'slotSecondaryResource' | 'slotAuxiliaryResource'
const RESOURCE_FIELDS: ReadonlyArray<readonly [RotationResource, ResourceField, `${ResourceField}Max`]> = [
  ['ultimate', 'slotUlt', 'slotUltMax'],
  ['primary', 'slotResource', 'slotResourceMax'],
  ['secondary', 'slotSecondaryResource', 'slotSecondaryResourceMax'],
  ['auxiliary', 'slotAuxiliaryResource', 'slotAuxiliaryResourceMax'],
]

export const resourceShortfall = ({ start, end }: RotationResourceBalance) => Math.max(0, start - end - 0.05)

export function measureRotationResources(team: TeamMemberBuild[], result: TimelineResult): RotationResourceBalance[] {
  const start = result.snapshots[0]
  const end = getHudStateAtTick(result, result.totalTicks)
  if (!start || !end) return []
  return team.flatMap(({ slot, characterId }) => characterId && CHARACTER_MAP.has(characterId)
    ? RESOURCE_FIELDS.filter(([, , max]) => start[max][slot] > 0).map(([resource, field]) => ({
        slot, characterId, resource, start: start[field][slot], end: end[field][slot],
      }))
    : [])
}

export function configForRotation(config: FormulaConfig, settings?: RotationSettings): FormulaConfig {
  if (settings?.mode !== 'cycle') return config
  const resources = settings.startResources
  const detective = resources?.['1001'] ?? resources?.['1002']
  return { ...config, initialRotationResources: detective ? {
    '1001': detective, '1002': detective, ...resources,
  } : resources }
}

function replayRepeatableRound(
  team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef, config: FormulaConfig, endTick: number,
): TimelineResult {
  const teamStats = computeTeamStats(team, enemy)
  function simulate(end: number, initialResources?: RotationResourceState) {
    let boundary!: { start: RotationResourceState; end: RotationResourceState }
    const timeline = simulateTimeline(team, steps, enemy, config, end, false, {
      teamStats, initialResources,
      captureResources: (start, finish) => { boundary = { start, end: finish } },
    })
    return { timeline, ...boundary }
  }

  let first = simulate(endTick)
  const recovery = teamUsesStunWindow(team) ? getFirstStunRecoveryEndTick(first.timeline.snapshots) : 0
  if (recovery > first.timeline.totalTicks) {
    endTick = visualEndTickForBattleDuration(steps, config, recovery)
    first = simulate(endTick)
  }
  endTick = visualEndTickForBattleDuration(steps, config, first.timeline.totalTicks)

  let rounds = 1
  let warnings = first.timeline.warnings
  let sustainable = false
  const checkedStarts = [first.start]
  let remaining = first.end
  const plannedActions = new Map(first.timeline.events.map(({ stepId, actionId }) => [stepId, actionId]))
  while (!warnings.length) {
    // Reaching a previously validated opening state proves that the same resource sequence can repeat.
    if (checkedStarts.some((start) => start.every((slot, index) => RESOURCE_FIELDS.every(([resource]) =>
      Math.abs(slot[resource] - remaining[index][resource]) <= 1e-8)))) {
      sustainable = true
      break
    }
    if (rounds >= 16) break
    checkedStarts.push(remaining)
    const next = simulate(endTick, remaining)
    rounds++
    warnings = next.timeline.warnings
    if (!warnings.length) {
      const changed = next.timeline.events.find(({ stepId, actionId }) => plannedActions.get(stepId) !== actionId)
      if (changed) warnings = [{ tick: changed.startTick, stepId: changed.stepId,
        message: `${changed.characterName}的资源使动作变为「${changed.actionName}」` }]
    }
    remaining = next.end
  }
  return {
    ...first.timeline,
    rotationBalance: {
      resources: measureRotationResources(team, first.timeline), sustainable, repeatability: { rounds, warnings },
    },
  }
}

export function replayRotation(
  team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef, config: FormulaConfig, endTick = 0,
  settings: RotationSettings = { mode: 'single' },
  prefixEnd?: number,
): TimelineResult {
  const effectiveConfig = configForRotation(config, settings)
  const killHp = settings.stopAtKill ? getFiniteEnemyHp(enemy) : undefined
  const clip = (timeline: TimelineResult) => killHp === undefined ? timeline : clipTimelineToEnemyKill(timeline, killHp)
  if (settings.mode === 'single') return clip(simulateTimeline(team, steps, enemy, effectiveConfig, endTick))
  if (settings.mode === 'repeatable' && killHp === undefined) return replayRepeatableRound(team, steps, enemy, effectiveConfig, endTick)
  let result: TimelineResult
  let carryoverStable: boolean | undefined
  if (settings.mode === 'repeatable') {
    result = simulateTimeline(team, steps, enemy, effectiveConfig, endTick)
  } else {
    let applied: TimelineCarryover | undefined
    let previous: TimelineCarryover | undefined
    let next: TimelineCarryover | undefined
    const captureCarryover = (value: TimelineCarryover) => { next = value }
    result = simulateTimeline(team, steps, enemy, effectiveConfig, endTick, false, { cyclic: true, captureCarryover })
    carryoverStable = !result.totalTicks || Boolean(next && !next.buffs.length &&
      next.cooldowns.every((cooldowns) => !Object.keys(cooldowns).length) && next.quenchEnds.every((end) => end === undefined))
    const seen = new Set<string>()
    for (let round = 0; !carryoverStable && next && round < 8; round++) {
      previous = next
      const signature = JSON.stringify(previous)
      if (seen.has(signature)) break
      seen.add(signature)
      applied = previous
      result = simulateTimeline(team, steps, enemy, effectiveConfig, endTick, false, {
        cyclic: true, carryover: previous, captureCarryover,
      })
      carryoverStable = JSON.stringify(next) === signature
    }
    if (prefixEnd !== undefined) {
      const prefix = steps.filter((step) => step.startTick < prefixEnd)
      return simulateTimeline(team, prefix, enemy, effectiveConfig, 0, false, { cyclic: true, carryover: applied })
    }
  }
  result = clip(result)
  const resources = measureRotationResources(team, result)
  return {
    ...result,
    rotationBalance: {
      resources,
      sustainable: !result.warnings.length && carryoverStable !== false && resources.every((item) => !resourceShortfall(item)),
      carryoverStable,
    },
  }
}

export function getRotationInsertableActions(
  team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef, config: FormulaConfig,
  endTick: number, settings: RotationSettings, slot: number, cursor: number,
) {
  if (settings.mode !== 'cycle') return getAllowedForegroundActionsAtTick(team, steps, enemy, config, slot, cursor)
  const prefix = replayRotation(team, steps, enemy, config, endTick, settings, cursor)
  return getAllowedForegroundActionsFromTimeline(team, prefix, enemy, configForRotation(config, settings), slot,
    calculationTickFromVisual(cursor, prefix.timeStopIntervals))
}

export function replenishRotation(
  team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef, config: FormulaConfig, endTick: number,
  settings: RotationSettings,
): { steps: RotationStep[]; timeline: TimelineResult } {
  const effectiveConfig = configForRotation(config, settings)
  const result = replayRotation(team, steps, enemy, config, endTick, settings)
  if (settings.stopAtKill || !steps.length || !result.rotationBalance || result.rotationBalance.sustainable) {
    return { steps, timeline: result }
  }

  const teamStats = computeTeamStats(team, enemy)
  const simulate = (actions: RotationStep[], end = 0) =>
    simulateTimeline(team, actions, enemy, effectiveConfig, end, false, { teamStats })
  let completed = toVisualRotationSteps(steps, effectiveConfig)
  let timeline = simulate(completed,
    visualEndTickForBattleDuration(completed, effectiveConfig, result.totalTicks))
  if (timeline.warnings.length) return { steps, timeline: result }
  let bestSteps = completed
  let bestTick = timeline.totalTicks
  let bestDeficit = deficit(timeline)
  const limit = timeline.totalTicks + 300
  const stunLimit = settings.mode === 'repeatable' && teamUsesStunWindow(team)
    ? Math.max(1, timeline.stunCount) : Infinity
  const usedIds = new Set(completed.map(({ id }) => id))
  for (let attempt = 0; attempt < 16 && bestDeficit > 0 && timeline.totalTicks < limit; attempt++) {
    const boundary = visualEndTickForBattleDuration(completed, effectiveConfig, timeline.totalTicks)
    const intervals = buildVisualTimeline(completed, effectiveConfig).intervals
    let id = `replenish_${attempt + 1}`
    while (usedIds.has(id)) id += '_'
    const options = team.filter(({ characterId }) => characterId).flatMap(({ slot }) => {
      const startTick = prepareInsertionTick(completed, effectiveConfig, slot, boundary)
      const tick = calculationTickFromVisual(startTick, intervals)
      return getAllowedForegroundActionsFromTimeline(team, timeline, enemy, effectiveConfig, slot, tick)
        .filter(({ action, allowed }) => allowed && action.skillType !== 'Parry' && !action.inputKey.startsWith('Shift') &&
          tick + action.durationTicks <= limit)
        .map(({ action }) => {
          const gains = (action.weaponResources ?? []).reduce((sum, { delta, set }) => sum + (delta ?? set ?? 0), 0)
          return { step: { id, slot, actionId: action.id, startTick, timeBasis: 'display' as const },
            value: (action.ultGain + gains + 1) / (action.durationTicks + 2) }
        })
    }).sort((a, b) => b.value - a.value).slice(0, 8)

    let next: { steps: RotationStep[]; timeline: TimelineResult; score: number } | undefined
    const current = deficit(timeline)
    for (const { step, value } of options) {
      const candidate = [...completed, step]
      const replay = simulate(candidate)
      if (replay.warnings.length || replay.totalTicks > limit || replay.stunCount > stunLimit) continue
      const score = (current - deficit(replay)) / Math.max(1, replay.totalTicks - timeline.totalTicks) + value * 0.0001
      if (!next || score > next.score) next = { steps: candidate, timeline: replay, score }
    }

    // Passive regeneration can close some gauges during an idle gap.
    const rest = simulate(completed, visualEndTickForBattleDuration(
      completed, effectiveConfig, Math.min(limit, timeline.totalTicks + 10),
    ))
    const restScore = (current - deficit(rest)) / Math.max(1, rest.totalTicks - timeline.totalTicks)
    if (rest.stunCount <= stunLimit && restScore > (next?.score ?? 0)) {
      next = { steps: completed, timeline: rest, score: restScore }
    }
    if (!next) break
    if (next.steps !== completed) usedIds.add(id)
    completed = next.steps
    timeline = next.timeline
    const remaining = deficit(timeline)
    if (remaining < bestDeficit) {
      bestDeficit = remaining
      bestSteps = completed
      bestTick = timeline.totalTicks
      if (settings.mode === 'repeatable') {
        const checked = replayRotation(team, completed, enemy, config,
          visualEndTickForBattleDuration(completed, effectiveConfig, bestTick), settings)
        if (checked.rotationBalance?.sustainable) return { steps: completed, timeline: checked }
      }
    }
  }
  if (bestDeficit > 0 && bestTick < limit) {
    const current = simulate(bestSteps, visualEndTickForBattleDuration(bestSteps, effectiveConfig, bestTick))
    const hud = getHudStateAtTick(current, current.totalTicks)!
    const passive = measureRotationResources(team, current).filter((item) => resourceShortfall(item) > 0)
      .map((item) => {
        const rate = item.resource === 'ultimate' ? 0 : hud.slotResourceRates[item.resource][item.slot]
        return rate > 0 ? Math.ceil(resourceShortfall(item) / rate * 10) : Infinity
      })
    const end = bestTick + Math.max(0, ...passive)
    if (end <= limit) {
      const rested = simulate(bestSteps, visualEndTickForBattleDuration(bestSteps, effectiveConfig, end))
      if (rested.stunCount <= stunLimit && deficit(rested) < bestDeficit) bestTick = end
    }
  }
  let final = replayRotation(team, bestSteps, enemy, config, visualEndTickForBattleDuration(bestSteps, effectiveConfig, bestTick), settings)
  if (settings.mode === 'cycle' && final.warnings.length) {
    for (let extra = 10; extra <= 150 && bestTick + extra <= limit; extra += 10) {
      const rested = replayRotation(team, bestSteps, enemy, config,
        visualEndTickForBattleDuration(bestSteps, effectiveConfig, bestTick + extra), settings)
      if (!rested.warnings.length && rested.rotationBalance?.carryoverStable) {
        final = rested
        break
      }
    }
  }
  return { steps: bestSteps, timeline: final }

  function deficit(replay: TimelineResult): number {
    const start = replay.snapshots[0]
    return measureRotationResources(team, replay).reduce((total, item) =>
      total + resourceShortfall(item) / (start[RESOURCE_FIELDS.find(([id]) => id === item.resource)![2]][item.slot] || 1), 0)
  }
}
