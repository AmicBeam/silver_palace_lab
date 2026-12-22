import type { ActionDef } from './types'

export const MORGANE_ULTIMATE = '1507_15073001_Ultimate'
export const MORGANE_RETURN = '1507_15073001_return_AssistantAttack'

export function addMorganeReturn(action: ActionDef): ActionDef[] {
  if (action.id !== MORGANE_ULTIMATE) return [action]
  // State3 opens the switch window immediately. Its inoperable phase ends at frame 123.
  const exit: ActionDef = {
    id: MORGANE_RETURN, characterId: action.characterId, skillId: '15073002',
    name: '终末降临于此 · 切回引爆', shortName: '切回引爆', inputKey: '巨花期间切回',
    skillType: 'AssistantAttack', pipeline: 'normal_direct', element: action.element, isAssistantAttack: false,
    durationTicks: 21, baseValidHitTimeSec: 2.05, hitstopSec: 0, durationSource: 'unpacked_clock',
    foregroundReleaseTicks: 2, switchTimingEstimated: false,
    hitCount: 0, scalesLv1To20: [0], sourceIds: [],
    reactorGain: 0, ultGain: 0, stunGain: 0, resonanceGain: 0, reactorCost: 0, ultCost: 0,
    staminaCost: 0, cooldownTicks: 0, requiresStunned: false, isComboStarter: true, requiredPrevSkillIds: [],
    inputBranchReason: '巨花存在时从后台切回摩戈，引爆伤害归于原绝技',
    comboSource: 'dt_command', iconUrl: action.iconUrl,
  }
  return [action, exit]
}
