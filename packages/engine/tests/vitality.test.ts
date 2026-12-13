import { expect, it } from 'vitest'
import {
  clipTimelineToEnemyKill, computeTeamStats, createDefaultFormulaConfig, createDefaultMemberBuild,
  ENEMY_MAP, equipGear, getHudStateAtTick, getStandardSuitGear, simulateTimeline,
  type TeamMemberBuild,
} from '../src/index'

const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, maxStun: 100_000 }
const formula = { ...createDefaultFormulaConfig(), captureActionDetails: true }
const held = { id: 'second-heart', slot: 0, startTick: 0, actionId: '1003_10032011_SelfSkill', timeBasis: 'display' as const }
const member = (slot: number, characterId: string): TeamMemberBuild => ({ ...createDefaultMemberBuild(slot, characterId),
  level: 70, breakStage: 6, enableTalents: false, motiveId: null, suitId: null, revelationId: null, gearIds: [],
})

it('schedules eight self-costs and one immediate plus twelve periodic heals without enemy attacks', () => {
  const firtho = member(0, '1003')
  firtho.constellation = 1
  firtho.skillLevels.skill = 10
  const team = [firtho, member(1, '1001')]
  const result = simulateTimeline(team, [held], enemy, formula, 180)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 0)?.slotHealthRatio).toEqual([1, 1, 1, 1])
  const event = result.events[0]
  const costs = event.healthChanges!.filter(({ kind }) => kind === 'cost')
  expect(costs.map(({ tick }) => tick)).toEqual([2, 4, 6, 8, 10, 12, 14, 16])
  expect(getHudStateAtTick(result, 16)?.slotHealthRatio[0]).toBeCloseTo(0.6, 8)
  const healing = event.healthChanges!.filter(({ kind }) => kind === 'heal')
  const firthoHeals = healing.filter(({ targetSlot }) => targetSlot === 0)
  const allyHeals = healing.filter(({ targetSlot }) => targetSlot === 1)
  expect(firthoHeals.map(({ tick }) => tick)).toEqual(Array.from({ length: 13 }, (_, n) => event.endTick + 10 * n))
  const stats = computeTeamStats(team, enemy).members.get(0)!.stats
  const offeredInstant = (stats.hp * 0.0354 + 418.7905) * 1.1
  const offeredPulse = (stats.hp * 0.003 + 34.8992) * 1.1
  expect(firthoHeals[0].after - firthoHeals[0].before).toBeCloseTo(offeredInstant, 5)
  expect(allyHeals[0].overheal).toBeCloseTo(offeredInstant, 5)
  expect(allyHeals[1].overheal).toBeCloseTo(offeredPulse, 5)
  expect(allyHeals.every(({ after, before }) => after === before)).toBe(true)
  expect(result.totalDamage).toBe(event.damage)
})

it('uses actual recovery for the healer set and applies offered-heal revelation effects to the treated target', () => {
  const firtho = member(0, '1003')
  equipGear(firtho, getStandardSuitGear('5', 4, 3, 60))
  firtho.revelationId = '72500028'
  const result = simulateTimeline([firtho, member(1, '1001')], [held], enemy, formula, 150)
  const firstHeal = result.events[0].endTick
  expect(result.buffSpans.find(({ id }) => id === 'healer_recovery')).toMatchObject({ startTick: firstHeal })
  expect(result.buffSpans.find(({ id }) => id === 'elegy_1')).toMatchObject({ startTick: firstHeal, targetSlot: 1 })
})

it('does not apply vitality effects on a blocked cast or extend the requested battle window', () => {
  const team = [member(0, '1003')]
  const blocked = simulateTimeline(team, [held], enemy,
    { ...formula, initialRotationResources: { '1003': { primary: 0 } } }, 160)
  expect(blocked.events[0].weaponResourceBlocked).toBe(true)
  expect(blocked.events[0].healthChanges).toBeUndefined()
  expect(blocked.snapshots.at(-1)?.slotHealthRatio[0]).toBe(1)
  const castOnly = simulateTimeline(team, [held], enemy, formula)
  expect(castOnly.events[0].healthChanges?.filter(({ kind }) => kind === 'heal')).toHaveLength(1)
  expect(castOnly.totalTicks).toBe(castOnly.events[0].endTick)
  const long = simulateTimeline(team, [held], enemy, formula, 180)
  const clipped = clipTimelineToEnemyKill(long, 1)
  expect(clipped.events[0].healthChanges?.some(({ kind }) => kind === 'heal')).toBe(false)
})
