import releaseMotives from './data/release-motives.json'
import suitsRaw from './data/release-suits.json'
import releaseEquipment from './data/release-equipment.json'
import catalystsRaw from './data/release-catalysts.json'
import { formatGearAttribute } from './gear'
import type { CatalystDef, FormulaConfig, MotiveDef, RevelationDef, SuitDef, TeamMemberBuild } from './types'

export const MOTIVES = (releaseMotives as unknown as { items: MotiveDef[] }).items.map((motive) => ({
  ...motive, substatLabel: formatGearAttribute({ key: motive.substatKey, value: 0 }).label,
}))
export const SUITS = suitsRaw as unknown as SuitDef[]
type DecodedRevelation = [
  id: string, familyId: string, name: string, iconUrl: string, rarity: number,
  affixId: number, main: [string, number], sub: [string, number[]][],
  passiveText: string, enchantmentPools: number[], level: number, equipmentAffix: [string, number] | null,
]

const activeRevelations = (releaseEquipment as unknown as { revelations: DecodedRevelation[] }).revelations
  .filter((entry) => entry[10] === 1 && entry[7].length === 1).map(([
  id, familyId, name, iconUrl, rarity, affixId, [mainKey, mainValue], sub, passiveText, enchantmentPools, level, equipmentAffix,
]): RevelationDef => ({
  id, familyId, name, iconUrl, rarity, affixId, level, equipmentAffix,
  mainStat: { key: mainKey, label: formatGearAttribute({ key: mainKey, value: 0 }).label, value: mainValue },
  substats: sub.map(([key, levels]) => ({ key, label: formatGearAttribute({ key, value: 0 }).label, levels })),
  passiveText, passiveBonuses: affixId === 9021 || affixId === 9061 ? { breakBoost: 200 }
    : affixId === 9211 ? { atkPct: 0.12 } : {},
  enchantmentPools,
}))

const revelationFamiliesById = new Map<string, RevelationDef[]>()
for (const revelation of activeRevelations) {
  const variants = revelationFamiliesById.get(revelation.familyId) ?? []
  variants[revelation.rarity - 1] = revelation
  revelationFamiliesById.set(revelation.familyId, variants)
}
export const REVELATIONS = activeRevelations.filter(({ rarity }) => rarity === 5)
  .sort((a, b) => a.level - b.level)
export const CATALYSTS = catalystsRaw as unknown as CatalystDef[]
export const REACTOR_CATALYST_COSTS = [1, 2, 4] as const
export const MAX_CATALYSTS_PER_MEMBER = 3
export const DEFAULT_TEAM_CATALYST_POWER = 14
export const MIN_TEAM_CATALYST_POWER = 3
export const MAX_TEAM_CATALYST_POWER = 14

export function getTeamCatalystPowerLimit(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(MAX_TEAM_CATALYST_POWER, Math.max(MIN_TEAM_CATALYST_POWER, Math.round(value)))
    : DEFAULT_TEAM_CATALYST_POWER
}
export const MOTIVE_MAP = new Map<string, MotiveDef>(MOTIVES.map((m) => [m.id, m]))
export const SUIT_MAP = new Map<string, SuitDef>(SUITS.map((s) => [s.id, s]))
export const REVELATION_MAP = new Map(activeRevelations.map((revelation) => [revelation.id, revelation]))
export function clearUnsupportedRevelation(member: TeamMemberBuild): TeamMemberBuild {
  if (!member.revelationId || REVELATION_MAP.has(member.revelationId)) return member
  return { ...member, revelationId: null, revelationStudyLevels: [0, 0, 0], revelationResearch: undefined }
}

export function getStandardRevelation(id: string | null | undefined, rarity = 5): RevelationDef | undefined {
  if (!id) return
  const familyId = REVELATION_MAP.get(id)?.familyId
  return familyId ? revelationFamiliesById.get(familyId)?.[rarity - 1] : undefined
}

export function getRevelationDisplayName(revelation: RevelationDef): string {
  return revelation.name
}

export function getMaxRevelationStudyLevels(revelation?: RevelationDef): [number, number, number] {
  const maxLevel = (index: number) => Math.max(0, (revelation?.substats[index]?.levels.length ?? 1) - 1)
  return [maxLevel(0), maxLevel(1), maxLevel(2)]
}

export const CATALYST_MAP = new Map<string, CatalystDef>(CATALYSTS.map((c) => [c.id, c]))

/** Power cost for equipping N catalysts on a single character: 1st=1, 2nd=2, 3rd=4 (gemglobalconfig.json) */
export function computeMemberCatalystPower(catalystIds?: string[]): number {
  const count = Math.min(MAX_CATALYSTS_PER_MEMBER, catalystIds?.length ?? 0)
  let sum = 0
  for (let i = 0; i < count; i++) sum += REACTOR_CATALYST_COSTS[i] ?? 4
  return sum
}

export function computeTeamCatalystPower(team: TeamMemberBuild[]): number {
  return team.reduce((acc, m) => acc + computeMemberCatalystPower(m.catalystIds), 0)
}

export function createDefaultFormulaConfig(): FormulaConfig {
  return {
    // 《白银之城数据机制导论》(2026/12/06) §4.2.3: 同/异元素后台统一分摊 50%，且不吃前台与后台双方「绝技准备效率」
    offFieldUltShareRatio: 0.5,
    useEnhancedAmplitude: false,
    includeHitstopInDuration: true, // Always include DT_AttackEffect self hitstop duration by default
    initialReactorEnergy: 0,
    maxTeamCatalystPower: DEFAULT_TEAM_CATALYST_POWER,
  }
}
