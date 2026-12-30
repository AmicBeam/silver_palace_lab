import { expect, it } from 'vitest'
import {
  ENEMY_MAP, RESONANCE_SPECS, calculateHitDamage, calculateResonanceBurst, calculateResonanceHit, computeTeamStats,
  createDefaultFormulaConfig, createDefaultMemberBuild, getDamageAtVisualTick, getDefaultEnemy, getFiniteEnemyHp, replayRotation, simulateTimeline,
} from '../src'
import { getResonanceResistanceMultiplier } from '../src/damage'
import { resolveHitSource } from '../src/executionDamage'

const pair = ENEMY_MAP.get('brainstorm_6_upper')!
const single = { ...pair, targetCount: 1 as const }
const team = [{ ...createDefaultMemberBuild(0, '1004'), motiveId: null, revelationId: null, gearIds: [],
  catalystIds: [], constellation: 0, enableTalents: true, skillLevels: { basic: 8, skill: 10, ultimate: 10, chain: 4 } }]
const stats = computeTeamStats(team, single).members.get(0)!.stats
const config = { ...createDefaultFormulaConfig(), captureActionDetails: true, initialReactorEnergy: 100 }
const steps = ['10042011_ChainSkill', '10044001_flash_SelfSkill', '10044001_SelfSkill', '10044002_Ultimate']
  .map((id, i) => ({ id: String(i), slot: 0, startTick: [0, 25, 35, 55][i], actionId: '1004_' + id }))

it('uses the treasury base stats and opening ultimate energy without a stage damage buff', () => {
  const treasury = ENEMY_MAP.get('boss_clam_treasury_74001')!
  expect(treasury).toMatchObject({ level: 110, maxHp: 1091086, baseDef: 200, def: 1300, maxStun: 9000 })
  const target = getDefaultEnemy()
  expect(target).toMatchObject({
    id: 'thought_exp_max_neutral', level: treasury.level, maxHp: treasury.maxHp, baseDef: treasury.baseDef, def: treasury.def,
    maxStun: treasury.maxStun, stunDurationSec: treasury.stunDurationSec, resonanceThreshold: 2000,
    resistances: treasury.resistances, abnormalRes: treasury.abnormalRes, critRes: treasury.critRes,
    envTeamAtkPct: 0, initialFullUlt: true,
  })
  expect(target.envChainDamageBuff).toBeUndefined()
  expect(target.executionStunReductionSec).toBeUndefined()
  expect(target.executionKillReductionSec).toBeUndefined()
  const opening = simulateTimeline(team, [], target, createDefaultFormulaConfig(), 0).snapshots[0]
  expect(opening.slotUlt[0]).toBeGreaterThan(0)
  expect(opening.slotUlt[0]).toBe(opening.slotUltMax[0])
  expect(ENEMY_MAP.get('thought_exp_max')).toMatchObject({
    maxHp: treasury.maxHp, maxStun: treasury.maxStun, envTeamAtkPct: 0.2, initialFullUlt: true,
  })
  expect(ENEMY_MAP.get('standard_boss_80')!.resonanceThreshold).toBe(1500)
})

it.each([
  'thought_exp_max_neutral', 'thought_exp_max', 'brainstorm_6_upper', 'boss_clam_treasury_74001',
  'boss_rex_71001', 'boss_lord_soulless_76001', 'boss_cinderella_9001',
])('loads the released resonance resistance for %s', (id) => {
  const enemy = ENEMY_MAP.get(id)!
  expect(enemy.abnormalRes).toBe(1)
  expect(getResonanceResistanceMultiplier(enemy.abnormalRes)).toBe(0.5)
  expect(getResonanceResistanceMultiplier(enemy.abnormalRes, 0.08)).toBe(0.54)
})

it('counts each rounded hit twice, keeping per-enemy HP scaling and a shared kill clock', () => {
  expect(pair).toMatchObject({
    targetCount: 2, level: 100, maxHp: 375946, def: 1200, maxStun: 2250, resonanceThreshold: 1000,
    envChainDamageBuff: { amount: 1, durationSec: 20 },
  })
  expect(getFiniteEnemyHp(pair)).toBe(pair.maxHp! * 2)
  expect(resolveHitSource('targetMaxHp', stats, pair)).toBe(pair.maxHp)
  const input = { pipeline: 'true_damage', attackerLevel: 60, element: '燃烧', sourceStat: 101,
    skillType: 'Execution', baseScale: 0.5, stats, enemy: pair } as const
  expect(calculateHitDamage(input).expectedDamage).toBe(102)
  const clipped = replayRotation(team, steps, { ...pair, maxHp: 10 }, config, 120, { mode: 'single', stopAtKill: true })
  expect(clipped.totalDamage).toBe(20)
  expect(clipped.enemyKill?.maxHp).toBe(20)
})

