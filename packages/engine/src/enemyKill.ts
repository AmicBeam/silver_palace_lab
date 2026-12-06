import { visualTickFromCalculation } from './timelineTiming'
import type { EnemyDef, TimelineEventResult, TimelineResult } from './types'

export function getFiniteEnemyHp(enemy: Pick<EnemyDef, 'maxHp'>): number | undefined {
  const { maxHp } = enemy
  return maxHp !== undefined && Number.isFinite(maxHp) && maxHp > 0 ? maxHp : undefined
}

interface DamagePacket {
  event: TimelineEventResult
  tick: number
  visualTick: number
  damage: number
  kind: 'direct' | 'resonance' | 'delayed'
  stunned: boolean
}

function damagePackets(result: Pick<TimelineResult, 'events' | 'timeStopIntervals'>): DamagePacket[] {
  return result.events.flatMap((event) => {
    if (event.warnings.length) return []
    const tick = event.startTick
    const visualTick = event.visualStartTick ?? tick
    const stunned = event.isStunnedHit
    const resonance = event.triggeredResonance
    const packets: DamagePacket[] = [
      { event, tick, visualTick, kind: 'direct', damage: event.breakdown.expectedDamage, stunned },
    ]
    if (resonance?.hits) {
      for (const hit of resonance.hits) packets.push({
        event, tick: hit.tick, visualTick: visualTickFromCalculation(hit.tick, result.timeStopIntervals),
        kind: 'delayed', damage: hit.damage, stunned: hit.isStunned,
      })
    } else if (resonance) {
      packets.push({ event, tick, visualTick, kind: 'resonance', damage: resonance.damage, stunned })
    }
    return packets.filter(({ damage }) => damage > 0)
  })
}

export function getDamageAtVisualTick(result: TimelineResult, cursor: number): number {
  return damagePackets(result).reduce((total, packet) => total + (packet.visualTick <= cursor ? packet.damage : 0), 0)
}

function getKill(result: TimelineResult, hp: number) {
  if (result.totalDamage < hp) return
  const packets = damagePackets(result).sort((a, b) => a.tick - b.tick || a.visualTick - b.visualTick)
  let accumulated = 0
  const index = packets.findIndex(({ damage }) => (accumulated += damage) >= hp)
  if (index >= 0) return { packets, index, overkill: accumulated - hp }
}

export function getEnemyKillTick(result: TimelineResult, hp: number): number | undefined {
  const kill = getKill(result, hp)
  return kill?.packets[kill.index]?.tick
}

export function clipTimelineToEnemyKill(result: TimelineResult, hp: number): TimelineResult {
  const kill = getKill(result, hp)
  if (!kill) return { ...result, enemyKill: { maxHp: hp, tick: null } }
  const lastHit = kill.packets[kill.index]
  const totalTicks = Math.max(1, lastHit.tick)
  const visualEnd = Math.max(lastHit.visualTick, totalTicks)
  const slotDamage: TimelineResult['slotDamage'] = { 0: 0, 1: 0, 2: 0, 3: 0 }
  const slotShare: TimelineResult['slotShare'] = { 0: 0, 1: 0, 2: 0, 3: 0 }
  type Credits = { direct: number; resonance: number; hits: NonNullable<TimelineEventResult['triggeredResonance']>['hits'] }
  const credits = new Map<string, Credits>()
  let directDamage = 0
  let resonanceDamage = 0
  let stunWindowDamage = 0
  for (const [index, packet] of kill.packets.slice(0, kill.index + 1).entries()) {
    const amount = packet.damage - (index === kill.index ? kill.overkill : 0)
    const credit = credits.get(packet.event.stepId) ?? { direct: 0, resonance: 0, hits: [] }
    credits.set(packet.event.stepId, credit)
    if (packet.kind === 'direct') {
      credit.direct += amount
      directDamage += amount
    } else {
      credit.resonance += amount
      resonanceDamage += amount
      if (packet.kind === 'delayed') credit.hits?.push({ tick: packet.tick, damage: amount, isStunned: packet.stunned })
    }
    if (packet.stunned) stunWindowDamage += amount
    slotDamage[packet.event.slot] += amount
  }
  for (const slot of [0, 1, 2, 3]) slotShare[slot] = Number((slotDamage[slot] / hp * 100).toFixed(1))
  const events = result.events.filter((event) => (event.visualStartTick ?? event.startTick) <= lastHit.visualTick).map((event) => {
    const credit = credits.get(event.stepId)
    const endTick = Math.min(totalTicks, event.endTick)
    const resonance = event.triggeredResonance
    return {
      ...event, endTick, durationTicks: endTick - event.startTick,
      ...(event.visualEndTick !== undefined && { visualEndTick: Math.min(visualEnd, event.visualEndTick) }),
      damage: (credit?.direct ?? 0) + (credit?.resonance ?? 0),
      breakdown: { ...event.breakdown, expectedDamage: credit?.direct ?? 0 },
      triggeredResonance: resonance && {
        ...resonance, damage: credit?.resonance ?? 0, hits: resonance.hits && (credit?.hits ?? []),
      },
    }
  })
  const snapshots = result.snapshots.filter(({ tick, visualTick }) => tick < lastHit.tick ||
    (tick === lastHit.tick && (visualTick ?? tick) <= lastHit.visualTick))
  return {
    ...result, events, snapshots, slotDamage, slotShare, directDamage, resonanceDamage, stunWindowDamage,
    warnings: result.warnings.filter((warning) => warning.tick <= lastHit.tick &&
      (!warning.stepId || events.some(({ stepId }) => stepId === warning.stepId))),
    totalTicks, ...(result.visualTotalTicks !== undefined && { visualTotalTicks: visualEnd,
      timeStopIntervals: result.timeStopIntervals?.filter(({ startTick }) => startTick < visualEnd)
        .map((interval) => ({ ...interval, endTick: Math.min(interval.endTick, visualEnd) })) }),
    totalSeconds: totalTicks / 10, totalDamage: hp, dps: Math.round(hp / (totalTicks / 10)),
    resonanceCount: events.filter(({ triggeredResonance }) => triggeredResonance).length,
    stunCount: new Set(snapshots.map(({ enemyStunStartTick }) => enemyStunStartTick)
      .filter((tick) => tick >= 0 && tick <= lastHit.tick)).size,
    enemyKill: { maxHp: hp, tick: lastHit.tick },
  }
}
