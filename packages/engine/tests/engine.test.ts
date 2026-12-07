import { describe, expect, it } from 'vitest'
import plazaReference from '../../../apps/plaza-seeds/burning-video.json'
import coldResonanceReference from '../../../apps/plaza-seeds/cold-resonance-video.json'
import videoReference from './fixtures/burning-video-baseline.json'
import warehouseUltimate from './fixtures/warehouse-ultimate-insertion.json'
import {
  ACTION_MAP,
  ACTIONS_BY_CHAR,
  buildTimelineCardLayout,
  buildVisualTimeline,
  calculationTickFromVisual,
  canAutoScheduleAction,
  clipTimelineToEnemyKill,
  compareRotationResults,
  compareUltimateInsertions,
  CATALYSTS,
  computeTeamCatalystPower,
  GEAR_MAP,
  getEquippedGear,
  CHARACTERS,
  CHARACTER_MAP,
  ENEMY_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  REVELATION_MAP,
  SUITS,
  calculateHitDamage,
  calculateResonanceBurst,
  computeDefenseRatio,
  computeTeamInvestmentCost,
  computeTeamStats,
  compactRotationSteps,
  createDefaultFormulaConfig,
  createDefaultMemberBuild,
  createDefaultTeam,
  createStarterPlayerBox,
  ensureDefaultBoxOwnership,
  equipGear,
  createZeroElemMap,
  evaluateTeamStrategies,
  findRotationImprovements,
  getAllowedForegroundActionsAtTick,
  getActionResonanceGain,
  getChargeDurationTicks,
  getCharacterComboGuides,
  getDefaultEnemy,
  getEffectiveDurationTicks,
  getHudStateAtTick,
  getDamageAtVisualTick,
  getStandardSuitGear,
  moveSelectedStepEarlier,
  normalizeRotationSteps,
  optimizeFromPlayerBox,
  optimizeTeamCatalysts,
  prepareInsertionTick,
  rankLoadoutForSlot,
  replayRotation,
  replenishRotation,
  searchTeamRotations,
  simulateStrategy,
  simulateTimeline,
  summarizeRotation,
  trunc4,
  visualEndTickForBattleDuration,
  visualTickFromCalculation,
} from '../src/index'
import type { EnemyDef, RotationStep, StatMap, StrategySimulationResult, TeamMemberBuild } from '../src/types'
import { addPursuit, estimateActionStunGain, getFirstStunRecoveryEndTick, getHitResonanceGain, getResonanceEfficiencyMultiplier } from '../src/stun'

it('keeps five display ticks for a short Q without overlapping the next skill or claiming a time stop', () => {
  const team = [createDefaultMemberBuild(0, '1007')]
  const config = createDefaultFormulaConfig()
  const q = { id: 'q', slot: 0, actionId: '1007_10073001_Ultimate', startTick: 0, timeBasis: 'display' } as const
  const skill = { id: 'e', slot: 0, actionId: '1007_10074001_SelfSkill', startTick: 4, timeBasis: 'display' } as const
  const rotation = simulateTimeline(team, [q, skill], getDefaultEnemy(), config)
  const layout = buildTimelineCardLayout(rotation.events)
  expect(rotation.timeStopIntervals).toEqual([])
  expect(rotation.events[1].startTick).toBe(4)
  expect(layout.cards.get('q')).toEqual({ start: 0, width: 5 })
  expect(layout.cards.get('e')?.start).toBe(5)
  expect(layout.fromCanvas(5)).toBe(4)
})

it('reserves five display ticks for a lethal charged shot without moving the kill marker', () => {
  const team = [createDefaultMemberBuild(0, '1001')]
  const config = { ...createDefaultFormulaConfig(), initialRotationResources: { '1001': { primary: 100 } } }
  const shot = { id: 'shot', slot: 0, actionId: '1001_10014001_SelfSkill', startTick: 10, timeBasis: 'display' } as const
  const rotation = replayRotation(team, [shot], { ...getDefaultEnemy(), maxHp: 1 }, config, 0,
    { mode: 'single', stopAtKill: true })
  expect(rotation.enemyKill?.tick).toBe(10)
  expect(rotation.events[0].durationTicks).toBe(0)
  expect(rotation.timeStopIntervals).toEqual([])
  const layout = buildTimelineCardLayout(rotation.events)
  expect(layout.cards.get('shot')).toEqual({ start: 10, width: 5 })
  expect(layout.fromCanvas(15)).toBe(10)
})

it('stops on the lethal resonance hit and caps credited damage at the target HP', () => {
  const team = [createDefaultMemberBuild(0, '1008')]
  const config = createDefaultFormulaConfig()
  const enemy = { ...getDefaultEnemy(), resonanceThreshold: 1, maxStun: 100000 }
  const first = { id: 'first', slot: 0, actionId: '1008_10081011_BasicAttack', startTick: 0 }
  const uncapped = simulateTimeline(team, [first], enemy, config, 40)
  const event = uncapped.events[0]
  const firstHit = event.triggeredResonance!.hits![0]
  const hp = event.breakdown.expectedDamage + Math.ceil(firstHit.damage / 2)
  const later = { ...first, id: 'later', startTick: 30 }
  const result = replayRotation(team, [first, later], { ...enemy, maxHp: hp }, config, 40, {
    mode: 'single', stopAtKill: true,
  })
  expect(result.enemyKill).toEqual({ maxHp: hp, tick: firstHit.tick })
  expect(result.totalTicks).toBe(firstHit.tick)
  expect(result.totalDamage).toBe(hp)
  expect(result.events.map(({ stepId }) => stepId)).toEqual(['first'])
  expect(result.resonances).toHaveLength(1)
  expect(result.resonances[0].hits).toEqual([
    expect.objectContaining({ tick: firstHit.tick, damage: Math.ceil(firstHit.damage / 2) }),
  ])
  expect(getDamageAtVisualTick(result, firstHit.tick - 1)).toBe(event.breakdown.expectedDamage)
  expect(getDamageAtVisualTick(result, firstHit.tick)).toBe(hp)
})

it('ends automated and warehouse kill searches at lethal damage', () => {
  const team = [createDefaultMemberBuild(0, '1001')]
  const config = createDefaultFormulaConfig()
  const enemy = { ...getDefaultEnemy(), maxHp: 1 }
  const [rotation] = searchTeamRotations(team, enemy, config, 'kill', true)
  expect(rotation.steps).toHaveLength(1)
  expect(rotation.timeline.enemyKill).toEqual({ maxHp: 1, tick: 0 })
  expect(rotation.timeline.totalDamage).toBe(1)
  expect(rotation.timeline.totalSeconds).toBe(0.1)
  const box = createStarterPlayerBox()
  box.characters = box.characters.filter(({ characterId }) => characterId === '1001')
  box.availableCatalystIds = []
  box.motives = []
  box.revelations = []
  box.availableSuitIds = []
  const [candidate] = optimizeFromPlayerBox({
    box, enemyId: 'thought_exp_max', lockedCharacterIds: ['1001'], bannedCharacterIds: [],
    duration: 'kill', topK: 1, enforceUniqueGear: true, formulaConfig: config,
  }).candidates
  expect(candidate.rotationSettings?.stopAtKill).toBe(true)
  expect(candidate.timeline.enemyKill?.maxHp).toBe(getDefaultEnemy().maxHp)
})

it('replays unplayed warehouse seats with owned substitutes outside the placement shortlist', () => {
  const enemy = { ...getDefaultEnemy(), id: 'idle-replacement-test', maxHp: 1 }
  const formulaConfig = createDefaultFormulaConfig()
  const box = createStarterPlayerBox()
  const characters = ['1001', '1505', '1009', '1502', '1007', '1504', '1503', '1002']
  const lockedCharacterIds = characters.slice(0, 3)
  box.characters = characters.map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 9 }))
  box.motives = []
  box.revelations = []
  box.availableSuitIds = []
  box.availableCatalystIds = []
  ENEMY_MAP.set(enemy.id, enemy)
  try {
    const [candidate] = optimizeFromPlayerBox({
      box, enemyId: enemy.id, lockedCharacterIds, bannedCharacterIds: ['1503'], duration: 'kill',
      topK: 1, enforceUniqueGear: true, formulaConfig,
    }).candidates
    const listed = new Set(candidate.team.flatMap(({ characterId }) => characterId ?? []))
    const options = candidate.idleReplacements ?? []
    expect(options.map(({ member }) => member.characterId).sort()).toEqual(
      ['1502', '1007', '1504'].filter((id) => !listed.has(id)).sort(),
    )
    for (const option of options) {
      expect(candidate.steps.some(({ slot }) => slot === option.member.slot)).toBe(false)
      expect(option.dps).toBe(candidate.timeline.dps)
      expect(option.phaseTransitionActive).toBe(true)
      expect(option.steps ?? candidate.steps).toEqual(candidate.steps)
    }
  } finally {
    ENEMY_MAP.delete(enemy.id)
  }
})

