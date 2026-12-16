import { ACTION_MAP, CHARGE_SEGMENT_MAP } from './catalog'
import { isCynthiaAirborneLeap } from './cynthiaLeaps'
import type { ActionDef, FormulaConfig, RotationStep, TimelineEventResult, TimeStopInterval } from './types'

export const MIN_FOREGROUND_SWITCH_GAP_TICKS = 2
export const FOREGROUND_SWITCH_COOLDOWN_TICKS = 5
const COAXIAL_WINDOW_BUFFER_TICKS = 2
const LEGACY_MIN_MASK_TICKS = 5
const MIN_ACTION_CARD_TICKS = 5
const legacyMaskLimits = new Map([
  ['1504_15041005_Ultimate', 40], ['1501_15013001_Ultimate', 30], ['1501_15013002_Ultimate', 36],
])

export function getEffectiveDurationTicks(action: ActionDef, config: FormulaConfig, stepOverride?: number): number {
  const segment = CHARGE_SEGMENT_MAP.get(action.id)
  if (segment) {
    const end = segment.nextOffset ?? getEffectiveDurationTicks(segment.source, config, stepOverride)
    return Math.max(1, end - segment.offset)
  }
  if (isCynthiaAirborneLeap(action.id) || action.dodgeStaminaSpendTick !== undefined) return action.durationTicks
  const minimum = (action.chargeTicks ?? 0) + 1
  if (stepOverride !== undefined && Number.isFinite(stepOverride) && stepOverride > 0) return Math.max(minimum, Math.round(stepOverride))
  if (action.durationSource === 'measured' || action.durationSource === 'unpacked_clock') return action.durationTicks
  const hitstopTicks = config.includeHitstopInDuration ? Math.round(action.hitstopSec * 10) : 0
  return Math.max(2, action.durationTicks + hitstopTicks)
}

export function isActionDurationEstimated(action: ActionDef): boolean {
  return action.durationTimingEstimated ?? (action.durationSource === 'placeholder' || action.durationSource === 'unpacked_estimate')
}

export function getComboActionDurationTicks(action: ActionDef, config: FormulaConfig, nextAction?: ActionDef): number {
  return nextAction?.followUpWindows?.[action.id]?.preferred ?? getEffectiveDurationTicks(action, config)
}

export function getActionFollowUpOffset(
  action: ActionDef | undefined,
  previous: Pick<RotationStep, 'slot' | 'startTick' | 'actionId'> | undefined,
  slot: number,
  startTick: number,
): number | undefined {
  if (!previous || previous.slot !== slot) return
  const window = action?.followUpWindows?.[previous.actionId]
  const offset = startTick - previous.startTick
  if (!window) return
  if (window.end === window.start + 1 ? offset === window.start : offset >= window.start && offset < window.end) return offset
}

export function getChargeDurationTicks(action: ActionDef | undefined, durationTicks: number): number {
  return Math.min(action?.chargeTicks ?? 0, Math.max(0, durationTicks - 1))
}

export function getEstimatedDirectHitTimings(action: ActionDef, durationTicks: number) {
  const packets = action.estimatedDirectHits
  if (!packets?.length) return undefined

  const charge = getChargeDurationTicks(action, durationTicks)
  const activeDuration = Math.max(0, durationTicks - charge)
  return packets.map((packet, index) => {
    const fraction = packets.length === 1 ? 0.5 : 0.25 + 0.5 * index / (packets.length - 1)
    return { ...packet, tick: charge + Math.round(fraction * activeDuration) }
  })
}

function usesChargeSwitchWindow(action?: ActionDef): boolean {
  return Boolean(action && (action.chargeTicks || action.chargeStages?.length ||
    (action.skillType === 'ChargeAttack' && (action.chargeTicks !== 0 || CHARGE_SEGMENT_MAP.has(action.id)))))
}

