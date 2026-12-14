import { expect, it } from 'vitest'
import {
  ACTION_MAP, ENEMY_MAP, alignCoaxialSwitches, createDefaultFormulaConfig, createDefaultMemberBuild,
  getAllowedForegroundActionsFromTimeline, replayRotation, searchTeamRotations, simulateTimeline,
} from '../src'
import { canRecommendRotation, ROTATION_SEARCH_POLICIES } from '../src/rotationSearch'
import {
  buildVisualTimeline, getEffectiveDurationTicks, getEarliestVisualStart, getForegroundReleaseMarkTicks,
  getForegroundReleaseTicks,
} from '../src/timelineTiming'
import type { RotationStep } from '../src'

const config = createDefaultFormulaConfig()
const enemy = ENEMY_MAP.get('dummy_zero_def')!
const team = ['1009', '1501', '1502'].map((id, slot) => createDefaultMemberBuild(slot, id))
const action = (id: string, slot: number, actionId: string, startTick: number): RotationStep =>
  ({ id, slot, actionId, startTick, timeBasis: 'display' })
const lisaE = action('lisa-e', 0, '1009_10093011_SelfSkill', 0)
const ashleyA1 = action('ashley-a1', 1, '1501_15011011_BasicAttack', 2)
const gratiaA1 = action('gratia-a1', 2, '1502_15021011_BasicAttack', 8)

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
  const tooEarly = simulateTimeline(team, [lisaE, { ...ashleyA1, startTick: 1 }], enemy, config)
  expect(tooEarly.events[1].warnings.join(' ')).toContain('合轴窗口')
})

it('limits successive switches to once per second and allows a zero-duration Q to clear the switch cooldown', () => {
  const early = simulateTimeline(team, [lisaE, ashleyA1, gratiaA1], enemy, config)
  expect(early.events[2].warnings.join(' ')).toContain('切人冷却中')
  const prior = simulateTimeline(team, [lisaE, ashleyA1], enemy, config)
  expect(getAllowedForegroundActionsFromTimeline(team, prior, enemy, config, 2, 8)
    .find(({ action }) => action.id === gratiaA1.actionId)?.reason).toBe('切人冷却中')
  expect(getEarliestVisualStart(buildVisualTimeline([lisaE, ashleyA1], config), 2, 8, true,
    ACTION_MAP.get(gratiaA1.actionId))).toBe(12)
  const aligned = alignCoaxialSwitches([lisaE, ashleyA1, gratiaA1], config)
  expect(aligned.steps[2].startTick).toBe(12)
  expect(simulateTimeline(team, aligned.steps, enemy, config).warnings).toEqual([])

  const q = action('gratia-q', 2, '1502_15023001_Ultimate', 8)
  const lisaA1 = action('lisa-a1', 0, '1009_10091011_BasicAttack', 8)
  const withEnergy = { ...config, initialRotationResources: { '1502': { ultimate: 100 } } }
  const swallowed = simulateTimeline(team, [lisaE, ashleyA1, q, lisaA1], enemy, withEnergy)
  expect(swallowed.warnings).toEqual([])
  expect(swallowed.events.map(({ startTick }) => startTick)).toEqual([0, 2, 8, 8])
})

it('carries unresolved switch cooldown into the next round', () => {
  const lisaA1 = action('lisa-a1', 0, '1009_10091011_BasicAttack', 0)
  const repeatable = replayRotation(team.slice(0, 2), [lisaA1, { ...ashleyA1, startTick: 8 }], enemy, config, 13,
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