it('excludes enemy-triggered moves from search without removing ordinary combo branches', () => {
  const blocked = ['1505_parry_success', '1505_perfect_dodge', '1505_15051051_ChargeAttack',
    '1505_15056001_Execution', '1006_10066011_Execution']
  for (const id of blocked) expect(canAutoScheduleAction(ACTION_MAP.get(id)!)).toBe(false)
  for (const id of ['1009_10091021_BasicAttack', '1005_10051031_BasicAttack', '1004_10042001_ChargeAttack', '1009_10095001_Execution']) {
    expect(canAutoScheduleAction(ACTION_MAP.get(id)!)).toBe(true)
  }
  const team = ['1505', '1006'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = getDefaultEnemy()
  const formulaConfig = createDefaultFormulaConfig()
  const strategy = simulateStrategy(team, {
    id: 'enemy-attacks', name: '敌方交互', description: '', archetype: 'custom', targetDurationSec: 5,
    rules: blocked.map((actionId, priority) => ({
      id: actionId, priority, enabled: true, phase: 'normal', slot: actionId.startsWith('1505') ? 0 : 1,
      actionId, conditions: [{ type: 'always' }], cancelPolicy: 'finish_action', note: '',
    })),
  }, enemy, formulaConfig)
  expect(strategy.steps).toHaveLength(0)
  const [searched] = searchTeamRotations(team, enemy, formulaConfig, 5, true)
  expect(searched.steps.length).toBeGreaterThan(0)
  expect(searched.steps.every(({ actionId }) => canAutoScheduleAction(ACTION_MAP.get(actionId)!))).toBe(true)
})

it('counts banner gold while excluding the detective, detective constellations, and Mirror Riddle refinements', () => {
  const team = [
    { ...createDefaultMemberBuild(0, '1001'), constellation: 6, motiveId: '12051001', motiveRefinement: 2 },
    { ...createDefaultMemberBuild(1, '1501'), constellation: 1, motiveId: '12053001', motiveRefinement: 3 },
    { ...createDefaultMemberBuild(2, '1502'), constellation: 0, motiveId: '12052002', motiveRefinement: 1 },
  ]
  expect(computeTeamInvestmentCost(team)).toMatchObject({
    goldCost: 6, limitedGold: 5, standardGold: 1, unclassifiedMotiveCount: 1,
  })
})

it('carries actual buff effects across a cycle and opens with the configured resources', () => {
  const team = ['1001', '1003'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = { ...getDefaultEnemy(), initialFullUlt: false, maxStun: 100_000 }
  const config = createDefaultFormulaConfig()
  const steps = [
    { id: 'opening', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 },
    { id: 'buff', slot: 1, actionId: '1003_10032011_SelfSkill', startTick: 60 },
  ]
  const single = replayRotation(team, steps, enemy, config, 200)
  const cycle = replayRotation(team, steps, enemy, config, 200, {
    mode: 'cycle', startResources: { '1001': { ultimate: 17, primary: 23, secondary: 2 } },
  })
  expect(cycle.warnings).toEqual([])
  expect(cycle.snapshots[0]).toMatchObject({ slotUlt: [17, 0, 0, 0], slotResource: [23, 10, 0, 0],
    slotSecondaryResource: [2, 0, 0, 0] })
  expect(cycle.rotationBalance?.carryoverStable).toBe(true)
  expect(cycle.events[0].damage).toBeGreaterThan(single.events[0].damage)
  expect(cycle.buffSpans.find(({ id }) => id === 'firtho_needle_team_atk')?.startTick).toBe(0)
  expect(cycle.events).toHaveLength(2)
})

it('reports a weapon resource deficit and can extend a repeatable round to recover it', () => {
  const team = [createDefaultMemberBuild(0, '1003')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000 }
  const config = createDefaultFormulaConfig()
  const steps = [{ id: 'buff', slot: 0, actionId: '1003_10032011_SelfSkill', startTick: 0 }]
  const settings = { mode: 'repeatable' } as const
  const original = replayRotation(team, steps, enemy, config, 0, settings)
  const recovered = replenishRotation(team, steps, enemy, config, 0, settings)
  expect(original.rotationBalance?.sustainable).toBe(false)
  expect(recovered.timeline.rotationBalance?.sustainable).toBe(true)
  expect(recovered.timeline.totalTicks).toBeGreaterThan(original.totalTicks)
  expect(recovered.timeline.warnings).toEqual([])
  expect(recovered.timeline.rotationBalance?.resources.find(({ resource }) => resource === 'primary')?.end).toBeCloseTo(10, 1)
})

it('accepts a late ultimate when the next round can fund it before casting', () => {
  const team = [createDefaultMemberBuild(0, '1001')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000 }
  const config = createDefaultFormulaConfig()
  const charge = Array.from({ length: 40 }, (_, i) => ({
    id: `charge_${i}`, slot: 0, actionId: '1001_perfect_dodge', startTick: 20 * i,
  }))
  const q = { id: 'q', slot: 0, actionId: '1001_10013001_Ultimate', startTick: 800 }
  const settings = { mode: 'repeatable' } as const
  const result = replayRotation(team, [...charge, q], enemy, config, 0, settings)
  expect(result.rotationBalance).toMatchObject({ sustainable: true, repeatability: { rounds: 2, warnings: [] } })
  expect(result.rotationBalance?.resources).toContainEqual(expect.objectContaining({ resource: 'ultimate', start: 130, end: 0 }))
  expect(replenishRotation(team, [...charge, q], enemy, config, 0, settings).steps).toEqual([...charge, q])

  const short = replayRotation(team, [...charge.slice(0, 10), { ...q, startTick: 200 }], enemy, config, 0, settings)
  expect(short.warnings).toEqual([])
  expect(short.rotationBalance).toMatchObject({ sustainable: false, repeatability: { rounds: 2,
    warnings: [expect.objectContaining({ stepId: 'q', message: expect.stringContaining('绝技能量不足') })] } })
})

it('checks beyond two legal rounds when ammo is gradually depleted', () => {
  const team = [createDefaultMemberBuild(0, '1001')]
  const result = replayRotation(team, [{ id: 'shot', slot: 0, actionId: '1001_10011051_BasicAttack', startTick: 0 }],
    getDefaultEnemy(), createDefaultFormulaConfig(), 0, { mode: 'repeatable' })
  expect(result.rotationBalance).toMatchObject({ sustainable: false, repeatability: { rounds: 7,
    warnings: [expect.objectContaining({ stepId: 'shot', message: expect.stringContaining('子弹不足') })] } })
})

it('uses the replayed warehouse rotation as the floor for further improvements', () => {
  const enemy = getDefaultEnemy()
  const formulaConfig = createDefaultFormulaConfig()
  const box = createStarterPlayerBox()
  box.characters = box.characters.filter(({ characterId }) => characterId === '1001')
  box.motives = []
  box.revelations = []
  box.availableSuitIds = []
  box.availableCatalystIds = []
  const [candidate] = optimizeFromPlayerBox({
    box, enemyId: enemy.id, lockedCharacterIds: ['1001'], bannedCharacterIds: [],
    duration: 'repeatable', topK: 1, enforceUniqueGear: true, formulaConfig,
  }).candidates
  const endTick = visualEndTickForBattleDuration(candidate.steps, formulaConfig, candidate.timeline.totalTicks)
  const request = { team: candidate.team, steps: candidate.steps, enemy, formulaConfig, endTick, objective: 'repeatable' } as const

  const result = findRotationImprovements(request)
  expect(result.current?.timeline.dps).toBe(candidate.timeline.dps)
  expect(result.current?.timeline.totalTicks).toBe(candidate.timeline.totalTicks)
  expect(result.current?.timeline.rotationBalance?.sustainable).toBe(true)

  expect(result.candidates.length).toBeGreaterThan(0)
  for (const alternative of result.candidates) {
    expect(alternative.timeline.rotationBalance?.sustainable).toBe(true)
    expect(alternative.timeline.dps).toBeGreaterThan(candidate.timeline.dps)
  }

  const [winner] = result.candidates
  const recheck = findRotationImprovements({ ...request, steps: winner.steps,
    endTick: visualEndTickForBattleDuration(winner.steps, formulaConfig, winner.timeline.totalTicks) })
  expect(recheck.current?.timeline.dps).toBe(winner.timeline.dps)
  expect(recheck.current?.timeline.rotationBalance?.sustainable).toBe(true)
  expect(recheck.candidates).toHaveLength(0)

  const current = result.current!
  const brokenLoop = { ...current, timeline: { ...current.timeline, dps: current.timeline.dps * 2,
    rotationBalance: { ...current.timeline.rotationBalance!, sustainable: false } } }
  expect(compareRotationResults(brokenLoop, current)).toBeGreaterThan(0)
}, 20_000)

it('inserts a useful ultimate into an already closed warehouse rotation and retains candidates that need charge gear', () => {
  const { enemyId, battleEndTick } = warehouseUltimate
  const team = warehouseUltimate.team as TeamMemberBuild[]
  const enemy = ENEMY_MAP.get(enemyId)!
  const config = createDefaultFormulaConfig()
  // This captured axis predates the continuous hold's switch lock.
  const steps = normalizeRotationSteps(warehouseUltimate.steps as RotationStep[], config)
  const rotationSettings = { mode: 'repeatable' } as const
  const replay = (build: TeamMemberBuild[], axis: RotationStep[], end: number) =>
    replayRotation(build, axis, enemy, config, visualEndTickForBattleDuration(axis, config, end), rotationSettings)
  const before: StrategySimulationResult = {
    steps, timeline: replay(team, steps, battleEndTick), rotationSettings, stunCycleCompleted: true, ruleHits: {},
    strategy: { id: 'warehouse', name: '仓库寻优', description: '', targetDurationSec: battleEndTick / 10, archetype: 'custom', rules: [] },
  }
  const { best } = compareUltimateInsertions(team, before, enemy, config)
  expect(before.timeline.dps).toBe(28_955)
  expect(best.timeline.dps).toBeGreaterThan(before.timeline.dps)
  expect(best.timeline.rotationBalance?.sustainable).toBe(true)
  expect(best.timeline.events.some(({ actionId }) => actionId === '1009_10094001_Ultimate')).toBe(true)
  expect(best.steps.filter(({ id }) => steps.some((step) => step.id === id)).map(({ id }) => id)).toEqual(steps.map(({ id }) => id))

  const { energyLimited } = compareUltimateInsertions(team, best, enemy, config)
  const [cynthia] = energyLimited.get(1) ?? []
  expect(cynthia.timeline.warnings).toHaveLength(0)
  expect(cynthia.timeline.rotationBalance?.sustainable).toBe(false)
  expect(cynthia.timeline.rotationBalance?.repeatability?.warnings[0].message).toContain('绝技能量不足（当前 99.2/100）')
  const chargeTeam = team.map((member) => member.slot === 1 ? { ...member, revelationId: '72205035' } : member)
  const recharged = replay(chargeTeam, cynthia.steps, cynthia.timeline.totalTicks)
  expect(recharged.rotationBalance?.sustainable).toBe(true)
  expect(recharged.dps).toBeGreaterThan(best.timeline.dps)
}, 20_000)

it('locates the real next-round resource blocks in the curated burning rotation', () => {
  const enemy = ENEMY_MAP.get(plazaReference.enemyId)!
  const result = replayRotation(plazaReference.team as TeamMemberBuild[], plazaReference.steps as RotationStep[],
    enemy, createDefaultFormulaConfig(), 0, { mode: 'repeatable' })
  expect(result.warnings).toEqual([])
  expect(result.rotationBalance).toMatchObject({ sustainable: false, repeatability: { rounds: 2 } })
  expect(result.rotationBalance?.repeatability?.warnings).toEqual(expect.arrayContaining([
    expect.objectContaining({ tick: 0, message: expect.stringContaining('玫瑰花瓣不足（0/6）') }),
    expect.objectContaining({ tick: 467, message: expect.stringContaining('侦探 绝技 Q: 绝技能量不足') }),
  ]))
})

it('looks for a repeatable resource round on a pure-damage team, even if it can break the enemy', () => {
  const team = ['1001', '1008', '1003'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = { ...getDefaultEnemy(), maxStun: 50, stunRecoveryPerSec: 0.5, initialFullUlt: false }
  const config = createDefaultFormulaConfig()
  const [result] = searchTeamRotations(team, enemy, config, 'repeatable', true)
  expect(result.rotationSettings).toEqual({ mode: 'repeatable' })
  expect(result.stunCycleCompleted).toBeUndefined()
  expect(result.timeline.stunCount).toBeGreaterThan(0)
  expect(result.timeline.totalSeconds).toBeLessThan(60)
  expect(result.timeline.rotationBalance?.sustainable).toBe(true)
  expect(result.timeline.warnings).toEqual([])
})

it('can prefer a later break when the fast opening cannot restore its resources', () => {
  const team = ['1001', '1501', '1504', '1004'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = ENEMY_MAP.get('boss_cinderella_9001')!
  const config = createDefaultFormulaConfig()
  const [rush] = searchTeamRotations(team, enemy, config, 'repeatable', true, 'damage', { screenOnly: true })
  const [result] = searchTeamRotations(team, enemy, config, 'repeatable', true, 'damage')
  const firstStun = (timeline: typeof result.timeline) => timeline.snapshots.find(({ enemyStunned }) => enemyStunned)!.enemyStunStartTick
  expect(firstStun(rush.timeline)).toBeLessThan(firstStun(result.timeline))
  expect(rush.timeline.rotationBalance?.sustainable).toBe(false)
  expect(result.stunCycleCompleted).toBe(true)
  expect(result.timeline.rotationBalance?.sustainable).toBe(true)
  expect(result.timeline.warnings).toEqual([])
}, 25000)

it('compares a legal execution as part of the whole round even when the ordinary search skips it', () => {
  const team = ['1503', '1502', '1007'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = { ...getDefaultEnemy(), maxHp: 175_000, maxStun: 2100 }
  const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'repeatable', true)
  const executions = result.timeline.events.filter(({ skillType }) => skillType === 'Execution')
  expect(executions).toHaveLength(1)
  expect(executions[0].isStunnedHit).toBe(true)
  expect(result.timeline.warnings).toEqual([])
  expect(result.timeline.dps).toBeGreaterThan(4088)
})

it('can finish a kill during the stun window without forcing execution', () => {
  const team = ['1004', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = { ...getDefaultEnemy(), maxHp: 175_000, maxStun: 800 }
  const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'kill', true)
  expect(result.timeline.enemyKill?.tick).toBe(123)
  expect(result.timeline.stunCount).toBe(1)
  expect(result.timeline.events.some(({ skillType }) => skillType === 'Execution')).toBe(false)
})

it('switches executors when that lets an already scheduled execution close the round', () => {
  const team = ['1004', '1501', '1504', '1001'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = { ...getDefaultEnemy(), maxStun: 4000 }
  const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'repeatable', true)
  const executions = result.timeline.events.filter(({ skillType }) => skillType === 'Execution')
  expect(executions.map(({ characterId }) => characterId)).toEqual(['1001'])
  expect(result.stunCycleCompleted).toBe(true)
  expect(result.timeline.rotationBalance?.sustainable).toBe(true)
  expect(result.timeline.warnings).toEqual([])
}, 20000)

it('tries another member’s entry attack when it can activate a catalyst in the warehouse', () => {
  const lockedCharacterIds = ['1001', '1008']
  const box = createStarterPlayerBox()
  box.characters = lockedCharacterIds.map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 8 }))
  box.motives = []
  box.revelations = []
  box.availableSuitIds = []
  box.availableCatalystIds = []
  const request = {
    box, enemyId: 'thought_exp_max', duration: 10, lockedCharacterIds, bannedCharacterIds: [],
    topK: 1, enforceUniqueGear: true,
    formulaConfig: { ...createDefaultFormulaConfig(), initialReactorEnergy: 200, maxTeamCatalystPower: 8 },
  }
  const [base] = optimizeFromPlayerBox(request).candidates
  expect(base.timeline.events.some(({ characterId, skillType }) => characterId === '1008' && skillType === 'ChainSkill')).toBe(false)
  box.availableCatalystIds = ['21501001', '21501003', '21501005', '21501006']
  const [tuned] = optimizeFromPlayerBox(request).candidates
  expect(tuned.timeline.warnings).toEqual([])
  expect(tuned.timeline.events.some(({ characterId, skillType, activeBuffs }) =>
    characterId === '1008' && skillType === 'ChainSkill' && activeBuffs.some(({ id }) => id.startsWith('catalyst_')),
  )).toBe(true)
  expect(tuned.timeline.dps).toBeGreaterThan(base.timeline.dps)
})

describe('combat action availability', () => {
  it('excludes unpacked hit fragments from every character’s optimizer candidates', () => {
    const config = createDefaultFormulaConfig()
    const enemy = getDefaultEnemy()
    for (const character of CHARACTERS) {
      const team = [createDefaultMemberBuild(0, character.id)]
      const [result] = searchTeamRotations(team, enemy, config, 12, true)
      expect(result.timeline.warnings, character.name).toEqual([])
      expect(result.steps.every(({ actionId }) => !ACTION_MAP.get(actionId)?.combatUnavailableReason), character.name).toBe(true)
      expect(ACTIONS_BY_CHAR.get(character.id)?.some(({ shortName }) => shortName === 'E7'), character.name).toBe(false)
    }
  })

  it('rejects imported E7 actions and preserves the legitimate E resource spend', () => {
    const config = createDefaultFormulaConfig()
    for (const id of ['1007', '1008']) {
      const team = [createDefaultMemberBuild(0, id)]
      const [event] = simulateTimeline(team, [{ id: 'old', slot: 0, actionId: `${id}_${id}4001_BasicAttack`, startTick: 0 }],
        getDefaultEnemy(), config).events
      expect(event.warnings[0]).toContain('E7')
      expect(event.damage).toBe(0)
      const e = ACTION_MAP.get(`${id}_${id}4001_SelfSkill`)
      expect(e?.weaponResources?.some(({ min }) => (min ?? 0) > 0)).toBe(true)
    }
  })

  it('rules out both E7 entries in warehouse loadout and rotation recommendations', () => {
    const box = createStarterPlayerBox()
    const lockedCharacterIds = ['1007', '1008']
    box.characters = lockedCharacterIds.map((characterId) => ({ characterId, level: 80, constellation: 0, skillLevel: 10 }))
    const [candidate] = optimizeFromPlayerBox({
      box, enemyId: 'thought_exp_max', lockedCharacterIds, bannedCharacterIds: [],
      duration: 12, enforceUniqueGear: true, topK: 1, formulaConfig: createDefaultFormulaConfig(),
    }).candidates
    expect(candidate.team.map(({ characterId }) => characterId).sort()).toEqual(lockedCharacterIds)
    expect(candidate.timeline.warnings).toEqual([])
    expect(candidate.timeline.events.every(({ actionId }) => !ACTION_MAP.get(actionId)?.combatUnavailableReason)).toBe(true)
  })
})

it('replays the curated plaza upload with the published length and damage', () => {
  const steps = plazaReference.steps as RotationStep[]
  const config = createDefaultFormulaConfig()
  const end = visualEndTickForBattleDuration(steps, config, Math.round(plazaReference.totalSeconds * 10))
  const replay = simulateTimeline(plazaReference.team as TeamMemberBuild[], steps, ENEMY_MAP.get(plazaReference.enemyId)!, config, end)
  expect(replay.events).toHaveLength(steps.length)
  expect(replay.warnings).toEqual([])
  expect(replay.totalSeconds).toBe(plazaReference.totalSeconds)
  expect(replay.totalDamage).toBe(plazaReference.totalDamage)
  expect(replay.dps).toBe(plazaReference.dps)
})

it('explains the known alternate inputs on both plaza video references', () => {
  const config = createDefaultFormulaConfig()
  for (const reference of [plazaReference, coldResonanceReference]) {
    const team = reference.team as TeamMemberBuild[]
    const steps = reference.steps as RotationStep[]
    const enemy = ENEMY_MAP.get(reference.enemyId)!
    const ticks = new Set(steps.flatMap(({ startTick }) => [0, startTick, startTick + 1]))
    for (const tick of ticks) {
      for (const { slot } of team) {
        const options = getAllowedForegroundActionsAtTick(team, steps, enemy, config, slot, tick)
        expect(options.filter(({ reason }) => reason === '未知解包动作'), `${reference.id} / ${slot} / ${tick}`).toEqual([])
      }
    }
  }
  const enemy = ENEMY_MAP.get(plazaReference.enemyId)!
  const options = getAllowedForegroundActionsAtTick(plazaReference.team as TeamMemberBuild[], [], enemy, config, 3, 0)
  const counter = options.find(({ action }) => action.id === '1504_15042003_SelfSkill')!
  expect(counter).toMatchObject({ allowed: false, reason: '触发完美闪避后短按普攻', action: { skillId: '15042004' } })
  expect(canAutoScheduleAction(counter.action)).toBe(false)
})

it('replays the cold resonance video reference with seven-hit Zero Degree from Bentham', () => {
  const reference = coldResonanceReference
  const team = reference.team as TeamMemberBuild[]
  const steps = reference.steps as RotationStep[]
  const enemy = ENEMY_MAP.get(reference.enemyId)!
  const config = createDefaultFormulaConfig()
  const end = visualEndTickForBattleDuration(steps, config, Math.round(reference.totalSeconds * 10))
  const replay = simulateTimeline(team, steps, enemy, config, end)
  expect(replay.warnings).toEqual([])
  expect(replay.totalDamage).toBe(reference.totalDamage)
  expect(replay.totalSeconds).toBe(reference.totalSeconds)
  expect(replay.events.some((event) => event.actionId === '1008_10082004_6_ChargeAttack')).toBe(true)
  const zeroDegree = replay.resonances.find(({ effectName, hits }) => effectName === '零度' && hits.length === 7)!
  const { hits } = zeroDegree
  expect(hits.map(({ tick }) => tick - hits[0].tick)).toEqual([0, 3, 6, 9, 12, 15, 18])
  expect(hits[0].tick - zeroDegree.triggerTick).toBe(5)
  expect(zeroDegree.damage).toBe(hits.reduce((total, hit) => total + hit.damage, 0))
  expect(zeroDegree.panel.attack).toBeGreaterThan(0)
  const delayedTrigger = replay.resonances.find(({ stepId }) => stepId === 'cold_11')!
  const delayedSource = replay.events.find(({ stepId }) => stepId === delayedTrigger.stepId)!
  expect(delayedTrigger.triggerTick).toBeGreaterThan(delayedSource.startTick)
  expect(getActionResonanceGain(delayedSource)).toBe(1797)
  expect(delayedSource.resonanceBuildup!.before + 1797).toBeGreaterThan(enemy.resonanceThreshold)
  const beforeChargeHits = clipTimelineToEnemyKill(replay, getDamageAtVisualTick(replay, delayedSource.visualStartTick!))
  expect(beforeChargeHits.enemyKill?.tick).toBeLessThan(delayedSource.startTick)
  expect(beforeChargeHits.events.some(({ stepId }) => stepId === 'cold_11')).toBe(false)
  const darkStar = replay.resonances.find(({ stepId, effectName }) => stepId === 'cold_16' && effectName === '暗星')!
  const source = replay.events.find(({ stepId }) => stepId === darkStar.stepId)!
  expect(darkStar.hits).toEqual([expect.objectContaining({ visualTick: darkStar.visualTick, damage: darkStar.damage })])
  expect(darkStar.damage).toBe(source.triggeredResonance?.damage)
  expect(replay.resonances.reduce((total, resonance) => total + resonance.damage, 0)).toBe(replay.resonanceDamage)
  const cut = simulateTimeline(team, steps.slice(0, 8), enemy, config)
  expect(cut.events.at(-1)?.triggeredResonance?.hits?.length).toBeLessThan(7)
  expect(cut.resonanceDamage).toBe(cut.events.at(-1)?.triggeredResonance?.hits?.reduce((total, hit) => total + hit.damage, 0))
})

it('discharges Superconduct on subsequent attack timings and parries within its window', () => {
  const team = [createDefaultMemberBuild(0, '1006'), createDefaultMemberBuild(1, '1004')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100000, resonanceThreshold: 30 }
  const config = createDefaultFormulaConfig()
  const trigger = { id: 'trigger', slot: 0, actionId: '1006_10061011_BasicAttack', startTick: 0 }
  const laterHit = { id: 'attack', slot: 1, actionId: '1004_10041011_BasicAttack', startTick: 10 }
  const parry = (startTick: number) => ({ id: `parry-${startTick}`, slot: 1, actionId: '1004_parry_success', startTick })
  const replay = (steps: RotationStep[], end = 70) =>
    simulateTimeline(team, [trigger, ...steps], enemy, config, end).events[0].triggeredResonance
  expect(replay([])).toMatchObject({ effectName: '超导', damage: 0, hits: [] })
  const partial = replay([laterHit, parry(20), parry(50)])!
  expect(partial.hits?.map(({ tick }) => tick)).toEqual([11, 21])
  expect(partial.damage).toBe(partial.hits![0].damage * 2)
  expect(partial.damage).toBeGreaterThan(0)
  expect(replay([laterHit, ...[20, 24, 28, 32, 36, 40].map(parry)])?.hits?.map(({ tick }) => tick))
    .toEqual([11, 21, 25, 29, 33])
})

describe('visual timeline timing', () => {
  const config = createDefaultFormulaConfig()
  const rosyQ = (startTick: number): RotationStep => ({
    id: 'q', startTick, slot: 3, actionId: '1504_15041005_Ultimate', timeBasis: 'display',
  })
  const alf = (id: string, startTick: number, durationTicksOverride: number): RotationStep => ({
    id, startTick, durationTicksOverride, slot: 2, actionId: '1004_10042001_full_ChargeAttack', timeBasis: 'display',
  })

  it('creates a clock mask only when a different action is covered', () => {
    const standalone = buildVisualTimeline([rosyQ(20)], config)
    expect(standalone.intervals).toEqual([])
    expect(standalone.spans.get('q')?.endTick).toBe(20)
    const covered = buildVisualTimeline([alf('charge', 0, 72), rosyQ(20)], config)
    expect(covered.intervals[0].endTick).toBe(60)
    expect(calculationTickFromVisual(72, covered.intervals)).toBe(32)
    expect(visualTickFromCalculation(20, covered.intervals, 'before')).toBe(20)
    expect(visualTickFromCalculation(20, covered.intervals)).toBe(60)
    const following = buildVisualTimeline([alf('charge', 0, 72), rosyQ(20), alf('next', 33, 5)], config)
    expect(following.intervals[0].endTick).toBe(33)
  })

  it('uses the unpacked countdown for both detectives even when hitstop is enabled', () => {
    const male = ACTION_MAP.get('1002_10023001_Ultimate')!
    const female = ACTION_MAP.get('1001_10013001_Ultimate')!
    const withHitstop = { ...config, includeHitstopInDuration: true }
    expect(getEffectiveDurationTicks(female, withHitstop)).toBe(7)
    expect(getEffectiveDurationTicks(male, withHitstop)).toBe(9)
    expect(female.timeStopMaskTicks).toBe(43)
    expect(male.timeStopMaskTicks).toBe(38)
  })

  it('moves the selection to a legal overlap and shifts the suffix once', () => {
    const prefix: RotationStep = { id: 'enhanced', slot: 3, startTick: 0, actionId: '1504_15044002_SelfSkill', timeBasis: 'display' }
    const selected = alf('selected', 42, 23)
    const steps = [prefix, selected, rosyQ(80), alf('last', 100, 23)]
    const moved = moveSelectedStepEarlier(steps, config, selected.id)!
    expect(moved.steps.map(({ startTick }) => startTick)).toEqual([0, 24, 62, 82])
    expect(moveSelectedStepEarlier(moved.steps, config, selected.id)).toBeNull()
    expect(moveSelectedStepEarlier(steps, config, null)).toBeNull()
  })

  it('recomputes coverage when a selected Q moves into a lingering action', () => {
    const steps = [alf('first', 0, 25), rosyQ(40), alf('next', 41, 23), alf('last', 75, 23)]
    expect(buildVisualTimeline(steps, config).intervals).toEqual([])
    const moved = moveSelectedStepEarlier(steps, config, 'q')!
    const [mask] = buildVisualTimeline(moved.steps, config).intervals
    expect(mask.endTick).toBe(25)
    expect(moved.steps[2].startTick).toBe(26)
    expect(moved.steps[3].startTick - moved.steps[2].startTick).toBe(34)
  })

  it('keeps a later same-slot Q after its charged shot when tightening a teammate action', () => {
    const steps: RotationStep[] = [
      { id: 'charge', slot: 0, actionId: '1001_10014001_SelfSkill', startTick: 0, timeBasis: 'display' },
      { id: 'assist', slot: 3, actionId: '1504_15042101_ChainSkill', startTick: 16, timeBasis: 'display' },
      { id: 'q', slot: 0, actionId: '1001_10013001_Ultimate', startTick: 29, timeBasis: 'display' },
      { id: 'next', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 48, timeBasis: 'display' },
    ]
    const moved = moveSelectedStepEarlier(steps, config, 'assist')!
    const timeline = buildVisualTimeline(moved.steps, config)
    expect(moved.steps.map(({ startTick }) => startTick)).toEqual([0, 7, 24, 43])
    expect(moved.endShift).toBe(-5)
    expect(timeline.spans.get('assist')!.step.startTick).toBeLessThan(timeline.spans.get('charge')!.endTick)
    expect(timeline.spans.get('q')!.step.startTick).toBe(timeline.spans.get('charge')!.endTick)
    expect(timeline.intervals).toEqual([])
  })
})

describe('verified skill hits and state', () => {
  it('uses twenty Ashley shots and one finisher, plus the separate four-hit quench skill', () => {
    const burst = ACTION_MAP.get('1501_15014002_SelfSkill')!
    expect(burst.hitCount).toBe(21)
    expect(burst.sourceIds.slice(0, 20)).toEqual(Array(20).fill('1501400101'))
    expect(burst.sourceIds.at(-1)).toBe('1501400201')
    expect(burst.scalesLv1To20[0]).toBeCloseTo(2.2551, 4)
    expect(burst.scalesLv1To20[9]).toBeCloseTo(4.5079, 4)
    expect(ACTION_MAP.get('1501_15014201_SelfSkill')).toMatchObject({ hitCount: 4, ashleyMode: 'flare' })
    expect(ACTION_MAP.get('1501_15014202_BasicAttack')).toMatchObject({ hitCount: 9, requiredPrevSkillIds: ['15014201'] })
  })

  it('counts Alf’s rounds at release and only scales the gunfire portion', () => {
    const team = [createDefaultMemberBuild(0, '1004')]
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()
    const charged = ACTION_MAP.get('1004_10042001_full_ChargeAttack')!
    const shot = { id: 'charge', slot: 0, actionId: charged.id, startTick: 50 }
    const firstAttack = '1004_10041031_BasicAttack'
    const run = (spent: number) => simulateTimeline(team, [
      ...Array.from({ length: spent }, (_, n) => ({ id: `a${n}`, slot: 0, actionId: firstAttack, startTick: n * 6 })), shot,
    ], enemy, config).events.at(-1)!
    expect(run(0).ammoSpent).toBe(6)
    expect(run(3).ammoSpent).toBe(4)
    expect(run(6).ammoSpent).toBe(1)
    const noAmmo = simulateTimeline(team, [
      { ...shot, id: 'drain', startTick: 0 }, { ...shot, startTick: 24 },
    ], enemy, config)
    expect(noAmmo.events[1]).toMatchObject({ ammoSpent: 0, actionId: '1004_10042001_empty_ChargeAttack', warnings: [] })
    expect(getHudStateAtTick(noAmmo, 34)?.slotResource[0]).toBeCloseTo(3.48)
    const character = team[0]
    const level = charged.skillType === 'SelfSkill' ? character.skillLevels.skill : character.skillLevels.basic
    const base = charged.scalesLv1To20[level - 1]
    const pelletScale = charged.ammoDamage!.shotScalesLv1To20[level - 1]
    expect(run(3).breakdown.effectiveScale).toBeCloseTo(base + pelletScale * 0.4 * 4, 3)
  })

  it('excludes the unverified outlier in Firtho’s tap skill charge and preserves the hold skill share', () => {
    const team = ['1003', '1001', '1004', '1505'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const enemy = { ...getDefaultEnemy(), initialFullUlt: false }
    const config = createDefaultFormulaConfig()
    const tap = { id: 'tap', slot: 0, actionId: '1003_10032010_SelfSkill', startTick: 0 }
    const tapped = simulateTimeline(team, [tap], enemy, config)
    expect(tapped.events[0].damage).toBeGreaterThan(0)
    expect(getHudStateAtTick(tapped, 1)?.slotUlt).toEqual([0, 0, 0, 0])
    const held = simulateTimeline(team, [{ ...tap, actionId: '1003_10032011_SelfSkill' }], enemy, config)
    expect(getHudStateAtTick(held, 1)?.slotUlt[1]).toBe(6.8)
  })

  it('allows Ashley’s full-heat heavy in either form and freezes Quench with the second constellation', () => {
    const team = [{ ...createDefaultMemberBuild(0, '1501'), constellation: 3 }]
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true }
    const config = createDefaultFormulaConfig()
    const heavy = { id: 'heavy', slot: 0, actionId: '1501_15014102_ChargeAttack', startTick: 3 }
    const open = { id: 'quench', slot: 0, actionId: '1501_15013001_Ultimate', startTick: 0 }
    expect(simulateTimeline(team, [heavy], enemy, config).warnings).toEqual([])
    const burst = simulateTimeline(team, [open, heavy], enemy, config)
    expect(burst.warnings).toEqual([])
    expect(burst.events[1].ashleyQuenchEndTick).toBe(123 + burst.events[1].durationTicks)
    expect(getHudStateAtTick(burst, 5)?.slotResource[0]).toBe(12)
    expect(getHudStateAtTick(burst, 5)?.slotSecondaryResource[0]).toBe(0)
    expect(simulateTimeline([{ ...team[0], constellation: 0 }], [heavy], enemy, config).events[0].weaponResourceBlocked).toBe(true)
  })

  it('enforces Lisa’s pressure gates and consumes pressure in stages', () => {
    const team = [createDefaultMemberBuild(0, '1009')]
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()
    const first = { id: 'charge1', slot: 0, actionId: '1009_10092002_level1_ChargeAttack', startTick: 0 }
    const heavy = { ...first, id: 'heavy', actionId: '1009_10092001_ChargeAttack' }
    const lowPressure = { ...config, initialRotationResources: { '1009': { primary: 29 } } }
    expect(ACTION_MAP.get(heavy.actionId)).toMatchObject({ name: '低压重击', shortName: '低压重击', chargeTicks: 5 })
    for (const [settings, allowed, blocked] of [[lowPressure, heavy, first], [config, first, heavy]] as const) {
      const options = getAllowedForegroundActionsAtTick(team, [], enemy, settings, 0, 0)
      expect(options.find(({ action }) => action.id === allowed.actionId)?.allowed).toBe(true)
      expect(options.find(({ action }) => action.id === blocked.actionId)?.allowed).toBe(false)
    }
    const normal = simulateTimeline(team, [heavy], enemy, lowPressure)
    expect(normal.warnings).toEqual([])
    expect(getHudStateAtTick(normal, 3)?.slotResource[0]).toBe(34)
    const second = { ...first, id: 'charge2', actionId: '1009_10092002_level2_ChargeAttack' }
    const levelOne = simulateTimeline(team, [first], enemy, config)
    expect(levelOne.warnings).toEqual([])
    expect(getHudStateAtTick(levelOne, 1)?.slotResource[0]).toBe(0)
    expect(simulateTimeline(team, [second], enemy, config).events[0].weaponResourceBlocked).toBe(true)
    const pump = { id: 'pump', slot: 0, actionId: '1009_10093011_SelfSkill', startTick: 0 }
    const levelTwo = simulateTimeline(team, [pump, { ...second, startTick: 30 }], enemy, config)
    expect(levelTwo.warnings).toEqual([])
    expect(getHudStateAtTick(levelTwo, 31)?.slotResource[0]).toBe(45)
    expect(getHudStateAtTick(levelTwo, 42)?.slotResource[0]).toBe(15)
    expect(ACTION_MAP.get('1009_10092002_level3_ChargeAttack')?.hitCount).toBe(10)
  })

  it('switches out of Lisa’s two-hit E only inside its continuation window', () => {
    const config = { ...createDefaultFormulaConfig(), includeHitstopInDuration: true }
    const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
    const pump: RotationStep = { id: 'pump', slot: 0, actionId: '1009_10093011_SelfSkill', startTick: 0, timeBasis: 'display' }
    const swap: RotationStep = { id: 'swap', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 35, timeBasis: 'display' }
    const action = ACTION_MAP.get(pump.actionId)!
    expect(action.coaxialWindows).toEqual([[24, 27]])
    expect(action.buildupHitTicks).toEqual([13, 19])
    const end = getEffectiveDurationTicks(action, config)
    for (const timeBasis of ['display', undefined] as const) {
      const prior = [{ ...pump, timeBasis }]
      expect(prepareInsertionTick(prior, config, 1, 19)).toBe(24)
      expect(prepareInsertionTick(prior, config, 1, 26)).toBe(26)
      expect(prepareInsertionTick(prior, config, 1, 27)).toBe(end)
      expect(prepareInsertionTick(prior, config, 0, 24)).toBe(end)
    }
    expect(normalizeRotationSteps([pump, { ...swap, startTick: 27 }], config, [swap.id])[1].startTick).toBe(end)
    const move = moveSelectedStepEarlier([pump, swap], config, swap.id)!
    expect(move.steps.map(({ startTick }) => startTick)).toEqual([0, 24])
    const simulation = simulateTimeline(team, move.steps, getDefaultEnemy(), config)
    expect(simulation.warnings).toEqual([])
    expect([12, 13, 18, 19].map((tick) => getHudStateAtTick(simulation, tick)?.slotResource[0]))
      .toEqual([30, 60, 60, 75])
    const shortSwap = { ...swap, startTick: 24, durationTicksOverride: 2 }
    expect(prepareInsertionTick([pump, shortSwap], config, 2, 27)).toBe(27)
  })

  it('settles direct damage at each hit, including across stun, buffs, and time-stop', () => {
    const config = createDefaultFormulaConfig()
    const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 100_000 }
    const lisa = createDefaultMemberBuild(0, '1009')
    const pump: RotationStep = { id: 'pump', slot: 0, actionId: '1009_10093011_SelfSkill', startTick: 0, timeBasis: 'display' }
    const baseline = simulateTimeline([lisa], [pump], enemy, config)
    const [first, second] = baseline.events[0].directHits!
    expect([first.tick, second.tick]).toEqual([13, 19])
    expect(getDamageAtVisualTick(baseline, 12)).toBe(0)
    expect(getDamageAtVisualTick(baseline, 18)).toBe(first.damage)
    expect(baseline.directDamage).toBe(first.damage + second.damage)
    const clipped = clipTimelineToEnemyKill(baseline, first.damage + 1)
    expect(clipped.enemyKill?.tick).toBe(19)
    expect(clipped.events[0].directHits?.map(({ damage }) => damage)).toEqual([first.damage, 1])

    const ally = createDefaultMemberBuild(1, '1505')
    const withBuff = simulateTimeline([lisa, ally], [pump, {
      id: 'sweetness', slot: 1, actionId: '1505_15054001_full_SelfSkill', startTick: 1,
      durationTicksOverride: 15, timeBasis: 'display',
    }], enemy, config)
    expect(withBuff.events[0].directHits?.[0].damage).toBe(first.damage)
    expect(withBuff.events[0].directHits?.[1].damage).toBeGreaterThan(second.damage)

    const detective = createDefaultMemberBuild(1, '1001')
    const stunned = simulateTimeline([lisa, detective], [pump, {
      id: 'break', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 14,
      durationTicksOverride: 2, timeBasis: 'display',
    }], { ...enemy, maxStun: baseline.events[0].stunApplied + 1 }, config)
    expect(stunned.events[0].directHits?.map(({ isStunned }) => isStunned)).toEqual([false, true])
    expect(summarizeRotation([lisa, detective], stunned).members[0].stunWindowDamage).toBe(stunned.events[0].directHits?.[1].damage)

    const rosy = createDefaultMemberBuild(1, '1504')
    const masked = simulateTimeline([lisa, rosy], [pump, {
      id: 'mask', slot: 1, actionId: '1504_15041005_Ultimate', startTick: 14, timeBasis: 'display',
    }], enemy, config)
    expect(masked.events[0].directHits?.map(({ visualTick, tick }) => [visualTick, tick])).toEqual([[13, 13], [19, 14]])

    rosy.motiveId = '12055001'
    const afterCast = simulateTimeline([rosy], [{
      id: 'rosy-e', slot: 1, actionId: '1504_15042002_ChargeAttack', startTick: 0,
    }], enemy, config)
    const lastHit = afterCast.events[0].directHits!.at(-1)!
    expect(afterCast.events[0].activeBuffs.some(({ sourceName }) => sourceName === '血洗礼之谜')).toBe(false)
    expect(afterCast.buffSpans.find(({ sourceName }) => sourceName === '血洗礼之谜')?.startTick).toBe(lastHit.tick)
  })

  it('requires a Lisa basic combo for quick charge and holds the foreground through the finisher', () => {
    const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()
    const a1 = { id: 'a1', slot: 0, actionId: '1009_10091011_BasicAttack', startTick: 0, timeBasis: 'display' } as const
    const a2 = { ...a1, id: 'a2', actionId: '1009_10091021_BasicAttack',
      startTick: getEffectiveDurationTicks(ACTION_MAP.get(a1.actionId)!, config) }
    const quick = { ...a1, id: 'quick', actionId: '1009_10092003_level2_ChargeAttack',
      startTick: a2.startTick + getEffectiveDurationTicks(ACTION_MAP.get(a2.actionId)!, config) }
    expect(simulateTimeline(team, [{ ...quick, startTick: 0 }], enemy, config).warnings[0]?.message).toContain('前置动作')
    const options = getAllowedForegroundActionsAtTick(team, [a1, a2], enemy, config, 0, quick.startTick)
    expect(options.find(({ action }) => action.id === quick.actionId)).toMatchObject({ allowed: true, isComboFollowUp: true })
    expect(options.find(({ action }) => action.id === '1009_10092003_level3_ChargeAttack')).toMatchObject({ allowed: false })
    const rotation = simulateTimeline(team, [a1, a2, quick], enemy, config)
    expect(rotation.warnings).toHaveLength(0)
    expect(rotation.events.at(-1)).toMatchObject({ actionId: quick.actionId, visualEndTick: quick.startTick + 27 })
    expect(getHudStateAtTick(rotation, quick.startTick + 1)?.slotResource[0]).toBe(15)

    const next = { ...a1, id: 'swap', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: quick.startTick + 17 }
    const axis = [a1, a2, quick, next]
    expect(prepareInsertionTick([a1, a2, quick], config, 1, next.startTick)).toBe(quick.startTick + 27)
    expect(simulateTimeline(team, axis, enemy, config).warnings[0]?.message).toContain('仍在持续蓄力或收招')
    expect(simulateTimeline(team, normalizeRotationSteps(axis, config), enemy, config).warnings).toHaveLength(0)

    const pump = { ...a1, id: 'pump', actionId: '1009_10093011_SelfSkill' }
    const normal = { ...quick, actionId: '1009_10092002_level2_ChargeAttack', startTick: 30 }
    const oldOverlap = { ...next, startTick: 37 }
    expect(ACTION_MAP.get(normal.actionId)?.shortName).toBe('蓄力1→2')
    expect(ACTION_MAP.get(normal.actionId)?.chargeStages).toEqual([{ level: 1, startTick: 0 }, { level: 2, startTick: 11 }])
    expect(prepareInsertionTick([pump, normal], config, 1, oldOverlap.startTick)).toBe(72)
    expect(simulateTimeline(team, [pump, normal, oldOverlap], enemy, config).warnings[0]?.message).toContain('仍在持续蓄力或收招')
  })

  it('gates Rex’s staff E by its predecessor and routes full electric energy to the nunchaku', () => {
    const team = [createDefaultMemberBuild(0, '1503')]
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()
    const weak = { id: 'twin', slot: 0, actionId: '1503_15034011_SelfSkill', startTick: 0 }
    const staff = { id: 'staff', slot: 0, actionId: '1503_15034021_SelfSkill', startTick: 12 }
    const nunchaku = { id: 'electric', slot: 0, actionId: '1503_15034031_SelfSkill', startTick: 24 }
    expect(simulateTimeline(team, [staff], enemy, config).warnings[0].message).toContain('前置动作')
    const result = simulateTimeline(team, [weak, staff, nunchaku], enemy, config)
    expect(result.events[0].warnings).toEqual([])
    expect(result.events[1].warnings).toEqual([])
    expect(result.events[2].warnings[0]).toContain('电能不足')
    expect(getHudStateAtTick(result, 13)?.slotSecondaryResource[0]).toBe(40)
  })
})