export function getForegroundReleaseTicks(action: ActionDef | undefined, duration: number, requested = 0): number {
  if (action?.locksForeground || action?.skillType === 'Ultimate' || action?.skillType === 'Execution') {
    return Math.max(requested, duration)
  }
  const charge = getChargeDurationTicks(action, duration)
  if (charge && !action?.coaxialWindows?.length) {
    return Math.max(requested, Math.min(duration, charge + MIN_FOREGROUND_SWITCH_GAP_TICKS))
  }
  if (action?.foregroundReleaseTicks !== undefined) return Math.max(requested, Math.min(duration, action.foregroundReleaseTicks))
  for (const [start, end] of action?.coaxialWindows ?? []) {
    if (!usesChargeSwitchWindow(action)) {
      const release = start + COAXIAL_WINDOW_BUFFER_TICKS
      // Once a normal action can be handed off, its remaining animation does not close the handoff.
      if (start < end && release < duration) return Math.max(requested, release)
      continue
    }
    const tick = Math.max(requested, start + COAXIAL_WINDOW_BUFFER_TICKS)
    if (tick < end && tick < duration) return tick
  }
  return Math.max(requested, duration)
}

export function getForegroundReleaseMarkTicks(action: ActionDef, duration: number): number | undefined {
  const release = getForegroundReleaseTicks(action, duration)
  return release > COAXIAL_WINDOW_BUFFER_TICKS && release < duration ? release : undefined
}

export function nextSwitchReadyTick(readyTick: number, tick: number, switched: boolean, action?: Pick<ActionDef, 'skillType'>) {
  // Layout callers walk completed spans. Live replay schedules the reset at the end instead.
  if (action?.skillType === 'Ultimate') return 0
  return switched ? tick + FOREGROUND_SWITCH_COOLDOWN_TICKS : readyTick
}

export function switchInputReadyTick(readyTick: number, action?: Pick<ActionDef, 'skillType'>) {
  return readyTick > 0 && action?.skillType === 'Ultimate' ? readyTick + 1 : readyTick
}

interface VisualSpan {
  step: RotationStep
  endTick: number
  releaseTick: number
  duration: number
  foregroundEndTick?: number
}

export interface VisualTimeline {
  spans: Map<string, VisualSpan>
  intervals: TimeStopInterval[]
  lastSpan?: VisualSpan
  initialSlot?: number
}

export function isPersistentChannel(action?: ActionDef): boolean {
  // Ashley's full sweep and every partial sweep use the same normalized skill ID.
  return (action?.characterId === '1501' && action.skillId === '15014101') ||
    (action?.characterId === '1507' && action.skillId === '15074001')
}

export function usesVisualTimeline(steps: readonly RotationStep[]): boolean {
  return steps.some((step) => step.timeBasis !== undefined)
}

export function appendVisualStep(layout: VisualTimeline, step: RotationStep, config: FormulaConfig, nextStart = Infinity) {
  const action = ACTION_MAP.get(step.actionId)
  const duration = action ? getEffectiveDurationTicks(action, config, step.durationTicksOverride) : 10
  const start = step.startTick
  const previous = layout.lastSpan ?? [...layout.spans.values()].at(-1)
  if (previous && previous.step.slot !== step.slot && start < previous.endTick) {
    const previousAction = ACTION_MAP.get(previous.step.actionId)
    const offset = start - (previous.endTick - previous.duration)
    if (getForegroundReleaseTicks(previousAction, previous.duration, offset) <= offset) {
      previous.foregroundEndTick = start
    }
  }
  if (action?.followUpWindows) {
    if (previous && getActionFollowUpOffset(action, previous.step, step.slot, start) !== undefined) {
      previous.duration = Math.min(previous.duration, start - previous.step.startTick)
      previous.endTick = Math.min(previous.endTick, start)
      previous.releaseTick = Math.min(previous.releaseTick, previous.endTick)
    }
  }
  const legacy = step.timeBasis === 'visual'
  const maxMask = (legacy ? legacyMaskLimits.get(step.actionId) : action?.timeStopMaskTicks) ?? 0
  const minimum = legacy ? LEGACY_MIN_MASK_TICKS : 0
  let mask = 0
  if (maxMask > 0) {
    let covered = minimum
    for (const span of layout.spans.values()) {
      const prior = ACTION_MAP.get(span.step.actionId)
      const priorMask = legacy ? legacyMaskLimits.has(span.step.actionId) : prior?.timeStopMaskTicks
      if (span.step.slot !== step.slot && span.step.startTick < start && !priorMask && !prior?.locksForeground) {
        covered = Math.max(covered, span.endTick - start)
      }
    }
    mask = Math.min(maxMask, covered, Math.max(minimum, nextStart - start))
    if (mask > 0) layout.intervals.push({ stepId: step.id, startTick: start, endTick: start + mask })
  }
  const span = {
    step,
    endTick: start + mask + duration,
    releaseTick: start + mask + getForegroundReleaseTicks(action, duration),
    duration,
  }
  layout.spans.set(step.id, span)
  layout.lastSpan = span
  return span
}

