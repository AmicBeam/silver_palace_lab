import { expect, it } from 'vitest'
import { createDefaultFormulaConfig, createDefaultMemberBuild, ENEMY_MAP, getHudStateAtTick, simulateTimeline } from '../src/index'

const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, initialFullUlt: true, maxStun: 100_000 }
const config = createDefaultFormulaConfig()
const action = (actionId: string, startTick: number, slot = 0, durationTicksOverride?: number) =>
  ({ id: `${actionId}-${startTick}`, slot, actionId, startTick, durationTicksOverride })

it('detonates every rose once when a subsequent fire hit reaches the group or its timer expires', () => {
  const party = [createDefaultMemberBuild(0, '1504'), createDefaultMemberBuild(1, '1501')]
  const q = action('1504_15041005_Ultimate', 0)
  const timed = simulateTimeline(party, [q], enemy, config, 90)
  const roseTicks = timed.events[0].directHits?.slice(1).map(({ tick }) => tick)
  expect(roseTicks).toEqual(Array(8).fill(timed.events[0].endTick + 50))
  const fire = simulateTimeline(party, [q, action('1501_15013001_Ultimate', 30, 1)], enemy, config, 90)
  expect(fire.warnings).toEqual([])
  expect(fire.events[0].directHits?.slice(1).map(({ tick }) => tick))
    .toEqual(Array(8).fill(fire.events[1].directHits![0].tick))
})

it('settles the six first-constellation skill roses in a gap before the next action', () => {
  const party = [{ ...createDefaultMemberBuild(0, '1504'), constellation: 1 }]
  const opening = { ...config, initialRotationResources: { '1504': { secondary: 10 } } }
  const result = simulateTimeline(party, [action('1504_15044002_SelfSkill', 0),
    action('1504_15041011_BasicAttack', 110)], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.slice(10).map(({ tick }) => tick)).toEqual(Array(6).fill(result.events[0].endTick + 50))
})

it('settles every firefly with the skill and ultimate that spawned it', () => {
  const party = [createDefaultMemberBuild(0, '1016')]
  const opening = { ...config, initialRotationResources: { '1016': { primary: 300 } } }
  const e = simulateTimeline(party, [action('1016_10164101_SelfSkill', 0)], enemy, opening, 60)
  const q = simulateTimeline(party, [action('1016_10163001_Ultimate', 0)], enemy, config, 60)
  expect(e.warnings).toEqual([])
  expect(q.warnings).toEqual([])
  expect(e.events[0].directHits?.slice(1).map(({ tick }) => tick)).toEqual(Array(3).fill(e.events[0].endTick))
  expect(q.events[0].directHits?.slice(1).map(({ tick }) => tick)).toEqual(Array(5).fill(q.events[0].endTick))
  const firstHitTick = e.events[0].directHits![0].tick
  expect(e.buffSpans.find(({ id }) => id === 'guna_flies')).toMatchObject({
    startTick: firstHitTick, endTick: firstHitTick + 500, summary: '敌人受到纯化伤害+10% · 50秒',
  })
  expect(q.buffSpans.some(({ id }) => id === 'guna_flies')).toBe(false)
})

it('uses the resource available for Faessy’s shot count and credits each pair when it fires', () => {
  const party = [createDefaultMemberBuild(0, '1014')]
  const opening = { ...config, initialRotationResources: { '1014': { primary: 24 } } }
  const result = simulateTimeline(party, [action('1014_1014400101_SelfSkill', 0),
    action('1014_1014400101_burst_SelfSkill', 20)], enemy, opening, 40)
  expect(result.warnings).toEqual([])
  expect(result.events[1].directHits?.map(({ tick }) => tick)).toEqual([23, 23, 24, 24])
  expect(getHudStateAtTick(result, 23)?.slotResource[0]).toBe(12)
  expect(getHudStateAtTick(result, 24)?.slotSecondaryResource[0]).toBe(24)
})

it('allows Susan’s delivery from A4 without spending the ordinary delivery resource', () => {
  const party = [createDefaultMemberBuild(0, '1013')]
  const opening = { ...config, initialRotationResources: { '1013': { primary: 0 } } }
  const combo = [action('1013_10131011_BasicAttack', 0), action('1013_10131021_BasicAttack', 12),
    action('1013_10131031_BasicAttack', 24), action('1013_10131041_BasicAttack', 36)]
  const result = simulateTimeline(party, [...combo, action('1013_10133003_SelfSkill', 48)], enemy, opening, 60)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 48)?.slotResource[0]).toBeCloseTo(4.8, 4)
  expect(getHudStateAtTick(result, 60)?.slotSecondaryResource[0]).toBe(1)
  const withoutA4 = simulateTimeline(party, [action('1013_10133003_SelfSkill', 0)], enemy, opening)
  expect(withoutA4.events[0].weaponResourceBlocked).toBe(true)
})

