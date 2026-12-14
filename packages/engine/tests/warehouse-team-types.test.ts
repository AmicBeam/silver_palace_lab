import { expect, it, vi } from 'vitest'
import {
  CHARACTER_MAP, ENEMY_MAP, MOTIVES, computeTeamStats, createDefaultFormulaConfig, createDefaultMemberBuild,
  createStarterPlayerBox, findRotationImprovements, getDefaultEnemy, getEquippedGear, isBreakRole,
  optimizeFromPlayerBox, optimizeTimeline, replayRotation,
} from '../src'
import type { OptimizerProgress, OptimizerStandings, TeamMemberBuild } from '../src'
import * as rotationSearch from '../src/rotationSearch'

it('prepares owned support charge gear for a blank smart rotation without changing character investment', () => {
  const team = ['1501', '1505', '1011', '1003'].map((id, slot) => ({ ...createDefaultMemberBuild(slot, id), level: 60 }))
  const box = createStarterPlayerBox()
  const request = {
    team, enemy: ENEMY_MAP.get('boss_cinderella_9001')!, formulaConfig: createDefaultFormulaConfig(),
    objective: 'repeatable', preferredPolicy: 'standard', steps: [], endTick: 0, holdResourcesForStun: false,
  } as const
  const prepared: Array<TeamMemberBuild[] | undefined> = []
  const planner = vi.spyOn(rotationSearch, 'findRotationImprovements').mockImplementation((_request, loadout) => {
    prepared.push(loadout?.prepareLoadout?.())
    return { current: null, candidates: [] }
  })
  try {
    optimizeTimeline(request)
    optimizeTimeline({ ...request, loadoutInventory: { box, enforceUniqueGear: false, disallowDuplicateMotives: true } })
    expect(prepared[0]).toBeUndefined()
    const adjusted = prepared[1]!
    expect(adjusted[0]).toEqual(team[0])
    const before = computeTeamStats(team)
    const after = computeTeamStats(adjusted)
    const outfitLevels = (member: TeamMemberBuild) => getEquippedGear(member).map(({ slot, level, rarity }) => [slot, level, rarity])
    for (const member of adjusted.slice(1)) {
      const original = team[member.slot]
      expect(member).toMatchObject({ characterId: original.characterId, level: original.level,
        constellation: original.constellation, skillLevels: original.skillLevels })
      expect(outfitLevels(member)).toEqual(outfitLevels(original))
      expect(after.members.get(member.slot)!.stats.ultChargeEff).toBeGreaterThan(before.members.get(member.slot)!.stats.ultChargeEff)
    }
  } finally {
    planner.mockRestore()
  }
})

it.each(['quick', 'exact'] as const)('starts the warehouse draft at the best owned charge rate for teammates (%s)', (mode) => {
  const ids = ['1502', '1505', '1504', '1501']
  const stop = new Error('Initial loadout reached the rotation search')
  const search = vi.spyOn(rotationSearch, 'searchRotationCandidates').mockImplementation(() => { throw stop })
  const motiveIds = ['12053001', '12043002', '12042004', '12042003', '12056002', '12056001', '12055003']
  const gearIds = ['71603131', '71603132', '71603133', '71603134', '71603151', '71603152', '71603153', '71603154']
  const box = {
    ...createStarterPlayerBox(), mode, loadoutPresets: [], revelationResearchLevel: 4,
    characters: ids.map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 10 })),
    motives: motiveIds.map((motiveId) => ({ uid: motiveId, motiveId, refinement: 1 })),
    revelations: ['72300018', '72300007'].map((revelationId) => ({
      uid: revelationId, revelationId, studyLevels: [5, 0, 0] as [number, number, number],
    })),
    availableSuitIds: ['13', '15'], availableCatalystIds: [],
    exactGears: gearIds.map((gearId) => ({ uid: gearId, gearId, refinement: 0 })),
  }
  try {
    expect(() => optimizeFromPlayerBox({
      box, enemyId: getDefaultEnemy().id, formulaConfig: createDefaultFormulaConfig(),
      duration: 'repeatable', enforceUniqueGear: false, disallowDuplicateMotives: true,
      topK: 1, bannedCharacterIds: [], lockedCharacterIds: ids, searchScope: 'templates',
    })).toThrow(stop)
    const [team] = search.mock.calls[0]
    expect(team[0]).toMatchObject({ characterId: '1501', motiveId: '12053001', suitId: '13', revelationId: '72300018' })
    expect(team[0].revelationResearch).toBeUndefined()
    const expected = { '1502': '12042003', '1505': '12056001', '1504': '12055003' } as const
    for (const member of team.slice(1)) {
      expect(member).toMatchObject({ motiveId: expected[member.characterId as keyof typeof expected],
        suitId: '15', revelationId: '72300007' })
      if (mode === 'quick') expect(member.revelationResearch).toContainEqual({ id: 'ultChargeEff', level: 4 })
      else expect(member.revelationResearch).toBeUndefined()
    }
  } finally {
    search.mockRestore()
  }
})