export function buildVisualTimeline(steps: readonly RotationStep[], config: FormulaConfig, initialSlot?: number): VisualTimeline {
  const layout: VisualTimeline = { spans: new Map(), intervals: [], initialSlot }
  const ordered = [...steps].sort((a, b) => a.startTick - b.startTick)
  ordered.forEach((step, index) => appendVisualStep(layout, step, config, ordered[index + 1]?.startTick))
  return layout
}

/** Move conflicting actions to a legal start while retaining the recorded gaps that follow. */
export function alignCoaxialSwitches(steps: RotationStep[], config: FormulaConfig, initialSlot?: number) {
  const visual = usesVisualTimeline(steps)
  const spans = visual ? buildVisualTimeline(steps, config).spans : undefined
  const alignedLayout: VisualTimeline = { spans: new Map(), intervals: [] }
  const ordered = [...steps].sort((a, b) => a.startTick - b.startTick)
  let delay = 0
  let switchReadyTick = 0
  const channelEnds = new Map<number, number>()
  let previous: RotationStep | undefined
  const aligned = ordered.map((step) => {
    const action = ACTION_MAP.get(step.actionId)
    const from = previous?.slot ?? initialSlot
    const switched = from !== undefined && from !== step.slot
    if (isPersistentChannel(action)) delay = Math.max(delay, (channelEnds.get(step.slot) ?? 0) - step.startTick)
    if (previous && switched) {
      const priorAction = ACTION_MAP.get(previous.actionId)
      if (switchReadyTick > 0) {
        const ready = visualTickFromCalculation(switchInputReadyTick(switchReadyTick, action), alignedLayout.intervals)
        delay = Math.max(delay, ready - step.startTick)
      }
      const span = alignedLayout.spans.get(previous.id) ?? spans?.get(previous.id)
      const duration = span?.duration ?? (priorAction ? getEffectiveDurationTicks(priorAction, config, previous.durationTicksOverride) : 10)
      const start = previous.startTick + (span ? span.endTick - duration - span.step.startTick : 0)
      const offset = step.startTick + delay - start
      delay += getForegroundReleaseTicks(priorAction, duration, offset) - offset
    } else if (previous) {
      const priorAction = ACTION_MAP.get(previous.actionId)
      const start = step.startTick + delay
      const followsUp = getActionFollowUpOffset(action, previous, step.slot, start) !== undefined
      const weaves = (action?.canWeaveIntoBasic && priorAction?.skillType === 'BasicAttack' && start > previous.startTick) ||
        (priorAction?.canWeaveIntoBasic && action?.skillType === 'BasicAttack')
      if (priorAction && !followsUp && !weaves) {
        const end = alignedLayout.spans.get(previous.id)?.endTick ??
          previous.startTick + getEffectiveDurationTicks(priorAction, config, previous.durationTicksOverride)
        delay = Math.max(delay, end - step.startTick)
      }
    }
    const moved = delay ? { ...step, startTick: step.startTick + delay } : step
    const tick = calculationTickFromVisual(moved.startTick, alignedLayout.intervals)
    switchReadyTick = nextSwitchReadyTick(switchReadyTick, tick, switched, action)
    const span = visual && appendVisualStep(alignedLayout, moved, config)
    const end = span ? span.endTick : moved.startTick + (action ? getEffectiveDurationTicks(action, config, step.durationTicksOverride) : 10)
    if (isPersistentChannel(action)) channelEnds.set(step.slot, end)
    previous = moved
    return moved
  })
  return { steps: delay ? aligned : steps, delay }
}

