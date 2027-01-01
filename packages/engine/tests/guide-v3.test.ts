import { expect, it } from 'vitest'
import {
  ACTION_MAP, ACTIONS_BY_CHAR, CHARACTERS, CHARACTER_MAP, ENEMY_MAP, GUIDE_EXPERIMENT_ROOMS, GUIDE_ROSTER,
  RESONANCE_SPECS, calculateHitDamage, computeTeamStats, createDefaultFormulaConfig, createDefaultMemberBuild,
  createZeroElemMap, getAllowedForegroundActionsFromTimeline, getEffectiveDurationTicks, getHudStateAtTick,
  getAmplitudeOutcomes, getReactorPips, getResonanceResistanceMultiplier, simulateTimeline,
} from '../src/index'
import type { TeamMemberBuild } from '../src/types'

const dummy = ENEMY_MAP.get('dummy_zero_def')!

function bare(slot: number, id: string): TeamMemberBuild {
  return { ...createDefaultMemberBuild(slot, id), motiveId: null, suitId: null, suitPieceCount: 0,
    revelationId: null, enableTalents: false }
}

it('reads public base break damage for all 21 characters without adding a flat 30%', () => {
  expect(CHARACTERS).toHaveLength(21)
  for (const character of CHARACTERS) {
    const build = { ...bare(0, character.id), gearIds: [], catalystIds: [], constellation: 0 }
    expect(character.statsLv80.stunDmgBonus, character.name).toBe(0)
    expect(computeTeamStats([build], dummy).members.get(0)!.stats.stunDmgBonus, character.name).toBe(0)
  }
})

it('uses the public boss rows and keeps the carriage center’s ice weakness', () => {
  for (const [id, resonanceThreshold] of [
    ['boss_rex_71001', 1000], ['boss_lord_soulless_76001', 2400],
    ['boss_cinderella_9001', 2400], ['boss_clam_treasury_74001', 2000],
  ] as const) {
    expect(ENEMY_MAP.get(id)).toMatchObject({ parryReactorGain: 10, maxStun: 9000, unstunnedDamageReduction: 0,
      resonanceThreshold, stunDurationSec: 16, executionStunReductionSec: 12, executionKillReductionSec: 12 })
  }
  expect(Object.values(ENEMY_MAP.get('boss_rex_71001')!.resistances)).toEqual(Array(7).fill(0.1))
  expect(Object.values(ENEMY_MAP.get('boss_lord_soulless_76001')!.resistances)).toEqual(Array(7).fill(0.1))
  expect(ENEMY_MAP.get('boss_cinderella_9001')!.resistances).toEqual({ ...createZeroElemMap(), 凝结: -0.20 })
})

it('applies the limited treasury encounter’s chain damage buff to the caster for twenty seconds', () => {
  const enemy = ENEMY_MAP.get('boss_clam_treasury_74001')!
  const team = [bare(0, '1001'), bare(1, '1008')]
  const chain = ACTIONS_BY_CHAR.get('1008')!.find(action => action.skillType === 'ChainSkill')!
  const otherAttack = ACTIONS_BY_CHAR.get('1001')!.find(action => action.shortName === 'A1')!
  const casterAttack = ACTIONS_BY_CHAR.get('1008')!.find(action => action.shortName === 'A1')!
  const steps = [
    { id: 'chain', slot: 1, actionId: chain.id, startTick: 0 },
    { id: 'other', slot: 0, actionId: otherAttack.id, startTick: 30 },
    { id: 'expired', slot: 1, actionId: casterAttack.id, startTick: 200 },
  ]
  const config = { ...createDefaultFormulaConfig(), initialReactorEnergy: 100 }
  const result = simulateTimeline(team, steps, enemy, config, 220)
  expect(result.warnings).toEqual([])
  expect(result.events[0].activeBuffs).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'environment_chain_damage', sourceSlot: 1, endTick: 200 }),
  ]))
  expect(result.events[1].activeBuffs.some(buff => buff.id === 'environment_chain_damage')).toBe(false)
  const withoutAffix = simulateTimeline(team, steps, { ...enemy, envChainDamageBuff: undefined }, config, 220)
  expect(result.events[0].damage).toBeGreaterThan(withoutAffix.events[0].damage)
  expect(result.events[1].damage).toBe(withoutAffix.events[1].damage)
  expect(result.events[2].damage).toBe(withoutAffix.events[2].damage)
})

