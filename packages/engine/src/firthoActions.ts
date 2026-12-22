import type { ActionDef } from './types'

const FIRTHO_HELD_SKILL = '10032011'
export const FIRTHO_SHORT_CHARGE = '1003_10032011_short_SelfSkill'
export const FIRTHO_SHORT_RELEASE_TICKS = 9

export function isFirthoHeldSkill(action: ActionDef): boolean {
  return action.skillId === FIRTHO_HELD_SKILL
}

export function addFirthoShortCharge(action: ActionDef): ActionDef[] {
  if (!isFirthoHeldSkill(action)) return [action]
  // State1 releases after 30 frames. State4 hits at frame 10, applies healing by
  // frame 24 and ends its inoperable state at frame 126.
  const chargeTicks = 5
  const hitTick = 7
  return [action, {
    ...action,
    id: FIRTHO_SHORT_CHARGE,
    name: '第二心脏 · 短蓄',
    shortName: '短蓄 E',
    inputKey: '长按 E（短蓄）',
    durationTicks: 26,
    baseValidHitTimeSec: 2.6,
    durationSource: 'unpacked_clock',
    durationTimingEstimated: false,
    chargeTicks,
    coaxialWindows: undefined,
    foregroundReleaseTicks: FIRTHO_SHORT_RELEASE_TICKS,
    switchTimingEstimated: false,
    directHitTimings: action.directHitTimings?.map((packet) => ({ ...packet, tick: hitTick })),
    buildupHitTicks: [hitTick],
    hitTimingEstimated: false,
    weaponResources: action.weaponResources?.map((change) => ({ ...change, tick: chargeTicks })),
  }]
}
