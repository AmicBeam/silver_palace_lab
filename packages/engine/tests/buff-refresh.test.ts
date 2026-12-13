import { expect, it } from 'vitest'
import { ACTION_MAP, ENEMY_MAP, createDefaultFormulaConfig, createDefaultMemberBuild, computeTeamStats, simulateTimeline } from '../src/index'
import { createMotiveBuffTracker } from '../src/motiveBuffs'
import { createReleaseAffixEffects } from '../src/releaseAffixEffects'
import { createReleaseEquipmentEffects } from '../src/releaseEquipmentEffects'
import type { RuntimeBuff } from '../src/timeline'

const basic = ACTION_MAP.get('1501_15011011_BasicAttack')!
const ultimate = ACTION_MAP.get('1501_15013001_Ultimate')!
const skill = { ...basic, skillType: 'SelfSkill', inputKey: 'E' } as const

function track(motiveId: string) {
  const buffs: RuntimeBuff[] = []
  const member = { ...createDefaultMemberBuild(0, '1501'), motiveId, motiveRefinement: 1 }
  const register = (buff: RuntimeBuff) => {
    const previous = buffs.findIndex(({ id, sourceSlot, endTick }) =>
      id === buff.id && sourceSlot === buff.sourceSlot && endTick > buff.startTick)
    if (previous >= 0) buffs[previous] = buff
    else buffs.push(buff)
  }
  const affixes = createReleaseAffixEffects([member], buffs, register)
  const special = createMotiveBuffTracker([member], register, buffs)
  const tracker = {
    onCast(slot: number, action: typeof basic, tick: number) {
      affixes.trigger(slot, tick, 'cast', action)
      special.onCast(slot, action, tick)
    },
    onHit(slot: number, action: typeof basic, tick: number) {
      affixes.trigger(slot, tick, 'hit', action)
    },
  }
  return { tracker, buffs }
}

it('refreshes all Stone stacks on cast, including after an ultimate fills the group', () => {
  const { tracker, buffs } = track('12053001')
  tracker.onCast(0, basic, 0)
  tracker.onCast(0, basic, 30)
  expect(buffs).toMatchObject([{ startTick: 30, endTick: 90, stackCount: 2, effects: { statBonuses: { elemDmg_燃烧: 0.048 } } }])

  tracker.onCast(0, ultimate, 50)
  tracker.onCast(0, basic, 80)
  expect(buffs).toMatchObject([
    { startTick: 80, endTick: 140, stackCount: 10, effects: { statBonuses: { elemDmg_燃烧: 0.24 } } },
    { startTick: 80, endTick: 140, effects: { statBonuses: { critDmg: 0.336 } } },
  ])
  tracker.onCast(0, basic, 140)
  expect(buffs.at(-1)).toMatchObject({ startTick: 140, endTick: 200, stackCount: 1,
    effects: { statBonuses: { elemDmg_燃烧: 0.024 } } })
})

it.each([
  { motiveId: '12055001', hook: 'onCast', action: skill, duration: 500, cap: 2, effects: { elemDmg_燃烧: 0.20 } },
  { motiveId: '12043001', hook: 'onCast', action: skill, duration: 100, cap: 3, effects: { elemDmg_凝结: 0.18 } },
  { motiveId: '12045001', hook: 'onCast', action: skill, duration: 500, cap: 2, effects: { atkPct: 0.06 } },
  { motiveId: '12046001', hook: 'onHit', action: ultimate, duration: 500, cap: 2, effects: { atkPct: 0.06 } },
] as const)('refreshes all layers of motive $motiveId at the cap', ({ motiveId, hook, action, duration, cap, effects }) => {
  const { tracker, buffs } = track(motiveId)
  for (const tick of [0, 30, 60, 90]) tracker[hook](0, action, tick)
  expect(buffs).toMatchObject([{ startTick: 90, endTick: 90 + duration, stackCount: cap, effects: { statBonuses: effects } }])
})

