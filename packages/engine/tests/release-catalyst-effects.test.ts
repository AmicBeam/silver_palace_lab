import { describe, expect, it } from 'vitest'
import { ACTIONS_BY_CHAR, ACTION_MAP, ENEMY_MAP, calculateHitDamage, computeTeamStats, createDefaultFormulaConfig,
  createDefaultMemberBuild, optimizeTeamCatalysts, simulateTimeline } from '../src'
import { createCatalystEffects } from '../src/catalystEffects'
import type { RuntimeBuff } from '../src/timeline'
import type { ActionDef } from '../src/types'

const enemy = ENEMY_MAP.get('dummy_zero_def')!
const basic = ACTION_MAP.get('1001_10011011_BasicAttack')!
const skill = { ...basic, skillType: 'SelfSkill', isComboStarter: true } as const
const charge = { ...basic, skillType: 'ChargeAttack' } as const
const entry = { ...basic, skillType: 'ChainSkill' } as const
const parry = { ...basic, skillType: 'Parry' } as const

function createTracker(catalystIds: string[], characterId = '1005') {
  const team = [
    { ...createDefaultMemberBuild(0, characterId), catalystIds },
    createDefaultMemberBuild(1, '1501'),
  ]
  const buffs: RuntimeBuff[] = []
  const checkpoints: number[] = []
  const healed: number[][] = []
  const track = createCatalystEffects(team, buffs, (buff) => {
    for (const prior of buffs) {
      if (prior.id === buff.id && prior.sourceSlot === buff.sourceSlot && prior.endTick > buff.startTick) prior.endTick = buff.startTick
    }
    buffs.push(buff)
  }, (buff, tick) => { buff.endTick = tick }, (tick) => { checkpoints.push(tick) },
  (slot, target, tick) => { healed.push([slot, target, tick]) })
  const base = computeTeamStats(team, enemy).members.get(0)!.stats
  return { team, buffs, checkpoints, healed, track, base }
}

describe('1.0.0.17 catalyst settlement', () => {
  it('recommends and settles black RDX on a team without an Electric character', () => {
    const team = [createDefaultMemberBuild(0, '1001')]
    const steps = [
      { id: 'entry', slot: 0, actionId: '1001_10017001_ChainSkill', startTick: 0 },
      { id: 'attack', slot: 0, actionId: basic.id, startTick: 30 },
    ]
    const formulaConfig = { ...createDefaultFormulaConfig(), initialReactorEnergy: 100 }
    const endTick = 60
    const baseline = simulateTimeline(team, steps, enemy, formulaConfig, endTick)
    const recommendation = optimizeTeamCatalysts({ team, steps, enemy, formulaConfig, endTick,
      availableCatalystIds: ['21501021'], rotationSettings: { mode: 'single' } })

    expect(recommendation.idsByMember).toEqual([['21501021']])
    expect(recommendation.power).toBe(1)
    const result = simulateTimeline([{ ...team[0], catalystIds: recommendation.idsByMember[0] }],
      steps, enemy, formulaConfig, endTick)
    expect(result.warnings).toEqual([])
    expect(result.events[1].activeBuffs).toContainEqual(expect.objectContaining({ id: 'catalyst_21501021' }))
    expect(result.events[1].damage).toBeGreaterThan(baseline.events[1].damage)
    expect(result.dps).toBe(recommendation.dps)
  })

  it('caps hunting at 20 and applies its crit damage only to charge hits', () => {
    const { track, base } = createTracker(['21501018'])
    track.onCast(0, entry, 0)
    track.onHit(0, skill, 4, 23)
    expect(track.hitStats(0, charge, 5, base).critDmg - base.critDmg).toBeCloseTo(0.144)
    expect(track.hitStats(0, basic, 5, base)).toBe(base)
    expect(track.hitStats(0, charge, 200, base)).toBe(base)
  })

  it('cycles the three forms only after a hit from each category', () => {
    const { track, base } = createTracker(['21501019'])
    track.onCast(0, entry, 0)
    for (const [index, action] of [skill, basic, charge].entries()) {
      const tick = index + 1
      expect(track.hitStats(0, action, tick, base).ampMult - base.ampMult).toBeCloseTo(0.072)
      track.onHit(0, action, tick)
      if (index < 2) expect(track.hitStats(0, action, tick, base)).toBe(base)
    }
    expect(track.hitStats(0, skill, 5, base).ampMult - base.ampMult).toBeCloseTo(0.072)
  })

  it('uses one conductivity application per second and restarts the paired window', () => {
    const { track, buffs } = createTracker(['21501031', '21501032', '21501033'])
    track.onCast(0, entry, 0)
    for (let tick = 1; tick <= 71; tick += 10) {
      track.onHit(0, basic, tick)
      track.onHit(0, basic, tick + 1)
    }
    expect(buffs.find(({ id }) => id === 'catalyst_21501031_bonus')).toMatchObject({
      startTick: 71, endTick: 171, effects: { elemDmg: { 电激: 0.12 } },
    })
    expect(buffs.find(({ id }) => id === 'catalyst_21501033')).toMatchObject({
      startTick: 71, targetSlot: 'team', effects: { allDmg: 0.03 },
    })
    expect(buffs.filter(({ id }) => id === 'catalyst_21501031').at(-1)?.endTick).toBe(271)
  })

  it('shares identification stacks between dodges and parries', () => {
    const { track, buffs } = createTracker(['21501022', '21501034', '21501035'])
    track.onCast(0, entry, 0)
    const dodge: ActionDef = { ...basic, id: 'example_perfect_dodge', hitCount: 0 }
    for (const [i, action] of [parry, dodge, parry, dodge].entries()) track.onCast(0, action, 10 * (i + 1))
    expect(buffs.find(({ id }) => id === 'catalyst_21501022_bonus')).toMatchObject({
      startTick: 30, effects: { critDmg: 0.144 },
    })
    expect(buffs.find(({ id }) => id === 'catalyst_21501034_bonus')).toMatchObject({
      startTick: 40, effects: { elemDmg: { 燃烧: 0.12 } },
    })
  })

  it('fires comet on the verified timed threshold and grants its team combo', () => {
    const { track, buffs, checkpoints } = createTracker(['21501028', '21501029', '21501030'], '1001')
    track.onCast(0, entry, 0)
    track.advance(59)
    expect(buffs.some(({ id }) => id === 'catalyst_21501028')).toBe(false)
    track.advance(120)
    expect(checkpoints).toEqual([60, 120, 180])
    const comets = buffs.filter(({ id }) => id === 'catalyst_21501028')
    expect(comets.map(({ startTick }) => startTick)).toEqual([60, 120])
    expect(comets[1].effects.elemDmg?.重力).toBeCloseTo(0.12)
    expect(buffs.find(({ id }) => id === 'catalyst_21501030')?.effects.allDmg).toBeCloseTo(0.03)
  })

  it('detonates only the accumulated Stardust when the front character is hit', () => {
    const member = { ...createDefaultMemberBuild(0, '1001'), catalystIds: ['21501028', '21501029', '21501030'] }
    const action = ACTIONS_BY_CHAR.get('1001')!.find((item) => item.skillType === 'ChainSkill' && item.reactorCost > 0)!
    const result = simulateTimeline([member], [{ id: 'entry', slot: 0, actionId: action.id, startTick: 0 }], enemy,
      { ...createDefaultFormulaConfig(), initialReactorEnergy: 100, incomingHitTicks: [35] }, 180)
    expect(result.warnings).toEqual([])
    expect(result.buffSpans.filter(({ id }) => id === 'catalyst_21501028')).toMatchObject([
      { startTick: 35, endTick: 135, summary: '重力伤害 +6% · 10秒' },
    ])
    expect(result.buffSpans.some(({ id }) => id === 'catalyst_21501030')).toBe(false)
  })

  it('settles blood effects after entry, switches into dud state, and cashes out on exit', () => {
    const { track, buffs } = createTracker(['21501023', '21501025', '21501026'])
    track.onCast(0, entry, 0, 5)
    track.advance(14)
    expect(track.getHealthRatio(0, 14)).toBe(1)
    track.advance(105)
    expect(track.getHealthRatio(0, 105)).toBe(0.8)
    expect(track.getHealthRatio(1, 105)).toBe(0.8)
    track.onSwitch(0, 106)
    expect(buffs.find(({ id }) => id === 'catalyst_21501025')).toMatchObject({
      startTick: 106, endTick: 606, effects: { atkPct: 0.06 },
    })
    track.onCast(0, entry, 110)
    track.advance(120)
    expect(track.getHealthRatio(0, 120)).toBe(0.78)
    expect(buffs.filter(({ id }) => id === 'catalyst_21501023').at(-1)?.effects.defPct).toBe(-0.15)
  })
})

