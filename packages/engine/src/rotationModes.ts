import { CHARACTER_MAP, isBreakRole, SWITCH_CHARACTER_ACTION_ID } from './catalog'
import { clipTimelineToEnemyKill, getFiniteEnemyHp } from './enemyKill'
import { computeTeamStats } from './stats'
import { getAllowedForegroundActionsAtTick, getAllowedForegroundActionsFromTimeline, getHudStateAtTick, simulateTimeline } from './timeline'
import type { TimelineCarryover } from './timeline'
import { calculationTickFromVisual, toVisualRotationSteps } from './timelineTiming'
import type {
  CursorHudState, EnemyDef, FormulaConfig, RotationObjective, RotationResource, RotationResourceBalance, RotationResourceState,
  RotationSegmentMetrics, RotationSettings, RotationStep, TeamMemberBuild, TimelineResult,
} from './types'

export function rotationSettingsForObjective(objective: RotationObjective): RotationSettings {
  return objective === 'kill' ? { mode: 'single', stopAtKill: true } : { mode: 'repeatable' }
}

export function teamUsesStunWindow(team: TeamMemberBuild[]): boolean {
  return team.some(({ characterId }) => isBreakRole(CHARACTER_MAP.get(characterId ?? '')?.roleTag))
}

type ResourceField = 'slotUlt' | 'slotResource' | 'slotSecondaryResource' | 'slotAuxiliaryResource' | 'slotReserveResource'
const RESOURCE_FIELDS: ReadonlyArray<readonly [RotationResource, ResourceField | 'slotReactor', `${ResourceField}Max` | 'reactorMax']> = [
  ['ultimate', 'slotUlt', 'slotUltMax'],
  ['reactor', 'slotReactor', 'reactorMax'],
  ['primary', 'slotResource', 'slotResourceMax'],
  ['secondary', 'slotSecondaryResource', 'slotSecondaryResourceMax'],
  ['auxiliary', 'slotAuxiliaryResource', 'slotAuxiliaryResourceMax'],
  ['reserve', 'slotReserveResource', 'slotReserveResourceMax'],
]

export const resourceShortfall = ({ start, end }: RotationResourceBalance) => Math.max(0, start - end - 0.05)

export function measureRotationResources(team: TeamMemberBuild[], result: TimelineResult): RotationResourceBalance[] {
  const start = result.snapshots[0]
  const end = getHudStateAtTick(result, result.totalTicks)
  if (!start || !end) return []
  return compareResources(team, start, end)
}

function compareResources(team: TeamMemberBuild[], start: CursorHudState, end: CursorHudState) {
  return team.flatMap(({ slot, characterId }) => characterId && CHARACTER_MAP.has(characterId)
    ? RESOURCE_FIELDS.filter(([, , max]) => max === 'reactorMax' || start[max][slot] > 0).map(([resource, field]) => ({
        slot, characterId, resource, start: start[field][slot], end: end[field][slot],
      }))
    : [])
}

function segmentMetrics(ticks: number, directDamage: number, resonanceDamage: number): RotationSegmentMetrics {
  const totalSeconds = ticks / 10
  const totalDamage = directDamage + resonanceDamage
  return { totalSeconds, directDamage, resonanceDamage, totalDamage, dps: Math.round(totalDamage / totalSeconds) }
}

const resourceNames: Record<RotationResource, string> = {
  ultimate: '绝技能量', reactor: '反应釜', primary: '主资源', secondary: '次资源', auxiliary: '额外资源', reserve: '备用资源',
}

export function findCycleStartAction(steps: readonly RotationStep[], tick?: number): RotationStep | undefined {
  if (tick === undefined || !Number.isInteger(tick) || tick < 0) return
  let closest: RotationStep | undefined
  for (const step of steps) {
    if (step.actionId === SWITCH_CHARACTER_ACTION_ID) continue
    const distance = Math.abs(tick - step.startTick)
    if (!closest || distance < Math.abs(tick - closest.startTick) ||
        (distance === Math.abs(tick - closest.startTick) && step.startTick > closest.startTick)) closest = step
  }
  return closest
}

