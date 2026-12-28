import { describe, expect, it } from 'vitest'
import warehouseUltimate from './fixtures/warehouse-ultimate-insertion.json'
import {
  ACTION_MAP,
  ACTIONS_BY_CHAR,
  alignCoaxialSwitches,
  buildTimelineCardLayout,
  buildVisualTimeline,
  calculationTickFromVisual,
  canAutoScheduleAction,
  clipTimelineToEnemyKill,
  compareRotationResults,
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
  RESONANCE_SPECS,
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
  getChargeDurationTicks,
  getCharacterComboGuides,
  getCharacterSingleActionGuides,
  getDefaultEnemy,
  getResonanceResistanceMultiplier,
  getEffectiveDurationTicks,
  getHudStateAtTick,
  getDamageAtVisualTick,
  getStandardSuitGear,
  moveSelectedStepEarlier,
  normalizeRotationSteps,
  optimizeFromPlayerBox,
  optimizeTeamCatalysts,
  prepareInsertionTick,
  previewCharacterCombo,
  rankLoadoutForSlot,
  replayRotation,
  searchTeamRotations,
  simulateStrategy,
  simulateTimeline,
  summarizeRotation,
  trunc4,
  visualEndTickForBattleDuration,
  visualTickFromCalculation,
} from '../src/index'
import type { EnemyDef, RotationStep, StatMap, StrategySimulationResult, TeamMemberBuild } from '../src/types'
import { addPursuit, estimateActionStunGain, getFirstStunEndTick, getHitResonanceGain, getResonanceEfficiencyMultiplier } from '../src/stun'

it('keeps five display ticks for a short Q without overlapping the next skill or claiming a time stop', () => {
  const team = [createDefaultMemberBuild(0, '1007')]
  const config = createDefaultFormulaConfig()
  const q = { id: 'q', slot: 0, actionId: '1007_10073001_Ultimate', startTick: 0, timeBasis: 'display' } as const
  const skill = { id: 'e', slot: 0, actionId: '1007_10074001_SelfSkill', startTick: 0, timeBasis: 'display' } as const
  const rotation = simulateTimeline(team, [q, skill], { ...getDefaultEnemy(), initialFullUlt: true }, config)
  const layout = buildTimelineCardLayout(rotation.events)
  expect(rotation.timeStopIntervals).toEqual([])
  expect(rotation.events[0].durationTicks).toBe(0)
  expect(rotation.events[1].startTick).toBe(0)
  expect(layout.cards.get('q')).toEqual({ start: 0, width: 5 })
  expect(layout.cards.get('e')?.start).toBe(5)
  expect(layout.fromCanvas(5)).toBe(0)
})

it('keeps the full card for a lethal charged shot without moving the kill marker', () => {
  const team = [createDefaultMemberBuild(0, '1001')]
  const config = { ...createDefaultFormulaConfig(), initialRotationResources: { '1001': { primary: 100 } } }
  const shot = { id: 'shot', slot: 0, actionId: '1001_10014001_SelfSkill', startTick: 10, timeBasis: 'display' } as const
  const rotation = replayRotation(team, [shot], { ...getDefaultEnemy(), maxHp: 1 }, config, 0,
    { mode: 'single', stopAtKill: true })
  expect(rotation.enemyKill?.tick).toBe(20)
  expect(rotation.events[0].durationTicks).toBe(10)
  expect(rotation.timeStopIntervals).toEqual([])
  const layout = buildTimelineCardLayout(rotation.events)
  expect(layout.cards.get('shot')).toEqual({ start: 10, width: getEffectiveDurationTicks(ACTION_MAP.get(shot.actionId)!, config) })
  expect(layout.toCanvas(rotation.enemyKill!.tick!)).toBe(20)
  expect(summarizeRotation(team, rotation).members[0].actions[0]).toMatchObject({ fieldSeconds: 1, directDamage: 1 })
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
      expect(option.steps ?? candidate.steps).toEqual(candidate.steps)
    }
  } finally {
    ENEMY_MAP.delete(enemy.id)
  }
})

it('excludes enemy-triggered moves from search without removing ordinary combo branches', () => {
  const blocked = ['1505_parry_success', '1505_perfect_dodge', '1004_10041002_BasicAttack',
    '1505_15056001_Execution', '1006_10066011_Execution']
  for (const id of blocked) expect(canAutoScheduleAction(ACTION_MAP.get(id)!)).toBe(false)
  for (const id of ['1009_10091021_BasicAttack', '1005_10051031_BasicAttack', '1004_10042002_ChargeAttack', '1009_10095001_Execution']) {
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
    goldCost: 6, limitedGold: 5, standardGold: 1, unclassifiedMotiveCount: 0,
  })
})

it('counts public-release standard characters and motives using their pool categories', () => {
  const team = [
    { ...createDefaultMemberBuild(0, '1507'), constellation: 2, motiveId: '12053003', motiveRefinement: 2 },
    { ...createDefaultMemberBuild(1, '1509'), constellation: 0, motiveId: '12055002', motiveRefinement: 1 },
    { ...createDefaultMemberBuild(2, '1504'), constellation: 1, motiveId: '12055001', motiveRefinement: 2 },
  ]
  expect(computeTeamInvestmentCost(team)).toMatchObject({ goldCost: 11, limitedGold: 4, standardGold: 7 })
})

it('waives one standard gold for Cynthia and one for Midnight Dream across the whole team', () => {
  const cynthia = { ...createDefaultMemberBuild(0, '1505'), constellation: 0, motiveId: '12056001', motiveRefinement: 1 }
  expect(computeTeamInvestmentCost([cynthia])).toMatchObject({ standardGold: 0, goldCost: 0 })
  const extraMotive = { ...createDefaultMemberBuild(1, '1001'), motiveId: '12056001', motiveRefinement: 1 }
  expect(computeTeamInvestmentCost([{ ...cynthia, constellation: 2, motiveRefinement: 3 }, extraMotive]))
    .toMatchObject({ standardGold: 5, goldCost: 5, limitedGold: 0 })
})