it('refreshes the active skill bonus without adding an attack-category stack', () => {
  const { tracker, buffs } = track('12041001')
  tracker.onCast(0, basic, 0)
  tracker.onCast(0, skill, 50)
  tracker.onCast(0, skill, 100)
  expect(buffs).toMatchObject([{ startTick: 100, endTick: 260, stackCount: 1, effects: { statBonuses: { elemDmg_燃烧: 0.18 } } }])
})

it('shows consecutive Stone stacks on one buff line with a shared expiration', () => {
  const member = { ...createDefaultMemberBuild(0, '1501'), motiveId: '12053001', motiveRefinement: 1 }
  const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, maxStun: 100_000 }
  const steps = [0, 30].map((startTick) => ({ id: String(startTick), startTick, slot: 0, actionId: basic.id }))
  const result = simulateTimeline([member], steps, enemy, createDefaultFormulaConfig(), 110)
  expect(result.warnings).toEqual([])
  const spans = result.buffSpans.filter(({ id }) => id === 'motive_12053001_707101_0')
  expect(spans).toHaveLength(2)
  expect(spans[0].endTick).toBe(spans[1].startTick)
  expect(spans[1].endTick - spans[1].startTick).toBe(60)
  expect(spans[1].summary).toContain('2层 · 燃烧伤害加成+4.8%')
})

it('gives Red Shoes one shared expiration at the three-stack limit', () => {
  const member = { ...createDefaultMemberBuild(0, '1501'), revelationId: '72500025' }
  const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, maxStun: 100_000, initialFullUlt: true }
  const steps = [
    { id: 'quench', startTick: 0, slot: 0, actionId: ultimate.id },
    { id: 'follow-up', startTick: 70, slot: 0, actionId: '1501_15013002_Ultimate' },
  ]
  const result = simulateTimeline([member], steps, enemy, createDefaultFormulaConfig(), 520)
  expect(result.warnings).toEqual([])
  const spans = result.buffSpans.filter(({ id }) => id === 'red_shoes_stacks')
  expect(spans).toHaveLength(3)
  expect(spans[0].endTick).toBe(spans[1].startTick)
  expect(spans[1].endTick).toBe(spans[2].startTick)
  expect(spans[2].endTick - spans[2].startTick).toBeGreaterThanOrEqual(500)
  expect(spans[2].summary).toContain('3层 · 全队燃烧伤害+12%')
})

it('shares Research Notes expiry and only consumes layers on the owner’s purification hit', () => {
  const member = { ...createDefaultMemberBuild(0, '1003'), revelationId: '72500029' }
  const enemy = ENEMY_MAP.get('dummy_zero_def')!
  const computed = computeTeamStats([member], enemy).members.get(0)!
  const event = { build: member, computed, stats: computed.stats, action: { ...skill, isComboStarter: true } }
  for (const [tick, expected] of [[175, true], [181, false]] as const) {
    const buffs: RuntimeBuff[] = []
    const tracker = createReleaseEquipmentEffects([member], buffs, (buff) => {
      const previous = buffs.findIndex(({ id }) => id === buff.id)
      if (previous >= 0) buffs[previous] = buff
      else buffs.push(buff)
    })
    for (const castTick of [0, 40, 80, 120]) tracker.onCast({ ...event, tick: castTick })
    expect(buffs.find(({ id }) => id === 'research_notes')).toMatchObject({ startTick: 80, endTick: 180, stackCount: 3 })
    tracker.onHit({ ...event, tick, action: { ...basic, element: '燃烧' } }, 1)
    expect(buffs.some(({ id }) => id === 'research_attack')).toBe(false)
    tracker.onHit({ ...event, tick, action: { ...basic, element: '纯化' } }, 1)
    expect(buffs.some(({ id }) => id === 'research_attack')).toBe(expected)
    if (expected) expect(buffs.find(({ id }) => id === 'research_attack')?.effects.atkPct).toBeCloseTo(0.12)
  }
})
