import release from './data/release-equipment.json'
import type { GearSlot, OwnedSuitGearItem, TeamMemberBuild } from './types'

export const GEAR_SLOTS: readonly GearSlot[] = ['头部', '项链', '副武器', '饰品']
export const GEAR_LEVELS = [70, 60, 40, 20] as const
export const GEAR_RARITIES = [5, 4, 3, 2, 1] as const
export const GEAR_REFINEMENT_LEVELS = [0, 1, 2, 3, 4, 5] as const

const statLabels = {
  flatHp: '生命值', flatAtk: '攻击力', flatDef: '防御力', hpPct: '生命值百分比', atkPct: '攻击力百分比', defPct: '防御力百分比',
  allDmg: '伤害加成', critRate: '暴击率', critDmg: '暴击伤害', ampRate: '谐振暴击', ampMult: '谐振暴击倍率',
  ultChargeEff: '绝技准备效率', stunDmgBonus: '破势伤害', breakBoost: '击破增势',
  healBonus: '治疗效果加成',
  receivedHealBonus: '受治疗效果加成',
} as const

type RawAttribute = [key: string, value: number]
type RawSubAttribute = [key: string, values: number[]]
type RawPiece = [id: string, name: string, slot: number, suit: string, level: number, rarity: number,
  main: RawAttribute[], sub: RawSubAttribute[]]

interface GearAttribute {
  key: string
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
  refinement: number
}

const releasePieces = (release as unknown as { gear: RawPiece[] }).gear
const subLevels = new Map(releasePieces.map(([id, , , , , , , sub]) => [id, sub]))
export const GEAR_PIECES = releasePieces.map(([id, name, slot, suitId, level, rarity, main, sub]): GearPiece => ({
  id, name, slot: GEAR_SLOTS[slot - 1], suitId, level, rarity, refinement: 0,
  main: main.map(([key, value]) => ({ key, value })),
  sub: sub.map(([key, levels]) => ({ key, value: levels[0] })),
}))
export const GEAR_MAP = new Map(GEAR_PIECES.map((piece) => [piece.id, piece]))
const sets = new Map<string, GearPiece[]>()
for (const piece of GEAR_PIECES) {
  const key = `${piece.suitId}:${piece.rarity}:${piece.level}`
  const pieces = sets.get(key) ?? []
  pieces.push(piece)
  sets.set(key, pieces)
}

export function getStandardSuitGear(suitId: string | null, count: number = 4, rarity = 5, level: number = GEAR_LEVELS[0]): GearPiece[] {
  return (sets.get(`${suitId}:${rarity}:${level}`) ?? []).slice(0, count)
}

export function getGearRefinement(level: number | undefined): number {
  return typeof level === 'number' && Number.isFinite(level)
    ? Math.max(0, Math.min(GEAR_REFINEMENT_LEVELS.length - 1, Math.trunc(level))) : 0
}

export function refineGear(piece: GearPiece, level: number | undefined): GearPiece {
  const refinement = getGearRefinement(level)
  if (refinement === piece.refinement) return piece
  return {
    ...piece, refinement,
    sub: (subLevels.get(piece.id) ?? []).map(([key, values]) => ({ key, value: values[refinement] ?? values[0] })),
  }
}

export function getEquippedGear(member: TeamMemberBuild): GearPiece[] {
  const pieces = member.gearIds
    ? member.gearIds.flatMap((id) => GEAR_MAP.get(id) ?? [])
    : getStandardSuitGear(member.suitId, member.suitPieceCount)
  return GEAR_SLOTS.flatMap((slot) => {
    const piece = pieces.find((candidate) => candidate.slot === slot)
    return piece ? [refineGear(piece, member.gearRefinements?.[slot])] : []
  })
}

export function getSuitGearMatchingLoadout(suitId: string, equipped: readonly GearPiece[]): GearPiece[] {
  const previousBySlot = new Map(equipped.map((piece) => [piece.slot, piece]))
  const [first] = equipped
  const fallbackLevel = first && equipped.every((piece) => piece.level === first.level) ? first.level : GEAR_LEVELS[0]
  const fallbackRarity = first && equipped.every((piece) => piece.rarity === first.rarity) ? first.rarity : 5
  return GEAR_SLOTS.flatMap((slot) => {
    const previous = previousBySlot.get(slot)
    const candidates = getStandardSuitGear(suitId, 4, previous?.rarity ?? fallbackRarity, previous?.level ?? fallbackLevel)
    const piece = candidates.find((candidate) => candidate.slot === slot)
    return piece ? [refineGear(piece, previous?.refinement)] : []
  })
}

export function equipGear(member: TeamMemberBuild, pieces: readonly GearPiece[]): void {
  member.gearIds = pieces.map((piece) => piece.id)
  const refinements = pieces.filter((piece) => piece.refinement > 0).map((piece) => [piece.slot, piece.refinement])
  member.gearRefinements = refinements.length ? Object.fromEntries(refinements) : undefined
  const suitId = pieces[0]?.suitId ?? null
  const matching = pieces.filter((piece) => piece.suitId === suitId).length
  member.suitId = matching === pieces.length ? suitId : null
  member.suitPieceCount = member.suitId ? matching : 0
}

export function resolveOwnedGear(item: OwnedSuitGearItem): GearPiece | undefined {
  const piece = item.gearId ? GEAR_MAP.get(item.gearId) : undefined
  return piece && refineGear(piece, item.refinement)
}

export function formatGearAttribute({ key, value, compact = false }: { key: string; value: number; compact?: boolean }) {
  const fixed = key.startsWith('flat') || key === 'breakBoost'
  const displayed = fixed ? value : value * 100
  const digits = fixed ? (compact ? 0 : 2) : (compact ? 1 : 4)
  const label = statLabels[key as keyof typeof statLabels] ??
    (key.startsWith('elemDmg_') ? `${key.slice('elemDmg_'.length)}伤害加成` : key)
  return { label, valueText: `+${Number(displayed.toFixed(digits))}${fixed ? '' : '%'}` }
}
