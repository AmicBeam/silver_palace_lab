import { expect, it } from 'vitest'
import {
  ACTION_MAP, ENEMY_MAP, alignCoaxialSwitches, createDefaultFormulaConfig, createDefaultMemberBuild,
  getAllowedForegroundActionsAtTick, getAllowedForegroundActionsFromTimeline, getHudStateAtTick, normalizeRotationSteps, optimizeTimeline, prepareInsertionTick, rankLoadoutForSlot, reanchorCycleStart, replayRotation,
  retryRepeatableRotations, searchRotationCandidates, searchTeamRotations, simulateTimeline, SWITCH_CHARACTER_ACTION_ID, teamActionCoverage,
} from '../src'
import { canRecommendRotation, compareOpeningBuffs, ROTATION_SEARCH_POLICIES } from '../src/rotationSearch'
import { createStarterPlayerBox } from '../src/playerBox'
import {
  buildTimelineCardLayout, buildVisualTimeline, getEffectiveDurationTicks, getEarliestVisualStart, getForegroundReleaseMarkTicks,
  getForegroundReleaseTicks, calculationTickFromVisual, toVisualRotationSteps, visualEndTickForBattleDuration,
} from '../src/timelineTiming'
import type { RotationStep, StrategySimulationResult, TeamMemberBuild } from '../src'
import zeroGold from '../../../apps/web/tests/fixtures/zero-gold-detective.json'
import ashleyRotation from './fixtures/ashley-repeatable.json'
import ashleyOpening from './fixtures/ashley-support-opening.json'

const config = createDefaultFormulaConfig()
const enemy = ENEMY_MAP.get('dummy_zero_def')!
const team = ['1009', '1501', '1502'].map((id, slot) => createDefaultMemberBuild(slot, id))
const action = (id: string, slot: number, actionId: string, startTick: number): RotationStep =>
  ({ id, slot, actionId, startTick, timeBasis: 'display' })