it('replays fixed steps when recommending catalysts and respects the team power limit', () => {
  const team = videoReference.team as TeamMemberBuild[]
  const steps = videoReference.steps as RotationStep[]
  const enemy = ENEMY_MAP.get(videoReference.enemyId)!
  const formulaConfig = createDefaultFormulaConfig()
  const endTick = visualEndTickForBattleDuration(steps, formulaConfig, Math.round(videoReference.totalSeconds * 10))
  const serialized = JSON.stringify({ team, steps })
  const result = optimizeTeamCatalysts({ team, steps, enemy, formulaConfig, endTick })
  const equipped = team.map((member, i) => ({ ...member, catalystIds: result.idsByMember[i] }))
  expect(JSON.stringify({ team, steps })).toBe(serialized)
  expect(computeTeamCatalystPower(equipped)).toBe(result.power)
  expect(result.power).toBeGreaterThan(0)
  expect(result.power).toBeLessThanOrEqual(14)
  expect(result.dps).toBeGreaterThan(videoReference.dps)
  expect(result.warnings).toBe(0)
  const replay = simulateTimeline(equipped, steps, enemy, formulaConfig, endTick)
  expect(replay.dps).toBe(result.dps)
  expect(replay.events.map(({ stepId, visualStartTick }) => [stepId, visualStartTick]))
    .toEqual(steps.map(({ id, startTick }) => [id, startTick]))
}, 15000)

