import { expect, it } from 'vitest'
import {
  ACTIONS_BY_CHAR, ACTION_MAP, ENEMY_MAP, canRecommendRotation, computeTeamCatalystPower, createDefaultFormulaConfig,
  createDefaultMemberBuild, createStarterPlayerBox, ensureDefaultBoxOwnership, equipGear, findRotationImprovements, getEquippedGear,
  getStandardSuitGear, optimizeFromPlayerBox, optimizeTimeline, retryRepeatableRotations, searchTeamRotations,
  simulateTimeline, teamActionCoverage,
} from '../src'
import type { OptimizerProgress, RotationStep, TeamMemberBuild } from '../src'
import { compareTeamPlans } from '../src/rotationSearch'
import fixture from './fixtures/four-member-overlap.json'
import fundedOpeningFixture from './fixtures/funded-opening-cycle.json'

it('recommends a closed overlapping rotation with fewer than four ultimates and trades coverage against output', () => {
  const team = fundedOpeningFixture.team as TeamMemberBuild[]
  const enemy = ENEMY_MAP.get(fundedOpeningFixture.enemyId)!
  const timeline = simulateTimeline(team, [{ id: 'a1', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }],
    enemy, createDefaultFormulaConfig())
  const ultimateFor = (id: string) => ACTIONS_BY_CHAR.get(id)!.find(({ ultCost }) => ultCost > 0)!.id
  const events = team.map(({ characterId, slot }, index) => ({
    ...timeline.events[0], characterId: characterId!, slot, stepId: String(slot), startTick: index * 2, endTick: index * 2 + 3,
    actionId: index < 2 ? ultimateFor(characterId!) : ACTIONS_BY_CHAR.get(characterId!)!.find(({ skillType }) =>
      skillType === 'BasicAttack')!.id, warnings: [],
  }))
  const result = {
    timeline: { ...timeline, events, dps: 1000, rotationBalance: { resources: [], sustainable: true } },
    rotationSettings: { mode: 'repeatable' as const }, steps: [], ruleHits: {},
    strategy: { id: 'test', name: '', description: '', archetype: 'custom' as const, targetDurationSec: 1, rules: [] },
  }
  const allCasts = { ...result, timeline: { ...result.timeline, dps: 990,
    events: events.map((event) => ({ ...event, actionId: ultimateFor(event.characterId) })),
  } }
  expect(canRecommendRotation(result)).toBe(true)
  expect(canRecommendRotation({ ...result, timeline: { ...result.timeline,
    rotationBalance: { resources: [], sustainable: false },
  } })).toBe(false)
  expect(canRecommendRotation({ ...result, timeline: { ...result.timeline,
    events: events.map((event) => ({ ...event, endTick: event.startTick + 1 })),
  } })).toBe(false)
  expect(compareTeamPlans(allCasts, result, team)).toBeLessThan(0)
  expect(compareTeamPlans({ ...allCasts, timeline: { ...allCasts.timeline, dps: 900 } }, result, team)).toBeGreaterThan(0)
})

it('finds a four-ultimate overlapping cycle with the existing loadout when the initial strategy cannot close', () => {
  const team = fixture.team as TeamMemberBuild[]
  const enemy = ENEMY_MAP.get(fixture.enemyId)!
  const [rotation] = searchTeamRotations(team, enemy, createDefaultFormulaConfig(), 'repeatable', false, 'damage',
    { retryResourceCycle: true })
  expect(rotation).toBeDefined()
  expect(canRecommendRotation(rotation)).toBe(true)
  expect(rotation.timeline.rotationBalance?.repeatability?.warnings).toEqual([])
  expect(rotation.steps.every(({ id }) => !id.startsWith('replenish_'))).toBe(true)
}, 180_000)

