import { CHARACTER_MAP } from './catalog'
import { clipTimelineToEnemyKill, getFiniteEnemyHp } from './enemyKill'
import { getFirstStunRecoveryEndTick } from './stun'
import { getAllowedForegroundActionsAtTick, getAllowedForegroundActionsFromTimeline, getHudStateAtTick, prepareInsertionTick, simulateTimeline } from './timeline'
import type { TimelineCarryover } from './timeline'
import { buildVisualTimeline, calculationTickFromVisual, toVisualRotationSteps, visualEndTickForBattleDuration } from './timelineTiming'
import type {
  EnemyDef, FormulaConfig, RotationResource, RotationResourceBalance, RotationSettings, RotationStep, TeamMemberBuild, TimelineResult,
} from './types'

export const ROTATION_MODES = [
  { id: 'single', label: '单轮' },
  { id: 'repeatable', label: '可循环单轮' },
  { id: 'cycle', label: '循环轴' },
] as const

type ResourceField = 'slotUlt' | 'slotResource' | 'slotSecondaryResource' | 'slotAuxiliaryResource'
const RESOURCE_FIELDS: ReadonlyArray<readonly [RotationResource, ResourceField, `${ResourceField}Max`]> = [
  ['ultimate', 'slotUlt', 'slotUltMax'],
  ['primary', 'slotResource', 'slotResourceMax'],
  ['secondary', 'slotSecondaryResource', 'slotSecondaryResourceMax'],
  ['auxiliary', 'slotAuxiliaryResource', 'slotAuxiliaryResourceMax'],
]

export const resourceShortfall = ({ start, end }: RotationResourceBalance) => Math.max(0, start - end - 0.05)

function resourceBalance(team: TeamMemberBuild[], result: TimelineResult): RotationResourceBalance[] {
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

export function replayRotation(
  team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef, config: FormulaConfig, endTick = 0,
  settings: RotationSettings = { mode: 'single' },
  prefixEnd?: number,
): TimelineResult {
  const effectiveConfig = configForRotation(config, settings)
  const killHp = settings.stopAtKill ? getFiniteEnemyHp(enemy) : undefined
  const clip = (timeline: TimelineResult) => killHp === undefined ? timeline : clipTimelineToEnemyKill(timeline, killHp)
  if (settings.mode === 'single') return clip(simulateTimeline(team, steps, enemy, effectiveConfig, endTick))
  let result: TimelineResult
  let carryoverStable: boolean | undefined
  if (settings.mode === 'repeatable') {
    result = simulateTimeline(team, steps, enemy, effectiveConfig, endTick)
    const recovery = getFirstStunRecoveryEndTick(result.snapshots)
    if (killHp === undefined && recovery > result.totalTicks) {
      result = simulateTimeline(team, steps, enemy, effectiveConfig, visualEndTickForBattleDuration(steps, effectiveConfig, recovery))
    }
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
  const resources = resourceBalance(team, result)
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

  let completed = toVisualRotationSteps(steps, effectiveConfig)
  let timeline = simulateTimeline(team, completed, enemy, effectiveConfig,
    visualEndTickForBattleDuration(completed, effectiveConfig, result.totalTicks))
  if (timeline.warnings.length) return { steps, timeline: result }
  let bestSteps = completed
  let bestTick = timeline.totalTicks
  let bestDeficit = deficit(timeline)
  const limit = timeline.totalTicks + 300
  const baseStunCount = timeline.stunCount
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
      const replay = simulateTimeline(team, candidate, enemy, effectiveConfig)
      if (replay.warnings.length || replay.totalTicks > limit ||
        (settings.mode === 'repeatable' && replay.stunCount > baseStunCount)) continue
      const score = (current - deficit(replay)) / Math.max(1, replay.totalTicks - timeline.totalTicks) + value * 0.0001
      if (!next || score > next.score) next = { steps: candidate, timeline: replay, score }
    }

    // Passive regeneration can close some gauges during an idle gap.
    const rest = simulateTimeline(team, completed, enemy, effectiveConfig, visualEndTickForBattleDuration(
      completed, effectiveConfig, Math.min(limit, timeline.totalTicks + 10),
    ))
    const restScore = (current - deficit(rest)) / Math.max(1, rest.totalTicks - timeline.totalTicks)
    if (restScore > (next?.score ?? 0)) next = { steps: completed, timeline: rest, score: restScore }
    if (!next) break
    if (next.steps !== completed) usedIds.add(id)
    completed = next.steps
    timeline = next.timeline
    const remaining = deficit(timeline)
    if (remaining < bestDeficit) {
      bestDeficit = remaining
      bestSteps = completed
      bestTick = timeline.totalTicks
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
    return resourceBalance(team, replay).reduce((total, item) =>
      total + resourceShortfall(item) / (start[RESOURCE_FIELDS.find(([id]) => id === item.resource)![2]][item.slot] || 1), 0)
  }
}