export function reanchorCycleStart(settings: RotationSettings, before: readonly RotationStep[], after: readonly RotationStep[]): RotationSettings {
  if (settings.mode !== 'opening_cycle' || settings.cycleStartTick === undefined) return settings
  const anchor = findCycleStartAction(before, settings.cycleStartTick)
  const next = anchor && after.find(({ id }) => id === anchor.id)
  return { ...settings, cycleStartTick: next?.startTick }
}

function replayOpeningCycle(
  team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef, config: FormulaConfig,
  requestedCycleStart: number | undefined, teamStats = computeTeamStats(team, enemy),
): TimelineResult {
  const visualSteps = toVisualRotationSteps(steps, config)
  const cycleStart = requestedCycleStart !== undefined && visualSteps.some(({ startTick }) => startTick >= requestedCycleStart)
    ? findCycleStartAction(visualSteps, requestedCycleStart)?.startTick : undefined
  let opening: CursorHudState | undefined
  const result = simulateTimeline(team, visualSteps, enemy, config, 0, false, {
    teamStats,
    ...(cycleStart !== undefined && Number.isInteger(cycleStart) && cycleStart > 0 && {
      inspectBoundary: { visualTick: cycleStart, capture: (state) => { opening = state } },
    }),
  })
  if (!opening || cycleStart === undefined || opening.tick <= 0 || opening.tick >= result.totalTicks ||
      !visualSteps.some(({ startTick }) => startTick < cycleStart)) return result
  const endVisual = result.visualTotalTicks ?? result.totalTicks
  const end = getHudStateAtTick(result, result.totalTicks, endVisual)!
  const openingDirect = result.events.reduce((sum, event) => sum + (event.directHits ?? [])
    .filter(({ visualTick }) => visualTick < cycleStart).reduce((damage, hit) => damage + hit.damage, 0), 0)
  const openingResonance = result.resonances.reduce((sum, resonance) => sum + resonance.hits
    .filter(({ visualTick }) => visualTick < cycleStart).reduce((damage, hit) => damage + hit.damage, 0), 0)
  const rotationSegments = {
    opening: segmentMetrics(opening.tick, openingDirect, openingResonance),
    cycle: segmentMetrics(result.totalTicks - opening.tick, result.directDamage - openingDirect,
      result.resonanceDamage - openingResonance),
  }
  const resources = compareResources(team, opening, end)
  const warnings: TimelineResult['warnings'] = [...result.warnings]
  for (const resource of resources.filter((item) => resourceShortfall(item) > 0)) {
    warnings.push({ tick: result.totalTicks,
      message: `${CHARACTER_MAP.get(resource.characterId)?.name}的${resourceNames[resource.resource]}从 ${resource.start.toFixed(1)} 降到 ${resource.end.toFixed(1)}` })
  }
  if (end.teamStamina + 0.05 < opening.teamStamina) {
    warnings.push({ tick: result.totalTicks,
      message: `队伍体力从 ${opening.teamStamina.toFixed(1)} 降到 ${end.teamStamina.toFixed(1)}` })
  }
  if (warnings.length) return { ...result, rotationSegments,
    rotationBalance: { resources, sustainable: false, repeatability: { rounds: 1, warnings } } }

  // Append just the repeated section so effects, timers, and previous inputs carry across the seam.
  const originals = new Map<string, string>()
  const ids = new Set(visualSteps.map(({ id }) => id))
  const nextCycle = visualSteps.filter(({ startTick }) => startTick >= cycleStart).map((step, index) => {
    let id = `cycle-check-${index}`
    while (ids.has(id)) id += '-'
    originals.set(id, step.id)
    return { ...step, id, startTick: endVisual + step.startTick - cycleStart }
  })
  const repeated = simulateTimeline(team, [...visualSteps, ...nextCycle], enemy, { ...config, captureActionDetails: false },
    0, false, { teamStats })
  const previousActions = new Map(result.events.map((event) => [event.stepId, event]))
  for (const warning of repeated.warnings) {
    const original = warning.stepId && previousActions.get(originals.get(warning.stepId) ?? warning.stepId)
    warnings.push(original ? { ...warning, stepId: original.stepId, tick: original.startTick } : warning)
  }
  for (const event of repeated.events) {
    const source = originals.get(event.stepId)
    const original = source && previousActions.get(source)
    if (original && original.actionId !== event.actionId && !event.warnings.length) {
      warnings.push({ tick: original.startTick, stepId: original.stepId,
        message: `${event.characterName}的资源使动作变为「${event.actionName}」` })
    }
  }
  return { ...result, rotationSegments,
    rotationBalance: { resources, sustainable: !warnings.length, repeatability: { rounds: 2, warnings } } }
}