it('can fund all four ultimates through a longer rotation without breaking the enemy', () => {
  const team = fixture.team as TeamMemberBuild[]
  const enemy = { ...ENEMY_MAP.get(fixture.enemyId)!, maxStun: 1_000_000, initialFullUlt: false }
  const [rotation] = retryRepeatableRotations(team, enemy, createDefaultFormulaConfig(), 'damage', { withoutStunWindow: true })
  expect(rotation).toBeDefined()
  expect(canRecommendRotation(rotation)).toBe(true)
  expect(rotation.timeline.stunCount).toBe(0)
  expect(rotation.timeline.totalSeconds).toBeGreaterThan(60)
  expect(rotation.timeline.rotationBalance?.repeatability).toMatchObject({ rounds: 2, warnings: [] })
}, 180_000)

it('generates a short four-ultimate cycle directly from an empty timeline', () => {
  const team = fundedOpeningFixture.team as TeamMemberBuild[]
  const enemy = ENEMY_MAP.get(fundedOpeningFixture.enemyId)!
  const result = optimizeTimeline({
    team, enemy, formulaConfig: createDefaultFormulaConfig(), objective: 'repeatable',
    steps: [], endTick: 0, preferredPolicy: 'damage',
  })
  expect(result.current).toBeNull()
  const [rotation] = result.candidates
  expect(rotation).toBeDefined()
  expect(canRecommendRotation(rotation)).toBe(true)
  expect(rotation.stunCycleCompleted).toBe(true)
  expect(rotation.timeline.totalSeconds).toBeLessThan(50)
  expect(rotation.timeline.dps).toBeGreaterThan(5000)
  expect(rotation.timeline.rotationBalance?.repeatability?.warnings).toEqual([])
}, 90_000)