it('screens eligible lower-scoring characters within the same warehouse budget', () => {
  const enemy = { ...getDefaultEnemy(), id: 'warehouse-shortlist-coverage', maxHp: 1 }
  const search = vi.spyOn(rotationSearch, 'searchTeamRotations')
  ENEMY_MAP.set(enemy.id, enemy)
  try {
    const ids = ['1001', '1009', '1011', '1505', '1016', '1504', '1005', '1003', '1013', '1014']
    const box = {
      ...createStarterPlayerBox(), motives: [], revelations: [], availableSuitIds: [], availableCatalystIds: [],
      characters: ids.map((characterId, index) =>
        ({ characterId, level: index >= ids.length - 2 ? 20 : 60, constellation: 0, skillLevel: 10 })),
    }
    const result = optimizeFromPlayerBox({
      box, enemyId: enemy.id, formulaConfig: createDefaultFormulaConfig(), duration: 'kill', rotationPolicy: 'damage',
      enforceUniqueGear: false, topK: 1, bannedCharacterIds: [], lockedCharacterIds: ['1001'], searchScope: 'templates',
    })
    const screened = search.mock.calls.slice(0, result.evaluatedTeams)
    expect(result.evaluatedTeams).toBe(18)
    expect(screened.every((call) => call[6]?.screenOnly === true)).toBe(true)
    const screenedIds = new Set(screened.flatMap(([team]) => team.map(({ characterId }) => characterId)))
    expect(screenedIds.has('1013')).toBe(true)
    expect(screenedIds.has('1014')).toBe(true)
    expect(result.candidates).toHaveLength(1)
  } finally {
    search.mockRestore()
    ENEMY_MAP.delete(enemy.id)
  }
}, 30_000)

