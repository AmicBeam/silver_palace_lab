<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ACTION_MAP,
  buildTimelineCardLayout,
  buildVisualTimeline,
  calculationTickFromVisual,
  CHARACTER_MAP,
  CHARGE_SEGMENT_MAP,
  CYNTHIA_CANDY_BOMB,
  CYNTHIA_CANDY_HOLD,
  cynthiaCandyBombActionId,
  ELEMENT_ICON_MAP,
  findCycleStartAction,
  getActionResonanceGain,
  getRotationInsertableActions,
  getDamageAtVisualTick,
  getFiniteEnemyHp,
  getChargeDurationTicks,
  getDetachPointTicks,
  getInterruptRangeTicks,
  getForegroundReleaseMarkTicks,
  getForegroundReleaseTicks,
  prepareInsertionTick,
  REACTOR_MAX,
  RED_SHOES_BUFF_ID,
  SWITCH_CHARACTER_ACTION_ID,
  visualTickFromCalculation,
} from '@sp-lab/engine'
import type { ActiveBuffInfo, ElementType, TimelineBuffSpan, TimelineDirectHit, TimelineEventResult, TimelineResonanceEvent } from '@sp-lab/engine'
import { useLabStore } from '../composables/useLabStore'
import { structuredToySharing } from '../storage/shareLocation'
import { toyRotationTitle } from '../storage/shareCode'
import StrategyModal from './StrategyModal.vue'
import BuildExportModal from './BuildExportModal.vue'
import RotationObjectiveSelect from './RotationObjectiveSelect.vue'
import WorkspacePlanBar from './WorkspacePlanBar.vue'
import ResonanceInspector from './ResonanceInspector.vue'
import { actionPanelRows, actionTime } from './actionPanel'
import { actionColor, RESONANCE_DAMAGE_LABELS } from './rotationPresentation'

const RotationStatisticsDialog = defineAsyncComponent(() => import('./RotationStatisticsDialog.vue'))
const ActionCalculationDialog = defineAsyncComponent(() => import('./ActionCalculationDialog.vue'))

const store = useLabStore()
const defenseLossPct = computed(() => Math.round(store.cursorHud.value?.enemyVulnerabilityPct ?? 100))
const balance = computed(() => store.timelineResult.value.rotationBalance)
const repeatability = computed(() => balance.value?.repeatability)
const openingCycleMode = computed(() => store.rotationSettings.value.mode === 'opening_cycle')
const rotationSegments = computed(() => store.timelineResult.value.rotationSegments)
const cycleStartAction = computed(() => openingCycleMode.value
  ? findCycleStartAction(store.steps.value, store.rotationSettings.value.cycleStartTick) : undefined)
const menuGainFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4, useGrouping: false })

function gaugeChange(before: number, after: number, digits: number): string {
  const format = (value: number) => value.toLocaleString('zh-CN', { maximumFractionDigits: digits })
  const delta = Number((after - before).toFixed(digits))
  return `${format(before)} → ${format(after)}（${delta > 0 ? '+' : ''}${format(delta === 0 ? 0 : delta)}）`
}

const cardLayout = computed(() => {
  const { events, timeStopIntervals } = store.timelineResult.value
  return buildTimelineCardLayout(events, store.formulaConfig.value, timeStopIntervals)
})

function displayDuration(event: TimelineEventResult) {
  return (event.visualEndTick ?? event.endTick) - (event.visualStartTick ?? event.startTick)
}

function directDamage(event: TimelineEventResult) {
  return event.damage - (event.triggeredResonance?.damage ?? 0)
}

function barWidth(event: TimelineEventResult): number {
  const width = (dragCardLayout.value ?? cardLayout.value).cards.get(event.stepId)!.width
  return width * pxPerTick.value - (event.detachDurationTicks === undefined && event.interruptDurationTicks === undefined && width > 5 ? 2 : 0)
}

function switchLock(event: TimelineEventResult): number | 'full' | undefined {
  const action = ACTION_MAP.get(event.actionId)
  if (!action) return
  const duration = releaseSpans.value.get(event.stepId)?.duration ?? event.durationTicks
  return getForegroundReleaseTicks(action, duration) >= duration ? 'full' : action.foregroundSwitchLockTicks
}

function actionBarTitle(event: TimelineEventResult): string {
  const parts = [`${event.actionName} (${(event.startTick / 10).toFixed(1)}s~${(event.endTick / 10).toFixed(1)}s)`]
  if (event.warnings.length) return [...parts, ...event.warnings].join(' · ')
  const lock = switchLock(event)
  if (lock === 'full') parts.push('收招后可切人')
  else if (lock) parts.push(`起手 ${(lock / 10).toFixed(1)}s 内锁定切人`)
  const action = ACTION_MAP.get(event.actionId)
  const duration = displayDuration(event)
  const charge = getChargeDurationTicks(action, duration)
  if (charge) {
    const release = getForegroundReleaseTicks(action, duration)
    parts.push(release < charge ? `起手 ${(release / 10).toFixed(1)}s 后可切人` : `蓄力约 ${(charge / 10).toFixed(1)}s`)
  }
  if (event.detachDurationTicks !== undefined) parts.push('已在脱手点收招')
  if (event.interruptDurationTicks !== undefined) parts.push(`在 ${actionTime(event.interruptDurationTicks)} 打断`)
  if (releaseMarks.value.has(event.stepId)) parts.push('虚线标记可切人起点')
  const handoff = cardLayout.value.handoffs.get(event.stepId)
  if (handoff) parts.push(`已于 ${(calculationTickFromVisual(handoff.tick, store.timelineResult.value.timeStopIntervals) / 10).toFixed(1)}s 切人`)
  parts.push(event.skillType === 'Parry'
    ? `反应釜 +${Number((event.reactorAfter - event.reactorBefore).toFixed(1))}`
    : `伤害 ${directDamage(event).toLocaleString()}`)
  return parts.join(' · ')
}

function barLabel(event: TimelineEventResult): string {
  const segment = CHARGE_SEGMENT_MAP.get(event.actionId)
  const width = barWidth(event)
  if (!segment || width >= 54) return event.shortName
  return width < 28 ? String(segment.level) : `${segment.level}级`
}

function weaponGauges(charId: string, slot: number) {
  const resource = CHARACTER_MAP.get(charId)?.weaponResource
  const hud = store.cursorHud.value
  if (!resource || !hud) return []
  const gauges = [
    { name: resource.name, value: resource.mode === 'ammo' ? Math.floor(hud.slotResource[slot] + 1e-8) : hud.slotResource[slot], max: hud.slotResourceMax[slot] },
    { name: resource.secondaryName, value: hud.slotSecondaryResource[slot], max: hud.slotSecondaryResourceMax[slot] },
    ...(charId === '1509' ? [] : [
      { name: resource.auxiliaryName, value: hud.slotAuxiliaryResource[slot], max: hud.slotAuxiliaryResourceMax[slot] },
      { name: resource.reserveName, value: hud.slotReserveResource[slot], max: hud.slotReserveResourceMax[slot] },
    ]),
  ]
  return (charId === '1501' ? gauges.slice(1) : gauges).filter((gauge) => gauge.name && gauge.max > 0)
}
const insertSlot = ref(0)
const showUnavailableActions = ref(false)
const showShortcutModal = ref(false)
const exportModalOpen = ref(false)
const statisticsOpen = ref(false)
const showReleaseMarkers = ref(true)
const DEFAULT_PX_PER_TICK = 9 // 0.1s = 9px => 1s = 90px
const MIN_PX_PER_TICK = 3
const MAX_PX_PER_TICK = 22
const TRACK_FIXED_WIDTH = 260
const pxPerTick = ref<number>(DEFAULT_PX_PER_TICK)
const tracksScrollRef = ref<HTMLElement | null>(null)
const tracksCanvasRef = ref<HTMLElement | null>(null)
const boxedStepIds = ref<string[]>([])
const selectedIds = computed(() => store.selectedStepId.value ? [store.selectedStepId.value]
  : boxedStepIds.value.filter((id) => store.steps.value.some((step) => step.id === id)))
type SelectionRect = { left: number; top: number; width: number; height: number }
const marquee = ref<{
  pointerId: number; x: number; y: number; baseIds: string[]; ids: string[]; rect?: SelectionRect
} | null>(null)
let ignoreLaneClick = false
type GesturePointer = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>
let selectionScrollFrame = 0
let gesturePointer: GesturePointer | undefined
const scrollbarRef = ref<HTMLElement | null>(null)
const scrollMetrics = ref({ left: 0, max: 0, viewport: 1, content: 1 })
const thumbRatio = computed(() => scrollMetrics.value.viewport / scrollMetrics.value.content)
const scrollFraction = computed(() => scrollMetrics.value.max ? scrollMetrics.value.left / scrollMetrics.value.max : 0)
const zoomPct = computed(() => Math.round((pxPerTick.value / DEFAULT_PX_PER_TICK) * 100))
let scrollObserver: ResizeObserver | undefined
let thumbGrab: number | null = null

type ZoomDragState = {
  originClientX: number
  moved: boolean
} & (
  | { source: 'ruler'; originPxPerTick: number }
  | { source: 'scrollbar'; barWidth: number; viewportWidth: number; thumbRight: number; leftTick: number }
)
const zoomDrag = ref<ZoomDragState | null>(null)
let lastRightClickAt = 0

function resetDefaultZoom() {
  pxPerTick.value = DEFAULT_PX_PER_TICK
}

function onZoomAreaPointerDown(ev: PointerEvent, source: 'ruler' | 'scrollbar' = 'ruler') {
  if (ev.button !== 2) return
  ev.preventDefault()
  const now = Date.now()
  if (now - lastRightClickAt < 360) {
    resetDefaultZoom()
    lastRightClickAt = 0
    return
  }
  const start = { originClientX: ev.clientX, moved: false }
  if (source === 'ruler') {
    zoomDrag.value = { ...start, source, originPxPerTick: pxPerTick.value }
    return
  }
  const bar = scrollbarRef.value?.getBoundingClientRect()
  const viewport = tracksScrollRef.value
  if (!bar?.width || !viewport?.scrollWidth) return
  zoomDrag.value = {
    ...start,
    source,
    barWidth: bar.width,
    viewportWidth: viewport.clientWidth,
    thumbRight: (viewport.scrollLeft + viewport.clientWidth) * bar.width / viewport.scrollWidth,
    leftTick: viewport.scrollLeft / pxPerTick.value,
  }
}

function zoomFromScrollbar(drag: Extract<ZoomDragState, { source: 'scrollbar' }>, dx: number) {
  const viewport = tracksScrollRef.value
  if (!viewport || (drag.thumbRight >= drag.barWidth && dx >= 0)) return
  const right = Math.max(0, Math.min(1, (drag.thumbRight + dx) / drag.barWidth))
  // Keep the leftmost visible tick fixed and solve for the scale that puts the thumb at the pointer.
  const scale = (drag.viewportWidth - right * TRACK_FIXED_WIDTH) / (right * timelineSpanTicks.value - drag.leftTick)
  pxPerTick.value = right * timelineSpanTicks.value <= drag.leftTick
    ? MAX_PX_PER_TICK
    : Math.max(MIN_PX_PER_TICK, Math.min(MAX_PX_PER_TICK, scale))
  void nextTick(() => {
    viewport.scrollLeft = drag.leftTick * pxPerTick.value
    syncScrollbar()
  })
}

function syncScrollbar() {
  const viewport = tracksScrollRef.value
  if (!viewport) return
  const { scrollLeft, scrollWidth, clientWidth } = viewport
  scrollMetrics.value = { left: scrollLeft, max: scrollWidth - clientWidth, viewport: clientWidth, content: scrollWidth || 1 }
}

function moveScrollbar(clientX: number) {
  const bar = scrollbarRef.value?.getBoundingClientRect()
  const viewport = tracksScrollRef.value
  if (!bar || !viewport || thumbGrab === null) return
  const travel = bar.width * (1 - thumbRatio.value)
  if (travel > 0) viewport.scrollLeft = ((clientX - bar.left - thumbGrab) / travel) * scrollMetrics.value.max
}

function onScrollbarPointerDown(ev: PointerEvent) {
  if (ev.button === 2) return onZoomAreaPointerDown(ev, 'scrollbar')
  if (ev.button !== 0 || !scrollbarRef.value) return
  const bar = scrollbarRef.value.getBoundingClientRect()
  const thumbWidth = bar.width * thumbRatio.value
  thumbGrab = (ev.target as HTMLElement).classList.contains('scrollbar-thumb')
    ? ev.clientX - bar.left - scrollFraction.value * (bar.width - thumbWidth)
    : thumbWidth / 2
  moveScrollbar(ev.clientX)
}

function onScrollbarKeyDown(ev: KeyboardEvent) {
  const viewport = tracksScrollRef.value
  if (!viewport) return
  const delta = { ArrowLeft: -50, ArrowRight: 50, PageUp: -viewport.clientWidth, PageDown: viewport.clientWidth }
  if (ev.key === 'Home') viewport.scrollLeft = 0
  else if (ev.key === 'End') viewport.scrollLeft = scrollMetrics.value.max
  else if (ev.key in delta) viewport.scrollLeft += delta[ev.key as keyof typeof delta]
  else return
  ev.preventDefault()
  ev.stopPropagation()
}

// NTE-style Context Menu / Popover for inserting foreground actions at cursor tick
interface InsertMenuState {
  open: boolean
  slot: number
  tick: number
  switchTick: number
  actionStepId?: string
  afterUltimateId?: string
  x: number
  y: number
}
const insertMenu = ref<InsertMenuState>({
  open: false,
  slot: 0,
  tick: 0,
  switchTick: 0,
  x: 120,
  y: 120,
})
const insertMenuRef = ref<HTMLElement | null>(null)

interface DragState {
  pointerId: number
  stepId: string
  stepIds: string[]
  originClientX: number
  originCanvasX: number
  originTick: number
  earliestTick: number
  previewTick: number
  moved: boolean
}
const dragState = ref<DragState | null>(null)
const dragCardLayout = computed(() => {
  const drag = dragState.value
  if (!drag?.moved || drag.previewTick === drag.originTick) return
  const steps = store.previewStepMove(drag.stepIds, drag.previewTick - drag.originTick)
  if (!steps) return
  const config = store.formulaConfig.value
  const { spans, intervals } = buildVisualTimeline(steps, config)
  const eventsById = new Map(store.timelineResult.value.events.map((event) => [event.stepId, event]))
  const events = steps.flatMap((step) => {
    const event = eventsById.get(step.id)
    const span = spans.get(step.id)
    return event && span ? [{ ...event, actionId: step.actionId, visualStartTick: step.startTick, visualEndTick: span.endTick }] : []
  })
  return buildTimelineCardLayout(events, config, intervals)
})

