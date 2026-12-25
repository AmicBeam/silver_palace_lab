import { describe, expect, it } from 'vitest'
import {
  ACTIONS_BY_CHAR, canRecommendRotation, compareTeamPlans, createDefaultFormulaConfig, createDefaultMemberBuild,
  getDefaultEnemy, replayRotation,
} from '../src'
import type { RotationStep, StrategySimulationResult } from '../src'

const team = ['1001', '1505', '1009', '1003'].map((id, slot) => createDefaultMemberBuild(slot, id))
const enemy = { ...getDefaultEnemy(), initialFullUlt: true }
const config = createDefaultFormulaConfig()
const rotationSettings = { mode: 'repeatable', initialFullUlt: true } as const

function closedCandidate(withMainUltimate: boolean, withSupportUltimate: boolean, dps: number): StrategySimulationResult {
  const slots = [...(withMainUltimate ? [0] : []), ...(withSupportUltimate ? [1] : [])]
  const steps: RotationStep[] = [
    { id: 'main', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 },
    { id: 'support', slot: 1, actionId: '1505_15051011_BasicAttack', startTick: 20 },
    ...slots.map((slot) => ({
      id: `q-${slot}`, slot, actionId: ACTIONS_BY_CHAR.get(team[slot].characterId!)!.find(({ ultCost }) => ultCost > 0)!.id,
      startTick: 40 + slot * 30,
    })),
  ]
  const timeline = replayRotation(team, steps, enemy, config, 100, rotationSettings)
  expect(timeline.warnings).toEqual([])
  expect(timeline.events.length).toBeGreaterThan(1)
  // Model closed routes with distinct Q coverage and damage for selection only.
  const events = timeline.events.map((event, index) => index === 0 ? { ...event, endTick: 21 } : event)
  return {
    steps, timeline: { ...timeline, events, dps, rotationBalance: { resources: [], sustainable: true } },
    strategy: { id: 'selection', name: 'selection', description: '', archetype: 'custom', targetDurationSec: 10, rules: [] },
    rotationSettings, ruleHits: {}, holdResourcesForStun: false, stunCycleCompleted: true,
  }
}

describe('repeatable plans without a stun-window preference', () => {
  it('ends the replay at the last action even if stun recovery is pending', () => {
    const steps: RotationStep[] = [{ id: 'opening', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }]
    const timeline = replayRotation(team, steps, { ...enemy, maxStun: 1 }, config, 0, rotationSettings)
    expect(timeline.stunCount).toBe(1)
    expect(timeline.snapshots.at(-1)!.enemyStunEndTick).toBeGreaterThan(timeline.totalTicks)
    expect(timeline.totalTicks).toBe(timeline.events.at(-1)!.endTick)
  })

  it('prefers a main damage dealer Q in a closed route', () => {
    const withQ = closedCandidate(true, false, 5000)
    const noQ = closedCandidate(false, true, 5500)
    expect(canRecommendRotation(noQ, true, team)).toBe(false)
    expect(canRecommendRotation(withQ, true, team)).toBe(true)
    for (const plan of [noQ, withQ]) {
      const assisted = { ...plan, rotationSettings: { ...rotationSettings, offensiveAssist: true } }
      expect(canRecommendRotation(assisted, true, team)).toBe(canRecommendRotation(plan, true, team))
    }
    expect(compareTeamPlans(withQ, noQ, team)).toBeLessThan(0)
  })

  it('allows a teammate to skip their Q when DPS improves', () => {
    const oneQ = closedCandidate(true, false, 5000)
    const twoQ = closedCandidate(true, true, 4999)
    expect(compareTeamPlans(oneQ, twoQ, team)).toBeLessThan(0)
  })
})
