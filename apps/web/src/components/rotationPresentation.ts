import {
  mergeChargeSteps,
  ACTION_MAP, CATALYST_MAP, CHARACTER_MAP, GEAR_SLOTS, MOTIVE_MAP, REVELATION_MAP, REVELATION_RESEARCH_SLOTS, SUIT_MAP,
  getBaseSkillLevel, getCharacterBreakStage, getEquippedGear, getMotiveBreakStage, getMotiveRefinement,
  formatRevelationResearchRank, getRevelationDisplayName, getRevelationResearchEffects, getRevelationResearchSkillBonus,
  getTalentNodes, MORGANE_RETURN, normalizeRevelationResearch,
} from '@sp-lab/engine'
import type {
  ComputedMemberStats, ResonanceDamagePipeline, RotationStep, TeamMemberBuild, TimelineEventResult,
} from '@sp-lab/engine'
const SLOT_PALETTE = [
  { bg: '#2563eb', soft: 'rgba(37,99,235,0.14)' },
  { bg: '#dc2626', soft: 'rgba(220,38,38,0.14)' },
  { bg: '#059669', soft: 'rgba(5,150,105,0.14)' },
  { bg: '#9333ea', soft: 'rgba(147,51,234,0.14)' },
]

const SKILL_COLORS: Record<string, string> = {
  Ultimate: '#dc2626',
  Execution: '#b45309',
  ChainSkill: '#ea580c',
  SelfSkill: '#0d9488',
  ChargeAttack: '#6366f1',
  BasicAttack: '#3b82f6',
  AssistantAttack: '#64748b',
  Parry: '#64748b',
  Dodge: '#64748b',
}

export function actionColor(actionId: string, skillType: string): string | undefined {
  return SKILL_COLORS[actionId === MORGANE_RETURN ? 'Ultimate' : skillType]
}

export const RESONANCE_DAMAGE_LABELS: Record<ResonanceDamagePipeline, string> = {
  element_abnormal: '谐振瞬伤',
  abnormal_dot: '谐振持续伤害',
}

const buildSkills = [
  ['basic', '普攻'], ['skill', '技能'], ['ultimate', '绝技'], ['chain', '奇袭技'],
] as const