it('stops Cynthia’s rolling damage and sugar when A5 follows an early release', () => {
  const party = [createDefaultMemberBuild(0, '1505')]
  const opening = { ...config, initialRotationResources: { '1505': { primary: 0 } } }
  const result = simulateTimeline(party, [action('1505_15051031_BasicAttack', 0),
    action('1505_15051041_BasicAttack', 6, 0, 8), action('1505_15051051_BasicAttack', 14)], enemy, opening, 25)
  expect(result.warnings).toEqual([])
  expect(result.events[1].directHits).toHaveLength(16)
  expect(result.events[1].directHits?.at(-1)?.tick).toBe(14)
  // The rolled 20 points are in addition to the passive 2.5 points per second.
  expect(getHudStateAtTick(result, 14)?.slotResource[0]).toBe(23.5)
})

it('routes Lorin’s ordinary sway to each corresponding attack and applies the third constellation', () => {
  const party = [{ ...createDefaultMemberBuild(0, '1006'), constellation: 3 }]
  const result = simulateTimeline(party, [action('1006_10061011_BasicAttack', 0), action('1006_10066003_BasicAttack', 10),
    action('1006_10061031_BasicAttack', 13), action('1006_10066004_BasicAttack', 24), action('1006_10061051_BasicAttack', 27)],
  enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events[2].activeBuffs?.some(({ id }) => id === 'lorin_sway_basic')).toBe(true)
  expect(result.events[4].activeBuffs?.some(({ id }) => id === 'lorin_sway_basic')).toBe(true)
})

it('extends Cynthia’s constellation ultimate and sweet debuff through the eighth second', () => {
  const cynthia = createDefaultMemberBuild(0, '1505')
  const q = action('1505_15053001_Ultimate', 0)
  const result = simulateTimeline([{ ...cynthia, constellation: 2 }], [q], enemy, config, 90)
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80])
  expect(result.buffSpans.filter(({ id }) => id === 'cynthia_sweetness').at(-1)?.endTick).toBe(480)
})

it('switches away after Morgane’s ultimate and detonates on the first return', () => {
  const party = [createDefaultMemberBuild(0, '1507'), createDefaultMemberBuild(1, '1001')]
  const q = action('1507_15073001_Ultimate', 0)
  const result = simulateTimeline(party, [q, action('1507_15071011_BasicAttack', 60)], enemy, config, 180)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, result.events[0].endTick)?.activeSlot).toBe(1)
  expect(result.events[0].directHits?.at(-1)?.tick).toBe(60)
  expect(result.events[0].directHits).toHaveLength(13)
  expect(result.buffSpans.find(({ name }) => name === '直面真实')).toMatchObject({ startTick: 60, endTick: 560 })
})

it('grants Morgane’s talent and first-constellation stats after a successful Pain detonation', () => {
  const member = { ...createDefaultMemberBuild(0, '1507'), level: 60, constellation: 1, enableTalents: true }
  const team = [member, createDefaultMemberBuild(1, '1001')]
  const opening = { ...config, captureActionDetails: true, initialRotationResources: { '1507': { secondary: 10 } } }
  const charge = action('1507_15071071_pain_ChargeAttack', 0)
  const allyHit = action('1001_10011011_BasicAttack', 35, 1)
  const result = simulateTimeline(team, [charge, allyHit], enemy, opening)
  const baseline = simulateTimeline(team, [allyHit], enemy, opening)
  const startTick = result.events[0].directHits![0].tick
  expect(result.warnings).toEqual([])
  expect(result.buffSpans.filter(({ id }) => id.startsWith('morgane_pain'))).toEqual([
    expect.objectContaining({ id: 'morgane_pain_resonance', targetSlot: 'team', startTick, endTick: startTick + 500 }),
    expect.objectContaining({ id: 'morgane_pain_amp_mult', targetSlot: 'team', startTick, endTick: startTick + 500 }),
  ])
  const stats = result.events[1].directHits![0].calculation!.stats
  const baseStats = baseline.events[0].directHits![0].calculation!.stats
  expect(stats.ampRate - baseStats.ampRate).toBeCloseTo(0.18)
  expect(stats.ampMult - baseStats.ampMult).toBeCloseTo(0.36)
  const blocked = simulateTimeline(team, [charge], enemy,
    { ...opening, initialRotationResources: { '1507': { secondary: 9 } } })
  expect(blocked.events[0].weaponResourceBlocked).toBe(true)
  expect(blocked.buffSpans.some(({ id }) => id.startsWith('morgane_pain'))).toBe(false)
})

it('charges riding stamina by tick and doubles Cordelia’s spin recovery from the contact', () => {
  const party = [createDefaultMemberBuild(0, '1011')]
  const opening = { ...config, initialRotationResources: { '1011': { primary: 0 } } }
  const result = simulateTimeline(party, [action('1011_10114001_SelfSkill', 0, 0, 16)], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([3, 16])
  expect(getHudStateAtTick(result, 3)?.slotResource[0]).toBe(3)
  expect(getHudStateAtTick(result, 6)?.slotResource[0]).toBe(9)
  expect(getHudStateAtTick(result, 16)?.slotResource[0]).toBe(19)
  expect(getHudStateAtTick(result, 6)?.teamStamina).toBe(getHudStateAtTick(result, 0)!.teamStamina - 24)
})
