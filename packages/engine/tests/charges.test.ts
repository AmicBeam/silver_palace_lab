import { expect, it } from 'vitest'
import { ACTION_MAP, ENEMY_MAP, createDefaultFormulaConfig, createDefaultMemberBuild, getAllowedForegroundActionsAtTick,
  getEffectiveDurationTicks, prepareInsertionTick, simulateTimeline } from '../src/index'

const enemy = ENEMY_MAP.get('dummy_zero_def')!
const formula = createDefaultFormulaConfig()
const candyBomb = '1505_15051101_ChargeAttack'
const enhancedLeap = '1505_15052011_SelfSkill'
const rosieFull = '1504_15042001_level2_ChargeAttack'
const rosieSetup = '1504_15042002_ChargeAttack'
const grimmBasic = '1005_10051011_BasicAttack'
const step = (actionId: string, startTick = 0, slot = 0) => ({ id: `${slot}-${startTick}`, actionId, startTick, slot })

it.each([
  ['1009_10092002_level2_ChargeAttack', 33, 39],
  ['1009_10092002_level3_ChargeAttack', 47, 58],
  ['1009_10092003_level2_ChargeAttack', 21, 27],
  ['1009_10092003_level3_ChargeAttack', 37, 52],
] as const)('uses the verified Lisa switch window for %s', (id, open, close) => {
  const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
  const config = { ...formula, includeHitstopInDuration: false,
    initialRotationResources: { '1009': { primary: 90 } } }
  const opener = id.includes('10092003') ? [
    step('1009_10091011_BasicAttack'), step('1009_10091021_BasicAttack', 10),
  ] : []
  const start = 30
  const action = ACTION_MAP.get(id)!
  const duration = getEffectiveDurationTicks(action, config)
  const axis = [...opener, step(id, start)].map((row) => ({ ...row, timeBasis: 'display' as const }))
  expect(simulateTimeline(team, axis, enemy, config).warnings).toEqual([])
  expect(prepareInsertionTick(axis, config, 1, start + open - 1)).toBe(start + open + 2)
  expect(prepareInsertionTick(axis, config, 1, start + close)).toBe(start + duration)
  for (const [offset, allowed] of [[open - 1, false], [open, false], [open + 2, true], [close - 1, true], [close, close === duration]] as const) {
    const next = { ...step('1001_10011011_BasicAttack', start + offset, 1), timeBasis: 'display' as const }
    const choices = getAllowedForegroundActionsAtTick(team, axis, enemy, config, 1, next.startTick)
    expect(choices.find(({ action }) => action.id === next.actionId)?.allowed).toBe(allowed)
    expect(simulateTimeline(team, [...axis, next], enemy, config).warnings).toHaveLength(allowed ? 0 : 1)
  }
})

it('spends Cynthia’s sugar at Candy Bomb release and applies Sweetness on impact', () => {
  const team = [createDefaultMemberBuild(0, '1505'), createDefaultMemberBuild(1, '1005')]
  const action = ACTION_MAP.get(candyBomb)!
  const charge = action.chargeTicks!
  expect(action).toMatchObject({ shortName: '糖果炸弹', requiredPrevSkillIds: [], isComboStarter: true })
  const full = simulateTimeline(team, [step(candyBomb)], enemy, formula)
  expect(full.warnings).toEqual([])
  expect(full.snapshots.find(({ tick }) => tick === 0)?.slotResource[0]).toBe(100)
  expect(full.snapshots.find(({ tick }) => tick === charge)?.slotResource[0]).toBe(0)
  expect(full.events[0].directHits).toHaveLength(6)
  expect(full.buffSpans.find(({ id }) => id === 'cynthia_sweetness')?.startTick).toBe(full.events[0].directHits![0].tick)
  const blocked = simulateTimeline(team, [step(candyBomb), step(grimmBasic, 3, 1)], enemy, formula)
  expect(blocked.events[1].warnings[0]).toContain('蓄力')
  expect(getEffectiveDurationTicks(action, formula, 1)).toBeGreaterThan(action.chargeTicks!)
})

