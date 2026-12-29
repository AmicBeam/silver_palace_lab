import { ACTION_MAP, CHARGE_SEGMENT_MAP, OLD_ASHLEY_PURSUIT_STEP, SWITCH_CHARACTER_ACTION_ID, getExplicitReleaseActionId, getInputReleaseActionId } from './catalog'
import { isCynthiaAirborneLeap } from './cynthiaLeaps'
import { ALF_MORGANE_ENTRY, ALF_SLIDE, ALF_SLIDE_SWITCH, isAlfSlideSwitchWindow } from './alfActions'
import { createDefaultFormulaConfig } from './equipmentCatalog'
import { getContinuationReadyTicks, getProfileDurationTicks } from './actionTimingProfiles'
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
  if (action.id === SWITCH_CHARACTER_ACTION_ID) return 0
  const segment = CHARGE_SEGMENT_MAP.get(action.id)
  if (segment) {
    const end = segment.nextOffset ?? getEffectiveDurationTicks(segment.source, config, stepOverride)
    return Math.max(1, end - segment.offset)
  }
  if (isCynthiaAirborneLeap(action.id) || action.dodgeStaminaSpendTick !== undefined) return action.durationTicks
  if (action.skillType === 'Ultimate' && action.timeStopMaskTicks !== undefined && action.durationTicks === 0) return 0
  const minimum = (action.chargeTicks ?? 0) + 1
  if (stepOverride !== undefined && Number.isFinite(stepOverride) && stepOverride > 0) return Math.max(minimum, Math.round(stepOverride))
  const profiled = getProfileDurationTicks(action, config)
  if (profiled !== undefined) return profiled
  if (action.durationSource === 'measured' || action.durationSource === 'unpacked_clock') return action.durationTicks
  const hitstopTicks = config.includeHitstopInDuration ? Math.round(action.hitstopSec * 10) : 0
  return Math.max(2, action.durationTicks + hitstopTicks)
}

export function getStepDurationTicks(action: ActionDef, config: FormulaConfig, step: RotationStep): number {
  if (step.timeBasis === 'battle' && action.skillType === 'Execution') return 0
  return getActionExitTicks(action, config, step) ?? getEffectiveDurationTicks(action, config, step.durationTicksOverride)
}

export function getDetachPointTicks(action: ActionDef | undefined, config: FormulaConfig, step: RotationStep): number | undefined {
  if (!action || CHARGE_SEGMENT_MAP.has(action.id) || isPersistentChannel(action)) return
  const duration = getEffectiveDurationTicks(action, config, step.durationTicksOverride)
  const release = getForegroundReleaseTicks(action, duration)
  if (release > 0 && release < duration) return release
}

export function getDetachDurationTicks(action: ActionDef | undefined, config: FormulaConfig, step: RotationStep) {
  return step.detachAtRelease && step.interruptAtTicks === undefined ? getDetachPointTicks(action, config, step) : undefined
}

export function getInterruptRangeTicks(action: ActionDef | undefined, config: FormulaConfig, step: RotationStep) {
  if (!action || CHARGE_SEGMENT_MAP.has(action.id) || isPersistentChannel(action) || action.locksForeground ||
      (action.skillType !== 'BasicAttack' && action.skillType !== 'SelfSkill' &&
        action.skillType !== 'ChargeAttack' && action.skillType !== 'ChainSkill') ||
      (!action.directHitTimings?.length && !action.estimatedDirectHits?.length && action.hitCount > 0)) return
  const min = (action.chargeTicks ?? 0) + 1
  const max = getEffectiveDurationTicks(action, config, step.durationTicksOverride) - 1
  if (min <= max) return { min, max }
}

export function getInterruptDurationTicks(action: ActionDef | undefined, config: FormulaConfig, step: RotationStep) {
  const tick = step.interruptAtTicks
  if (tick === undefined || !Number.isInteger(tick)) return
  const range = getInterruptRangeTicks(action, config, step)
  if (range && tick >= range.min && tick <= range.max) return tick
}

