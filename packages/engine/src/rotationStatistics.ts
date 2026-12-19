import { ACTION_MAP, CHARACTER_MAP } from './catalog'
import { trunc4 } from './fixed'
import { configForRotation } from './rotationModes'
import { computeTeamStats } from './stats'
import { simulateTimeline } from './timeline'
import type { EnemyDef, FormulaConfig, RotationSettings, RotationStep, TeamMemberBuild,
  TimelineEventResult, TimelineResult, UltimateEnergyTrace } from './types'

export interface ActionContribution {
  id: string
  name: string
  count: number
  fieldSeconds: number
  directDamage: number
  resonanceGain: number
  stunApplied: number
}

export interface MemberContribution {
  id: string
  name: string
  fieldSeconds: number
  normalFieldSeconds: number
  damage: number
  directDamage: number
  resonanceDamage: number
  resonanceCount: number
  stunWindowDamage: number
  stunApplied: number
  stunPotentialWhileStunned: number
  ultimateEfficiency?: { current: number; minimum?: number | null }
  actions: ActionContribution[]
}

export interface RotationStatistics {
  duration: number
  dps: number
  damage: number
  directDamage: number
  resonanceDamage: number
  stunWindowDamage: number
  stunApplied: number
  members: MemberContribution[]
}

export function getActionResonanceGain(event: TimelineEventResult): number {
  return event.resonanceBuildup?.hits.reduce((total, hit) => total + hit.gain, 0) ?? 0
}

function minimumUltimateEfficiency(trace: UltimateEnergyTrace, repeat: boolean): number | null | undefined {
  if (!trace.changes.some((change) => 'cost' in change)) return undefined
  const canFund = (efficiency: number) => {
    let energy = trace.opening
    for (let round = 0; round < (repeat ? 2 : 1); round++) {
      for (const change of trace.changes) {
        if ('cost' in change) {
          if (energy < change.cost) return false
          energy -= change.cost
        } else {
          const gain = change.efficiencyBonus === undefined ? change.gain
            : trunc4(change.gain * Math.max(0, efficiency + change.efficiencyBonus))
          energy = Math.min(trace.capacity, energy + gain)
        }
      }
    }
    return true
  }
  if (canFund(0)) return 0
  // One scalable hit can fill the entire gauge at this upper bound.
  let upper = 0
  for (const change of trace.changes) {
    if ('gain' in change && change.efficiencyBonus !== undefined && change.gain > 0) {
      upper = Math.max(upper, Math.ceil((trace.capacity / change.gain - change.efficiencyBonus + 0.001) * 1000))
    }
  }
  if (!canFund(upper / 1000)) return null
  let lower = 1
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2)
    if (canFund(middle / 1000)) upper = middle
    else lower = middle + 1
  }
  return lower / 1000
}