it('uses the shared rotation search for preferred warehouse teams and falls back for a nonstandard locked squad', () => {
  const enemy = { ...getDefaultEnemy(), id: 'warehouse-team-types', maxHp: 1 }
  const formulaConfig = createDefaultFormulaConfig()
  const direct = ['1001', '1009', '1505', '1003']
  const outsideTemplate = ['1001', '1009', '1505', '1501']
  const box = {
    ...createStarterPlayerBox(), motives: [], revelations: [], availableSuitIds: [], availableCatalystIds: [],
    characters: [...direct, '1501'].map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 10 })),
  }
  const request = {
    box, enemyId: enemy.id, formulaConfig, duration: 'kill' as const, rotationPolicy: 'damage' as const,
    enforceUniqueGear: false, topK: 1, bannedCharacterIds: [],
  }
  ENEMY_MAP.set(enemy.id, enemy)
  try {
    const progress: OptimizerProgress[] = []
    const preferred = optimizeFromPlayerBox({ ...request, lockedCharacterIds: ['1001'], searchScope: 'templates' },
      (event) => progress.push(event))
    const [candidate] = preferred.candidates
    expect(preferred.evaluatedTeams).toBe(1)
    expect(preferred.canSearchMore).toBeUndefined()
    expect(progress).toEqual([
      { phase: 'matching', unit: 'teams', completed: 0, total: 1 },
      { phase: 'matching', unit: 'teams', completed: 1, total: 1 },
      { phase: 'screening', unit: 'teams', completed: 0, total: 1 },
      { phase: 'screening', unit: 'teams', completed: 1, total: 1 },
      { phase: 'refining', unit: 'teams', completed: 0, total: 1 },
      { phase: 'refining', unit: 'teams', completed: 1, total: 1 },
      { phase: 'ranking', completed: 0, total: 1 },
      { phase: 'ranking', completed: 1, total: 1 },
    ])
    expect(new Set(candidate.team.map(({ characterId }) => characterId))).toEqual(new Set(direct))
    const [manual] = findRotationImprovements({
      team: candidate.team, enemy, formulaConfig, objective: 'kill', preferredPolicy: 'damage', steps: [], endTick: 0,
    }).candidates
    expect(candidate.steps).toEqual(manual.steps)
    expect(candidate.timeline).toEqual(manual.timeline)

    const lockedRequest = { ...request, lockedCharacterIds: outsideTemplate }
    const empty = optimizeFromPlayerBox({ ...lockedRequest, searchScope: 'templates' })
    expect(empty).toMatchObject({ candidates: [], evaluatedTeams: 0, canSearchMore: true })
    const fallback = optimizeFromPlayerBox({ ...lockedRequest, searchScope: 'other' })
    expect(fallback.evaluatedTeams).toBe(1)
    expect(fallback.canSearchMore).toBeUndefined()
    expect(new Set(fallback.candidates[0].team.map(({ characterId }) => characterId))).toEqual(new Set(outsideTemplate))
    expect(fallback.candidates[0].timeline.enemyKill?.maxHp).toBe(1)

    const resonance = optimizeFromPlayerBox({
      ...request, lockedCharacterIds: ['1004'], searchScope: 'templates',
      box: { ...box, characters: ['1004', '1008', '1505', '1003', '1014'].map((characterId) =>
        ({ characterId, level: 60, constellation: 0, skillLevel: 10 })) },
    })
    expect(resonance.evaluatedTeams).toBe(2)
    const roster = resonance.candidates[0].team.map(({ characterId }) => characterId)
    expect(roster).toEqual(expect.arrayContaining(['1004', '1008', '1505']))
    expect(roster.filter((id) => id === '1003' || id === '1014')).toHaveLength(1)

    const pairStandings: OptimizerStandings[] = []
    const pair = optimizeFromPlayerBox({
      ...request, lockedCharacterIds: [], twoTeams: true, searchScope: 'templates',
      requireSurvivalSlot: true,
      box: { ...box, characters: [...direct, '1004', '1008', '1507', '1014'].map((characterId) =>
        ({ characterId, level: 60, constellation: 0, skillLevel: 10 })) },
    }, undefined, (standings) => pairStandings.push(standings)).pairs?.[0]
    const teamed = pair?.teams.map(({ team }) => team.map(({ characterId }) => characterId)) ?? []
    expect(teamed).toHaveLength(2)
    expect(teamed.find((members) => members.includes('1001'))).toContain('1009')
    expect(teamed.find((members) => !members.includes('1001'))).toEqual(expect.arrayContaining(['1004', '1008']))
    expect(teamed.every((members) => members.filter((id) => id === '1003' || id === '1014').length === 1)).toBe(true)
    const displayedPair = pairStandings.at(-1)?.pairs?.[0]
    expect(displayedPair?.harmonicDps).toBe(pair?.harmonicDps)
    expect(displayedPair?.teams.map(({ steps }) => steps)).toEqual(pair?.teams.map(({ steps }) => steps))

    const twoTeamRequest = {
      ...request, lockedCharacterIds: [], twoTeams: true,
      box: { ...box, characters: [...outsideTemplate, '1004', '1008', '1502', '1014'].map((characterId) =>
        ({ characterId, level: 60, constellation: 0, skillLevel: 10 })) },
      requireSurvivalSlot: true,
    }
    expect(optimizeFromPlayerBox({ ...twoTeamRequest, searchScope: 'templates' }))
      .toMatchObject({ pairs: [], evaluatedTeams: 0, canSearchMore: true })
    const pairProgress: OptimizerProgress[] = []
    const morePairs = optimizeFromPlayerBox({ ...twoTeamRequest, searchScope: 'other' }, (event) => pairProgress.push(event))
    expect(morePairs.pairs).toHaveLength(1)
    expect(morePairs.pairs![0].teams.every(({ team }) =>
      team.filter(({ characterId }) => characterId === '1502' || characterId === '1014').length === 1)).toBe(true)
    expect(morePairs.canSearchMore).toBeUndefined()
    expect(pairProgress).toContainEqual(expect.objectContaining({ phase: 'refining', unit: 'pairs', completed: 1 }))
  } finally {
    ENEMY_MAP.delete(enemy.id)
  }
}, 30_000)

