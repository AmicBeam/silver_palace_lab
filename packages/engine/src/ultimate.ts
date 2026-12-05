import { MOTIVE_MAP } from './catalog'
import type { TeamMemberBuild } from './types'

export interface MotiveChargeSource {
  slot: number
  bonus: number
}

export function prepareMotiveChargeBonuses(team: TeamMemberBuild[]) {
  let opening: MotiveChargeSource | undefined
  const skillBonuses = new Map<number, number>()
  const lastSkillTicks = new Map<number, number>()
  for (const member of team) {
    if (!member.characterId || !member.motiveId) continue
    if (member.motiveId !== '12031001' && member.motiveId !== '12035002') continue
    const motive = MOTIVE_MAP.get(member.motiveId)
    const level = Math.max(1, Math.min(member.motiveRefinement, motive?.refinements.length ?? 1))
    const desc = motive?.refinements[level - 1]?.desc ?? ''
    const bonus = Number(desc.match(/绝技准备效率提升([\d.]+)%/)?.[1] ?? 0) / 100
    if (member.motiveId === '12031001') {
      if (bonus > (opening?.bonus ?? 0)) opening = { slot: member.slot, bonus }
    } else {
      skillBonuses.set(member.slot, bonus)
    }
  }
  return {
    opening,
    onSkill(slot: number, tick: number) {
      if (skillBonuses.has(slot)) lastSkillTicks.set(slot, tick)
    },
    at(slot: number, tick: number) {
      const skillTick = lastSkillTicks.get(slot)
      const skillBonus = skillTick !== undefined && tick < skillTick + 160 ? skillBonuses.get(slot) ?? 0 : 0
      return (tick < 400 ? opening?.bonus ?? 0 : 0) + skillBonus
    },
  }
}
