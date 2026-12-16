import { describe, expect, it } from 'vitest'
import {
  ACTIONS_BY_CHAR, ENEMY_MAP, RELEASE_ROSTER, computeTeamStats, createDefaultFormulaConfig,
  createDefaultMemberBuild, getCharacterTalentPassive, getCharacterTalentTree, getHudStateAtTick,
  getSkillUpgradeCost, simulateTimeline,
} from '../src'
import type { RotationStep } from '../src'

const enemy = ENEMY_MAP.get('dummy_zero_def')!
const config = createDefaultFormulaConfig()
function actor(slot: number, id: string, passive = true) {
  return {
    ...createDefaultMemberBuild(slot, id), motiveId: null, suitId: null, suitPieceCount: 0,
    revelationId: null, enableTalents: passive, talentNodeIds: [],
  }
}
const step = (slot: number, actionId: string, startTick = 0): RotationStep => ({
  id: `${slot}:${actionId}:${startTick}`, slot, actionId, startTick,
})

describe('public talent trees', () => {
  it('lists four skills, the named passive and twelve attribute nodes for all 21 characters', () => {
    expect(RELEASE_ROSTER).toHaveLength(21)
    for (const { id, skills: fallbackSkills } of RELEASE_ROSTER) {
      const { skills, nodes } = getCharacterTalentTree(id)
      expect(skills.map(({ nodeId }) => nodeId)).toEqual([1, 2, 3, 4])
      expect(fallbackSkills).toBeUndefined()
      expect(nodes).toHaveLength(13)
      expect(nodes[0].passive?.description).toContain('被动')
      expect(nodes.filter(({ key }) => key)).toHaveLength(12)
      expect(getSkillUpgradeCost(id, 4, 10)?.breakStage).toBe(6)
    }
    expect(getCharacterTalentPassive('1014')).toMatchObject({ name: '偷懒时间', teamUltChargeEff: 0.30 })
  })

  it('adds only enabled team preparation to the panel and keeps its sources distinct', () => {
    const team = [actor(0, '1003'), actor(1, '1502'), actor(2, '1001', false)]
    const first = computeTeamStats(team, enemy, { withStatSources: true })
    expect(first.teamTalentUltCharge).toBeCloseTo(0.75)
    expect(first.members.get(2)?.stats.ultChargeEff).toBeCloseTo(1.75)
    expect(first.members.get(2)?.statSources?.ultChargeEff).toEqual(expect.arrayContaining([
      { label: '法索 · 疼痛管理（全队）', value: 0.30 },
      { label: '库拉蒂 · 银之赐（全队）', value: 0.45 },
    ]))
    const second = computeTeamStats([team[0], actor(1, '1502', false), team[2]], enemy)
    expect(second.teamTalentUltCharge).toBeCloseTo(0.30)
    expect(second.members.get(2)?.stats.ultChargeEff).toBeCloseTo(1.30)
  })

  it('uses preparation for the hitter and applies Firtho’s extra reactor at the actual hit', () => {
    const steps = [step(0, '1003_10031011_BasicAttack')]
    const live = simulateTimeline([actor(0, '1003'), actor(1, '1502')], steps, enemy, config, 12)
    const off = simulateTimeline([actor(0, '1003', false), actor(1, '1502', false)], steps, enemy, config, 12)
    const tick = live.events[0].directHits![0].tick
    expect(getHudStateAtTick(live, tick - 1)?.slotReactor[0]).toBe(0)
    expect(getHudStateAtTick(live, tick)?.slotReactor[0]).toBe(12)
    expect(getHudStateAtTick(off, tick)?.slotReactor[0]).toBe(8)
    expect(getHudStateAtTick(live, tick)!.slotUlt[0] / getHudStateAtTick(off, tick)!.slotUlt[0]).toBeCloseTo(1.75)
    expect(getHudStateAtTick(live, 12)?.slotUlt[1]).toBe(getHudStateAtTick(off, 12)?.slotUlt[1])
  })

  it('honors the half-second cooldown on Gratia’s multi-hit normal attack', () => {
    const a1 = step(0, '1502_15021011_BasicAttack')
    const a2 = step(0, '1502_15021021_BasicAttack', 24)
    const live = simulateTimeline([actor(0, '1502')], [a1, a2], enemy, config, 46)
    const off = simulateTimeline([actor(0, '1502', false)], [a1, a2], enemy, config, 46)
    expect(live.warnings).toEqual([])
    const hits = live.events[1].directHits!
    const differences = hits.map(({ tick }) =>
      getHudStateAtTick(live, tick)!.slotReactor[0] - getHudStateAtTick(off, tick)!.slotReactor[0])
    expect(differences[0]).toBeCloseTo(8)
    expect(differences[1]).toBeCloseTo(8)
    expect(differences[2]).toBeCloseTo(12)
  })

  it('applies the offensive starting stats per character and the deepening buff to teammates', () => {
    const team = [actor(0, '1005'), actor(1, '1006'), actor(2, '1004'), actor(3, '1503')]
    const result = computeTeamStats(team, enemy)
    expect(result.members.get(1)?.stats.resonancePen).toBeCloseTo(0.35)
    const withoutPassive = computeTeamStats([actor(1, '1006', false)], enemy)
    expect(withoutPassive.members.get(1)?.stats.breakBoost).toBe(300)
    expect(result.members.get(1)?.stats.breakBoost).toBe(550)
    expect(result.members.get(2)?.stats.resonanceEfficiency).toBeCloseTo(0.4)
    expect(result.members.get(3)?.stats.resonanceEfficiency).toBeCloseTo(0.408)
    const ultimate = ACTIONS_BY_CHAR.get('1005')!.find((action) => action.skillType === 'Ultimate' && action.ultCost > 0)!
    const actions = [step(0, ultimate.id), step(1, '1006_10061011_BasicAttack', 70)]
    const timeline = simulateTimeline(team, actions, { ...enemy, initialFullUlt: true }, config, 120)
    const buff = timeline.buffSpans.find(({ name }) => name === '录制中')
    expect(buff).toMatchObject({ targetSlot: 'team', startTick: 0, endTick: 500 })
    const attack = timeline.events[1]
    expect(attack.breakdown.elemDmgMult).toBeCloseTo(1.08)
  })

  it('refunds reactor when Lorin breaks an enemy, with a 24-second cooldown', () => {
    const actions = [0, 32, 256].map((tick) => step(0, '1006_10061011_BasicAttack', tick))
    const target = { ...enemy, maxStun: 1, stunDurationSec: 0.6, stunRecoverDelaySec: 0 }
    const live = simulateTimeline([actor(0, '1006')], actions, target, config, 280)
    const off = simulateTimeline([actor(0, '1006', false)], actions, target, config, 280)
    expect(live.stunCount).toBe(3)
    const ticks = live.events.map((event) => event.directHits![0].tick)
    const delta = (tick: number) => getHudStateAtTick(live, tick)!.slotReactor[0] - getHudStateAtTick(off, tick)!.slotReactor[0]
    expect(delta(ticks[0] - 1)).toBeCloseTo(0)
    expect(delta(ticks[0])).toBeCloseTo(20)
    expect(delta(ticks[1])).toBeCloseTo(20)
    expect(delta(ticks[2])).toBeCloseTo(40)
  })

  it('tracks non-break damage on selected slots without collecting hit details', () => {
    const team = [actor(0, '1006')]
    const skill = ACTIONS_BY_CHAR.get('1006')!.find(({ skillType, directHitTimings }) =>
      skillType === 'SelfSkill' && (directHitTimings?.length ?? 0) > 1)!
    const target = { ...enemy, maxStun: 1e6 }
    const steps = [step(0, skill.id)]
    const neutral = simulateTimeline(team, steps, target, config, 0, false, { trackNonBreakSlots: new Set([0]) })
    const stunned = simulateTimeline(team, steps, target, config, 0, false, {
      startInStun: true, trackNonBreakSlots: new Set([0]),
    })
    expect(neutral.events[0].breakdown.nonBreakDamage).toBeGreaterThan(0)
    expect(neutral.events[0].directHits![0].calculation).toBeUndefined()
    expect(stunned.events[0].breakdown.nonBreakDamage).toBe(0)
  })

  it('captures the self-buffed panel and an independent damage breakdown for each hit', () => {
    const team = [actor(0, '1006')]
    const skill = ACTIONS_BY_CHAR.get('1006')!.find(({ skillType, directHitTimings }) =>
      skillType === 'SelfSkill' && (directHitTimings?.length ?? 0) > 1)!
    const target = { ...enemy, maxStun: 1e6 }
    const steps = [step(0, skill.id)]
    const plain = simulateTimeline(team, steps, target, config)
    const inspected = simulateTimeline(team, steps, target, { ...config, captureActionDetails: true })
    const event = inspected.events[0]
    const hits = event.directHits!
    const base = computeTeamStats(team, target).members.get(0)!.stats.stunDmgBonus
    const passive = getCharacterTalentPassive('1006')!
    expect(hits.length).toBeGreaterThan(1)
    expect(hits[0].calculation?.stats.stunDmgBonus).toBeCloseTo(base + Number(passive.params[3]) / 100)
    expect(hits[0].calculation?.buffs.some(({ name }) => name === passive.name)).toBe(true)
    expect(hits[0].calculation!.breakdown.nonBreakDamage).toBeGreaterThan(0)
    expect(hits.map(({ calculation }) => calculation?.breakdown.expectedDamage)).toEqual(hits.map(({ damage }) => damage))
    expect(inspected.totalDamage).toBe(plain.totalDamage)
    expect(plain.events[0].directHits![0].calculation).toBeUndefined()
  })
})
