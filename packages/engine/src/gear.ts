import rawGear from './data/gear.json'
import type { GearSlot, OwnedSuitGearItem, TeamMemberBuild } from './types'

export const GEAR_SLOTS: readonly GearSlot[] = ['头部', '项链', '副武器', '饰品']
export const GEAR_LEVELS = [80, 70, 60, 40, 20] as const
export const GEAR_RARITIES = [5, 4, 3, 2, 1] as const

const statLabels = {
  flatHp: '生命值', flatAtk: '攻击力', flatDef: '防御力', hpPct: '生命值百分比', atkPct: '攻击力百分比',
  allDmg: '伤害加成', critRate: '暴击率', critDmg: '暴击伤害', ampRate: '振幅系数', ampMult: '振幅倍率',
  ultChargeEff: '绝技准备效率', stunDmgBonus: '晕眩效率伤害加深', breakBoost: '击破增势',
  healBonus: '治疗效果加成',
} as const

type GearStatKey = keyof typeof statLabels
type RawAttribute = [GearStatKey, number, number]
type RawPiece = [string, number, number, string, number, number]

interface GearAttribute {
  key: GearStatKey
  value: number
}

export interface GearPiece {
  id: string
  name: string
  slot: GearSlot
  suitId: string
  level: number
  rarity: number
  main: GearAttribute[]
  sub: GearAttribute[]
}

const { groups, scales, items } = rawGear as unknown as {
  groups: Record<number, { name: string; main: RawAttribute[]; sub: RawAttribute[] }>
  scales: Record<string, number>
  items: RawPiece[]
}
export const GEAR_PIECES = items.map(([id, groupId, slotId, suitId, level, rarity]): GearPiece => {
  const group = groups[groupId]
  const buildAttributes = (attributes: RawAttribute[]) => attributes.map(([key, base, scale]) => ({
    key,
    value: base * scales[`${scale}:${rarity}:${level}`] /
      (key.startsWith('flat') || key === 'breakBoost' ? 10_000 : 100_000_000),
  }))
  return {
    id, name: group.name || id, slot: GEAR_SLOTS[slotId - 1], suitId, level, rarity,
    main: buildAttributes(group.main), sub: buildAttributes(group.sub),
  }
})
export const GEAR_MAP = new Map(GEAR_PIECES.map((piece) => [piece.id, piece]))
const sets = new Map<string, GearPiece[]>()
for (const piece of GEAR_PIECES) {
  const key = `${piece.suitId}:${piece.rarity}:${piece.level}`
  const pieces = sets.get(key) ?? []
  pieces.push(piece)
  sets.set(key, pieces)
}

export function getStandardSuitGear(suitId: string | null, count: number = 4, rarity = 5, level = 80): GearPiece[] {
  return (sets.get(`${suitId}:${rarity}:${level}`) ?? []).slice(0, count)
}

export function getEquippedGear(member: TeamMemberBuild): GearPiece[] {
  if (!member.gearIds) return getStandardSuitGear(member.suitId, member.suitPieceCount)
  const equipped = new Map<GearSlot, GearPiece>()
  for (const id of member.gearIds) {
    const piece = GEAR_MAP.get(id)
    if (piece && !equipped.has(piece.slot)) equipped.set(piece.slot, piece)
  }
  return GEAR_SLOTS.flatMap((slot) => equipped.get(slot) ?? [])
}

export function getSuitGearMatchingLoadout(suitId: string, equipped: readonly GearPiece[]): GearPiece[] {
  const previousBySlot = new Map(equipped.map((piece) => [piece.slot, piece]))
  const [first] = equipped
  const fallbackLevel = first && equipped.every((piece) => piece.level === first.level) ? first.level : 80
  const fallbackRarity = first && equipped.every((piece) => piece.rarity === first.rarity) ? first.rarity : 5
  return GEAR_SLOTS.flatMap((slot) => {
    const previous = previousBySlot.get(slot)
    const candidates = getStandardSuitGear(suitId, 4, previous?.rarity ?? fallbackRarity, previous?.level ?? fallbackLevel)
    const piece = candidates.find((candidate) => candidate.slot === slot)
    return piece ? [piece] : []
  })
}

export function equipGear(member: TeamMemberBuild, pieces: readonly GearPiece[]): void {
  member.gearIds = pieces.map((piece) => piece.id)
  const suitId = pieces[0]?.suitId ?? null
  const matching = pieces.filter((piece) => piece.suitId === suitId).length
  member.suitId = matching === pieces.length ? suitId : null
  member.suitPieceCount = member.suitId ? matching : 0
}

export function resolveOwnedGear(item: OwnedSuitGearItem): GearPiece | undefined {
  if (item.gearId) return GEAR_MAP.get(item.gearId)
  // Legacy inventories stored the set and slot without an item ID.
  if (!item.suitId || !item.slot) return
  const rarity = item.qualityTier === 'starter' ? 3 : item.qualityTier === 'standard' ? 4 : 5
  return getStandardSuitGear(item.suitId, 4, rarity).find((piece) => piece.slot === item.slot)
}

export function formatGearAttribute({ key, value, compact = false }: { key: string; value: number; compact?: boolean }) {
  const fixed = key.startsWith('flat') || key === 'breakBoost'
  const displayed = fixed ? value : value * 100
  const digits = fixed ? (compact ? 0 : 2) : (compact ? 1 : 4)
  const label = statLabels[key as GearStatKey] ??
    (key.startsWith('elemDmg_') ? `${key.slice('elemDmg_'.length)}伤害加成` : key)
  return { label, valueText: `+${Number(displayed.toFixed(digits))}${fixed ? '' : '%'}` }
}
