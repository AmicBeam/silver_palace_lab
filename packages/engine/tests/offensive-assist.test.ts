import { expect, it } from 'vitest'
import {
  ACTION_MAP, CHARACTERS, createDefaultFormulaConfig, createDefaultMemberBuild, createDefaultTeam,
  getAllowedForegroundActionsFromTimeline, getDefaultEnemy, optimizeTimeline, replayRotation, simulateTimeline,
} from '../src'
import type { RotationStep } from '../src'
import { createStarterPlayerBox } from '../src/playerBox'
import { assistNextAction, isAssistControl } from '../src/offensiveAssist'

const enemy = getDefaultEnemy()
const config = createDefaultFormulaConfig()

function play(id: string, count: number, primary?: number) {
  const team = [createDefaultMemberBuild(0, id)]
  const rules = { ...config, initialRotationResources: { [id]: { primary } } }
  const steps: RotationStep[] = []
  for (let i = 0; i < count; i++) {
    const sim = simulateTimeline(team, steps, enemy, rules, 0)
    const moves = getAllowedForegroundActionsFromTimeline(team, sim, enemy, rules, 0, sim.totalTicks)
    const next = assistNextAction(id, 0, sim.events, sim.snapshots.at(-1)!, moves, false)
    if (!next) break
    steps.push({ id: String(i), actionId: next, slot: 0, startTick: sim.totalTicks, timeBasis: 'battle' })
  }
  const result = simulateTimeline(team, steps, enemy, rules, 0)
  expect(result.warnings).toEqual([])
  return result.events.map(event => event.shortName)
}

it('has an assisted opener for every playable character', () => {
  for (const { id, name } of CHARACTERS) expect(play(id, 1), name).toHaveLength(1)
})

it('leaves non-A/E inputs available even when a right-click is classified as a skill', () => {
  for (const id of ['1014_1014400201_SelfSkill', '1014_1014400201_release_SelfSkill',
    '1004_10044002_Ultimate', '1004_10042011_ChainSkill', '1004_10045001_Execution']) {
    expect(isAssistControl(ACTION_MAP.get(id)!)).toBe(true)
  }
  for (const id of ['1004_10041011_BasicAttack', '1004_10044001_SelfSkill', '1011_10111001_BasicAttack']) {
    expect(isAssistControl(ACTION_MAP.get(id)!)).toBe(false)
  }
})

it('uses the resource-gated chains rather than individual legal manual actions', () => {
  expect(play('1007', 4, 0)).toEqual(['A1', 'A2', 'A3', '波澜香槟'])
  expect(play('1007', 1, 1)).toEqual(['A1'])
  expect(play('1007', 1, 6)).toEqual(['波澜香槟'])
  expect(play('1501', 5)).toEqual(['扫射', '蓄力 Z1', 'A3', 'A4', '装填'])
  expect(play('1001', 8)).toEqual(['射击1', '射击2', 'A5', '射击3', '蓄力2级·快', '射击1', '射击2', '蓄力强化 E'])
})

it('applies the mode multiplier once per hit, including resonance, before kill clipping', () => {
  const target = { ...enemy, resonanceThreshold: 100 }
  const team = [createDefaultMemberBuild(0, '1007')]
  const steps = [{ id: 'a', slot: 0, actionId: '1007_10071011_BasicAttack', startTick: 0 }]
  const ordinary = replayRotation(team, steps, target, config, 100)
  const assisted = replayRotation(team, steps, target, config, 100, { mode: 'single', offensiveAssist: true })
  expect(ordinary.resonanceDamage).toBeGreaterThan(0)
  expect(Math.abs(assisted.directDamage - ordinary.directDamage * 0.96)).toBeLessThan(1)
  expect(Math.abs(assisted.resonanceDamage - ordinary.resonanceDamage * 0.96)).toBeLessThan(1)
  expect(assisted.totalDamage).toBe(assisted.events[0].damage)
  expect(assisted.totalDamage).toBe(assisted.slotDamage[0])
  const victim = { ...target, maxHp: Math.floor((assisted.totalDamage + ordinary.totalDamage) / 2) }
  expect(replayRotation(team, steps, victim, config, 100, { mode: 'single', stopAtKill: true }).enemyKill?.tick).not.toBeNull()
  expect(replayRotation(team, steps, victim, config, 100, { mode: 'single', stopAtKill: true, offensiveAssist: true }).enemyKill?.tick).toBeNull()
  expect(replayRotation(team, steps, target, config, 100).totalDamage).toBe(ordinary.totalDamage)
})

