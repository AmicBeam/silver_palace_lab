import { expect, it } from 'vitest'
import {
  ACTION_MAP, createDefaultFormulaConfig, createDefaultMemberBuild, ENEMY_MAP, getHudStateAtTick, simulateTimeline,
} from '../src'

const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, maxStun: 100_000, initialFullUlt: true }
const config = createDefaultFormulaConfig()
const step = (actionId: string, startTick = 0) =>
  ({ id: `${actionId}::${startTick}`, actionId, slot: 0, startTick, timeBasis: 'display' as const })

it.each(['1001', '1002'])('loads detective %s A1 on hit and keeps the two dodge-counter grants', (id) => {
  const party = [createDefaultMemberBuild(0, id)]
  const opening = { ...config, initialRotationResources: { [id]: { secondary: 0 } } }
  const a1 = step(`${id}_${id}1011_BasicAttack`)
  const result = simulateTimeline(party, [a1], enemy, opening)
  expect(result.warnings).toEqual([])
  const hit = result.events[0].directHits![0].tick
  expect(getHudStateAtTick(result, hit - 1)?.slotSecondaryResource[0]).toBe(0)
  expect(getHudStateAtTick(result, hit)?.slotSecondaryResource[0]).toBe(1)

  const counter = simulateTimeline(party, [step(`${id}_${id}1091_BasicAttack`)], enemy, opening)
  expect(counter.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(2)
  const dash = simulateTimeline(party, [step(`${id}_${id}1001_BasicAttack`)], enemy, opening)
  expect(dash.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(1)
})

it('credits Rex only for the packets that land before a manually timed interrupt', () => {
  const id = '1503'
  const party = [createDefaultMemberBuild(0, id)]
  const opening = { ...config, initialRotationResources: { [id]: { primary: 0 } } }
  const a3 = step('1503_15031031_BasicAttack')
  const complete = simulateTimeline(party, [a3], enemy, opening)
  const interrupted = simulateTimeline(party, [{ ...a3, interruptAtTicks: 7 }, step('1503_dodge', 7)], enemy, opening)
  for (const [result, expectedHits] of [[complete, 7], [interrupted, 4]] as const) {
    expect(result.warnings).toEqual([])
    const hits = result.events[0].directHits!
    expect(hits).toHaveLength(expectedHits)
    const lastHit = hits.at(-1)!.tick
    expect(getHudStateAtTick(result, lastHit)?.slotResource[0]).toBeCloseTo(4 * expectedHits + lastHit / 10)
  }
})

it.each([
  ['1003', '1003_10031001_BasicAttack', 'slotResource', 0.5, 1],
  ['1004', '1004_parry_success', 'slotResource', 2, 0],
  ['1006', '1006_10061003_BasicAttack', 'slotSecondaryResource', 5, 6],
  ['1007', '1007_10076301_BasicAttack', 'slotResource', 1, 0],
  ['1008', '1008_perfect_dodge', 'slotSecondaryResource', 4, 1],
  ['1009', '1009_perfect_dodge', 'slotResource', 15, 0],
  ['1009', '1009_10092005_BasicAttack', 'slotResource', 15, 0],
  ['1016', '1016_perfect_dodge', 'slotResource', 60, 0],
  ['1501', '1501_perfect_dodge', 'slotAuxiliaryResource', 4, 5],
] as const)('%s credits %s for its personal resource', (id, actionId, track, gain, perSecond) => {
  const result = simulateTimeline([createDefaultMemberBuild(0, id)], [step(actionId)], enemy, {
    ...config, initialRotationResources: { [id]: { primary: 0, secondary: 0, auxiliary: 0 } },
  })
  const final = result.snapshots.at(-1)!
  expect(result.warnings).toEqual([])
  expect(final[track][0]).toBeCloseTo(gain + final.tick / 10 * perSecond)
})

it('returns champagne only for the explicit yellow-attack counter', () => {
  const id = '1007'
  const normal = '1007_10074001_SelfSkill'
  const counter = '1007_10074001_counter_SelfSkill'
  const party = [createDefaultMemberBuild(0, id)]
  const opening = { ...config, initialRotationResources: { [id]: { primary: 6 } } }
  const ordinary = simulateTimeline(party, [step(normal)], enemy, opening)
  const opposing = simulateTimeline(party, [step(counter)], enemy, opening)
  expect(ACTION_MAP.get(counter)?.requiresEnemyAttack).toBe(true)
  expect(opposing.warnings).toEqual([])
  expect(ordinary.snapshots.at(-1)?.slotResource[0]).toBe(0)
  expect(opposing.snapshots.at(-1)?.slotResource[0]).toBe(6)
  expect(opposing.events[0].damage).toBe(ordinary.events[0].damage)
})

it('grants Fiessy’s constellation refund once for the two hits in his counter', () => {
  const id = '1014'
  const member = createDefaultMemberBuild(0, id)
  const counter = step('1014_1014200201_BasicAttack')
  const opening = { ...config, initialRotationResources: { [id]: { primary: 0 } } }
  const base = simulateTimeline([{ ...member, constellation: 0 }], [counter], enemy, opening)
  const c6 = simulateTimeline([{ ...member, constellation: 6 }], [counter], enemy, opening)
  expect(c6.warnings).toEqual([])
  expect(base.snapshots.at(-1)?.slotResource[0]).toBe(30)
  expect(c6.snapshots.at(-1)?.slotResource[0]).toBe(90)
})

it('recovers street experience at 250 ms intervals after Lorin’s C6 ultimate', () => {
  const id = '1006'
  const member = { ...createDefaultMemberBuild(0, id), constellation: 6 }
  const opening = { ...config, initialRotationResources: { [id]: { secondary: 0 } } }
  const result = simulateTimeline([member], [step('1006_10068011_Ultimate')], enemy, opening, 11)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 2)?.slotSecondaryResource[0]).toBeCloseTo(1.2)
  expect(getHudStateAtTick(result, 3)?.slotSecondaryResource[0]).toBeCloseTo(16.8)
  expect(getHudStateAtTick(result, 5)?.slotSecondaryResource[0]).toBeCloseTo(33)
  expect(getHudStateAtTick(result, 10)?.slotSecondaryResource[0]).toBe(60)
})

it('grants Morgane thought only when the execution is legal', () => {
  const id = '1507'
  const opening = { ...config, initialRotationResources: { [id]: { primary: 0 } } }
  const party = [createDefaultMemberBuild(0, id)]
  const execution = [step('1507_15075001_Execution')]
  expect(simulateTimeline(party, execution, enemy, opening).warnings).not.toEqual([])
  const result = simulateTimeline(party, execution, enemy, opening, 0, false, { startInStun: true })
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 0)?.slotResource[0]).toBe(30)
})