it('keeps timing estimates separate from the public action packets', () => {
  const ultimate = ACTION_MAP.get('1504_15041005_Ultimate')!
  expect(ultimate).toMatchObject({ hitTimingEstimated: true, durationSource: 'unpacked_clock', timeStopMaskTicks: 10 })
  expect(getEffectiveDurationTicks(ultimate, createDefaultFormulaConfig())).toBe(0)
  const counter = ACTION_MAP.get('1001_10011091_BasicAttack')!
  expect(counter.hitTimingEstimated).toBe(false)
  for (const id of ['1001', '1002', '1504']) expect(ACTION_MAP.has(`${id}_perfect_dodge`)).toBe(false)
})

it('applies public release hit frames and updated Argos break values', () => {
  for (const [id, ticks] of [
    ['1004_10041031_BasicAttack', [3, 8]],
    ['1007_10071141_BasicAttack', [0, 2, 6]],
    ['1010_10102022_BasicAttack', [3, 5, 7]],
    ['1507_15071021_BasicAttack', [2, 4]],
  ] as const) {
    const action = ACTION_MAP.get(id)!
    expect(action.hitTimingEstimated, id).toBe(false)
    expect(action.directHitTimings?.map(hit => hit.tick), id).toEqual(ticks)
  }
  for (const [id, stun] of [
    ['1007_10072101_ChainSkill', 742],
    ['1007_10073001_Ultimate', 560],
    ['1007_10074001_SelfSkill', 334],
    ['1007_10074002_SelfSkill', 62],
    ['1007_10074003_SelfSkill', 400],
  ] as const) {
    expect(ACTION_MAP.get(id)?.stunGain, id).toBe(stun)
  }
})

it('includes every Dark Star and Decay hit without a one-second cutoff', () => {
  expect(RESONANCE_SPECS.重力).toMatchObject({
    durationSec: 1.05,
    hits: [[2, 1.87263], [6, 1.4044725], [11, 1.4044725]],
  })
  expect(RESONANCE_SPECS.辐射).toMatchObject({
    durationSec: 1.4,
    hits: [[4, 0.936315], [7, 0.936315], [9, 0.936315], [12, 0.936315], [14, 0.936315]],
  })
  expect(RESONANCE_SPECS.重力.hits.reduce((sum, [, scale]) => sum + scale, 0)).toBeCloseTo(4.681575, 10)
  expect(RESONANCE_SPECS.辐射.hits.reduce((sum, [, scale]) => sum + scale, 0)).toBeCloseTo(4.681575, 10)
})

it.each([
  ['1001', '重力', [2, 6, 11]],
  ['1003', '辐射', [4, 7, 9, 12, 14]],
] as const)('settles delayed resonance hits for %s on the battle clock', (id, element, offsets) => {
  const original = ACTIONS_BY_CHAR.get(id)!.find(({ skillType }) => skillType === 'BasicAttack')!
  const actionId = `guide-v3-${element}`
  ACTION_MAP.set(actionId, { ...original, id: actionId, durationTicks: 4, resonanceGain: 1000,
    directHitTimings: undefined, estimatedDirectHits: undefined, resonanceByHitLevel: undefined,
    buildupHits: [[0, 1000, 1]], weaponResources: undefined })
  try {
    const result = simulateTimeline([bare(0, id)], [{ id: actionId, slot: 0, actionId, startTick: 0 }], dummy,
      createDefaultFormulaConfig(), 50)
    expect(result.resonances).toHaveLength(1)
    const [resonance] = result.resonances
    expect(resonance.element).toBe(element)
    expect(resonance.hits.map(({ tick }) => tick - resonance.triggerTick)).toEqual(offsets)
    expect(resonance.hits.every(({ damage }) => damage > 0)).toBe(true)
  } finally {
    ACTION_MAP.delete(actionId)
  }
})