/** Legacy axes and search results use battle ticks. Only the editor's visual coordinates are saved on new axes. */
export function toVisualRotationSteps(steps: readonly RotationStep[], config: FormulaConfig): RotationStep[] {
  if (steps.some(({ timeBasis }) => timeBasis === 'display')) return steps.map((step) => ({ ...step, timeBasis: 'display' }))
  const legacyIntervals = usesVisualTimeline(steps) ? buildVisualTimeline(steps, config).intervals : []
  const layout: VisualTimeline = { spans: new Map(), intervals: [] }
  let displayOffset = 0
  return [...steps].sort((a, b) => a.startTick - b.startTick).map((step) => {
    const projected: RotationStep = {
      ...step, timeBasis: 'display', startTick: calculationTickFromVisual(step.startTick, legacyIntervals) + displayOffset,
    }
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

/** Reserve readable card space without adding any combat time or time-stop intervals. */
export function buildTimelineCardLayout(events: readonly TimelineEventResult[]) {
  const bounds = new Array<{ start: number; end: number }>(events.length)
  const handoffs = new Map<string, { tick: number; nextStepId: string }>()
  const nextBySlot = new Map<number, TimelineEventResult>()
  let next: TimelineEventResult | undefined
  let nextSwitch: TimelineEventResult | undefined
  for (let order = events.length - 1; order >= 0; order--) {
    const event = events[order]
    const start = event.visualStartTick ?? event.startTick
    const fullEnd = event.visualEndTick ?? event.endTick
    const nextOnTrack = nextBySlot.get(event.slot)
    const nextStart = nextOnTrack && (nextOnTrack.visualStartTick ?? nextOnTrack.startTick)
    let end = fullEnd
    if (nextStart !== undefined && (event.warnings.length || nextOnTrack?.warnings.length)) {
      end = Math.min(end, nextStart)
    }
    if (!event.warnings.length) {
      const action = ACTION_MAP.get(event.actionId)
      if (next && next.slot !== event.slot) nextSwitch = next
      if (nextSwitch) {
        const switchTick = nextSwitch.visualStartTick ?? nextSwitch.startTick
        const offset = switchTick - start
        const detached = switchTick < fullEnd && getForegroundReleaseTicks(action, fullEnd - start, offset) <= offset
        if (detached && nextSwitch === next && nextSwitch.slot !== event.slot) {
          handoffs.set(event.stepId, { tick: switchTick, nextStepId: nextSwitch.stepId })
        }
        // Keep the full card across teammate tracks and leave room for the next card on this track.
        if (detached && nextStart !== undefined && switchTick <= nextStart) end = Math.min(end, nextStart)
      }
      next = event
    }
    nextBySlot.set(event.slot, event)
    bounds[order] = { start, end }
  }
  const padding = bounds.flatMap(({ start, end }, order) => {
    const width = MIN_ACTION_CARD_TICKS - (end - start)
    return width > 0 ? [{ tick: end, width, order }] : []
  }).sort((a, b) => a.tick - b.tick || a.order - b.order)
  const toCanvas = (tick: number, beforeOrder = Infinity) => tick + padding.reduce((offset, item) =>
    offset + (item.tick < tick || (item.tick === tick && item.order < beforeOrder) ? item.width : 0), 0)
  const fromCanvas = (canvasTick: number) => {
    let offset = 0
    for (const item of padding) {
      const start = item.tick + offset
      if (canvasTick <= start) break
      if (canvasTick <= start + item.width) return item.tick
      offset += item.width
    }
    return canvasTick - offset
  }
  const cards = new Map(events.map((event, order) => {
    const { start: startTick, end: endTick } = bounds[order]
    const start = toCanvas(startTick, order)
    const end = toCanvas(endTick, -Infinity)
    return [event.stepId, { start, width: Math.max(MIN_ACTION_CARD_TICKS, end - start) }]
  }))
  return { cards, handoffs, toCanvas, fromCanvas }
}

export function getEarliestVisualStart(layout: VisualTimeline, slot: number, requested = 0, useCoaxialWindows = true, nextAction?: ActionDef): number {
  let earliest = requested
  let previous: VisualSpan | undefined
  let switchReadyTick = 0
  const last = nextAction?.followUpWindows ? [...layout.spans.values()].at(-1) : undefined
  for (const span of layout.spans.values()) {
    const priorAction = ACTION_MAP.get(span.step.actionId)
    const fromSlot = previous?.step.slot ?? layout.initialSlot
    if (priorAction?.skillType === 'Ultimate') switchReadyTick = 0
    else if (fromSlot !== undefined && fromSlot !== span.step.slot) {
      switchReadyTick = calculationTickFromVisual(span.step.startTick, layout.intervals) + FOREGROUND_SWITCH_COOLDOWN_TICKS
    }
    const sameSlot = span.step.slot === slot
    const canWeave = sameSlot && nextAction?.canWeaveIntoBasic && priorAction?.skillType === 'BasicAttack' &&
      requested > span.step.startTick && requested < span.endTick
    const offhand = sameSlot && priorAction?.canWeaveIntoBasic && nextAction?.skillType === 'BasicAttack'
    const canLink = span === last && getActionFollowUpOffset(nextAction, span.step, slot, requested) !== undefined
    if (!canWeave && !offhand && !canLink) {
      const repeat = sameSlot && isPersistentChannel(nextAction) && nextAction?.skillId === priorAction?.skillId
      const locksUntilEnd = sameSlot || (!useCoaxialWindows && priorAction?.coaxialWindows)
      earliest = Math.max(earliest, repeat ? span.endTick :
        locksUntilEnd ? span.foregroundEndTick ?? span.endTick : span.releaseTick)
    }
    previous = span
  }
  if ((previous?.step.slot ?? layout.initialSlot) !== slot && switchReadyTick > 0) {
    earliest = Math.max(earliest, visualTickFromCalculation(switchInputReadyTick(switchReadyTick, nextAction), layout.intervals))
  }
  if (useCoaxialWindows && previous && previous.step.slot !== slot && earliest < previous.endTick) {
    const action = ACTION_MAP.get(previous.step.actionId)
    if (action?.coaxialWindows) {
      const start = previous.endTick - previous.duration
      return start + getForegroundReleaseTicks(action, previous.duration, earliest - start)
    }
  }
  return earliest
}

export function moveSelectedStepEarlier(
  steps: RotationStep[], config: FormulaConfig, selectedId: string | null, initialSlot?: number,
): { steps: RotationStep[]; shift: number; startTick: number; endShift: number } | null {
  if (!selectedId) return null
  const ordered = [...steps].sort((a, b) => a.startTick - b.startTick)
  const index = ordered.findIndex((step) => step.id === selectedId)
  if (index < 0) return null
  const selected = ordered[index]
  const prefix = ordered.slice(0, index)
  const layout = buildVisualTimeline(prefix, config, initialSlot)
  const startTick = getEarliestVisualStart(layout, selected.slot, 0, true, ACTION_MAP.get(selected.actionId))
  const shift = selected.startTick - startTick
  if (shift <= 0) return null
  const previousMasks = new Map(buildVisualTimeline(ordered, config).intervals
    .map((interval) => [interval.stepId, interval.endTick - interval.startTick]))
  let endShift = -shift
  const moved = ordered.slice(index).map((step) => {
    const proposedStart = step.startTick + endShift
    const legalStart = getEarliestVisualStart(layout, step.slot, proposedStart, true, ACTION_MAP.get(step.actionId))
    // A later action may share a lane with a lingering action in the fixed prefix.
    endShift += legalStart - proposedStart
    const movedStep = { ...step, startTick: legalStart }
    const count = layout.intervals.length
    appendVisualStep(layout, movedStep, config)
    const last = layout.intervals.at(-1)
    const width = layout.intervals.length > count && last ? last.endTick - last.startTick : 0
    endShift += width - (previousMasks.get(step.id) ?? 0)
    return movedStep
  })
  return { steps: [...prefix, ...moved], shift, startTick, endShift }
}