it('keeps motive gold independent of the wearer, including all six exchanges', () => {
  const exchangeMotives = ['12051003', '12052002', '12053002', '12054001', '12055003', '12056002']
  for (const characterId of ['1003', '1504', '1001']) {
    const base = { ...createDefaultMemberBuild(0, characterId), constellation: 0, motiveId: null }
    const cost = computeTeamInvestmentCost([base])
    for (const motiveId of exchangeMotives) {
      const exchange = computeTeamInvestmentCost([{ ...base, motiveId, motiveRefinement: 5 }])
      expect(exchange).toMatchObject({ limitedGold: cost.limitedGold, standardGold: cost.standardGold,
        unclassifiedMotiveCount: 0 })
    }
    const limited = computeTeamInvestmentCost([{ ...base, motiveId: '12055001', motiveRefinement: 2 }])
    expect(limited).toMatchObject({ limitedGold: cost.limitedGold + 2, standardGold: cost.standardGold })
    const standard = computeTeamInvestmentCost([{ ...base, motiveId: '12055002', motiveRefinement: 2 }])
    expect(standard).toMatchObject({ limitedGold: cost.limitedGold, standardGold: cost.standardGold + 2 })
  }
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

it('reports a weapon resource deficit within the requested repeatable round', () => {
  const team = [createDefaultMemberBuild(0, '1003')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000 }
  const config = createDefaultFormulaConfig()
  const steps = [{ id: 'buff', slot: 0, actionId: '1003_10032011_SelfSkill', startTick: 0 }]
  const settings = { mode: 'repeatable' } as const
  const result = replayRotation(team, steps, enemy, config, 0, settings)
  expect(result.rotationBalance?.sustainable).toBe(false)
  expect(result.events.map(({ stepId }) => stepId)).toEqual(['buff'])
  expect(result.totalTicks).toBe(result.events[0].endTick)
})

it('accepts a late ultimate when the next round can fund it before casting', () => {
  const team = [createDefaultMemberBuild(0, '1001')]
  const enemy = { ...getDefaultEnemy(), initialFullUlt: true, maxStun: 100_000 }
  const config = createDefaultFormulaConfig()
  const charge = Array.from({ length: 55 }, (_, i) => ({
    id: `charge_${i}`, slot: 0, actionId: '1001_10011091_BasicAttack', startTick: 20 * i,
  }))
  const q = { id: 'q', slot: 0, actionId: '1001_10013001_Ultimate', startTick: 1100 }
  const settings = { mode: 'repeatable' } as const
  const result = replayRotation(team, [...charge, q], enemy, config, 0, settings)
  expect(result.rotationBalance).toMatchObject({ sustainable: true, repeatability: { rounds: 2, warnings: [] } })
  expect(result.rotationBalance?.resources).toContainEqual(expect.objectContaining({ resource: 'ultimate', start: 120, end: 0 }))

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

it('reports the outgoing reactor shortfall in an older warehouse axis', () => {
  const { enemyId, battleEndTick } = warehouseUltimate
  const team = warehouseUltimate.team as TeamMemberBuild[]
  const enemy = ENEMY_MAP.get(enemyId)!
  const config = createDefaultFormulaConfig()
  // This captured axis predates the continuous hold's switch lock.
  const steps = normalizeRotationSteps(warehouseUltimate.steps as RotationStep[], config)
  const rotationSettings = { mode: 'repeatable' } as const
  const result = replayRotation(team, steps, enemy, config,
    visualEndTickForBattleDuration(steps, config, battleEndTick), rotationSettings)
  expect(result.warnings).toContainEqual(expect.objectContaining({ stepId: 'search_11',
    message: expect.stringContaining('咯噔队长反应釜未满') }))
  expect(result.rotationBalance?.sustainable).toBe(false)
})

it('reports the first-round shortfall when switching into a public chain skill with an empty outgoing reactor', () => {
  const team = ['1003', '1001'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const steps = [{ id: 'chain', slot: 1, actionId: '1001_10017001_ChainSkill', startTick: 0 }]
  const result = replayRotation(team, steps, getDefaultEnemy(), createDefaultFormulaConfig(), 0, { mode: 'repeatable' })
  expect(result.warnings).toContainEqual(expect.objectContaining({ stepId: 'chain',
    message: expect.stringContaining('法索反应釜未满') }))
  expect(result.rotationBalance).toMatchObject({ sustainable: false, repeatability: { rounds: 1, warnings: result.warnings } })
})

it('looks for a repeatable resource round on a pure-damage team, even if it can break the enemy', () => {
  const team = ['1001', '1008', '1003'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const enemy = { ...getDefaultEnemy(), maxStun: 50, stunDurationSec: 105, initialFullUlt: false }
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

it('compares another member’s entry alongside the optimized catalyst loadout', () => {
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
    formulaConfig: {
      ...createDefaultFormulaConfig(),
      initialRotationResources: { '1001': { reactor: 100 }, '1008': { reactor: 100 } },
      maxTeamCatalystPower: 8,
    },
  }
  const [base] = optimizeFromPlayerBox(request).candidates
  expect(base.timeline.events.some(({ characterId, skillType }) => characterId === '1008' && skillType === 'ChainSkill')).toBe(false)
  box.availableCatalystIds = ['21501001', '21501003', '21501005', '21501006']
  const [tuned] = optimizeFromPlayerBox(request).candidates
  expect(tuned.timeline.warnings).toEqual([])
  expect(tuned.timeline.events.find(({ characterId, skillType }) => characterId === '1008' && skillType === 'ChainSkill'))
    .toMatchObject({ reactorPayment: { characterName: '侦探', before: 100 } })
  expect(tuned.timeline.events.some(({ activeBuffs }) => activeBuffs.some(({ id }) => id.startsWith('catalyst_')))).toBe(true)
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

  it('omits E7 hit fragments and preserves the legitimate E resource spend', () => {
    const config = createDefaultFormulaConfig()
    for (const id of ['1007', '1008']) {
      const team = [createDefaultMemberBuild(0, id)]
      const fragment = `${id}_${id}4001_BasicAttack`
      expect(ACTION_MAP.has(fragment)).toBe(false)
      const result = simulateTimeline(team, [{ id: 'old', slot: 0, actionId: fragment, startTick: 0 }],
        getDefaultEnemy(), config)
      expect(result.events).toEqual([])
      expect(result.totalDamage).toBe(0)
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

it('keeps the public Rosy dodge counter out of automatic rotations', () => {
  const team = [createDefaultMemberBuild(0, '1504')]
  const options = getAllowedForegroundActionsAtTick(team, [], getDefaultEnemy(), createDefaultFormulaConfig(), 0, 0)
  const counter = options.find(({ action }) => action.id === '1504_15042003_SelfSkill')!
  expect(counter.action).toMatchObject({ skillId: '15042004', requiresEnemyAttack: true })
  expect(canAutoScheduleAction(counter.action)).toBe(false)
})

it('settles Bentham’s seven-hit Zero Degree after the charged attack fills the gauge', () => {
  const build = { ...createDefaultMemberBuild(0, '1008'), level: 80, enableTalents: true, constellation: 0,
    motiveId: null, suitId: null, gearIds: [], revelationId: null, catalystIds: [] }
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 900 }
  const config = { ...createDefaultFormulaConfig(), initialRotationResources: { '1008': { primary: 6 } } }
  const steps = [{ id: 'charge', slot: 0, actionId: '1008_10082004_6_ChargeAttack', startTick: 0 }]
  const replay = simulateTimeline([build], steps, enemy, config, 80)
  expect(replay.warnings).toEqual([])
  const [zeroDegree] = replay.resonances
  expect(zeroDegree.effectName).toBe('零度')
  expect(zeroDegree.triggerTick).toBeGreaterThan(steps[0].startTick)
  expect(zeroDegree.hits.map(({ tick }) => tick - zeroDegree.triggerTick)).toEqual([5, 8, 11, 14, 17, 20, 23])
  expect(zeroDegree.damage).toBe(zeroDegree.hits.reduce((total, hit) => total + hit.damage, 0))
  expect(zeroDegree.panel.attack).toBeGreaterThan(0)
})

it('discharges Superconduct on positive hits in its ten-second window and stops after five', () => {
  const team = [createDefaultMemberBuild(0, '1006'), createDefaultMemberBuild(1, '1004')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100000, resonanceThreshold: 30 }
  const config = createDefaultFormulaConfig()
  const trigger = { id: 'trigger', slot: 0, actionId: '1006_10061011_BasicAttack', startTick: 0 }
  const attack = (startTick: number) => ({ id: `attack-${startTick}`, slot: 1,
    actionId: '1004_10041011_BasicAttack', startTick })
  const parry = (startTick: number) => ({ id: `parry-${startTick}`, slot: 1, actionId: '1004_parry_success', startTick })
  const replay = (steps: RotationStep[]) => simulateTimeline(team, [trigger, ...steps], enemy, config, 130)
  expect(replay([parry(20)]).resonances[0]).toMatchObject({ effectName: '超导', damage: 0, hits: [] })
  const partial = replay([attack(90), attack(110)])
  const electro = partial.resonances[0]
  const firstFireHit = partial.events[1].directHits![0].tick
  const firstFireBursts = partial.resonances.filter(({ element, triggerTick }) => element === '燃烧' && triggerTick === firstFireHit)
  expect(electro.hits.map(({ tick }) => tick)).toEqual([firstFireHit, ...firstFireBursts.flatMap(({ hits }) => hits.map(({ tick }) => tick))])
  expect(electro.hits[0].effectiveScale).toBeCloseTo(0.936315, 3)
  expect(electro.damage).toBeGreaterThan(0)
  const full = replay([10, 25, 40, 55, 70, 85].map(attack))
  expect(full.resonances[0].hits).toHaveLength(5)
  expect(full.resonances[0].hits.at(-1)!.tick).toBeLessThan(full.events.at(-1)!.startTick)
})

it('counts delayed elemental resonance hits toward Superconduct without re-triggering itself', () => {
  const team = [createDefaultMemberBuild(0, '1006'), createDefaultMemberBuild(1, '1008')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 30 }
  const result = simulateTimeline(team, [
    { id: 'overload', slot: 0, actionId: '1006_10061011_BasicAttack', startTick: 0 },
    { id: 'freeze', slot: 1, actionId: '1008_10081011_BasicAttack', startTick: 10 },
  ], enemy, createDefaultFormulaConfig(), 60)
  const overload = result.resonances.find(({ element }) => element === '电激')!
  const freezeHits = result.resonances.filter(({ element }) => element === '凝结')
    .flatMap(({ hits }) => hits.map(({ tick }) => tick)).sort((a, b) => a - b)
  expect(overload.hits.map(({ tick }) => tick)).toEqual([
    result.events[1].directHits![0].tick,
    ...freezeHits.slice(0, 4),
  ])
})

it('counts untimed direct hit segments but skips damage over time for Superconduct', () => {
  const team = [createDefaultMemberBuild(0, '1006'), createDefaultMemberBuild(1, '1004')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 30 }
  const source = ACTION_MAP.get('1004_10041011_BasicAttack')!
  const action: typeof source = { ...source, id: 'test-untimed-direct', hitCount: 2, resonanceGain: 0,
    directHitTimings: undefined, buildupHits: [[0, 0, 1], [0, 0, 1]] }
  const dot = { ...action, id: 'test-dot', pipeline: 'normal_dot' as const }
  ACTION_MAP.set(action.id, action)
  ACTION_MAP.set(dot.id, dot)
  try {
    const result = simulateTimeline(team, [
      { id: 'overload', slot: 0, actionId: '1006_10061011_BasicAttack', startTick: 0 },
      { id: 'dot', slot: 1, actionId: dot.id, startTick: 10 },
      { id: 'direct', slot: 1, actionId: action.id, startTick: 25 },
    ], enemy, createDefaultFormulaConfig(), 60)
    expect(result.events[1].damage).toBeGreaterThan(0)
    expect(result.resonances[0].hits.map(({ tick }) => tick)).toEqual([25, 25])
  } finally {
    ACTION_MAP.delete(action.id)
    ACTION_MAP.delete(dot.id)
  }
})

it('spreads field resonance over its configured ticks and credits only landed pulses', () => {
  const team = [createDefaultMemberBuild(0, '1009')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 300 }
  const config = createDefaultFormulaConfig()
  const step = { id: 'shot', slot: 0, actionId: '1009_10093011_SelfSkill', startTick: 0, durationTicksOverride: 25 }
  const complete = simulateTimeline(team, [step], enemy, config, 100)
  const short = simulateTimeline(team, [step], enemy, config, 25)
  expect(complete.resonances[0].hits).toHaveLength(3)
  expect(short.resonances[0].hits).toEqual(complete.resonances[0].hits.filter(({ tick }) => tick <= short.totalTicks))
  expect(short.resonanceDamage).toBeLessThan(complete.resonanceDamage)
  const first = complete.resonances[0].hits[0]
  expect(getDamageAtVisualTick(complete, first.visualTick - 1)).toBe(complete.directDamage)
  expect(getDamageAtVisualTick(complete, first.visualTick)).toBe(complete.directDamage + first.damage)
})

it.each([
  { element: '重力', name: '暗星', offsets: [2, 6], scales: [1.87263, 1.4044725] },
  { element: '腐化', name: '解离', offsets: [2, 6, 10, 10], scales: [0.62421, 0.62421, 0.62421, 4.36947] },
  { element: '纯化', name: '净化', offsets: [1, 11], scales: [1.560525, 1.560525] },
] as const)('settles $name at its scheduled offsets and clips hits past the rotation', ({ element, name, offsets, scales }) => {
  const team = [createDefaultMemberBuild(0, '1004')]
  const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 30 }
  const config = createDefaultFormulaConfig()
  const source = ACTION_MAP.get('1004_10041011_BasicAttack')!
  const actionId = `test-${element}-trigger`
  ACTION_MAP.set(actionId, { ...source, id: actionId, element })
  try {
    const step = { id: 'trigger', slot: 0, actionId, startTick: 0 }
    const play = (end: number) => simulateTimeline(team, [step], enemy, config, end)
    const full = play(60).resonances.find(({ effectName }) => effectName === name)!
    expect(full.pipeline).toBe('element_abnormal')
    expect(full.hits.map(({ tick }) => tick - full.triggerTick)).toEqual(offsets)
    full.hits.forEach(({ effectiveScale }, index) => expect(effectiveScale).toBeCloseTo(scales[index], 3))
    const clipped = play(full.triggerTick + offsets.at(-1)! - 1)
    const clippedHits = clipped.resonances.find(({ effectName }) => effectName === name)!.hits
    expect(clippedHits).toEqual(full.hits.filter(({ tick }) => tick <= clipped.totalTicks))
    expect(clippedHits).toHaveLength(name === '解离' ? 2 : 1)
  } finally {
    ACTION_MAP.delete(actionId)
  }
})

describe('visual timeline timing', () => {
  const config = createDefaultFormulaConfig()
  const rosyQ = (startTick: number): RotationStep => ({
    id: 'q', startTick, slot: 3, actionId: '1504_15041005_Ultimate', timeBasis: 'display',
  })
  const alf = (id: string, startTick: number, durationTicksOverride: number): RotationStep => ({
    id, startTick, durationTicksOverride, slot: 2, actionId: '1004_10041021_BasicAttack', timeBasis: 'display',
  })

  it('creates a clock mask only when a different action is covered', () => {
    const standalone = buildVisualTimeline([rosyQ(20)], config)
    expect(standalone.intervals).toEqual([])
    expect(standalone.spans.get('q')?.endTick).toBe(20)
    const covered = buildVisualTimeline([alf('charge', 0, 72), rosyQ(20)], config)
    expect(covered.intervals[0].endTick).toBe(30)
    expect(calculationTickFromVisual(72, covered.intervals)).toBe(62)
    expect(visualTickFromCalculation(20, covered.intervals, 'before')).toBe(20)
    expect(visualTickFromCalculation(20, covered.intervals)).toBe(30)
    const following = buildVisualTimeline([alf('charge', 0, 72), rosyQ(20), alf('next', 27, 5)], config)
    expect(following.intervals[0].endTick).toBe(27)
  })

  it('uses the public Alf mask cap only when a teammate action is covered', () => {
    const q: RotationStep = { id: 'alf-q', slot: 2, actionId: '1004_10044002_Ultimate', startTick: 10, timeBasis: 'display' }
    const pending: RotationStep = { id: 'pending', slot: 3, actionId: '1504_15044002_SelfSkill',
      startTick: 0, durationTicksOverride: 80, timeBasis: 'display' }
    expect(ACTION_MAP.get(q.actionId)).toMatchObject({ cinematicPauseSec: 5.15, timeStopMaskTicks: 31 })
    expect(buildVisualTimeline([q], config).intervals).toEqual([])
    expect(buildVisualTimeline([pending, q], config).intervals).toEqual([{ stepId: q.id, startTick: 10, endTick: 41 }])
  })

  it('widens the masked Q card without widening the other card it covers', () => {
    const team = [createDefaultMemberBuild(2, '1501'), createDefaultMemberBuild(3, '1504')]
    const sweep: RotationStep = { id: 'sweep', slot: 2, actionId: '1501_15014002_SelfSkill', startTick: 0, timeBasis: 'display' }
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true }
    const single = simulateTimeline(team, [sweep, rosyQ(40)], enemy, config)
    const shared = simulateTimeline(team, [sweep, rosyQ(10)], enemy, config)
    expect(single.warnings).toEqual([])
    expect(shared.warnings).toEqual([])
    const singleLayout = buildTimelineCardLayout(single.events, config, single.timeStopIntervals)
    const sharedLayout = buildTimelineCardLayout(shared.events, config, shared.timeStopIntervals)
    expect(shared.timeStopIntervals).toEqual([{ stepId: 'q', startTick: 10, endTick: 20 }])
    expect(singleLayout.maskBands).toEqual([])
    expect(sharedLayout.maskBands).toEqual(shared.timeStopIntervals)
    expect(singleLayout.cards.get('q')?.width).toBe(5)
    expect(sharedLayout.cards.get('q')?.width).toBe(10)
    expect(sharedLayout.cards.get('sweep')?.width).toBe(singleLayout.cards.get('sweep')?.width)
  })

  it('keeps every public Q off the battle clock even with hitstop enabled', () => {
    const ultimates = [...ACTION_MAP.values()].filter(({ skillType }) => skillType === 'Ultimate')
    const withHitstop = { ...config, includeHitstopInDuration: true }
    expect(ultimates.length).toBeGreaterThan(0)
    for (const action of ultimates) {
      expect(action.timeStopMaskTicks, action.id).toBeGreaterThanOrEqual(0)
      expect(getEffectiveDurationTicks(action, withHitstop, 10), action.id).toBe(0)
    }
    const male = ACTION_MAP.get('1002_10023001_Ultimate')!
    const female = ACTION_MAP.get('1001_10013001_Ultimate')!
    expect(female.timeStopMaskTicks).toBe(3)
    expect(male.timeStopMaskTicks).toBe(8)
  })

  it('advances Cordelia A4 by nine ticks inside Morgane Q and keeps its seven remaining ticks', () => {
    const attack: RotationStep = { id: 'a4', slot: 0, actionId: '1011_10111041_BasicAttack', startTick: 147, timeBasis: 'display' }
    const q: RotationStep = { id: 'q', slot: 1, actionId: '1507_15073001_Ultimate', startTick: 149, timeBasis: 'display' }
    const layout = buildVisualTimeline([attack, q], config)
    expect(layout.intervals).toEqual([{ stepId: 'q', startTick: 149, endTick: 158 }])
    expect(layout.spans.get('a4')).toMatchObject({ releaseTick: 149, endTick: 165 })
    expect(calculationTickFromVisual(165, layout.intervals) - calculationTickFromVisual(158, layout.intervals)).toBe(7)
  })

  it('moves the selection to a legal overlap and shifts the suffix once', () => {
    const prefix: RotationStep = { id: 'enhanced', slot: 3, startTick: 0, actionId: '1504_15044002_SelfSkill', timeBasis: 'display' }
    const selected = alf('selected', 42, 23)
    const steps = [prefix, selected, rosyQ(80), alf('last', 100, 23)]
    const moved = moveSelectedStepEarlier(steps, config, selected.id)!
    expect(moved.steps.map(({ startTick }) => startTick)).toEqual([0, 2, 40, 60])
    expect(moveSelectedStepEarlier(moved.steps, config, selected.id)).toBeNull()
    expect(moveSelectedStepEarlier(steps, config, null)).toBeNull()
  })

  it('recomputes coverage when a selected Q moves into a lingering action', () => {
    const steps = [alf('first', 0, 25), rosyQ(40), alf('next', 41, 23), alf('last', 75, 23)]
    expect(buildVisualTimeline(steps, config).intervals).toEqual([])
    const moved = moveSelectedStepEarlier(steps, config, 'q')!
    const [mask] = buildVisualTimeline(moved.steps, config).intervals
    expect(mask).toEqual({ stepId: 'q', startTick: 2, endTick: 12 })
    expect(moved.steps[2].startTick).toBe(25)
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
    expect(moved.steps.map(({ startTick }) => startTick)).toEqual([0, 3, 24, 40])
    expect(moved.endShift).toBe(-8)
    expect(timeline.spans.get('assist')!.step.startTick).toBeLessThan(timeline.spans.get('charge')!.endTick)
    expect(timeline.spans.get('q')!.step.startTick).toBe(timeline.spans.get('charge')!.endTick)
    expect(timeline.intervals).toEqual([])
  })
})

describe('verified skill hits and state', () => {
  it('uses twenty Ashley shots and one finisher for the full normal sweep', () => {
    const burst = ACTION_MAP.get('1501_15014002_SelfSkill')!
    expect(burst.hitCount).toBe(21)
    expect(burst.sourceIds.slice(0, 20)).toEqual(Array(20).fill('1501400101'))
    expect(burst.sourceIds.at(-1)).toBe('1501400201')
    expect(burst.scalesLv1To20[0]).toBeCloseTo(2.2551, 4)
    expect(burst.scalesLv1To20[9]).toBeCloseTo(4.5079, 4)
  })

  it('grants Ashley 30 heat from a valid tactical entry, capped at 120', () => {
    const team = ['1004', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const tactical = { id: 'tactical', slot: 1, actionId: '1501_15014003_ChainSkill', startTick: 0 }
    const config = { ...createDefaultFormulaConfig(), initialReactorEnergy: 100 }
    const enemy = getDefaultEnemy()
    const opened = simulateTimeline(team, [tactical], enemy, config)
    expect(opened.warnings).toEqual([])
    expect(opened.snapshots.at(-1)?.slotSecondaryResource[1]).toBe(30)
    const capped = simulateTimeline(team, [tactical], enemy, {
      ...config, initialRotationResources: { '1501': { secondary: 105 } },
    })
    expect(capped.snapshots.at(-1)?.slotSecondaryResource[1]).toBe(120)
  })

  it('starts Ashley’s basic chain at A1 after flare E and preserves the C1 route to A4', () => {
    const build = createDefaultMemberBuild(0, '1501')
    const config = createDefaultFormulaConfig()
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true }
    const q = { id: 'quench', slot: 0, actionId: '1501_15013001_Ultimate', startTick: 0, timeBasis: 'display' } as const
    const e = { ...q, id: 'flare', actionId: '1501_15014201_SelfSkill', startTick: 5 }
    const a1 = { ...e, id: 'a1', actionId: '1501_15011111_BasicAttack', startTick: 26 }
    const a2 = { ...a1, id: 'a2', actionId: '1501_15011121_BasicAttack' }
    const a4 = { ...a1, id: 'a4', actionId: '1501_15011141_quick_BasicAttack' }

    expect(simulateTimeline([build], [q, e, a2], enemy, config).warnings[0]?.stepId).toBe(a2.id)
    expect(simulateTimeline([build], [q, e, a1, { ...a2, startTick: 34 }], enemy, config).warnings).toEqual([])
    expect(simulateTimeline([build], [q, e, a4], enemy, config).warnings[0]?.stepId).toBe(a4.id)
    expect(simulateTimeline([{ ...build, constellation: 1 }], [q, e, a4], enemy, config).warnings).toEqual([])
    const guide = getCharacterComboGuides('1501').find(({ name }) => name === '淬火战技接爆发普攻')
    expect(guide?.actions[2].id).toBe(a1.actionId)
  })

  it('settles Ashley’s four-hit flare volley and nine-hit pursuit from one input, including after a switch', () => {
    const team = ['1501', '1504'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const config = createDefaultFormulaConfig()
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true }
    const q = { id: 'quench', slot: 0, actionId: '1501_15013001_Ultimate', startTick: 0, timeBasis: 'display' } as const
    const e = { id: 'flare', slot: 0, actionId: '1501_15014201_SelfSkill', startTick: 5, timeBasis: 'display' } as const
    const next = { id: 'switch', slot: 1, actionId: '1504_15041001_BasicAttack', startTick: 7, timeBasis: 'display' } as const
    const skill = ACTION_MAP.get(e.actionId)!
    expect(skill).toMatchObject({ hitCount: 13, ashleyMode: 'flare', durationTicks: 21, coaxialWindows: [[0, 15]] })
    expect(skill.scalesLv1To20[0]).toBeCloseTo(2.1979, 4)
    expect(skill.directHitTimings?.map(({ tick }) => tick)).toEqual([2, 3, 4, 5, 8, 12, 12, 12, 12, 12, 12, 12, 12])
    const steps = [q, e, next]
    expect(alignCoaxialSwitches(steps, config).delay).toBe(0)
    const result = simulateTimeline(team, steps, enemy, config)
    expect(result.warnings).toEqual([])
    expect(result.events.find(({ stepId }) => stepId === e.id)?.directHits).toHaveLength(13)

    const legacy = { ...e, id: 'legacy-pursuit', actionId: '1501_15014202_BasicAttack', startTick: 15 }
    expect(ACTIONS_BY_CHAR.get('1501')?.some(({ id }) => id === legacy.actionId)).toBe(false)
    expect(alignCoaxialSwitches([...steps, legacy], config).steps).toEqual(steps)
    expect(simulateTimeline(team, [...steps, legacy], enemy, config).totalDamage).toBe(result.totalDamage)
    const oldQuickA4 = { ...e, id: 'quick-a4', actionId: '1501_15011141_BasicAttack', startTick: 29 }
    expect(alignCoaxialSwitches([...steps, legacy, oldQuickA4], config).steps.at(-1)?.actionId)
      .toBe('1501_15011141_quick_BasicAttack')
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
    expect(held.events[0].directHits?.[0].tick).toBe(7)
    expect(getHudStateAtTick(held, 6)?.slotUlt[1]).toBe(0)
    expect(getHudStateAtTick(held, 7)?.slotUlt[1]).toBe(6.8)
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

  it('switches out of Lisa’s two-hit E after the public window opens without cutting off later hits', () => {
    const config = { ...createDefaultFormulaConfig(), includeHitstopInDuration: true }
    const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
    const pump: RotationStep = { id: 'pump', slot: 0, actionId: '1009_10093011_SelfSkill', startTick: 0, timeBasis: 'display' }
    const swap: RotationStep = { id: 'swap', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 35, timeBasis: 'display' }
    const action = ACTION_MAP.get(pump.actionId)!
    expect(action.coaxialWindows).toEqual([[0, 27]])
    expect(action.buildupHitTicks).toEqual([13, 19])
    const end = getEffectiveDurationTicks(action, config)
    for (const timeBasis of ['display', undefined] as const) {
      const prior = [{ ...pump, timeBasis }]
      expect(prepareInsertionTick(prior, config, 1, 1, swap.actionId)).toBe(2)
      expect(prepareInsertionTick(prior, config, 1, 19)).toBe(19)
      expect(prepareInsertionTick(prior, config, 1, 24)).toBe(24)
      expect(prepareInsertionTick(prior, config, 1, 26)).toBe(26)
      expect(prepareInsertionTick(prior, config, 1, 27)).toBe(27)
      expect(prepareInsertionTick(prior, config, 0, 24)).toBe(end)
    }
    expect(normalizeRotationSteps([pump, { ...swap, startTick: 27 }], config, [swap.id])[1].startTick).toBe(27)
    const move = moveSelectedStepEarlier([pump, swap], config, swap.id)!
    expect(move.steps.map(({ startTick }) => startTick)).toEqual([0, 2])
    const simulation = simulateTimeline(team, move.steps, getDefaultEnemy(), config)
    expect(simulation.warnings).toEqual([])
    expect([12, 13, 18, 19].map((tick) => getHudStateAtTick(simulation, tick)?.slotResource[0]))
      .toEqual([30, 30, 30, 90])
    const shortSwap = { ...swap, startTick: 24, durationTicksOverride: 2 }
    expect(prepareInsertionTick([pump, shortSwap], config, 2, 27, '1502_15021011_BasicAttack')).toBe(34)
  })

  it('spends Grimm’s three batteries on the public Perfect Moment branch', () => {
    const team = [createDefaultMemberBuild(0, '1005')]
    const config = createDefaultFormulaConfig()
    const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 100_000 }
    const guide = getCharacterComboGuides('1005').find(({ name }) => name === '奇袭补情报接双拍与完美瞬间')!
    const { prefixes } = previewCharacterCombo(guide, team[0], enemy, config)
    expect(prefixes).toHaveLength(4)
    expect(prefixes.every(({ warning }) => !warning)).toBe(true)
    expect(prefixes[2].resources).toContainEqual({ name: '相机电池', delta: 3 })
    expect(prefixes[3].resources.some(({ name }) => name === '相机电池')).toBe(false)
    expect(prefixes[3].buffs).toContain('电激伤害+40% · 15秒')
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
      id: 'sweetness', slot: 1, actionId: '1505_15051101_ChargeAttack', startTick: 11, timeBasis: 'display',
    }], enemy, config)
    expect(withBuff.warnings).toEqual([])
    expect(withBuff.events[0].directHits?.map(({ tick }) => tick)).toEqual([13, 19])
    expect(withBuff.events[0].directHits?.[0].damage).toBe(first.damage)
    expect(withBuff.events[0].directHits?.[1].damage).toBeGreaterThan(second.damage)

    const detective = createDefaultMemberBuild(1, '1001')
    const stunned = simulateTimeline([lisa, detective], [pump, {
      id: 'break', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 14,
      durationTicksOverride: 2, timeBasis: 'display',
    }], { ...enemy, maxStun: 485 }, config)
    expect(stunned.events[0].directHits?.map(({ isStunned }) => isStunned)).toEqual([false, true])
    expect(summarizeRotation([lisa, detective], stunned).members[0].stunWindowDamage).toBe(stunned.events[0].directHits?.[1].damage)

    const rosy = createDefaultMemberBuild(1, '1504')
    const threshold = baseline.events[0].resonanceBuildup!.hits[0].gain + 1
    const masked = simulateTimeline([lisa, rosy], [pump, {
      id: 'mask', slot: 1, actionId: '1504_15041005_Ultimate', startTick: 14, timeBasis: 'display',
    }], { ...enemy, initialFullUlt: true, resonanceThreshold: threshold }, config)
    expect(masked.events[0].directHits?.map(({ visualTick, tick }) => [visualTick, tick])).toEqual([[13, 13], [19, 14]])
    expect(masked.resonances.find(({ stepId }) => stepId === pump.id)).toMatchObject({ triggerTick: 14, visualTick: 19 })

    const resources = simulateTimeline([lisa, detective], [pump], {
      ...enemy, initialFullUlt: false, maxStun: 485, resonanceThreshold: threshold,
    }, config)
    const read = (tick: number) => {
      const hud = getHudStateAtTick(resources, tick)!
      return [hud.reactorEnergy, hud.slotUlt.slice(0, 2), hud.enemyStun, hud.enemyResonance['辐射'], hud.slotResource[0]] as const
    }
    expect(read(12)).toEqual([0, [0, 0], 0, 0, 30])
    const [reactor, ultimate, stunGauge, resonance, ammo] = read(13)
    const [laterReactor, laterUltimate, laterStunGauge, laterResonance, laterAmmo] = read(18)
    expect(reactor).toBeGreaterThan(0)
    expect([laterReactor, laterUltimate, laterResonance, laterAmmo]).toEqual([reactor, ultimate, resonance, ammo])
    expect(laterStunGauge).toBeLessThan(stunGauge)
    expect(read(19)[0]).toBeGreaterThan(reactor)
    expect(resources.events[0].resonanceBuildup?.hits.map(({ visualTick }) => visualTick)).toEqual([13, 19])
    expect(resources.resonances[0]).toMatchObject({ triggerTick: 19, visualTick: 19 })
    expect(resources.resonances[0].hits[0]).toMatchObject({ tick: 19 + RESONANCE_SPECS.辐射.hits[0][0], isStunned: true })
    expect(getHudStateAtTick(resources, 19)?.enemyStunned).toBe(true)
  })

  it('anchors both detectives’ first-charge resonance to the hit that fills the gauge', () => {
    const enemy = { ...getDefaultEnemy(), resonanceThreshold: 130, maxStun: 100_000 }
    for (const [characterId, actionId, offsets] of [
      ['1001', '1001_10012101_ChargeAttack', [7, 9]],
      ['1002', '1002_10022101_ChargeAttack', [6, 10]],
    ] as const) {
      const startTick = 12
      const hitTicks = offsets.map((offset) => startTick + offset)
      for (const includeHitstopInDuration of [true, false]) {
        const config = { ...createDefaultFormulaConfig(), includeHitstopInDuration }
        const team = [createDefaultMemberBuild(0, characterId)]
        const step: RotationStep = { id: 'z1', slot: 0, actionId, startTick, timeBasis: 'display' }
        const result = simulateTimeline(team, [step], enemy, config, 70)
        const event = result.events[0]
        expect(getDamageAtVisualTick(result, hitTicks[0] - 1)).toBe(0)
        expect(event.directHits?.map(({ tick }) => tick)).toEqual(hitTicks)
        expect(event.resonanceBuildup?.hits.map(({ visualTick }) => visualTick)).toEqual(hitTicks)
        expect(result.resonances).toHaveLength(1)
        expect(result.resonances[0]).toMatchObject({ stepId: step.id, triggerTick: hitTicks[1], visualTick: hitTicks[1] })
      }
    }
  })

  it('credits only the expected enforcer scans that land within the simulated axis', () => {
    const team = [createDefaultMemberBuild(0, '1008')]
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true, maxStun: 100_000, resonanceThreshold: 100_000 }
    const config = createDefaultFormulaConfig()
    const q: RotationStep = { id: 'q', slot: 0, actionId: '1008_10083001_Ultimate', startTick: 0, timeBasis: 'display' }
    const partial = simulateTimeline(team, [q], enemy, config, 10).events[0]
    const complete = simulateTimeline(team, [q], enemy, config, 30).events[0]
    expect(partial.directHits?.map(({ tick }) => tick)).toEqual([0, 0, 2, 2, 4, 4, 6, 6, 8, 8, 10, 10])
    expect(complete.directHits).toHaveLength(28)
    expect(complete.directHits?.at(-1)?.tick).toBe(24)
    expect(partial.breakdown.expectedDamage).toBeLessThan(complete.breakdown.expectedDamage)
  })

  it('settles both of Lisa’s A3 hits after handing off at the public window', () => {
    const config = createDefaultFormulaConfig()
    const enemy = { ...getDefaultEnemy(), maxStun: 100_000, resonanceThreshold: 100_000 }
    const a1: RotationStep = { id: 'a1', slot: 0, actionId: '1009_10091011_BasicAttack', startTick: 0, timeBasis: 'display' }
    const a2 = { ...a1, id: 'a2', actionId: '1009_10091021_BasicAttack',
      startTick: getEffectiveDurationTicks(ACTION_MAP.get(a1.actionId)!, config) }
    const a3 = { ...a1, id: 'a3', actionId: '1009_10091031_BasicAttack',
      startTick: a2.startTick + getEffectiveDurationTicks(ACTION_MAP.get(a2.actionId)!, config) }
    const prefix = [a1, a2, a3]
    const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
    const switchTick = prepareInsertionTick(prefix, config, 1, a3.startTick + 1)
    expect(switchTick).toBe(a3.startTick + 2)
    const solo = simulateTimeline(team, prefix, enemy, config)
    const result = simulateTimeline(team, [...prefix, {
      id: 'next', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: switchTick, timeBasis: 'display',
    }], enemy, config)
    expect(result.warnings).toEqual([])
    expect(result.events[2].directHits).toHaveLength(2)
    expect(result.events[2].directHits?.map(({ tick }) => tick)).toEqual(solo.events[2].directHits?.map(({ tick }) => tick))
  })

  it('rejects Lisa’s A2 when switching back after the A1 combo window', () => {
    const config = createDefaultFormulaConfig()
    const enemy = { ...getDefaultEnemy(), resonanceThreshold: 100_000 }
    const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
    const a1: RotationStep = { id: 'a1', slot: 0, actionId: '1009_10091011_BasicAttack', startTick: 0, timeBasis: 'display' }
    const ally = { ...a1, id: 'ally', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 2 }
    const a2 = { ...a1, id: 'a2', actionId: '1009_10091021_BasicAttack', startTick: 27 }
    expect(simulateTimeline(team, [a1, ally, { ...a2, startTick: 7 }], enemy, config).warnings).toEqual([])
    const stale = simulateTimeline(team, [a1, ally, a2], enemy, config)
    expect(stale.events.at(-1)).toMatchObject({ damage: 0, warnings: ['需在前置动作后衔接'] })
  })

  it('requires the Lisa quick-charge combo and lets the final hit settle after switching', () => {
    const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
    const enemy = getDefaultEnemy()
    const config = { ...createDefaultFormulaConfig(), initialRotationResources: { '1009': { primary: 15 } } }
    const a1 = { id: 'a1', slot: 0, actionId: '1009_10091011_BasicAttack', startTick: 0, timeBasis: 'display' } as const
    const a2 = { ...a1, id: 'a2', actionId: '1009_10091021_BasicAttack',
      startTick: getEffectiveDurationTicks(ACTION_MAP.get(a1.actionId)!, config) }
    const quick = { ...a1, id: 'quick', actionId: '1009_10092003_level2_ChargeAttack',
      startTick: a2.startTick + getEffectiveDurationTicks(ACTION_MAP.get(a2.actionId)!, config) }
    expect(simulateTimeline(team, [{ ...quick, startTick: 0 }], enemy, createDefaultFormulaConfig())
      .warnings[0]?.message).toContain('前置动作')
    const options = getAllowedForegroundActionsAtTick(team, [a1, a2], enemy, config, 0, quick.startTick)
    expect(options.find(({ action }) => action.id === quick.actionId)).toMatchObject({ allowed: true, isComboFollowUp: true })
    expect(options.find(({ action }) => action.id === '1009_10092003_level3_ChargeAttack')).toMatchObject({ allowed: false })
    const rotation = simulateTimeline(team, [a1, a2, quick], enemy, config)
    expect(rotation.warnings).toHaveLength(0)
    expect(rotation.events.at(-1)).toMatchObject({ actionId: quick.actionId, visualEndTick: quick.startTick + 27 })
    expect(getHudStateAtTick(rotation, quick.startTick + 1)?.slotResource[0]).toBe(15)

    const next = { ...a1, id: 'swap', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: quick.startTick + 2 }
    const axis = [a1, a2, quick, next]
    expect(prepareInsertionTick([a1, a2, quick], config, 1, next.startTick - 1)).toBe(next.startTick)
    const handoff = simulateTimeline(team, axis, enemy, config)
    expect(handoff.warnings).toHaveLength(0)
    expect(handoff.events.find(({ stepId }) => stepId === quick.id)?.visualEndTick).toBe(quick.startTick + 27)
    const hits = handoff.events.find(({ stepId }) => stepId === quick.id)?.directHits
    expect(hits).toEqual(rotation.events.at(-1)?.directHits)
    expect(hits?.at(-1)?.visualTick).toBeGreaterThan(next.startTick)

    const pump = { ...a1, id: 'pump', actionId: '1009_10093011_SelfSkill' }
    const normal = { ...quick, actionId: '1009_10092002_level2_ChargeAttack', startTick: 30 }
    const oldOverlap = { ...next, startTick: 37 }
    expect(ACTION_MAP.get(normal.actionId)?.shortName).toBe('蓄力1→2')
    expect(ACTION_MAP.get(normal.actionId)?.chargeStages).toEqual([{ level: 1, startTick: 0 }, { level: 2, startTick: 11 }])
    expect(prepareInsertionTick([pump, normal], config, 1, oldOverlap.startTick)).toBe(65)
    expect(simulateTimeline(team, [pump, normal, oldOverlap], enemy, config).warnings[0]?.message).toContain('仍在持续蓄力或收招')
    for (const [startTick, allowed] of [[62, false], [63, false], [65, true], [68, true], [69, false], [72, true]] as const) {
      const insert = { ...next, startTick }
      const choices = getAllowedForegroundActionsAtTick(team, [pump, normal], enemy, config, 1, startTick)
      expect(choices.find(({ action }) => action.id === insert.actionId)?.allowed, String(startTick)).toBe(allowed)
      const result = simulateTimeline(team, [pump, normal, insert], enemy, config)
      expect(result.warnings.length, String(startTick)).toBe(allowed ? 0 : 1)
      expect(result.events.find(({ stepId }) => stepId === normal.id)?.directHits).toHaveLength(6)
    }
    expect(prepareInsertionTick([pump, normal], config, 1, 69)).toBe(72)
    expect(prepareInsertionTick([pump, normal], config, 0, 63)).toBe(72)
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

const fireTeamIds = ['1001', '1501', '1004', '1504']
const createFireTeam = () => fireTeamIds.map((id, slot) => createDefaultMemberBuild(slot, id))
const carriageTarget = ENEMY_MAP.get('boss_cinderella_9001')!

it('replays fixed steps when recommending catalysts and respects the team power limit', () => {
  const team = createFireTeam()
  const enemy = carriageTarget
  const formulaConfig = { ...createDefaultFormulaConfig(), initialReactorEnergy: 100 }
  const steps: RotationStep[] = [
    { id: 'chain', slot: 3, actionId: '1504_15042101_ChainSkill', startTick: 0, timeBasis: 'display' },
    { id: 'rosy', slot: 3, actionId: '1504_15041005_Ultimate', startTick: 24, timeBasis: 'display' },
    { id: 'shot', slot: 2, actionId: '1004_10044001_SelfSkill', startTick: 60, timeBasis: 'display' },
    { id: 'quench', slot: 1, actionId: '1501_15013001_Ultimate', startTick: 90, timeBasis: 'display' },
    { id: 'detective', slot: 0, actionId: '1001_10013001_Ultimate', startTick: 170, timeBasis: 'display' },
  ]
  const endTick = visualEndTickForBattleDuration(steps, formulaConfig, 200)
  const baseline = simulateTimeline(team, steps, enemy, formulaConfig, endTick)
  const serialized = JSON.stringify({ team, steps })
  const result = optimizeTeamCatalysts({ team, steps, enemy, formulaConfig, endTick })
  const equipped = team.map((member, i) => ({ ...member, catalystIds: result.idsByMember[i] }))
  expect(JSON.stringify({ team, steps })).toBe(serialized)
  expect(computeTeamCatalystPower(equipped)).toBe(result.power)
  expect(result.power).toBeGreaterThan(0)
  expect(result.power).toBeLessThanOrEqual(14)
  expect(result.dps).toBeGreaterThan(baseline.dps)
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

describe('Damage calculations from 《白银之城数据机制导论》 v3.0', () => {
  it('uses the revised non-break damage, defense loss and resonance formulas', () => {
    const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, unstunnedDamageReduction: 0.25, stunVulnerability: 0.3, abnormalRes: 0 }
    const input = {
      pipeline: 'normal_direct', attackerLevel: 60, sourceStat: 2000, baseScale: 1,
      element: '无属性', skillType: 'BasicAttack', isCrit: true, enemy,
      stats: makeBaseStats({ critDmg: 1.5, stunDmgBonus: 1, ampRate: 0 }),
      nonBreakCoefficient: 1, targetDefenseLoss: 1.5,
    } as const
    expect(calculateHitDamage(input)).toMatchObject({ nonCritDamage: 3000, critDamage: 5250 })
    const stunned = { ...input, isStunned: true, skillType: 'Execution' } as const
    expect(calculateHitDamage(stunned).nonCritDamage).toBe(2600)
    expect(calculateHitDamage({ ...stunned, pipeline: 'followup_direct' }).nonCritDamage).toBe(3900)
    expect(calculateHitDamage({ ...stunned, pipeline: 'followup_direct', stats: { ...input.stats, execDmg: 0.2 } })
      .nonCritDamage).toBe(4680)
    expect(calculateHitDamage({ ...input, isStunned: true, pipeline: 'element_abnormal' }).nonCritDamage).toBe(2600)
    expect(addPursuit(1, 100, 200_000)).toBeCloseTo(1.2)
    expect(addPursuit(1, 300, 395_830)).toBe(1.5)
    expect(getResonanceEfficiencyMultiplier(0.24)).toBe(1.269)
    expect(getHitResonanceGain(100, 1.269, 1.5)).toBe(191)
  })

  it('preserves the historical hidden-decimal 库拉蒂 fixture with neutral damage bonuses', () => {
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

  it('adds applicable bonuses and target vulnerability in layer two before multiplying layer three (Guide table 2.2)', () => {
    const result = calculateHitDamage({
      pipeline: 'normal_direct', attackerLevel: 80, sourceStat: 1000, baseScale: 1,
      element: '凝结', skillType: 'ChargeAttack', isCrit: false, enemy: ENEMY_MAP.get('dummy_zero_def')!,
      targetDamageTakenPct: 0.15 - 0.05,
      stats: makeBaseStats({ allDmg: 0.20, chargeDmg: 0.10, damageDeepening: 0.08,
        elemDmg: { ...createZeroElemMap(), 凝结: 0.30 } }),
    })
    expect(result).toMatchObject({ generalDmgMult: 1.70, elemDmgMult: 1.08, nonCritDamage: 1836 })
  })

  it.each([[2, 8268], [2.5, 10083]])('matches Guide example 2.1 with a starting multiplier of %s', (baseScale, expected) => {
    const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, def: 300 }
    const result = calculateHitDamage({
      pipeline: 'normal_direct', attackerLevel: 10, sourceStat: 2000, baseScale,
      scaleBonusPct: 0.20, scaleFlatAdd: 0.30,
      element: '燃烧', skillType: 'SelfSkill', isCrit: false, enemy,
      stats: makeBaseStats({ allDmg: 1.20, damageDeepening: 0.25, finalDmgPct: 0.10, finalDmgFlat: 100 }),
    })
    expect(result.defenseRatio).toBe(0.5)
    expect(result.nonCritDamage).toBe(expected)
  })

  it('matches Guide example 2.2 for non-break damage and uses the tested defense-loss scope during stun', () => {
    const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, def: 1300, stunVulnerability: 0.30,
      resistances: { ...createZeroElemMap(), 电激: 0.10 } }
    const input = {
      pipeline: 'normal_direct', attackerLevel: 80, sourceStat: 2400, baseScale: 2.50,
      element: '电激', skillType: 'BasicAttack', enemy, targetDefenseLoss: 1.50, nonBreakCoefficient: 2.5994,
      stats: makeBaseStats({ allDmg: 0.60, damageDeepening: 0.20, critDmg: 1.50,
        defIgnore: 0.30, stunDmgBonus: 0.80, resPen: { ...createZeroElemMap(), 电激: 0.20 } }),
    } as const
    const normal = calculateHitDamage(input)
    expect(normal).toMatchObject({ defenseRatio: 0.5235, nonCritDamage: 20429, critDamage: 30380 })
    expect(calculateHitDamage({ ...input, isCrit: true, isStunned: true }).critDamage).toBe(21560)
  })

  it('keeps true fixed damage outside the ordinary bonuses and target defense', () => {
    const result = calculateHitDamage({
      pipeline: 'true_damage', attackerLevel: 80, sourceStat: 2000, baseScale: 0, flatSkillDamage: 1064,
      element: '燃烧', skillType: 'BasicAttack', isCrit: true, enemy: ENEMY_MAP.get('standard_boss_80')!,
      stats: makeBaseStats({ critDmg: 0.5, allDmg: 0.6, finalDmgPct: 0.5, elemDmg: { ...createZeroElemMap(), 燃烧: 0.3 } }),
    })
    expect(result.expectedDamage).toBe(1064)
  })

  it.each([
    { skillType: 'SelfSkill', isAssistantAttack: true },
    { skillType: 'AssistantAttack' },
  ] as const)('keeps elemental bonuses for auxiliary hits marked as %o (Guide §2.3)', (classification) => {
    const result = calculateHitDamage({
      pipeline: 'normal_direct', attackerLevel: 80, sourceStat: 1000, baseScale: 1,
      element: '燃烧', ...classification, isCrit: false, enemy: ENEMY_MAP.get('dummy_zero_def')!,
      stats: makeBaseStats({ multiplierBonus: 0.50, allDmg: 0.20, assistantDmg: 0.30,
        elemDmg: { ...createZeroElemMap(), 燃烧: 0.40 } }),
    })
    expect(result).toMatchObject({ effectiveScale: 1, generalDmgMult: 1.9, nonCritDamage: 1900 })
  })

  it('Defense curve matches Guide §1.6 table across DEF 0~2000 & DefIgnore 0~50%', () => {
    expect(computeDefenseRatio(80, 950, 0).ratio).toBe(0.5128)
    expect(computeDefenseRatio(80, 950, 0.2).ratio).toBe(0.5681)
    expect(computeDefenseRatio(80, 950, 0.5).ratio).toBe(0.6779)
    expect(computeDefenseRatio(80, 1000, 0.5).ratio).toBe(0.6666)
    expect(computeDefenseRatio(80, 2000, 0.5).ratio).toBe(0.5)
  })

  it('uses the v3.0 two-roll amplitude distribution and the main-target Fire scale', () => {
    const enemy: EnemyDef = ENEMY_MAP.get('standard_boss_80')!
    const stats = makeBaseStats({ atk: 2000, ampRate: 0.5, ampMult: 0.5 })
    const resStd = calculateResonanceBurst({
      element: '燃烧',
      triggerLevel: 80,
      triggerStats: stats,
      enemy,
      isStunned: false,
    })
    expect(resStd.breakdown.effectiveScale).toBeCloseTo(3.90, 5)
    expect(resStd.breakdown.defenseRatio).toBe(1.0)
    expect(resStd.breakdown.critOrAmpMult).toBeCloseTo(1.25, 3)
    expect(resStd.breakdown.expectedDamage).toBeGreaterThan(0)
  })

  it('uses the elemental anomaly pipeline and per-hit rounding for Zero Degree', () => {
    const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, stunVulnerability: 0.30, unstunnedDamageReduction: 0.25,
      abnormalRes: 0.50, resistances: { ...createZeroElemMap(), 凝结: 0.10 } }
    const triggerStats = makeBaseStats({ atk: 1000, skillDmg: 0.75, ampRate: 0, finalDmgPct: 0.20 })
    const input = { element: '凝结' as const, triggerLevel: 60, triggerStats, enemy }
    const normal = calculateResonanceBurst({ ...input, isStunned: false })
    const stunned = calculateResonanceBurst({ ...input, isStunned: true })
    expect(normal.breakdown).toMatchObject({ pipeline: 'element_abnormal', defenseRatio: 1, generalDmgMult: 1,
      stage2Mult: 0.75, expectedDamage: 5 * 285 })
    expect(stunned.breakdown).toMatchObject({ stage2Mult: 1.30, expectedDamage: 5 * 493 })
  })

  it('applies stun vulnerability and final damage to gravity and radiation resonance', () => {
    const enemy = { ...ENEMY_MAP.get('boss_lord_soulless_76001')!, stunVulnerability: 0.30 }
    for (const element of ['重力', '辐射'] as const) {
      const input = { element, triggerLevel: 60, enemy,
        triggerStats: makeBaseStats({ atk: 1000, ampRate: 0, finalDmgPct: 0.427 }), isStunned: true }
      const burst = calculateResonanceBurst(input).breakdown
      expect(burst).toMatchObject({ pipeline: 'element_abnormal', stage2Mult: 1.3, stage3FinalMult: 1.427 })
      expect(burst.effectiveScale).toBeCloseTo(RESONANCE_SPECS[element].hits
        .reduce((total, [, scale]) => total + trunc4(scale), 0), 9)
    }
    expect(getResonanceResistanceMultiplier(enemy.abnormalRes)).toBe(0.50)
  })
})

describe('Data Sync, Timeline Simulation, Strategy Engine & Local Box Optimizer', () => {
  it('loads all 21 public-release characters and playable actions', () => {
    expect(CHARACTERS).toHaveLength(21)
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
    expect(best.timeline.distinctElements).toHaveLength(3)
    expect(best.steps[0].matchedRuleId).toBeTruthy()

    // Re-running manual timeline on generated steps yields identical DPS
    const manual = simulateTimeline(team, best.steps, enemy, config)
    expect(manual.dps).toBe(best.timeline.dps)
    expect(manual.totalDamage).toBe(best.timeline.totalDamage)

    // Central Top HUD cursor lookup works across ticks
    const midHud = getHudStateAtTick(manual, 200)
    expect(midHud).not.toBeNull()
    expect(midHud!.enemyMaxStun).toBe(enemy.maxStun)
    expect(midHud!.reactorMax).toBe(100)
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
    const characterIds = new Set(['1001', '1004', '1007', '1501', '1502', '1503', '1504', '1505'])
    box.characters = box.characters.filter(({ characterId }) => characterIds.has(characterId))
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
      expect(a.rankingInventory).toEqual({ boxId: box.id })
      expect(b.rankingInventory).toEqual({ boxId: box.id })
      expect(harmonicDps).toBeCloseTo(2 * a.timeline.dps * b.timeline.dps / (a.timeline.dps + b.timeline.dps), 6)
    }
    expect(optimizeFromPlayerBox({ ...request, bannedCharacterIds: ['1504'] })).toMatchObject({
      pairs: [], message: expect.stringContaining('8 名'),
    })
    expect(box.characters[1].level).toBe(80)
  }, 30000)

  it('defaults warehouse optimization to a repeatable round and exports the full recovery tail', () => {
    const box = createStarterPlayerBox()
    box.characters = box.characters.filter(({ characterId }) => fireTeamIds.includes(characterId))
    expect(box.availableCatalystIds).toHaveLength(CATALYSTS.length)
    expect(ensureDefaultBoxOwnership({ ...box, availableCatalystIds: undefined }).availableCatalystIds).toHaveLength(CATALYSTS.length)
    expect(ensureDefaultBoxOwnership({ ...box, availableCatalystIds: [] }).availableCatalystIds).toEqual([])
    box.availableCatalystIds = ['21501001']
    const formulaConfig = { ...createDefaultFormulaConfig(), maxTeamCatalystPower: 1 }
    const [candidate] = optimizeFromPlayerBox({
      box,
      enemyId: 'boss_cinderella_9001',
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
    const recoveryEnd = timeline.snapshots.find(({ enemyStunEndTick }) => enemyStunEndTick > 0)!.enemyStunEndTick
    expect(end).toBeGreaterThanOrEqual(recoveryEnd)
    expect(getHudStateAtTick(timeline, recoveryEnd - 1)?.enemyStunned).toBe(true)
    expect(getHudStateAtTick(timeline, end)?.enemyStunned).toBe(false)
    const enemy = carriageTarget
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
    const team = createFireTeam()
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
    expect(Boolean(ashley.statSources?.finalDmgPct?.some(({ label }) => label.includes('相变')))).toBe(false)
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
    const { suitId, gearIds, gearRefinements, motiveId, revelationId, combinedDps } = rank.bestLoadout
    const combined = { ...member, motiveId, revelationId, suitId, gearIds, gearRefinements }
    expect(combinedDps).toBe(replay(combined))
    expect(getEquippedGear(member).map(({ level, rarity }) => [level, rarity])).toEqual(profile)
  })

  it('ranks warehouse revelations at available research levels including those worn by teammates', () => {
    const revelationId = '72500009'
    const occupied = { uid: 'silver-5', revelationId, studyLevels: [5, 5, 5] as [number, number, number] }
    const spare = { uid: 'silver-1', revelationId, studyLevels: [1, 2, 3] as [number, number, number] }
    const member = { ...createDefaultMemberBuild(0, '1001'), revelationId: '72500019' }
    const teammate = { ...createDefaultMemberBuild(1, '1004'), revelationId, revelationStudyLevels: occupied.studyLevels }
    const args = {
      slot: 0, team: [member, teammate], enemy: getDefaultEnemy(), formulaConfig: createDefaultFormulaConfig(),
      endTick: 40, steps: [{ id: 'attack', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }],
      suitInventory: { mode: 'quick' as const, availableSuitIds: [], exactGears: [] },
    }
    const getRow = (ownedRevelations: typeof occupied[]) => {
      const rank = rankLoadoutForSlot({ ...args, ownedRevelations })!
      return rank.revelations.find(({ id }) => id === revelationId)!
    }
    expect(getRow([])).toMatchObject({ stockIssue: '仓库无同星级启示' })
    const damage = replayRotation([{ ...member, revelationId, revelationStudyLevels: occupied.studyLevels }, teammate],
      args.steps, args.enemy, args.formulaConfig, args.endTick).dps
    expect(getRow([occupied, spare])).toMatchObject({ studyLevels: occupied.studyLevels, dps: damage, stockIssue: undefined })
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
    equipGear(member, getStandardSuitGear('7', 4, 5, 80))
    const enemy = getDefaultEnemy()
    const formulaConfig = createDefaultFormulaConfig()
    const steps = [0, 65, 130, 220].map((startTick) => ({
      id: `skill-${startTick}`, slot: 0, startTick, actionId: '1004_10044001_SelfSkill',
    }))
    const low = computeTeamStats([member], enemy).members.get(0)!
    expect(low.stats.ampRate).toBe(0.5)
    expect(low).toMatchObject({ suitThresholdDesc: '振幅系数 > 50%', suitThresholdMet: false, suitBonuses: { ampRate: 0.15 } })
    expect(simulateTimeline([member], steps, enemy, formulaConfig).buffSpans.some(({ id }) => id === 'life_simulacrum')).toBe(false)

    member.revelationId = '72500013'
    member.revelationStudyLevels = [5, 0, 0]
    member.revelationResearch = [{ id: 'ampRate', level: 0 }]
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
    member.revelationId = '72500001'
    member.revelationStudyLevels = [5, 0, 0]
    member.revelationResearch = [{ id: 'ampRate', level: 4 }]
    expect(computeTeamStats([member], enemy).members.get(0)).toMatchObject({
      suitThresholdMet: true, suitBonuses: { ampMult: 0.84 },
    })
  })

  it('enforces single execution per stun window and preserves post-execution defense loss', () => {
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
    const stunStartTick = getHudStateAtTick(simBreak, execTick)!.enemyStunStartTick
    const remainingAtExecution = (stunStartTick + enemy.stunDurationSec * 10 - delayedExecTick) / 10
    const hudDuringExec = getHudStateAtTick(simExec, delayedExecTick)
    expect(hudDuringExec?.enemyStunned).toBe(true)
    expect(hudDuringExec?.enemyStunLocked).toBe(true)
    expect(hudDuringExec?.enemyStunRemainSec).toBe(remainingAtExecution)
    // The remaining stun and accumulated defense loss persist after execution.
    const hudAfterExec = getHudStateAtTick(simExec, afterExecTick)
    expect(hudAfterExec?.enemyStunned).toBe(true)
    expect(hudAfterExec?.enemyStunLocked).toBe(false)
    expect(hudAfterExec?.enemyStunRemainSec).toBe(remainingAtExecution)
    expect(hudDuringExec!.enemyVulnerabilityPct).toBeGreaterThan(100)
    expect(hudAfterExec!.enemyVulnerabilityPct).toBeGreaterThanOrEqual(hudDuringExec!.enemyVulnerabilityPct)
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
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true }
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
    const chainSlot2 = (ACTIONS_BY_CHAR.get(defaultTeam[2].characterId!) ?? []).find(
      (a) => a.skillType === 'ChainSkill',
    )!
    const simCat = simulateTimeline(
      defaultTeam,
      [
        { id: 'c2', slot: 2, actionId: chainSlot2.id, startTick: 20 },
      ],
      enemy,
      { ...config, initialRotationResources: Object.fromEntries(
        [defaultTeam[0], defaultTeam[2]].map(({ characterId }) => [characterId!, { reactor: 100 }]),
      ) },
    )
    expect(simCat.buffSpans.some((b) => b.id === 'catalyst_21501001')).toBe(true)
    // Slot 2 has 冷却水 (21501007), which returns 25% of the 100-point cost.
    const ev2 = simCat.events.find((e) => e.stepId === 'c2')!
    expect(ev2.reactorPayment).toMatchObject({ slot: 0, before: 100, after: 25 })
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
      ...getDefaultEnemy(), maxStun: 32, stunDurationSec: 1.1, resonanceThreshold: 207,
    }
    const timeline = simulateTimeline(team, [
      { id: 'a1', slot: 0, actionId: '1004_10041011_BasicAttack', startTick: 0, durationTicksOverride: 4 },
      { id: 'r1', slot: 1, actionId: '1504_15041011_BasicAttack', startTick: 6, durationTicksOverride: 4 },
      { id: 'a2', slot: 0, actionId: '1004_10041011_BasicAttack', startTick: 20, durationTicksOverride: 4 },
    ], enemy, createDefaultFormulaConfig(), 25)

    const summary = summarizeRotation(team, timeline)
    const [alf, rosy] = summary.members
    expect(summary.duration).toBe(2.5)
    expect(alf).toMatchObject({ fieldSeconds: 1.1, normalFieldSeconds: 0.4, stunApplied: 64 })
    expect(rosy).toMatchObject({ fieldSeconds: 1.4, normalFieldSeconds: 0.7, stunApplied: 0 })
    expect(summary.stunApplied).toBe(64)
    expect(rosy.stunPotentialWhileStunned).toBeGreaterThan(0)
    expect(alf.actions).toHaveLength(1)
    expect(alf.actions[0]).toMatchObject({
      count: 2, fieldSeconds: 0.8, directDamage: alf.directDamage, resonanceGain: 414, stunApplied: 64,
    })
    expect(alf.resonanceCount).toBe(2)
    expect(alf.resonanceDamage).toBeGreaterThan(0)
    expect(alf.actions[0].directDamage + alf.resonanceDamage).toBe(alf.damage)
    expect(rosy.stunWindowDamage).toBeCloseTo(rosy.damage)
    expect(summary.stunWindowDamage).toBeCloseTo(rosy.damage)
    expect(summary.damage).toBeCloseTo(alf.damage + rosy.damage)
    expect(summary.damage).toBeCloseTo(summary.directDamage + summary.resonanceDamage)
  })

  it('counts only the battle time each action occupies in the foreground', () => {
    const team = [createDefaultMemberBuild(0, '1005'), createDefaultMemberBuild(1, '1007')]
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true, maxStun: 100_000, resonanceThreshold: 100_000 }
    const config = createDefaultFormulaConfig()
    const steps: RotationStep[] = [
      { id: 'first', slot: 0, actionId: '1005_10051011_BasicAttack', startTick: 0, timeBasis: 'display' },
      { id: 'second', slot: 0, actionId: '1005_10051011_BasicAttack', startTick: 18, durationTicksOverride: 15, timeBasis: 'display' },
      { id: 'swap', slot: 1, actionId: '1007_10071011_BasicAttack', startTick: 28, timeBasis: 'display' },
    ]
    const timeline = simulateTimeline(team, steps, enemy, config, 50)
    const [first, second, swap] = timeline.events
    expect(first.endTick).toBeLessThan(second.startTick)
    expect(second.endTick).toBeGreaterThan(swap.startTick)
    const [grimm, argos] = summarizeRotation(team, timeline).members
    expect(grimm.actions[0]).toMatchObject({
      count: 2, fieldSeconds: (first.durationTicks + swap.startTick - second.startTick) / 10,
      directDamage: first.breakdown.expectedDamage + second.breakdown.expectedDamage,
    })
    expect(grimm.fieldSeconds).toBeGreaterThan(grimm.actions[0].fieldSeconds)
    expect(argos.actions[0].fieldSeconds).toBe(swap.durationTicks / 10)
  })

  it('defaults the warehouse to all characters and motives, with three-star motives at refinement five', () => {
    const box = createStarterPlayerBox()
    expect(box.characters.map(({ characterId }) => characterId)).toEqual(CHARACTERS.map(({ id }) => id).filter((id) => id !== '1002'))
    expect(box.characters.every(({ constellation }) => constellation === 0)).toBe(true)
    expect(createStarterPlayerBox('1002').characters.map(({ characterId }) => characterId))
      .toEqual(CHARACTERS.map(({ id }) => id).filter((id) => id !== '1001'))
    expect(box.motives.map(({ motiveId }) => motiveId)).toEqual(MOTIVES.map(({ id }) => id))
    expect(box.motives.map(({ refinement }) => refinement))
      .toEqual(MOTIVES.map(({ rarity }) => rarity === 3 ? 5 : 1))
    expect(box).toMatchObject({ quickGearRarity: 3, quickGearLevel: 60 })
    expect(box.revelations.filter(({ fixedRarity }) => !fixedRarity)).toHaveLength(REVELATIONS.length)
    expect(box.availableSuitIds.length).toBe(SUITS.length)
    expect(box.maxCharacterLevel).toBe(60)
    expect(ensureDefaultBoxOwnership({ ...box, maxCharacterLevel: undefined }).maxCharacterLevel).toBe(60)
    expect(ensureDefaultBoxOwnership({ ...box, maxCharacterLevel: 100 }).maxCharacterLevel).toBe(80)
    const automaticMotives = box.motives.filter(({ motiveId }) => MOTIVE_MAP.get(motiveId)?.rarity === 3)
    const firstSelectable = box.motives.find(({ motiveId }) => MOTIVE_MAP.get(motiveId)?.rarity !== 3)!
    const custom = { ...box, quickGearRarity: 5, quickGearLevel: 40,
      characters: [{ ...box.characters[0], constellation: 2 }],
      motives: [{ ...firstSelectable, refinement: 3 }, ...automaticMotives] }
    expect(ensureDefaultBoxOwnership(custom))
      .toMatchObject({ quickGearRarity: 5, quickGearLevel: 40, characters: custom.characters, motives: custom.motives })
    expect(ensureDefaultBoxOwnership({ ...custom, quickGearRarity: undefined, quickGearLevel: undefined }))
      .toMatchObject({ quickGearRarity: 3, quickGearLevel: 60, characters: custom.characters, motives: custom.motives })
  })

  it('restores missing three-star motives and upgrades existing copies without restoring other stock', () => {
    const box = createStarterPlayerBox()
    const keep = { uid: 'custom-four-star', motiveId: MOTIVES.find(({ rarity }) => rarity === 4)!.id, refinement: 2 }
    const low = { uid: 'old-three-star', motiveId: MOTIVES.find(({ rarity }) => rarity === 3)!.id, refinement: 1 }
    for (const mode of ['quick', 'exact'] as const) {
      const migrated = ensureDefaultBoxOwnership({ ...box, schemaVersion: 4, mode, motives: [low, keep] })
      expect(migrated.motives.find(({ uid }) => uid === low.uid)).toEqual({ ...low, refinement: 5 })
      expect(migrated.motives.filter(({ motiveId }) => MOTIVE_MAP.get(motiveId)?.rarity !== 3)).toEqual([keep])
      expect(migrated.motives.filter(({ motiveId }) => MOTIVE_MAP.get(motiveId)?.rarity === 3))
        .toHaveLength(MOTIVES.filter(({ rarity }) => rarity === 3).length)
      expect(ensureDefaultBoxOwnership(migrated)).toEqual(migrated)
    }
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
    team[0].gearIds = ['71604033']
    team[1].gearIds = ['71402033']
    const enemy = ENEMY_MAP.get('standard_boss_80')!
    const stats = computeTeamStats(team, enemy).members
    const foregroundEfficiency = stats.get(0)!.stats.ultChargeEff
    const offFieldEfficiency = stats.get(1)!.stats.ultChargeEff
    expect(foregroundEfficiency).toBeCloseTo(1.18)
    expect(offFieldEfficiency).toBeCloseTo(1.1012, 4)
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
    // Foreground attacker gets 10 * E_base * the foreground efficiency
    expect(endHud.slotUlt[0]).toBeCloseTo(10 * trunc4(fgAction.ultGain * foregroundEfficiency), 5)
    // Off-field teammates receive half the unscaled base gain.
    const expectedOffField = 10 * trunc4(fgAction.ultGain * 0.5)
    expect(endHud.slotUlt[1]).toBeCloseTo(expectedOffField, 5)
    expect(endHud.slotUlt[1]).not.toBeCloseTo(expectedOffField * offFieldEfficiency, 1)
    expect(endHud.slotUlt[1]).not.toBeCloseTo(expectedOffField * foregroundEfficiency, 1)
    // Verify other surviving off-field teammates also receive exact unscaled 50%
    expect(endHud.slotUlt[2]).toBeCloseTo(expectedOffField, 5)
    expect(endHud.slotUlt[3]).toBeCloseTo(expectedOffField, 5)
  })

  it('tracks direct-hit vulnerability through execution, a foreground switch, and stun expiry', () => {
    const team = createDefaultTeam()
    const config = createDefaultFormulaConfig()
    const breaker = ACTIONS_BY_CHAR.get(team[0].characterId!)!.find((a) => a.stunGain > 0)!
    const execution = ACTIONS_BY_CHAR.get(team[0].characterId!)!.find((a) => a.skillType === 'Execution')!
    const nextHit = ACTIONS_BY_CHAR.get(team[1].characterId!)!.find((a) => a.pipeline === 'normal_direct')!
    const enemy = { ...getDefaultEnemy(), maxStun: breaker.stunGain }
    const startingWindow = simulateTimeline(team, [], enemy, config, 0, false, { startInStun: true })
    expect(getHudStateAtTick(startingWindow, 109)?.enemyExecutionAvailable).toBe(true)
    expect(getHudStateAtTick(startingWindow, 110)?.enemyExecutionAvailable).toBe(false)
    const lockStart = 70
    const lockEnd = 90
    const breakTick = breaker.directHitTimings![0].tick
    const stunEnd = breakTick + lockEnd - lockStart + enemy.stunDurationSec * 10
    const nextHitStart = lockEnd + 10
    const result = simulateTimeline(team, [
      { id: 'break', slot: 0, actionId: breaker.id, startTick: 0, durationTicksOverride: 10 },
      { id: 'overlap', slot: 2, actionId: ACTIONS_BY_CHAR.get(team[2].characterId!)![0].id, startTick: 15, durationTicksOverride: 90 },
      { id: 'exec', slot: 0, actionId: execution.id, startTick: lockStart, durationTicksOverride: lockEnd - lockStart },
      { id: 'hit', slot: 1, actionId: nextHit.id, startTick: nextHitStart, durationTicksOverride: 10 },
      { id: 'late-hit', slot: 1, actionId: nextHit.id, startTick: stunEnd - 9, durationTicksOverride: 10 },
    ], enemy, config)

    expect(getHudStateAtTick(result, breakTick - 1)?.enemyStunned).toBe(false)
    expect(getHudStateAtTick(result, breakTick)?.enemyStunRemainSec).toBe(11)
    expect(getHudStateAtTick(result, breakTick + 3)?.enemyStun).toBeLessThan(enemy.maxStun)
    expect(getHudStateAtTick(result, lockStart - 1)?.enemyExecutionAvailable).toBe(true)
    expect(result.events[2].warnings).toEqual([])
    const lock = getHudStateAtTick(result, lockStart + 5)!
    expect(lock.enemyStunLocked).toBe(true)
    expect(lock.enemyStun).toBe(getHudStateAtTick(result, lockEnd - 1)?.enemyStun)
    expect(getHudStateAtTick(result, lockEnd + 3)?.enemyStun).toBeLessThan(lock.enemyStun)
    expect(lock.enemyStunRemainSec).toBe((stunEnd - lockEnd) / 10)
    const switched = getHudStateAtTick(result, nextHitStart + 1)!
    expect(switched.activeSlot).toBe(1)
    expect(switched.enemyStunLocked).toBe(false)
    expect(switched.enemyStunRemainSec).toBe((stunEnd - nextHitStart - 1) / 10)
    const hitTick = result.events[3].directHits?.[0]?.tick ?? nextHitStart
    expect(getHudStateAtTick(result, hitTick)!.enemyVulnerabilityPct).toBeGreaterThan(100)
    expect(result.events[3].breakdown.stage2Mult).toBe(1)
    expect(switched.enemyVulnerabilityPct).toBeGreaterThanOrEqual(lock.enemyVulnerabilityPct)
    expect(result.events[4].breakdown.stage2Mult).toBeGreaterThanOrEqual(result.events[3].breakdown.stage2Mult)
    expect(getHudStateAtTick(result, stunEnd - 5)).toMatchObject({
      enemyStunned: true,
      enemyStunRemainSec: 0.5,
      enemyExecutionAvailable: false,
      enemyStun: Math.round(enemy.maxStun * 5 / 110),
    })
    expect(getHudStateAtTick(result, stunEnd - 5)?.enemyVulnerabilityPct).toBeGreaterThanOrEqual(switched.enemyVulnerabilityPct)
    expect(getHudStateAtTick(result, stunEnd)).toMatchObject({
      enemyStunned: false,
      enemyStunRemainSec: 0,
      enemyStun: 0,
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
    ['1004_10044001_SelfSkill', 8, 186],
    ['1004_10042001_SelfSkill', 7, 70],
    ['1004_10042002_ChargeAttack', 7, 126],
    ['1004_10042004_ChargeAttack', 7, 84],
    ['1004_10044002_Ultimate', 12, 508],
    ['1501_15014003_ChainSkill', 2, 532],
    ['1501_15011121_BasicAttack', 7, 112],
    ['1501_15013002_Ultimate', 10, 360],
  ])('counts both stun contributions for each hit and repeated trace of %s', (id, hitCount, stunGain) => {
    expect(ACTION_MAP.get(id)).toMatchObject({ hitCount, stunGain })
  })

  it('keeps fractional stun per damage segment and applies the target’s independent stun resistance', () => {
    const followUp = ACTION_MAP.get('1004_10044001_SelfSkill')!
    const enemy = getDefaultEnemy()
    expect(followUp.stunHits).toEqual([4, 26, 26, 26, 26, 26, 26, 26])
    expect(estimateActionStunGain(followUp, 0, enemy)).toBe(186)
    expect(estimateActionStunGain(followUp, 0, { ...enemy, stunResistance: 0.90 })).toBe(18.6)
    expect(estimateActionStunGain({ stunGain: 2 }, 0, { ...enemy, stunResistance: 0.9999 })).toBe(0.0002)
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
      { id: 'still-blocked', slot: 1, actionId: '1501_15011011_BasicAttack', startTick: 156 },
      { id: 'expired-on-hit', slot: 1, actionId: '1501_15011011_BasicAttack', startTick: 168 },
    ], getDefaultEnemy(), { ...createDefaultFormulaConfig(), initialReactorEnergy: 100 })
    const gains = result.events.map((event) => event.stunApplied)
    expect(gains[0]).toBe(0)
    expect(gains[1]).toBeGreaterThan(0)
    expect(gains[2]).toBe(0)
    expect(gains[3]).toBeGreaterThan(0)
  })

  it('includes Alf’s innate ultimate refund with the public hit packets', () => {
    expect(ACTION_MAP.get('1004_10044002_Ultimate')?.reactorGain).toBe(10)
  })

  it('lets ready ultimates fire before stun when resource holding is disabled', () => {
    const team = ['1001', '1009'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const enemy = { ...getDefaultEnemy(), maxStun: 2800, stunVulnerability: 0.8, initialFullUlt: true }
    const config = createDefaultFormulaConfig()
    const [immediate] = searchTeamRotations(team, enemy, config, 'stun_cycle', true, 'damage', { holdResourcesForStun: false })
    const [held] = searchTeamRotations(team, enemy, config, 'stun_cycle', true, 'damage', { holdResourcesForStun: true })
    for (const result of [immediate, held]) {
      expect(result.stunCycleCompleted).toBe(true)
      expect(result.timeline.warnings).toEqual([])
      expect(result.timeline.events.some(({ skillType, isStunnedHit }) => skillType === 'Execution' && isStunnedHit)).toBe(true)
    }
    const casts = ({ timeline }: typeof held) => timeline.events
      .filter(({ skillType }) => skillType === 'Ultimate')
      .map(({ slot, isStunnedHit }) => [slot, isStunnedHit]).sort()
    expect(casts(immediate)).toEqual([[0, false], [1, false]])
    expect(casts(held)).toEqual([[0, false], [1, true]])
  }, 30_000)

  it('keeps a worthwhile ultimate when the repeatable warehouse search can fund only part of the burst', () => {
    const team = ['1001', '1009'].map((id, slot) => createDefaultMemberBuild(slot, id))
    const enemy = { ...getDefaultEnemy(), maxStun: 3600, initialFullUlt: true }
    const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'repeatable', true, 'damage')
    expect(result.timeline.warnings).toHaveLength(0)
    expect(result.timeline.rotationBalance?.sustainable).toBe(true)
    const ultimates = result.timeline.events.filter(({ actionId }) => (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)
    expect(ultimates.map(({ slot, isStunnedHit }) => [slot, isStunnedHit])).toEqual([[1, true]])
  }, 60_000)

  it('compares damaging team buff actions together in the same stun cycle', () => {
    const team = ['1505', '1003', '1008'].map((id, slot) => ({
      ...createDefaultMemberBuild(slot, id), constellation: id === '1003' ? 2 : 1,
    }))
    const enemy = { ...getDefaultEnemy(), maxStun: 2500, initialFullUlt: true }
    const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'stun_cycle', true)
    expect(result.stunCycleCompleted).toBe(true)
    expect(result.timeline.warnings).toEqual([])
    for (const actionId of ['1505_15051101_ChargeAttack', '1003_10032011_SelfSkill']) {
      expect(result.timeline.events.find((event) => event.actionId === actionId)?.damage).toBeGreaterThan(0)
    }
    expect(result.timeline.events.some(({ slot, damage, activeBuffs }) => slot === 2 && damage > 0 &&
      activeBuffs.some(({ id }) => id === 'cynthia_sweetness') &&
      activeBuffs.some(({ id }) => id === 'firtho_needle_team_atk'))).toBe(true)
    expect(result.timeline.dps).toBeGreaterThan(15_465)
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

  it('triggers the rose bonus when a burning hit ignites the flowers and applies the quench crit bonus', () => {
    const team = ['1504', '1004', '1501'].map((id, slot) => createDefaultMemberBuild(slot, id))
    team.forEach((member) => { member.constellation = 0 })
    const sim = simulateTimeline(team, [
      { id: 'rosy-q', slot: 0, actionId: '1504_15041005_Ultimate', startTick: 0 },
      { id: 'alf-fire', slot: 1, actionId: '1004_10044001_SelfSkill', startTick: 30 },
      { id: 'ashley-q', slot: 2, actionId: '1501_15013001_Ultimate', startTick: 40 },
      { id: 'ashley-a1', slot: 2, actionId: '1501_15011111_BasicAttack', startTick: 65 },
    ], carriageTarget, createDefaultFormulaConfig())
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

  it('considers the full team buff from Rosy’s legal E follow-up in the default stun-cycle search', () => {
    const enemy = carriageTarget
    const team = createFireTeam()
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
    const enemy = carriageTarget
    const config = createDefaultFormulaConfig()
    const team = createFireTeam()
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
      { id: 'alf-shot-1', slot: 2, actionId: '1004_10042001_SelfSkill', startTick: 10 },
      { id: 'alf-shot-2', slot: 2, actionId: '1004_10042001_SelfSkill', startTick: 22 },
    ], enemy, config)
    expect(alfCombo.warnings).toEqual([])
    expect(getHudStateAtTick(alfCombo, 22)?.slotResource[2]).toBe(4)
    expect(getHudStateAtTick(alfCombo, 23)?.slotResource[2]).toBe(3)
    expect(getHudStateAtTick(alfCombo, 23)?.slotSecondaryResource[2]).toBe(3)

    const timeline = simulateTimeline(team, [
      { id: 'alf-e', slot: 2, actionId: '1004_10044001_SelfSkill', startTick: 0 },
      { id: 'alf-shot', slot: 2, actionId: '1004_10042001_SelfSkill', startTick: 10 },
      { id: 'alf-q', slot: 2, actionId: '1004_10044002_Ultimate', startTick: 22 },
      { id: 'ashley-q', slot: 1, actionId: '1501_15013001_Ultimate', startTick: 50 },
      { id: 'ashley-q2', slot: 1, actionId: '1501_15013002_Ultimate', startTick: 90 },
    ], enemy, config)
    expect(getHudStateAtTick(timeline, 10)?.slotResource[2]).toBe(5)
    expect(getHudStateAtTick(timeline, 11)?.slotResource[2]).toBe(4)
    expect(getHudStateAtTick(timeline, 24)?.slotResource[2]).toBe(4)
    expect(getHudStateAtTick(timeline, 24)?.slotSecondaryResource[2]).toBe(6)
    expect(getHudStateAtTick(timeline, 70)?.slotResource[1]).toBeCloseTo(10.3)
    expect(getHudStateAtTick(timeline, 90)?.slotResource[1]).toBe(0)
    expect(timeline.events.at(-1)).toMatchObject({ ultBefore: 0, ultAfter: 0, warnings: [] })
    expect(timeline.events.at(-1)?.damage).toBeGreaterThan(0)
  })

  it('uses battle-clock action lengths and one Ashley finisher for both trigger timings', () => {
    const enemy = carriageTarget
    const config = createDefaultFormulaConfig()
    const team = [createDefaultMemberBuild(0, '1501')]
    const opener = { id: 'q1', slot: 0, actionId: '1501_15013001_Ultimate', startTick: 0 }
    const auto = { id: 'auto-q2', slot: 0, actionId: '1501_15013002_Ultimate', startTick: 123 }
    const rosy = ACTION_MAP.get('1504_15041005_Ultimate')!
    expect(getEffectiveDurationTicks(rosy, config)).toBe(0)
    const legacyConfig = { ...config, durationOverrides: { [rosy.id]: 1 } }
    expect(getEffectiveDurationTicks(rosy, legacyConfig)).toBe(0)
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
    expect(ACTION_MAP.has('1501_15013003_Ultimate')).toBe(false)
    const manual = { ...auto, id: 'manual-q2', startTick: 65 }
    const duplicate = simulateTimeline(team, [opener, manual, auto], enemy, config)
    expect(duplicate.events[1].selfCheckNote).toBeUndefined()
    expect(duplicate.events[1].damage).toBeGreaterThan(0)
    expect(duplicate.events[2].weaponResourceBlocked).toBe(true)
  })

  it('lists character-specific inputs and counts limited and standard character costs separately', () => {
    expect(CHARACTERS.every((character) => getCharacterComboGuides(character.id).length > 0)).toBe(true)
    const alf = getCharacterComboGuides('1004')[0]
    expect(alf.name).toBe('滑铲射击转拙稚的一击')
    expect(alf.actions.map(({ skillId }) => skillId)).toEqual(['10044001', ...Array(5).fill('10042001'), '10042002'])
    expect(ACTION_MAP.has('1004_10044004_ChargeAttack')).toBe(false)
    expect(ACTION_MAP.has('1004_10042001_ChargeAttack')).toBe(false)
    expect(ACTION_MAP.get('1504_15042002_ChargeAttack')?.skillType).toBe('SelfSkill')
    expect(ACTION_MAP.get('1504_15042003_SelfSkill')?.skillType).toBe('BasicAttack')
    expect(getCharacterComboGuides('1504').some(({ actions }) => actions.at(-1)?.id === '1504_15044002_SelfSkill')).toBe(true)
    expect(getCharacterSingleActionGuides('1504').some(({ actions }) => actions[0].id === '1504_15041005_Ultimate')).toBe(true)

    const team = ['1501', '1504', '1502', '1503'].map((id, slot) => ({
      ...createDefaultMemberBuild(slot, id), constellation: 0, motiveId: null,
    }))
    team[1].constellation = 1
    team[2].constellation = 2
    expect(computeTeamInvestmentCost(team)).toMatchObject({ goldCost: 7, limitedGold: 3, standardGold: 4 })
    expect(CHARACTER_MAP.get('1505')?.banner).toBe('standard')
  })

  it('ends a stun cycle at the first weakness boundary, preserving the idle tail and execution lock', () => {
    const team = createDefaultTeam()
    const enemy = { ...getDefaultEnemy(), maxStun: 1500 }
    const [result] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'stun_cycle')
    expect(result.stunCycleCompleted).toBe(true)
    expect(result.timeline.stunCount).toBe(1)
    expect(result.timeline.warnings).toEqual([])
    const { totalTicks } = result.timeline
    expect(getHudStateAtTick(result.timeline, totalTicks - 1)?.enemyStunned).toBe(true)
    expect(getHudStateAtTick(result.timeline, totalTicks)?.enemyStunned).toBe(false)
  }, 45_000)

  it('ranks owned suit alternatives by rotation damage instead of list order', () => {
    const box = createStarterPlayerBox()
    box.characters = box.characters.filter((item) => item.characterId === '1001')
    box.availableSuitIds = ['8', '13']
    box.quickGearRarity = 5
    box.quickGearLevel = 80
    const config = createDefaultFormulaConfig()
    const enemy = getDefaultEnemy()
    const request = { box, enemyId: enemy.id, targetDurationSec: 30, formulaConfig: config,
      lockedCharacterIds: ['1001'], bannedCharacterIds: [], enforceUniqueGear: true, topK: 1 }
    const [candidate] = optimizeFromPlayerBox(request).candidates
    expect(candidate.team[0].suitId).toBe('13')
    expect(candidate.timeline.warnings).toEqual([])
  }, 15000)

  it('rechecks owned suits at the same quality and level after the final warehouse rotation', () => {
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
        equipGear(swapped, getStandardSuitGear(suitId, 4, box.quickGearRarity, box.quickGearLevel))
        const trial = replayRotation(team.map((entry) => entry === member ? swapped : entry), steps, enemy,
          formulaConfig, endTick, rotationSettings)
        const recovery = getFirstStunEndTick(trial.snapshots)
        expect(compareRotationResults({ timeline: trial, stunCycleCompleted: recovery > 0 && recovery <= trial.totalTicks },
          candidate), `${member.characterId} / ${suitId}`).toBeGreaterThanOrEqual(0)
      }
    }
  }, 90_000)

  it('distinguishes a suit trial that lacks both stock and second-round energy', () => {
    const member = createDefaultMemberBuild(0, '1001')
    equipGear(member, getStandardSuitGear('1', 4, 3, 60))
    const team = [member]
    const enemy = { ...getDefaultEnemy(), initialFullUlt: true, maxStun: 100_000 }
    const formulaConfig = createDefaultFormulaConfig()
    const rotationSettings = { mode: 'repeatable' } as const
    const steps = Array.from({ length: 10 }, (_, i) => ({
      id: `charge_${i}`, slot: 0, actionId: '1001_10011091_BasicAttack', startTick: 20 * i,
    }))
    steps.push({ id: 'q', slot: 0, actionId: '1001_10013001_Ultimate', startTick: 200 })
    const rank = rankLoadoutForSlot({
      team, slot: 0, steps, enemy, formulaConfig, rotationSettings,
      suitInventory: {
        mode: 'exact', availableSuitIds: [],
        exactGears: getStandardSuitGear('2').map(({ id }) => ({ uid: id, gearId: id })),
      },
    })!
    const service = rank.suits.find(({ id }) => id === '2')!
    expect(service.rotationCheck).toMatchObject({
      label: '循环自检未通过', detail: expect.stringContaining('绝技能量不足'),
    })
    expect(service.stockIssue).toBeTruthy()
    expect(rank.bestLoadout.suitId).not.toBe('2')
  })

  it('replays fixed per-piece stats, ignores saved rolls and activates a suit at four pieces', () => {
    const member = createDefaultMemberBuild(0, '1001')
    const gear = GEAR_MAP.get('71705011')!
    expect(gear.name).toBe('君主即是国家')
    expect(gear.main.find(({ key }) => key === 'flatHp')?.value).toBe(1764)
    expect(gear.sub.find(({ key }) => key === 'flatAtk')?.value).toBe(162)

    const suitGear = getStandardSuitGear('1').map(({ id }) => id)
    const otherSuitGear = getStandardSuitGear('2').map(({ id }) => id)
    const shorthand = { ...member, suitId: '1', suitPieceCount: 2, substats: { critRate: 30 } }
    const explicit = { ...member, gearIds: suitGear.slice(0, 2) }
    expect(getEquippedGear(shorthand).map(({ id }) => id)).toEqual(explicit.gearIds)
    const calc = (build: typeof member) => computeTeamStats([build], getDefaultEnemy()).members.get(0)!
    expect(calc(shorthand).stats).toEqual(calc(explicit).stats)
    expect(calc(explicit).activeSuitId).toBeUndefined()
    expect(calc({ ...member, gearIds: suitGear }).activeSuitId).toBe('1')
    expect(calc({ ...member, gearIds: [...suitGear.slice(0, 3), otherSuitGear[3]] }).activeSuitId).toBeUndefined()

    const fireAndEmbers = { ...member, gearIds: getStandardSuitGear('13').map(({ id }) => id) }
    const result = simulateTimeline([fireAndEmbers],
      [{ id: 'q', slot: 0, actionId: '1001_10013001_Ultimate', startTick: 0 }], getDefaultEnemy(), createDefaultFormulaConfig())
    expect(result.buffSpans).toContainEqual(expect.objectContaining({
      id: 'fire_and_embers', endTick: 200, targetSlot: 0,
    }))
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