it('splits the opening and repeat DPS on the battle clock and replays only the marked section', () => {
  const party = ['1501', '1504'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const actions = [action('opening', 0, '1501_15014002_SelfSkill', 0),
    action('mask', 1, '1504_15041005_Ultimate', 10),
    action('cycle', 1, '1504_15041011_BasicAttack', 100)]
  const target = { ...enemy, initialFullUlt: true }
  const timeline = replayRotation(party, actions, target, config, 0, { mode: 'opening_cycle', cycleStartTick: 90 })
  const { opening, cycle } = timeline.rotationSegments!
  expect(timeline.warnings).toEqual([])
  expect(opening.totalSeconds).toBe(calculationTickFromVisual(100, timeline.timeStopIntervals) / 10)
  expect(opening.totalSeconds).toBeLessThan(10)
  expect(opening.totalDamage + cycle.totalDamage).toBe(timeline.totalDamage)
  expect(opening.totalSeconds + cycle.totalSeconds).toBeCloseTo(timeline.totalSeconds)
  expect(cycle.dps).toBe(Math.round(cycle.totalDamage / cycle.totalSeconds))
  expect(timeline.rotationBalance?.repeatability).toMatchObject({ rounds: 2, warnings: [] })
})

it('checks only one extra pass even when a third would exhaust Alf’s ammunition', () => {
  const party = [createDefaultMemberBuild(0, '1004')]
  const steps = [action('opening', 0, '1004_10041011_BasicAttack', 0),
    action('cycle', 0, '1004_10044001_flash_SelfSkill', 10)]
  const scenario = { ...config, initialRotationResources: { '1004': { primary: 1 } } }
  const timeline = replayRotation(party, steps, enemy, scenario, 0, { mode: 'opening_cycle', cycleStartTick: 10 })
  expect(timeline.rotationBalance?.resources.find(({ resource }) => resource === 'primary')).toMatchObject({ start: 2, end: 1 })
  expect(timeline.rotationBalance).toMatchObject({ sustainable: false, repeatability: { rounds: 2, warnings: [] } })
  expect(timeline.rotationSegments?.cycle.totalSeconds).toBe(0.9)
})

it('keeps the loop boundary on its action when timing edits push it back', () => {
  const steps = [action('opening', 0, '1501_15014002_SelfSkill', 0),
    action('switch', 1, SWITCH_CHARACTER_ACTION_ID, 22), action('cycle', 1, '1504_15041011_BasicAttack', 20)]
  const settings = { mode: 'opening_cycle', cycleStartTick: 22 } as const
  const moved = steps.map((step) => step.id === 'cycle' ? { ...step, startTick: 25 } : step)
  expect(reanchorCycleStart(settings, steps, moved).cycleStartTick).toBe(25)
  expect(reanchorCycleStart(settings, steps, moved.filter(({ id }) => id !== 'cycle')).cycleStartTick).toBeUndefined()
})

it('captures loop resources before the first marked cast pays its cost', () => {
  const party = [createDefaultMemberBuild(0, '1004')]
  const actions = [action('opening', 0, '1004_10041011_BasicAttack', 0),
    action('cycle-q', 0, '1004_10044002_Ultimate', 20), action('last', 0, '1004_10041011_BasicAttack', 103)]
  const target = { ...enemy, initialFullUlt: true }
  const timeline = replayRotation(party, actions, target, config, 0, { mode: 'opening_cycle', cycleStartTick: 20 })
  expect(timeline.warnings).toEqual([])
  expect(timeline.rotationBalance?.resources.find(({ resource }) => resource === 'ultimate')).toMatchObject({ start: 120 })
  expect(timeline.rotationBalance?.repeatability).toMatchObject({ rounds: 2 })
  expect(timeline.rotationBalance?.repeatability?.warnings[0]?.message).toContain('绝技能量不足')
  expect(timeline.rotationBalance?.repeatability?.resourceNotes?.[0]).toContain('绝技能量从 120.0 降到')
  expect(timeline.rotationBalance?.sustainable).toBe(false)
  expect(replayRotation(party, actions, target, config, 0, { mode: 'opening_cycle', cycleStartTick: 104 })
    .rotationSegments).toBeUndefined()
})

it('ranks loadouts on one scored cycle with the opening resource carryover', () => {
  const party = [createDefaultMemberBuild(0, '1004')]
  const steps = [action('opening', 0, '1004_10041011_BasicAttack', 0),
    action('cycle-q', 0, '1004_10044002_Ultimate', 20), action('last', 0, '1004_10041011_BasicAttack', 103)]
  const target = { ...enemy, initialFullUlt: true }
  const settings = { mode: 'opening_cycle', cycleStartTick: 20 } as const
  const timeline = replayRotation(party, steps, target, config, 0, settings)
  const request = { team: party, slot: 0, steps, enemy: target, formulaConfig: config, rotationSettings: settings }
  const ranking = rankLoadoutForSlot(request)!
  expect(timeline.rotationBalance?.sustainable).toBe(false)
  expect(timeline.rotationSegments?.cycle.dps).not.toBe(timeline.dps)
  expect(ranking.baselineDps).toBe(timeline.rotationSegments?.cycle.dps)
  const current = ranking.motives.find(({ isCurrent }) => isCurrent)
  expect(current).toMatchObject({ dps: ranking.baselineDps, personalPctOfBaseline: 100 })
  expect(current?.rotationCheck).toBeUndefined()
  expect(rankLoadoutForSlot({ ...request, enemy }))
    .toMatchObject({ motives: expect.arrayContaining([expect.objectContaining({
      isCurrent: true, rotationCheck: { label: '动作校验未通过', detail: expect.stringContaining('绝技能量不足') },
    })]) })
  expect(rankLoadoutForSlot({ ...request, rotationSettings: { mode: 'opening_cycle' } })).toBeNull()
})

it('ignores the execution stun window only during repeat checks and still checks its cooldown', () => {
  const party = [createDefaultMemberBuild(0, '1003')]
  const steps = [action('opening', 0, '1003_10031011_BasicAttack', 0),
    action('execution', 0, '1003_exec_default', 8), action('tail', 0, '1003_parry_success', 55)]
  const settings = { mode: 'opening_cycle', cycleStartTick: 8 } as const
  const target = { ...enemy, maxStun: 1, stunDurationSec: 1, executionCooldownSec: 0 }
  const checked = replayRotation(party, steps, target, config, 0, settings)
  expect(checked.warnings).toEqual([])
  expect(checked.rotationBalance?.repeatability).toMatchObject({ rounds: 2, warnings: [] })
  const cooldown = replayRotation(party, steps, { ...target, executionCooldownSec: 15 }, config, 0, settings)
  expect(cooldown.rotationBalance?.repeatability).toMatchObject({ rounds: 2,
    warnings: [{ stepId: 'execution', message: expect.stringContaining('处决冷却中') }] })
  const invalid = replayRotation(party, steps, { ...target, maxStun: 10000 }, config, 0, settings)
  expect(invalid.warnings).toEqual([expect.objectContaining({ stepId: 'execution', message: expect.stringContaining('晕眩状态') })])
})

it('resumes a detached basic attack combo after a legal switch back inside its input window', () => {
  const party = ['1003', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const first = action('firtho-a1', 0, '1003_10031011_BasicAttack', 0)
  const handoff = action('ashley-a1', 1, '1501_15011011_BasicAttack', 2)
  const next = action('firtho-a2', 0, '1003_10031021_BasicAttack', 7)
  const choices = getAllowedForegroundActionsAtTick(party, [first, handoff], enemy, config, 0, next.startTick)
  expect(choices.find((item) => item.action.id === next.actionId)).toMatchObject({
    allowed: true, isComboFollowUp: true, resumesCombo: true,
  })
  const replay = simulateTimeline(party, [first, handoff, next], enemy, config)
  expect(replay.warnings).toEqual([])
  expect(replay.events[2]).toMatchObject({ resumedComboFrom: first.id })
  const solo = simulateTimeline(party, [first], enemy, config)
  expect(replay.events[0].directHits).toEqual(solo.events[0].directHits)
  const tooSoon = simulateTimeline(party, [first, handoff, { ...next, startTick: 6 }], enemy, config)
  expect(tooSoon.warnings[0]?.message).toContain('同一角色的前一动作尚未结束')
  const tooLate = simulateTimeline(party, [first, handoff, { ...next, startTick: 21 }], enemy, config)
  expect(tooLate.warnings[0]?.message).toContain('需在前置动作后衔接')
})

it.each([false, true])('breaks Firtho’s basic string with a one-tick gap (team handoff: %s)', (handoff) => {
  const party = ['1003', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const first = action('firtho-a1', 0, '1003_10031011_BasicAttack', 0)
  const ally = action('ashley-a1', 1, '1501_15011011_BasicAttack', 2)
  const prefix = handoff ? [first, ally] : [first]
  const end = simulateTimeline(party, prefix, enemy, config).events[0].endTick
  const next = action('firtho-a2', 0, '1003_10031021_BasicAttack', end + 1)
  const choices = getAllowedForegroundActionsAtTick(party, prefix, enemy, config, 0, next.startTick)
  expect(choices.find((item) => item.action.id === next.actionId)).toMatchObject({ allowed: false, isComboFollowUp: false })
  expect(choices.find((item) => item.action.id === first.actionId)).toMatchObject({ allowed: true, isComboFollowUp: false })
  const replay = simulateTimeline(party, [...prefix, next], enemy, config)
  expect(replay.events.at(-1)).toMatchObject({ damage: 0, warnings: ['需在前置动作后衔接'] })
})

it('only searches for switch-back combo links when the option is enabled', () => {
  const party = ['1011', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const [ordinary] = searchTeamRotations(party, enemy, config, 12, true, 'standard')
  const [withResumes] = searchTeamRotations(party, enemy, config, 12, true, 'standard', { allowComboResumes: true })
  expect(ordinary.timeline.events.some(({ resumedComboFrom }) => resumedComboFrom)).toBe(false)
  const events = withResumes.timeline.events
  const resumedRide = events.find(({ resumedComboFrom }) =>
    events.some((event) => event.stepId === resumedComboFrom && event.actionId === '1011_10114001_SelfSkill'))
  expect(resumedRide?.actionId).toBe('1011_10111031_BasicAttack')
  expect(resumedRide!.startTick).toBeGreaterThanOrEqual(events.find(({ stepId }) => stepId === resumedRide!.resumedComboFrom)!.endTick)
  expect(withResumes.timeline.warnings).toEqual([])
})

it('resumes Cordelia’s A3 starter only after a detached ride finishes', () => {
  const party = [createDefaultMemberBuild(0, '1011'), createDefaultMemberBuild(1, '1501')]
  const ride = { ...action('ride', 0, '1011_10114001_SelfSkill', 0), durationTicksOverride: 24 }
  const teammate = action('teammate', 1, '1501_15011011_BasicAttack', 2)
  const prefix = [ride, teammate]
  const before = getAllowedForegroundActionsAtTick(party, prefix, enemy, config, 0, 23)
  const after = getAllowedForegroundActionsAtTick(party, prefix, enemy, config, 0, 24)
  const finishers = ['1011_10111031_BasicAttack', '1011_10114011_a3_BasicAttack']
  for (const id of finishers) {
    expect(before.find(({ action }) => action.id === id)?.allowed).toBe(false)
    expect(after.find(({ action }) => action.id === id)).toMatchObject({
      allowed: true, resumesCombo: true, comboPredecessorId: ride.actionId,
    })
    const a3 = action('a3', 0, id, 24)
    const first = simulateTimeline(party, [...prefix, a3], enemy, config)
    const closing = first.events.at(-1)!
    expect(closing.resumedComboFrom).toBe('ride')
    const a4 = action('a4', 0, '1011_10111041_BasicAttack', closing.visualEndTick ?? closing.endTick)
    expect(simulateTimeline(party, [...prefix, a3, a4], enemy, config).warnings).toEqual([])
  }
  const offered = getAllowedForegroundActionsFromTimeline(party, simulateTimeline(party, prefix, enemy, config),
    enemy, config, 0, 24, 24, false)
  expect(offered.find(({ action }) => action.id === finishers[0])?.allowed).toBe(false)
})

it('can resume Cordelia’s heavy after finishing Q and A4 and switching out', () => {
  const party = ['1011', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const target = { ...enemy, initialFullUlt: true }
  const q = action('cordelia-q', 0, '1011_10113001_Ultimate', 0)
  const qEnd = simulateTimeline(party, [q], target, config).events[0].visualEndTick!
  const a4 = action('cordelia-a4', 0, '1011_10111041_BasicAttack', qEnd)
  const ally = action('ashley-a1', 1, '1501_15011011_BasicAttack', qEnd + 10)
  const prefix = simulateTimeline(party, [q, a4, ally], target, config)
  expect(prefix.warnings).toEqual([])
  const heavy = action('cordelia-heavy', 0, '1011_10112011_ChargeAttack', prefix.events[1].visualEndTick!)
  const select = (allow: boolean) => getAllowedForegroundActionsFromTimeline(party, prefix, target, config, 0,
    heavy.startTick, heavy.startTick, allow).find(({ action: def }) => def.id === heavy.actionId)
  expect(select(true)).toMatchObject({ allowed: true, resumesCombo: true })
  expect(select(false)).toMatchObject({ allowed: false })
  const replay = simulateTimeline(party, [q, a4, ally, heavy], target, config)
  expect(replay.warnings).toEqual([])
  expect(replay.events.at(-1)).toMatchObject({ resumedComboFrom: a4.id })
})

it('leaves an old Ashley rotation with overlapping sweeps out of the recommendations', () => {
  const party = ashleyOpening.team as TeamMemberBuild[]
  const steps = ashleyOpening.steps as RotationStep[]
  const target = ENEMY_MAP.get(ashleyOpening.enemyId)!
  const rotationSettings = { mode: 'repeatable' } as const
  const original: StrategySimulationResult = {
    timeline: replayRotation(party, steps, target, config,
      visualEndTickForBattleDuration(steps, config, ashleyOpening.totalSeconds * 10), rotationSettings),
    steps, rotationSettings, ruleHits: {}, holdResourcesForStun: false, searchLimitTicks: 600,
    strategy: { id: 'opening', name: 'Opening', description: '', archetype: 'custom', targetDurationSec: 60, rules: [] },
  }
  for (const id of ['search_19', 'search_49']) {
    expect(original.timeline.events.find(({ stepId }) => stepId === id))
      .toMatchObject({ damage: 0, warnings: ['该动作仍在结算'] })
  }
  expect(canRecommendRotation(compareOpeningBuffs(party, original, target, config), true, party)).toBe(false)
})
const lisaE = action('lisa-e', 0, '1009_10093011_SelfSkill', 0)
const ashleyA1 = action('ashley-a1', 1, '1501_15011011_BasicAttack', 2)
const gratiaA1 = action('gratia-a1', 2, '1502_15021011_BasicAttack', 8)

it('rejects a second ride from the same foreground before the first finishes', () => {
  const party = [createDefaultMemberBuild(0, '1011'), team[1]]
  const ride = action('first-ride', 0, '1011_10114001_SelfSkill', 0)
  const duplicate = { ...ride, id: 'second-ride', startTick: 7 }
  const valid = simulateTimeline(party, [ride], enemy, config)
  expect(valid.warnings).toEqual([])
  expect(getAllowedForegroundActionsFromTimeline(party, valid, enemy, config, 0, 7, 7)
    .find(({ action: def }) => def.id === ride.actionId)).toMatchObject({ allowed: false, reason: '该动作仍在结算' })

  const raw = simulateTimeline(party, [ride, duplicate], enemy, config)
  expect(raw.warnings).toEqual([expect.objectContaining({ stepId: duplicate.id, message: expect.stringContaining('该动作仍在结算') })])
  expect(raw.events[1].damage).toBe(0)
  const start = valid.events[0].visualEndTick!
  expect(alignCoaxialSwitches([ride, duplicate], config).steps[1].startTick).toBe(start)
  const fresh = simulateTimeline(party, [ride, ashleyA1, { ...duplicate, startTick: start }], enemy, config)
  expect(fresh.warnings).toEqual([])
  const { cards } = buildTimelineCardLayout(fresh.events)
  expect(cards.get(ride.id)!.width).toBe(getEffectiveDurationTicks(ACTION_MAP.get(ride.actionId)!, config))
  expect(cards.get(duplicate.id)!.start).toBeGreaterThanOrEqual(cards.get(ride.id)!.start + cards.get(ride.id)!.width)
})

it.each([undefined, 'display'] as const)('prevents Ashley from overlapping sweep variants after a handoff (%s)', (timeBasis) => {
  const party = [team[1], team[0]].map((member, slot) => ({ ...member, slot }))
  const opening = { ...config, initialRotationResources: { '1501': { auxiliary: 80 } } }
  const sweep = { ...action('full-sweep', 0, '1501_15014002_SelfSkill', 0), timeBasis }
  const ally = { ...action('ally-e', 1, lisaE.actionId, 5), timeBasis }
  const second = { ...action('partial-sweep', 0, '1501_15014101_12shots_SelfSkill', 10), timeBasis }
  const prefix = [sweep, ally]
  const first = simulateTimeline(party, prefix, enemy, opening)
  expect(first.warnings).toEqual([])
  expect(first.events[0].directHits).toHaveLength(21)
  const end = first.events[0].visualEndTick ?? first.events[0].endTick
  expect(end).toBeGreaterThan(second.startTick)
  expect(getAllowedForegroundActionsFromTimeline(party, first, enemy, opening, 0, second.startTick,
    timeBasis === 'display' ? second.startTick : undefined).find(({ action: definition }) => definition.id === second.actionId))
    .toMatchObject({ allowed: false, reason: '该动作仍在结算' })
  expect(prepareInsertionTick(prefix, opening, 0, second.startTick, second.actionId, 0)).toBe(end)
  const steps = [...prefix, second]
  expect(alignCoaxialSwitches(steps, opening, 0).steps.at(-1)?.startTick).toBe(end)
  expect(normalizeRotationSteps(steps, opening, [], 0).at(-1)?.startTick).toBeGreaterThanOrEqual(end)
  expect(simulateTimeline(party, steps, enemy, opening).events.at(-1))
    .toMatchObject({ damage: 0, warnings: ['该动作仍在结算'] })
})

it('keeps execution off an occupied foreground and lets an already detached sweep finish', () => {
  const party = [createDefaultMemberBuild(0, '1501'), createDefaultMemberBuild(1, '1011')]
  const setup = { ...config, initialRotationResources: { '1501': { auxiliary: 25 } } }
  const sweep = action('sweep', 0, '1501_15014101_SelfSkill', 0)
  const switchIn = action('switch-in', 1, '1011_10111011_BasicAttack', 5)
  const execution = action('execution', 0, '1501_15015001_Execution', 13)
  const replay = { startInStun: true }
  for (const timeBasis of [undefined, 'display'] as const) {
    const steps = [sweep, switchIn, execution].map((step) => ({ ...step, timeBasis }))
    const prefix = simulateTimeline(party, [steps[0]], enemy, setup, 0, false, replay)
    expect(prefix.warnings).toEqual([])
    const sweepEnd = prefix.events[0].visualEndTick ?? prefix.events[0].endTick
    expect(sweepEnd).toBeGreaterThan(execution.startTick)
    expect(getAllowedForegroundActionsFromTimeline(party, prefix, enemy, setup, 0, execution.startTick)
      .find(({ action }) => action.id === execution.actionId)).toMatchObject({
      allowed: false, reason: '同一角色的前一动作尚未结束',
    })
    const overlapping = [steps[0], steps[2]]
    expect(prepareInsertionTick([steps[0]], setup, 0, execution.startTick, execution.actionId, 0)).toBe(sweepEnd)
    expect(normalizeRotationSteps(overlapping, setup, [execution.id], 0)[1].startTick).toBe(sweepEnd)
    const aligned = alignCoaxialSwitches(overlapping, setup, 0).steps
    expect(aligned[1].startTick).toBe(sweepEnd)
    const unsafe = simulateTimeline(party, overlapping, enemy, setup, 0, false, replay)
    expect(unsafe.events[1]).toMatchObject({ damage: 0, warnings: ['同一角色的前一动作尚未结束'] })
    expect(unsafe.timeStopIntervals ?? []).toEqual([])
    expect(simulateTimeline(party, aligned, enemy, setup, 0, false, replay).warnings).toEqual([])
    const switchExecution = { ...steps[2], slot: 1, actionId: '1011_10115001_Execution' }
    const detached = simulateTimeline(party, [...steps.slice(0, 2), switchExecution], enemy, setup, 0, false, replay)
    expect(detached.warnings).toEqual([])
    expect(detached.events[0].directHits?.map(({ visualTick }) => visualTick))
      .toEqual(prefix.events[0].directHits?.map(({ visualTick }) => visualTick))
    expect(buildTimelineCardLayout(detached.events).handoffs.get(sweep.id)).toEqual({ tick: switchIn.startTick, nextStepId: switchIn.id })
    const cross = simulateTimeline(party, [steps[0], { ...switchExecution, startTick: 2 }], enemy, setup, 0, false, replay)
    expect(cross.warnings).toEqual([])
    expect(cross.events[0].directHits?.map(({ visualTick }) => visualTick))
      .toEqual(prefix.events[0].directHits?.map(({ visualTick }) => visualTick))
    expect(buildTimelineCardLayout(cross.events).handoffs.get(sweep.id)).toEqual({ tick: 2, nextStepId: execution.id })
    if (timeBasis === 'display') {
      const lateExecution = { ...switchExecution, startTick: sweepEnd - 1 }
      const late = simulateTimeline(party, [steps[0], lateExecution], enemy, setup, 0, false, replay)
      expect(late.warnings).toEqual([])
      const [pause] = late.timeStopIntervals!
      expect(pause.endTick).toBeGreaterThan(sweepEnd)
      const layout = buildTimelineCardLayout(late.events, setup, late.timeStopIntervals)
      expect(layout.maskBands).toEqual([{ ...pause, endTick: sweepEnd }])
      expect(layout.cards.get(execution.id)?.width).toBe(pause.endTick - pause.startTick)
    }
  }
})

it('freezes the battle clock through execution, keeps the card, and blocks input until the cinematic ends', () => {
  const party = [createDefaultMemberBuild(0, '1003'), createDefaultMemberBuild(1, '1001')]
  const target = { ...enemy, stunDurationSec: 11, executionCooldownSec: 15 }
  const execution = action('execution', 0, '1003_exec_default', 10)
  const ordinary = action('follow', 0, '1003_10031011_BasicAttack', 30)
  const replay = { startInStun: true }
  const result = simulateTimeline(party, [execution, ordinary], target, config, 40, false, replay)
  expect(result.warnings).toEqual([])
  expect(result.timeStopIntervals).toEqual([{ stepId: execution.id, startTick: 10, endTick: 30, execution: true }])
  expect(result.events[0]).toMatchObject({ startTick: 10, endTick: 10, visualStartTick: 10, visualEndTick: 30 })
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([10, 10, 10])
  expect(result.events[1].startTick).toBe(10)
  expect(result.totalTicks).toBe(result.visualTotalTicks! - 20)
  const middle = calculationTickFromVisual(25, result.timeStopIntervals)
  expect(getHudStateAtTick(result, middle, 25)).toMatchObject({
    enemyStunLocked: true, enemyStunRemainSec: 10, executionReadyTick: 160,
  })
  expect(getHudStateAtTick(result, 10, 30)?.enemyStunLocked).toBe(false)
  const layout = buildTimelineCardLayout(result.events, config, result.timeStopIntervals)
  expect(layout.cards.get(execution.id)?.width).toBe(20)
  expect(layout.maskBands).toEqual([])
  expect(prepareInsertionTick([execution], config, ordinary.slot, 12, ordinary.actionId)).toBe(30)
  expect(getAllowedForegroundActionsFromTimeline(party, result, target, config, 1, middle, 25)
    .find(({ action }) => action.id === '1001_10011011_BasicAttack')?.allowed).toBe(false)

  const planning = [execution, { ...ordinary, startTick: 10 }].map((step) => ({ ...step, timeBasis: 'battle' as const }))
  expect(toVisualRotationSteps(planning, config)).toEqual([execution, ordinary])
  const planned = simulateTimeline(party, planning, target, config, 20, false, replay)
  expect(planned.events.map(({ startTick, endTick, damage }) => ({ startTick, endTick, damage })))
    .toEqual(result.events.map(({ startTick, endTick, damage }) => ({ startTick, endTick, damage })))

  const refused = simulateTimeline(party, [execution, ordinary], target, config, 40)
  expect(refused.timeStopIntervals).toEqual([])
  expect(refused.events[1].startTick).toBe(30)
})

it.each(['quick', 'deep'] as const)('keeps the execution pause when projecting %s search results', (searchMode) => {
  const party = [createDefaultMemberBuild(0, '1001')]
  const target = { ...ENEMY_MAP.get('boss_cinderella_9001')!, maxHp: 35_000, maxStun: 1, stunDurationSec: 11 }
  const [found] = searchRotationCandidates(party, target, config, 'kill', 'standard', { searchMode })
  const timeline = found.timeline
  expect(timeline.enemyKill?.tick).toBe(timeline.totalTicks)
  expect(timeline.warnings).toEqual([])
  const pause = timeline.timeStopIntervals!.find(({ execution }) => execution)!
  expect(pause.endTick).toBeGreaterThan(pause.startTick)
  expect(timeline.visualTotalTicks! - timeline.totalTicks).toBe(pause.endTick - pause.startTick)
  expect(timeline.events.find(({ stepId }) => stepId === pause.stepId)?.durationTicks).toBe(0)
})

it('rejects overlaps with unreleased foreground actions in both timeline clocks', () => {
  const hold = action('lisa-q', 0, '1009_10094001_Ultimate', 0)
  const opening = { ...config, initialRotationResources: { '1009': { ultimate: 120 } } }
  const withoutDisplay = (step: RotationStep) => ({ ...step, timeBasis: undefined })
  for (const steps of [[hold, ashleyA1], [hold, ashleyA1].map(withoutDisplay)]) {
    const result = simulateTimeline(team, steps, enemy, opening)
    expect(result.events[0].warnings).toEqual([])
    expect(result.events[1]).toMatchObject({ damage: 0, weaponResourceBlocked: true })
    expect(result.warnings).toHaveLength(1)
  }
})

it('hands off a normal action 0.2s after opening, hides an immediate marker and settles the whole hit sequence', () => {
  const def = ACTION_MAP.get(lisaE.actionId)!
  const duration = getEffectiveDurationTicks(def, config)
  expect(def.coaxialWindows).toEqual([[0, 27]])
  expect(getForegroundReleaseTicks(def, duration)).toBe(2)
  expect(getForegroundReleaseMarkTicks(def, duration)).toBeUndefined()
  expect(getForegroundReleaseTicks({ ...def, coaxialWindows: [[3, 4]] }, duration, 6)).toBe(6)
  expect(getForegroundReleaseMarkTicks({ ...def, coaxialWindows: [[3, 4]] }, duration)).toBe(5)
  const soloCast = simulateTimeline(team, [lisaE], enemy, config)
  const valid = simulateTimeline(team, [lisaE, ashleyA1], enemy, config)
  expect(valid.warnings).toEqual([])
  expect(valid.events[0].directHits?.map(({ tick }) => tick)).toEqual([13, 19])
  expect(valid.events[0].damage).toBe(soloCast.events[0].damage)
  expect(valid.events[0].ultAfter).toBe(soloCast.events[0].ultAfter)
  const layout = buildTimelineCardLayout(valid.events)
  const card = layout.cards.get(lisaE.id)!
  expect(card.start + card.width).toBe(layout.toCanvas(valid.events[0].visualEndTick!, -Infinity))
  expect(card.start + card.width).toBeGreaterThan(layout.cards.get(ashleyA1.id)!.start)
  expect(layout.handoffs.get(lisaE.id)).toEqual({ tick: 2, nextStepId: ashleyA1.id })
  const tooEarly = simulateTimeline(team, [lisaE, { ...ashleyA1, startTick: 1 }], enemy, config)
  expect(tooEarly.events[1].warnings.join(' ')).toContain('合轴窗口')
})

it('switches back over a detached action at the marked tick without extending it', () => {
  const teammate = { ...ashleyA1, startTick: 2 }
  const marker = action('switch', 0, SWITCH_CHARACTER_ACTION_ID, 7)
  const steps = [lisaE, teammate, marker]
  expect(normalizeRotationSteps(steps, config, [], 0).find(({ id }) => id === marker.id)?.startTick).toBe(7)
  const result = simulateTimeline(team, steps, enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events.at(-1)).toMatchObject({ startTick: 7, endTick: 7, damage: 0 })
  expect(getHudStateAtTick(result, 6)?.activeSlot).toBe(1)
  expect(getHudStateAtTick(result, 7)).toMatchObject({ activeSlot: 0, switchReadyTick: 12 })
  expect(result.totalTicks).toBe(simulateTimeline(team, [lisaE, teammate], enemy, config).totalTicks)
  const blocked = simulateTimeline(team, [lisaE, teammate, { ...marker, startTick: 6 }], enemy, config)
  expect(blocked.events.at(-1)?.warnings[0]).toContain('切人冷却中')
  const alreadyActive = simulateTimeline(team, [lisaE, marker], enemy, config)
  expect(alreadyActive.events.at(-1)?.warnings[0]).toContain('已经在前台')
})

it.each(['display', 'battle'] as const)('switches back to a still-active teammate without a chain skill (%s)', (timeBasis) => {
  const opening = { ...config, initialRotationResources: { '1501': { reactor: 100 } } }
  const prefix = [lisaE, ashleyA1].map((step) => ({ ...step, timeBasis }))
  const marker = { ...action('return', 0, SWITCH_CHARACTER_ACTION_ID, 7), timeBasis }
  const chain = { ...action('chain', 0, '1009_10092011_ChainSkill', 7), timeBasis }
  const before = simulateTimeline(team, prefix, enemy, opening)
  const result = simulateTimeline(team, [...prefix, marker], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events.at(-1)).toMatchObject({ startTick: 7, endTick: 7, damage: 0 })
  expect(result.events[0].directHits).toEqual(before.events[0].directHits)
  expect(result.totalTicks).toBe(before.totalTicks)
  const returned = getHudStateAtTick(result, 7)!
  expect(returned).toMatchObject({ activeSlot: 0, switchReadyTick: 12 })
  expect(returned.slotReactor[1]).toBe(100)

  const choices = getAllowedForegroundActionsAtTick(team, prefix, enemy, opening, 0, 7)
  expect(choices.find(({ action }) => action.id === chain.actionId)).toMatchObject({
    allowed: false, reason: expect.stringContaining('仍在场上施放动作'),
  })
  const early = simulateTimeline(team, [...prefix, { ...marker, startTick: 6 }], enemy, opening)
  expect(early.events.at(-1)?.warnings[0]).toContain('切人冷却中')
  const impossibleChain = simulateTimeline(team, [...prefix, chain], enemy, opening)
  expect(impossibleChain.events.at(-1)?.warnings[0]).toContain('仍在场上施放动作')

  const endTick = before.events[0].visualEndTick ?? before.events[0].endTick
  const afterAnimation = simulateTimeline(team, [...prefix, { ...marker, startTick: endTick }], enemy, opening)
  expect(afterAnimation.events.at(-1)?.warnings[0]).toContain('切人时须先发动奇袭技')
  const normalEntry = simulateTimeline(team, [...prefix, { ...chain, startTick: endTick }], enemy, opening)
  expect(normalEntry.warnings).toEqual([])
  expect(normalEntry.events.at(-1)?.reactorPayment).toMatchObject({ slot: 1, before: 100, after: 0 })
})

it('marks the actual early handoff at the next action start, including any display padding', () => {
  const delayed = { ...ashleyA1, startTick: 7 }
  const withHandoff = simulateTimeline(team, [lisaE, delayed], enemy, config)
  expect(withHandoff.warnings).toEqual([])
  const layout = buildTimelineCardLayout(withHandoff.events)
  const mark = layout.handoffs.get(lisaE.id)!
  expect(mark.tick).toBe(withHandoff.events[1].visualStartTick)
  expect(layout.fromCanvas(layout.cards.get(mark.nextStepId)!.start)).toBe(mark.tick)
  const opener = layout.cards.get(lisaE.id)!
  expect(opener.start + opener.width).toBe(layout.toCanvas(withHandoff.events[0].visualEndTick!, -Infinity))
  const separate = simulateTimeline(team, [lisaE, { ...delayed, startTick: 50 }], enemy, config)
  expect(buildTimelineCardLayout(separate.events).handoffs.has(lisaE.id)).toBe(false)
})

it.each([
  ['1004', '1004_10041001_BasicAttack'],
  ['1502', '1502_15021001_BasicAttack'],
  ['1507', '1507_15071011_BasicAttack'],
])('uses the ordinary switch marker for %s and still settles the hits', (characterId, actionId) => {
  const release = 2
  const party = [createDefaultMemberBuild(0, characterId), team[1]]
  const opener = action('opening-attack', 0, actionId, 0)
  const solo = simulateTimeline(party, [opener], enemy, config)
  const early = simulateTimeline(party, [opener, { ...ashleyA1, startTick: release - 1 }], enemy, config)
  expect(early.warnings[0]?.message).toContain('合轴窗口')
  const switched = simulateTimeline(party, [opener, { ...ashleyA1, startTick: release }], enemy, config)
  expect(switched.warnings).toEqual([])
  expect(switched.events[1].startTick).toBe(release)
  expect(switched.events[0].directHits?.map(({ tick }) => tick)).toEqual(solo.events[0].directHits?.map(({ tick }) => tick))
  expect(switched.events[0].damage).toBe(solo.events[0].damage)
  expect(switched.events[0].damage).toBeGreaterThan(0)
})

it('finishes both of Alf’s A2 hits and puts both rounds in reserve after a 0.2s handoff', () => {
  const party = [createDefaultMemberBuild(0, '1004'), team[1]]
  const setup = { ...config, initialRotationResources: { '1004': { primary: 0 } } }
  const first = action('alf-a1', 0, '1004_10041011_BasicAttack', 0)
  const second = action('alf-a2', 0, '1004_10041021_BasicAttack', 5)
  const handoff = { ...ashleyA1, startTick: 7 }
  const solo = simulateTimeline(party, [first, second], enemy, setup)
  expect(prepareInsertionTick([first, second], setup, 1, 6, handoff.actionId, 0)).toBe(7)
  const switched = simulateTimeline(party, [first, second, handoff], enemy, setup)
  expect(switched.warnings).toEqual([])
  expect(buildTimelineCardLayout(switched.events).handoffs.get(second.id)).toEqual({ tick: 7, nextStepId: handoff.id })
  expect(switched.events[1].directHits).toHaveLength(2)
  expect(switched.events[1].damage).toBe(solo.events[1].damage)
  expect(getHudStateAtTick(switched, 7)?.slotResource[0]).toBe(1)
  expect(switched.snapshots.at(-1)?.slotResource[0]).toBe(3)
})

it.each([
  '1004_10042001_SelfSkill',
  '1504_15044001_SelfSkill',
  '1505_15052010_continue_SelfSkill',
  '1505_15052010_highlight_continue_SelfSkill',
  '1509_15094001_shot_SelfSkill',
])('keeps the input-dependent action %s in the foreground until completion', (actionId) => {
  const def = ACTION_MAP.get(actionId)!
  const duration = getEffectiveDurationTicks(def, config)
  expect(getForegroundReleaseTicks(def, duration)).toBe(duration)
})

it('records Firtho’s tap skill lock separately from its conservative handoff time', () => {
  const tap = action('firtho-tap', 0, '1003_10032010_SelfSkill', 0)
  expect(ACTION_MAP.get(tap.actionId)?.foregroundSwitchLockTicks).toBe(5)
  expect(ACTION_MAP.get('1003_10032011_SelfSkill')?.foregroundSwitchLockTicks).toBeUndefined()
  expect(prepareInsertionTick([tap], config, 1, 5, ashleyA1.actionId, 0)).toBe(8)
})

it('enforces the switch cooldown for regular actions and an off-field ultimate', () => {
  const earlyThird = { ...gratiaA1, startTick: 6 }
  const early = simulateTimeline(team, [lisaE, ashleyA1, earlyThird], enemy, config)
  expect(early.events[2].warnings.join(' ')).toContain('切人冷却中')
  const prior = simulateTimeline(team, [lisaE, ashleyA1], enemy, config)
  expect(getAllowedForegroundActionsFromTimeline(team, prior, enemy, config, 2, 6)
    .find(({ action }) => action.id === gratiaA1.actionId)?.reason).toBe('切人冷却中')
  expect(getEarliestVisualStart(buildVisualTimeline([lisaE, ashleyA1], config), 2, 6, true,
    ACTION_MAP.get(gratiaA1.actionId))).toBe(7)
  const aligned = alignCoaxialSwitches([lisaE, ashleyA1, earlyThird], config)
  expect(aligned.steps[2].startTick).toBe(7)
  expect(simulateTimeline(team, aligned.steps, enemy, config).warnings).toEqual([])

  const q = action('gratia-q', 2, '1502_15023001_Ultimate', 6)
  const withEnergy = { ...config, initialRotationResources: { '1502': { ultimate: 100 } } }
  const attempted = simulateTimeline(team, [lisaE, ashleyA1, q], enemy, withEnergy)
  expect(attempted.events[2].warnings.join(' ')).toContain('切人冷却中')
  expect(attempted.events[2].damage).toBe(0)
  expect(getAllowedForegroundActionsFromTimeline(team, prior, enemy, withEnergy, 2, 6)
    .find(({ action }) => action.id === q.actionId)?.reason).toBe('切人冷却中')
  const onBoundary = { ...q, startTick: 7 }
  expect(simulateTimeline(team, [lisaE, ashleyA1, onBoundary], enemy, withEnergy).events[2].warnings.join(' '))
    .toContain('切人冷却中')
  expect(prepareInsertionTick([lisaE, ashleyA1], config, 2, 6, q.actionId, 0)).toBe(8)
  expect(normalizeRotationSteps([lisaE, ashleyA1, q], config, [q.id], 0)[2].startTick).toBe(8)
  expect(alignCoaxialSwitches([lisaE, ashleyA1, q], config, 0).steps[2].startTick).toBe(8)
})

it('clears the cooldown only after the active character’s Q and its pause end', () => {
  const first = { ...gratiaA1, startTick: 2, durationTicksOverride: 3 }
  const qTick = 2 + getEffectiveDurationTicks(ACTION_MAP.get(first.actionId)!, config, first.durationTicksOverride)
  const q = action('gratia-q', 2, '1502_15023001_Ultimate', qTick)
  const withEnergy = { ...config, initialRotationResources: { '1502': { ultimate: 100 } } }
  const prefix = [lisaE, first, q]
  const finished = buildVisualTimeline(prefix, config).spans.get(q.id)!.endTick
  const preview = simulateTimeline(team, prefix, enemy, withEnergy)
  expect(finished).toBeGreaterThan(qTick + 1)
  expect(getAllowedForegroundActionsFromTimeline(team, preview, enemy, withEnergy, 0, qTick, qTick + 1)
    .find(({ action: def }) => def.skillId === '10091011')?.allowed).toBe(false)
  expect(preview.snapshots.find(({ visualTick, activeSlot }) => visualTick === qTick && activeSlot === 2)?.switchReadyTick)
    .toBe(7)
  expect(preview.snapshots.find(({ visualTick }) => visualTick === finished)?.switchReadyTick).toBe(0)
  const lisaA1 = action('lisa-a1', 0, '1009_10091011_BasicAttack', finished)
  const swallowed = simulateTimeline(team, [lisaE, first, q, lisaA1], enemy, withEnergy)
  expect(qTick).toBeLessThan(7)
  expect(swallowed.warnings).toEqual([])
  expect(swallowed.events.map(({ visualStartTick }) => visualStartTick)).toEqual([0, 2, qTick, finished])
  const crowded = [...prefix, { ...lisaA1, startTick: qTick + 1 }]
  const placed = alignCoaxialSwitches(crowded, withEnergy, 0)
  expect(placed.steps.at(-1)?.startTick).toBe(finished)
  expect(alignCoaxialSwitches(placed.steps, withEnergy, 0).delay).toBe(0)
  expect(simulateTimeline(team, placed.steps, enemy, withEnergy).warnings).toEqual([])
})

it('waits for the detached action to end before casting on the same track', () => {
  const q = action('lisa-q', 0, '1009_10094001_Ultimate', 6)
  const withEnergy = { ...config, initialRotationResources: { '1009': { ultimate: 120 } } }
  const prepared = prepareInsertionTick([ashleyA1], config, 0, 6, q.actionId, 0)
  expect(prepared).toBe(8)
  const attempted = simulateTimeline(team, [lisaE, ashleyA1, q], enemy, withEnergy)
  expect(attempted.events[2].warnings.join(' ')).toContain('同一角色的前一动作尚未结束')
  const aligned = alignCoaxialSwitches([lisaE, ashleyA1, q], withEnergy)
  const withoutOverlap = simulateTimeline(team, aligned.steps, enemy, withEnergy)
  expect(withoutOverlap.warnings).toEqual([])
  expect(withoutOverlap.events[0].damage).toBeGreaterThan(0)
  expect(withoutOverlap.events[0].directHits?.map(({ tick }) => tick)).toEqual([13, 19])
  const layout = buildTimelineCardLayout(withoutOverlap.events, withEnergy, withoutOverlap.timeStopIntervals)
  const opener = layout.cards.get(lisaE.id)!
  expect(opener.start + opener.width).toBeGreaterThan(layout.cards.get(ashleyA1.id)!.start)
  expect(opener.width).toBe(getEffectiveDurationTicks(ACTION_MAP.get(lisaE.actionId)!, withEnergy))
  expect(opener.start + opener.width).toBeLessThanOrEqual(layout.cards.get(q.id)!.start)
})

it.each([undefined, 'display'] as const)('keeps Ashley’s heavy at full width and pushes a conflicting return later (%s)', (timeBasis) => {
  const party = [createDefaultMemberBuild(0, '1501'), createDefaultMemberBuild(1, '1505')]
  const opening = { ...config, initialRotationResources: { '1501': { secondary: 120 } } }
  const first = action('heavy', 0, '1501_15014102_ChargeAttack', 0)
  const ally = action('leap', 1, '1505_15052010_SelfSkill', 2)
  const returned = action('return', 0, '1501_15011011_BasicAttack', 7)
  const standalone = simulateTimeline(party, [first], enemy, opening)
  const unaligned = [first, ally, returned].map((step) => ({ ...step, timeBasis }))
  const [heavyStep, allyStep] = unaligned
  const prefix = [heavyStep, allyStep]
  expect(prepareInsertionTick(prefix, opening, 0, 7, returned.actionId)).toBe(18)
  expect(getEarliestVisualStart(buildVisualTimeline(prefix, opening), 0, 7)).toBe(18)
  expect(normalizeRotationSteps(unaligned, opening)[2].startTick).toBe(18)
  expect(simulateTimeline(party, unaligned, enemy, opening).events[2].warnings.join(' ')).toContain('同一角色的前一动作尚未结束')
  const aligned = alignCoaxialSwitches(unaligned, opening).steps
  expect(aligned.map(({ startTick }) => startTick)).toEqual([0, 2, 18])
  const result = simulateTimeline(party, aligned, enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([6, 12])
  expect(result.timeStopIntervals ?? []).toEqual([])
  const { cards, handoffs } = buildTimelineCardLayout(result.events, opening, result.timeStopIntervals)
  expect(cards.get(first.id)?.width).toBe(18)
  expect(cards.get(first.id)).toEqual(buildTimelineCardLayout(standalone.events, opening).cards.get(first.id))
  expect(cards.get(returned.id)?.start).toBe(18)
  expect(handoffs.get(first.id)?.tick).toBe(2)
})

it('carries unresolved switch cooldown into the next round', () => {
  const lisaA1 = action('lisa-a1', 0, '1009_10091011_BasicAttack', 0)
  const repeatable = replayRotation(team.slice(0, 2), [lisaA1, { ...ashleyA1, startTick: 8, durationTicksOverride: 2 }], enemy, config, 10,
    { mode: 'repeatable' })
  expect(repeatable.warnings).toEqual([])
  expect(repeatable.rotationBalance?.sustainable).toBe(false)
  expect(repeatable.rotationBalance?.repeatability?.warnings.some(({ message }) => message.includes('切人冷却中'))).toBe(true)
})

it('offers the standard policy and rejects a result past 60 battle seconds', () => {
  expect(ROTATION_SEARCH_POLICIES.map(({ id, name }) => [id, name])).toEqual([['standard', '50秒标准轴']])
  const target = { ...enemy, maxHp: 999_999_999 }
  const [result] = searchTeamRotations(team.slice(0, 1), target, config, 'kill', true, 'standard', { screenOnly: true })
  expect(result?.strategy.name).toBe('50秒标准轴')
  expect(result?.timeline.totalTicks).toBeLessThanOrEqual(600)
  expect(result?.searchLimitTicks).toBe(600)
  expect(canRecommendRotation({ ...result, timeline: { ...result.timeline, totalTicks: 601 } })).toBe(false)
})

it('uses beam search for a quick kill without requiring a four-member rotation', () => {
  const result = optimizeTimeline({
    team: [createDefaultMemberBuild(0, '1004')], enemy: { ...enemy, maxHp: 2_000, initialFullUlt: true },
    formulaConfig: config, objective: 'kill', steps: [], endTick: 0, preferredPolicy: 'standard',
    searchMode: 'quick', holdResourcesForStun: false,
  })
  const [candidate] = result.candidates
  expect(candidate?.strategy.id).toContain('_beam_')
  expect(candidate.timeline.enemyKill?.tick).toBeGreaterThan(0)
  expect(candidate.timeline.warnings).toEqual([])
})

it('keeps Cordelia on field to follow a ready Q with A4', () => {
  const cordelia = [createDefaultMemberBuild(0, '1011')]
  const target = { ...ENEMY_MAP.get('boss_cinderella_9001')!, maxHp: 999_999_999 }
  const [plan] = searchTeamRotations(cordelia, target, config, 10, true, 'standard', {
    screenOnly: true, holdResourcesForStun: false,
  })
  const [q, a4] = plan.timeline.events
  expect(q.actionId).toBe('1011_10113001_Ultimate')
  expect(a4.actionId).toBe('1011_10111041_BasicAttack')
  expect(a4.startTick).toBe(q.endTick)
  expect(plan.timeline.warnings).toEqual([])
})

it('hands off Cordelia’s full charge at the marked release and completes all hits off field', () => {
  const party = [createDefaultMemberBuild(0, '1011'), team[1]]
  const setup = { ...config, initialRotationResources: { '1011': { ultimate: 120 } } }
  const q = action('q', 0, '1011_10113001_Ultimate', 0)
  const qEnd = getEffectiveDurationTicks(ACTION_MAP.get(q.actionId)!, setup)
  const a4 = action('a4', 0, '1011_10111041_BasicAttack', qEnd)
  const chargeAt = qEnd + getEffectiveDurationTicks(ACTION_MAP.get(a4.actionId)!, setup)
  const charge = action('charge', 0, '1011_10112011_ChargeAttack', chargeAt)
  const def = ACTION_MAP.get(charge.actionId)!
  const duration = getEffectiveDurationTicks(def, setup)
  const mark = chargeAt + getForegroundReleaseMarkTicks(def, duration)!
  expect(def.chargeTicks).toBe(2)
  expect(mark).toBe(chargeAt + 4)
  const prefix = [q, a4, charge]
  const solo = simulateTimeline(party, prefix, enemy, setup)
  expect(solo.warnings).toEqual([])
  expect(prepareInsertionTick(prefix, setup, 1, mark - 1, ashleyA1.actionId, 0)).toBe(mark)
  const cut = simulateTimeline(party, [...prefix, { ...ashleyA1, startTick: mark }], enemy, setup)
  expect(cut.warnings).toEqual([])
  expect(cut.events[2].directHits).toEqual(solo.events[2].directHits)
  expect(buildTimelineCardLayout(cut.events).handoffs.get(charge.id)).toEqual({ tick: mark, nextStepId: ashleyA1.id })
})

it('finds a competitive four-cast rotation from the zero-gold loadout with an empty timeline', () => {
  const { candidates } = optimizeTimeline({
    team: zeroGold.team as TeamMemberBuild[], enemy: ENEMY_MAP.get(zeroGold.enemyId)!, formulaConfig: config,
    objective: 'repeatable', steps: [], endTick: 0, preferredPolicy: 'standard', holdResourcesForStun: false,
  })
  const candidate = candidates.find(({ timeline }) =>
    timeline.dps >= 5898 && teamActionCoverage(timeline.events).ultimates === 4)
  expect(candidate?.timeline.rotationBalance?.sustainable).toBe(true)
  expect(candidate?.timeline.warnings).toEqual([])
  expect(candidate?.timeline.totalSeconds).toBeLessThanOrEqual(60)
}, 90_000)

it('keeps the competitive combo opening when searching from an empty timeline with warehouse equipment', () => {
  const party = (zeroGold.team as TeamMemberBuild[]).map<TeamMemberBuild>((member) => {
    if (member.characterId === '1001') return { ...member, revelationId: '72500019', revelationStudyLevels: [5, 0, 0] }
    return member
  })
  const { candidates } = optimizeTimeline({
    team: party, enemy: ENEMY_MAP.get(zeroGold.enemyId)!, formulaConfig: config,
    objective: 'repeatable', steps: [], endTick: 0, preferredPolicy: 'standard', holdResourcesForStun: false,
    loadoutInventory: { box: createStarterPlayerBox(), enforceUniqueGear: false, disallowDuplicateMotives: true },
  }, { fastBlankSearch: true })
  const [best] = candidates
  expect(best?.timeline.dps).toBeGreaterThanOrEqual(6821)
  expect(best?.timeline.totalSeconds).toBeLessThanOrEqual(60)
  const coverage = teamActionCoverage(best.timeline.events)
  expect(coverage.ultimates).toBe(4)
  expect(coverage.overlaps).toBeGreaterThan(0)
  expect(best.timeline.rotationBalance).toMatchObject({ sustainable: true, repeatability: { warnings: [] } })
  expect(best.timeline.warnings).toEqual([])
}, 120_000)

it('finds Firtho’s charged team buff and keeps the required chain entry in a closed round', () => {
  const { candidates: [best] } = optimizeTimeline({
    team: zeroGold.team as TeamMemberBuild[], enemy: ENEMY_MAP.get(zeroGold.enemyId)!, formulaConfig: config,
    objective: 'repeatable', steps: [], endTick: 0, preferredPolicy: 'standard', holdResourcesForStun: false,
    loadoutInventory: { box: createStarterPlayerBox(), enforceUniqueGear: false, disallowDuplicateMotives: true },
  }, { fastBlankSearch: true })
  expect(best?.timeline.dps).toBeGreaterThanOrEqual(7300)
  expect(best.timeline.warnings).toEqual([])
  expect(best.timeline.rotationBalance).toMatchObject({ sustainable: true, repeatability: { warnings: [] } })
  expect(teamActionCoverage(best.timeline.events).ultimates).toBe(4)
  expect(best.timeline.events.some(({ actionId }) => actionId === '1003_10032011_SelfSkill')).toBe(true)
  const q = best.timeline.events.find(({ actionId }) => actionId === '1001_10013001_Ultimate')!
  expect(best.timeline.buffSpans.find(({ id, startTick, endTick }) =>
    id === 'firtho_needle_team_atk' && startTick <= q.startTick && q.startTick < endTick)?.summary).toContain('+12%')
}, 120_000)

it('rebuilds a four-cast Ashley rotation against the resources carried into the next round', () => {
  const party = ashleyRotation.team as TeamMemberBuild[]
  const target = ENEMY_MAP.get(ashleyRotation.enemyId)!
  const candidates = retryRepeatableRotations(party, target, config, 'standard', {
    withoutStunWindow: true, holdResourcesForStun: false,
  })
  const result = candidates.find((candidate) => canRecommendRotation(candidate, true, party))
  expect(result?.timeline.rotationBalance).toMatchObject({ sustainable: true, repeatability: { warnings: [] } })
  expect(result?.timeline.totalSeconds).toBeLessThanOrEqual(60)
  expect(teamActionCoverage(result!.timeline.events)).toMatchObject({ ultimates: 4, overlaps: expect.any(Number) })
}, 90_000)