it('keeps Cynthia’s Candy Bomb sugar separate from Enhanced Leap fluff', () => {
  const team = [createDefaultMemberBuild(0, '1505')]
  const twenty = { ...formula, initialRotationResources: { '1505': { primary: 20 } } }
  const invalid = simulateTimeline(team, [step(candyBomb)], enemy, twenty)
  expect(invalid.events[0].warnings[0]).toContain('糖分不足')
  expect(invalid.buffSpans.find(({ id }) => id === 'cynthia_sweetness')).toBeUndefined()
  const leap = simulateTimeline(team, [step(enhancedLeap)], enemy,
    { ...formula, initialRotationResources: { '1505': { primary: 20, secondary: 100 } } })
  expect(leap.warnings).toEqual([])
  expect(leap.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(0)
  expect(leap.buffSpans.find(({ id }) => id === 'cynthia_fluffy')?.summary).toContain('+12%')
})

it('uses Rosy’s normal second release outside the petal state and the enhanced branch inside it', () => {
  const team = [createDefaultMemberBuild(0, '1504')]
  const normal = simulateTimeline(team, [step(rosieFull)], enemy, formula)
  expect(normal.warnings).toEqual([])
  expect(normal.events[0].directHits).toHaveLength(4)
  const enhanced = simulateTimeline(team, [step(rosieSetup), step(rosieFull, 30)], enemy, formula)
  expect(enhanced.events[1].warnings[0]).toContain('明快节律')
})

it('Firtho earns the full team attack only after holding E through the eight stacks', () => {
  const team = [createDefaultMemberBuild(0, '1003')]
  const full = '1003_10032011_SelfSkill'
  const tap = '1003_10032010_SelfSkill'
  const result = simulateTimeline(team, [step(full)], enemy, formula)
  expect(result.warnings).toEqual([])
  const stacks = result.buffSpans.filter(({ id }) => id === 'firtho_needle_team_atk')
  expect(stacks.map(({ startTick }) => startTick)).toEqual([2, 4, 6, 8, 10, 12, 14, 16])
  expect(stacks.at(-1)).toMatchObject({ startTick: 16, endTick: 516, summary: expect.stringContaining('全队攻击力+12%') })
  expect(simulateTimeline(team, [step(tap)], enemy, formula).buffSpans.some(({ id }) => id === 'firtho_needle_team_atk')).toBe(false)
})

it('allows low-pressure heavy at zero and reports the pressure when a later cast is blocked', () => {
  const team = [createDefaultMemberBuild(0, '1009')]
  const heavy = '1009_10092001_ChargeAttack'
  const first = '1009_10092002_level1_ChargeAttack'
  const pump = '1009_10093011_SelfSkill'
  const zero = { ...formula, initialRotationResources: { '1009': { primary: 0 } } }
  const fromZero = simulateTimeline(team, [step(heavy)], enemy, zero)
  expect(fromZero.warnings).toEqual([])
  expect(fromZero.events[0].damage).toBeGreaterThan(0)
  expect(fromZero.snapshots.at(-1)?.slotResource[0]).toBe(5)
  const full = simulateTimeline(team, [
    { ...step(first, 0), id: 'spend' }, { ...step(heavy, 24), id: 'low' },
    { ...step(pump, 45), id: 'pump' }, { ...step(heavy, 90), id: 'later' },
  ], enemy, formula)
  expect(full.events.find(({ stepId }) => stepId === 'spend')?.damage).toBeGreaterThan(0)
  expect(full.events.find(({ stepId }) => stepId === 'low')?.weaponResourceBlocked).toBe(true)
  expect(full.events.find(({ stepId }) => stepId === 'later')?.weaponResourceBlocked).toBe(true)
  const exact = simulateTimeline(team, [step(heavy)], enemy, formula)
  expect(exact.events[0].weaponResourceBlocked).toBe(true)
  expect(exact.warnings[0].message).toContain('起手压力值为 30，要求低于 30')
})