export function analyzeRotationUltimateEfficiency(team: TeamMemberBuild[], steps: RotationStep[], enemy: EnemyDef,
  formula: FormulaConfig, endTick: number, settings: RotationSettings, displayed: TimelineResult,
): Map<number, NonNullable<MemberContribution['ultimateEfficiency']>> {
  const teamStats = computeTeamStats(team, enemy)
  const efficiencies = new Map([...teamStats.members].map(([slot, { stats }]) => [slot,
    { current: stats.ultChargeEff, minimum: undefined as number | null | undefined },
  ]))
  const killed = displayed.enemyKill?.tick != null
  const visible = killed ? new Set(displayed.events.map(({ stepId }) => stepId)) : undefined
  const played = visible ? steps.filter(({ id }) => visible.has(id)) : steps
  if (!played.some(({ actionId }) => (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0)) return efficiencies
  const forecast = simulateTimeline(team, played, enemy, configForRotation(formula, settings), endTick, false,
    { teamStats, analyzeUltimateRequirements: true })
  if (forecast.warnings.length) return efficiencies
  for (const [slot, entry] of efficiencies) {
    const trace = forecast.ultimateEnergyTraces?.[slot]
    if (trace) entry.minimum = minimumUltimateEfficiency(trace, !settings.stopAtKill && settings.mode !== 'single')
  }
  return efficiencies
}

export function summarizeRotation(team: TeamMemberBuild[], timeline: TimelineResult,
  efficiencies?: ReadonlyMap<number, MemberContribution['ultimateEfficiency']>,
): RotationStatistics {
  const members = new Map<number, MemberContribution>()
  for (const { characterId, slot } of team) {
    const character = characterId && CHARACTER_MAP.get(characterId)
    if (!character) continue
    const id = team.some((member) => member.slot !== slot && member.characterId === characterId)
      ? `${character.id}:${slot}`
      : character.id
    members.set(slot, {
      id, name: character.name, fieldSeconds: 0, normalFieldSeconds: 0, damage: 0, directDamage: 0,
      resonanceDamage: 0, resonanceCount: 0, stunWindowDamage: 0, stunApplied: 0, stunPotentialWhileStunned: 0, actions: [],
      ultimateEfficiency: efficiencies?.get(slot),
    })
  }

  const fieldTicks = new Map<number, { total: number; normal: number }>()
  for (const [index, snapshot] of timeline.snapshots.entries()) {
    const end = Math.min(timeline.totalTicks, timeline.snapshots[index + 1]?.tick ?? timeline.totalTicks)
    if (end <= snapshot.tick) continue
    const length = end - snapshot.tick
    const stunned = Math.max(0, Math.min(end, snapshot.enemyStunEndTick) -
      Math.max(snapshot.tick, snapshot.enemyStunStartTick))
    const ticks = fieldTicks.get(snapshot.activeSlot) ?? { total: 0, normal: 0 }
    ticks.total += length
    ticks.normal += length - stunned
    fieldTicks.set(snapshot.activeSlot, ticks)
  }
  for (const [slot, member] of members) {
    const ticks = fieldTicks.get(slot)
    member.fieldSeconds = (ticks?.total ?? 0) / 10
    member.normalFieldSeconds = (ticks?.normal ?? 0) / 10
  }

  const actionsBySlot = new Map<number, Map<string, ActionContribution>>()
  function actionContribution(slot: number, id: string, name: string, member: MemberContribution) {
    const actions = actionsBySlot.get(slot) ?? new Map<string, ActionContribution>()
    actionsBySlot.set(slot, actions)
    let action = actions.get(id)
    if (!action) {
      action = { id, name, count: 0, fieldSeconds: 0, directDamage: 0, resonanceGain: 0, stunApplied: 0 }
      actions.set(id, action)
      member.actions.push(action)
    }
    return action
  }
  const played = timeline.events.filter((event) =>
    !event.weaponResourceBlocked && !ACTION_MAP.get(event.actionId)?.combatUnavailableReason)
  for (const [index, event] of played.entries()) {
    const member = members.get(event.slot)
    if (!member) continue
    const action = actionContribution(event.slot, event.actionId, event.actionName, member)
    action.count++
    // A new foreground action takes over immediately, even if this action still has hits pending.
    const end = Math.min(event.endTick, timeline.totalTicks, played[index + 1]?.startTick ?? Infinity)
    action.fieldSeconds += Math.max(0, end - event.startTick)
    action.resonanceGain += getActionResonanceGain(event)
    const personalHits = event.directHits?.filter(({ sourceSlot }) => sourceSlot === undefined || sourceSlot === event.slot)
    const directDamage = personalHits?.reduce((sum, hit) => sum + hit.damage, 0) ?? event.breakdown.expectedDamage
    member.stunWindowDamage += personalHits?.reduce((sum, hit) => sum + (hit.isStunned ? hit.damage : 0), 0) ??
      (event.isStunnedHit ? directDamage : 0)
    for (const hit of event.directHits ?? []) {
      if (hit.sourceSlot === undefined || hit.sourceSlot === event.slot) continue
      const assistant = members.get(hit.sourceSlot)
      if (!assistant) continue
      const name = hit.sourceName ?? assistant.name
      const contribution = actionContribution(hit.sourceSlot, name, name, assistant)
      contribution.count++
      contribution.directDamage += hit.damage
      contribution.resonanceGain += hit.resonanceGain ?? 0
      assistant.directDamage += hit.damage
      if (hit.isStunned) assistant.stunWindowDamage += hit.damage
    }
    member.stunPotentialWhileStunned += event.stunPotentialWhileStunned
    for (const contribution of [member, action]) {
      contribution.directDamage += directDamage
      contribution.stunApplied += event.stunApplied
    }
  }
  for (const resonance of timeline.resonances) {
    const member = members.get(resonance.slot)
    if (!member) continue
    member.resonanceCount++
    member.resonanceDamage += resonance.damage
    member.stunWindowDamage += resonance.hits.reduce((total, hit) => total + (hit.isStunned ? hit.damage : 0), 0)
  }
  for (const member of members.values()) {
    member.damage = member.directDamage + member.resonanceDamage
    for (const action of member.actions) action.fieldSeconds /= 10
  }
  return {
    duration: timeline.totalTicks / 10,
    dps: timeline.dps,
    damage: timeline.totalDamage,
    directDamage: timeline.directDamage,
    resonanceDamage: timeline.resonanceDamage,
    stunWindowDamage: timeline.stunWindowDamage,
    stunApplied: [...members.values()].reduce((sum, member) => sum + member.stunApplied, 0),
    members: [...members.values()],
  }
}
