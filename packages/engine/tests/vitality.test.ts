import { expect, it } from 'vitest'
import {
  ACTION_MAP, clipTimelineToEnemyKill, computeTeamStats, createDefaultFormulaConfig, createDefaultMemberBuild,
  ENEMY_MAP, equipGear, getDetachPointTicks, getHudStateAtTick, getStandardSuitGear, normalizeRotationSteps, simulateTimeline,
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

it('credits Firtho for the allies overlapping his held skill and enables the next tactical entry', () => {
  const team = [member(0, '1507'), member(1, '1011'), member(2, '1003'), member(3, '1004')]
  const config = { ...formula, initialRotationResources: { '1003': { ultimate: 100 } } }
  const morgane = { ...held, id: 'morgane-e', actionId: '1507_15074001_SelfSkill' }
  const cordelia = { ...held, id: 'cordelia-e', slot: 1, startTick: 5, actionId: '1011_10114001_SelfSkill' }
  const firtho = { ...held, slot: 2, startTick: 10, detachAtRelease: true }
  const ultimate = { ...held, id: 'firtho-q', slot: 2, startTick: 32, actionId: '1003_10033001_Ultimate' }
  const tactical = { ...held, id: 'alf-tactical', slot: 3, startTick: 36, actionId: '1004_10042011_ChainSkill' }

  const result = simulateTimeline(team, [morgane, cordelia, firtho, ultimate, tactical], enemy, config)
  expect(result.warnings).toEqual([])
  const charged = result.events[2]
  expect(charged.reactorAfter).toBe(80.2)
  expect(charged.directHits).toHaveLength(1)
  expect(getHudStateAtTick(result, 27)?.slotReactor[2]).toBe(0)
  expect(getHudStateAtTick(result, 28)?.slotReactor[2]).toBeCloseTo(80.2, 8)
  expect(result.events[4].reactorPayment).toMatchObject({ slot: 2, before: 100, after: 0 })

  const singleOverlap = simulateTimeline(team, [morgane, { ...firtho, detachAtRelease: false }], enemy, config)
  expect(singleOverlap.events[1].reactorAfter).toBe(60.2)
  const expired = simulateTimeline(team, [morgane, { ...firtho, startTick: 60, detachAtRelease: false }], enemy, config)
  expect(expired.events[1].reactorAfter).toBe(40.1)
})

it('settles short Second Heart before the 0.9s Q cancel and keeps its recovery and ally coverage', () => {
  const team = [member(0, '1507'), member(1, '1011'), member(2, '1003'), member(3, '1004')]
  const config = { ...formula, initialRotationResources: { '1003': { ultimate: 100 } } }
  const short = { ...held, actionId: '1003_10032011_short_SelfSkill', slot: 2, startTick: 10, detachAtRelease: true }
  const ult = { ...held, id: 'firtho-q', actionId: '1003_10033001_Ultimate', slot: 2, startTick: 19 }
  const tactical = { ...held, id: 'alf-tactical', actionId: '1004_10042011_ChainSkill', slot: 3, startTick: 23 }
  const steps = normalizeRotationSteps([
    { ...held, id: 'morgane-e', actionId: '1507_15074001_SelfSkill' },
    { ...held, id: 'cordelia-e', actionId: '1011_10114001_SelfSkill', slot: 1, startTick: 5 },
    short, ult, tactical,
  ], config, [], 0)
  expect(getDetachPointTicks(ACTION_MAP.get(short.actionId), config, short)).toBe(9)
  expect(steps.map(({ startTick }) => startTick)).toEqual([0, 5, 10, 19, 23])
  const result = simulateTimeline(team, steps, enemy, config)
  expect(result.warnings).toEqual([])
  const [, , cast, q, entry] = result.events
  expect(cast).toMatchObject({ durationTicks: 9, detachDurationTicks: 9, reactorAfter: 80.2 })
  expect(cast.directHits?.map(({ tick }) => tick)).toEqual([17])
  expect(cast.healthChanges?.filter(({ kind }) => kind === 'cost').map(({ tick }) => tick)).toEqual([12, 14])
  expect(cast.healthChanges?.find(({ kind }) => kind === 'heal')?.tick).toBe(19)
  expect(q.activeBuffs.find(({ id }) => id === 'firtho_needle_team_atk')?.summary).toContain('攻击力+3%')
  expect(entry.reactorPayment).toMatchObject({ slot: 2, before: 100, after: 0 })

  const uncut = simulateTimeline([team[2]], [{ ...short, slot: 2, startTick: 0, detachAtRelease: false }], enemy, config)
  expect(uncut.warnings).toEqual([])
  expect(uncut.events[0]).toMatchObject({ durationTicks: 26 })
  expect(uncut.events[0].healthChanges?.find(({ kind }) => kind === 'heal')?.tick).toBe(9)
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
