import { CHARACTER_MAP, isBreakRole } from './catalog'
import { clipTimelineToEnemyKill, getFiniteEnemyHp } from './enemyKill'
import { getFirstStunEndTick } from './stun'
import { computeTeamStats } from './stats'
import { getAllowedForegroundActionsAtTick, getAllowedForegroundActionsFromTimeline, getHudStateAtTick, simulateTimeline } from './timeline'
import type { TimelineCarryover } from './timeline'
import { calculationTickFromVisual, visualEndTickForBattleDuration } from './timelineTiming'
import type {
  EnemyDef, FormulaConfig, RotationObjective, RotationResource, RotationResourceBalance, RotationResourceState,
  RotationSettings, RotationStep, TeamMemberBuild, TimelineResult,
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
  return team.flatMap(({ slot, characterId }) => characterId && CHARACTER_MAP.has(characterId)
    ? RESOURCE_FIELDS.filter(([, , max]) => max === 'reactorMax' || start[max][slot] > 0).map(([resource, field]) => ({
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

  let first = simulate(endTick)
  if (stopOnOpeningWarning && first.timeline.warnings.some(({ message }) => stopOnOpeningWarning(message))) {
    return first.timeline
  }
  const recovery = teamUsesStunWindow(team) ? getFirstStunEndTick(first.timeline.snapshots) : 0
  if (recovery > first.timeline.totalTicks) {
    endTick = visualEndTickForBattleDuration(steps, config, recovery)
    first = simulate(endTick)
  }
  endTick = visualEndTickForBattleDuration(steps, config, first.timeline.totalTicks)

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