const cycleStartCard = computed(() => {
  const action = cycleStartAction.value
  return action && (dragCardLayout.value ?? cardLayout.value).cards.get(action.id)
})

const continuationBands = computed(() => {
  const layout = dragCardLayout.value ?? cardLayout.value
  const events = new Map(store.timelineResult.value.events.map((event) => [event.stepId, event]))
  const scale = pxPerTick.value
  return layout.continuationWaits.map((wait) => {
    const previous = events.get(wait.stepId)!
    const card = layout.cards.get(wait.stepId)!
    const left = card.start * scale + barWidth(previous)
    const right = (wait.start + wait.width) * scale
    return { ...wait, left, width: Math.max(0, right - left) }
  })
})


interface MergedBuffSegment {
  startTick: number
  endTick: number
  buffs: Array<TimelineBuffSpan & { stacks: number }>
  color: string
}
const hoveredBuffSeg = ref<{ seg: MergedBuffSegment; x: number; y: number } | null>(null)

interface SharedBuffRun {
  slot: number
  startTick: number
  endTick: number
  color: string
}

const redShoesRuns = computed(() => {
  const spans = store.timelineResult.value.buffSpans
    .filter((span) => span.id === RED_SHOES_BUFF_ID && span.endTick > span.startTick)
    .sort((a, b) => a.startTick - b.startTick)
  const runs = new Map<number, SharedBuffRun>()
  let current: SharedBuffRun | undefined
  for (const span of spans) {
    if (!current || span.startTick > current.endTick) {
      current = { slot: span.sourceSlot, startTick: span.startTick, endTick: span.endTick, color: span.color }
    } else {
      current.endTick = Math.max(current.endTick, span.endTick)
    }
    runs.set(span.startTick, current)
  }
  return runs
})

function sharedBuffRun(buff: TimelineBuffSpan): SharedBuffRun | undefined {
  return buff.id === RED_SHOES_BUFF_ID ? redShoesRuns.value.get(buff.startTick) : undefined
}

function describeSharedBuffRun(buff: TimelineBuffSpan): string {
  const run = sharedBuffRun(buff)
  if (!run) return ''
  const member = store.team.value.find(({ slot }) => slot === buff.sourceSlot)
  const caster = member?.characterId ? CHARACTER_MAP.get(member.characterId)?.name : undefined
  return `${caster ? `由${caster}触发 · ` : ''}整组持续至 ${(run.endTick / 10).toFixed(1)}s`
}

function groupBuffLayers<T extends ActiveBuffInfo>(buffs: readonly T[]) {
  const groups = new Map<string, T & { stacks: number }>()
  for (const buff of buffs) {
    const key = JSON.stringify([buff.sourceSlot, buff.sourceName, buff.name, buff.summary])
    const group = groups.get(key)
    if (group) {
      group.stacks++
      group.endTick = Math.min(group.endTick, buff.endTick)
    } else {
      groups.set(key, { ...buff, stacks: 1 })
    }
  }
  return [...groups.values()]
}

function describeBuffEnd(buff: TimelineBuffSpan, segmentEnd: number): string {
  const time = (buff.endTick / 10).toFixed(1)
  const next = store.timelineResult.value.buffSpans.find((span) =>
    span.id === buff.id && span.startTick === buff.endTick && span.endTick > span.startTick &&
    (span.sourceSlot === buff.sourceSlot || buff.id === RED_SHOES_BUFF_ID))
  if (next) return `${time}s 刷新 → ${next.summary}`
  if (buff.endTick > segmentEnd) return `本段之后继续生效，预计 ${time}s 到期`
  return `${time}s 到期`
}

const menuInsertableItems = computed(() =>
  insertMenu.value.open
    ? getRotationInsertableActions(
        store.team.value,
        insertMenu.value.afterUltimateId
          ? store.steps.value.filter(({ id, startTick }) => id === insertMenu.value.afterUltimateId || startTick < insertMenu.value.tick)
          : store.steps.value,
        store.enemy.value,
        store.formulaConfig.value,
        0,
        store.rotationSettings.value,
        insertMenu.value.slot,
        insertMenu.value.tick,
      )
    : [],
)

const manualSwitchMarkers = computed(() => store.timelineResult.value.events.filter(({ actionId }) =>
  actionId === SWITCH_CHARACTER_ACTION_ID))
const existingSwitchMarker = computed(() => {
  if (!insertMenu.value.open) return
  const { slot, switchTick } = insertMenu.value
  return manualSwitchMarkers.value.find((event) => event.slot === slot &&
    (event.visualStartTick ?? event.startTick) === switchTick)
})
const manualSwitchWarning = computed(() => {
  if (!insertMenu.value.open || existingSwitchMarker.value) return
  return store.manualSwitchWarning(insertMenu.value.slot, insertMenu.value.switchTick)
})
const cycleMenuAction = computed(() => {
  const { actionStepId, switchTick } = insertMenu.value
  return store.steps.value.find(({ id }) => id === actionStepId) ?? findCycleStartAction(store.steps.value, switchTick)
})
const cycleStartWarning = computed(() => {
  if (!openingCycleMode.value || !insertMenu.value.open) return
  const tick = cycleMenuAction.value?.startTick
  if (tick === undefined) return '请先在时间轴上添加动作'
  if (cycleStartAction.value?.startTick === tick) return
  const result = store.timelineResult.value
  const battleTick = calculationTickFromVisual(tick, result.timeStopIntervals)
  if (battleTick <= 0 || battleTick >= result.totalTicks ||
      !store.steps.value.some(({ startTick, actionId }) => startTick < tick && actionId !== SWITCH_CHARACTER_ACTION_ID)) {
    return '首轮和循环轮都需要动作及有效时长'
  }
})
function toggleCycleStart() {
  const tick = cycleMenuAction.value?.startTick
  if (tick === undefined || cycleStartWarning.value) return
  store.setCycleStartTick(cycleStartAction.value?.startTick === tick ? undefined : tick)
  insertMenu.value.open = false
}

function toggleManualSwitch() {
  const existing = existingSwitchMarker.value
  if (existing) store.deleteSteps([existing.stepId])
  else if (!manualSwitchWarning.value) store.insertManualSwitch(insertMenu.value.slot, insertMenu.value.switchTick)
  insertMenu.value.open = false
}

const visibleMenuActions = computed(() => {
  const list = showUnavailableActions.value
    ? menuInsertableItems.value
    : menuInsertableItems.value.filter((item) => item.allowed)
  return [...list].sort((a, b) => Number(b.isComboFollowUp) - Number(a.isComboFollowUp))
})

const selectedEvent = computed(() =>
  store.timelineResult.value.events.find((e) => e.stepId === store.selectedStepId.value) ?? null,
)
const selectedHandoff = computed(() => {
  const event = selectedEvent.value
  if (!event || event.warnings.length) return
  const events = store.timelineResult.value.events
  const next = events.slice(events.indexOf(event) + 1).find((entry) => !entry.warnings.length)
  if (!next || next.slot === event.slot) return
  const start = event.visualStartTick ?? event.startTick
  const switchAt = next.visualStartTick ?? next.startTick
  const end = event.visualEndTick ?? event.endTick
  if (switchAt > start && switchAt < end) return actionTime(switchAt - start)
})
const actionCalculationStepId = ref<string | null>(null)
const actionCalculationEvent = computed(() =>
  store.timelineResult.value.events.find(({ stepId }) => stepId === actionCalculationStepId.value))
const actionCalculationStep = computed(() =>
  store.steps.value.find(({ id }) => id === actionCalculationStepId.value))
const actionCandyHold = computed(() => {
  const action = ACTION_MAP.get(actionCalculationStep.value?.actionId ?? '')
  if (action?.slowChargeRate !== undefined) return action.chargeTicks
  return action?.id === CYNTHIA_CANDY_BOMB ? null : undefined
})

function setCandyHold(ticks: number) {
  const step = actionCalculationStep.value
  if (!step || actionCandyHold.value === undefined || !Number.isInteger(ticks) ||
      ticks < CYNTHIA_CANDY_HOLD.min || ticks > CYNTHIA_CANDY_HOLD.max) return
  const previousHold = ACTION_MAP.get(step.actionId)?.chargeTicks ?? 0
  store.updateStep(step.id, { actionId: cynthiaCandyBombActionId(ticks), durationTicksOverride: undefined,
    ...(step.interruptAtTicks !== undefined && { interruptAtTicks: step.interruptAtTicks + ticks - previousHold }) })
}
const actionCalculationDetachPoint = computed(() => {
  const step = actionCalculationStep.value
  if (step) return getDetachPointTicks(ACTION_MAP.get(step.actionId), store.formulaConfig.value, step)
})

function toggleActionDetach(detached: boolean) {
  const step = actionCalculationStep.value
  if (!step) return
  store.updateStep(step.id, { detachAtRelease: detached || undefined, ...(detached && { interruptAtTicks: undefined }) })
  if (detached && actionCalculationDetachPoint.value !== undefined) {
    store.cursorTick.value = step.startTick + actionCalculationDetachPoint.value
  }
}
const actionInterruptRange = computed(() => {
  const step = actionCalculationStep.value
  if (step) return getInterruptRangeTicks(ACTION_MAP.get(step.actionId), store.formulaConfig.value, step)
})
const detectiveDodgePoint = computed(() => {
  const step = actionCalculationStep.value
  if (step?.actionId !== '1001_10012102_ChargeAttack' && step?.actionId !== '1001_10012002_ChargeAttack') return
  const lastHit = ACTION_MAP.get(step.actionId)?.directHitTimings?.at(-1)?.tick
  const range = actionInterruptRange.value
  if (lastHit !== undefined && range && lastHit >= range.min && lastHit <= range.max) return lastHit
})

function setActionInterrupt(ticks?: number) {
  const step = actionCalculationStep.value
  if (!step) return
  store.updateStep(step.id, { interruptAtTicks: ticks, ...(ticks !== undefined && { detachAtRelease: undefined }) })
  if (ticks !== undefined) store.cursorTick.value = step.startTick + ticks
}

function cancelDetectiveChargeWithDodge() {
  const step = actionCalculationStep.value
  const ticks = detectiveDodgePoint.value
  if (!step || ticks === undefined) return
  const dodgeId = '1001_dodge'
  const next = store.steps.value[store.steps.value.findIndex(({ id }) => id === step.id) + 1]
  if (next?.slot === step.slot && next.actionId === dodgeId && step.interruptAtTicks !== undefined &&
      next.startTick === step.startTick + step.interruptAtTicks) {
    setActionInterrupt(ticks)
  } else {
    store.cursorTick.value = step.startTick + ticks
    store.insertActionAtCursor(step.slot, dodgeId, undefined, { stepId: step.id, ticks })
  }
  actionCalculationStepId.value = null
}

const selectedActionPanel = computed(() => {
  const event = selectedEvent.value
  if (!event) return undefined
  const first = event.directHits?.[0]
  const stats = first?.calculation?.stats ?? event.calculation?.stats ?? store.teamStats.value.members.get(event.slot)?.stats
  if (!stats) return undefined
  return {
    caption: first ? `首段命中 · ${actionTime(first.tick)}` : `起手 · ${actionTime(event.startTick)}`,
    rows: actionPanelRows(stats, event.element),
  }
})
const selectedActionResources = computed(() => {
  const event = selectedEvent.value
  if (!event) return []
  const { reactorPayment, resonanceBuildup: buildup } = event
  const actorReactor = gaugeChange(event.reactorBefore, event.reactorAfter, 1)
  const reactor = reactorPayment && reactorPayment.slot !== event.slot
    ? `${reactorPayment.characterName} ${gaugeChange(reactorPayment.before, reactorPayment.after, 1)} · ${event.characterName} ${actorReactor}`
    : actorReactor
  const fills = store.timelineResult.value.resonances.filter(({ stepId }) => stepId === event.stepId).length
  const resonance = `+${getActionResonanceGain(event).toLocaleString('zh-CN')}` + (buildup
    ? `（${buildup.before.toLocaleString('zh-CN')} → ${(buildup.hits.at(-1)?.after ?? buildup.before).toLocaleString('zh-CN')}${fills ? `，满槽 ${fills} 次` : ''}）`
    : '')
  const stun = gaugeChange(event.stunBefore, event.stunAfter, 0)
  const stunContribution = Math.round(event.stunApplied)
  return [
    { label: '反应釜', value: reactor },
    { label: '绝技条', value: gaugeChange(event.ultBefore, event.ultAfter, 1) },
    { label: '敌人破韧', value: stunContribution === event.stunAfter - event.stunBefore
      ? stun : `${stun} · 本动作 +${stunContribution.toLocaleString('zh-CN')}` },
    { label: `${event.element}谐振累积`, value: resonance },
  ]
})
const selfCheckEvents = computed(() => store.timelineResult.value.events.filter((event) => event.selfCheckNote))
const selfCheckOpen = ref(false)
const selfCheckLabel = computed(() => {
  if (!repeatability.value || !store.steps.value.length) return selfCheckEvents.value.length ? '排轴自检' : ''
  if (balance.value?.sustainable) return '循环自检通过'
  return repeatability.value.warnings.length ? '循环自检未通过' : '循环自检未确认'
})
const selectedStep = computed(() =>
  store.steps.value.find((s) => s.id === store.selectedStepId.value) ?? null,
)

const selectedResonanceId = ref<string | null>(null)
const selectedResonance = computed(() =>
  store.timelineResult.value.resonances.find(({ id }) => id === selectedResonanceId.value),
)
const resonanceSource = computed(() =>
  store.timelineResult.value.events.find(({ stepId }) => stepId === selectedResonance.value?.stepId),
)
const resonanceBuffs = computed(() => groupBuffLayers(selectedResonance.value?.activeBuffs ?? []))
const resonanceMarkers = computed(() => {
  const tracks = new Map<number, Array<{ left: number; events: TimelineResonanceEvent[] }>>()
  const ordered = [...store.timelineResult.value.resonances].sort((a, b) => a.visualTick - b.visualTick)
  for (const resonance of ordered) {
    const track = tracks.get(resonance.slot) ?? []
    const left = Math.max(11, cardLayout.value.toCanvas(resonance.visualTick) * pxPerTick.value)
    const previous = track.at(-1)
    if (previous && left - previous.left < 22) previous.events.push(resonance)
    else track.push({ left, events: [resonance] })
    tracks.set(resonance.slot, track)
  }
  return tracks
})
const resonanceAlternatives = computed(() => {
  const resonance = selectedResonance.value
  return resonance ? resonanceMarkers.value.get(resonance.slot)?.find(({ events }) =>
    events.some(({ id }) => id === resonance.id))?.events ?? [] : []
})
function resonanceMarkerTitle(events: TimelineResonanceEvent[]) {
  const details = events.map((event) =>
    `${(event.triggerTick / 10).toFixed(1)}s · ${event.effectName} · ${RESONANCE_DAMAGE_LABELS[event.pipeline]} · ${event.hits.length} 段 · ${event.damage.toLocaleString()}`,
  )
  if (events.length > 1) details.unshift(`同轨相邻的 ${events.length} 次谐振触发`)
  return details.join('\n')
}