export function buildSquadCards(
  team: TeamMemberBuild[],
  stats: Map<number, ComputedMemberStats>,
  slotShare: Record<number, number>,
  characterFor = (id: string | null) => id ? CHARACTER_MAP.get(id) ?? null : null,
) {
  return team.map((member) => {
    const currentStats = stats.get(member.slot) ?? null
    const suitId = currentStats?.activeSuitId
    const suit = suitId ? SUIT_MAP.get(suitId) : undefined
    const pieces = getEquippedGear(member)
    const rev = member.revelationId ? REVELATION_MAP.get(member.revelationId) : undefined
    const motive = member.motiveId ? MOTIVE_MAP.get(member.motiveId) : undefined
    const motiveLevel = member.motiveLevel ?? member.level
    const motiveStage = motive ? getMotiveBreakStage(motiveLevel, member.motiveBreakStage) : undefined
    const research = normalizeRevelationResearch(member.revelationResearch)
    const researchById = new Map(getRevelationResearchEffects(research).map((effect) => [effect.id, effect]))
    const talents = getTalentNodes(member)
    const passive = talents.find(({ passive }) => passive)
    const attributeNodes = talents.filter(({ key }) => key)
    const activeAttributeCount = attributeNodes.filter(({ active }) => active).length
    return {
      member,
      ch: characterFor(member.characterId),
      stats: currentStats,
      characterBreakStage: getCharacterBreakStage(member),
      skillLevels: buildSkills.map(([key, name]) => {
        const level = getBaseSkillLevel(member, key)
        const bonus = rev ? getRevelationResearchSkillBonus(research, key) : 0
        return `${name} Lv.${level}${bonus ? `+${bonus}` : ''}`
      }),
      passiveTalent: passive?.passive ? `${passive.passive.name} · ${passive.active ? '已点亮' : '未点亮'}` : undefined,
      attributeTalents: attributeNodes.length ? `属性节点 ${activeAttributeCount}/${attributeNodes.length}` : undefined,
      motive,
      motiveLevel,
      motiveStage,
      motiveRefinement: motive ? getMotiveRefinement(motive, member.motiveRefinement)?.level ?? member.motiveRefinement : undefined,
      suit,
      suitName: suit ? `${suit.name} · 4 件套` : pieces.length ? `散件 · ${pieces.length}/4` : '未装备',
      gearSlots: GEAR_SLOTS.map((slot) => {
        const piece = pieces.find((item) => item.slot === slot)
        return { slot, name: piece?.name, grade: piece ? `Lv.${piece.level} · ${piece.rarity}★` : '未装备', refinement: piece?.refinement }
      }),
      rev,
      revelationName: rev ? `${getRevelationDisplayName(rev)} · ${rev.rarity}★` : '未装备',
      refinements: rev?.substats.map((stat, index) => ({
        label: stat.key === 'stunDmgBonus' ? '破势伤害' : stat.label,
        level: `Lv.${member.revelationStudyLevels[index] ?? 0}`,
      })) ?? [],
      affixSlots: rev ? Array.from({ length: REVELATION_RESEARCH_SLOTS }, (_, index) => {
        const entry = research[index]
        const effect = entry ? researchById.get(entry.id) : undefined
        if (!effect) return null
        const contribution = effect.value === undefined ? '基础值待确认' : effect.label.slice(effect.name.length + 1)
        const detail = effect.skills ? contribution : `${formatRevelationResearchRank(effect.level)} · ${contribution}`
        return { name: effect.name, detail }
      }) : [],
      catalysts: (member.catalystIds ?? []).flatMap((id) => {
        const catalyst = CATALYST_MAP.get(id)
        return catalyst ? [catalyst] : []
      }),
      share: slotShare[member.slot] ?? 0,
      pal: SLOT_PALETTE[member.slot % SLOT_PALETTE.length],
    }
  })
}

export type SquadCard = ReturnType<typeof buildSquadCards>[number]

export interface CompactGroup {
  slot: number
  charShort: string
  charName: string
  color: string
  softBg: string
  actions: Array<{
    short: string
    color?: string
    stunned: boolean
    hasRes: boolean
  }>
}

export function buildCompactRotationGroups(events: TimelineEventResult[], cards: SquadCard[], steps?: RotationStep[]): CompactGroup[] {
  const eventsByStep = new Map(events.map((event) => [event.stepId, event]))
  const ordered = steps
    ? [...mergeChargeSteps(steps)].sort((a, b) => a.startTick - b.startTick).map((step) => ({
      slot: step.slot, event: eventsByStep.get(step.id), actionId: step.actionId,
    }))
    : events.map((event) => ({ slot: event.slot, event, actionId: event.actionId }))
  const groups: CompactGroup[] = []
  for (const { slot, event, actionId } of ordered) {
    const action = ACTION_MAP.get(actionId)
    const item = {
      short: event?.shortName ?? action?.shortName ?? '未知解包动作',
      color: actionColor(event?.actionId ?? actionId, event?.skillType ?? action?.skillType ?? ''),
      stunned: event?.isStunnedHit ?? false,
      hasRes: Boolean(event?.triggeredResonance),
    }
    const last = groups.at(-1)
    if (last?.slot === slot && last.actions.length < 6) {
      last.actions.push(item)
    } else {
      const name = cards.find(({ member }) => member.slot === slot)?.ch?.name ?? `位置 ${slot + 1}`
      const pal = SLOT_PALETTE[slot % SLOT_PALETTE.length]
      groups.push({ slot, charShort: name.slice(0, 1), charName: name, color: pal.bg, softBg: pal.soft, actions: [item] })
    }
  }
  return groups
}
