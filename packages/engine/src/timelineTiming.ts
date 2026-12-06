import { ACTION_MAP } from './catalog'
import type { ActionDef, FormulaConfig, RotationStep, TimeStopInterval } from './types'

export const MIN_FOREGROUND_SWITCH_GAP_TICKS = 2
const MIN_TIME_STOP_TICKS = 5

export function getEffectiveDurationTicks(action: ActionDef, config: FormulaConfig, stepOverride?: number): number {
  if (stepOverride !== undefined && Number.isFinite(stepOverride) && stepOverride > 0) return Math.round(stepOverride)
  const override = config.durationOverrides[action.id]
  if (Number.isFinite(override) && override > 0) return Math.round(override)
  if (action.durationSource === 'measured') return action.durationTicks
  const hitstopTicks = config.includeHitstopInDuration ? Math.round(action.hitstopSec * 10) : 0
  return Math.max(2, action.durationTicks + hitstopTicks)
}

export function getChargeDurationTicks(action: ActionDef | undefined, durationTicks: number): number {
  return Math.min(action?.chargeTicks ?? 0, Math.max(0, durationTicks - 1))
}

export function getForegroundReleaseTicks(action: ActionDef | undefined, duration: number): number {
  if (action?.skillType === 'Ultimate' || action?.skillType === 'Execution') return duration
  const charge = getChargeDurationTicks(action, duration)
  if (charge) return Math.min(duration, charge + MIN_FOREGROUND_SWITCH_GAP_TICKS)
  return Math.min(duration, action?.foregroundReleaseTicks ?? duration)
}

interface VisualSpan {
  step: RotationStep
  endTick: number
  releaseTick: number
}

export interface VisualTimeline {
  spans: Map<string, VisualSpan>
  intervals: TimeStopInterval[]
}

export function usesVisualTimeline(steps: readonly RotationStep[]): boolean {
  return steps.some((step) => step.timeBasis === 'visual')
}

export function appendVisualStep(layout: VisualTimeline, step: RotationStep, config: FormulaConfig, nextStart = Infinity) {
  const action = ACTION_MAP.get(step.actionId)
  const duration = action ? getEffectiveDurationTicks(action, config, step.durationTicksOverride) : 10
  const start = step.startTick
  const maxMask = action?.timeStopMaskTicks ?? 0
  let mask = 0
  if (maxMask > 0) {
    let covered = MIN_TIME_STOP_TICKS
    for (const span of layout.spans.values()) {
      if (span.step.slot !== step.slot && span.step.startTick < start && !ACTION_MAP.get(span.step.actionId)?.timeStopMaskTicks) {
        covered = Math.max(covered, span.endTick - start)
      }
    }
    mask = Math.min(maxMask, covered, Math.max(MIN_TIME_STOP_TICKS, nextStart - start))
    layout.intervals.push({ stepId: step.id, startTick: start, endTick: start + mask })
  }
  const span = {
    step,
    endTick: start + mask + duration,
    releaseTick: start + mask + getForegroundReleaseTicks(action, duration),
  }
  layout.spans.set(step.id, span)
  return span
}

export function buildVisualTimeline(steps: readonly RotationStep[], config: FormulaConfig): VisualTimeline {
  const layout: VisualTimeline = { spans: new Map(), intervals: [] }
  const ordered = [...steps].sort((a, b) => a.startTick - b.startTick)
  ordered.forEach((step, index) => appendVisualStep(layout, step, config, ordered[index + 1]?.startTick))
  return layout
}

/** Legacy axes and search results use battle ticks. Only the editor's visual coordinates are saved on new axes. */
export function toVisualRotationSteps(steps: readonly RotationStep[], config: FormulaConfig): RotationStep[] {
  if (usesVisualTimeline(steps)) return steps.map((step) => ({ ...step, timeBasis: 'visual' }))
  const layout: VisualTimeline = { spans: new Map(), intervals: [] }
  let displayOffset = 0
  return [...steps].sort((a, b) => a.startTick - b.startTick).map((step) => {
    const projected: RotationStep = { ...step, timeBasis: 'visual', startTick: step.startTick + displayOffset }
    const previousCount = layout.intervals.length
    appendVisualStep(layout, projected, config)
    if (layout.intervals.length > previousCount) {
      const interval = layout.intervals.at(-1)!
      displayOffset += interval.endTick - interval.startTick
    }
    return projected
  })
}

export function calculationTickFromVisual(tick: number, intervals: readonly TimeStopInterval[] = []): number {
  let coveredUntil = 0
  let paused = 0
  for (const { startTick, endTick } of intervals) {
    paused += Math.max(0, Math.min(tick, endTick) - Math.max(coveredUntil, startTick))
    coveredUntil = Math.max(coveredUntil, endTick)
  }
  return tick - paused
}

export function visualTickFromCalculation(
  tick: number, intervals: readonly TimeStopInterval[] = [], side: 'before' | 'after' = 'after',
): number {
  let visual = tick
  let coveredUntil = 0
  for (const { startTick, endTick } of intervals) {
    const start = Math.max(coveredUntil, startTick)
    if (visual > start || (visual === start && side === 'after')) visual += Math.max(0, endTick - start)
    coveredUntil = Math.max(coveredUntil, endTick)
  }
  return visual
}

export function visualEndTickForBattleDuration(steps: RotationStep[], config: FormulaConfig, battleEnd: number): number {
  return usesVisualTimeline(steps)
    ? visualTickFromCalculation(battleEnd, buildVisualTimeline(steps, config).intervals)
    : battleEnd
}

export function getEarliestVisualStart(layout: VisualTimeline, slot: number): number {
  let earliest = 0
  for (const span of layout.spans.values()) {
    earliest = Math.max(earliest, span.step.slot === slot ? span.endTick : span.releaseTick)
  }
  return earliest
}

export function moveSelectedStepEarlier(
  steps: RotationStep[], config: FormulaConfig, selectedId: string | null,
): { steps: RotationStep[]; shift: number; startTick: number } | null {
  if (!selectedId) return null
  const ordered = [...steps].sort((a, b) => a.startTick - b.startTick)
  const index = ordered.findIndex((step) => step.id === selectedId)
  if (index < 0) return null
  const selected = ordered[index]
  const prefix = ordered.slice(0, index)
  const startTick = getEarliestVisualStart(buildVisualTimeline(prefix, config), selected.slot)
  const shift = selected.startTick - startTick
  if (shift <= 0) return null
  const moved = ordered.slice(index).map((step) => ({ ...step, startTick: step.startTick - shift }))
  return { steps: [...prefix, ...moved], shift, startTick }
}