type BackgroundHit = { event: TimelineEventResult; hit: TimelineDirectHit }
const backgroundHitMarkers = computed(() => {
  const tracks = new Map<number, Array<{ left: number; hits: BackgroundHit[] }>>()
  const hits = store.timelineResult.value.events.flatMap((event) =>
    (event.directHits ?? []).filter((hit) => hit.backgroundEffect && hit.damage > 0).map((hit) => ({ event, hit })))
  hits.sort((a, b) => a.hit.visualTick - b.hit.visualTick)
  for (const item of hits) {
    const slot = item.hit.sourceSlot ?? item.event.slot
    const track = tracks.get(slot) ?? []
    const left = Math.max(6, cardLayout.value.toCanvas(item.hit.visualTick) * pxPerTick.value)
    const previous = track.at(-1)
    if (previous && left - previous.left < 10) previous.hits.push(item)
    else track.push({ left, hits: [item] })
    tracks.set(slot, track)
  }
  return tracks
})

function backgroundHitTitle(hits: BackgroundHit[]) {
  return hits.map(({ hit }) => `${actionTime(hit.tick)} · ${hit.backgroundEffect} · 后台伤害 ${hit.damage.toLocaleString('zh-CN')}`).join('\n')
}

function selectBackgroundHit({ event, hit }: BackgroundHit) {
  insertMenu.value.open = false
  boxedStepIds.value = []
  setSelectedSteps([event.stepId])
  store.cursorTick.value = hit.visualTick
}

watch(store.selectedStepId, (id) => {
  if (id !== null) {
    selectedResonanceId.value = null
    boxedStepIds.value = []
  }
})
watch(selectedResonance, (resonance) => {
  if (!resonance) selectedResonanceId.value = null
})

const releaseSpans = computed(() => buildVisualTimeline(store.steps.value, store.formulaConfig.value).spans)
const switchLockWidths = computed(() => {
  const widths = new Map<string, string>()
  if (!showReleaseMarkers.value) return widths
  for (const event of store.timelineResult.value.events) {
    if (event.warnings.length) continue
    if (event.durationTicks === 0 && (event.skillType === 'Ultimate' || event.skillType === 'Execution')) continue
    const lock = switchLock(event)
    if (lock) widths.set(event.stepId, lock === 'full' ? '100%' : `${lock * pxPerTick.value}px`)
  }
  return widths
})
const releaseMarks = computed(() => {
  const marks = new Map<string, number>()
  if (!showReleaseMarkers.value) return marks
  for (const event of store.timelineResult.value.events) {
    if (event.warnings.length) continue
    const action = ACTION_MAP.get(event.actionId)
    if (!action) continue
    const start = event.visualStartTick ?? event.startTick
    const end = event.visualEndTick ?? event.endTick
    const span = event.visualStartTick === undefined ? undefined : releaseSpans.value.get(event.stepId)
    const duration = span?.duration ?? event.durationTicks
    const markerTicks = getForegroundReleaseMarkTicks(action, duration)
    if (!markerTicks) continue
    const release = (span ? span.endTick - span.duration : start) + markerTicks
    if (release < start || release >= end) continue
    const left = cardLayout.value.cards.get(event.stepId)!.start
    const offset = cardLayout.value.toCanvas(release, -Infinity) - left
    marks.set(event.stepId, Math.max(0, offset * pxPerTick.value - 1))
  }
  return marks
})

const timeStopIntervals = computed(() => store.timelineResult.value.timeStopIntervals ?? [])
const toVisualTick = (tick: number) => cardLayout.value.toCanvas(visualTickFromCalculation(tick, timeStopIntervals.value))
const rulerTick = (tick: number) => cardLayout.value.toCanvas(
  visualTickFromCalculation(tick, timeStopIntervals.value, 'before'), -Infinity,
)
const cursorCanvasTick = computed(() => {
  const tick = store.cursorTick.value
  const step = store.steps.value.find(({ id }) => id === store.selectedStepId.value)
  const card = step?.startTick === tick ? cardLayout.value.cards.get(step.id) : undefined
  return card?.start ?? cardLayout.value.toCanvas(tick)
})
const cursorClock = computed(() => calculationTickFromVisual(store.cursorTick.value, timeStopIntervals.value))
const timelineSpanTicks = computed(() => Math.max(150, cardLayout.value.canvasEnd + 5, cardLayout.value.toCanvas(
  (store.timelineResult.value.visualTotalTicks ?? store.timelineResult.value.totalTicks) + 30,
)))

const rulerSeconds = computed(() => {
  const maxSec = Math.floor(calculationTickFromVisual(cardLayout.value.fromCanvas(timelineSpanTicks.value), timeStopIntervals.value) / 10)
  return Array.from({ length: maxSec + 1 }, (_, i) => i)
})

const teamElements = computed<ElementType[]>(() => {
  const set = new Set<ElementType>()
  for (const m of store.team.value) {
    const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
    if (ch) set.add(ch.element)
  }
  return Array.from(set)
})
// Real Boss HP (if finite maxHp configured) OR cumulative dealt damage vs total rotation damage!
const bossBarMetrics = computed(() => {
  const dealt = getDamageAtVisualTick(store.timelineResult.value, store.cursorTick.value)
  const finiteMaxHp = getFiniteEnemyHp(store.enemy.value) ?? 0
  if (finiteMaxHp > 0) {
    const remain = Math.max(0, finiteMaxHp - dealt)
    const pct = Math.max(0, Math.min(100, (remain / finiteMaxHp) * 100))
    return {
      mode: 'hp' as const,
      fillPct: pct,
      label: `HP ${remain.toLocaleString()} / ${finiteMaxHp.toLocaleString()}（${pct.toFixed(1)}%）`,
    }
  }
  const total = Math.max(1, store.timelineResult.value.totalDamage)
  const remainDmg = Math.max(0, total - dealt)
  const remainPct = Math.max(0, Math.min(100, (remainDmg / total) * 100))
  return {
    mode: 'damage' as const,
    fillPct: remainPct,
    label: `剩余模拟血量 ${remainPct.toFixed(1)}% · 已打伤害 ${dealt.toLocaleString()} / 全轴总伤 ${store.timelineResult.value.totalDamage.toLocaleString()}`,
  }
})

// Team-wide Red Shoes stacks share one uninterrupted line on the first caster's row.
function getMergedBuffSegmentsForSlot(slot: number): MergedBuffSegment[] {
  const axisEnd = store.timelineResult.value.totalTicks
  const spans = (store.timelineResult.value.buffSpans ?? []).filter(
    (buff) => (sharedBuffRun(buff)?.slot ?? buff.sourceSlot) === slot && buff.startTick < axisEnd,
  )
  if (!spans.length) return []
  const points = new Set<number>()
  for (const sp of spans) {
    points.add(sp.startTick)
    points.add(Math.min(sp.endTick, axisEnd))
  }
  const sortedPts = Array.from(points).sort((a, b) => a - b)
  const segments: MergedBuffSegment[] = []
  for (let i = 0; i < sortedPts.length - 1; i++) {
    const a = sortedPts[i]
    const b = sortedPts[i + 1]
    if (b <= a) continue
    const active = spans.filter((sp) => sp.startTick <= a && sp.endTick >= b)
    if (!active.length) continue
    const buffs = groupBuffLayers(active)
    segments.push({
      startTick: a,
      endTick: b,
      buffs,
      color: buffs.length > 1 ? '#0ea5e9' : sharedBuffRun(buffs[0])?.color ?? buffs[0].color,
    })
  }
  return segments
}

const buffSegmentsBySlot = computed(() => new Map(store.team.value.map(({ slot }) => {
  const segments = getMergedBuffSegmentsForSlot(slot)
  let previous: { key: string; color: string; endTick: number } | undefined
  const line = segments.map((segment, index) => {
    const key = JSON.stringify(segment.buffs.map((buff) => JSON.stringify([
      buff.id, buff.sourceSlot, buff.targetSlot, buff.summary, buff.stacks,
    ])).sort())
    const firstInLine = previous?.endTick !== segment.startTick
    const changed = !firstInLine && previous?.key !== key
    let color = segment.color
    if (!firstInLine && previous) {
      if (!changed) color = previous.color
      else if (color === previous.color) color = color === '#7c3aed' ? '#b45309' : '#7c3aed'
    }
    previous = { key, color, endTick: segment.endTick }
    return {
      ...segment, color, firstInLine,
      lastInLine: segments[index + 1]?.startTick !== segment.endTick,
    }
  })
  return [slot, line]
})))

function clampPopoverPos(clientX: number, clientY: number) {
  const menuW = 320
  const menuH = 420
  const x = Math.max(12, Math.min(window.innerWidth - menuW - 12, clientX + 6))
  const y = Math.max(12, Math.min(window.innerHeight - menuH - 12, clientY + 6))
  return { x, y }
}

function openInsertMenuAt(slot: number, tick: number, clientX: number, clientY: number, afterUltimateId?: string, actionStepId?: string) {
  if (!store.team.value[slot]?.characterId) return
  const switchTick = tick
  const previous = [...releaseSpans.value.values()].reverse().find(({ step }) => step.startTick < tick)
  const ultimateAtCursor = store.steps.value.some(({ startTick, actionId }) =>
    startTick === tick && ACTION_MAP.get(actionId)?.skillType === 'Ultimate')
  if (!afterUltimateId && (ultimateAtCursor || (previous && previous.step.slot !== slot))) {
    tick = prepareInsertionTick(store.steps.value, store.formulaConfig.value, slot, tick, undefined, store.initialForegroundSlot.value)
  }
  insertSlot.value = slot
  store.cursorTick.value = Math.max(0, tick)
  const pos = clampPopoverPos(clientX, clientY)
  insertMenu.value = {
    open: true,
    slot,
    tick: Math.max(0, tick),
    switchTick,
    actionStepId,
    afterUltimateId,
    x: pos.x,
    y: pos.y,
  }
}

function onLaneContextMenu(ev: MouseEvent, slot: number) {
  ev.preventDefault()
  const target = ev.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  const x = Math.max(0, ev.clientX - rect.left)
  const tick = Math.max(0, Math.round(cardLayout.value.fromCanvas(x / pxPerTick.value)))
  const action = (ev.target as HTMLElement).closest<HTMLElement>('.action-bar')
  openInsertMenuAt(slot, tick, ev.clientX, ev.clientY, undefined, action?.dataset.stepId)
}

function openRulerCycleMenu(ev: PointerEvent) {
  const ruler = ev.target instanceof HTMLElement ? ev.target.closest<HTMLElement>('.ruler-area') : null
  if (!openingCycleMode.value || !ruler) return
  const slot = store.cursorHud.value?.activeSlot ?? store.initialForegroundSlot.value
  if (slot !== undefined) {
    const tick = Math.max(0, Math.round(cardLayout.value.fromCanvas((ev.clientX - ruler.getBoundingClientRect().left) / pxPerTick.value)))
    openInsertMenuAt(slot, tick, ev.clientX, ev.clientY)
  }
}

function onQuickInsertBtn(ev: MouseEvent, slot: number) {
  ev.stopPropagation()
  const cursor = store.cursorTick.value
  const selectedId = store.selectedStepId.value
  const selected = selectedId ? releaseSpans.value.get(selectedId) : undefined
  if (selected?.step.slot === slot && ACTION_MAP.get(selected.step.actionId)?.skillType === 'Ultimate' &&
      cursor >= selected.step.startTick && cursor <= selected.endTick) {
    openInsertMenuAt(slot, selected.endTick, ev.clientX, ev.clientY, selected.step.id)
    return
  }
  const afterSelected = selected && selected.step.slot !== slot && selected.releaseTick < selected.endTick &&
    (cursor === selected.step.startTick || cursor === selected.endTick)
  openInsertMenuAt(slot, afterSelected ? selected.releaseTick : cursor, ev.clientX, ev.clientY)
}

function handleInsertFromMenu(actionId: string) {
  store.cursorTick.value = insertMenu.value.tick
  store.insertActionAtCursor(insertMenu.value.slot, actionId, insertMenu.value.afterUltimateId)
  insertMenu.value.open = false
}

function onRulerClick(ev: MouseEvent) {
  if (ignoreLaneClick) return
  selectedResonanceId.value = null
  boxedStepIds.value = []
  const target = ev.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  const x = Math.max(0, ev.clientX - rect.left)
  store.cursorTick.value = Math.max(0, Math.round(cardLayout.value.fromCanvas(x / pxPerTick.value)))
}

function selectEvent(stepId: string, startTick: number) {
  setSelectedSteps([stepId])
  store.cursorTick.value = store.steps.value.find((step) => step.id === stepId)?.startTick ?? startTick
}

function openActionCalculation(event: TimelineEventResult) {
  selectEvent(event.stepId, event.visualStartTick ?? event.startTick)
  actionCalculationStepId.value = event.stepId
}

function selectWarningAction(stepId: string, tick: number) {
  selectEvent(stepId, tick)
  const card = cardLayout.value.cards.get(stepId)
  const viewport = tracksScrollRef.value
  if (card && viewport) {
    const visibleWidth = Math.max(0, viewport.clientWidth - TRACK_FIXED_WIDTH)
    viewport.scrollLeft = Math.max(0, card.start * pxPerTick.value - visibleWidth / 2)
  }
}

function selectResonance(resonance: TimelineResonanceEvent) {
  insertMenu.value.open = false
  boxedStepIds.value = []
  store.selectedStepId.value = null
  selectedResonanceId.value = resonance.id
  store.cursorTick.value = resonance.visualTick
}

function setSelectedSteps(ids: string[]) {
  selectedResonanceId.value = null
  store.selectedStepId.value = ids.length === 1 ? ids[0] : null
  boxedStepIds.value = ids.length > 1 ? ids : []
}

function onLanePointerDown(event: PointerEvent) {
  const canvas = tracksCanvasRef.value
  if (event.button !== 0 || !canvas || (event.target as HTMLElement).closest('button, .sp-buff-line')) return
  const bounds = canvas.getBoundingClientRect()
  const baseIds = event.ctrlKey || event.metaKey ? [...selectedIds.value] : []
  marquee.value = { pointerId: event.pointerId, x: event.clientX - bounds.left,
    y: event.clientY - bounds.top, baseIds, ids: baseIds }
  startSelectionScroll(event)
  event.preventDefault()
}