export function getActionExitTicks(action: ActionDef | undefined, config: FormulaConfig, step: RotationStep) {
  return getInterruptDurationTicks(action, config, step) ?? getDetachDurationTicks(action, config, step)
}

export function isDetachFollowUp(action: ActionDef | undefined): boolean {
  return action?.skillType === 'Execution' || action?.skillType === 'Ultimate' || action?.skillType === 'Dodge'
}

export function isActionDurationEstimated(action: ActionDef): boolean {
  return action.durationTimingEstimated ?? (action.durationSource === 'placeholder' || action.durationSource === 'unpacked_estimate')
}

export function getComboActionDurationTicks(action: ActionDef, config: FormulaConfig, nextAction?: ActionDef): number {
  return nextAction?.followUpWindows?.[action.id]?.preferred ??
    Math.max(getEffectiveDurationTicks(action, config), getContinuationReadyTicks(action, nextAction, config))
}

export function getContinuationReadyAt(
  previous: Pick<RotationStep, 'actionId' | 'startTick'> | undefined, next: ActionDef | undefined,
  config: Pick<FormulaConfig, 'includeHitstopInDuration'>,
) {
  if (!previous) return 0
  const offset = getContinuationReadyTicks(ACTION_MAP.get(previous.actionId), next, config)
  return offset ? previous.startTick + offset : 0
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
    return { ...packet, tick: Math.max(action.hitSpawnTicks?.[index] ?? 0, charge + Math.round(fraction * activeDuration)) }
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
  const releasedCharge = action.skillType === 'ChargeAttack' && action.chargeTicks === 0 &&
    (action.foregroundReleaseTicks === release || action.coaxialWindows?.[0]?.[0] === 0)
  return release < duration && (release > COAXIAL_WINDOW_BUFFER_TICKS || releasedCharge) ? release : undefined
}

export function nextSwitchReadyTick(readyTick: number, tick: number, switched: boolean,
  action?: Pick<ActionDef, 'skillType'> & Partial<Pick<ActionDef, 'id'>>) {
  // Layout callers walk completed spans. Live replay schedules the reset at the end instead.
  if (action?.skillType === 'Ultimate' || action?.id === ALF_MORGANE_ENTRY) return 0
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
  cardEndTick: number
  includeHitstopInDuration: boolean
}

export interface VisualTimeline {
  spans: Map<string, VisualSpan>
  intervals: TimeStopInterval[]
  initialSlot?: number
}

export function isPersistentChannel(action?: ActionDef): boolean {
  // Ashley's full sweep and every partial sweep use the same normalized skill ID.
  return (action?.characterId === '1501' && action.skillId === '15014101') ||
    (action?.characterId === '1507' && action.skillId === '15074001')
}

export function usesVisualTimeline(steps: readonly RotationStep[]): boolean {
  return steps.some(({ timeBasis }) => timeBasis === 'display' || timeBasis === 'visual')
}

function canBeCoveredByTimeStop(actionId: string, legacy = false): boolean {
  const action = ACTION_MAP.get(actionId)
  const hasOwnMask = legacy ? legacyMaskLimits.has(actionId) : action?.timeStopMaskTicks !== undefined
  return actionId !== SWITCH_CHARACTER_ACTION_ID && !hasOwnMask && !action?.locksForeground && action?.skillType !== 'Execution'
}