describe('1.0.0.17 revelation and outfit settlement', () => {
  it('applies Cinderella’s elemental bonus only to the critical branch', () => {
    const { base } = createTracker([])
    const input = { pipeline: 'normal_direct', attackerLevel: 80, sourceStat: 1000, baseScale: 1,
      element: '燃烧', skillType: 'BasicAttack', stats: { ...base, critRate: 0.5 }, enemy } as const
    const before = calculateHitDamage(input)
    const after = calculateHitDamage({ ...input, criticalElementBonus: 0.24 })
    expect(after.nonCritDamage).toBe(before.nonCritDamage)
    expect(after.critDamage).toBeGreaterThan(before.critDamage)
    expect(after.expectedDamage).toBeGreaterThan(before.expectedDamage)
  })

  it('settles Gratia’s release shield with the outfit and pays the kite energy only once', () => {
    const member = { ...createDefaultMemberBuild(0, '1502'), suitId: '14', revelationId: '72500024' }
    const other = { ...createDefaultMemberBuild(1, '1501'), revelationId: null }
    const steps = [
      { id: 'flowers', slot: 0, actionId: '1502_15021011_BasicAttack', startTick: 0 },
      { id: 'shield', slot: 0, actionId: '1502_15022011_SelfSkill', startTick: 20 },
      { id: 'ultimate', slot: 1, actionId: '1501_15013001_Ultimate', startTick: 50 },
    ]
    const timeline = simulateTimeline([member, other], steps, { ...enemy, initialFullUlt: true }, createDefaultFormulaConfig(), 120)
    expect(timeline.warnings).toEqual([])
    expect(timeline.buffSpans.find(({ id }) => id === 'knight_shield')?.startTick).toBe(30)
    expect(timeline.buffSpans.find(({ id }) => id === 'flowers_shield_1')).toMatchObject({ startTick: 30, targetSlot: 1 })
    expect(timeline.events.find(({ stepId }) => stepId === 'ultimate')?.ultAfter).toBeGreaterThanOrEqual(5)
  })
})