it('enforces the survival slot in template teams, alternative teams, and idle replacements', () => {
  const enemy = { ...getDefaultEnemy(), id: 'warehouse-survival-slot', maxHp: 1 }
  const makeBox = (ids: string[]) => ({
    ...createStarterPlayerBox(), motives: [], revelations: [], availableSuitIds: [], availableCatalystIds: [],
    characters: ids.map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 10 })),
  })
  const healers = new Set(['1003', '1014', '1502'])
  const request = {
    box: makeBox(['1001', '1009', '1505', '1005', '1003', '1014']),
    enemyId: enemy.id, formulaConfig: createDefaultFormulaConfig(), duration: 'kill' as const,
    enforceUniqueGear: false, topK: 3, bannedCharacterIds: [], lockedCharacterIds: ['1001', '1009', '1505'],
    requireSurvivalSlot: true, searchScope: 'templates' as const,
  }
  ENEMY_MAP.set(enemy.id, enemy)
  try {
    const updates: OptimizerStandings[] = []
    const phases: string[] = []
    const preferred = optimizeFromPlayerBox(request, ({ phase }) => phases.push(phase), (standings) => {
      expect(phases.at(-1)).toBe('refining')
      updates.push(standings)
    })
    expect(preferred.evaluatedTeams).toBe(2)
    expect(preferred.candidates).toHaveLength(2)
    expect(updates.map(({ candidates }) => candidates.length)).toEqual([1, 2])
    const displayed = updates.at(-1)!.candidates
    expect(displayed.map(({ rank, steps }) => ({ rank, steps }))).toEqual(
      preferred.candidates.map(({ rank, steps }) => ({ rank, steps })),
    )
    expect(displayed.every(({ upgradeHints, idleReplacements }) => !upgradeHints.length && !idleReplacements)).toBe(true)
    for (const candidate of preferred.candidates) {
      expect(candidate.team.filter(({ characterId }) => healers.has(characterId!))).toHaveLength(1)
      for (const { member } of candidate.idleReplacements ?? []) {
        expect(healers.has(member.characterId!)).toBe(true)
      }
    }
    expect(optimizeFromPlayerBox({ ...request, requireSurvivalSlot: false }).evaluatedTeams).toBe(3)

    const otherRequest = { ...request, box: makeBox(['1001', '1501', '1009', '1505', '1003', '1014']),
      lockedCharacterIds: ['1001', '1501', '1009'] }
    expect(optimizeFromPlayerBox(otherRequest)).toMatchObject({ candidates: [], canSearchMore: true })
    const other = optimizeFromPlayerBox({ ...otherRequest, searchScope: 'other' })
    expect(other.evaluatedTeams).toBe(2)
    expect(other.candidates).toHaveLength(2)
    expect(other.candidates.every(({ team }) => team.filter(({ characterId }) => healers.has(characterId!)).length === 1)).toBe(true)

    const noHealer = { ...request, bannedCharacterIds: ['1003', '1014'] }
    expect(optimizeFromPlayerBox(noHealer)).toMatchObject({ candidates: [], evaluatedTeams: 0 })
    expect(optimizeFromPlayerBox({ ...request, lockedCharacterIds: ['1001', '1009', '1003', '1014'] }))
      .toMatchObject({ candidates: [], evaluatedTeams: 0 })
  } finally {
    ENEMY_MAP.delete(enemy.id)
  }
}, 30_000)