export function appendVisualStep(layout: VisualTimeline, step: RotationStep, config: FormulaConfig, nextStart = Infinity,
  executionStopsClock = true, chargeSlowsClock = true) {
  const action = ACTION_MAP.get(step.actionId)
  const exit = getActionExitTicks(action, config, step)
  const fullDuration = exit ?? (action ? getEffectiveDurationTicks(action, config, step.durationTicksOverride) : 10)
  const start = step.startTick
  const legacy = step.timeBasis === 'visual'
  const executionPause = executionStopsClock && !legacy && action?.skillType === 'Execution'
  const duration = executionPause ? 0 : fullDuration
  const maxMask = (legacy ? legacyMaskLimits.get(step.actionId) : action?.timeStopMaskTicks) ?? 0
  const minimum = legacy ? LEGACY_MIN_MASK_TICKS : 0
  let mask = executionPause ? fullDuration : 0
  if (!executionPause && maxMask > 0) {
    let covered = minimum
    for (const span of layout.spans.values()) {
      if (span.step.slot !== step.slot && span.step.startTick < start &&
          canBeCoveredByTimeStop(span.step.actionId, legacy)) {
        covered = Math.max(covered, span.endTick - start)
      }
    }
    mask = Math.min(maxMask, covered, Math.max(minimum, nextStart - start))
  }
  if (mask > 0) layout.intervals.push({ stepId: step.id, startTick: start, endTick: start + mask,
    ...(executionPause && { execution: true }) })
  const slowRate = action?.slowChargeRate
  if (chargeSlowsClock && slowRate !== undefined) {
    // Each slice keeps animation moving while the quantized battle clock stays on the same tick.
    let pausedFrom: number | undefined
    const hold = Math.min(action?.chargeTicks ?? 0, fullDuration)
    for (let offset = 0; offset <= hold; offset++) {
      const advances = offset === hold || Math.round((offset + 1) * slowRate) > Math.round(offset * slowRate)
      if (!advances) pausedFrom ??= offset
      else if (pausedFrom !== undefined) {
        layout.intervals.push({ stepId: step.id, startTick: start + pausedFrom, endTick: start + offset, slowRate })
        pausedFrom = undefined
      }
    }
  }
  const span = {
    step,
    endTick: start + mask + duration,
    releaseTick: start + mask + getForegroundReleaseTicks(action, duration),
    cardEndTick: executionPause ? start + mask : start + mask + Math.max(duration, getActionCardTicks(action, config, step)),
    duration,
    includeHitstopInDuration: config.includeHitstopInDuration,
  }
  layout.spans.set(step.id, span)
  return span
}

/** Turn deliberate early inputs into fixed-duration actions before placing cards. */
export function resolveActionTiming(steps: RotationStep[]): RotationStep[] {
  if (steps.some(({ actionId }) => actionId === OLD_ASHLEY_PURSUIT_STEP)) {
    const previousBySlot = new Map<number, string>()
    steps = steps.flatMap((step) => {
      const previous = previousBySlot.get(step.slot)
      previousBySlot.set(step.slot, step.actionId)
      if (step.actionId === OLD_ASHLEY_PURSUIT_STEP) return []
      if (previous === OLD_ASHLEY_PURSUIT_STEP && step.actionId === '1501_15011141_BasicAttack') {
        return [{ ...step, actionId: '1501_15011141_quick_BasicAttack' }]
      }
      return [step]
    })
  }
  let resolved: RotationStep[] | undefined
  for (const [index, step] of steps.entries()) {
    if (step.detachAtRelease || step.interruptAtTicks !== undefined) continue
    const next = steps[index + 1]
    const explicitRelease = step.durationTicksOverride === undefined
      ? undefined : getExplicitReleaseActionId(step.actionId, step.durationTicksOverride)
    const inputRelease = next?.slot === step.slot && ACTION_MAP.get(next.actionId)?.followUpWindows
      ? getInputReleaseActionId(step.actionId, next.actionId, next.startTick - step.startTick)
      : undefined
    const previous = steps[index - 1]
    const slideSwitch = step.actionId === ALF_SLIDE && next && next.slot !== step.slot &&
      (!previous || previous.slot === step.slot) && isAlfSlideSwitchWindow(next.startTick - step.startTick)
    const actionId = explicitRelease ?? inputRelease ?? (slideSwitch ? ALF_SLIDE_SWITCH : undefined)
    if (actionId) {
      resolved ??= steps.slice()
      resolved[index] = { ...step, actionId, durationTicksOverride: undefined }
    }
  }
  return resolved ?? steps
}

