import { getChargeDurationTicks } from './timelineTiming'
import type { ActionDef, ActionHitTiming, WeaponResourceChange } from './types'

const CYNTHIA_ROLL = '1505_15051041_BasicAttack'
const CYNTHIA_ULTIMATE = '1505_15053001_Ultimate'
export const CORDELIA_RIDE = '1011_10114001_SelfSkill'
export const CORDELIA_STAMINA_PER_TICK = 4
const FAESSY_BURST = '1014_1014400101_burst_SelfSkill'

function selectHits(action: ActionDef, original: readonly ActionHitTiming[], hits: Array<readonly [number, number]>): ActionDef {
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

export function hasVariableResourceTiming(action: ActionDef) {
  return action.id === CYNTHIA_ROLL || action.id === CORDELIA_RIDE || action.id === FAESSY_BURST
}

export function actionForBattle(action: ActionDef, duration: number, primary: number, stamina: number, constellation: number): ActionDef {
  if (action.id === CYNTHIA_ROLL) {
    const original = action.directHitTimings!
    const ticks = Math.min(25, duration)
    const hits = original.flatMap(({ tick }, index) => tick <= ticks ? [[index, tick] as const] : [])
    return { ...selectHits(action, original, hits), weaponResources: Array.from({ length: ticks }, (_, index) =>
      ({ track: 'primary', delta: 2.5, tick: index + 1 })) }
  }
  if (constellation >= 4 && ['1001_10013001_Ultimate', '1002_10023001_Ultimate'].includes(action.id)) {
    const original = action.directHitTimings!
    const pulse = original.length - 1
    // The C4 trap lasts 5 seconds, with its first pulse at 0 and subsequent pulses every 1.1 seconds.
    return selectHits(action, original, [...original.map(({ tick }, index) => [index, tick] as const),
      [pulse, 33], [pulse, 44]])
  }
  if (action.id === CYNTHIA_ULTIMATE && constellation >= 2) {
    const original = action.directHitTimings!
    const periodic = original.length - 1
    return selectHits(action, original, [...original.map(({ tick }, index) => [index, tick] as const),
      [periodic, 60], [periodic, 70], [periodic, 80]])
  }
  if (action.id === CORDELIA_RIDE) {
    const ride = Math.min(Math.max(0, duration - 10), Math.floor(stamina / CORDELIA_STAMINA_PER_TICK))
    const firstContact = 3
    const hits: Array<readonly [number, number]> = ride >= firstContact
      ? [[0, firstContact], [1, duration]] : [[1, duration]]
    const buffs = Array.from({ length: ride }, (_, index): WeaponResourceChange =>
      ({ track: 'primary', delta: index >= firstContact ? 2 : 1, tick: index + 1 }))
    return { ...selectHits(action, action.estimatedDirectHits!.map((hit) => ({ ...hit, tick: 0 })), hits),
      staminaCost: ride * CORDELIA_STAMINA_PER_TICK, weaponResources: [...buffs, { track: 'primary', delta: 10, tick: duration }] }
  }
  if (action.id === FAESSY_BURST) {
    const charge = getChargeDurationTicks(action, duration)
    const count = Math.min(Math.floor(primary / 6), (duration - charge) * 2)
    const original = action.estimatedDirectHits!.map((hit) => ({ ...hit, tick: 0 }))
    const hits = Array.from({ length: count }, (_, index) => [index, charge + Math.ceil((index + 1) / 2)] as const)
    const resourceChanges = hits.flatMap(([, tick]): WeaponResourceChange[] => [
      { track: 'primary', delta: -6, tick }, { track: 'secondary', delta: 6, tick },
    ])
    return { ...selectHits(action, original, hits), weaponResources: [...action.weaponResources!, ...resourceChanges] }
  }
  return action
}

export function cancelActionTail(action: ActionDef, offset: number): ActionDef {
  const original = action.directHitTimings
  const hits = original?.flatMap(({ tick }, index) => tick <= offset ? [[index, tick] as const] : [])
  return {
    ...(original && hits ? selectHits(action, original, hits) : action),
    hitTimingClock: action.hitTimingClock,
    weaponResources: action.weaponResources?.filter(({ tick = 0 }) => tick <= offset),
  }
}