it('tries at most one breaker first and retries multi-breaker teams when needed', () => {
  const enemy = { ...getDefaultEnemy(), id: 'warehouse-breaker-cap', maxHp: 1 }
  const noBreaker = ['1001', '1505', '1005', '1003']
  const twoBreakers = ['1001', '1009', '1011', '1003']
  const offTemplate = ['1001', '1501', '1009', '1011']
  const box = {
    ...createStarterPlayerBox(), motives: [], revelations: [], availableSuitIds: [], availableCatalystIds: [],
    characters: [...new Set([...noBreaker, ...twoBreakers, ...offTemplate])].map((characterId) =>
      ({ characterId, level: 60, constellation: 0, skillLevel: 10 })),
  }
  const request = {
    box, enemyId: enemy.id, formulaConfig: createDefaultFormulaConfig(), duration: 'kill' as const,
    enforceUniqueGear: false, topK: 1, bannedCharacterIds: [],
  }
  ENEMY_MAP.set(enemy.id, enemy)
  try {
    const progress: OptimizerProgress[] = []
    const ordinary = optimizeFromPlayerBox({ ...request, lockedCharacterIds: ['1001', '1003'], searchScope: 'templates' },
      (event) => progress.push(event))
    expect(ordinary.candidates).toHaveLength(1)
    expect(progress.every((event) => !event.expandedBreakerSearch)).toBe(true)
    const withoutBreaker = optimizeFromPlayerBox({ ...request, lockedCharacterIds: noBreaker, searchScope: 'templates' })
    expect(withoutBreaker.candidates.map(({ team }) => new Set(team.map(({ characterId }) => characterId))))
      .toEqual([new Set(noBreaker)])

    const multiBreakerProgress: OptimizerProgress[] = []
    const templateFallback = optimizeFromPlayerBox({ ...request, lockedCharacterIds: twoBreakers, searchScope: 'templates' },
      (event) => multiBreakerProgress.push(event))
    expect(templateFallback).toMatchObject({ evaluatedTeams: 1 })
    expect(templateFallback.candidates.map(({ team }) => new Set(team.map(({ characterId }) => characterId))))
      .toEqual([new Set(twoBreakers)])
    expect(multiBreakerProgress).toContainEqual({
      phase: 'matching', unit: 'teams', completed: 0, total: 1, expandedBreakerSearch: true,
    })

    expect(optimizeFromPlayerBox({ ...request, lockedCharacterIds: offTemplate, searchScope: 'templates' }))
      .toMatchObject({ evaluatedTeams: 0, candidates: [], canSearchMore: true })
    const otherFallback = optimizeFromPlayerBox({ ...request, lockedCharacterIds: offTemplate, searchScope: 'other' })
    expect(otherFallback.candidates.map(({ team }) => new Set(team.map(({ characterId }) => characterId))))
      .toEqual([new Set(offTemplate)])

    const actualSearch = rotationSearch.searchRotationCandidates
    const search = vi.spyOn(rotationSearch, 'searchRotationCandidates')
    search.mockImplementation((team, ...args) => team.filter(({ characterId }) =>
      isBreakRole(CHARACTER_MAP.get(characterId!)?.roleTag)).length > 1 ? actualSearch(team, ...args) : [])
    try {
      const afterFailedFinalists = optimizeFromPlayerBox({ ...request, lockedCharacterIds: ['1001', '1003'], searchScope: 'templates' })
      expect(afterFailedFinalists.candidates.map(({ team }) => new Set(team.map(({ characterId }) => characterId))))
        .toEqual([new Set(twoBreakers)])
      expect(afterFailedFinalists.evaluatedTeams).toBeGreaterThan(1)
    } finally {
      search.mockRestore()
    }

    const pairedRoster = ['1001', '1004', '1009', '1011', '1006', '1003', '1014', '1505']
    const pairProgress: OptimizerProgress[] = []
    const pairedFallback = optimizeFromPlayerBox({
      ...request, twoTeams: true, requireSurvivalSlot: true, searchScope: 'templates',
      lockedCharacterIds: ['1009', '1011', '1006'],
      box: { ...box, characters: pairedRoster.map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 10 })) },
    }, (event) => pairProgress.push(event))
    expect(pairedFallback.pairs).toHaveLength(1)
    expect(pairedFallback.pairs![0].teams.map(({ team }) =>
      team.filter(({ characterId }) => isBreakRole(CHARACTER_MAP.get(characterId!)?.roleTag)).length).sort())
      .toEqual([1, 2])
    expect(pairProgress.some((event) => event.expandedBreakerSearch)).toBe(true)
  } finally {
    ENEMY_MAP.delete(enemy.id)
  }
}, 30_000)