export function buildVisualTimeline(steps: readonly RotationStep[], config: FormulaConfig, initialSlot?: number,
  rejectedClockActions?: ReadonlySet<string>, executionStopsClock = true): VisualTimeline {
  const layout: VisualTimeline = { spans: new Map(), intervals: [], initialSlot }
  const ordered = resolveActionTiming([...steps].sort((a, b) => a.startTick - b.startTick))
  const nextActions = new Array<number | undefined>(ordered.length)
  let nextAction: number | undefined
  for (let index = ordered.length - 1; index >= 0; index--) {
    nextActions[index] = nextAction
    if (ordered[index].actionId !== SWITCH_CHARACTER_ACTION_ID) nextAction = ordered[index].startTick
  }
  ordered.forEach((step, index) => appendVisualStep(layout, step, config, nextActions[index],
    executionStopsClock && !rejectedClockActions?.has(step.id), !rejectedClockActions?.has(step.id)))
  if (layout.intervals.some(({ slowRate }) => slowRate !== undefined)) {
    layout.intervals.sort((a, b) => a.startTick - b.startTick)
  }
  return layout
}

/** Move conflicting actions to a legal start while retaining the recorded gaps that follow. */
export function alignCoaxialSwitches(steps: RotationStep[], config: FormulaConfig, initialSlot?: number) {
  const visual = usesVisualTimeline(steps)
  const alignedLayout: VisualTimeline = { spans: new Map(), intervals: [] }
  const sorted = [...steps].sort((a, b) => a.startTick - b.startTick)
  const ordered = resolveActionTiming(sorted)
  let delay = 0
  let switchReadyTick = 0
  const slotEnds = new Map<number, number>()
  const lastBySlot = new Map<number, RotationStep>()
  let previous: RotationStep | undefined
  const aligned = ordered.map((step) => {
    const action = ACTION_MAP.get(step.actionId)
    const from = previous?.slot ?? initialSlot
    const switched = from !== undefined && from !== step.slot
    const switchOnly = step.actionId === SWITCH_CHARACTER_ACTION_ID
    if (!switchOnly) {
      delay = Math.max(delay, (slotEnds.get(step.slot) ?? 0) - step.startTick,
        getContinuationReadyAt(lastBySlot.get(step.slot), action, config) - step.startTick)
    }
    if (previous && switched && !switchOnly) {
      const priorAction = ACTION_MAP.get(previous.actionId)
      if (switchReadyTick > 0) {
        const ready = visualTickFromCalculation(switchInputReadyTick(switchReadyTick, action), alignedLayout.intervals)
        delay = Math.max(delay, ready - step.startTick)
      }
      const span = alignedLayout.spans.get(previous.id)
      const duration = span?.duration ?? (priorAction ? getStepDurationTicks(priorAction, config, previous) : 10)
      const start = previous.startTick + (span ? span.endTick - duration - span.step.startTick : 0)
      const offset = step.startTick + delay - start
      delay += getForegroundReleaseTicks(priorAction, duration, offset) - offset
    }
    const moved = delay ? { ...step, startTick: step.startTick + delay } : step
    const tick = calculationTickFromVisual(moved.startTick, alignedLayout.intervals)
    switchReadyTick = nextSwitchReadyTick(switchReadyTick, tick, switched, action)
    const span = visual && appendVisualStep(alignedLayout, moved, config)
    const duration = action ? getStepDurationTicks(action, config, moved) : 10
    const end = span ? span.cardEndTick : moved.startTick +
      (moved.timeBasis === 'battle' && action?.skillType === 'Execution' ? 0 : Math.max(duration, getActionCardTicks(action, config, moved)))
    if (!switchOnly) {
      slotEnds.set(step.slot, end)
      lastBySlot.set(step.slot, moved)
    }
    previous = moved
    return moved
  })
  return { steps: delay || ordered !== sorted ? aligned : steps, delay }
}

