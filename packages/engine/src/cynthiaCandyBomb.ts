import type { ActionDef } from './types'

export const CYNTHIA_CANDY_BOMB = '1505_15051101_ChargeAttack'
// The hold may release from frame 30 and times out on frame 149.
export const CYNTHIA_CANDY_HOLD = { min: 5, max: 24, default: 9, rate: 0.2 } as const

export function cynthiaCandyBombActionId(holdTicks: number) {
  return `${CYNTHIA_CANDY_BOMB}__hold_${holdTicks}`
}

export function cynthiaCandyBombVariants(source: ActionDef): ActionDef[] {
  const { min, max, rate } = CYNTHIA_CANDY_HOLD
  const oldHold = source.chargeTicks ?? 0
  return Array.from({ length: max - min + 1 }, (_, index) => {
    const chargeTicks = min + index
    const delta = chargeTicks - oldHold
    const shift = (tick: number) => tick >= oldHold ? tick + delta : tick
    return {
      ...source,
      id: cynthiaCandyBombActionId(chargeTicks),
      chargeTicks,
      slowChargeRate: rate,
      durationTicks: source.durationTicks + delta,
      durationSource: 'unpacked_clock',
      durationTimingEstimated: source.durationTimingEstimated ?? source.durationSource === 'unpacked_estimate',
      directHitTimings: source.directHitTimings?.map((hit) => ({ ...hit, tick: shift(hit.tick) })),
      buildupHitTicks: source.buildupHitTicks?.map(shift),
      hitSpawnTicks: source.hitSpawnTicks?.map(shift),
      weaponResources: source.weaponResources?.map((change) => ({
        ...change, tick: change.tick === undefined ? undefined : shift(change.tick),
      })),
      coaxialWindows: source.coaxialWindows?.map(([start, end]) => [shift(start), shift(end)]),
      foregroundReleaseTicks: source.foregroundReleaseTicks === undefined ? undefined : shift(source.foregroundReleaseTicks),
      foregroundSwitchLockTicks: source.foregroundSwitchLockTicks === undefined ? undefined : shift(source.foregroundSwitchLockTicks),
    }
  })
}
