import { expect, it } from 'vitest'
import { ACTION_MAP, ENEMY_MAP, createDefaultFormulaConfig, createDefaultMemberBuild, getAllowedForegroundActionsAtTick,
  getHudStateAtTick, searchTeamRotations, simulateTimeline } from '../src/index'

const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, maxStun: 100_000 }
const config = createDefaultFormulaConfig()
const guna = createDefaultMemberBuild(0, '1016')
const team = [guna, createDefaultMemberBuild(1, '1004')]
const basic = '1016_10161011_BasicAttack'
const entry = '1016_10167001_ChainSkill'
const practice = '1016_practice'
const focus = '1016_10162102_ChargeAttack'
const step = (actionId: string, startTick: number, slot = 0) => ({ id: `${slot}-${startTick}`, actionId, startTick, slot })
const gauges = (result: ReturnType<typeof simulateTimeline>, tick: number) => {
  const hud = getHudStateAtTick(result, tick)!
  return [hud.slotResource[0], hud.slotAuxiliaryResource[0], hud.slotSecondaryResource[0]]
}

it('keeps Preview temporary and only turns it into Results on short E during the action window', () => {
  const prefix = [step(basic, 0)]
  const optionsAt = (tick: number) => getAllowedForegroundActionsAtTick(team, prefix, enemy, config, 0, tick)
  expect(optionsAt(3).find(({ action }) => action.id === practice)?.allowed).toBe(false)
  expect(optionsAt(4).find(({ action }) => action.id === practice)?.allowed).toBe(true)
  expect(optionsAt(26).find(({ action }) => action.id === practice)?.allowed).toBe(false)
  const withPractice = simulateTimeline(team, [...prefix, step(practice, 4)], enemy, config, 30)
  expect(withPractice.warnings).toEqual([])
  expect(gauges(withPractice, 3)).toEqual([10, 20, 0])
  expect(gauges(withPractice, 4)).toEqual([10, 0, 20])
  expect(withPractice.events[1].damage).toBe(0)
  expect(withPractice.buffSpans.some(({ id }) => id === 'guna_illumination')).toBe(false)
  const expired = simulateTimeline(team, prefix, enemy, config, 30)
  expect(gauges(expired, 26)).toEqual([10, 0, 0])
  const switched = simulateTimeline(team, [...prefix, step('1004_10041011_BasicAttack', 4, 1), step(practice, 6)], enemy, config)
  expect(gauges(switched, 4)).toEqual([10, 0, 0])
  expect(switched.warnings[0].message).toContain('实践窗口')
})

it('fills Results directly on the three public entry hits and pays 300 on release', () => {
  const cfg = { ...config, initialReactorEnergy: 100 }
  const result = simulateTimeline([guna], [step(entry, 0), step(focus, 18)], enemy, cfg)
  expect(result.warnings).toEqual([])
  expect(gauges(result, 4)).toEqual([100, 0, 200])
  expect(gauges(result, 16)).toEqual([150, 0, 300])
  expect(gauges(result, 33)).toEqual([150, 0, 0])
  expect(result.events[1].directHits).toHaveLength(3)
  const usingPractice = simulateTimeline([guna], [step(entry, 0), step(practice, 17)], enemy, cfg)
  expect(usingPractice.events[1].warnings[0]).toContain('实践窗口')
  expect(ACTION_MAP.has('1016_10162101_ChargeAttack')).toBe(false)
})

it('clears the preceding basic’s theory before converting the current swing once', () => {
  const second = '1016_10161021_BasicAttack'
  const result = simulateTimeline(team, [step(basic, 0), step(second, 4), step(practice, 12), step(practice, 13)], enemy, config)
  expect(gauges(result, 9)).toEqual([30, 40, 0])
  expect(gauges(result, 12)).toEqual([30, 0, 40])
  expect(gauges(result, 13)).toEqual([30, 0, 40])
  expect(result.warnings).toHaveLength(1)
})

it('considers a direct charged release when comparing a forced public entry in rotation search', () => {
  const cfg = { ...config, initialReactorEnergy: 100 }
  const [rotation] = searchTeamRotations([guna], enemy, cfg, 12, true, 'damage', { extraChainSlot: 0 })
  expect(rotation.timeline.warnings).toEqual([])
  const actions = rotation.steps.map(({ actionId }) => actionId)
  expect(actions.indexOf(entry)).toBeGreaterThanOrEqual(0)
  expect(actions.indexOf(focus)).toBeGreaterThan(actions.indexOf(entry))
})