it('finds a closed standard axis on fixed gear when the four-cast route is too expensive', () => {
  const team = ['1501', '1505', '1011', '1003'].map((id, slot) => ({ ...createDefaultMemberBuild(slot, id), level: 60 }))
  const [rotation] = retryRepeatableRotations(team, ENEMY_MAP.get('boss_cinderella_9001')!, createDefaultFormulaConfig(),
    'standard', { withoutStunWindow: true, holdResourcesForStun: false })
  expect(rotation).toBeDefined()
  expect(rotation.timeline.totalSeconds).toBeLessThanOrEqual(60)
  expect(rotation.timeline.dps).toBeGreaterThanOrEqual(4800)
  expect(rotation.timeline.warnings).toEqual([])
  expect(rotation.timeline.rotationBalance?.repeatability).toEqual({ rounds: 2, warnings: [] })
  expect(teamActionCoverage(rotation.timeline.events).overlaps).toBeGreaterThan(0)
  expect(rotation.timeline.events.some(({ actionId, slot }) => slot === 0 && (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)).toBe(true)
}, 120_000)

it('keeps recorded five-star revelations in the three-star warehouse and finds the four-character benchmark', () => {
  const starter = createStarterPlayerBox()
  const oldBox = { ...starter, schemaVersion: 3, loadoutPresets: undefined,
    revelations: starter.revelations.filter(({ fixedRarity }) => !fixedRarity) }
  const box = ensureDefaultBoxOwnership(ensureDefaultBoxOwnership(oldBox))
  expect(box.quickGearRarity).toBe(3)
  expect(box.revelations.filter(({ fixedRarity }) => fixedRarity).map(({ revelationId }) => revelationId))
    .toEqual(['72500009', '72500011', '72500011', '72500011'])
  expect(box.loadoutPresets).toHaveLength(1)
  const lockedCharacterIds = fundedOpeningFixture.team.map(({ characterId }) => characterId)
  const progress: OptimizerProgress[] = []
  const result = optimizeFromPlayerBox({
    box, enemyId: fundedOpeningFixture.enemyId, formulaConfig: createDefaultFormulaConfig(),
    lockedCharacterIds, bannedCharacterIds: [],
    duration: 'repeatable', rotationPolicy: 'damage', enforceUniqueGear: false, searchScope: 'templates', topK: 1,
  }, (update) => progress.push(update))
  const [candidate] = result.candidates
  expect(result.evaluatedTeams).toBe(1)
  expect(progress[0]).toEqual({ phase: 'matching', unit: 'teams', completed: 0, total: 1 })
  expect(progress.some(({ phase }) => phase === 'screening')).toBe(false)
  expect(candidate?.team.map(({ characterId }) => characterId).sort()).toEqual([...lockedCharacterIds].sort())
  expect(candidate).toBeDefined()
  expect(canRecommendRotation({ ...candidate, ruleHits: {} })).toBe(true)
  expect(candidate.timeline.rotationBalance?.repeatability).toEqual({ rounds: 2, warnings: [] })
  expect(candidate.timeline.dps).toBeGreaterThanOrEqual(5846)
}, 120_000)

it('lets smart rotation try owned gear only when requested and keeps the chosen policy', () => {
  const team = [{ ...createDefaultMemberBuild(0, '1001'), level: 60,
    motiveId: null, suitId: null, suitPieceCount: 0, gearIds: [], revelationId: null }]
  const box = createStarterPlayerBox()
  box.motives = [{ uid: 'test-motive', motiveId: '12051001', refinement: 1 }]
  box.revelations = []
  box.availableSuitIds = []
  const request = {
    team, enemy: { ...ENEMY_MAP.get('dummy_zero_def')!, maxHp: 8000 },
    formulaConfig: createDefaultFormulaConfig(), endTick: 0, steps: [],
    objective: 'kill', preferredPolicy: 'swap',
  } as const
  const [fixed] = optimizeTimeline({ ...request, steps: [] }).candidates
  const [equipped] = optimizeTimeline({
    ...request, steps: [], loadoutInventory: { box, enforceUniqueGear: true },
  }).candidates
  expect(fixed.strategy.id).toBe('search_swap')
  expect(fixed.team).toBeUndefined()
  expect(equipped.strategy.id).toBe('search_swap_gear')
  expect(equipped.team?.[0].motiveId).toBe('12051001')
  expect(equipped.timeline.enemyKill!.tick).toBeLessThan(fixed.timeline.enemyKill!.tick!)
  expect(team[0].motiveId).toBeNull()
}, 120_000)

it('tries owned catalysts with smart rotation gear adjustments and ranks the actual kill tick', () => {
  const team = ['1001', '1008'].map((id, slot) => ({ ...createDefaultMemberBuild(slot, id), level: 60,
    motiveId: null, suitId: null, suitPieceCount: 0, gearIds: [], revelationId: null, catalystIds: [] }))
  const formulaConfig = { ...createDefaultFormulaConfig(), initialReactorEnergy: 100, maxTeamCatalystPower: 3 }
  const request = { team, formulaConfig, enemy: { ...ENEMY_MAP.get('dummy_zero_def')!, maxHp: 21_000 },
    endTick: 0, objective: 'kill', preferredPolicy: 'swap', steps: [] as RotationStep[] } as const
  const box = { ...createStarterPlayerBox(), motives: [], revelations: [], availableSuitIds: [], availableCatalystIds: ['21501037'] }
  const [fixed] = optimizeTimeline(request).candidates
  const [empty] = optimizeTimeline({
    ...request, loadoutInventory: { box: { ...box, availableCatalystIds: [] }, enforceUniqueGear: true },
  }).candidates
  const [fitted] = optimizeTimeline({ ...request, loadoutInventory: { box, enforceUniqueGear: true } }).candidates
  expect(fixed.team).toBeUndefined()
  expect(empty.team).toBeUndefined()
  expect(empty.timeline.enemyKill?.tick).toBe(fixed.timeline.enemyKill?.tick)
  expect(fitted.team?.map(({ catalystIds }) => catalystIds)).toEqual([[], ['21501037']])
  expect(computeTeamCatalystPower(fitted.team!)).toBeLessThanOrEqual(3)
  expect(fitted.timeline.buffSpans).toContainEqual(expect.objectContaining({ id: 'catalyst_21501037', sourceSlot: 1 }))
  expect(fitted.timeline.enemyKill!.tick).toBeLessThan(fixed.timeline.enemyKill!.tick!)
  expect(team.every(({ catalystIds }) => !catalystIds.length)).toBe(true)
}, 120_000)

it('preserves character investment and per-slot outfit levels when tuning from either warehouse mode', () => {
  const member: TeamMemberBuild = {
    ...createDefaultMemberBuild(0, '1001'), level: 60, constellation: 2, breakStage: 5,
    skillLevels: { basic: 5, skill: 6, ultimate: 7, chain: 8 }, enableTalents: false,
    motiveId: null, motiveLevel: 50, motiveBreakStage: 3, revelationId: '72300008',
  }
  equipGear(member, getStandardSuitGear('14', 3, 3, 40).map((piece, i) =>
    i === 0 ? getStandardSuitGear('14', 4, 4, 60)[0] : piece))
  const original = structuredClone(member)
  const box = {
    ...createStarterPlayerBox(), quickGearLevel: 70, quickGearRarity: 5,
    motives: [{ uid: 'owned-motive', motiveId: '12051001', refinement: 1 }],
    revelations: [{ uid: 'owned-book', revelationId: '72500009', studyLevels: [5, 0, 0] as [number, number, number] }],
    availableSuitIds: ['10'], availableCatalystIds: [],
  }
  const request = {
    team: [member], enemy: { ...ENEMY_MAP.get('dummy_zero_def')!, maxHp: 26_000, initialFullUlt: true },
    formulaConfig: createDefaultFormulaConfig(), steps: [] as RotationStep[], endTick: 0,
    objective: 'kill', preferredPolicy: 'swap',
  } as const
  const [quick] = optimizeTimeline({ ...request, loadoutInventory: { box, enforceUniqueGear: true } }).candidates
  const exactGears = getStandardSuitGear('10', 3, 5, 70).map(({ id }) => ({ uid: id, gearId: id, refinement: 5 }))
  const [exact] = optimizeTimeline({
    ...request, loadoutInventory: { box: { ...box, mode: 'exact', exactGears }, enforceUniqueGear: true },
  }).candidates
  expect(quick.team?.[0].revelationId).toBe('72300009')
  expect(quick.team?.[0].suitId).toBe('10')
  expect(exact.team?.[0].revelationId).toBe(original.revelationId)
  expect(exact.team?.[0].gearIds).toEqual(original.gearIds)
  for (const candidate of [quick, exact]) {
    const tuned = candidate.team![0]
    const specs = (build: TeamMemberBuild) => getEquippedGear(build).map(({ slot, rarity, level }) => [slot, rarity, level])
    expect(specs(tuned).slice(0, 3)).toEqual(specs(original))
    expect(tuned).toMatchObject({ level: 60, constellation: 2, breakStage: 5,
      skillLevels: original.skillLevels, enableTalents: false, motiveId: '12051001', motiveLevel: 50, motiveBreakStage: 3 })
  }
  expect(member).toEqual(original)
}, 120_000)

it('returns no repeatable recommendations when fewer than four characters are available', () => {
  const enemy = ENEMY_MAP.get(fixture.enemyId)!
  const formulaConfig = createDefaultFormulaConfig()
  const team = (fixture.team as TeamMemberBuild[]).slice(0, 3)
  expect(findRotationImprovements({ team, enemy, formulaConfig, objective: 'repeatable', steps: [], endTick: 0 }))
    .toMatchObject({ candidates: [], message: expect.stringContaining('四人') })
  const box = createStarterPlayerBox()
  box.characters = box.characters.filter(({ characterId }) => team.some((member) => member.characterId === characterId))
  expect(optimizeFromPlayerBox({
    box, enemyId: enemy.id, lockedCharacterIds: [], bannedCharacterIds: [], enforceUniqueGear: true, formulaConfig, topK: 1,
  })).toMatchObject({ candidates: [], message: expect.stringContaining('4 名') })
})
