import type { ActionDef, ActionHitTiming } from './types'

export function selectHits(action: ActionDef, original: readonly ActionHitTiming[], hits: Array<readonly [number, number]>): ActionDef {
  const timings = hits.map(([index, tick]) => ({ ...original[index], tick }))
  const sum = (packets: readonly ActionHitTiming[], key: 'ultGain' | 'reactorGain' | 'stunGain') =>
    packets.reduce((total, hit) => total + (hit[key] ?? 0), 0)
  const buildupHits = hits.map(([index]) => action.buildupHits![index])
  return {
    ...action,
    hitCount: timings.length,
    scalesLv1To20: action.scalesLv1To20.map((_, level) => timings.reduce((sum, hit) => sum + (hit.scales[level] ?? hit.scales[0]), 0)),
    sourceIds: hits.map(([index]) => action.sourceIds[index]),
    reactorGain: action.reactorGain - sum(original, 'reactorGain') + sum(timings, 'reactorGain'),
    ultGain: sum(timings, 'ultGain'),
    stunGain: sum(timings, 'stunGain'),
    buildupHits,
    resonanceGain: buildupHits.reduce((total, hit) => total + hit[1], 0),
    resonanceByHitLevel: hits.map(([index]) => action.resonanceByHitLevel![index]),
    directHitTimings: timings,
    estimatedDirectHits: undefined,
    hitTimingClock: 'battle',
  }
}

export function cancelActionTail(action: ActionDef, offset: number, interrupt?: { estimatedTimings: ActionHitTiming[] | undefined; battleDuration: number }): ActionDef {
  const original = action.directHitTimings ?? interrupt?.estimatedTimings
  const cutoff = action.hitTimingClock === 'battle' && interrupt ? interrupt.battleDuration : offset
  const hits = original?.flatMap(({ tick }, index) => {
    const spawnTick = interrupt && action.hitSpawnTicks?.[index]
    return (spawnTick === undefined ? tick <= cutoff : spawnTick <= offset) ? [[index, tick] as const] : []
  })
  return {
    ...(original && hits ? selectHits(action, original, hits) : action),
    hitTimingClock: action.hitTimingClock,
    ...(interrupt && action.hitSpawnTicks && { hitsContinueAfterAction: true }),
    weaponResources: action.weaponResources?.filter(({ tick = 0 }) => tick <= offset),
  }
}
