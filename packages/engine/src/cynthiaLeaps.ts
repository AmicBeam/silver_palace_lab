import type { ActionDef } from './types'

export const CYNTHIA_LEAP = '1505_15052010_SelfSkill'
export const CYNTHIA_HIGHLIGHT_LEAP = '1505_15052010_highlight_SelfSkill'
export const CYNTHIA_LEAP_CONTINUE = '1505_15052010_continue_SelfSkill'
export const CYNTHIA_HIGHLIGHT_CONTINUE = '1505_15052010_highlight_continue_SelfSkill'
export const CYNTHIA_GROUND_ENHANCED = '1505_15052011_SelfSkill'
export const CYNTHIA_AIR_ENHANCED = '1505_15052010_enhanced_SelfSkill'

const at = (tick: number) => ({ start: tick, end: tick + 1, preferred: tick })
export const cynthiaLeapWindows: NonNullable<ActionDef['followUpWindows']> = {
  [CYNTHIA_LEAP_CONTINUE]: at(16),
  [CYNTHIA_HIGHLIGHT_CONTINUE]: at(13),
}

export function isCynthiaContinuation(actionId: string): boolean {
  return actionId === CYNTHIA_LEAP_CONTINUE || actionId === CYNTHIA_HIGHLIGHT_CONTINUE
}

export function isCynthiaAirborneLeap(actionId: string): boolean {
  return actionId === CYNTHIA_LEAP || actionId === CYNTHIA_HIGHLIGHT_LEAP || isCynthiaContinuation(actionId)
}

export function isCynthiaLeap(actionId: string): boolean {
  return isCynthiaAirborneLeap(actionId) || actionId === CYNTHIA_AIR_ENHANCED || actionId === CYNTHIA_GROUND_ENHANCED
}