it('uses the documented resonance resistance and two-dice amplitude', () => {
  expect(getResonanceResistanceMultiplier(0.50)).toBe(0.75)
  expect(getResonanceResistanceMultiplier(0.50, 0.08)).toBe(0.79)
  const outcomes = getAmplitudeOutcomes(0.8, 1.5)
  expect(outcomes.reduce((sum, [, p]) => sum + p, 0)).toBeCloseTo(1, 10)
  expect(outcomes.reduce((sum, [scale, p]) => sum + scale * p, 0)).toBeCloseTo(2.199910, 6)
  const base = computeTeamStats([bare(0, '1004')], dummy).members.get(0)!.stats
  const hit = calculateHitDamage({
    pipeline: 'element_abnormal', attackerLevel: 80, sourceStat: 2800, baseScale: 3.9, element: '燃烧',
    skillType: 'AbnAttack', enemy: { ...dummy, abnormalRes: 0.5 },
    stats: { ...base, elemDmg: { ...base.elemDmg, 燃烧: 0.30 }, allDmg: 0.45, damageDeepening: 0.15,
      resonancePen: 0.10, ampRate: 0.8, ampMult: 1.5 },
  })
  expect(hit.nonCritDamage).toBe(17582)
  expect(hit.expectedDamage).toBe(38678)
})

it('keeps contribution snapshots for overflow and resolves multiple full gauges at one hit', () => {
  const team = [bare(0, '1004'), bare(1, '1501')]
  const teamStats = computeTeamStats(team, dummy)
  const { members: atk } = teamStats
  atk.get(1)!.stats.elementDamageDeepening = { 燃烧: 0.18 }
  const steps = [600, 600, 1800].map((gain, index) => {
    const slot = index === 1 ? 1 : 0
    const original = ACTIONS_BY_CHAR.get(team[slot].characterId!)!.find(({ skillType }) => skillType === 'BasicAttack')!
    const actionId = `guide-v3-${index}`
    ACTION_MAP.set(actionId, { ...original, id: actionId, durationTicks: 4, resonanceGain: gain,
      directHitTimings: undefined, estimatedDirectHits: undefined, resonanceByHitLevel: undefined,
      buildupHits: [[0, gain, 1]], weaponResources: undefined })
    return { id: actionId, slot, actionId, startTick: index * 20 }
  })
  try {
    const result = simulateTimeline(team, steps, dummy, createDefaultFormulaConfig(), 80, false, { teamStats })
    expect(result.warnings).toEqual([])
    expect(result.resonances.map(({ panel }) => panel.contributors)).toEqual([
      [{ slot: 0, points: 600 }, { slot: 1, points: 400 }],
      [{ slot: 1, points: 200 }, { slot: 0, points: 800 }],
      [{ slot: 0, points: 1000 }],
    ])
    expect(result.resonances[0].panel.attack).toBeCloseTo(atk.get(0)!.stats.atk * 0.6 + atk.get(1)!.stats.atk * 0.4, 3)
    expect(result.resonances[1].panel.attack).toBeCloseTo(atk.get(0)!.stats.atk * 0.8 + atk.get(1)!.stats.atk * 0.2, 3)
    expect(result.resonances[2].panel.attack).toBeCloseTo(atk.get(0)!.stats.atk, 3)
    expect(result.resonances.map(({ panel }) => panel.elemDmgMult)).toEqual([1.072, 1.036, 1])
    expect(atk.get(1)!.stats.elementDamageDeepening?.燃烧).toBe(0.18)
    expect(result.snapshots.at(-1)?.enemyResonance.燃烧).toBe(0)
  } finally {
    for (const { actionId } of steps) ACTION_MAP.delete(actionId)
  }
})

it('shows active target resistance at resonance activation and still reads each later hit separately', () => {
  const team = [{ ...bare(0, '1010'), constellation: 5 }]
  const enemy = { ...dummy, initialFullUlt: true, maxStun: 100_000,
    resonanceThreshold: 100, resistances: { ...createZeroElemMap(), 辐射: 0.10 } }
  const result = simulateTimeline(team, [
    { id: 'debuff', slot: 0, actionId: '1010_10103001_Ultimate', startTick: 0 },
    { id: 'radiation', slot: 0, actionId: '1010_10101011_BasicAttack', startTick: 497 },
  ], enemy, createDefaultFormulaConfig(), 520)
  const debuff = result.buffSpans.find(({ id }) => id === 'target_res_1010')!
  const burst = result.resonances.find(({ stepId }) => stepId === 'radiation')!
  expect(result.warnings).toEqual([])
  expect(burst.triggerTick).toBeLessThan(debuff.endTick)
  expect(burst.panel.resNetMult).toBeCloseTo(1.05)
  expect(burst.hits[0].tick).toBeLessThan(debuff.endTick)
  expect(burst.hits.at(-1)!.tick).toBeGreaterThanOrEqual(debuff.endTick)
  expect(burst.hits[0].damage).toBeGreaterThan(burst.hits.at(-1)!.damage)
})