function makeBaseStats(overrides: Partial<StatMap> = {}): StatMap {
  return {
    hp: 5000,
    atk: 1000,
    def: 500,
    baseHp: 5000,
    baseAtk: 1000,
    baseDef: 500,
    hpPct: 0,
    atkPct: 0,
    defPct: 0,
    flatHp: 0,
    flatAtk: 0,
    flatDef: 0,
    critRate: 0.05,
    critDmg: 0.5,
    ampRate: 0.05,
    ampMult: 0.5,
    stunDmgBonus: 0.3,
    ultChargeEff: 1.0,
    breakBoost: 100,
    allDmg: 0,
    basicDmg: 0,
    chargeDmg: 0,
    skillDmg: 0,
    ultDmg: 0,
    chainDmg: 0,
    execDmg: 0,
    assistantDmg: 0,
    multiplierBonus: 0,
    finalDmgPct: 0,
    finalDmgFlat: 0,
    defIgnore: 0,
    resPen: {},
    elemDmg: createZeroElemMap(),
    resonanceBurst: 1.0,
    dropletEff: 0,
    ...overrides,
  }
}

describe('Golden Verification Cases from 《白银之城数据机制导论》(2026/12/05)', () => {
  it('uses the revised non-break damage, defense loss and resonance formulas', () => {
    const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, unstunnedDamageReduction: 0.25, stunVulnerability: 0.3, abnormalRes: 0 }
    const input = {
      pipeline: 'normal_direct', attackerLevel: 60, sourceStat: 2000, baseScale: 1,
      element: '无属性', skillType: 'BasicAttack', isCrit: true, enemy,
      stats: makeBaseStats({ critDmg: 1.5, stunDmgBonus: 1, ampRate: 0 }),
      nonBreakCoefficient: 1, targetDefenseLoss: 1.5,
    } as const
    expect(calculateHitDamage(input)).toMatchObject({ nonCritDamage: 3000, critDamage: 5250 })
    expect(calculateHitDamage({ ...input, isStunned: true }).nonCritDamage).toBe(3900)
    expect(calculateHitDamage({ ...input, isStunned: true, pipeline: 'element_abnormal' }).nonCritDamage).toBe(2600)
    expect(addPursuit(1, 100, 200_000)).toBeCloseTo(1.2)
    expect(addPursuit(1, 300, 395_830)).toBe(1.5)
    expect(getResonanceEfficiencyMultiplier(0.24)).toBe(1.269)
    expect(getHitResonanceGain(100, 1.269, 1.5)).toBe(191)
  })

  it('Case 1: Lv.70 5-Ascension 库拉蒂 exact hidden-decimal panel & single hit = 3670', () => {
    const charAtk = trunc4(441 * 1.0883) // 479.9403
    const motiveAtk = trunc4(378 * 1.0345) // 391.0410
    const baseAtk = trunc4(charAtk + motiveAtk) // 870.9813
    const flatAtk = trunc4(162 * 1.2 + 3255 * 0.085) // 471.0750
    const extraAtk = trunc4(baseAtk * 0.34 + flatAtk) // 767.2086
    const panelAtk = trunc4(baseAtk + extraAtk) // 1638.1899

    expect(Math.floor(panelAtk)).toBe(1638)
    expect(panelAtk).toBe(1638.1899)

    const dummy = ENEMY_MAP.get('dummy_zero_def')!
    const res = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 70,
      sourceStat: panelAtk,
      baseScale: 2.24,
      element: '凝结',
      skillType: 'SelfSkill',
      stats: makeBaseStats({ atk: panelAtk }),
      enemy: dummy,
      isCrit: false,
    })
    expect(res.nonCritDamage).toBe(3670)
  })

  it('Case 2: Lv.80 6-Ascension 厄什栗 full 3-stage direct pipeline = 3586 (Lv.80) & 3677 (假想实验 Lv.75)', () => {
    const baseAtk = trunc4(453 * 1.25 + 420 * 1.1875) // 1065.0000
    const flatAtk = trunc4(162 * 1.4 + 3255 * 0.1) // 552.3000
    const extraAtk = trunc4(baseAtk * 0.45 + flatAtk) // 1031.5500
    const panelAtk = trunc4(baseAtk + extraAtk) // 2096.5500

    expect(Math.floor(panelAtk)).toBe(2096)
    expect(panelAtk).toBe(2096.55)

    const stats = makeBaseStats({
      atk: panelAtk,
      critDmg: 0.5,
      multiplierBonus: 0.15,
      allDmg: 0.1,
      finalDmgPct: 0.12,
      elemDmg: { ...createZeroElemMap(), 燃烧: 0.31 },
    })

    const enemy80 = ENEMY_MAP.get('standard_boss_80')!
    const res80 = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: panelAtk,
      baseScale: 1.365,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemy80,
      isCrit: true,
    })
    expect(res80.defenseRatio).toBe(0.5)
    expect(res80.critDamage).toBe(3586)

    const enemyThoughtExp = ENEMY_MAP.get('thought_exp_max')!
    const res75 = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: panelAtk,
      baseScale: 1.365,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemyThoughtExp,
      isCrit: true,
    })
    expect(res75.defenseRatio).toBe(0.5128)
    expect(res75.critDamage).toBe(3677)
  })

  it('Case 3: Normal Direct flat damage (232,187) vs True Damage pipeline bypass (1,064)', () => {
    const enemy80 = ENEMY_MAP.get('standard_boss_80')!
    const stats = makeBaseStats({
      atk: 2000,
      critDmg: 0.5,
      allDmg: 0.6,
      finalDmgPct: 0.5,
      elemDmg: { ...createZeroElemMap(), 燃烧: 0.3 },
    })

    const direct = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: 2000,
      baseScale: 1.125,
      flatSkillDamage: 54000,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemy80,
      isCrit: true,
    })
    expect(direct.critDamage).toBe(232187)

    const trueDmg = calculateHitDamage({
      pipeline: 'true_damage',
      attackerLevel: 80,
      sourceStat: 2000,
      baseScale: 0,
      flatSkillDamage: 1064,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemy80,
      isCrit: true,
    })
    expect(trueDmg.expectedDamage).toBe(1064)
  })

  it('Assistant Attack excludes both multiplierBonus and elementDmg pools (Guide §1.5)', () => {
    const dummy = ENEMY_MAP.get('dummy_zero_def')!
    const stats = makeBaseStats({
      atk: 1000,
      multiplierBonus: 0.5,
      allDmg: 0.2,
      assistantDmg: 0.3,
      elemDmg: { ...createZeroElemMap(), 燃烧: 0.4 },
    })
    const res = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: 1000,
      baseScale: 1.0,
      element: '燃烧',
      skillType: 'AssistantAttack',
      isAssistantAttack: true,
      stats,
      enemy: dummy,
      isCrit: false,
    })
    // Should be 1000 * 1.0 * (1 + 0.2 + 0.3) = 1500 (no +50% scale bonus, no +40% fire bonus)
    expect(res.effectiveScale).toBe(1.0)
    expect(res.elemDmgMult).toBe(1.0)
    expect(res.nonCritDamage).toBe(1500)
  })

  it('Defense curve matches Guide §1.6 table across DEF 0~2000 & DefIgnore 0~50%', () => {
    expect(computeDefenseRatio(80, 950, 0).ratio).toBe(0.5128)
    expect(computeDefenseRatio(80, 950, 0.2).ratio).toBe(0.5681)
    expect(computeDefenseRatio(80, 950, 0.5).ratio).toBe(0.6779)
    expect(computeDefenseRatio(80, 1000, 0.5).ratio).toBe(0.6666)
    expect(computeDefenseRatio(80, 2000, 0.5).ratio).toBe(0.5)
  })

  it('Resonance & Amplitude discrete expectation matches Guide §2.4', () => {
    const enemy: EnemyDef = ENEMY_MAP.get('standard_boss_80')!
    const stats = makeBaseStats({ atk: 2000, ampRate: 0.5, ampMult: 0.5 })
    const resStd = calculateResonanceBurst({
      element: '燃烧',
      triggerLevel: 80,
      triggerStats: stats,
      teamAvgResonanceBurst: 1.0,
      enemy,
      isStunned: false,
      overflowResonance: 0,
      useEnhancedAmplitude: false,
    })
    // Standard tier at p=0.5, m=0.5 => (1 - 0.5) + 2 * 0.5 * 1.5 = 2.0x
    expect(resStd.breakdown.defenseRatio).toBe(1.0)
    expect(resStd.breakdown.critOrAmpMult).toBeCloseTo(2.0, 5)
    expect(resStd.breakdown.expectedDamage).toBeGreaterThan(0)
  })

  it('uses the elemental anomaly pipeline and per-hit rounding for Zero Degree', () => {
    const enemy = { ...ENEMY_MAP.get('boss_lord_soulless_76001')!, stunVulnerability: 0.30 }
    const triggerStats = makeBaseStats({ atk: 1000, skillDmg: 0.75, ampRate: 0, finalDmgPct: 0.20 })
    const input = { element: '凝结' as const, triggerLevel: 60, triggerStats, teamAvgResonanceBurst: 1,
      enemy, overflowResonance: 500 }
    const normal = calculateResonanceBurst({ ...input, isStunned: false })
    const stunned = calculateResonanceBurst({ ...input, isStunned: true })
    expect(normal.breakdown).toMatchObject({ pipeline: 'element_abnormal', defenseRatio: 1, generalDmgMult: 1,
      stage2Mult: 0.75, expectedDamage: 5 * 211 })
    expect(stunned.breakdown).toMatchObject({ stage2Mult: 1.30, expectedDamage: 5 * 366 })
  })

  it('applies stun vulnerability and final damage to gravity and radiation resonance', () => {
    const enemy = { ...ENEMY_MAP.get('boss_lord_soulless_76001')!, stunVulnerability: 0.30 }
    for (const element of ['重力', '辐射', '纯化'] as const) {
      const input = { element, triggerLevel: 60, teamAvgResonanceBurst: 1, enemy,
        triggerStats: makeBaseStats({ atk: 1000, ampRate: 0, finalDmgPct: 0.427 }), isStunned: true }
      const baseline = calculateResonanceBurst({ ...input, overflowResonance: 0 }).breakdown
      const overflow = calculateResonanceBurst({ ...input, overflowResonance: 500 }).breakdown
      expect(baseline).toMatchObject({ pipeline: 'element_abnormal', stage2Mult: 1.3, stage3FinalMult: 1.427 })
      expect(overflow.effectiveScale / baseline.effectiveScale).toBeCloseTo(1.02, 4)
    }
  })
})