function updateMarquee(event: GesturePointer) {
  const state = marquee.value
  const canvas = tracksCanvasRef.value
  const viewport = tracksScrollRef.value?.getBoundingClientRect()
  if (!state || event.pointerId !== state.pointerId || !canvas || !viewport) return
  const bounds = canvas.getBoundingClientRect()
  const x = Math.max(viewport.left + TRACK_FIXED_WIDTH, Math.min(event.clientX, viewport.right)) - bounds.left
  const y = Math.max(0, Math.min(event.clientY, viewport.bottom, window.innerHeight) - bounds.top)
  if (!state.rect && Math.max(Math.abs(x - state.x), Math.abs(y - state.y)) < 4) return
  const left = Math.min(x, state.x)
  const top = Math.min(y, state.y)
  state.rect = { left, top, width: Math.abs(x - state.x), height: Math.abs(y - state.y) }
  const ids = new Set(state.baseIds)
  for (const bar of canvas.querySelectorAll<HTMLElement>('.action-bar[data-step-id]')) {
    const rect = bar.getBoundingClientRect()
    if (rect.right >= bounds.left + left && rect.left <= bounds.left + left + state.rect.width &&
      rect.bottom >= bounds.top + top && rect.top <= bounds.top + top + state.rect.height) ids.add(bar.dataset.stepId!)
  }
  state.ids = [...ids]
}

function deleteSelection() {
  store.deleteSteps(selectedIds.value)
  setSelectedSteps([])
}

function onBarPointerDown(event: PointerEvent, stepId: string, startTick: number) {
  const canvas = tracksCanvasRef.value
  if (event.button !== 0 || !canvas) return
  event.stopPropagation()
  insertMenu.value.open = false
  if (event.ctrlKey || event.metaKey) {
    toggleStepSelection(stepId, startTick)
    return
  }
  if (!selectedIds.value.includes(stepId)) selectEvent(stepId, startTick)
  const stepIds = [...selectedIds.value]
  const moving = store.steps.value.filter(({ id }) => stepIds.includes(id))
  const originTick = moving.find(({ id }) => id === stepId)?.startTick ?? startTick
  dragState.value = {
    pointerId: event.pointerId,
    stepId,
    stepIds,
    originClientX: event.clientX,
    originCanvasX: event.clientX - canvas.getBoundingClientRect().left,
    originTick,
    earliestTick: Math.min(originTick, ...moving.map((step) => step.startTick)),
    previewTick: originTick,
    moved: false,
  }
  startSelectionScroll(event)
}

function toggleStepSelection(stepId: string, startTick: number) {
  const selected = selectedIds.value
  setSelectedSteps(selected.includes(stepId) ? selected.filter((id) => id !== stepId) : [...selected, stepId])
  store.cursorTick.value = store.steps.value.find(({ id }) => id === stepId)?.startTick ?? startTick
}

function updateActionDrag(event: GesturePointer) {
  const drag = dragState.value
  const canvas = tracksCanvasRef.value
  if (!drag || event.pointerId !== drag.pointerId || !canvas) return
  if (!drag.moved && Math.abs(event.clientX - drag.originClientX) < 4) return
  drag.moved = true
  const dx = event.clientX - canvas.getBoundingClientRect().left - drag.originCanvasX
  const { cards, toCanvas, fromCanvas } = cardLayout.value
  const origin = cards.get(drag.stepId)?.start ?? toCanvas(drag.originTick)
  drag.previewTick = Math.max(drag.originTick - drag.earliestTick, Math.round(fromCanvas(origin + dx / pxPerTick.value)))
  store.cursorTick.value = drag.previewTick
}

function edgeScrollSpeed(position: number, start: number, end: number) {
  const edge = 36
  const left = Math.max(0, start + edge - position)
  const right = Math.max(0, position - end + edge)
  const distance = right - left
  return Math.sign(distance) * Math.min(10, Math.ceil(Math.abs(distance) * 10 / edge))
}

function updateSelectionScroll() {
  const pointer = gesturePointer
  const viewport = tracksScrollRef.value
  if (!pointer || !viewport) return
  if (marquee.value?.rect || dragState.value?.moved) {
    const bounds = viewport.getBoundingClientRect()
    const oldLeft = viewport.scrollLeft
    const oldTop = window.scrollY
    viewport.scrollLeft += edgeScrollSpeed(pointer.clientX, bounds.left + TRACK_FIXED_WIDTH, bounds.right)
    if (marquee.value?.rect) {
      if ((pointer.clientY < 36 && bounds.top < 36) ||
          (pointer.clientY > window.innerHeight - 36 && bounds.bottom > window.innerHeight - 36)) {
        window.scrollBy({ top: edgeScrollSpeed(pointer.clientY, 0, window.innerHeight), behavior: 'instant' })
      }
    }
    if (oldLeft !== viewport.scrollLeft || oldTop !== window.scrollY) {
      if (marquee.value) updateMarquee(pointer)
      else updateActionDrag(pointer)
    }
  }
  selectionScrollFrame = requestAnimationFrame(updateSelectionScroll)
}

function startSelectionScroll(event: PointerEvent) {
  if (selectionScrollFrame) cancelAnimationFrame(selectionScrollFrame)
  gesturePointer = event
  selectionScrollFrame = requestAnimationFrame(updateSelectionScroll)
}

function cancelSelectionGesture() {
  marquee.value = null
  dragState.value = null
  gesturePointer = undefined
  cancelAnimationFrame(selectionScrollFrame)
  selectionScrollFrame = 0
}

function abortSelectionGesture() {
  if (dragState.value?.moved) store.cursorTick.value = dragState.value.originTick
  cancelSelectionGesture()
}

function onGlobalPointerDown(ev: PointerEvent) {
  if (!insertMenu.value.open) return
  if (insertMenuRef.value && !insertMenuRef.value.contains(ev.target as Node)) {
    insertMenu.value.open = false
  }
}

function onGlobalPointerMove(ev: PointerEvent) {
  if (gesturePointer?.pointerId === ev.pointerId) {
    gesturePointer = ev
    if (marquee.value) updateMarquee(ev)
    else updateActionDrag(ev)
    return
  }
  if (thumbGrab !== null) return moveScrollbar(ev.clientX)
  const zd = zoomDrag.value
  if (zd) {
    const dx = ev.clientX - zd.originClientX
    if (!zd.moved && Math.abs(dx) >= 3) zd.moved = true
    if (zd.moved) {
      if (zd.source === 'scrollbar') zoomFromScrollbar(zd, dx)
      else pxPerTick.value = Math.max(MIN_PX_PER_TICK, Math.min(MAX_PX_PER_TICK, zd.originPxPerTick + dx * 0.045))
    }
    return
  }
}

function onGlobalPointerUp(event: PointerEvent) {
  if (gesturePointer?.pointerId === event.pointerId) {
    const selection = marquee.value
    const drag = dragState.value
    if (selection) {
      updateMarquee(event)
      if (selection.rect) {
        ignoreLaneClick = true
        window.setTimeout(() => { ignoreLaneClick = false }, 0)
        setSelectedSteps(selection.ids)
      }
    } else if (drag) {
      updateActionDrag(event)
      if (drag.moved) {
        const moved = store.moveSelectedSteps(drag.stepIds, drag.previewTick - drag.originTick, drag.stepId)
        if (!moved) store.cursorTick.value = drag.originTick
      } else {
        selectEvent(drag.stepId, drag.originTick)
      }
    }
    cancelSelectionGesture()
    return
  }
  thumbGrab = null
  if (zoomDrag.value) {
    if (zoomDrag.value.source === 'ruler' && !zoomDrag.value.moved) openRulerCycleMenu(event)
    lastRightClickAt = zoomDrag.value.moved ? 0 : Date.now()
    zoomDrag.value = null
  }
}

function isDraggingStep(stepId: string) {
  const drag = dragState.value
  return Boolean(drag?.moved && drag.stepIds.includes(stepId))
}

function getBarStartTick(stepId: string, defaultStartTick: number): number {
  const { cards, toCanvas } = dragCardLayout.value ?? cardLayout.value
  return cards.get(stepId)?.start ?? toCanvas(defaultStartTick)
}

function onBuffEnter(ev: MouseEvent, seg: MergedBuffSegment) {
  hoveredBuffSeg.value = { seg, x: ev.clientX, y: ev.clientY }
}

function onBuffMove(ev: MouseEvent) {
  if (hoveredBuffSeg.value) {
    hoveredBuffSeg.value.x = ev.clientX
    hoveredBuffSeg.value.y = ev.clientY
  }
}

function onBuffLeave() {
  hoveredBuffSeg.value = null
}

// Keyboard navigation & NTE-style timeline shortcuts (strictly page-scoped & text-selection safe!)
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function selectAdjacentStep(dir: 'w' | 'a' | 's' | 'd') {
  const events = store.timelineResult.value.events
  if (!events.length) return
  const curIdx = events.findIndex((e) => e.stepId === store.selectedStepId.value)
  if (curIdx < 0) {
    selectEvent(events[0].stepId, events[0].startTick)
    return
  }
  const cur = events[curIdx]
  if (dir === 'a') {
    const prev = events[Math.max(0, curIdx - 1)]
    if (prev) selectEvent(prev.stepId, prev.startTick)
  } else if (dir === 'd') {
    const next = events[Math.min(events.length - 1, curIdx + 1)]
    if (next) selectEvent(next.stepId, next.startTick)
  } else {
    const targetSlot = dir === 'w' ? cur.slot - 1 : cur.slot + 1
    const candidates = events.filter((e) => e.slot === targetSlot)
    if (!candidates.length) return
    let best = candidates[0]
    let bestDist = Math.abs(best.startTick - cur.startTick)
    for (const c of candidates) {
      const dist = Math.abs(c.startTick - cur.startTick)
      if (dist < bestDist) {
        best = c
        bestDist = dist
      }
    }
    selectEvent(best.stepId, best.startTick)
  }
}

function onKeyDown(ev: KeyboardEvent) {
  if (store.activePage.value !== 'timeline') return
  if (store.settingsOpen.value || store.strategyModalOpen.value || exportModalOpen.value || statisticsOpen.value || actionCalculationEvent.value) {
    return
  }
  if (ev.key === 'Escape') {
    if (insertMenu.value.open) {
      insertMenu.value.open = false
      return
    }
    if (showShortcutModal.value) {
      showShortcutModal.value = false
      return
    }
    if (selectedResonanceId.value) {
      selectedResonanceId.value = null
      return
    }
    if (marquee.value || dragState.value) {
      abortSelectionGesture()
      return
    }
    if (selectedIds.value.length) {
      setSelectedSteps([])
      return
    }
  }
  if (isEditableTarget(ev.target)) return

  const key = ev.key.toLowerCase()
  const mod = ev.ctrlKey || ev.metaKey

  if (ev.key === '?' || (ev.shiftKey && ev.key === '/')) {
    ev.preventDefault()
    showShortcutModal.value = !showShortcutModal.value
    return
  }
  if (mod && key === 'z' && !ev.shiftKey) {
    ev.preventDefault()
    store.undo()
    return
  }
  if (mod && (key === 'y' || (key === 'z' && ev.shiftKey))) {
    ev.preventDefault()
    store.redo()
    return
  }
  if (mod && key === 'c') {
    // If user selected text anywhere on page, preserve native text copy!
    const selectedText = window.getSelection()?.toString().trim()
    if (selectedText) return
    if (store.copySteps(selectedIds.value)) ev.preventDefault()
    return
  }
  if (mod && key === 'v') {
    if (store.pasteStepsAtCursor()) ev.preventDefault()
    return
  }
  if (mod && ev.key === 'Backspace') {
    ev.preventDefault()
    store.compactSteps()
    return
  }
  if ((ev.key === 'Delete' || ev.key === 'Backspace') && selectedIds.value.length) {
    ev.preventDefault()
    deleteSelection()
    return
  }
  if (mod || ev.altKey) return

  const delta = ev.shiftKey ? 5 : 1
  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
    ev.preventDefault()
    const next = store.cursorTick.value + (ev.key === 'ArrowLeft' ? -delta : delta)
    store.cursorTick.value = Math.max(0, Math.min(cardLayout.value.fromCanvas(timelineSpanTicks.value), next))
    return
  }
  if ((key === 'q' || key === 'e') && selectedIds.value.length) {
    ev.preventDefault()
    store.moveSelectedSteps(selectedIds.value, key === 'q' ? -delta : delta)
    return
  }
  if (key === 'w' || key === 'a' || key === 's' || key === 'd') {
    ev.preventDefault()
    selectAdjacentStep(key)
    return
  }
  if (['1', '2', '3', '4'].includes(ev.key)) {
    const idx = Number(ev.key) - 1
    if (store.team.value[idx]?.characterId) {
      ev.preventDefault()
      insertSlot.value = idx
    }
  }
}

onMounted(() => {
  syncScrollbar()
  scrollObserver = new ResizeObserver(syncScrollbar)
  if (tracksScrollRef.value) scrollObserver.observe(tracksScrollRef.value)
  if (tracksCanvasRef.value) scrollObserver.observe(tracksCanvasRef.value)
  window.addEventListener('pointerdown', onGlobalPointerDown)
  window.addEventListener('pointermove', onGlobalPointerMove)
  window.addEventListener('pointerup', onGlobalPointerUp)
  window.addEventListener('pointercancel', abortSelectionGesture)
  window.addEventListener('blur', abortSelectionGesture)
  window.addEventListener('keydown', onKeyDown)
})

onBeforeUnmount(() => {
  scrollObserver?.disconnect()
  window.removeEventListener('pointerdown', onGlobalPointerDown)
  window.removeEventListener('pointermove', onGlobalPointerMove)
  window.removeEventListener('pointerup', onGlobalPointerUp)
  window.removeEventListener('pointercancel', abortSelectionGesture)
  window.removeEventListener('blur', abortSelectionGesture)
  cancelSelectionGesture()
  window.removeEventListener('keydown', onKeyDown)
})