it('deduplicates motive types without reserving other gear, including across a two-team result', () => {
  const enemy = { ...getDefaultEnemy(), id: 'warehouse-distinct-motives', maxHp: 1 }
  const motiveId = MOTIVES.find(({ profession }) => profession === '护卫')!.id
  const starter = createStarterPlayerBox()
  const pairedIds = ['1001', '1009', '1505', '1003', '1004', '1008', '1507', '1014']
  const box = {
    ...starter,
    characters: [...pairedIds, '1006'].map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 10 })),
    motives: [{ uid: 'copy-a', motiveId, refinement: 1 }, { uid: 'copy-b', motiveId, refinement: 2 }],
    revelations: [{ ...starter.revelations[0], fixedRarity: true }],
    availableSuitIds: [], availableCatalystIds: [],
  }
  const req = {
    box, enemyId: enemy.id, formulaConfig: createDefaultFormulaConfig(), duration: 'kill' as const,
    enforceUniqueGear: false, topK: 1, bannedCharacterIds: [], searchScope: 'templates' as const,
    lockedCharacterIds: ['1001', '1003', '1006', '1505'], requireSurvivalSlot: true, disallowDuplicateMotives: true,
  }
  ENEMY_MAP.set(enemy.id, enemy)
  try {
    const [single] = optimizeFromPlayerBox(req).candidates
    expect(single.team.filter((member) => member.motiveId === motiveId)).toHaveLength(1)
    expect(single.team.filter(({ revelationId }) => revelationId === single.team[0].revelationId)).toHaveLength(4)
    expect(single.team[0].revelationId).toBeTruthy()
    const [unrestricted] = optimizeFromPlayerBox({ ...req, disallowDuplicateMotives: false }).candidates
    expect(unrestricted.team.filter((member) => member.motiveId === motiveId)).toHaveLength(2)

    const [pair] = optimizeFromPlayerBox({
      ...req, twoTeams: true, lockedCharacterIds: [], bannedCharacterIds: ['1006'],
    }).pairs!
    const members = pair.teams.flatMap(({ team }) => team)
    expect(members.filter((member) => member.motiveId === motiveId)).toHaveLength(1)
    expect(members.filter(({ revelationId }) => revelationId === single.team[0].revelationId)).toHaveLength(8)
  } finally {
    ENEMY_MAP.delete(enemy.id)
  }
}, 30_000)