export function configForRotation(config: FormulaConfig, settings?: RotationSettings): FormulaConfig {
  if (settings?.offensiveAssist === true) config = { ...config, offensiveAssist: true }
  if (settings?.mode !== 'cycle') return config
  const resources = settings.startResources
  const detective = resources?.['1001'] ?? resources?.['1002']
  return { ...config, initialRotationResources: detective ? {
    '1001': detective, '1002': detective, ...resources,
  } : resources }
}

function replayRepeatableRound(
  team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef, config: FormulaConfig, endTick: number,
  teamStats = computeTeamStats(team, enemy),
  stopOnOpeningWarning?: (message: string) => boolean,
  carryStamina = false,
): TimelineResult {
  type Stamina = { value: number; resumeTick: number }
  const openingSlot = team.find(({ characterId }) => characterId)?.slot ?? 0
  function simulate(end: number, initialResources?: RotationResourceState, initialActiveSlot = openingSlot,
    initialSwitchReadyTick = 0, initialStamina?: Stamina) {
    let boundary!: { start: RotationResourceState; end: RotationResourceState }
    const roundConfig = initialResources && config.captureActionDetails ? { ...config, captureActionDetails: false } : config
    const timeline = simulateTimeline(team, steps, enemy, roundConfig, end, false, {
      teamStats, initialResources, initialActiveSlot, initialSwitchReadyTick, initialStamina,
      stopOnWarning: initialResources ? undefined : stopOnOpeningWarning,
      captureResources: (start, finish) => { boundary = { start, end: finish } },
    })
    const finalState = timeline.snapshots.at(-1)
    const stamina = carryStamina && finalState ? { value: finalState.teamStamina,
      resumeTick: Math.max(0, finalState.staminaResumeTick - timeline.totalTicks) } : undefined
    return { timeline, ...boundary, stamina, activeSlot: finalState?.activeSlot ?? initialActiveSlot,
      switchReadyTick: Math.max(0, (finalState?.switchReadyTick ?? 0) - timeline.totalTicks) }
  }

  const first = simulate(endTick)
  if (stopOnOpeningWarning && first.timeline.warnings.some(({ message }) => stopOnOpeningWarning(message))) {
    return first.timeline
  }

  let rounds = 1
  let warnings = first.timeline.warnings
  let sustainable = false
  const startHud = first.timeline.snapshots[0]
  const firstStamina = carryStamina && startHud ? { value: startHud.teamStamina, resumeTick: startHud.staminaResumeTick } : undefined
  const checkedStarts = [{ resources: first.start, slot: openingSlot, switchReadyTick: 0, stamina: firstStamina }]
  let stamina = first.stamina
  const nextOpening = (end: RotationResourceState): RotationResourceState =>
    end.map((state, index) => ({ ...state, reactor: first.start[index].reactor }))
  let openingResources = nextOpening(first.end)
  let slot = first.activeSlot
  let switchReadyTick = first.switchReadyTick
  const plannedActions = new Map(first.timeline.events.map(({ stepId, actionId }) => [stepId, actionId]))
  while (!warnings.length) {
    // Reaching a previously validated opening state proves that the same resource sequence can repeat.
    if (checkedStarts.some((start) => start.slot === slot && start.switchReadyTick === switchReadyTick &&
      Math.abs((start.stamina?.value ?? 0) - (stamina?.value ?? 0)) <= 1e-8 &&
      start.stamina?.resumeTick === stamina?.resumeTick &&
      start.resources.every((state, index) => RESOURCE_FIELDS.every(([resource]) =>
        Math.abs(state[resource] - openingResources[index][resource]) <= 1e-8)))) {
      sustainable = true
      break
    }
    if (rounds >= 16) break
    checkedStarts.push({ resources: openingResources, slot, switchReadyTick, stamina })
    const next = simulate(endTick, openingResources, slot, switchReadyTick, stamina)
    rounds++
    warnings = next.timeline.warnings
    if (!warnings.length) {
      const changed = next.timeline.events.find(({ stepId, actionId }) => plannedActions.get(stepId) !== actionId)
      if (changed) warnings = [{ tick: changed.startTick, stepId: changed.stepId,
        message: `${changed.characterName}的资源使动作变为「${changed.actionName}」` }]
    }
    openingResources = nextOpening(next.end)
    slot = next.activeSlot
    switchReadyTick = next.switchReadyTick
    stamina = next.stamina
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
  options?: {
    teamStats?: ReturnType<typeof computeTeamStats>
    stopOnOpeningWarning?: (message: string) => boolean
    carryStamina?: boolean
  },
): TimelineResult {
  const teamStats = options?.teamStats
  const effectiveConfig = configForRotation(config, settings)
  if (settings.mode === 'opening_cycle') {
    return replayOpeningCycle(team, steps, enemy, effectiveConfig, settings.cycleStartTick, teamStats)
  }
  const killHp = settings.stopAtKill ? getFiniteEnemyHp(enemy) : undefined
  const clip = (timeline: TimelineResult) => killHp === undefined ? timeline : clipTimelineToEnemyKill(timeline, killHp)
  if (settings.mode === 'single') return clip(simulateTimeline(team, steps, enemy, effectiveConfig, endTick, false, { teamStats }))
  if (settings.mode === 'repeatable' && killHp === undefined) {
    return replayRepeatableRound(team, steps, enemy, effectiveConfig, endTick, teamStats, options?.stopOnOpeningWarning, options?.carryStamina)
  }
  let result: TimelineResult
  let carryoverStable: boolean | undefined
  if (settings.mode === 'repeatable') {
    result = simulateTimeline(team, steps, enemy, effectiveConfig, endTick, false, { teamStats })
  } else {
    let applied: TimelineCarryover | undefined
    let previous: TimelineCarryover | undefined
    let next: TimelineCarryover | undefined
    const captureCarryover = (value: TimelineCarryover) => { next = value }
    result = simulateTimeline(team, steps, enemy, effectiveConfig, endTick, false, { teamStats, cyclic: true, captureCarryover })
    carryoverStable = !result.totalTicks || Boolean(next && !next.buffs.length && !next.switchReadyTick &&
      next.cooldowns.every((cooldowns) => !Object.keys(cooldowns).length) && next.quenchEnds.every((end) => end === undefined))
    const seen = new Set<string>()
    for (let round = 0; !carryoverStable && next && round < 8; round++) {
      previous = next
      const signature = JSON.stringify(previous)
      if (seen.has(signature)) break
      seen.add(signature)
      applied = previous
      result = simulateTimeline(team, steps, enemy, effectiveConfig, endTick, false, {
        teamStats, cyclic: true, carryover: previous, captureCarryover,
      })
      carryoverStable = JSON.stringify(next) === signature
    }
    if (prefixEnd !== undefined) {
      const prefix = steps.filter((step) => step.startTick < prefixEnd)
      return simulateTimeline(team, prefix, enemy, effectiveConfig, 0, false, { teamStats, cyclic: true, carryover: applied })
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
  const evaluate = (at: number, from: RotationStep[]) => {
    if (settings.mode !== 'cycle') return getAllowedForegroundActionsAtTick(team, from, enemy, config, slot, at)
    const prefix = replayRotation(team, from, enemy, config, endTick, settings, cursor)
    return getAllowedForegroundActionsFromTimeline(team, prefix, enemy, configForRotation(config, settings), slot,
      calculationTickFromVisual(at, prefix.timeStopIntervals), at)
  }
  const atCursor = evaluate(cursor, steps)
  if (!atCursor.some((item) => item.continuationReadyTick !== undefined)) return atCursor
  const prefix = steps.filter((step) => step.startTick <= cursor)
  const delayed = new Map<number, ReturnType<typeof evaluate>>()
  return atCursor.map((item) => {
    const ready = item.continuationReadyTick
    if (ready === undefined) return item
    if (!delayed.has(ready)) delayed.set(ready, evaluate(ready, prefix))
    const option = delayed.get(ready)?.find(({ action }) => action.id === item.action.id)
    return option?.allowed ? { ...option, continuationReadyTick: ready } : item
  })
}