it('simulates two synchronous targets without duplicating resource gains or trigger counts', () => {
  const solo = simulateTimeline(team, steps, single, config, 120)
  const both = simulateTimeline(team, steps, pair, config, 120)
  expect(both.warnings).toEqual([])
  expect(both.directDamage).toBe(2 * solo.directDamage)
  expect(both.resonanceCount).toBe(solo.resonanceCount)
  expect(both.resonanceCount).toBeGreaterThan(0)
  expect(both.stunCount).toBe(solo.stunCount)
  expect(both.snapshots.at(-1)?.slotReactor).toEqual(solo.snapshots.at(-1)?.slotReactor)
  expect(both.snapshots.at(-1)?.slotUlt).toEqual(solo.snapshots.at(-1)?.slotUlt)
  expect(both.slotDamage[0]).toBe(both.totalDamage)
  expect(getDamageAtVisualTick(both, Infinity)).toBe(both.totalDamage)
  both.resonances.forEach((event, i) => {
    expect(event.hits.map(h => h.effectiveScale)).toEqual([3.9, 0.9753])
    expect(event.hits[0].damage).toBe(2 * solo.resonances[i].damage)
    expect(event.hits[1].damage).toBeGreaterThan(0)
    expect(event.damage).toBe(event.hits[0].damage + event.hits[1].damage)
  })
})

it.each(['燃烧', '纯化', '辐射', '重力', '凝结', '腐化', '电激'] as const)('applies cross-target effects exactly once for %s', element => {
  const params = { element, triggerStats: stats, triggerLevel: 60, isStunned: false, enemy: single }
  const scales = RESONANCE_SPECS[element].hits.map(([, scale]) => scale)
  if (element === '燃烧') scales.push(0.9753)
  const extra = ['纯化', '辐射', '重力'].includes(element) ? 0.05 : 0
  const expected = scales.reduce((sum, scale) => sum + calculateResonanceHit(params, scale + extra).expectedDamage, 0)
  const burst = calculateResonanceBurst({ ...params, enemy: pair }).breakdown
  expect(burst.expectedDamage).toBe(2 * expected * (element === '电激' ? 5 : 1))
})

it('applies the shotgun passive to the seven automatic pellets, excluding slide contact and ultimate', () => {
  const live = simulateTimeline(team, steps, single, config, 120)
  const before = live.events[0].directHits![0].calculation!.breakdown.generalDmgMult
  for (const index of [1, 2, 3]) {
    const hits = live.events[index].directHits!
    if (index < 3) expect(hits).toHaveLength(8)
    hits.forEach((hit, i) => {
      expect(hit.calculation!.breakdown.generalDmgMult - before).toBeCloseTo(index < 3 && i > 0 ? 0.2 : 0)
    })
  }
})

it('matches the late Lv.60 volley and ultimate digits at the attack inferred from the clip', () => {
  const panel = { ...stats, atk: 1703.28, allDmg: 1, elemDmg: { ...stats.elemDmg, 燃烧: 0.46 },
    critDmg: 0.5, defIgnore: 0, multiplierBonus: 0, skillDmg: 0.20, ultDmg: 0 }
  const input = { pipeline: 'normal_direct', attackerLevel: 60, element: '燃烧', sourceStat: panel.atk,
    skillType: 'Ultimate', baseScale: 0.4134, stats: panel, enemy: single } as const
  expect(calculateHitDamage(input)).toMatchObject({ nonCritDamage: 624, critDamage: 936 })
  expect(calculateHitDamage({ ...input, skillType: 'SelfSkill', baseScale: 0.2109 }).nonCritDamage).toBe(344)
  expect(calculateResonanceHit({ triggerStats: panel, triggerLevel: 60, element: '燃烧', isStunned: false,
    enemy: single }, 3.9).nonCritDamage).toBe(7354)
})

it('retains delayed absorption across the battle clock cutoff', () => {
  const target = { ...pair, resonanceThreshold: 200 }
  const doctor = createDefaultMemberBuild(0, '1003')
  const cast = [{ id: 'q', slot: 0, actionId: '1003_10033001_Ultimate', startTick: 0 }]
  const full = simulateTimeline([doctor], cast, target, config, 120)
  const decay = full.resonances[0]
  expect(decay).toMatchObject({ element: '辐射', targetCount: 2, absorbedPoints: 200 })
  expect(decay.hits).toHaveLength(5)
  expect(decay.hits[0].effectiveScale).toBeCloseTo(0.9463, 4)
  const limited = simulateTimeline([doctor], cast, target, config, decay.hits[1].visualTick)
  expect(limited.resonances[0].hits).toEqual(decay.hits.slice(0, 2))
})
