import {
  ACTION_MAP, CATALYST_MAP, CHARACTER_MAP, MOTIVE_MAP, REVELATION_MAP, SUIT_MAP,
  formatGearAttribute, getEquippedGear, getRevelationAffix,
} from '@sp-lab/engine'
import type {
  ComputedMemberStats, RotationStep, TeamMemberBuild, TimelineEventResult,
} from '@sp-lab/engine'
import gem002 from '../assets/catalysts/icon_gem_002.png'
import gem004 from '../assets/catalysts/icon_gem_004.png'
import gem005 from '../assets/catalysts/icon_gem_005.png'
import gem009 from '../assets/catalysts/icon_gem_009.png'

// The v0.10.82.1 client itemuitable maps these catalyst IDs to Gem textures.
const CATALYST_ICONS: Record<string, string> = {
  '21501001': gem009, '21501002': gem009, '21501003': gem002, '21501004': gem009,
  '21501005': gem005, '21501006': gem009, '21501007': gem002, '21501008': gem009,
  '21501009': gem004, '21501010': gem004, '21501011': gem004, '21501012': gem009,
  '21501013': gem009, '21501014': gem009, '21501015': gem009, '21501016': gem002,
  '21501017': gem009,
}

const SLOT_PALETTE = [
  { bg: '#2563eb', soft: 'rgba(37,99,235,0.14)' },
  { bg: '#dc2626', soft: 'rgba(220,38,38,0.14)' },
  { bg: '#059669', soft: 'rgba(5,150,105,0.14)' },
  { bg: '#9333ea', soft: 'rgba(147,51,234,0.14)' },
]

export const SKILL_COLORS: Record<string, string> = {
  Ultimate: '#dc2626',
  Execution: '#b45309',
  ChainSkill: '#ea580c',
  SelfSkill: '#0d9488',
  ChargeAttack: '#6366f1',
  BasicAttack: '#3b82f6',
  AssistantAttack: '#64748b',
  Parry: '#64748b',
}

export function buildSquadCards(
  team: TeamMemberBuild[],
  stats: Map<number, ComputedMemberStats>,
  slotShare: Record<number, number>,
  characterFor = (id: string | null) => id ? CHARACTER_MAP.get(id) ?? null : null,
) {
  return team.map((member) => {
    const currentStats = stats.get(member.slot) ?? null
    const suitId = currentStats?.activeSuitId
    return {
      member,
      ch: characterFor(member.characterId),
      stats: currentStats,
      motive: member.motiveId ? MOTIVE_MAP.get(member.motiveId) : undefined,
      suit: suitId ? SUIT_MAP.get(suitId) : undefined,
      rev: member.revelationId ? REVELATION_MAP.get(member.revelationId) : undefined,
      affix: getRevelationAffix(member),
      catalysts: (member.catalystIds ?? []).flatMap((id) => {
        const catalyst = CATALYST_MAP.get(id)
        return catalyst ? [{ ...catalyst, iconUrl: CATALYST_ICONS[id] }] : []
      }),
      pieces: getEquippedGear(member).map((piece) => ({ ...piece, attributes: piece.sub.map(formatGearAttribute) })),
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
    skillType: string
    stunned: boolean
    hasRes: boolean
  }>
}

export function buildCompactRotationGroups(events: TimelineEventResult[], cards: SquadCard[], steps?: RotationStep[]): CompactGroup[] {
  const eventsByStep = new Map(events.map((event) => [event.stepId, event]))
  const ordered = steps
    ? [...steps].sort((a, b) => a.startTick - b.startTick).map((step) => ({
      slot: step.slot, event: eventsByStep.get(step.id), actionId: step.actionId,
    }))
    : events.map((event) => ({ slot: event.slot, event, actionId: event.actionId }))
  const groups: CompactGroup[] = []
  for (const { slot, event, actionId } of ordered) {
    const action = event ? undefined : ACTION_MAP.get(actionId)
    const item = {
      short: event?.shortName ?? action?.shortName ?? '未知解包动作',
      skillType: event?.skillType ?? action?.skillType ?? '',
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