describe('Data Sync, Timeline Simulation, Strategy Engine & Local Box Optimizer', () => {
  it('loaded all 15 playable characters and real actions', () => {
    expect(CHARACTERS.length).toBe(15)
  })

  it('runs strategy-driven auto-rotation and produces matching timeline HUD snapshots', () => {
    const team = createDefaultTeam()
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()

    const results = evaluateTeamStrategies(team, enemy, config, 45)
    expect(results.length).toBe(3)
    const best = results[0]
    expect(best.steps.length).toBeGreaterThan(10)
    expect(best.timeline.dps).toBeGreaterThan(0)
    expect(best.timeline.phaseTransitionActive).toBe(true)
    expect(best.steps[0].matchedRuleId).toBeTruthy()

    // Re-running manual timeline on generated steps yields identical DPS
    const manual = simulateTimeline(team, best.steps, enemy, config)
    expect(manual.dps).toBe(best.timeline.dps)
    expect(manual.totalDamage).toBe(best.timeline.totalDamage)

    // Central Top HUD cursor lookup works across ticks
    const midHud = getHudStateAtTick(manual, 200)
    expect(midHud).not.toBeNull()
    expect(midHud!.enemyMaxStun).toBe(enemy.maxStun)
    expect(midHud!.reactorMax).toBe(200)
  })

  it('optimizes Top-K teams & strategies from local player box in pure JS', () => {
    const box = createStarterPlayerBox()
    const res = optimizeFromPlayerBox({
      box,
      enemyId: 'thought_exp_max',
      lockedCharacterIds: ['1001'],
      bannedCharacterIds: [],
      targetDurationSec: 40,
      enforceUniqueGear: true,
      rotationPolicy: 'break',
      topK: 4,
      formulaConfig: createDefaultFormulaConfig(),
    })

    expect(res.candidates.length).toBeGreaterThan(0)
    expect(res.candidates.length).toBeLessThanOrEqual(4)
    // Locked character 1001 must appear in every candidate
    for (const c of res.candidates) {
      expect(c.team.some((m) => m.characterId === '1001')).toBe(true)
      expect(c.team.every(({ level }) => level === 60)).toBe(true)
      expect(c.strategy.id).toBe('search_break')
      expect(c.timeline.totalSeconds).toBe(40)
      expect(c.stunCycleCompleted).toBeUndefined()
    }
    // Candidates are sorted by DPS descending
    for (let i = 1; i < res.candidates.length; i++) {
      expect(res.candidates[i - 1].timeline.dps).toBeGreaterThanOrEqual(res.candidates[i].timeline.dps)
    }
  }, 60000)

  it('ranks disjoint four-person squads by the harmonic mean and shares the strict inventory', () => {
    const box = createStarterPlayerBox()
    box.maxCharacterLevel = 55
    box.characters[0].level = 45
    box.motives = box.motives.filter(({ motiveId }) => motiveId === '12051001')
    box.revelations = box.revelations.slice(0, 1)
    box.availableCatalystIds = []
    box.mode = 'exact'
    box.exactGears = getStandardSuitGear('13').map(({ id }) => ({ uid: id, gearId: id }))
    const request = {
      box, enemyId: 'thought_exp_max', twoTeams: true, lockedCharacterIds: ['1504'],
      bannedCharacterIds: [], enforceUniqueGear: true, topK: 2, duration: 6,
      rotationPolicy: 'swap' as const,
      formulaConfig: createDefaultFormulaConfig(),
    }
    const result = optimizeFromPlayerBox(request)
    expect(result.pairs).toHaveLength(2)
    expect(result.pairs![0].harmonicDps).toBeGreaterThanOrEqual(result.pairs![1].harmonicDps)
    for (const { teams: [a, b], harmonicDps } of result.pairs!) {
      expect(a.team).toHaveLength(4)
      expect(b.team).toHaveLength(4)
      const characters = [...a.team, ...b.team]
      expect(new Set(characters.map(({ characterId }) => characterId)).size).toBe(8)
      expect(characters.map(({ characterId }) => characterId)).toContain('1504')
      expect(characters.find(({ characterId }) => characterId === '1001')?.level).toBe(45)
      expect(characters.filter(({ characterId }) => characterId !== '1001').every(({ level }) => level === 55)).toBe(true)
      expect([a.strategy.id, b.strategy.id]).toEqual(['search_swap', 'search_swap'])
      expect(characters.flatMap(({ gearIds }) => gearIds ?? []).length).toBeLessThanOrEqual(4)
      expect(characters.filter(({ motiveId }) => motiveId).length).toBeLessThanOrEqual(1)
      expect(characters.filter(({ revelationId }) => revelationId).length).toBeLessThanOrEqual(1)
      expect(harmonicDps).toBeCloseTo(2 * a.timeline.dps * b.timeline.dps / (a.timeline.dps + b.timeline.dps), 6)
    }
    expect(optimizeFromPlayerBox({ ...request, bannedCharacterIds: ['1504'] })).toMatchObject({
      pairs: [], message: expect.stringContaining('8 名'),
    })
    expect(box.characters[1].level).toBe(80)
  }, 30000)

  it('defaults warehouse optimization to a repeatable round and exports the full recovery tail', () => {
    const box = createStarterPlayerBox()
    box.characters = box.characters.filter(({ characterId }) => videoReference.charIds.includes(characterId))
    expect(box.availableCatalystIds).toHaveLength(CATALYSTS.length)
    expect(ensureDefaultBoxOwnership({ ...box, availableCatalystIds: undefined }).availableCatalystIds).toHaveLength(CATALYSTS.length)
    expect(ensureDefaultBoxOwnership({ ...box, availableCatalystIds: [] }).availableCatalystIds).toEqual([])
    box.availableCatalystIds = ['21501001']
    const formulaConfig = { ...createDefaultFormulaConfig(), maxTeamCatalystPower: 1 }
    const [candidate] = optimizeFromPlayerBox({
      box,
      enemyId: videoReference.enemyId,
      lockedCharacterIds: [],
      bannedCharacterIds: [],
      enforceUniqueGear: true,
      topK: 1,
      formulaConfig,
    }).candidates
    const { timeline } = candidate
    const end = timeline.totalTicks
    expect(candidate.rotationSettings).toEqual({ mode: 'repeatable' })
    expect(candidate.stunCycleCompleted).toBe(true)
    expect(candidate.team.flatMap(({ catalystIds }) => catalystIds ?? [])).toEqual(['21501001'])
    expect(computeTeamCatalystPower(candidate.team)).toBe(1)
    expect(timeline.buffSpans.some(({ id }) => id === 'catalyst_21501001')).toBe(true)
    expect(timeline.stunCount).toBe(1)
    expect(timeline.warnings).toEqual([])
    expect(candidate.strategy.targetDurationSec).toBe(end / 10)
    const recoveryEnd = timeline.snapshots.find(({ enemyStunRecoveryEndTick }) => enemyStunRecoveryEndTick > 0)!.enemyStunRecoveryEndTick
    expect(end).toBeGreaterThanOrEqual(recoveryEnd)
    expect(getHudStateAtTick(timeline, recoveryEnd - 1)?.enemyStunRecovering).toBe(true)
    expect(getHudStateAtTick(timeline, end)?.enemyStunned).toBe(false)
    const enemy = ENEMY_MAP.get(videoReference.enemyId)!
    const replay = simulateTimeline(candidate.team, candidate.steps, enemy, formulaConfig,
      visualEndTickForBattleDuration(candidate.steps, formulaConfig, end))
    expect(replay.totalDamage).toBe(timeline.totalDamage)
    expect(replay.dps).toBe(timeline.dps)
  }, 45000)

  it('filters insertable foreground actions strictly by cursor state & unpacked DT_Command combo chain', () => {
    const team = createDefaultTeam()
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()

    // Battle starts at 0 reactor energy, 50% unscaled off-field ult share (§4.2.3), and hitstop enabled by default!
    expect(config.offFieldUltShareRatio).toBe(0.5)
    expect(config.includeHitstopInDuration).toBe(true)
    const emptySim = simulateTimeline(team, [], enemy, config)
    const hud0 = getHudStateAtTick(emptySim, 0)!
    expect(hud0.reactorEnergy).toBe(0)
    // 假想实验 starts with ALL 4 teammates at 100% full Ult!
    for (let s = 0; s < 4; s++) {
      expect(hud0.slotUlt[s]).toBe(hud0.slotUltMax[s])
    }

    // At t=0 in 假想实验: Ult IS ready, Enemy is not stunned, Reactor is 0, AND A2 must be blocked before A1!
    // PLUS strict 1-action-per-inputKey: no duplicate LMB / E / 长按 LMB allowed simultaneously!
    const itemsAtZero = getAllowedForegroundActionsAtTick(team, [], enemy, config, 0, 0)
    const allowedAtZero = itemsAtZero.filter((i) => i.allowed)
    const allowedKeys = allowedAtZero.map((i) => i.action.inputKey)
    expect(new Set(allowedKeys).size).toBe(allowedKeys.length)
    const eAction = allowedAtZero.find((i) => i.action.inputKey === 'E')
    expect(eAction?.action.name).toBe('左轮射击 1')
    expect(itemsAtZero.find((i) => i.action.name === '蓄力强化射击')?.reason).toContain('重力势能不足')
    const lmbAction = allowedAtZero.find((i) => i.action.inputKey === 'LMB')
    expect(lmbAction?.action.name).toBe('普攻 A1')
    const ult = itemsAtZero.find((i) => i.action.skillType === 'Ultimate')
    const exec = itemsAtZero.find((i) => i.action.skillType === 'Execution')
    const chain = itemsAtZero.find((i) => i.action.skillType === 'ChainSkill')
    const a1 = itemsAtZero.find((i) => i.action.name === '普攻 A1')
    const a2 = itemsAtZero.find((i) => i.action.name === '普攻 A2')
    const a3 = itemsAtZero.find((i) => i.action.name === '普攻 A3')

    expect(ult?.allowed).toBe(true)
    expect(exec?.allowed).toBe(false)
    expect(chain?.allowed).toBe(false)
    expect(a1?.allowed).toBe(true)
    expect(a2?.allowed).toBe(false)
    expect(a3?.allowed).toBe(false)

    // Non-假想实验 target (standard_boss_80) starts with 0 Ult, so Ult is blocked at t=0
    const nonFullUltEnemy = ENEMY_MAP.get('standard_boss_80')!
    const itemsNonFull = getAllowedForegroundActionsAtTick(team, [], nonFullUltEnemy, config, 0, 0)
    expect(itemsNonFull.find((i) => i.action.skillType === 'Ultimate')?.allowed).toBe(false)

    // Immediately after casting A1 (slot 0), A2 unlocks as combo follow-up while A3 stays locked!
    const afterA1 = getAllowedForegroundActionsAtTick(
      team,
      [{ id: 's1', slot: 0, actionId: a1!.action.id, startTick: 0 }],
      enemy,
      config,
      0,
      a1!.durationTicks,
    )
    const a2After = afterA1.find((i) => i.action.name === '普攻 A2')
    const a3After = afterA1.find((i) => i.action.name === '普攻 A3')
    expect(a2After?.allowed).toBe(true)
    expect(a2After?.isComboFollowUp).toBe(true)
    expect(a3After?.allowed).toBe(false)
  })

  it('matches motive professions accurately and keeps default builds under 100% crit rate', () => {
    const profs = new Set(MOTIVES.map((m) => m.profession))
    expect(profs.size).toBe(6)

    const team = createDefaultTeam()
    const stats = computeTeamStats(team, getDefaultEnemy())
    for (const m of team) {
      const ch = CHARACTER_MAP.get(m.characterId!)!
      const motive = MOTIVE_MAP.get(m.motiveId!)!
      expect(motive.profession).toBe(ch.profession)
      const computed = stats.members.get(m.slot)!
      expect(computed.stats.critRate).toBeLessThanOrEqual(1.0)
    }
  })

  it('attributes panel stats to the same sources used for the actual build', () => {
    const team = structuredClone(videoReference.team) as TeamMemberBuild[]
    team[2] = createDefaultMemberBuild(2, '1503')
    const enemy = { ...getDefaultEnemy(), envTeamAtkPct: 0.2 }
    const regular = computeTeamStats(team, enemy)
    const explained = computeTeamStats(team, enemy, { withStatSources: true })
    for (const [slot, member] of explained.members) {
      expect(member.stats).toEqual(regular.members.get(slot)?.stats)
      const keys = ['baseAtk', 'atkPct', 'flatAtk', 'baseHp', 'hpPct', 'flatHp', 'critRate', 'critDmg',
        'ampRate', 'ampMult', 'ultChargeEff', 'stunDmgBonus', 'breakBoost', 'allDmg', 'finalDmgPct'] as const
      for (const key of keys) {
        const sourced = (member.statSources?.[key] ?? []).reduce((total, row) => total + row.value, 0)
        expect(key.startsWith('base') ? trunc4(sourced) : sourced, key).toBeCloseTo(member.stats[key], 4)
      }
      for (const [element, value] of Object.entries(member.stats.elemDmg)) {
        const sourced = (member.statSources?.[`elemDmg_${element}`] ?? []).reduce((total, row) => total + row.value, 0)
        expect(sourced, element).toBeCloseTo(value, 4)
      }
      const { baseAtk, atkPct, flatAtk } = member.stats
      expect(member.displayPanel.atk).toBe(Math.floor(trunc4(baseAtk + trunc4(baseAtk * atkPct + flatAtk))))
    }
    const ashley = explained.members.get(1)!
    expect(ashley.statSources?.baseAtk.some(({ label }) => label.startsWith('动机·'))).toBe(true)
    expect(ashley.statSources?.atkPct).toContainEqual({ label: `环境·${enemy.name}`, value: 0.2 })
    expect(ashley.statSources?.atkPct.some(({ label }) => label.includes('暴击溢出转化'))).toBe(true)
    expect(ashley.statSources?.finalDmgPct[0].label).toContain('相变共鸣')
    expect(regular.members.get(1)?.statSources).toBeUndefined()
  })

  it('ranks single-character motives, suits and revelations accurately', () => {
    const team = createDefaultTeam()
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()
    const bestStrat = evaluateTeamStrategies(team, enemy, config, 30)[0]
    const rank = rankLoadoutForSlot({
      team,
      slot: 0,
      steps: bestStrat.steps,
      enemy,
      formulaConfig: config,
    })

    expect(rank).not.toBeNull()
    expect(rank!.motives.length).toBeGreaterThanOrEqual(4)
    expect(rank!.suits.length).toBe(13)
    expect(rank!.revelations.length).toBe(30)
    expect(rank!.motives[0].dps).toBeGreaterThanOrEqual(rank!.motives[rank!.motives.length - 1].dps)
    expect(rank!.bestLoadout.combinedDps).toBeGreaterThanOrEqual(rank!.baselineDps)
    expect(rankLoadoutForSlot({ team, slot: 0, steps: [], enemy, formulaConfig: config })?.bestLoadout)
      .toMatchObject({ combinedDps: 0, combinedDeltaPct: 0, improved: false })

    const inv = computeTeamInvestmentCost(team)
    expect(inv.goldCost).toBeGreaterThan(0)
  }, 15000)

  it('compares an owned motive at its own refinement on the loaded rotation', () => {
    const team = warehouseUltimate.team as TeamMemberBuild[]
    const formulaConfig = createDefaultFormulaConfig()
    const enemy = ENEMY_MAP.get(warehouseUltimate.enemyId)!
    const steps = normalizeRotationSteps(warehouseUltimate.steps as RotationStep[], formulaConfig)
    const rotationSettings = { mode: 'repeatable' } as const
    const request = { team, slot: 0, steps, enemy, formulaConfig, endTick: warehouseUltimate.battleEndTick, rotationSettings }
    const mirror = '12051001'
    const getMirror = (result: ReturnType<typeof rankLoadoutForSlot>) =>
      result?.motives.find(({ id }) => id === mirror)
    const sameRefinement = getMirror(rankLoadoutForSlot(request))!
    const owned = rankLoadoutForSlot({ ...request, ownedMotives: [{ uid: 'mirror', motiveId: mirror, refinement: 1 }] })!
    const actual = replayRotation(team.map((member) => member.slot === 0
      ? { ...member, motiveId: mirror, motiveRefinement: 1 } : member), steps, enemy, formulaConfig,
    request.endTick, rotationSettings)

    expect(sameRefinement.refinement).toBe(5)
    expect(sameRefinement.deltaDps).toBeGreaterThan(0)
    expect(getMirror(owned)).toMatchObject({ refinement: 1, dps: actual.dps, deltaDps: actual.dps - owned.baselineDps })
    expect(getMirror(owned)!.deltaDps).toBeLessThan(0)
    expect(owned.motives.find(({ isCurrent }) => isCurrent)).toMatchObject({ refinement: 5, deltaDps: 0 })
  })

  it('ranks suits and the combined loadout with each equipped slot’s level and rarity', () => {
    const member = createDefaultMemberBuild(0, '1001')
    const enemy = getDefaultEnemy()
    const formulaConfig = createDefaultFormulaConfig()
    const profile = [[60, 4], [40, 5], [70, 3], [60, 4]]
    const piecesFor = (suitId: string) => profile.map(([level, rarity], index) =>
      getStandardSuitGear(suitId, 4, rarity, level)[index])
    equipGear(member, piecesFor('11'))
    const steps = [{ id: 'attack', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }]
    const endTick = 40
    const rank = rankLoadoutForSlot({ team: [member], slot: 0, steps, enemy, formulaConfig, endTick })!
    const replay = (build: TeamMemberBuild) => simulateTimeline([build], steps, enemy, formulaConfig, endTick).dps

    expect(rank.suits.find(({ id }) => id === '11')).toMatchObject({ isCurrent: true, dps: replay(member) })
    const replacement = { ...member }
    equipGear(replacement, piecesFor('13'))
    expect(rank.suits.find(({ id }) => id === '13')?.dps).toBe(replay(replacement))
    const { suitId, motiveId, revelationId, combinedDps } = rank.bestLoadout
    const combined = { ...member, motiveId, revelationId }
    equipGear(combined, piecesFor(suitId!))
    expect(combinedDps).toBe(replay(combined))
    expect(getEquippedGear(member).map(({ level, rarity }) => [level, rarity])).toEqual(profile)
  })

  it('applies individual talent levels while retaining the defaults of older builds', () => {
    const member = createDefaultMemberBuild(0, '1009')
    const enemy = getDefaultEnemy()
    const stats = (build: TeamMemberBuild) => computeTeamStats([build], enemy, { withStatSources: true }).members.get(0)!
    const full = stats(member)
    const disabled = stats({ ...member, enableTalents: false })
    const partial = stats({ ...member, talentLevels: { atkPct: 0, breakBoost: 2 } })
    expect(full.stats.breakBoost - disabled.stats.breakBoost).toBe(120)
    expect(partial.stats.breakBoost - disabled.stats.breakBoost).toBe(48)
    expect(partial.stats.atkPct).toBe(disabled.stats.atkPct)
    expect(partial.stats.elemDmg.辐射).toBe(full.stats.elemDmg.辐射)
    expect(partial.statSources?.breakBoost).toContainEqual({ label: '天赋属性节点（2/5）', value: 48 })
    expect(stats({ ...member, talentLevels: { breakBoost: 100 } }).stats.breakBoost).toBe(full.stats.breakBoost)
  })

  it('applies suit 7’s cast stacks only above its amplitude threshold', () => {
    const member = createDefaultMemberBuild(0, '1004')
    member.motiveId = null
    member.revelationId = null
    member.enableTalents = false
    equipGear(member, getStandardSuitGear('7'))
    const enemy = getDefaultEnemy()
    const formulaConfig = createDefaultFormulaConfig()
    const steps = [0, 65, 130, 220].map((startTick) => ({
      id: `skill-${startTick}`, slot: 0, startTick, actionId: '1004_10044001_SelfSkill',
    }))
    const low = computeTeamStats([member], enemy).members.get(0)!
    expect(low.stats.ampRate).toBe(0.5)
    expect(low).toMatchObject({ suitThresholdDesc: '振幅系数 > 50%', suitThresholdMet: false, suitBonuses: { ampRate: 0.15 } })
    expect(simulateTimeline([member], steps, enemy, formulaConfig).buffSpans.some(({ id }) => id === 'life_simulacrum')).toBe(false)

    member.revelationId = '72705135'
    member.revelationStudyLevels = [0, 5, 0]
    expect(computeTeamStats([member], enemy).members.get(0)?.suitThresholdMet).toBe(true)
    const result = simulateTimeline([member], steps, enemy, formulaConfig)
    const spans = result.buffSpans.filter(({ id }) => id === 'life_simulacrum')
    expect(spans.map(({ startTick, endTick, summary }) => [startTick, endTick, summary])).toEqual([
      [0, 65, '攻击力+8% · 1层 · 8秒'],
      [65, 210, '攻击力+16% · 2层 · 8秒'],
      [220, 300, '攻击力+8% · 1层 · 8秒'],
    ])
    expect(result.warnings).toEqual([])
  })

  it('includes the active threshold bonus in the static total for suit 2', () => {
    const member = createDefaultMemberBuild(0, '1008')
    member.enableTalents = true
    member.revelationId = null
    equipGear(member, getStandardSuitGear('2', 4, 1, 20))
    const enemy = getDefaultEnemy()
    expect(computeTeamStats([member], enemy).members.get(0)).toMatchObject({
      suitThresholdMet: false, suitBonuses: { ampMult: 0.42 },
    })
    member.revelationId = '72705135'
    member.revelationStudyLevels = [0, 5, 0]
    expect(computeTeamStats([member], enemy).members.get(0)).toMatchObject({
      suitThresholdMet: true, suitBonuses: { ampMult: 0.84 },
    })
  })

  it('enforces single execution per stun window and preserves post-execution stun vulnerability', () => {
    const team = createDefaultTeam()
    const enemy = { ...getDefaultEnemy(), maxStun: 190, stunDurationSec: 5.0 }
    const config = createDefaultFormulaConfig()
    const skill0 = getAllowedForegroundActionsAtTick(team, [], enemy, config, 0, 0).find(
      (i) => i.allowed && i.action.skillType === 'Ultimate',
    )!
    const execAction = getAllowedForegroundActionsAtTick(team, [], enemy, config, 0, 0).find(
      (i) => i.action.skillType === 'Execution',
    )!

    // Break stun cleanly and keep only steps up to the breaking hit
    const breakSteps = [
      { id: 'b1', slot: 0, actionId: skill0.action.id, startTick: 0 },
    ]
    const simBreak = simulateTimeline(team, breakSteps, enemy, config)
    const stunEv = simBreak.events.find((e) => e.stunAfter >= enemy.maxStun)!
    const prefixBreakSteps = breakSteps.filter((s) => s.startTick <= stunEv.startTick)
    const execTick = stunEv.endTick
    // Execution is allowed once right after break
    const allowedBeforeExec = getAllowedForegroundActionsAtTick(team, prefixBreakSteps, enemy, config, 0, execTick)
    expect(allowedBeforeExec.find((i) => i.action.id === execAction.action.id)?.allowed).toBe(true)

    // Cast Execution 1.0s into the 5.0s stun window
    const delayedExecTick = execTick + 10
    const withExec = [...prefixBreakSteps, { id: 'ex1', slot: 0, actionId: execAction.action.id, startTick: delayedExecTick }]
    const simExec = simulateTimeline(team, withExec, enemy, config)
    const afterExecTick = delayedExecTick + execAction.durationTicks
    // During Execution: stun bar MUST be locked and frozen at 4.0s remaining!
    const hudDuringExec = getHudStateAtTick(simExec, delayedExecTick)
    expect(hudDuringExec?.enemyStunned).toBe(true)
    expect(hudDuringExec?.enemyStunLocked).toBe(true)
    expect(hudDuringExec?.enemyStunRemainSec).toBe(4.0)
    // The remaining stun and this build's direct-hit vulnerability persist after execution.
    const hudAfterExec = getHudStateAtTick(simExec, afterExecTick)
    expect(hudAfterExec?.enemyStunned).toBe(true)
    expect(hudAfterExec?.enemyStunLocked).toBe(false)
    expect(hudAfterExec?.enemyStunRemainSec).toBe(4.0)
    expect(hudAfterExec?.enemyVulnerabilityPct).toBeCloseTo(simExec.events.at(-1)!.breakdown.stage2Mult * 100)
    // A second Execution in the same stun window MUST be blocked!
    const allowedAfterExec = getAllowedForegroundActionsAtTick(team, withExec, enemy, config, 0, afterExecTick)
    expect(allowedAfterExec.find((i) => i.action.id === execAction.action.id)?.allowed).toBe(false)

    // Verify computeTeamStats exposes same-element resonance groupings (default team has 2x 燃烧)
    const tStats = computeTeamStats(team, enemy)
    const fireGroup = tStats.elementResonances.find((r) => r.element === '燃烧')
    expect(fireGroup?.count).toBe(2)
    expect(fireGroup?.isSameElementGroup).toBe(true)
    expect(fireGroup?.effectName).toBe('极温')
  })

  it('schedules ALL 4 teammates in Smart Strategy (including slots 2 & 3 like 红蔷薇/阿芙) and triggers Reactor Catalysts', () => {
    const team = createDefaultTeam()
    // Put 阿芙(1004) in slot 2 and 红蔷薇(1504) in slot 3 specifically to mirror user squad!
    team[2].characterId = '1004'
    team[3].characterId = '1504'
    const enemy = getDefaultEnemy() // 假想实验: initialFullUlt = true
    const config = createDefaultFormulaConfig()

    const results = evaluateTeamStrategies(team, enemy, config, 45)
    for (const res of results) {
      const activeSlots = new Set(res.steps.map((s) => s.slot))
      expect(activeSlots.has(0)).toBe(true)
      expect(activeSlots.has(1)).toBe(true)
      expect(activeSlots.has(2)).toBe(true)
      expect(activeSlots.has(3)).toBe(true)
    }

    // Verify 反应釜催化剂 triggers on ChainSkill (冷却水 refunds reactor & 沥青铀 creates buffSpan)
    expect(CATALYSTS.length).toBe(17)
    const defaultTeam = createDefaultTeam()
    const chainSlot0 = (ACTIONS_BY_CHAR.get(defaultTeam[0].characterId!) ?? []).find(
      (a) => a.skillType === 'ChainSkill',
    )!
    const chainSlot2 = (ACTIONS_BY_CHAR.get(defaultTeam[2].characterId!) ?? []).find(
      (a) => a.skillType === 'ChainSkill',
    )!
    const simCat = simulateTimeline(
      defaultTeam,
      [
        { id: 'c0', slot: 0, actionId: chainSlot0.id, startTick: 0 },
        { id: 'c2', slot: 2, actionId: chainSlot2.id, startTick: 20 },
      ],
      enemy,
      { ...config, initialReactorEnergy: 200 },
    )
    expect(simCat.buffSpans.some((b) => b.id === 'catalyst_21501001')).toBe(true)
    // Slot 2 has 冷却水 (21501007): 25% of 66.6667 = ~16.7 refunded on ChainSkill
    const ev2 = simCat.events.find((e) => e.stepId === 'c2')!
    expect(ev2.reactorAfter).toBeGreaterThan(ev2.reactorBefore - 66.67 + 15)
  })

  it('lets each character manually parry for the enemy reactor reward without adding it to rotation search', () => {
    const team = createDefaultTeam()
    const enemy = ENEMY_MAP.get('boss_cinderella_9001')!
    const config = { ...createDefaultFormulaConfig(), initialReactorEnergy: 0 }
    const slot = team[0].slot
    for (const member of team) {
      const action = getAllowedForegroundActionsAtTick(team, [], enemy, config, member.slot, 0)
        .find((item) => item.action.skillType === 'Parry')
      expect(action).toMatchObject({ allowed: true, action: { characterId: member.characterId } })
    }

    const steps = [{ id: 'parry', slot, actionId: `${team[0].characterId}_parry_success`, startTick: 0 }]
    const sim = simulateTimeline(team, steps, enemy, config)
    const [parry] = sim.events
    expect(parry).toMatchObject({ damage: 0, reactorBefore: 0, reactorAfter: 10 })
    expect(parry.ultAfter).toBe(parry.ultBefore)
    expect(parry.stunAfter).toBe(parry.stunBefore)
    expect(sim.resonanceCount).toBe(0)
    expect(sim.buffSpans).toEqual([])
    expect(simulateTimeline(team, steps, { ...enemy, parryReactorGain: 0 }, config).events[0].reactorAfter).toBe(0)

    const generated = searchTeamRotations(team, enemy, config, 5)
    expect(generated.length).toBeGreaterThan(0)
    expect(generated.every(({ steps }) => steps.length && !steps.some(({ actionId }) =>
      ACTION_MAP.get(actionId)?.skillType === 'Parry'))).toBe(true)
  })

  it('separates resonance damage from action damage and retains buildup and capped stun', () => {
    const team = [createDefaultMemberBuild(0, '1004'), createDefaultMemberBuild(1, '1504')]
    const enemy = {
      ...getDefaultEnemy(), maxStun: 40, stunDurationSec: 1, stunRecoveryPerSec: 400, resonanceThreshold: 1,
    }
    const timeline = simulateTimeline(team, [
      { id: 'a1', slot: 0, actionId: '1004_10041011_BasicAttack', startTick: 0, durationTicksOverride: 4 },
      { id: 'r1', slot: 1, actionId: '1504_15041011_BasicAttack', startTick: 6, durationTicksOverride: 4 },
      { id: 'a2', slot: 0, actionId: '1004_10041011_BasicAttack', startTick: 20, durationTicksOverride: 4 },
    ], enemy, createDefaultFormulaConfig(), 25)

    const summary = summarizeRotation(team, timeline)
    const [alf, rosy] = summary.members
    expect(summary.duration).toBe(2.5)
    expect(alf).toMatchObject({ fieldSeconds: 1.1, normalFieldSeconds: 0.8, stunApplied: 80 })
    expect(rosy).toMatchObject({ fieldSeconds: 1.4, normalFieldSeconds: 0.5, stunApplied: 0 })
    expect(summary.stunApplied).toBe(80)
    expect(rosy.stunPotentialWhileStunned).toBeGreaterThan(0)
    expect(alf.actions).toHaveLength(1)
    expect(alf.actions[0]).toMatchObject({
      count: 2, directDamage: alf.directDamage, resonanceGain: 162, stunApplied: 80,
    })
    expect(alf.resonanceCount).toBe(2)
    expect(alf.resonanceDamage).toBeGreaterThan(0)
    expect(alf.actions[0].directDamage + alf.resonanceDamage).toBe(alf.damage)
    expect(rosy.stunWindowDamage).toBeCloseTo(rosy.damage)
    expect(summary.stunWindowDamage).toBeCloseTo(rosy.damage)
    expect(summary.damage).toBeCloseTo(alf.damage + rosy.damage)
    expect(summary.damage).toBeCloseTo(summary.directDamage + summary.resonanceDamage)
  })

  it('defaults starter player box to own all 3-star motives, all revelations, and all suits', () => {
    const box = createStarterPlayerBox()
    const all3Stars = MOTIVES.filter((m) => m.rarity <= 3)
    const ownedMotiveIds = new Set(box.motives.map((m) => m.motiveId))
    for (const m of all3Stars) {
      expect(ownedMotiveIds.has(m.id)).toBe(true)
    }
    expect(box.revelations.length).toBe(REVELATIONS.length)
    expect(box.availableSuitIds.length).toBe(SUITS.length)
    expect(box.maxCharacterLevel).toBe(60)
    expect(ensureDefaultBoxOwnership({ ...box, maxCharacterLevel: undefined }).maxCharacterLevel).toBe(60)
    expect(ensureDefaultBoxOwnership({ ...box, maxCharacterLevel: 100 }).maxCharacterLevel).toBe(80)
  })

  it('pushes overlapped actions forward and preserves downstream gaps on move/insert (NTE-style)', () => {
    const config = createDefaultFormulaConfig()
    const a1 = (ACTIONS_BY_CHAR.get('1001') ?? []).find((a) => a.name === '普攻 A1')!
    const ult = (ACTIONS_BY_CHAR.get('1001') ?? []).find((a) => a.skillType === 'Ultimate')!
    const mateA1 = (ACTIONS_BY_CHAR.get('1501') ?? []).find((a) => a.name === '普攻 A1')!
    const a1Dur = getEffectiveDurationTicks(a1, config)
    const ultDur = getEffectiveDurationTicks(ult, config)

    // Move s_moved on top of s_existing at tick 10 (with s_after downstream at tick 30)
    const moved = normalizeRotationSteps(
      [
        { id: 's_moved', slot: 0, actionId: a1.id, startTick: 10 },
        { id: 's_existing', slot: 0, actionId: a1.id, startTick: 10 },
        { id: 's_after', slot: 0, actionId: a1.id, startTick: 30 },
      ],
      config,
      ['s_moved'],
    )
    const pMoved = moved.find((s) => s.id === 's_moved')!
    const pExisting = moved.find((s) => s.id === 's_existing')!
    const pAfter = moved.find((s) => s.id === 's_after')!
    expect(pMoved.startTick).toBe(10)
    expect(pExisting.startTick).toBe(10 + a1Dur)
    // Downstream gap (originally 30 - 10 = 20) is preserved!
    expect(pAfter.startTick).toBe(30 + a1Dur)

    // Atomic Ultimate pushes out overlapping teammate action!
    const ultRes = normalizeRotationSteps(
      [
        { id: 'u1', slot: 0, actionId: ult.id, startTick: 0 },
        { id: 'm1', slot: 1, actionId: mateA1.id, startTick: 5 },
      ],
      config,
      ['u1'],
    )
    expect(ultRes.find((s) => s.id === 'm1')!.startTick).toBeGreaterThanOrEqual(ultDur)
  })

  it('Golden Case 4 (§4.2.3 p.26, 2026/12/06): off-field ult share is 50% unscaled with zero efficiency isolation', () => {
    const team = createDefaultTeam()
    for (const member of team) {
      member.motiveId = null
      member.suitId = null
      member.revelationId = null
      member.catalystIds = []
      member.enableTalents = false
      member.gearIds = []
    }
    team[0].gearIds = ['71805013', '71805014']
    team[1].gearIds = ['71805064']
    const enemy = ENEMY_MAP.get('standard_boss_80')!
    const stats = computeTeamStats(team, enemy).members
    const foregroundEfficiency = stats.get(0)!.stats.ultChargeEff
    const offFieldEfficiency = stats.get(1)!.stats.ultChargeEff
    expect(foregroundEfficiency).toBeCloseTo(1.375)
    expect(offFieldEfficiency).toBeCloseTo(1.10)
    const config = createDefaultFormulaConfig()
    const fgAction = (ACTIONS_BY_CHAR.get(team[0].characterId!) ?? []).find(
      (a) => a.skillType === 'BasicAttack' && a.ultGain > 0,
    )!
    expect(fgAction.ultGain).toBeGreaterThan(0)

    const steps = Array.from({ length: 10 }, (_, idx) => ({
      id: `s${idx + 1}`,
      slot: 0,
      actionId: fgAction.id,
      startTick: idx * 20,
    }))
    const res = simulateTimeline(team, steps, enemy, config)
    const endHud = getHudStateAtTick(res, res.totalTicks)!
    // HUD snapshots round ult to 1 decimal place; over 10 hits:
    // Foreground attacker gets 10 * E_base * the foreground efficiency
    expect(endHud.slotUlt[0]).toBeCloseTo(Number((10 * fgAction.ultGain * foregroundEfficiency).toFixed(1)), 5)
    // Off-field teammates receive half the unscaled base gain.
    const expectedOffField = Number((10 * fgAction.ultGain * 0.5).toFixed(1))
    expect(endHud.slotUlt[1]).toBeCloseTo(expectedOffField, 5)
    expect(endHud.slotUlt[1]).not.toBeCloseTo(Number((10 * fgAction.ultGain * 0.5 * offFieldEfficiency).toFixed(1)), 1)
    expect(endHud.slotUlt[1]).not.toBeCloseTo(Number((10 * fgAction.ultGain * 0.5 * foregroundEfficiency).toFixed(1)), 1)
    // Verify other surviving off-field teammates also receive exact unscaled 50%
    expect(endHud.slotUlt[2]).toBeCloseTo(expectedOffField, 5)
    expect(endHud.slotUlt[3]).toBeCloseTo(expectedOffField, 5)
  })

  it('tracks direct-hit vulnerability through execution, a foreground switch, and stun expiry', () => {
    const team = createDefaultTeam()
    team[1].gearIds = ['71805062', '71805064']
    const config = createDefaultFormulaConfig()
    const breaker = ACTIONS_BY_CHAR.get(team[0].characterId!)!.find((a) => a.stunGain > 0)!
    const execution = ACTIONS_BY_CHAR.get(team[0].characterId!)!.find((a) => a.skillType === 'Execution')!
    const nextHit = ACTIONS_BY_CHAR.get(team[1].characterId!)!.find((a) => a.pipeline === 'normal_direct')!
    const enemy = { ...getDefaultEnemy(), maxStun: breaker.stunGain, stunRecoveryPerSec: breaker.stunGain }
    const lockStart = 20
    const lockEnd = 40
    const stunEnd = 10 + lockEnd - lockStart + enemy.stunDurationSec * 10
    const nextHitStart = lockEnd + 10
    const result = simulateTimeline(team, [
      { id: 'break', slot: 0, actionId: breaker.id, startTick: 0, durationTicksOverride: 10 },
      { id: 'overlap', slot: 2, actionId: ACTIONS_BY_CHAR.get(team[2].characterId!)![0].id, startTick: 15, durationTicksOverride: 90 },
      { id: 'exec', slot: 0, actionId: execution.id, startTick: lockStart, durationTicksOverride: lockEnd - lockStart },
      { id: 'hit', slot: 1, actionId: nextHit.id, startTick: nextHitStart, durationTicksOverride: 10 },
      { id: 'recovery-hit', slot: 1, actionId: nextHit.id, startTick: stunEnd + 3, durationTicksOverride: 10 },
    ], enemy, config)

    expect(getHudStateAtTick(result, 9)?.enemyStunned).toBe(false)
    expect(getHudStateAtTick(result, 10)?.enemyStunRemainSec).toBe(5)
    const lock = getHudStateAtTick(result, lockStart + 5)!
    expect(lock.enemyStunLocked).toBe(true)
    expect(lock.enemyStunRemainSec).toBe((stunEnd - lockEnd) / 10)
    const switched = getHudStateAtTick(result, nextHitStart + 1)!
    expect(switched.activeSlot).toBe(1)
    expect(switched.enemyStunLocked).toBe(false)
    expect(switched.enemyStunRemainSec).toBe((stunEnd - nextHitStart - 1) / 10)
    const hitTick = result.events[3].directHits?.[0]?.tick ?? nextHitStart
    expect(getHudStateAtTick(result, hitTick)!.enemyVulnerabilityPct / 100)
      .toBeGreaterThanOrEqual(result.events[3].breakdown.stage2Mult - 1e-9)
    expect(switched.enemyVulnerabilityPct).toBeGreaterThanOrEqual(lock.enemyVulnerabilityPct)
    expect(result.events[4].breakdown.stage2Mult).toBeGreaterThanOrEqual(result.events[3].breakdown.stage2Mult)
    expect(getHudStateAtTick(result, stunEnd + 5)).toMatchObject({
      enemyStunned: true,
      enemyStunRecovering: true,
      enemyStunRecoveryRemainSec: 0.5,
      enemyExecutionAvailable: false,
      enemyStun: Math.round(enemy.maxStun / 2),
    })
    expect(getHudStateAtTick(result, stunEnd + 5)?.enemyVulnerabilityPct).toBeGreaterThanOrEqual(switched.enemyVulnerabilityPct)
    expect(getHudStateAtTick(result, stunEnd + 10)).toMatchObject({
      enemyStunned: false,
      enemyStunRemainSec: 0,
      enemyStunRecoveryRemainSec: 0,
      enemyVulnerabilityPct: 100,
    })
    const building = simulateTimeline(team, [{ id: 'hit', slot: 0, actionId: breaker.id, startTick: 0 }], {
      ...enemy, maxStun: enemy.maxStun * 4,
    }, config)
    const buildingHitTick = building.events[0].directHits?.[0]?.tick ?? 0
    expect(getHudStateAtTick(building, buildingHitTick)?.enemyVulnerabilityPct).toBeGreaterThan(100)
    expect(getHudStateAtTick(building, buildingHitTick)?.enemyStunned).toBe(false)
  })

  it.each([
    ['1004_10044001_SelfSkill', 6, 228],
    ['1004_10044004_ChargeAttack', 7, 192],
    ['1004_10042001_full_ChargeAttack', 8, 832],
    ['1004_10042001_ChargeAttack', 7, 358],
    ['1004_10044002_Ultimate', 7, 824],
    ['1501_15014003_ChainSkill', 2, 532],
    ['1501_15011121_BasicAttack', 7, 112],
    ['1501_15013002_Ultimate', 9, 900],
  ])('counts both stun contributions for each hit and repeated trace of %s', (id, hitCount, stunGain) => {
    expect(ACTION_MAP.get(id)).toMatchObject({ hitCount, stunGain })
  })

  it('rounds stun per damage segment and applies the target’s independent stun resistance', () => {
    const followUp = ACTION_MAP.get('1004_10044004_ChargeAttack')!
    const enemy = getDefaultEnemy()
    expect(followUp.stunHits).toEqual([24, 28, 28, 28, 28, 28, 28])
    expect(estimateActionStunGain(followUp, 0, enemy)).toBe(192)
    expect(estimateActionStunGain(followUp, 0, { ...enemy, stunResistance: 0.90 })).toBe(14)
    expect(estimateActionStunGain(followUp, 0, { ...enemy, stunResistance: 1 })).toBe(0)
  })

  it('blocks only the catalyst wearer’s stun buildup until the catalyst expires', () => {
    const team = createDefaultTeam()
    const wearer = createDefaultMemberBuild(1, '1501')
    wearer.catalystIds = ['21501006']
    team[1] = wearer
    const result = simulateTimeline(team, [
      { id: 'chain', slot: 1, actionId: '1501_15014003_ChainSkill', startTick: 0 },
      { id: 'unaffected', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 30 },
      { id: 'still-blocked', slot: 1, actionId: '1501_15011011_BasicAttack', startTick: 158 },
      { id: 'expired', slot: 1, actionId: '1501_15011011_BasicAttack', startTick: 170 },
    ], getDefaultEnemy(), { ...createDefaultFormulaConfig(), initialReactorEnergy: 100 })
    const gains = result.events.map((event) => event.stunAfter - event.stunBefore)
    expect(gains[0]).toBe(0)
    expect(gains[1]).toBeGreaterThan(0)
    expect(gains[2]).toBe(0)
    expect(gains[3]).toBeGreaterThan(0)
  })

  it('includes the innate reactor refund alongside Alf’s ultimate hit gains', () => {
    expect(ACTION_MAP.get('1004_10044002_Ultimate')?.reactorGain).toBeCloseTo(10 + 0.5101 + 6 * 0.5157, 3)
  })

  it('uses Cynthia’s full charge to amplify teammate damage after the hit and expires it at 40 seconds', () => {
    const team = [createDefaultMemberBuild(0, '1505'), createDefaultMemberBuild(1, '1001')]
    team[0].constellation = 0
    team[0].motiveId = null
    team[1].motiveId = null
    team.forEach((member) => { member.revelationId = null })
    const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 100_000 }
    const config = createDefaultFormulaConfig()
    const full = { id: 'charge', slot: 0, actionId: '1505_15054001_full_SelfSkill', startTick: 0 }
    const hit = { id: 'hit', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 30 }
    const late = { ...hit, id: 'late', startTick: 425 }
    const result = simulateTimeline(team, [full, hit, late], enemy, config)
    const baseline = simulateTimeline(team, [hit, late], enemy, config)
    expect(result.warnings).toEqual([])
    expect(result.buffSpans.find(({ id }) => id === 'cynthia_sweetness')).toMatchObject({
      startTick: 25, endTick: 425, targetSlot: 'team', summary: '敌人受到伤害+10% · 40秒',
    })
    expect(result.events[1].damage / baseline.events[0].damage).toBeCloseTo(1.10, 2)
    expect(result.events[2].damage).toBe(baseline.events[1].damage)
    const firstStage = simulateTimeline(team, [{ ...full, actionId: '1505_15054001_SelfSkill' }, hit], enemy, config)
    expect(firstStage.buffSpans.some(({ id }) => id === 'cynthia_sweetness')).toBe(false)
  })

  it('considers full charge as a team setup during rotation search', () => {
    const team = ['1505', '1501', '1504', '1004'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const [result] = searchTeamRotations(team, ENEMY_MAP.get('boss_cinderella_9001')!, createDefaultFormulaConfig(), 30, true)
    expect(result.timeline.warnings).toEqual([])
    expect(result.steps.some(({ actionId }) => actionId === '1505_15054001_full_SelfSkill')).toBe(true)
    expect(result.timeline.events.some(({ slot, activeBuffs }) =>
      slot !== 0 && activeBuffs.some(({ id }) => id === 'cynthia_sweetness'))).toBe(true)
  })

  it('compares saving ready ultimates for the stun window in the warehouse search', () => {
    const team = ['1001', '1009'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const enemy = { ...getDefaultEnemy(), maxStun: 2800, stunVulnerability: 0.8, initialFullUlt: true }
    const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'stun_cycle', true)
    expect(result.stunCycleCompleted).toBe(true)
    expect(result.timeline.warnings).toEqual([])
    const ultimates = result.timeline.events.filter(({ actionId }) => (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
    expect(ultimates.map(({ slot, isStunnedHit }) => [slot, isStunnedHit]).sort()).toEqual([[0, true], [1, true]])
    expect(result.timeline.dps).toBeGreaterThan(12_931)
  })

  it('keeps a worthwhile ultimate when the repeatable warehouse search can fund only part of the burst', () => {
    const team = ['1001', '1009'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const enemy = { ...getDefaultEnemy(), maxStun: 3600, initialFullUlt: true }
    const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'repeatable', true, 'damage')
    expect(result.timeline.warnings).toHaveLength(0)
    expect(result.timeline.rotationBalance?.sustainable).toBe(true)
    const ultimates = result.timeline.events.filter(({ actionId }) => (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
    expect(ultimates.map(({ slot, isStunnedHit }) => [slot, isStunnedHit])).toEqual([[1, true]])
    expect(result.timeline.dps).toBeGreaterThan(7_000)
  }, 20_000)

  it('compares damaging team buff actions together in the same stun cycle', () => {
    const team = ['1505', '1003', '1008'].map((id, slot) => ({
      ...createDefaultMemberBuild(slot, id), constellation: id === '1003' ? 2 : 1,
    }))
    const enemy = { ...getDefaultEnemy(), maxStun: 2500, initialFullUlt: true }
    const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'stun_cycle', true)
    expect(result.stunCycleCompleted).toBe(true)
    expect(result.timeline.warnings).toEqual([])
    for (const actionId of ['1505_15054001_full_SelfSkill', '1003_10032011_SelfSkill']) {
      expect(result.timeline.events.find((event) => event.actionId === actionId)?.damage).toBeGreaterThan(0)
    }
    expect(result.timeline.events.some(({ slot, damage, activeBuffs }) => slot === 2 && damage > 0 &&
      activeBuffs.some(({ id }) => id === 'cynthia_sweetness') &&
      activeBuffs.some(({ id }) => id === 'firtho_needle_team_atk'))).toBe(true)
    expect(result.timeline.dps).toBeGreaterThan(15_465)
  })

  it.each([[0, 10], [1, 20]])('applies Argos’s team buff at constellation %i only with Weak Point Break', (constellation, percent) => {
    const team = ['1007', '1001'].map((id, slot) => ({
      ...createDefaultMemberBuild(slot, id), constellation, motiveId: null, revelationId: null,
    }))
    const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 100_000 }
    const config = createDefaultFormulaConfig()
    const skill = { id: 'e', slot: 0, actionId: '1007_10074001_SelfSkill', startTick: 0 }
    const first = { id: 'z1', slot: 0, actionId: '1007_10072001_ChargeAttack', startTick: 13 }
    const second = { id: 'z2', slot: 0, actionId: '1007_10072002_ChargeAttack', startTick: 26 }
    const hit = { id: 'hit', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 54 }
    const late = { ...hit, id: 'late', startTick: 453 }
    const result = simulateTimeline(team, [skill, first, second, hit, late], enemy, config)
    const unbuffed = simulateTimeline(team, [first, second, hit, late], enemy, config)
    expect(result.warnings).toEqual([])
    expect(result.buffSpans.find(({ id }) => id === 'argos_weak_point_team')).toMatchObject({
      startTick: 53, endTick: 453, targetSlot: 'team', summary: `全队伤害+${percent}% · 40秒`,
    })
    expect(unbuffed.buffSpans.some(({ id }) => id === 'argos_weak_point_team')).toBe(false)
    expect(result.events[3].damage).toBeGreaterThan(unbuffed.events[2].damage)
    expect(result.events[4].damage).toBe(unbuffed.events[3].damage)
  })

  it('compares Argos’s skill and both charge stages as a team setup during compact rotation search', () => {
    const team = ['1007', '1001'].map((id, slot) => createDefaultMemberBuild(slot, id))
    team[0].constellation = 0
    const [result] = searchTeamRotations(team, getDefaultEnemy(), createDefaultFormulaConfig(), 30, true)
    expect(result.timeline.warnings).toEqual([])
    expect(result.steps.slice(0, 3).map(({ actionId }) => actionId)).toEqual([
      '1007_10074001_SelfSkill', '1007_10072001_ChargeAttack', '1007_10072002_ChargeAttack',
    ])
    expect(result.timeline.events.some(({ slot, activeBuffs }) =>
      slot !== 0 && activeBuffs.some(({ id }) => id === 'argos_weak_point_team'))).toBe(true)
  })

  it('keeps the higher-DPS stun cycle after applying the time-stop mask to the candidates', () => {
    const team = ['1007', '1501', '1004', '1504'].map((id, slot) => createDefaultMemberBuild(slot, id))
    team[0].constellation = 0
    const [result] = searchTeamRotations(team, ENEMY_MAP.get('thought_exp_max')!, createDefaultFormulaConfig(), 'stun_cycle', true)
    expect(result.stunCycleCompleted).toBe(true)
    expect(result.timeline.warnings).toEqual([])
    // The unbuffed reference gets 11,030 DPS. Comparing before masking chose a 10,406 DPS cycle.
    expect(result.timeline.dps).toBeGreaterThanOrEqual(11_030)
  })

  it('charges distinct depots for Alf’s boosted heavy, Lorin’s skill and Grimm’s camera', () => {
    const team = ['1004', '1006', '1005'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const config = createDefaultFormulaConfig()
    const sim = simulateTimeline(team, [
      { id: 'camera-dry', slot: 2, actionId: '1005_10054001_SelfSkill', startTick: 0 },
      { id: 'alf-charged', slot: 0, actionId: '1004_10042001_full_ChargeAttack', startTick: 2 },
      { id: 'lorin-e', slot: 1, actionId: '1006_10063011_SelfSkill', startTick: 26 },
      { id: 'lorin-a1', slot: 1, actionId: '1006_10061011_BasicAttack', startTick: 50 },
      { id: 'camera-ready', slot: 2, actionId: '1005_10054001_SelfSkill', startTick: 101 },
    ], getDefaultEnemy(), config)
    expect(sim.events[0].weaponResourceBlocked).toBe(true)
    expect(getHudStateAtTick(sim, 11)?.slotResource[0]).toBe(6)
    expect(getHudStateAtTick(sim, 12)?.slotResource[0]).toBe(0)
    expect(getHudStateAtTick(sim, 26)?.slotSecondaryResource[1]).toBe(0)
    expect(sim.events[3].activeBuffs.some((buff) => buff.name === '以退为进')).toBe(true)
    expect(sim.events[4].weaponResourceBlocked).toBeUndefined()
    expect(getHudStateAtTick(sim, 101)?.slotResource[2]).toBe(0)
  })

  it('triggers the rose bonus when a burning hit ignites the flowers and applies the quench crit bonus', () => {
    const team = ['1504', '1004', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
    team.forEach((member) => { member.constellation = 0 })
    const sim = simulateTimeline(team, [
      { id: 'rosy-q', slot: 0, actionId: '1504_15041005_Ultimate', startTick: 0 },
      { id: 'alf-fire', slot: 1, actionId: '1004_10044001_SelfSkill', startTick: 30 },
      { id: 'ashley-q', slot: 2, actionId: '1501_15013001_Ultimate', startTick: 40 },
      { id: 'ashley-a1', slot: 2, actionId: '1501_15011111_BasicAttack', startTick: 65 },
    ], ENEMY_MAP.get(videoReference.enemyId)!, createDefaultFormulaConfig())
    expect(sim.warnings).toEqual([])
    expect(sim.events[1].activeBuffs.some((buff) => buff.id === 'rosy_flower_burst')).toBe(false)
    expect(sim.buffSpans.find((buff) => buff.id === 'rosy_flower_burst')).toMatchObject({
      startTick: 30, endTick: 430, summary: '全队燃烧伤害+15% · 5层 · 40秒',
    })
    expect(sim.events[3].activeBuffs.find((buff) => buff.id === 'ashley_ult_quench')?.summary).toContain('暴击率+35%')
    expect(sim.buffSpans.find((buff) => buff.id === 'alf_passive_霰弹枪')).toBeDefined()
  })

  it('can compact a switch after charge release while keeping the original lane clear', () => {
    const action = ACTION_MAP.get('1501_15012001_ChargeAttack')!
    const config = createDefaultFormulaConfig()
    const duration = getEffectiveDurationTicks(action, config)
    const charge = getChargeDurationTicks(action, duration)
    const steps = [
      { id: 'charge', slot: 1, startTick: 10, actionId: action.id },
      { id: 'switch', slot: 0, startTick: 30, actionId: '1001_10011011_BasicAttack', durationTicksOverride: 2 },
      { id: 'return', slot: 1, startTick: 40, actionId: action.id },
    ]
    expect(action.name.startsWith('蓄力')).toBe(true)
    expect(charge).toBeGreaterThan(0)
    expect(compactRotationSteps(steps, config).map((s) => s.startTick)).toEqual([0, charge + 2, duration])
  })

  it('finds a legal rotation that matches or beats the simulated reference on the same settings', () => {
    const team = videoReference.team as TeamMemberBuild[]
    for (const member of team) {
      expect(member.level).toBe(60)
      expect(getEquippedGear(member).map(({ level }) => level)).toEqual([60, 60, 60, 60])
      expect(REVELATION_MAP.get(member.revelationId!)?.level).toBe(60)
    }
    const enemy = ENEMY_MAP.get(videoReference.enemyId)!
    const config = createDefaultFormulaConfig()
    const horizon = Math.round(videoReference.totalSeconds * 10)
    const referenceSteps = videoReference.steps as RotationStep[]
    const baseline = simulateTimeline(team, referenceSteps, enemy, config, visualEndTickForBattleDuration(referenceSteps, config, horizon))
    expect(baseline.dps).toBe(videoReference.dps)
    expect(baseline.warnings).toEqual([])
    expect(baseline.stunCount).toBe(1)
    const alfCharges = baseline.events.filter(({ actionId, startTick }) =>
      startTick < 189 && actionId === '1004_10042001_full_ChargeAttack')
    expect(alfCharges).toHaveLength(2)
    const ammoClearTick = ACTION_MAP.get(alfCharges[0].actionId)!.weaponResources!
      .find(({ track, set }) => track === 'primary' && set === 0)!.tick!
    for (const charge of alfCharges) {
      expect(charge.stunAfter).toBeGreaterThan(charge.stunBefore)
      expect(getHudStateAtTick(baseline, charge.startTick + ammoClearTick)?.slotResource[charge.slot]).toBe(0)
    }
    const rosyUlt = baseline.events.find(({ actionId }) => actionId === '1504_15041005_Ultimate')!
    expect(rosyUlt.startTick).toBeGreaterThanOrEqual(alfCharges[0].startTick + ammoClearTick)
    expect(rosyUlt.visualStartTick!).toBeLessThan(alfCharges[0].visualEndTick!)
    const ashleyEntrance = baseline.events.find(({ characterId }) => characterId === '1501')!
    expect(ashleyEntrance.startTick).toBeGreaterThanOrEqual(alfCharges[1].endTick)
    const openingBuff = baseline.buffSpans.find(({ id }) => id === 'rosy_floral_rhythm_crit')!
    const openingShot = baseline.events.find(({ actionId }) => actionId === '1504_15044002_SelfSkill')!
    expect(openingBuff.startTick).toBe(openingShot.endTick)
    expect(openingBuff.endTick - openingBuff.startTick).toBe(400)
    expect(openingBuff.summary).toContain('50%')
    expect(openingShot.activeBuffs.some(({ id }) => id === openingBuff.id)).toBe(false)
    expect(baseline.events.some((event) => event.slot !== openingShot.slot &&
      event.activeBuffs.some(({ id }) => id === openingBuff.id))).toBe(true)
    expect(baseline.buffSpans.some(({ id, summary }) => id.startsWith('red_shoes_') && summary.includes('14%'))).toBe(true)
    expect(baseline.buffSpans.map(({ sourceName }) => sourceName)).toEqual(expect.arrayContaining([
      '血洗礼之谜', '石中流火之谜', '求知欲之谜', '镜中你我之谜', '火与烬', '红舞鞋',
    ]))
    const openSkill = baseline.events.find(({ actionId }) => actionId === '1504_15042002_ChargeAttack')!
    expect(openSkill.activeBuffs.some(({ sourceName }) => sourceName === '血洗礼之谜')).toBe(false)
    expect(baseline.events.some(({ slot, activeBuffs }) =>
      slot !== 3 && activeBuffs.some(({ sourceName }) => sourceName === '血洗礼之谜'))).toBe(true)
    const ashleyUlt = baseline.events.find(({ actionId }) => actionId === '1501_15013001_Ultimate')!
    expect(ashleyUlt.activeBuffs.filter(({ sourceName }) => sourceName === '石中流火之谜')).toHaveLength(10)
    const computed = computeTeamStats(team, enemy)
    expect(computed.members.get(3)?.suitThresholdMet).toBe(true)
    const ashleyFinisher = baseline.events.find(({ actionId }) => actionId === '1501_15013002_Ultimate')!
    expect(ashleyFinisher.startTick - ashleyUlt.startTick).toBe(123)
    expect(ashleyFinisher.damage).toBeGreaterThan(0)
    expect(baseline.events.filter((ev) => ev.startTick > ashleyUlt.startTick && ev.startTick < ashleyFinisher.startTick)
      .map(({ shortName }) => shortName)).toEqual([
      '蓄力 强化重击', '爆发普攻', '爆发A2', '爆发A3', '爆发A4',
      '蓄力 强化重击', '爆发普攻', '爆发A2', '爆发A3', '爆发A4',
    ])
    const parry = baseline.events.find(({ actionId }) => actionId === '1004_parry_success')!
    expect(parry.startTick).toBe(alfCharges[1].endTick)
    expect(parry.reactorAfter - parry.reactorBefore).toBeCloseTo(10)
    expect(ashleyEntrance.skillType).toBe('ChainSkill')
    const execution = baseline.events.find(({ stepId }) => stepId === 'fire_21_exec')!
    expect(execution.slot).toBe(ashleyUlt.slot)
    expect(baseline.events.slice(baseline.events.indexOf(execution) + 1).map(({ shortName }) => shortName))
      .toEqual(['奇袭', '射击1', '射击2', 'A5', '射击3', '射击1', '射击2', 'A5', '射击3'])
    const recoveryHud = getHudStateAtTick(baseline, horizon - 1)!
    expect(recoveryHud.enemyStunRecovering).toBe(true)
    expect(recoveryHud.enemyVulnerabilityPct).toBeGreaterThan(100)
    expect(getHudStateAtTick(baseline, horizon)).toMatchObject({ enemyStunned: false, enemyVulnerabilityPct: 100 })
    const results = searchTeamRotations(team, enemy, config, videoReference.totalSeconds)
    expect(results[0].timeline.totalDamage).toBeGreaterThanOrEqual(baseline.totalDamage)
    expect(results[0].timeline.buffSpans.some(({ id }) => id === 'rosy_floral_rhythm_crit')).toBe(true)
    expect(results[0].steps.map((step) => step.actionId)).not.toEqual(videoReference.steps.map((step) => step.actionId))
    expect(results.every((result) => result.timeline.totalTicks === horizon && !result.timeline.warnings.length)).toBe(true)
    expect(results[0].steps.every(({ timeBasis }) => timeBasis === 'display')).toBe(true)
    expect(simulateTimeline(team, results[0].steps, enemy, config, results[0].timeline.visualTotalTicks).dps).toBe(results[0].timeline.dps)
  }, 20000)

  it('considers the full team buff from Rosy’s legal E follow-up in the default stun-cycle search', () => {
    const enemy = ENEMY_MAP.get(videoReference.enemyId)!
    const team = videoReference.team as TeamMemberBuild[]
    const [best] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'stun_cycle')
    expect(best.stunCycleCompleted).toBe(true)
    expect(best.timeline.warnings).toEqual([])
    const shotIndex = best.timeline.events.findIndex(({ actionId }) => actionId === '1504_15044002_SelfSkill')
    expect(shotIndex).toBeGreaterThan(0)
    const shot = best.timeline.events[shotIndex]
    const skill = best.timeline.events[shotIndex - 1]
    expect(skill.actionId).toBe('1504_15042002_ChargeAttack')
    expect(shot.startTick).toBeGreaterThanOrEqual(skill.endTick)
    const buff = best.timeline.buffSpans.find(({ id }) => id === 'rosy_floral_rhythm_crit')
    expect(buff).toMatchObject({
      startTick: shot.endTick, endTick: shot.endTick + 400,
      summary: '全队暴击伤害+50% · 40秒',
    })
    expect(best.timeline.events.some(({ slot, damage, activeBuffs }) =>
      slot !== shot.slot && damage > 0 && activeBuffs.some(({ id }) => id === buff?.id))).toBe(true)
    const quench = best.timeline.events.find(({ actionId }) => actionId === '1501_15013001_Ultimate')!
    const finisher = best.timeline.events.find(({ actionId }) => actionId === '1501_15013002_Ultimate')!
    expect(finisher.startTick - quench.startTick).toBe(123)
    expect(finisher.selfCheckNote).toContain('自动触发')
    expect(best.timeline.events.filter(({ slot, startTick }) =>
      slot !== quench.slot && startTick >= quench.endTick && startTick < finisher.startTick)).toEqual([])
    expect(best.timeline.events.filter(({ slot, startTick, actionId, damage }) =>
      slot === quench.slot && startTick >= quench.endTick && startTick < finisher.startTick &&
      ACTION_MAP.get(actionId)?.ashleyMode === 'flare' && damage > 0)).not.toHaveLength(0)
  }, 20000)

  it('blocks dry shots, applies timed weapon resources, and separates Ashley’s two ultimate casts', () => {
    const enemy = ENEMY_MAP.get(videoReference.enemyId)!
    const config = createDefaultFormulaConfig()
    const team = videoReference.charIds.map((id, slot) => createDefaultMemberBuild(slot, id))
    const shots = Array.from({ length: 7 }, (_, n) => ({
      id: `shot-${n}`, slot: 0, actionId: '1001_10011051_BasicAttack', startTick: n * 10,
    }))
    const shotSimulation = simulateTimeline(team, shots, enemy, config)
    expect(getHudStateAtTick(shotSimulation, 0)?.slotSecondaryResource[0]).toBe(5)
    expect(getHudStateAtTick(shotSimulation, 1)?.slotResource[0]).toBe(0)
    expect(getHudStateAtTick(shotSimulation, 2)?.slotResource[0]).toBe(10)
    expect(getHudStateAtTick(shotSimulation, 60)?.slotSecondaryResource[0]).toBe(0)
    expect(shotSimulation.events.at(-1)).toMatchObject({ damage: 0, weaponResourceBlocked: true, warnings: ['子弹不足（0/1）'] })
    expect(getAllowedForegroundActionsAtTick(team, shots, enemy, config, 0, 70)
      .find(({ action }) => action.id === shots[0].actionId)?.allowed).toBe(false)

    const alfCombo = simulateTimeline(team, [
      { id: 'alf-e', slot: 2, actionId: '1004_10044001_SelfSkill', startTick: 0 },
      { id: 'alf-e2', slot: 2, actionId: '1004_10044004_ChargeAttack', startTick: 10 },
      { id: 'alf-heavy', slot: 2, actionId: '1004_10042001_ChargeAttack', startTick: 22 },
    ], enemy, config)
    expect(alfCombo.warnings).toEqual([])
    expect(Math.floor(getHudStateAtTick(alfCombo, 26)!.slotResource[2])).toBe(4)
    expect(Math.floor(getHudStateAtTick(alfCombo, 27)!.slotResource[2])).toBe(3)

    const timeline = simulateTimeline(team, [
      { id: 'alf-e', slot: 2, actionId: '1004_10044001_SelfSkill', startTick: 0 },
      { id: 'alf-e2', slot: 2, actionId: '1004_10044004_ChargeAttack', startTick: 10 },
      { id: 'alf-q', slot: 2, actionId: '1004_10044002_Ultimate', startTick: 22 },
      { id: 'ashley-q', slot: 1, actionId: '1501_15013001_Ultimate', startTick: 50 },
      { id: 'ashley-q2', slot: 1, actionId: '1501_15013002_Ultimate', startTick: 90 },
    ], enemy, config)
    expect(Math.floor(getHudStateAtTick(timeline, 11)!.slotResource[2])).toBe(5)
    expect(Math.floor(getHudStateAtTick(timeline, 12)!.slotResource[2])).toBe(4)
    expect(getHudStateAtTick(timeline, 22)?.slotResource[2]).toBe(6)
    expect(getHudStateAtTick(timeline, 70)?.slotResource[1]).toBeCloseTo(10.3)
    expect(getHudStateAtTick(timeline, 90)?.slotResource[1]).toBe(0)
    expect(timeline.events.at(-1)).toMatchObject({ ultBefore: 0, ultAfter: 0, warnings: [] })
    expect(timeline.events.at(-1)?.damage).toBeGreaterThan(0)
  })

  it('uses battle-clock action lengths and one Ashley finisher for both trigger timings', () => {
    const enemy = ENEMY_MAP.get(videoReference.enemyId)!
    const config = createDefaultFormulaConfig()
    const team = [createDefaultMemberBuild(0, '1501')]
    const opener = { id: 'q1', slot: 0, actionId: '1501_15013001_Ultimate', startTick: 0 }
    const auto = { id: 'auto-q2', slot: 0, actionId: '1501_15013002_Ultimate', startTick: 123 }
    const rosy = ACTION_MAP.get('1504_15041005_Ultimate')!
    expect(getEffectiveDurationTicks(rosy, config)).toBe(0)
    expect(getEffectiveDurationTicks(rosy, { ...config, durationOverrides: { [rosy.id]: 1 } })).toBe(1)
    expect(ACTIONS_BY_CHAR.get('1501')?.filter(({ skillType }) => skillType === 'Ultimate')
      .map(({ id }) => id)).toEqual([opener.actionId, auto.actionId])
    const result = simulateTimeline(team, [opener, auto], enemy, config)
    expect(result.warnings).toEqual([])
    expect(result.events[0].durationTicks).toBe(3)
    expect(result.events[1]).toMatchObject({
      actionName: '共燃于烬', durationTicks: 24, selfCheckNote: '共燃于烬在淬火结束时自动触发',
    })
    expect(result.events[1].damage).toBeGreaterThan(0)
    expect(getAllowedForegroundActionsAtTick(team, [opener], enemy, config, 0, 123)
      .find(({ action }) => action.id === auto.actionId)?.allowed).toBe(true)
    const legacy = simulateTimeline(team, [opener, { ...auto, actionId: '1501_15013003_Ultimate' }], enemy, config)
    expect(legacy.events[1]).toEqual(result.events[1])
    const manual = { ...auto, id: 'manual-q2', startTick: 65 }
    const duplicate = simulateTimeline(team, [opener, manual, auto], enemy, config)
    expect(duplicate.events[1].selfCheckNote).toBeUndefined()
    expect(duplicate.events[1].damage).toBeGreaterThan(0)
    expect(duplicate.events[2].weaponResourceBlocked).toBe(true)
  })

  it('lists character-specific inputs and counts limited and standard character costs separately', () => {
    expect(CHARACTERS.every((character) => getCharacterComboGuides(character.id).length > 0)).toBe(true)
    expect(getCharacterComboGuides('1004')[0]).toMatchObject({
      name: 'EE 派生重击',
      steps: [['E', '霰弹起手'], ['E', '霰弹派生'], ['Shift / 右键', '派生射击'], ['长按左键', '蓄力重击']],
    })
    expect(ACTION_MAP.get('1004_10044004_ChargeAttack')?.skillType).toBe('SelfSkill')
    expect(ACTION_MAP.get('1004_10042001_ChargeAttack')?.skillType).toBe('SelfSkill')
    expect(ACTION_MAP.get('1504_15042002_ChargeAttack')?.skillType).toBe('SelfSkill')
    expect(ACTION_MAP.get('1504_15042003_SelfSkill')?.skillType).toBe('BasicAttack')
    expect(getCharacterComboGuides('1504')[0].steps.at(-1)).toEqual(['长按左键', '强化射击'])
    expect(getCharacterComboGuides('1504')[1].steps.at(-1)).toEqual(['Q', '绝技'])

    const team = ['1501', '1504', '1502', '1503'].map((id, slot) => ({
      ...createDefaultMemberBuild(slot, id), constellation: 0, motiveId: null,
    }))
    team[1].constellation = 1
    team[2].constellation = 2
    expect(computeTeamInvestmentCost(team)).toMatchObject({ goldCost: 7, limitedGold: 3, standardGold: 4 })
    expect(CHARACTER_MAP.get('1505')?.banner).toBe('standard')
  })

  it('ends a stun cycle at the first recovery boundary, preserving the idle tail and execution lock', () => {
    const team = createDefaultTeam()
    const enemy = { ...getDefaultEnemy(), maxStun: 1500 }
    const result = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'stun_cycle')[0]
    expect(result.stunCycleCompleted).toBe(true)
    expect(result.timeline.stunCount).toBe(1)
    expect(result.timeline.warnings).toEqual([])
    const { totalTicks } = result.timeline
    expect(getHudStateAtTick(result.timeline, totalTicks - 1)?.enemyStunRecovering).toBe(true)
    expect(getHudStateAtTick(result.timeline, totalTicks)?.enemyStunned).toBe(false)
  })

  it('ranks owned suit alternatives by rotation damage instead of list order', () => {
    const box = createStarterPlayerBox()
    box.characters = box.characters.filter((item) => item.characterId === '1001')
    box.availableSuitIds = ['8', '13']
    const config = createDefaultFormulaConfig()
    const enemy = getDefaultEnemy()
    const request = { box, enemyId: enemy.id, targetDurationSec: 30, formulaConfig: config,
      lockedCharacterIds: ['1001'], bannedCharacterIds: [], enforceUniqueGear: true, topK: 1 }
    const [candidate] = optimizeFromPlayerBox(request).candidates
    expect(candidate.team[0].suitId).toBe('13')
    expect(candidate.timeline.warnings).toEqual([])
  }, 15000)

  it('rechecks owned suits after the final warehouse rotation and distinguishes an unrepeatable swap', () => {
    const box = createStarterPlayerBox()
    const ids = ['1001', '1004', '1505', '1009']
    box.characters = ids.map((characterId) => ({
      characterId, level: 60, constellation: characterId === '1001' ? 2 : 0, skillLevel: 10,
    }))
    box.motives = MOTIVES.map(({ id, rarity }) => ({ uid: id, motiveId: id, refinement: rarity <= 3 ? 5 : 1 }))
    const enemy = ENEMY_MAP.get('boss_cinderella_9001')!
    const formulaConfig = createDefaultFormulaConfig()
    const [candidate] = optimizeFromPlayerBox({
      box, enemyId: enemy.id, lockedCharacterIds: ids, bannedCharacterIds: [],
      topK: 1, enforceUniqueGear: true, formulaConfig, duration: 'repeatable', rotationPolicy: 'damage',
    }).candidates
    const { team, timeline, steps, rotationSettings } = candidate
    const endTick = visualEndTickForBattleDuration(steps, formulaConfig, timeline.totalTicks)
    expect(timeline.rotationBalance?.sustainable).toBe(true)
    for (const member of team) {
      for (const suitId of box.availableSuitIds) {
        if (suitId === member.suitId) continue
        const swapped = { ...member }
        equipGear(swapped, getStandardSuitGear(suitId))
        const trial = replayRotation(team.map((entry) => entry === member ? swapped : entry), steps, enemy,
          formulaConfig, endTick, rotationSettings)
        const recovery = getFirstStunRecoveryEndTick(trial.snapshots)
        expect(compareRotationResults({ timeline: trial, stunCycleCompleted: recovery > 0 && recovery <= trial.totalTicks },
          candidate), `${member.characterId} / ${suitId}`).toBeGreaterThanOrEqual(0)
      }
    }

    const slot = team.find(({ characterId }) => characterId === '1009')!.slot
    const rank = rankLoadoutForSlot({
      team, slot, steps, enemy, formulaConfig, endTick, rotationSettings,
      suitInventory: {
        mode: 'exact', availableSuitIds: [], enforceUniqueGear: true,
        exactGears: getStandardSuitGear('2').map(({ id }) => ({ uid: id, gearId: id })),
      },
    })!
    const service = rank.suits.find(({ id }) => id === '2')!
    expect(service.dps).toBeGreaterThan(rank.baselineDps)
    expect(service.rotationCheck).toMatchObject({
      label: '循环自检未通过', detail: expect.stringContaining('咯噔队长 绝技 Q: 绝技能量不足'),
    })
    expect(service.stockIssue).toBeTruthy()
    expect(rank.bestLoadout.suitId).not.toBe('2')
  }, 90_000)

  it('replays fixed per-piece stats, ignores saved rolls and activates a suit at four pieces', () => {
    const member = createDefaultMemberBuild(0, '1001')
    const gear = GEAR_MAP.get('71705011')!
    expect(gear.name).toBe('君主即是国家')
    expect(gear.main.find(({ key }) => key === 'flatDef')?.value).toBeCloseTo(114.6552)
    expect(gear.sub.find(({ key }) => key === 'hpPct')?.value).toBeCloseTo(0.104232)

    const legacy = { ...member, suitId: '1', suitPieceCount: 2, substats: { critRate: 30 } }
    const explicit = { ...member, gearIds: ['71805011', '71805012'] }
    expect(getEquippedGear(legacy).map(({ id }) => id)).toEqual(explicit.gearIds)
    const calc = (build: typeof member) => computeTeamStats([build], getDefaultEnemy()).members.get(0)!
    expect(calc(legacy).stats).toEqual(calc(explicit).stats)
    expect(calc(explicit).activeSuitId).toBeUndefined()
    expect(calc({ ...member, gearIds: ['71805011', '71805012', '71805013', '71805014'] }).activeSuitId).toBe('1')
    expect(calc({ ...member, gearIds: ['71805011', '71805012', '71805013', '71805024'] }).activeSuitId).toBeUndefined()

    const withoutGear = calc({ ...member, gearIds: [] }).stats
    const fireAndEmbers = calc({ ...member, suitId: '13', suitPieceCount: 4 }).stats
    expect(fireAndEmbers.allDmg - withoutGear.allDmg).toBeCloseTo(0.15)
    expect(fireAndEmbers.elemDmg['重力']).toBe(withoutGear.elemDmg['重力'])
  })

  it('applies a single recorded revelation note and respects character-specific skill bonuses', () => {
    const member = createDefaultMemberBuild(0, '1001')
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()
    const stats = (build: typeof member) => computeTeamStats([build], enemy).members.get(0)!.stats
    expect(stats({ ...member, revelationAffixId: '2' }).atkPct - stats(member).atkPct).toBeCloseTo(0.14)
    const changed = { ...member, revelationId: '72805195' }
    expect(stats({ ...changed, revelationAffixId: '2' }).atkPct - stats(changed).atkPct).toBeCloseTo(0.14)
    expect(stats({ ...member, revelationId: null, revelationAffixId: '2' }))
      .toEqual(stats({ ...member, revelationId: null }))

    const actionId = '1001_10011011_BasicAttack'
    const steps = [{ id: 'basic', slot: 0, startTick: 0, actionId }]
    const effectiveScale = (build: typeof member) => simulateTimeline([build], steps, enemy, config).events[0].breakdown.effectiveScale
    const withNote = { ...member, revelationAffixId: '19' }
    expect(effectiveScale(withNote)).toBeGreaterThan(effectiveScale(member))
    expect(effectiveScale(withNote)).toBe(effectiveScale({
      ...member, skillLevels: { ...member.skillLevels, basic: member.skillLevels.basic + 3 },
    }))
    const unrelatedNote = { ...member, revelationAffixId: '29' }
    expect(effectiveScale(unrelatedNote)).toBe(effectiveScale(member))
  })

  it('applies the coin motive opening bonus to active hits for 40s', () => {
    const team = createDefaultTeam()
    team[0].motiveId = '12031001'
    team[0].motiveRefinement = 1
    const action = ACTIONS_BY_CHAR.get(team[1].characterId!)!.find((item) => item.skillType === 'BasicAttack' && item.ultGain > 0)!
    const config = createDefaultFormulaConfig()
    const enemy = ENEMY_MAP.get('standard_boss_80')!
    const firstHitOffset = Math.min(...(action.directHitTimings?.map(({ tick }) => tick) ?? [0]))
    const steps = [399 - firstHitOffset, 420].map((startTick) => ({ id: String(startTick), slot: 1, actionId: action.id, startTick }))
    const withCoin = simulateTimeline(team, steps, enemy, config)
    expect(withCoin.buffSpans).toContainEqual(expect.objectContaining({
      sourceName: '硬币之谜', sourceSlot: 0, startTick: 0, endTick: 400, targetSlot: 'team',
    }))
    expect(withCoin.events[0].activeBuffs.some(({ sourceName }) => sourceName === '硬币之谜')).toBe(true)
    expect(withCoin.events[1].activeBuffs.some(({ sourceName }) => sourceName === '硬币之谜')).toBe(false)
    team[0].motiveId = null
    const withoutCoin = simulateTimeline(team, steps, enemy, config)
    const firstWith = withCoin.events[0].ultAfter - withCoin.events[0].ultBefore
    const firstWithout = withoutCoin.events[0].ultAfter - withoutCoin.events[0].ultBefore
    const secondWith = withCoin.events[1].ultAfter - withCoin.events[1].ultBefore
    expect(firstWith).toBeGreaterThan(firstWithout)
    expect(secondWith).toBeCloseTo(firstWithout, 0)
    expect(getHudStateAtTick(withCoin, 399)?.slotUlt[0]).toBe(getHudStateAtTick(withoutCoin, 399)?.slotUlt[0])
  })
})