function exportCsv() {
  const rows = [
    ['时刻(s)', '耗时(s)', '角色', '动作', '类型', '期望伤害', '晕眩态', '反应釜后', '绝技条后', '破韧后', '命中规则'],
    ...store.timelineResult.value.events.map((e) => [
      (e.startTick / 10).toFixed(1),
      (e.durationTicks / 10).toFixed(1),
      e.characterName,
      e.actionName,
      e.skillType,
      e.damage,
      e.isStunnedHit ? '是' : '否',
      e.reactorAfter,
      e.ultAfter,
      e.stunAfter,
      e.matchedRuleLabel ?? '',
    ]),
  ]
  const csv = '\uFEFF' + rows.map((r) => r.join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `silver-palace-rotation-${Date.now()}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

</script>

<template>
  <div class="timeline-shell">
    <section class="card hud-combat">
      <div class="boss-hud-stage">
        <div class="boss-hud-left">
          <label v-if="!structuredToySharing" class="hud-plan-field">
            <span>轴名称</span>
            <input v-model="store.planTitle.value" class="field-input" type="text" maxlength="60" />
          </label>
          <strong v-else>{{ toyRotationTitle(store.team.value) }}</strong>
          <div class="hud-quick-stats">
            <span>总伤 <strong>{{ store.timelineResult.value.totalDamage.toLocaleString() }}</strong></span>
            <span>轴长 <strong>{{ store.timelineResult.value.totalSeconds }}s</strong></span>
            <template v-if="rotationSegments">
              <span>循环轮 DPS <strong class="hud-dps">{{ rotationSegments.cycle.dps.toLocaleString() }}</strong></span>
              <span>首轮 DPS <strong>{{ rotationSegments.opening.dps.toLocaleString() }}</strong></span>
            </template>
            <span v-else>{{ store.enemy.value.targetCount === 2 ? '双目标合计 DPS' : 'DPS' }} <strong class="hud-dps">{{ store.timelineResult.value.dps.toLocaleString() }}</strong></span>
          </div>
          <div class="rotation-mode-bar">
            <RotationObjectiveSelect v-model="store.editorRotationObjective.value" :can-kill="store.canKillEnemy.value" allow-opening-cycle />
            <button v-if="store.rotationSettings.value.offensiveAssist" type="button" class="btn btn-sm"
              title="关闭进攻辅助减伤，保留当前动作" @click="store.disableOffensiveAssist()">
              进攻辅助 −4% ×
            </button>
            <div v-if="selfCheckLabel" class="cycle-check" @mouseenter="selfCheckOpen = true" @mouseleave="selfCheckOpen = false">
              <button
                type="button"
                class="cycle-check-trigger"
                :class="{ passed: balance?.sustainable, failed: repeatability?.warnings.length }"
                aria-describedby="timeline-self-check-tooltip"
                @focus="selfCheckOpen = true"
                @blur="selfCheckOpen = false"
                @click="selfCheckOpen = true"
                @keydown.esc.stop.prevent="selfCheckOpen = false"
              >{{ selfCheckLabel }}</button>
              <div v-show="selfCheckOpen" id="timeline-self-check-tooltip" role="tooltip" class="cycle-check-tooltip">
                <template v-if="repeatability">
                  <p v-if="balance?.sustainable && openingCycleMode">循环段已额外回放 {{ repeatability.rounds - 1 }} 次，资源可循环。</p>
                  <p v-else-if="balance?.sustainable">已检查 {{ repeatability.rounds }} 轮，资源可循环。</p>
                  <template v-else-if="repeatability.warnings.length">
                    <p v-if="openingCycleMode && repeatability.rounds === 1">首轮或首遍循环存在动作问题</p>
                    <p v-else>第 {{ repeatability.rounds }} {{ openingCycleMode ? '遍循环出现动作问题' : '轮自检发现以下问题' }}</p>
                    <ul>
                      <li v-for="(warning, index) in repeatability.warnings" :key="index">
                        {{ (warning.tick / 10).toFixed(1) }}s · {{ warning.message }}
                      </li>
                    </ul>
                  </template>
                  <p v-else-if="openingCycleMode">循环段已额外回放 {{ repeatability.rounds - 1 }} 次，动作均可执行，资源尚未确认稳定。</p>
                  <p v-else>已检查 {{ repeatability.rounds }} 轮，资源尚未稳定。</p>
                  <template v-if="repeatability.resourceNotes?.length">
                    <p>首遍循环的资源变化</p>
                    <ul><li v-for="note in repeatability.resourceNotes" :key="note">{{ note }}</li></ul>
                  </template>
                </template>
                <ul v-if="selfCheckEvents.length">
                  <li v-for="event in selfCheckEvents" :key="event.stepId">
                    {{ (event.startTick / 10).toFixed(1) }}s · {{ event.characterName }} · {{ event.selfCheckNote }}
                  </li>
                </ul>
              </div>
            </div>
            <small v-if="openingCycleMode && !rotationSegments" class="muted" role="status">右键时间轴设置循环起始点</small>
          </div>
        </div>

        <div v-if="store.cursorHud.value" class="boss-bar-center" :class="{ stunned: store.cursorHud.value.enemyStunned }">
          <div class="boss-title-row">
            <span class="boss-ornament">◆</span>
            <strong class="boss-name">{{ store.enemy.value.name }}</strong>
            <span class="muted" style="font-size: 11px">Lv.{{ store.enemy.value.level }} · 防御 {{ store.enemy.value.def }}</span>
            <span class="boss-ornament">◆</span>
          </div>

          <!-- Red Bar: Real HP (finite enemy) OR Cumulative Dealt Damage / Total Rotation Damage -->
          <div class="boss-hp-frame">
            <div class="boss-hp-fill" :style="{ width: `${bossBarMetrics.fillPct}%` }" />
            <span class="boss-hp-label">{{ bossBarMetrics.label }}</span>
          </div>

          <!-- Boss Break / Stun Gauge directly below -->
          <div class="boss-stun-track">
            <div
              class="boss-stun-fill"
              :class="{ stunned: store.cursorHud.value.enemyStunned }"
              :style="{
                width: `${Math.min(100, (store.cursorHud.value.enemyStun / store.cursorHud.value.enemyMaxStun) * 100)}%`,
              }"
            />
            <span class="boss-stun-text">
              <template v-if="store.cursorHud.value.enemyStunLocked">
                处决锁条中 · 剩余 {{ store.cursorHud.value.enemyStunRemainSec.toFixed(1) }}s
              </template>
              <template v-else-if="store.cursorHud.value.enemyStunned">
                虚弱中 · 剩余 {{ store.cursorHud.value.enemyStunRemainSec.toFixed(1) }}s
                <template v-if="store.cursorHud.value.enemyExecutionAvailable"> · 可处决</template>
              </template>
              <template v-else>
                破韧槽 {{ store.cursorHud.value.enemyStun }} / {{ store.cursorHud.value.enemyMaxStun }}
              </template>
            </span>
          </div>

          <div class="boss-sub-row">
            <div class="boss-res-icons">
              <div
                v-for="el in teamElements"
                :key="el"
                class="res-icon-chip"
                :title="`${el}谐振：${Math.round(store.cursorHud.value.enemyResonance[el] ?? 0)} / ${store.cursorHud.value.enemyResonanceThreshold}`"
              >
                <img :src="ELEMENT_ICON_MAP[el]" class="res-elem-img" alt="" />
                <div class="res-mini-bar">
                  <div
                    class="res-mini-fill"
                    :style="{
                      width: `${Math.min(100, ((store.cursorHud.value.enemyResonance[el] ?? 0) / store.cursorHud.value.enemyResonanceThreshold) * 100)}%`,
                    }"
                  />
                </div>
                <span class="res-val">{{ Math.round(store.cursorHud.value.enemyResonance[el] ?? 0) }}</span>
              </div>
            </div>
            <div
              class="boss-vulnerability"
              :class="{ active: store.cursorHud.value.enemyStunned }"
              :title="`谐振累积速率 ${defenseLossPct}%。虚弱期间，防御损耗提高追击直伤，谐振累积速率提高槽值。`"
            >
              <span>防御损耗 {{ defenseLossPct }}%</span>
            </div>
          </div>
        </div>

        <div class="boss-hud-right">
          <label v-if="!structuredToySharing" class="hud-plan-field">
            <span>轴备注</span>
            <input v-model="store.planNote.value" class="field-input" type="text" maxlength="280" />
          </label>
          <WorkspacePlanBar compact />
          <div class="boss-hud-actions">
            <button type="button" class="btn btn-sm" @click="statisticsOpen = true">排轴统计</button>
            <button type="button" class="btn btn-sm btn-primary" @click="store.openStrategySettings">
              ⚡ 智能排轴
            </button>
            <button type="button" class="btn btn-sm" @click="exportModalOpen = true">
              🖼️ 导出长图
            </button>
            <button type="button" class="btn btn-sm" @click="showShortcutModal = true">? 快捷键</button>
          </div>
        </div>
      </div>
    </section>

    <!-- MAIN 2-COLUMN WORKSPACE: Wide Timeline (Unified Frozen Character Column + Tracks + Reactor Bar) + Right Action Inspector -->
    <div class="timeline-workspace-2col">
      <section class="card track-panel">
        <div class="toolbar">
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm" :disabled="!store.undoStack.value.length" @click="store.undo()">
              撤销
            </button>
            <button type="button" class="btn btn-sm" :disabled="!store.redoStack.value.length" @click="store.redo()">
              重做
            </button>
            <button type="button" class="btn btn-sm" :disabled="!selectedStep" @click="store.compactSteps()">前移紧缩</button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="!selectedIds.length"
              @click="store.copySteps(selectedIds)"
            >
              复制
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="!store.clipboardSteps.value.length"
              @click="store.pasteStepsAtCursor()"
            >
              粘贴
            </button>
            <button
              type="button"
              class="btn btn-sm btn-danger"
              :disabled="!selectedIds.length"
              @click="deleteSelection"
            >
              删除选中
            </button>
            <button type="button" class="btn btn-sm" @click="store.clearSteps()">清空轴</button>
          </div>
          <div class="zoom-controls">
            <span class="muted">游标时刻 <strong>{{ (cursorClock / 10).toFixed(1) }}s</strong></span>
            <span class="pill">缩放 {{ zoomPct }}%</span>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="pxPerTick === DEFAULT_PX_PER_TICK"
              @click="resetDefaultZoom"
            >
              重置缩放
            </button>
            <label class="release-marker-toggle">
              <input v-model="showReleaseMarkers" type="checkbox" />
              切人标记
            </label>
            <div
              v-if="store.cursorHud.value"
              class="stamina-meter muted"
              role="meter"
              aria-label="队伍体力"
              aria-valuemin="0"
              :aria-valuemax="store.cursorHud.value.teamStaminaMax"
              :aria-valuenow="Math.round(store.cursorHud.value.teamStamina)"
            >
              <span>体力</span>
              <span class="progress-track" aria-hidden="true">
                <span
                  class="progress-fill"
                  :style="{ width: `${100 * store.cursorHud.value.teamStamina / store.cursorHud.value.teamStaminaMax}%` }"
                />
              </span>
              <strong>{{ Math.round(store.cursorHud.value.teamStamina) }}/{{ store.cursorHud.value.teamStaminaMax }}</strong>
            </div>
          </div>
          <div class="toolbar-group">
            <button type="button" class="btn btn-sm" @click="exportCsv">导出 CSV</button>
          </div>
        </div>


        <!-- Unified Scrollable Multi-Track Canvas with FROZEN Left Character Status Column -->
        <div ref="tracksScrollRef" id="rotation-tracks" class="tracks-scroll" @scroll="syncScrollbar">
          <div ref="tracksCanvasRef" class="tracks-canvas" :style="{ width: `${timelineSpanTicks * pxPerTick + TRACK_FIXED_WIDTH}px` }">
            <!-- Time Ruler (Left-click moves cursor, Right-drag zooms, Double right-click resets zoom) -->
            <div class="ruler-row">
              <div class="track-label ruler-corner muted">
                角色状态 / 时间尺 (s)
              </div>
              <div
                class="ruler-area"
                title="左键定位游标 · 右键水平拖动调节缩放 · 右键双击恢复默认缩放"
                @click="onRulerClick"
                @pointerdown="onZoomAreaPointerDown"
                @contextmenu.prevent
              >
                <div
                  v-for="sec in rulerSeconds"
                  :key="sec"
                  class="ruler-mark"
                  :style="{ left: `${rulerTick(sec * 10) * pxPerTick}px` }"
                >
                  {{ sec }}s
                </div>
                <div class="cursor-line" :style="{ left: `${cursorCanvasTick * pxPerTick}px` }" />
              </div>
            </div>

            <!-- 4 Aligned Fixed-Height Character Tracks (108px each!) -->
            <div
              v-for="m in store.team.value"
              :key="m.slot"
              class="track-row"
              :class="{ 'is-foreground-row': store.cursorHud.value?.activeSlot === m.slot }"
            >
              <!-- Frozen Unified Character Status Card aligned 1:1 with Track Row -->
              <div
                class="track-label char-status-cell"
                :class="{ foreground: store.cursorHud.value?.activeSlot === m.slot }"
                @click="m.characterId && (insertSlot = m.slot)"
              >
                <template v-if="m.characterId && CHARACTER_MAP.get(m.characterId) && store.cursorHud.value">
                  <div class="cs-top">
                    <div class="cs-av-wrap">
                      <img :src="CHARACTER_MAP.get(m.characterId)!.avatarUrl" class="cs-av" alt="" />
                    </div>
                    <div class="cs-name-col">
                      <div class="cs-name-row">
                        <strong class="cs-name">{{ CHARACTER_MAP.get(m.characterId)!.name }}</strong>
                        <img :src="CHARACTER_MAP.get(m.characterId)!.elementIconUrl" class="cs-mini-ic" alt="" />
                        <img :src="CHARACTER_MAP.get(m.characterId)!.professionIconUrl" class="cs-mini-ic" alt="" />
                      </div>
                      <span class="muted cs-share">占比 {{ store.timelineResult.value.slotShare[m.slot] ?? 0 }}%</span>
                    </div>
                    <span
                      class="cs-reactor"
                      role="meter"
                      aria-label="个人反应釜"
                      :aria-valuemax="REACTOR_MAX"
                      :aria-valuenow="Math.floor(store.cursorHud.value.slotReactor[m.slot])"
                      :title="`个人反应釜 ${Math.floor(store.cursorHud.value.slotReactor[m.slot])}/${REACTOR_MAX}`"
                      :style="{ '--reactor-fill': `${100 * store.cursorHud.value.slotReactor[m.slot] / REACTOR_MAX}%` }"
                    >
                      <strong>{{ Math.floor(store.cursorHud.value.slotReactor[m.slot]) }}</strong>
                    </span>
                    <button
                      type="button"
                      class="btn btn-sm cs-add-btn"
                      title="在当前游标处为该角色插入动作（也可在轨道右键）"
                      @click="onQuickInsertBtn($event, m.slot)"
                    >
                      +
                    </button>
                  </div>

                  <!-- Live Ult Gauge -->
                  <div class="cs-gauge-row">
                    <span class="cs-gauge-lbl">绝技</span>
                    <div class="progress-track" style="flex: 1; height: 6px">
                      <div
                        class="progress-fill"
                        :style="{
                          width: `${Math.min(100, ((store.cursorHud.value.slotUlt[m.slot] ?? 0) / (store.cursorHud.value.slotUltMax[m.slot] || 100)) * 100)}%`,
                          background:
                            (store.cursorHud.value.slotUlt[m.slot] ?? 0) >= (store.cursorHud.value.slotUltMax[m.slot] || 100)
                              ? 'var(--gold)'
                              : 'var(--accent)',
                        }"
                      />
                    </div>
                    <span class="cs-gauge-num">
                      {{ Math.round(store.cursorHud.value.slotUlt[m.slot] ?? 0) }}/{{ store.cursorHud.value.slotUltMax[m.slot] }}
                    </span>
                  </div>

                  <!-- Live Weapon Resource Gauge -->
                  <div v-for="gauge in weaponGauges(m.characterId, m.slot)" :key="gauge.name" class="cs-gauge-row">
                    <span class="cs-gauge-lbl">{{ gauge.name }}</span>
                    <div class="progress-track" style="flex: 1; height: 5px">
                      <div
                        class="progress-fill"
                        :style="{
                          width: `${gauge.value / gauge.max * 100}%`,
                          background: '#0891b2',
                        }"
                      />
                    </div>
                    <span class="cs-gauge-num">
                      {{ Number(gauge.value.toFixed(1)) }}/{{ gauge.max }}
                    </span>
                  </div>
                </template>
                <div v-else class="muted" style="font-size: 12px">空槽位 {{ m.slot + 1 }}</div>
              </div>

              <!-- Fixed-Height Action Lane (Right-Click to Insert!) -->
              <div
                class="track-lane"
                @click="onRulerClick"
                @pointerdown="onLanePointerDown"
                @contextmenu="onLaneContextMenu($event, m.slot)"
              >
                <div
                  v-for="interval in cardLayout.maskBands"
                  :key="interval.stepId"
                  v-show="!isDraggingStep(interval.stepId)"
                  class="time-stop-band"
                  :class="{ 'time-slow-band': interval.slowRate !== undefined }"
                  :data-mask-ticks="interval.endTick - interval.startTick"
                  :data-slow-rate="interval.slowRate"
                  :style="{ left: `${(cardLayout.cards.get(interval.stepId)?.start ?? cardLayout.toCanvas(interval.startTick)) * pxPerTick}px`, width: `${(interval.endTick - interval.startTick) * pxPerTick}px` }"
                />
                <div
                  v-for="wait in continuationBands.filter((item) => item.slot === m.slot)"
                  :key="wait.nextStepId"
                  v-show="!isDraggingStep(wait.stepId) && !isDraggingStep(wait.nextStepId)"
                  class="action-continuation-wait"
                  :style="{ left: `${wait.left}px`, width: `${wait.width}px` }"
                  :title="`等待后续动作解锁 ${(wait.ticks / 10).toFixed(1)} 秒`"
                />
                <!-- NTE-style Single Merged Horizontal Buff Line -->
                <div
                  v-for="(seg, sIdx) in buffSegmentsBySlot.get(m.slot)"
                  :key="`${m.slot}_seg_${sIdx}_${seg.startTick}`"
                  class="sp-buff-line"
                  :class="{ 'buff-line-start': seg.firstInLine, 'buff-line-end': seg.lastInLine }"
                  :style="{
                    left: `${toVisualTick(seg.startTick) * pxPerTick}px`,
                    top: '14px',
                    width: `${(toVisualTick(seg.endTick) - toVisualTick(seg.startTick)) * pxPerTick}px`,
                    '--buff-color': seg.color,
                  }"
                  @mouseenter="onBuffEnter($event, seg)"
                  @mousemove="onBuffMove"
                  @mouseleave="onBuffLeave"
                  @click.stop
                />

                <button
                  v-for="marker in manualSwitchMarkers.filter((event) => event.slot === m.slot)"
                  :key="marker.stepId"
                  :data-switch-marker="marker.stepId"
                  type="button"
                  class="timeline-switch-marker"
                  :class="{ invalid: marker.warnings.length }"
                  :style="{ left: `${(dragCardLayout ?? cardLayout).cards.get(marker.stepId)!.start * pxPerTick}px` }"
                  :title="marker.warnings[0] ?? `切换至${marker.characterName} · ${(marker.startTick / 10).toFixed(1)}s`"
                  :aria-label="`切换至${marker.characterName}`"
                  @pointerdown.stop
                  @click.stop="store.cursorTick.value = marker.visualStartTick ?? marker.startTick"
                  @contextmenu.stop.prevent="openInsertMenuAt(marker.slot, marker.visualStartTick ?? marker.startTick, $event.clientX, $event.clientY)"
                />

                <!-- Draggable Action Bars (centered cleanly in fixed 108px row) -->
                <button
                  v-for="ev in store.timelineResult.value.events.filter((event) => event.slot === m.slot && event.actionId !== SWITCH_CHARACTER_ACTION_ID)"
                  :key="ev.stepId"
                  :data-step-id="ev.stepId"
                  type="button"
                  class="action-bar"
                  :class="[
                    `bar-${ev.skillType}`,
                    {
                      selected: (marquee?.rect ? marquee.ids : selectedIds).includes(ev.stepId),
                      stunnedHit: ev.isStunnedHit,
                      dragging: isDraggingStep(ev.stepId),
                      'narrow-action': barWidth(ev) < 60,
                    },
                  ]"
                  :style="{
                    left: `${getBarStartTick(ev.stepId, ev.visualStartTick ?? ev.startTick) * pxPerTick}px`,
                    width: `${barWidth(ev)}px`,
                    backgroundColor: ev.warnings.length ? '#64748b' : actionColor(ev.actionId, ev.skillType),
                  }"
                  :aria-label="ev.actionName"
                  :aria-pressed="(marquee?.rect ? marquee.ids : selectedIds).includes(ev.stepId)"
                  :data-charge-level="CHARGE_SEGMENT_MAP.get(ev.actionId)?.level"
                  :title="actionBarTitle(ev)"
                  @pointerdown="onBarPointerDown($event, ev.stepId, ev.visualStartTick ?? ev.startTick)"
                  @click.stop
                  @dblclick.stop="openActionCalculation(ev)"
                  @keydown.space.stop.prevent="$event.ctrlKey || $event.metaKey
                    ? toggleStepSelection(ev.stepId, ev.visualStartTick ?? ev.startTick)
                    : selectEvent(ev.stepId, ev.visualStartTick ?? ev.startTick)"
                  @keydown.enter.stop.prevent="openActionCalculation(ev)"
                >
                  <span
                    v-if="!ev.warnings.length && releaseMarks.has(ev.stepId)"
                    class="action-release-mark"
                    :style="{ left: `${releaseMarks.get(ev.stepId)}px` }"
                    aria-hidden="true"
                  />
                  <span
                    v-if="switchLockWidths.has(ev.stepId)"
                    class="action-switch-lock"
                    :style="{ width: switchLockWidths.get(ev.stepId) }"
                    aria-hidden="true"
                  />
                  <img
                    v-if="!CHARGE_SEGMENT_MAP.has(ev.actionId) && ACTION_MAP.get(ev.actionId)?.iconUrl"
                    :src="ACTION_MAP.get(ev.actionId)!.iconUrl"
                    class="bar-skill-icon"
                    draggable="false"
                    alt=""
                  />
                  <div class="bar-text-col">
                    <span class="bar-name">{{ barLabel(ev) }}</span>
                    <span v-if="ev.warnings.length" class="bar-dmg">{{ ev.pendingDetachFollowUp ? '待衔接' : '未结算' }}</span>
                    <span v-else-if="ev.skillType !== 'Parry' && !ev.chargePreparation" class="bar-dmg">
                      {{ (directDamage(ev) / 1000).toFixed(1) }}k
                    </span>
                  </div>
                </button>

                <button
                  v-for="marker in backgroundHitMarkers.get(m.slot) ?? []"
                  :key="marker.hits[0].hit.visualTick"
                  type="button"
                  class="background-hit-marker"
                  :style="{ left: `${marker.left}px` }"
                  :title="backgroundHitTitle(marker.hits)"
                  :aria-label="backgroundHitTitle(marker.hits)"
                  :aria-pressed="marker.hits.some(({ event, hit }) => event.stepId === store.selectedStepId.value && hit.visualTick === store.cursorTick.value)"
                  @pointerdown.stop
                  @click.stop="selectBackgroundHit(marker.hits[0])"
                />

                <button
                  v-for="marker in resonanceMarkers.get(m.slot) ?? []"
                  :key="marker.events[0].id"
                  type="button"
                  class="resonance-marker"
                  :class="`elem-${(marker.events.find(({ id }) => id === selectedResonanceId) ?? marker.events[0]).element}`"
                  :style="{ left: `${marker.left}px` }"
                  :aria-pressed="marker.events.some(({ id }) => id === selectedResonanceId)"
                  :aria-label="marker.events.length === 1 ? `查看谐振·${marker.events[0].effectName}` : `查看 ${marker.events.length} 次谐振触发`"
                  :title="resonanceMarkerTitle(marker.events)"
                  @pointerdown.stop
                  @click.stop="selectResonance(marker.events[0])"
                >
                  <span aria-hidden="true" class="resonance-marker-triangle" />
                  <span v-if="marker.events.length > 1" aria-hidden="true" class="resonance-marker-count">×{{ marker.events.length }}</span>
                </button>

                <div class="cursor-line" :style="{ left: `${cursorCanvasTick * pxPerTick}px` }" />
              </div>
            </div>
            <div v-if="marquee?.rect" class="selection-marquee" aria-hidden="true" :style="{
              left: `${marquee.rect.left}px`, top: `${marquee.rect.top}px`,
              width: `${marquee.rect.width}px`, height: `${marquee.rect.height}px`,
            }" />
            <div
              v-if="cycleStartCard"
              class="cycle-start-line"
              :class="{ invalid: !rotationSegments }"
              :style="{ left: `calc(var(--track-label-width) + ${cycleStartCard.start * pxPerTick}px)` }"
              aria-hidden="true"
            ><span>循环起始</span></div>
          </div>
        </div>

        <div
          ref="scrollbarRef"
          class="timeline-scrollbar"
          :class="{ resizing: zoomDrag?.source === 'scrollbar' && zoomDrag.moved }"
          role="scrollbar"
          aria-label="时间轴横向滚动条"
          aria-controls="rotation-tracks"
          aria-orientation="horizontal"
          :aria-valuenow="Math.round(scrollFraction * 100)"
          tabindex="0"
          title="左键拖动平移 · 右键向左拖放大、向右拖缩小 · 右键双击重置"
          @pointerdown="onScrollbarPointerDown"
          @contextmenu.prevent
          @keydown="onScrollbarKeyDown"
        >
          <div
            class="scrollbar-thumb"
            :style="{ width: `${thumbRatio * 100}%`, left: `${scrollFraction * (1 - thumbRatio) * 100}%` }"
          />
        </div>

        <!-- Warnings -->
        <div v-if="store.timelineResult.value.warnings.length" class="warn-box">
          <strong>排轴校验提醒（{{ store.timelineResult.value.warnings.length }}）</strong>
          <ul>
            <li v-for="(w, i) in store.timelineResult.value.warnings.slice(0, 6)" :key="i">
              <button v-if="w.stepId" class="warning-action" type="button" @click="selectWarningAction(w.stepId, w.tick)">
                {{ (w.tick / 10).toFixed(1) }}s · {{ w.message }}
              </button>
              <template v-else>{{ (w.tick / 10).toFixed(1) }}s · {{ w.message }}</template>
            </li>
          </ul>
        </div>

      </section>

      <!-- Action and resonance inspector -->
      <aside class="card inspector-panel">
        <h2 class="card-title">{{ selectedResonance ? '谐振详情与结算面板' : '动作详情' }}</h2>
        <ResonanceInspector
          v-if="selectedResonance"
          :resonance="selectedResonance"
          :source="resonanceSource"
          :alternatives="resonanceAlternatives"
          :buffs="resonanceBuffs"
          @select="selectResonance"
        />
        <div v-else-if="selectedEvent" class="inspector-body">
          <div class="ins-head">
            <div style="display: flex; align-items: center; gap: 8px">
              <img
                v-if="ACTION_MAP.get(selectedEvent.actionId)?.iconUrl"
                :src="ACTION_MAP.get(selectedEvent.actionId)!.iconUrl"
                class="action-icon"
                alt=""
              />
              <strong>{{ selectedEvent.characterName }} · {{ selectedEvent.actionName }}</strong>
            </div>
            <span v-if="selectedEvent.skillType !== 'Parry'" class="pill" :class="`elem-${selectedEvent.element}`">{{ selectedEvent.element }}</span>
          </div>

          <div class="ins-readonly-time">
            <div class="stat-tile">
              <span>期望伤害</span>
              <strong class="ins-damage">{{ directDamage(selectedEvent).toLocaleString() }}</strong>
            </div>
            <div class="stat-tile">
              <span>动作耗时</span>
              <strong>{{ actionTime(selectedEvent.durationTicks) }}</strong>
              <small v-if="selectedHandoff" class="muted">起手后 {{ selectedHandoff }} 切出</small>
            </div>
            <div class="stat-tile">
              <span>开始时刻</span>
              <strong>{{ actionTime(selectedEvent.startTick) }}</strong>
            </div>
          </div>

          <section v-if="selectedActionPanel" class="ins-section">
            <div class="ins-section-header">
              <h3>角色面板</h3>
              <small class="muted">{{ selectedActionPanel.caption }}</small>
            </div>
            <dl class="ins-panel-grid">
              <div v-for="row in selectedActionPanel.rows" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd>{{ row.value }}</dd>
              </div>
            </dl>
          </section>

          <section class="ins-section">
            <h3>资源变化</h3>
            <dl class="ins-resources">
              <div v-for="row in selectedActionResources" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd>{{ row.value }}</dd>
              </div>
            </dl>
          </section>

          <button type="button" class="btn btn-sm ins-calculation-button" aria-haspopup="dialog" @click="openActionCalculation(selectedEvent)">
            计算详情
          </button>
        </div>
        <div v-else-if="selectedIds.length > 1" class="muted" role="status">已选中 {{ selectedIds.length }} 个动作</div>
        <div v-else class="muted">单击动作看摘要，双击查看计算详情。点击小三角查看谐振结算。</div>
      </aside>
    </div>

    <!-- NTE-Style Right-Click Floating Action Insert Popover (Click blank area or Esc to close) -->
    <div
      v-if="insertMenu.open"
      ref="insertMenuRef"
      class="insert-popover"
      :style="{ left: `${insertMenu.x}px`, top: `${insertMenu.y}px` }"
    >
      <div class="ip-header">
        <div style="display: flex; align-items: center; gap: 6px">
          <img
            v-if="store.team.value[insertMenu.slot]?.characterId"
            :src="CHARACTER_MAP.get(store.team.value[insertMenu.slot].characterId!)?.avatarUrl"
            class="ip-av"
            alt=""
          />
          <strong>
            {{
              store.team.value[insertMenu.slot]?.characterId
                ? CHARACTER_MAP.get(store.team.value[insertMenu.slot].characterId!)?.name
                : ''
            }}
          </strong>
          <span class="pill pill-accent">t = {{ (insertMenu.tick / 10).toFixed(1) }}s</span>
        </div>
        <button type="button" class="btn btn-sm" @click="insertMenu.open = false">✕</button>
      </div>

      <button v-if="openingCycleMode" type="button" class="action-btn cycle-start-option"
        :class="{ locked: cycleStartWarning }" :disabled="Boolean(cycleStartWarning)" @click="toggleCycleStart">
        <div class="action-btn-head">
          <strong>{{ !cycleStartAction ? '插入循环起始标记' : cycleStartAction.startTick === cycleMenuAction?.startTick ? '移除循环起始标记' : '移动循环起始标记到此' }}</strong>
          <span v-if="cycleMenuAction" class="pill">{{ (calculationTickFromVisual(cycleMenuAction.startTick, timeStopIntervals) / 10).toFixed(1) }}s</span>
        </div>
        <div v-if="cycleStartWarning" class="lock-reason">{{ cycleStartWarning }}</div>
      </button>

      <label class="toggle-line">
        <input v-model="showUnavailableActions" type="checkbox" />
        <span>显示不可插入动作（含前置连段/能量原因）</span>
      </label>

      <div class="ip-action-list">
        <button
          v-for="item in visibleMenuActions"
          :key="item.action.id"
          type="button"
          class="action-btn"
          :class="{ locked: !item.allowed, followup: item.isComboFollowUp }"
          :disabled="!item.allowed"
          @click="handleInsertFromMenu(item.action.id)"
        >
          <div class="action-btn-row">
            <div class="action-icon-wrap">
              <img v-if="item.action.iconUrl" :src="item.action.iconUrl" class="action-icon" alt="" />
              <span v-else class="action-icon-fallback">{{ item.action.shortName }}</span>
            </div>
            <div class="action-btn-body">
              <div class="action-btn-head">
                <strong>{{ item.action.name }}</strong>
                <div style="display: flex; gap: 4px; align-items: center">
                  <span v-if="item.isComboFollowUp" class="pill pill-gold">连段可接</span>
                  <span v-if="item.allowed && item.continuationReadyTick !== undefined" class="pill">
                    等待 {{ ((item.continuationReadyTick - insertMenu.tick) / 10).toFixed(1) }}s
                  </span>
                  <span class="keycap">{{ item.action.inputKey }}</span>
                  <span class="pill">{{ (item.durationTicks / 10).toFixed(1) }}s</span>
                </div>
              </div>
              <div v-if="item.action.gunaPractice" class="action-btn-meta muted">
                <span>将学术预演转为学术成果</span>
              </div>
              <div v-else-if="item.action.skillType === 'Parry'" class="action-btn-meta muted">
                <span>反应釜 +{{ store.enemy.value.parryReactorGain ?? 0 }}</span>
              </div>
              <div v-else class="action-btn-meta muted">
                <span>釜 +{{ menuGainFormat.format(item.action.reactorGain) }}</span>
                <span>绝 +{{ menuGainFormat.format(item.action.ultGain) }}</span>
                <span>破 {{ menuGainFormat.format(item.action.stunGain) }}</span>
                <span>谐 {{ menuGainFormat.format(item.action.resonanceGain) }}</span>
              </div>
              <div v-if="!item.allowed && item.reason" class="lock-reason">
                {{ item.reason }}
              </div>
            </div>
          </div>
        </button>
        <button
          type="button"
          class="action-btn manual-switch-option"
          :class="{ locked: manualSwitchWarning }"
          :disabled="Boolean(manualSwitchWarning)"
          @click="toggleManualSwitch"
        >
          <div class="action-btn-head">
            <strong>{{ existingSwitchMarker ? '移除切人标记' : '切人' }}</strong>
            <span class="pill">{{ (calculationTickFromVisual(insertMenu.switchTick, timeStopIntervals) / 10).toFixed(1) }}s</span>
          </div>
          <div v-if="manualSwitchWarning" class="lock-reason">{{ manualSwitchWarning }}</div>
        </button>
      </div>
    </div>

    <!-- Floating NTE-style Merged Buff Line Hover Tooltip -->
    <div
      v-if="hoveredBuffSeg"
      class="buff-float-tooltip"
      :style="{ left: `${hoveredBuffSeg.x + 12}px`, top: `${hoveredBuffSeg.y + 14}px` }"
    >
      <div class="buff-tt-time">
        增益效果 {{ (hoveredBuffSeg.seg.startTick / 10).toFixed(1) }}s ～ {{ (hoveredBuffSeg.seg.endTick / 10).toFixed(1) }}s
        （共 {{ hoveredBuffSeg.seg.buffs.length }} 项）
      </div>
      <div
        v-for="sp in hoveredBuffSeg.seg.buffs"
        :key="`${sp.id}_${sp.sourceSlot}`"
        class="buff-tt-item"
      >
        <div class="buff-tt-head">
          <span class="buff-tt-dot" :style="{ background: sharedBuffRun(sp)?.color ?? sp.color }" />
          <strong>{{ sp.name }}<template v-if="sp.stacks > 1"> ×{{ sp.stacks }}</template></strong>
          <span class="muted" style="margin-left: auto; font-size: 10px">{{ sp.targetSlot === 'team' ? '全队' : '自身' }}</span>
        </div>
        <div class="buff-tt-row">{{ sp.summary }}（来源 {{ sp.sourceName }}）</div>
        <div v-if="sharedBuffRun(sp)" class="buff-tt-row muted">
          {{ describeSharedBuffRun(sp) }}
        </div>
        <div class="buff-tt-row muted">
          {{ describeBuffEnd(sp, hoveredBuffSeg.seg.endTick) }}
        </div>
      </div>
    </div>

    <!-- Smart Strategy Modal -->
    <StrategyModal />
    <RotationStatisticsDialog v-if="statisticsOpen" mode="timeline" @close="statisticsOpen = false" />
    <ActionCalculationDialog
      v-if="actionCalculationEvent"
      :event="actionCalculationEvent"
      :resources="selectedActionResources"
      :detach-point="actionCalculationDetachPoint"
      :detached="actionCalculationStep?.detachAtRelease"
      :interrupt-range="actionInterruptRange"
      :interrupt-at="actionCalculationStep?.interruptAtTicks"
      :dodge-point="detectiveDodgePoint"
      :candy-hold="actionCandyHold"
      @candy-hold="setCandyHold"
      @interrupt="setActionInterrupt"
      @dodge-cancel="cancelDetectiveChargeWithDodge"
      @detach="toggleActionDetach"
      @jump="store.cursorTick.value = $event"
      @close="actionCalculationStepId = null"
    />

    <!-- Build + Compact Rotation PNG Export Modal -->
    <BuildExportModal v-model:open="exportModalOpen" :slot-index="insertSlot" />

    <!-- Keyboard Shortcuts Cheat-Sheet Modal -->
    <div v-if="showShortcutModal" class="modal-backdrop" @click.self="showShortcutModal = false">
      <div class="modal-panel" style="max-width: 540px">
        <div class="card-title">
          <span>排轴快捷键与鼠标操作说明</span>
          <button type="button" class="btn btn-sm" @click="showShortcutModal = false">关闭</button>
        </div>
        <table class="data-table">
          <tbody>
            <tr><td><strong>轨道右键 / 点角色「+」</strong></td><td>弹出前台动作插入菜单（点空白处或 Esc 关闭）</td></tr>
            <tr><td><strong>双击动作块 / Enter</strong></td><td>打开动作计算详情</td></tr>
            <tr><td><strong>Ctrl / Cmd + 点击</strong></td><td>添加或取消选中动作。也可以在空白处拖拽框选，靠近边缘时自动滚动。</td></tr>
            <tr><td><strong>鼠标拖拽动作块</strong></td><td>沿时间轴水平移动选中的动作（0.1s 对齐）</td></tr>
            <tr><td><strong>← / →</strong>（+ Shift）</td><td>移动时间游标 ±0.1s（按住 Shift ±0.5s）</td></tr>
            <tr><td><strong>Q / E</strong>（+ Shift）</td><td>微调选中动作时刻 ±0.1s（按住 Shift ±0.5s）</td></tr>
            <tr><td><strong>W / A / S / D</strong></td><td>跨轨道 / 按时间快速切换选中的动作块</td></tr>
            <tr><td><strong>Delete / Backspace</strong></td><td>删除当前选中的动作</td></tr>
            <tr><td><strong>Ctrl / Cmd + Backspace</strong></td><td>前移当前选中及其后续动作</td></tr>
            <tr><td><strong>Ctrl / Cmd + C / V</strong></td><td>复制 / 粘贴动作（若选中页面文本则优先复制文本）</td></tr>
            <tr><td><strong>Ctrl / Cmd + Z / Y</strong></td><td>撤销 / 重做排轴操作</td></tr>
            <tr><td><strong>?</strong></td><td>打开 / 关闭本快捷键面板</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.timeline-shell {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.hud-combat {
  border-top: 3px solid var(--accent);
  padding: 12px 14px;
}
.boss-hud-stage {
  display: grid;
  grid-template-columns: minmax(230px, 1fr) minmax(290px, 1.8fr) minmax(265px, 1fr);
  grid-template-areas: 'left boss right';
  gap: 8px 12px;
  align-items: center;
}
.boss-hud-left, .boss-hud-right {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.boss-hud-left { grid-area: left; }
.boss-hud-right { grid-area: right; }
.hud-plan-field {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--text-secondary);
}
.hud-plan-field .field-input {
  min-width: 0;
  padding: 5px 8px;
  font-size: 13px;
}
.hud-quick-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 12px;
}
.hud-dps { color: var(--accent); }
.rotation-mode-bar {
  position: relative;
  display: flex;
  align-items: center;
  gap: 4px 8px;
  flex-wrap: wrap;
  font-size: 12px;
}
.rotation-mode-bar :deep(.rotation-objective > span) { white-space: nowrap; }
.rotation-mode-bar :deep(.rotation-objective .field-select) { width: auto; padding: 4px 7px; font-size: inherit; }
.cycle-check { display: flex; align-items: center; align-self: stretch; }
.cycle-check-trigger {
  padding: 4px 6px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font: inherit;
  cursor: help;
  white-space: nowrap;
}
.cycle-check-trigger.passed { color: var(--success); }
.cycle-check-trigger.failed { color: var(--danger); }
.cycle-check-tooltip {
  position: absolute;
  z-index: 30;
  inset-inline-start: 0;
  top: 100%;
  width: min(370px, calc(100vw - 54px));
  max-height: min(48vh, 280px);
  overflow: auto;
  padding: 7px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: var(--bg-surface);
  color: var(--text-primary);
  box-shadow: var(--shadow-md);
}
.cycle-check-tooltip p { margin: 0; }
.cycle-check-tooltip ul { margin: 4px 0 0; padding-inline-start: 18px; }
.boss-hud-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px 6px;
}
@media (max-width: 980px) {
  .boss-hud-stage {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-areas: 'left right' 'boss boss';
  }
}
@media (max-width: 610px) {
  .boss-hud-stage {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'left' 'right' 'boss';
  }
}
.boss-bar-center {
  grid-area: boss;
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 14px;
  border-radius: 12px;
  background: var(--bg-subtle);
  border: 1px solid var(--border-strong);
}
.boss-bar-center.stunned {
  border-color: var(--gold);
  box-shadow: 0 0 0 2px rgba(217, 119, 6, 0.22);
}
.boss-title-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 13px;
}
.boss-ornament {
  font-size: 10px;
  color: var(--gold);
}
.boss-hp-frame {
  position: relative;
  height: 18px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.16);
  overflow: hidden;
  border: 1px solid var(--border-subtle);
}
.boss-hp-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: linear-gradient(90deg, #b91c1c, #dc2626 65%, #ef4444);
  transition: width 0.15s ease;
}
.boss-hp-label {
  position: relative;
  z-index: 2;
  display: block;
  text-align: center;
  font-size: 10.5px;
  line-height: 17px;
  color: #fff;
  font-weight: 700;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
}
.boss-stun-track {
  position: relative;
  height: 15px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.14);
  overflow: hidden;
}
.boss-stun-fill {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  background: linear-gradient(90deg, #d97706, #f59e0b);
  transition: width 0.15s ease;
}
.boss-stun-fill.stunned {
  background: linear-gradient(90deg, #f59e0b, #fbbf24);
}
.boss-stun-text {
  position: relative;
  z-index: 2;
  display: block;
  text-align: center;
  font-size: 10px;
  line-height: 15px;
  font-weight: 700;
  color: var(--text-primary);
}
.boss-sub-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}
.boss-res-icons {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.res-icon-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  font-size: 10px;
}
.res-elem-img {
  width: 15px;
  height: 15px;
  object-fit: contain;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.8);
  padding: 1px;
}
.res-mini-bar {
  width: 34px;
  height: 5px;
  border-radius: 999px;
  background: var(--border-subtle);
  overflow: hidden;
}
.res-mini-fill {
  height: 100%;
  background: var(--accent);
}
.res-val {
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}
.boss-vulnerability {
  justify-self: end;
  white-space: nowrap;
  color: #555b64;
  background: #f7f8fa;
  border-radius: 6px;
  padding: 0 7px;
  font-size: 11px;
  line-height: 18px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.boss-vulnerability.active {
  color: #8a501c;
  background: #f7ecd9;
  font-size: 12px;
}
:global([data-theme='dark'] .boss-vulnerability) {
  color: #d0d4db;
  background: #303744;
}
:global([data-theme='dark'] .boss-vulnerability.active) {
  color: #e3b372;
  background: #3c2c1e;
}

/* Spacious 2-Column Workspace */
.timeline-workspace-2col {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 310px;
  gap: 14px;
  align-items: start;
}
@media (max-width: 1180px) {
  .timeline-workspace-2col {
    grid-template-columns: minmax(0, 1fr);
  }
}

.track-panel { min-width: 0; }
.toolbar {
  display: grid;
  grid-template-columns: auto minmax(max-content, 1fr) auto;
  align-items: center;
  gap: 12px;
  overflow-x: auto;
  padding: 1px;
  margin-bottom: 8px;
}
.toolbar-group,
.zoom-controls {
  display: flex;
  align-items: center;
  white-space: nowrap;
  gap: 6px;
}
.zoom-controls {
  justify-content: center;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.release-marker-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.stamina-meter {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-inline-start: 8px;
}
.stamina-meter .progress-track { width: 56px; height: 6px; }
.stamina-meter .progress-fill { display: block; background: var(--success); }
.stamina-meter strong { min-width: 7ch; }
.timeline-scrollbar {
  position: relative;
  height: 14px;
  background: var(--bg-hover);
  border-radius: 7px;
  touch-action: none;
  user-select: none;
}
.scrollbar-thumb {
  position: absolute;
  inset-block: 2px;
  border-radius: 6px;
  background: var(--text-muted);
  cursor: grab;
}
.scrollbar-thumb:active {
  cursor: grabbing;
}
.timeline-scrollbar.resizing,
.timeline-scrollbar.resizing .scrollbar-thumb {
  cursor: ew-resize;
}
.tracks-scroll {
  overflow-x: auto;
  scrollbar-width: none;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: var(--bg-subtle);
}
.tracks-scroll::-webkit-scrollbar {
  display: none;
}
.tracks-canvas {
  --track-label-width: 248px;
  position: relative;
  min-width: 100%;
}
.cycle-start-line {
  position: absolute;
  inset-block: 0;
  z-index: 11;
  pointer-events: none;
  border-inline-start: 2px dashed var(--accent);
  color: var(--accent);
}
.cycle-start-line.invalid { border-color: var(--danger); color: var(--danger); }
.cycle-start-line span {
  display: block;
  margin: 5px 0 0 4px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-surface);
  font-size: 11px;
  white-space: nowrap;
}
.selection-marquee {
  position: absolute;
  z-index: 24;
  pointer-events: none;
  border: 1px solid var(--accent);
  background: color-mix(in srgb, var(--accent) 18%, transparent);
}
.ruler-row {
  display: flex;
  height: 32px;
  border-bottom: 1px solid var(--border-subtle);
}
.track-row {
  display: flex;
  height: 108px;
  border-bottom: 1px solid var(--border-subtle);
}
.track-row:last-child {
  border-bottom: none;
}
.track-row.is-foreground-row .track-lane {
  background: rgba(37, 99, 235, 0.035);
}

/* Frozen Left Column (Aligned 1:1 with Character Rows!) */
.track-label {
  position: sticky;
  left: 0;
  z-index: 25;
  width: var(--track-label-width);
  flex-shrink: 0;
  background: var(--bg-surface);
  border-right: 1px solid var(--border-strong);
  box-shadow: 3px 0 8px rgba(15, 23, 42, 0.08);
  box-sizing: border-box;
}
.ruler-corner {
  display: flex;
  align-items: center;
  padding: 0 10px;
  font-size: 11px;
  font-weight: 600;
}
.char-status-cell {
  height: 108px;
  padding: 4px 10px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  cursor: pointer;
}
.char-status-cell.foreground {
  background: var(--accent-soft);
  border-left: 3px solid var(--accent);
}
.cs-top {
  display: flex;
  align-items: center;
  gap: 7px;
}
.cs-av-wrap {
  position: relative;
  flex-shrink: 0;
}
.cs-av {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  object-fit: cover;
  border: 1px solid var(--border-strong);
}
.cs-slot-num {
  position: absolute;
  bottom: -2px;
  right: -2px;
  width: 15px;
  height: 15px;
  border-radius: 999px;
  background: var(--text-primary);
  color: var(--bg-surface);
  font-size: 9px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
}
.cs-name-col {
  flex: 1;
  min-width: 0;
}
.cs-name-row {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12.5px;
}
.cs-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cs-mini-ic {
  width: 15px;
  height: 15px;
  object-fit: contain;
  border-radius: 3px;
  background: rgba(15, 23, 42, 0.78);
  padding: 1px;
  flex-shrink: 0;
}
.cs-share {
  display: block;
  font-size: 10.5px;
  margin-top: 2px;
  white-space: nowrap;
}
.cs-add-btn {
  padding: 2px 8px;
  font-weight: 800;
  flex-shrink: 0;
}
.cs-reactor {
  position: relative;
  display: grid;
  place-items: center;
  flex: 0 0 38px;
  height: 38px;
  overflow: hidden;
  border: 1px solid #cd9b35;
  border-radius: 50%;
  background: #fff4d4;
  color: #4a3008;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.cs-reactor::before {
  position: absolute;
  inset: auto 0 0;
  height: var(--reactor-fill);
  background: linear-gradient(to top, #e7a72e, #ffda76);
  content: '';
}
.cs-reactor strong {
  position: relative;
}
.cs-gauge-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  line-height: 13px;
}
.cs-gauge-lbl {
  width: 55px;
  flex-shrink: 0;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
}
.cs-gauge-num {
  width: 48px;
  flex-shrink: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.ruler-area {
  position: relative;
  flex: 1;
  height: 32px;
  cursor: pointer;
}
.ruler-mark {
  position: absolute;
  top: 0;
  bottom: 0;
  border-left: 1px dashed var(--border-strong);
  padding-left: 4px;
  font-size: 10px;
  line-height: 32px;
  color: var(--text-muted);
  pointer-events: none;
}
.track-lane {
  --action-bar-top: 36px;
  --action-bar-height: 52px;
  --damage-marker-height: 19px;
  position: relative;
  flex: 1;
  height: 108px;
  cursor: context-menu;
}

/* NTE-style Single Merged Buff Line */
.sp-buff-line {
  position: absolute;
  z-index: 6;
  height: 10px;
  border-radius: 999px;
  cursor: help;
  --buff-start-dot: transparent;
  --buff-end-dot: transparent;
  background:
    radial-gradient(circle, var(--buff-start-dot) 0 3px, transparent 3.5px) left 1px center / 8px 8px no-repeat,
    radial-gradient(circle, var(--buff-end-dot) 0 3px, transparent 3.5px) right 1px center / 8px 8px no-repeat;
  transition: filter 0.12s ease;
}
.sp-buff-line.buff-line-start { --buff-start-dot: var(--buff-color); }
.sp-buff-line.buff-line-end { --buff-end-dot: var(--buff-color); }
.sp-buff-line::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 4px;
  height: 2px;
  background: var(--buff-color);
  opacity: 0.88;
  box-shadow: 0 0 6px var(--buff-color);
}
.sp-buff-line.buff-line-start::before { left: 5px; }
.sp-buff-line.buff-line-end::before { right: 5px; }
.sp-buff-line:hover {
  z-index: 20;
  filter: brightness(1.2);
}

/* Action Bars inside Fixed 108px Track */
.action-bar {
  position: absolute;
  top: var(--action-bar-top);
  height: var(--action-bar-height);
  border-radius: 8px;
  border: 1px solid rgba(0, 0, 0, 0.16);
  padding: 0 7px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: #fff;
  cursor: grab;
  overflow: hidden;
  white-space: nowrap;
  z-index: 8;
  user-select: none;
}
.action-switch-lock {
  position: absolute;
  left: 4px;
  bottom: 4px;
  max-width: calc(100% - 8px);
  border-bottom: 2px dashed rgb(255 255 255 / 90%);
  pointer-events: none;
}
.manual-switch-option .action-btn-head {
  justify-content: space-between;
}
.timeline-switch-marker {
  position: absolute;
  top: calc(var(--action-bar-top) - 5px);
  z-index: 21;
  width: 13px;
  height: calc(var(--action-bar-height) + 10px);
  transform: translateX(-50%);
  background: transparent;
  border: 0;
  padding: 0;
  color: #2dd4bf;
  cursor: pointer;
}
.timeline-switch-marker::before,
.timeline-switch-marker::after {
  position: absolute;
  left: 50%;
  content: '';
  background: currentColor;
  box-shadow: 0 0 0 1px #134e4a;
}
.timeline-switch-marker::before {
  inset-block: 3px;
  width: 2px;
  transform: translateX(-50%);
}
.timeline-switch-marker::after {
  top: 0;
  width: 6px;
  height: 6px;
  transform: translateX(-50%) rotate(45deg);
}
.timeline-switch-marker.invalid {
  color: #f87171;
}
.action-release-mark {
  position: absolute;
  inset-block: 4px;
  border-left: 1px dashed rgb(255 255 255 / 85%);
  filter: drop-shadow(0 0 1px rgb(0 0 0 / 55%));
  pointer-events: none;
}
.action-bar:active,
.action-bar.dragging {
  cursor: grabbing;
  opacity: 0.88;
  z-index: 20;
  box-shadow: 0 6px 18px rgba(15, 23, 42, 0.28);
}
.action-bar.selected {
  outline: 2px solid var(--text-primary);
  z-index: 12;
}
.action-bar.stunnedHit {
  box-shadow: 0 0 0 2px var(--gold);
}
.action-bar.narrow-action {
  justify-content: center;
  padding-inline: 3px;
}
.narrow-action .bar-skill-icon {
  display: none;
}
.action-continuation-wait {
  position: absolute;
  top: calc(var(--action-bar-top) + (var(--action-bar-height) - 20px) / 2);
  height: 20px;
  box-sizing: border-box;
  border-block: 1px dashed #64748b;
  background: repeating-linear-gradient(135deg, transparent 0 4px, #64748b40 4px 6px);
}

.time-stop-band {
  position: absolute;
  inset-block: 0;
  background: color-mix(in srgb, #a855f7 13%, transparent);
  border-inline: 1px dashed color-mix(in srgb, #a855f7 38%, transparent);
  pointer-events: none;
}
.time-slow-band {
  background: repeating-linear-gradient(135deg, rgb(14 165 233 / 16%) 0 4px, rgb(14 165 233 / 5%) 4px 8px);
  border-color: rgb(14 165 233 / 55%);
}
.bar-skill-icon {
  position: relative;
  width: 22px;
  height: 22px;
  object-fit: contain;
  flex-shrink: 0;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.28);
}
.bar-text-col {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  line-height: 1.25;
}
.bar-name {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bar-dmg {
  font-size: 9.5px;
  opacity: 0.86;
  font-weight: 500;
}
.background-hit-marker,
.resonance-marker {
  position: absolute;
  width: 22px;
  height: var(--damage-marker-height);
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 4px;
  padding: 0;
  cursor: pointer;
  z-index: 16;
}
.background-hit-marker:is(:hover, :focus-visible, [aria-pressed='true']),
.resonance-marker:is(:hover, :focus-visible, [aria-pressed='true']) {
  background: var(--bg-surface);
  border-color: currentColor;
}
.background-hit-marker {
  top: calc(var(--action-bar-top) - var(--damage-marker-height));
  color: #b45309;
}
.background-hit-marker::before {
  content: '';
  border-inline: 4px solid transparent;
  border-bottom: 7px solid currentColor;
}
.resonance-marker {
  top: calc(var(--action-bar-top) + var(--action-bar-height));
}
.resonance-marker-triangle {
  width: 0;
  height: 0;
  border-inline: 4px solid transparent;
  border-top: 7px solid currentColor;
}
.resonance-marker-count {
  font-size: 10px;
  line-height: 1;
}
.cursor-line {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: #e11d48;
  pointer-events: none;
  z-index: 15;
}

/* NTE-Style Right-Click Floating Insert Popover */
.insert-popover {
  position: fixed;
  z-index: 110;
  width: 320px;
  max-height: 430px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 12px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  box-shadow: 0 16px 40px rgba(15, 23, 42, 0.28);
}
.ip-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.ip-av {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  object-fit: cover;
}
.toggle-line {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--text-secondary);
  cursor: pointer;
}
.ip-action-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow-y: auto;
  max-height: 330px;
}
.action-btn {
  width: 100%;
  text-align: left;
  padding: 6px 8px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  color: var(--text-primary);
  cursor: pointer;
}
.cycle-start-option {
  flex-shrink: 0;
}
.action-btn:hover:not(:disabled) {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.action-btn.followup {
  border-color: var(--gold);
  background: rgba(217, 119, 6, 0.1);
}
.action-btn.locked {
  opacity: 0.5;
  cursor: not-allowed;
}
.action-btn-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.action-icon-wrap {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  background: rgba(15, 23, 42, 0.85);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}
.action-icon {
  width: 26px;
  height: 26px;
  object-fit: contain;
}
.action-icon-fallback {
  color: #fff;
  font-size: 10px;
  font-weight: 700;
}
.action-btn-body {
  flex: 1;
  min-width: 0;
}
.action-btn-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
  font-size: 12px;
}
.keycap {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  color: var(--text-secondary);
}
.action-btn-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0 7px;
  margin-top: 2px;
  font-size: 10.5px;
}
.action-btn-meta > span {
  white-space: nowrap;
}
.lock-reason {
  margin-top: 2px;
  font-size: 10.5px;
  color: var(--danger);
}

/* Floating Buff Tooltip */
.buff-float-tooltip {
  position: fixed;
  z-index: 120;
  pointer-events: none;
  background: var(--bg-surface);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 8px 10px;
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.24);
  font-size: 12px;
  max-width: 280px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.buff-tt-time {
  font-size: 11px;
  font-weight: 700;
  color: var(--accent);
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border-subtle);
}
.buff-tt-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.buff-tt-head {
  display: flex;
  align-items: center;
  gap: 6px;
}
.buff-tt-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
}
.buff-tt-row {
  font-size: 11px;
  line-height: 1.4;
  color: var(--text-secondary);
}

.warn-box {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: rgba(209, 59, 59, 0.08);
  border: 1px solid rgba(209, 59, 59, 0.25);
  font-size: 12px;
}
.warn-box ul {
  margin: 6px 0 0 18px;
  padding: 0;
}
.warning-action {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.warning-action:hover, .warning-action:focus-visible {
  text-decoration: underline;
}
.inspector-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ins-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.ins-readonly-time {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.ins-readonly-time .stat-tile { padding: 6px 8px; }
.ins-readonly-time .stat-tile strong { font-size: 16px; }
.ins-damage { color: var(--accent); }
.ins-section { border-top: 1px solid var(--border-subtle); padding-top: 8px; }
.ins-section h3 { margin: 0; font-size: 13px; }
.ins-section-header { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
.ins-panel-grid, .ins-resources { margin: 5px 0 0; font-size: 12px; }
.ins-panel-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 12px;
}
.ins-panel-grid dt, .ins-resources dt { color: var(--text-secondary); }
.ins-panel-grid dd, .ins-resources dd { margin: 1px 0; font-weight: 650; font-variant-numeric: tabular-nums; }
.ins-resources div { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.ins-resources dt { flex-shrink: 0; }
.ins-resources dd { text-align: right; }
.ins-calculation-button { align-self: flex-start; }
</style>
