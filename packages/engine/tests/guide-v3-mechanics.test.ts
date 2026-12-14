import { expect, it } from 'vitest'
import {
  ACTION_MAP, ENEMY_MAP, calculateHitDamage, calculateResonanceHit, clipTimelineToEnemyKill, computeTeamStats,
  createDefaultFormulaConfig, createDefaultMemberBuild, equipGear, getEquippedGear, getHudStateAtTick,
  getActionResonanceGain, getStandardSuitGear, getTeamCatalystPowerLimit, simulateTimeline,
} from '../src'

const enemy = ENEMY_MAP.get('dummy_zero_def')!
const config = createDefaultFormulaConfig()
const firthoBasic = ACTION_MAP.get('1003_10031011_BasicAttack')!

it('uses 14 as the default and clamps saved catalyst power to the slider range', () => {
  expect(getTeamCatalystPowerLimit()).toBe(14)
  expect(getTeamCatalystPowerLimit(0)).toBe(3)
  expect(getTeamCatalystPowerLimit(28)).toBe(14)
  expect(getTeamCatalystPowerLimit(9)).toBe(9)
})

function member(slot: number, characterId: string) {
  return { ...createDefaultMemberBuild(slot, characterId), suitId: null, suitPieceCount: 0, motiveId: null,
    revelationId: null, enableTalents: false }
}

it('applies the distinct status and final-damage rules to the two anomaly pipelines', () => {
  const base = computeTeamStats([member(0, '1003')], enemy).members.get(0)!.stats
  const triggerStats = { ...base, atk: 2000, ampRate: 0, ampMult: 0, finalDmgPct: 0.25, finalDmgFlat: 50,
    ultDmg: 0.75 }
  const input = { element: '辐射', triggerLevel: 80, triggerStats, isStunned: true,
    enemy: { ...enemy, stunVulnerability: 0.5 } } as const
  const instant = calculateResonanceHit(input, 1)
  const periodic = calculateResonanceHit({ ...input, pipeline: 'abnormal_dot' }, 1)
  expect(instant).toMatchObject({ pipeline: 'element_abnormal', stage2Mult: 1.5, stage3FinalMult: 1.25 })
  expect(periodic).toMatchObject({ pipeline: 'abnormal_dot', stage2Mult: 1, stage3FinalMult: 1 })
  expect(periodic.expectedDamage).toBe(1500)
  const direct = calculateHitDamage({ pipeline: 'abnormal_dot', attackerLevel: 80, sourceStat: 2000,
    baseScale: 1, element: '辐射', skillType: 'Ultimate', stats: triggerStats, enemy })
  expect(direct.expectedDamage).toBe(periodic.expectedDamage)
})

it('uses the release main stats and caps the catalog at level 70', () => {
  const gear = getStandardSuitGear('10')
  expect(gear.map(({ level, main }) => [level, main[0].key, main[0].value])).toEqual([
    [70, 'flatHp', 1764], [70, 'flatAtk', 325.5], [70, 'flatHp', 1764], [70, 'flatDef', 248],
  ])
  const saved = { ...member(0, '1003'), suitId: '10', suitPieceCount: 4 }
  expect(getEquippedGear(saved).map(({ level }) => level)).toEqual([70, 70, 70, 70])
})

it('credits hit liquid and the separate skill recovery when Firtho’s talent is disabled', () => {
  const result = simulateTimeline([member(0, '1003')], [
    { id: 'basic', slot: 0, startTick: 0, actionId: firthoBasic.id },
  ], enemy, config, 8)
  const hitTick = result.events[0].directHits![0].tick
  expect(hitTick).toBe(4)
  expect(getHudStateAtTick(result, hitTick - 1)?.slotReactor[0]).toBe(0)
  expect(getHudStateAtTick(result, hitTick)?.slotReactor[0]).toBe(8)
})

it('uses the public resource values and the selected skill level on each detective hit', () => {
  const hero = member(0, '1001')
  const step = { id: 'basic', slot: 0, startTick: 0, actionId: '1001_10011021_BasicAttack' }
  const target = { ...enemy, maxStun: 100_000 }
  const low = simulateTimeline([{ ...hero, skillLevels: { ...hero.skillLevels, basic: 1 } }], [step], target, config)
  const high = simulateTimeline([{ ...hero, skillLevels: { ...hero.skillLevels, basic: 10 } }], [step], target, config)
  expect(low.events[0].resonanceBuildup?.hits.map(({ gain }) => gain)).toEqual([37, 37])
  expect(getActionResonanceGain(high.events[0])).toBe(146)
  expect(high.events[0]).toMatchObject({ reactorAfter: 2.3, ultAfter: 0.9, stunApplied: 36 })
})