it('counts template teams with locks, bans, distinct Detectives and the initial breaker cap', () => {
  const box = createStarterPlayerBox()
  box.characters.push({ ...box.characters.find(({ characterId }) => characterId === '1001')!, characterId: '1002' })
  const bannedCharacterIds = ['1014']
  const lockedCharacterIds = ['1505']
  const available = box.characters.map(({ characterId }) => characterId).filter((id) => !bannedCharacterIds.includes(id))
  let expected = 0
  for (const [a, first] of available.entries()) for (const [b, second] of available.entries()) {
    if (b <= a) continue
    for (const [c, third] of available.entries()) {
      if (c <= b) continue
      for (const fourth of available.slice(c + 1)) {
        const squad = [first, second, third, fourth]
        if (!squad.includes('1505') || (squad.includes('1001') && squad.includes('1002'))) continue
        const roles = squad.map((id) => CHARACTER_MAP.get(id)?.roleTag)
        const direct = roles.filter((role) => role === '战技输出').length
        const resonance = roles.filter((role) => role === '谐振输出').length
        const breakers = roles.filter(isBreakRole).length
        const survival = roles.filter((role) => role?.endsWith('治疗')).length
        const support = roles.filter((role) => role?.endsWith('支援')).length
        if (survival <= 1 && breakers <= 1 && direct + resonance + breakers + survival + support === 4 &&
          ((direct === 1 && resonance === 0) || (direct === 0 && resonance >= 1 && resonance <= 2))) expected++
      }
    }
  }
  const progress: OptimizerProgress[] = []
  const stop = new Error('Finished enumerating')
  expect(() => optimizeFromPlayerBox({
    box, lockedCharacterIds, bannedCharacterIds, enemyId: getDefaultEnemy().id, duration: 'repeatable',
    searchScope: 'templates', topK: 3, enforceUniqueGear: false, formulaConfig: createDefaultFormulaConfig(),
  }, (event) => {
    if (event.phase !== 'matching') throw stop
    progress.push(event)
  })).toThrow(stop)
  expect(expected).toBeGreaterThan(0)
  expect(progress[0]).toEqual({ phase: 'matching', unit: 'teams', completed: 0, total: expected })
  expect(progress.at(-1)).toEqual({ phase: 'matching', unit: 'teams', completed: expected, total: expected })
})


it.each([
  { state: 'closed', sustainable: true },
  { state: 'open', sustainable: false },
])('only publishes a warehouse draft with a closed resource loop ($state)', ({ sustainable }) => {
  const enemy = getDefaultEnemy()
  const ids = ['1001', '1009', '1505', '1003']
  const box = {
    ...createStarterPlayerBox(), motives: [], revelations: [], availableSuitIds: [], availableCatalystIds: [],
    characters: ids.map((characterId) => ({ characterId, level: 60, constellation: 0, skillLevel: 10 })),
  }
  const req = {
    box, enemyId: enemy.id, formulaConfig: createDefaultFormulaConfig(), duration: 'repeatable' as const,
    enforceUniqueGear: false, topK: 3, bannedCharacterIds: [], lockedCharacterIds: ids, searchScope: 'templates' as const,
    holdResourcesForStun: false,
  }
  const rotationSettings = { mode: 'repeatable' as const }
  const steps = [{ id: 'opening', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }]
  const search = vi.spyOn(rotationSearch, 'searchRotationCandidates').mockImplementation((team, enemy, config) => {
    const timeline = replayRotation(team, steps, enemy, config, 10, rotationSettings)
    return [{
      steps,
      timeline: { ...timeline, rotationBalance: { resources: [], ...timeline.rotationBalance, sustainable } },
      rotationSettings,
      strategy: { id: 'opening', name: '试算', description: '', archetype: 'custom', targetDurationSec: 1, rules: [] },
      ruleHits: {},
    }]
  })
  const ultimates = vi.spyOn(rotationSearch, 'compareUltimateInsertions').mockImplementation((_, opening) =>
    ({ best: opening, energyLimited: new Set<number>() }))
  const retry = vi.spyOn(rotationSearch, 'retryRepeatableRotations').mockReturnValue([])
  try {
    const standings: OptimizerStandings[] = []
    const result = optimizeFromPlayerBox(req, undefined, (entry) => standings.push(entry))
    expect(result.candidates).toEqual([])
    if (sustainable) {
      expect(result.draft?.steps).toEqual(steps)
      expect(result.draft?.timeline.rotationBalance?.sustainable).toBe(true)
      expect(standings).toEqual([{ candidates: [], draft: result.draft }])
    } else {
      expect(result).not.toHaveProperty('draft')
      expect(standings).toEqual([])
    }
    expect(ultimates).toHaveBeenCalled()
    expect(search.mock.calls[0]?.[5]).toEqual(expect.objectContaining({ holdResourcesForStun: false }))
    expect(retry.mock.calls.map((call) => call[4])).toEqual([
      expect.objectContaining({ withoutStunWindow: true, holdResourcesForStun: false }),
      { holdResourcesForStun: false },
    ])
  } finally {
    search.mockRestore()
    ultimates.mockRestore()
    retry.mockRestore()
  }
})
