import type { EnemyDef, TimelineDirectHit, TimelineEventResult, TimelineResonanceEvent, TimelineResonanceHit, TimelineResult } from './types'
import { getHudStateAtTick } from './timeline'

export function getFiniteEnemyHp(enemy: Pick<EnemyDef, 'maxHp' | 'targetCount'>): number | undefined {
  const { maxHp } = enemy
  return maxHp !== undefined && Number.isFinite(maxHp) && maxHp > 0 ? maxHp * (enemy.targetCount ?? 1) : undefined
}

interface DamagePacket {
  event: TimelineEventResult
  tick: number
  visualTick: number
  damage: number
  direct?: TimelineDirectHit
  resonance?: { id: string; slot: number; hit: TimelineResonanceHit }
  stunned: boolean
}

function damagePackets(result: TimelineResult): DamagePacket[] {
  const byStep = new Map<string, TimelineResonanceEvent[]>()
  for (const resonance of result.resonances) {
    const related = byStep.get(resonance.stepId) ?? []
    related.push(resonance)
    byStep.set(resonance.stepId, related)
  }
  return result.events.flatMap((event) => {
    if (event.warnings.length) return []
    const tick = event.startTick
    const visualTick = event.visualStartTick ?? tick
    const stunned = event.isStunnedHit
    const packets: DamagePacket[] = event.directHits?.map((hit) => ({
      event, tick: hit.tick, visualTick: hit.visualTick, damage: hit.damage, direct: hit, stunned: hit.isStunned,
    })) ?? [{ event, tick, visualTick, damage: event.breakdown.expectedDamage, stunned }]
    for (const resonance of byStep.get(event.stepId) ?? []) {
      for (const hit of resonance.hits) packets.push({
        event, tick: hit.tick, visualTick: hit.visualTick, damage: hit.damage, stunned: hit.isStunned,
        resonance: { id: resonance.id, slot: resonance.slot, hit },
      })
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
  type Credits = { direct: number; resonance: number; directHits: TimelineDirectHit[]; hits: TimelineResonanceHit[] }
  const credits = new Map<string, Credits>()
  const resonanceCredits = new Map<string, TimelineResonanceHit[]>()
  let directDamage = 0
  let resonanceDamage = 0
  let stunWindowDamage = 0
  for (const [index, packet] of kill.packets.slice(0, kill.index + 1).entries()) {
    const amount = packet.damage - (index === kill.index ? kill.overkill : 0)
    const credit = credits.get(packet.event.stepId) ?? { direct: 0, resonance: 0, directHits: [], hits: [] }
    credits.set(packet.event.stepId, credit)
    if (!packet.resonance) {
      credit.direct += amount
      directDamage += amount
      if (packet.direct) credit.directHits.push({ ...packet.direct, damage: amount })
    } else {
      credit.resonance += amount
      resonanceDamage += amount
      const hit = { ...packet.resonance.hit, damage: amount }
      credit.hits.push(hit)
      const hits = resonanceCredits.get(packet.resonance.id) ?? []
      hits.push(hit)
      resonanceCredits.set(packet.resonance.id, hits)
    }
    if (packet.stunned) stunWindowDamage += amount
    slotDamage[packet.resonance?.slot ?? packet.direct?.sourceSlot ?? packet.event.slot] += amount
  }
  for (const slot of [0, 1, 2, 3]) slotShare[slot] = Number((slotDamage[slot] / hp * 100).toFixed(1))
  const events = result.events.filter((event) => (event.visualStartTick ?? event.startTick) <= lastHit.visualTick).map((event) => {
    const credit = credits.get(event.stepId)
    const endTick = Math.min(totalTicks, event.endTick)
    const resonance = event.triggeredResonance
    const buildup = event.resonanceBuildup
    const buildupHits = buildup?.hits.filter(({ visualTick }) => visualTick <= lastHit.visualTick)
    const directHits = event.directHits && (credit?.directHits ?? [])
    return {
      ...event, endTick, durationTicks: endTick - event.startTick,
      ...(event.healthChanges && { healthChanges: event.healthChanges.filter(({ visualTick }) => visualTick <= lastHit.visualTick) }),
      ...(event.visualEndTick !== undefined && { visualEndTick: Math.min(visualEnd, event.visualEndTick) }),
      damage: (credit?.direct ?? 0) + (credit?.resonance ?? 0),
      breakdown: { ...event.breakdown, expectedDamage: credit?.direct ?? 0,
        ...(directHits && {
          effectiveScale: directHits.reduce((sum, hit) => sum + hit.effectiveScale, 0),
          nonCritDamage: directHits.reduce((sum, hit) => sum + hit.nonCritDamage, 0),
          critDamage: directHits.reduce((sum, hit) => sum + hit.critDamage, 0),
        }),
      },
      ...(directHits && { directHits, isStunnedHit: directHits.some((hit) => hit.isStunned) }),
      resonanceBuildup: buildup && buildupHits?.length ? { ...buildup, hits: buildupHits } : undefined,
      triggeredResonance: resonance && {
        ...resonance, damage: credit?.resonance ?? 0, hits: resonance.hits && (credit?.hits ?? []),
      },
    }
  })
  const snapshots = result.snapshots.filter(({ tick, visualTick }) => tick < lastHit.tick ||
    (tick === lastHit.tick && (visualTick ?? tick) <= lastHit.visualTick))
  const hud = getHudStateAtTick({ snapshots }, lastHit.tick, lastHit.visualTick)
  if (hud) {
    const remaining = Math.max(0, hud.executionReadyTick - lastHit.tick - (result.executionKillReductionTicks ?? 0))
    snapshots.push({ ...hud, visualTick: lastHit.visualTick, enemyDefeated: true, enemyExecutionAvailable: false,
      executionReadyTick: lastHit.tick + remaining })
  }
  const resonances = result.resonances.flatMap((resonance) => {
    const hits = resonanceCredits.get(resonance.id) ?? []
    if (resonance.visualTick >= lastHit.visualTick && !hits.length) return []
    return [{ ...resonance, hits, damage: hits.reduce((total, hit) => total + hit.damage, 0) }]
  })
  return {
    ...result, events, resonances, snapshots, slotDamage, slotShare, directDamage, resonanceDamage, stunWindowDamage,
    warnings: result.warnings.filter((warning) => warning.tick <= lastHit.tick &&
      (!warning.stepId || events.some(({ stepId }) => stepId === warning.stepId))),
    totalTicks, ...(result.visualTotalTicks !== undefined && { visualTotalTicks: visualEnd,
      timeStopIntervals: result.timeStopIntervals?.filter(({ startTick }) => startTick < visualEnd)
        .map((interval) => ({ ...interval, endTick: Math.min(interval.endTick, visualEnd) })) }),
    totalSeconds: totalTicks / 10, totalDamage: hp, dps: Math.round(hp / (totalTicks / 10)),
    resonanceCount: resonances.length,
    stunCount: new Set(snapshots.map(({ enemyStunStartTick }) => enemyStunStartTick)
      .filter((tick) => tick >= 0 && tick <= lastHit.tick)).size,
    enemyKill: { maxHp: hp, tick: lastHit.tick },
  }
}