it.each([true, false])('applies the pre-hit pursuit bonuses by damage pipeline (timed: %s)', (timed) => {
  const striker = member(0, '1003')
  const target = { ...enemy, maxStun: 5, resonanceThreshold: 10_000, stunDurationSec: 10 }
  const normal = { ...firthoBasic, id: 'guide-pursuit-normal', pipeline: 'normal_direct' as const,
    durationTicks: 4, hitCount: 1, stunGain: 0, cooldownTicks: 0,
    scalesLv1To20: [1], buildupHits: [[200_000, 100, 1]] as Array<[number, number, number]>,
    estimatedDirectHits: undefined, resonanceByHitLevel: undefined, weaponResources: undefined,
    directHitTimings: timed ? [{ tick: 1, scales: [1], stunGain: 10 }] : undefined }
  const critical = { ...normal, id: 'guide-pursuit-critical', stunGain: 10 }
  const followup = { ...normal, id: 'guide-pursuit-followup', pipeline: 'followup_direct' as const }
  const trueDamage = { ...normal, id: 'guide-pursuit-true-damage', pipeline: 'true_damage' as const }
  const actions = [critical, normal, followup, trueDamage]
  for (const action of actions) ACTION_MAP.set(action.id, action)
  try {
    const result = simulateTimeline([striker], actions.map((action, index) =>
      ({ id: action.id, slot: 0, actionId: action.id, startTick: index * 12 })), target, config, 40)
    expect(result.warnings).toEqual([])
    expect(result.events.map(({ isStunnedHit }) => isStunnedHit)).toEqual([false, true, true, true])
    expect(result.events.map(getActionResonanceGain)).toEqual([100, 100, 140, 150])
    expect(result.events[1].breakdown.stage2Mult).toBe(1)
    expect(result.events[2].breakdown.stage2Mult).toBeCloseTo(1.4)
    expect(result.events[3].breakdown.stage2Mult).toBe(1)
    expect(result.snapshots.at(-1)?.enemyVulnerabilityPct).toBe(150)
  } finally {
    for (const action of actions) ACTION_MAP.delete(action.id)
  }
})

it('grants Jack’s three dodge layers without the retired break-damage threshold', () => {
  const hero = member(0, '1003')
  equipGear(hero, getStandardSuitGear('10', 4, 3, 60))
  const steps = [
    { id: 'basic', slot: 0, startTick: 0, actionId: firthoBasic.id },
    { id: 'dodge', slot: 0, startTick: 30, actionId: '1003_perfect_dodge' },
  ]
  const target = { ...enemy, maxStun: 100_000 }
  const result = simulateTimeline([hero], steps, target, config, 90)
  expect(result.warnings).toEqual([])
  const spans = result.buffSpans.filter(({ id }) => id === 'jack_raise')
  expect(spans).toMatchObject([{ startTick: 30, endTick: 80, summary: '3层 · 5秒' }])
})

it('shares one Red Shoes stack group between different casters', () => {
  const team = [member(0, '1501'), member(1, '1004')].map((hero) => ({ ...hero, revelationId: '72500025' }))
  const result = simulateTimeline(team, [
    { id: 'ashley', slot: 0, startTick: 0, actionId: '1501_15013001_Ultimate' },
    { id: 'alf', slot: 1, startTick: 70, actionId: '1004_10044002_Ultimate' },
  ], { ...enemy, maxStun: 100_000, initialFullUlt: true }, config, 520)
  expect(result.warnings).toEqual([])
  const spans = result.buffSpans.filter(({ id }) => id === 'red_shoes_stacks')
  expect(spans.slice(0, 3)).toMatchObject([
    { sourceSlot: 0, summary: '1层 · 全队燃烧伤害+4% · 50秒' },
    { sourceSlot: 0, summary: '2层 · 全队燃烧伤害+8% · 50秒' },
    { sourceSlot: 0, summary: '3层 · 全队燃烧伤害+12% · 50秒' },
  ])
  const otherCaster = spans.findIndex(({ sourceSlot }) => sourceSlot === 1)
  expect(otherCaster).toBeGreaterThanOrEqual(3)
  expect(spans[otherCaster].summary).toBe('3层 · 全队燃烧伤害+12% · 50秒')
  for (let index = 1; index < spans.length; index++) expect(spans[index - 1].endTick).toBe(spans[index].startTick)
  const lastHit = Math.max(...result.events.flatMap(({ directHits }) => directHits?.map(({ tick }) => tick) ?? []))
  expect(spans.at(-1)!.endTick).toBe(lastHit + 500)
})

it('pauses natural stamina recovery after depletion and resumes on a positive refund', () => {
  const debit = { ...firthoBasic, id: 'test-stamina-debit', staminaCost: 100, staminaThreshold: 1 }
  const check = { ...firthoBasic, id: 'test-stamina-gate', staminaThreshold: 25 }
  ACTION_MAP.set(debit.id, debit)
  ACTION_MAP.set(check.id, check)
  try {
    const team = [member(0, '1003')]
    const target = { ...enemy, maxStun: 100_000 }
    const drain = { id: 'drain', slot: 0, startTick: 0, actionId: debit.id }
    const gate = { id: 'threshold', slot: 0, startTick: 45, actionId: check.id }
    const result = simulateTimeline(team, [drain, gate], target, config, 55)
    expect(getHudStateAtTick(result, 19)?.teamStamina).toBe(0)
    expect(getHudStateAtTick(result, 20)?.teamStamina).toBe(0)
    expect(getHudStateAtTick(result, 45)?.teamStamina).toBe(25)
    expect(result.warnings.find(({ stepId }) => stepId === gate.id)?.message).toContain('耐力')
    const refund = { id: 'refund', slot: 0, startTick: 10, actionId: '1003_perfect_dodge' }
    const refunded = simulateTimeline(team, [drain, refund], target, config, 20)
    expect(getHudStateAtTick(refunded, 11)?.teamStamina).toBe(51)
  } finally {
    ACTION_MAP.delete(debit.id)
    ACTION_MAP.delete(check.id)
  }
})

