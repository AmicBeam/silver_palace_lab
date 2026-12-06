import { CHARACTER_MAP } from './catalog'
import type { TeamMemberBuild, TimelineResult } from './types'

export interface ActionContribution {
  id: string
  name: string
  count: number
  damage: number
  directDamage: number
  resonanceDamage: number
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
  stunWindowDamage: number
  stunApplied: number
  stunPotentialWhileStunned: number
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

export function summarizeRotation(team: TeamMemberBuild[], timeline: TimelineResult): RotationStatistics {
  const members = new Map<number, MemberContribution>()
  for (const { characterId, slot } of team) {
    const character = characterId && CHARACTER_MAP.get(characterId)
    if (!character) continue
    const id = team.some((member) => member.slot !== slot && member.characterId === characterId)
      ? `${character.id}:${slot}`
      : character.id
    members.set(slot, {
      id, name: character.name, fieldSeconds: 0, normalFieldSeconds: 0, damage: 0, directDamage: 0,
      resonanceDamage: 0, stunWindowDamage: 0, stunApplied: 0, stunPotentialWhileStunned: 0, actions: [],
    })
  }

  const fieldTicks = new Map<number, { total: number; normal: number }>()
  for (const [index, snapshot] of timeline.snapshots.entries()) {
    const end = Math.min(timeline.totalTicks, timeline.snapshots[index + 1]?.tick ?? timeline.totalTicks)
    if (end <= snapshot.tick) continue
    const length = end - snapshot.tick
    const stunned = Math.max(0, Math.min(end, snapshot.enemyStunRecoveryEndTick) -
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
  for (const event of timeline.events) {
    const member = members.get(event.slot)
    if (!member || event.weaponResourceBlocked) continue
    const actions = actionsBySlot.get(event.slot) ?? new Map<string, ActionContribution>()
    actionsBySlot.set(event.slot, actions)
    let action = actions.get(event.actionId)
    if (!action) {
      action = {
        id: event.actionId, name: event.actionName, count: 0, damage: 0, directDamage: 0,
        resonanceDamage: 0, stunApplied: 0,
      }
      actions.set(action.id, action)
      member.actions.push(action)
    }
    action.count++
    const timedResonance = event.triggeredResonance?.hits
    member.stunWindowDamage += timedResonance
      ? (event.isStunnedHit ? event.breakdown.expectedDamage : 0) +
        timedResonance.reduce((total, hit) => total + (hit.isStunned ? hit.damage : 0), 0)
      : event.isStunnedHit ? event.damage : 0
    member.stunPotentialWhileStunned += event.stunPotentialWhileStunned
    for (const contribution of [member, action]) {
      contribution.damage += event.damage
      contribution.directDamage += event.breakdown.expectedDamage
      contribution.resonanceDamage += event.triggeredResonance?.damage ?? 0
      contribution.stunApplied += event.stunApplied
    }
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