/** Legacy axes and search results use battle ticks. Only the editor's visual coordinates are saved on new axes. */
export function toVisualRotationSteps(steps: readonly RotationStep[], config: FormulaConfig): RotationStep[] {
  const ordered = resolveActionTiming([...steps].sort((a, b) => a.startTick - b.startTick))
  if (steps.some(({ timeBasis }) => timeBasis === 'display')) return ordered.map((step) => ({ ...step, timeBasis: 'display' }))
  const legacyIntervals = usesVisualTimeline(steps) ? buildVisualTimeline(steps, config).intervals : []
  const layout: VisualTimeline = { spans: new Map(), intervals: [] }
  let displayOffset = 0
  return ordered.map((step) => {
    const projected: RotationStep = {
      ...step, timeBasis: 'display', startTick: calculationTickFromVisual(step.startTick, legacyIntervals) + displayOffset,
    }
    const previousCount = layout.intervals.length
    appendVisualStep(layout, projected, config)
    for (const interval of layout.intervals.slice(previousCount)) {
      if (!interval.execution || step.timeBasis === 'battle') displayOffset += interval.endTick - interval.startTick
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

export function visualEndTickForBattleDuration(steps: RotationStep[], config: FormulaConfig, battleEnd: number,
  executionStopsClock = true): number {
  return usesVisualTimeline(steps)
    ? visualTickFromCalculation(battleEnd, buildVisualTimeline(steps, config, undefined, undefined, executionStopsClock).intervals)
    : battleEnd
}

export function getActionCardTicks(action: ActionDef | undefined, config: FormulaConfig, step?: RotationStep): number {
  const exit = step && getActionExitTicks(action, config, step)
  return exit ?? (action ? getEffectiveDurationTicks(action, config) : 10)
}

/** Lay out full action cards using their configured duration and their own time-stop mask. */
export function buildTimelineCardLayout(
  events: readonly TimelineEventResult[],
  config = createDefaultFormulaConfig(),
  intervals: readonly TimeStopInterval[] = [],
) {
  const masks = new Map(intervals.filter(({ slowRate }) => slowRate === undefined).map((interval) => [interval.stepId, interval]))
  const slowed = new Set(intervals.filter(({ slowRate }) => slowRate !== undefined).map(({ stepId }) => stepId))
  const bounds = events.map((event) => {
    const start = event.visualStartTick ?? event.startTick
    const action = ACTION_MAP.get(event.actionId)
    const exit = event.interruptDurationTicks ?? event.detachDurationTicks
    const duration = exit ?? (action ? getActionCardTicks(action, config) : event.durationTicks)
    const mask = masks.get(event.stepId)
    return { start, minWidth: exit === undefined && event.actionId !== SWITCH_CHARACTER_ACTION_ID ? MIN_ACTION_CARD_TICKS : 0, duration: mask?.execution ? mask.endTick - mask.startTick
      : duration + (mask ? mask.endTick - mask.startTick : 0) }
  })
  const handoffs = new Map<string, { tick: number; nextStepId: string }>()
  const continuationWaits: Array<{ slot: number; stepId: string; nextStepId: string; start: number; width: number; ticks: number }> = []
  let next: TimelineEventResult | undefined
  for (let order = events.length - 1; order >= 0; order--) {
    const event = events[order]
    if (event.warnings.length) continue
    if (next && next.slot !== event.slot) {
      const action = ACTION_MAP.get(event.actionId)
      const switchTick = next.visualStartTick ?? next.startTick
      const offset = switchTick - bounds[order].start
      const end = event.visualEndTick ?? event.endTick
      if (switchTick < end && getForegroundReleaseTicks(action, end - bounds[order].start, offset) <= offset) {
        handoffs.set(event.stepId, { tick: switchTick, nextStepId: next.stepId })
      }
    }
    next = event
  }
  const padding = bounds.flatMap(({ start, duration, minWidth }, order) => {
    const width = minWidth - duration
    return width > 0 ? [{ tick: start + duration, width, order }] : []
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
  const cards = new Map<string, { start: number; width: number }>()
  const maskBands: TimeStopInterval[] = []
  let canvasEnd = 0
  events.forEach((event, order) => {
    const { start: startTick, duration } = bounds[order]
    const start = toCanvas(startTick, order)
    // Include padding crossed by this card and its own padding, but not a later card starting at its end.
    const end = toCanvas(startTick + duration, order + 1)
    canvasEnd = Math.max(canvasEnd, end)
    cards.set(event.stepId, { start, width: end - start })
    const mask = masks.get(event.stepId)
    const action = ACTION_MAP.get(event.actionId)
    if (slowed.has(event.stepId) && action?.slowChargeRate !== undefined && action.chargeTicks) {
      maskBands.push({ stepId: event.stepId, startTick, endTick: startTick + action.chargeTicks, slowRate: action.slowChargeRate })
    }
    if (!mask) return
    if (!mask.execution) {
      maskBands.push(mask)
      return
    }
    // Execution always pauses the clock. Its shading, like Q shading, only marks covered teammate actions.
    let coveredUntil = mask.startTick
    for (let priorOrder = 0; priorOrder < order; priorOrder++) {
      const prior = events[priorOrder]
      if (prior.slot !== event.slot && bounds[priorOrder].start < mask.startTick &&
          canBeCoveredByTimeStop(prior.actionId)) {
        coveredUntil = Math.max(coveredUntil, prior.visualEndTick ?? prior.endTick)
      }
    }
    const endTick = Math.min(mask.endTick, coveredUntil)
    if (endTick > mask.startTick) maskBands.push({ ...mask, endTick })
  })
  const previousBySlot = new Map<number, TimelineEventResult>()
  for (const event of events) {
    if (event.warnings.length || event.actionId === SWITCH_CHARACTER_ACTION_ID) continue
    const previous = previousBySlot.get(event.slot)
    previousBySlot.set(event.slot, event)
    if (!previous) continue
    const offset = getContinuationReadyTicks(ACTION_MAP.get(previous.actionId), ACTION_MAP.get(event.actionId), config)
    const end = (previous.visualStartTick ?? previous.startTick) + offset
    const start = previous.visualEndTick ?? previous.endTick
    if (offset && end > start && (event.visualStartTick ?? event.startTick) >= end) {
      const left = toCanvas(start)
      continuationWaits.push({ slot: event.slot, stepId: previous.stepId, nextStepId: event.stepId,
        start: left, width: toCanvas(end) - left, ticks: end - start })
    }
  }
  return { cards, handoffs, maskBands, continuationWaits, toCanvas, fromCanvas, canvasEnd }
}

export function getEarliestVisualStart(layout: VisualTimeline, slot: number, requested = 0, useCoaxialWindows = true, nextAction?: ActionDef): number {
  let earliest = requested
  let previous: VisualSpan | undefined
  let personal: VisualSpan | undefined
  let switchReadyTick = 0
  for (const span of layout.spans.values()) {
    const priorAction = ACTION_MAP.get(span.step.actionId)
    const fromSlot = previous?.step.slot ?? layout.initialSlot
    switchReadyTick = nextSwitchReadyTick(switchReadyTick, calculationTickFromVisual(span.step.startTick, layout.intervals),
      fromSlot !== undefined && fromSlot !== span.step.slot, priorAction)
    if (span.step.slot === slot && span.step.actionId !== SWITCH_CHARACTER_ACTION_ID) personal = span
    const boundary = span.step.slot === slot ? span.cardEndTick
      : !useCoaxialWindows && priorAction?.coaxialWindows ? span.endTick : span.releaseTick
    earliest = Math.max(earliest, boundary)
    previous = span
  }
  if (personal) earliest = Math.max(earliest, getContinuationReadyAt(personal.step, nextAction, personal))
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
  const ordered = resolveActionTiming([...steps].sort((a, b) => a.startTick - b.startTick))
  const index = ordered.findIndex((step) => step.id === selectedId)
  if (index < 0) return null
  const selected = ordered[index]
  const prefix = ordered.slice(0, index)
  const layout = buildVisualTimeline(prefix, config, initialSlot)
  const startTick = getEarliestVisualStart(layout, selected.slot, 0, true, ACTION_MAP.get(selected.actionId))
  const shift = selected.startTick - startTick
  if (shift <= 0) return null
  const previousMasks = new Map(buildVisualTimeline(ordered, config).intervals.filter(({ slowRate }) => slowRate === undefined)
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
    const width = layout.intervals.length > count && last && last.slowRate === undefined ? last.endTick - last.startTick : 0
    endShift += width - (previousMasks.get(step.id) ?? 0)
    return movedStep
  })
  return { steps: [...prefix, ...moved], shift, startTick, endShift }
}
