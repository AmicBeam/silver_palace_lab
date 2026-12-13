import { expect, it, vi } from 'vitest'
import {
  ENEMY_MAP, createDefaultFormulaConfig, createStarterPlayerBox, findRotationImprovements, getDefaultEnemy,
  optimizeFromPlayerBox,
} from '../src'
import type { OptimizerProgress } from '../src'
import * as rotationSearch from '../src/rotationSearch'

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
      ...Array.from({ length: 5 }, (_, completed) => ({ phase: 'matching', unit: 'teams', completed, total: 4 })),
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

    const pair = optimizeFromPlayerBox({
      ...request, lockedCharacterIds: [], twoTeams: true, searchScope: 'templates',
      box: { ...box, characters: [...direct, '1004', '1008', '1507', '1014'].map((characterId) =>
        ({ characterId, level: 60, constellation: 0, skillLevel: 10 })) },
    }).pairs?.[0]
    const teamed = pair?.teams.map(({ team }) => team.map(({ characterId }) => characterId)) ?? []
    expect(teamed).toHaveLength(2)
    expect(teamed.find((members) => members.includes('1001'))).toContain('1009')
    expect(teamed.find((members) => !members.includes('1001'))).toEqual(expect.arrayContaining(['1004', '1008']))

    const twoTeamRequest = {
      ...request, lockedCharacterIds: [], twoTeams: true,
      box: { ...box, characters: [...outsideTemplate, '1004', '1008', '1507', '1014'].map((characterId) =>
        ({ characterId, level: 60, constellation: 0, skillLevel: 10 })) },
    }
    expect(optimizeFromPlayerBox({ ...twoTeamRequest, searchScope: 'templates' }))
      .toMatchObject({ pairs: [], evaluatedTeams: 0, canSearchMore: true })
    const pairProgress: OptimizerProgress[] = []
    const morePairs = optimizeFromPlayerBox({ ...twoTeamRequest, searchScope: 'other' }, (event) => pairProgress.push(event))
    expect(morePairs.pairs).toHaveLength(1)
    expect(morePairs.canSearchMore).toBeUndefined()
    expect(pairProgress).toContainEqual(expect.objectContaining({ phase: 'refining', unit: 'pairs', completed: 1 }))
  } finally {
    ENEMY_MAP.delete(enemy.id)
  }
}, 30_000)