it('keeps the actor’s damage unchanged when a third element joins the team', () => {
  const team = [bare(0, '1004'), bare(1, '1001')]
  const threeElements = [...team, bare(2, '1502')]
  const attack = ACTIONS_BY_CHAR.get('1004')!.find(({ skillType }) => skillType === 'BasicAttack')!
  const steps = [{ id: 'attack', slot: 0, actionId: attack.id, startTick: 0 }]
  const config = createDefaultFormulaConfig()
  const two = simulateTimeline(team, steps, dummy, config)
  const three = simulateTimeline(threeElements, steps, dummy, config)
  expect(three.distinctElements).toHaveLength(3)
  expect(three.totalDamage).toBe(two.totalDamage)
  expect(three.totalDamage).toBeGreaterThan(0)
})

it('updates active character sheets and requires a full 100-point reactor for an entry attack', () => {
  const team = [bare(0, '1004'), bare(1, '1001'), bare(2, '1502')]
  const snapshot = computeTeamStats(team, dummy)
  expect(CHARACTER_MAP.get('1004')).toMatchObject({ ultMax: 120, nonBreakCoefficient: 1.0108 })
  expect(CHARACTER_MAP.get('1502')?.statsLv80.atk).toBe(426.25)
  expect(snapshot.members.get(0)?.stats.finalDmgPct).toBe(0)
  expect(GUIDE_ROSTER).toHaveLength(21)
  expect(GUIDE_EXPERIMENT_ROOMS).toHaveLength(44)
  expect([34, 34.01, 67, 67.01].map(getReactorPips)).toEqual([1, 2, 2, 3])
  const action = ACTIONS_BY_CHAR.get('1004')!.find(({ skillType }) => skillType === 'ChainSkill')!
  expect(action.reactorCost).toBe(100)
  const switchingTeam = [bare(0, '1001'), bare(1, '1004')]
  const invalid = simulateTimeline(switchingTeam, [{ id: 'entry', slot: 1, actionId: action.id, startTick: 0 }], dummy,
    { ...createDefaultFormulaConfig(), initialReactorEnergy: 99.98 })
  expect(invalid.warnings.some(({ message }) => message.includes('反应釜未满'))).toBe(true)
  expect(invalid.snapshots.at(-1)?.slotReactor[0]).toBe(99.98)
})

it('allows one treasury execution across the full sixteen-second break window', () => {
  const target = { ...ENEMY_MAP.get('boss_clam_treasury_74001')!, maxStun: 1, maxHp: 10_000_000 }
  const team = [bare(0, '1001')]
  const config = createDefaultFormulaConfig()
  const start = { id: 'break', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }
  const early = simulateTimeline(team, [start], target, config, 170)
  const entry = early.snapshots.find(snap => snap.enemyStunned)!
  const lateExecutionTick = entry.enemyStunStartTick + 51
  const windowEnd = entry.enemyStunStartTick + 160
  expect(entry).toMatchObject({ enemyStunEndTick: windowEnd, enemyStunDurationTicks: 160 })
  expect(getHudStateAtTick(early, lateExecutionTick)).toMatchObject({
    enemyStunned: true, enemyExecutionAvailable: true, enemyStunRemainSec: 10.9,
  })
  expect(getHudStateAtTick(early, windowEnd - 1)?.enemyExecutionAvailable).toBe(true)
  expect(getHudStateAtTick(early, windowEnd)).toMatchObject({ enemyStunned: false, enemyExecutionAvailable: false })
  const execution = { id: 'execute', slot: 0, actionId: '1001_10015001_Execution', startTick: lateExecutionTick }
  const options = getAllowedForegroundActionsFromTimeline(team, early, target, config, 0, lateExecutionTick)
  expect(options.find(({ action }) => action.id === execution.actionId)?.allowed).toBe(true)
  const late = simulateTimeline(team, [start, execution], target, config, 170)
  expect(late.warnings).toEqual([])
  expect(getHudStateAtTick(late, lateExecutionTick + 40)).toMatchObject({
    enemyStunned: true, enemyExecutionUsed: true, enemyExecutionAvailable: false,
  })
  const afterWindow = simulateTimeline(team, [start, { ...execution, startTick: windowEnd }], target, config, 200)
  expect(afterWindow.warnings.find(({ stepId }) => stepId === execution.id)?.message).toContain('要求敌人处于晕眩')
})