it.each(['quick', 'deep'] as const)('does not reuse a manual axis in %s search', searchMode => {
  const team = [createDefaultMemberBuild(0, '1007')]
  const target = { ...enemy, maxHp: 10000, initialFullUlt: false }
  const rules = { ...config, initialRotationResources: { '1007': { primary: 1, ultimate: 0 } } }
  const result = optimizeTimeline({ team, enemy: target, formulaConfig: rules, preferredPolicy: 'assist',
    steps: [{ id: 'manual', slot: 0, actionId: '1007_10074002_SelfSkill', startTick: 0 }], objective: 'kill', endTick: 0, searchMode })
  expect(result.candidates.length).toBeGreaterThan(0)
  for (const candidate of result.candidates) {
    expect(candidate.rotationSettings).toMatchObject({ offensiveAssist: true, stopAtKill: true })
    expect(candidate.steps[0].actionId).toBe('1007_10071011_BasicAttack')
    expect(candidate.steps.some(s => s.actionId === '1007_10074002_SelfSkill')).toBe(false)
    expect(replayRotation(team, candidate.steps, target, rules, 0, candidate.rotationSettings).totalDamage).toBe(candidate.timeline.totalDamage)
  }
}, 30000)

it('uses the standard equipment pass without losing the assist modifier', () => {
  const team = [{ ...createDefaultMemberBuild(0, '1001'), motiveId: null, revelationId: null,
    suitId: null, suitPieceCount: 0, gearIds: [], catalystIds: [] }]
  const target = { ...enemy, maxHp: 20_000, initialFullUlt: true }
  const result = optimizeTimeline({ team, enemy: target, formulaConfig: config, steps: [], endTick: 0,
    preferredPolicy: 'assist', searchMode: 'quick', objective: 'kill',
    loadoutInventory: { box: createStarterPlayerBox(), enforceUniqueGear: false } })
  const tuned = result.candidates.find(candidate => candidate.team)
  expect(tuned?.rotationSettings).toMatchObject({ offensiveAssist: true, stopAtKill: true })
  expect(tuned?.timeline.totalDamage).toBe(replayRotation(tuned!.team!, tuned!.steps, target, config, 0, tuned!.rotationSettings).totalDamage)
}, 30000)

it('finds a repeatable assisted plan with adjustable handoffs and ultimates on the default team', () => {
  const team = createDefaultTeam()
  const { candidates } = optimizeTimeline({ team, enemy, formulaConfig: config, steps: [], endTick: 0,
    preferredPolicy: 'assist', searchMode: 'quick', objective: 'repeatable', holdResourcesForStun: false })
  expect(candidates.length).toBeGreaterThan(0)
  const plan = candidates[0]
  expect(plan.strategy.id).toContain('_beam_')
  expect(plan.searchLimitTicks).toBe(600)
  expect(plan.holdResourcesForStun).toBe(false)
  expect(plan.timeline.totalSeconds).toBeLessThanOrEqual(60)
  expect(plan.rotationSettings).toEqual({ mode: 'repeatable', offensiveAssist: true })
  const replay = replayRotation(team, plan.steps, enemy, config, 0, plan.rotationSettings)
  expect(replay.rotationBalance?.sustainable).toBe(true)
  expect(replay.totalDamage).toBe(plan.timeline.totalDamage)
  expect(replay.warnings).toEqual([])
  expect(new Set(plan.steps.map(s => s.slot)).size).toBeGreaterThan(1)
  expect(replay.events.some(e => e.skillType === 'Ultimate')).toBe(true)
  for (const event of replay.events) {
    const action = ACTION_MAP.get(event.actionId)!
    if (isAssistControl(action)) continue
    expect(['10012101', '10012102', '15011011', '15011021', '15022001', '15044001']).not.toContain(action.skillId)
  }
}, 120000)
