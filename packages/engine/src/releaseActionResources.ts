import raw from './data/release-action-resources.json'
import type { ActionDef } from './types'

type HitResources = [id: number, reactor: number, ultimate: number, stun: number, resonanceByLevel: number[],
  damageByLevel: number[], pursuit: number]
type HealPacket = [id: number, scales: number[], flatValues: number[]]
const profiles = raw as unknown as Record<string, {
  hits: HitResources[]
  castReactor?: number
  quenchHit?: HitResources
  summonHit?: HitResources
  vitality?: { costValue: number; costIntervalTicks: number; costPulseCount: number; heals: [HealPacket, HealPacket] }
  ticks?: number[]
  timingEstimated?: boolean
  clock?: Pick<ActionDef, 'durationTicks' | 'durationSource' | 'cinematicPauseSec' | 'timeStopMaskTicks' | 'hitTimingClock' | 'hitsContinueAfterAction'>
  coaxialWindows?: ActionDef['coaxialWindows']
  sourceIds?: ActionDef['sourceIds']
}>

export const ashleyQuenchHit = profiles['1501_15013001_Ultimate'].quenchHit!
export const rosyFlowerHit = profiles['1504_15041005_Ultimate'].summonHit!
export const gunaFireflyHit = profiles['1016_10164101_SelfSkill'].summonHit!
export const firthoVitality = profiles['1003_10032011_SelfSkill'].vitality!

export function applyReleaseActionResources(action: ActionDef): ActionDef {
  const profile = profiles[action.id]
  if (!profile) return action
  const { hits, castReactor = 0, ticks, coaxialWindows, sourceIds, timingEstimated, clock } = profile
  const damageByLevel = (packets: HitResources[]) => action.scalesLv1To20.map((_, level) =>
    packets.reduce((sum, hit) => sum + (hit[5][level] ?? hit[5][0]), 0))
  const previousTimings = ticks?.map((tick) => ({ tick })) ??
    (action.directHitTimings?.length === hits.length ? action.directHitTimings : undefined)
  const hitPackets = hits.map(([damageId, reactorGain, ultGain, stunGain, , scales]) =>
    ({ damageId, reactorGain, ultGain, stunGain, scales }))
  const directHitTimings = previousTimings?.map((timing, index) => ({ ...timing, ...hitPackets[index] }))
  return {
    ...action,
    ...clock,
    hitCount: hits.length,
    ...(coaxialWindows && { coaxialWindows }),
    ...(sourceIds && { sourceIds }),
    ...(timingEstimated !== undefined && { hitTimingEstimated: timingEstimated }),
    scalesLv1To20: damageByLevel(hits),
    reactorGain: hits.reduce((sum, hit) => sum + hit[1], castReactor),
    ultGain: hits.reduce((sum, hit) => sum + hit[2], 0),
    stunGain: hits.reduce((sum, hit) => sum + hit[3], 0),
    stunHits: hits.map((hit) => hit[3]),
    resonanceGain: hits.reduce((sum, hit) => sum + hit[4][0], 0),
    resonanceByHitLevel: hits.map((hit) => hit[4]),
    buildupHits: hits.map((hit) => [hit[6], hit[4][0], hit[5][0]]),
    directHitTimings,
    estimatedDirectHits: directHitTimings?.length ? undefined : hitPackets,
  }
}