it('refunds 10 stamina at the start of Cordelia’s rush attack', () => {
  const attack = ACTION_MAP.get('1011_10111001_BasicAttack')!
  const drain = { ...attack, id: 'guide-stamina-drain', staminaCost: 100 }
  ACTION_MAP.set(drain.id, drain)
  try {
    const result = simulateTimeline([member(0, '1011')], [
      { id: 'drain', slot: 0, startTick: 0, actionId: drain.id },
      { id: 'rush', slot: 0, startTick: 10, actionId: attack.id },
    ], enemy, config)
    expect(result.warnings).toEqual([])
    expect(getHudStateAtTick(result, 9)?.teamStamina).toBe(0)
    expect(getHudStateAtTick(result, 10)?.teamStamina).toBe(10)
  } finally {
    ACTION_MAP.delete(drain.id)
  }
})

it('tracks shared execution cooldown and subtracts the target’s kill reduction', () => {
  const target = { ...enemy, maxStun: 1, stunDurationSec: 5, executionCooldownSec: 15,
    executionStunReductionSec: 12, executionKillReductionSec: 12 }
  const timeline = simulateTimeline([member(0, '1003')], [
    { id: 'stun', slot: 0, startTick: 0, actionId: firthoBasic.id },
    { id: 'execution', slot: 0, startTick: 10, actionId: '1003_exec_default' },
  ], target, config, 60)
  expect(timeline.warnings).toEqual([])
  expect(getHudStateAtTick(timeline, 10)?.executionReadyTick).toBe(160)
  const killed = clipTimelineToEnemyKill(timeline, timeline.totalDamage)
  const tick = killed.enemyKill!.tick!
  expect(getHudStateAtTick(killed, tick)).toMatchObject({
    enemyDefeated: true, enemyExecutionAvailable: false, executionReadyTick: Math.max(tick, 40),
  })
})

it.each([
  ['1001', '1001_10015101_Execution', [5, 5]],
  ['1004', '1004_10045001_Execution', [3.3334, 3.3334, 3.3334]],
  ['1504', '1504_15045001_Execution', [5, 5]],
] as const)('credits public release execution liquid to %s on hit', (characterId, actionId, gains) => {
  const action = ACTION_MAP.get(actionId)!
  expect(action.directHitTimings?.map(({ reactorGain }) => reactorGain)).toEqual(gains)

  const step = { id: 'execution', slot: 0, startTick: 10, actionId }
  const timeline = simulateTimeline([member(0, characterId), member(1, '1003')], [step], enemy, config, 0, false,
    { startInStun: true })
  const event = timeline.events[0]
  const firstHit = event.directHits![0].tick
  const lastHit = event.directHits!.at(-1)!.tick
  expect(timeline.warnings).toEqual([])
  expect(getHudStateAtTick(timeline, firstHit - 1)?.slotReactor).toEqual([0, 0, 0, 0])
  const after = getHudStateAtTick(timeline, lastHit)!
  expect(after.slotReactor[0]).toBeCloseTo(gains.reduce<number>((sum, gain) => sum + gain, 0), 4)
  expect(after.slotReactor[1]).toBe(0)
  expect(after.slotUlt).toEqual([0, 0, 0, 0])

  const illegal = simulateTimeline([member(0, characterId)], [step], enemy, config)
  expect(illegal.warnings).not.toEqual([])
  expect(illegal.snapshots.at(-1)?.slotReactor[0]).toBe(0)
})

it('shortens the previous execution’s cooldown when another stun starts', () => {
  const target = { ...enemy, maxStun: 1, stunDurationSec: 1, executionCooldownSec: 15,
    executionStunReductionSec: 12 }
  const steps = [
    { id: 'first-stun', slot: 0, startTick: 0, actionId: firthoBasic.id },
    { id: 'first-execution', slot: 0, startTick: 10, actionId: '1003_exec_default' },
    { id: 'second-stun', slot: 0, startTick: 35, actionId: firthoBasic.id },
    { id: 'second-execution', slot: 0, startTick: 43, actionId: '1003_exec_default' },
  ]
  const result = simulateTimeline([member(0, '1003')], steps, target, config, 65)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 39)).toMatchObject({ executionReadyTick: 40, enemyExecutionAvailable: false })
  expect(getHudStateAtTick(result, 40)?.enemyExecutionAvailable).toBe(true)
  expect(getHudStateAtTick(result, 43)?.executionReadyTick).toBe(193)
})
