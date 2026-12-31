import raw from './data/release-talents.json'
import type { ActionDef, TeamMemberBuild } from './types'

type MaterialCost = [itemId: number, count: number]
type AttributeNode = [id: number, key: string, amount: number, money: number, materials: MaterialCost[]]
export interface CharacterTalentPassive {
  name: string
  description: string
  affixIds: number[]
  params: string[]
  teamUltChargeEff?: number
  resonanceEfficiency?: number
  breakBoost?: number
  resonancePen?: number
  basicReactor?: [energy: number, cooldownTicks: number]
  stunReactor?: [energy: number, cooldownTicks: number]
}
type TalentSkill = { nodeId: number; name: string; description: string }
type SkillCost = [id: number, upgrade: number, breakStage: number, money: number, materials: MaterialCost[]]
export type SkillReactorAffix = { id: number; amount: number } & (
  { event: 'cast' | 'hit'; types?: ActionDef['skillType'][]; skills?: string[] } |
  { event: 'depotFull'; depotId: number } |
  { event: 'skillFrame'; ticksBySkill: Record<string, number> } |
  { event: 'firstSkillHit'; cooldownTicks: number }
)
const data = raw as unknown as {
  materials: Record<number, string>
  normalHitBaseReactor: Record<string, number>
  hitDamageIds: Record<number, number>
  passives: Record<string, CharacterTalentPassive>
  skillReactorAffixes: Record<string, SkillReactorAffix[]>
  skillGroups: Record<string, TalentSkill[]>
  stageMinLevels: number[]
  characterGrowth: Record<number, Record<number, [hp: number, atk: number, def: number]>>
  skillBreaks: number[]
  nodes: [id: number, requiredLevel: number, parents: number[]][]
  attributes: Record<string, AttributeNode[]>
  costs: Record<string, SkillCost[]>
}

export const NORMAL_HIT_BASE_REACTOR = data.normalHitBaseReactor
export const RELEASE_HIT_DAMAGE_IDS = data.hitDamageIds
export const RELEASE_SKILL_REACTOR_AFFIXES = data.skillReactorAffixes

export const CHARACTER_BREAK_MIN_LEVELS = data.stageMinLevels

function characterLevel(level: number): number {
  return Number.isFinite(level) ? Math.max(1, Math.min(80, Math.trunc(level))) : 1
}

export function getCharacterBreakOptions(level: number): number[] {
  return Object.keys(data.characterGrowth[characterLevel(level)]).map(Number)
}

export function getCharacterBreakStage(member: Pick<TeamMemberBuild, 'breakStage' | 'level'>): number {
  const options = getCharacterBreakOptions(member.level)
  return member.breakStage !== undefined && options.includes(member.breakStage)
    ? member.breakStage : options[0]
}

export function getCharacterGrowth(member: Pick<TeamMemberBuild, 'breakStage' | 'level'>) {
  return data.characterGrowth[characterLevel(member.level)][getCharacterBreakStage(member)]
}

export function getSkillLevelCap(member: Pick<TeamMemberBuild, 'breakStage' | 'level'>): number {
  const stage = getCharacterBreakStage(member)
  return data.skillBreaks.filter((required) => required <= stage).length
}

export function getBaseSkillLevel(member: TeamMemberBuild, skill: keyof TeamMemberBuild['skillLevels']): number {
  const level = member.skillLevels[skill]
  return Number.isFinite(level) ? Math.min(getSkillLevelCap(member), Math.max(1, Math.trunc(level))) : 1
}

export function getSkillUpgradeCost(characterId: string, nodeId: number, toLevel: number) {
  const level = toLevel - (nodeId <= 4 ? 1 : 0)
  const row = data.costs[characterId]?.find(([node, upgrade]) => node === nodeId && upgrade === level)
  return row ? { breakStage: row[2], money: row[3], materials: row[4] } : undefined
}

export function describeTalentMaterials(materials: MaterialCost[]): string {
  return materials.map(([id, count]) => `${data.materials[id] ?? id} × ${count}`).join('、')
}

export function getReleaseTalentAttributes(characterId: string): Record<string, number[]> | undefined {
  const nodes = data.attributes[characterId]
  if (!nodes) return
  const grouped: Record<string, number[]> = {}
  for (const [, key, value] of nodes) (grouped[key] ??= []).push(value)
  return grouped
}

export function getCharacterTalentPassive(characterId?: string | null): CharacterTalentPassive | undefined {
  return data.passives[characterId ?? '']
}

export function getCharacterTalentTree(characterId: string) {
  return {
    skills: data.skillGroups[characterId] ?? [],
    nodes: getTalentNodes({ characterId, level: 80, enableTalents: true }),
  }
}

export function withMaxUnlockedTalents(member: TeamMemberBuild): TeamMemberBuild {
  return { ...member, enableTalents: true, talentNodeIds: undefined, talentLevels: undefined }
}

export function getTalentNodes(member: Pick<TeamMemberBuild, 'characterId' | 'level' |
  'enableTalents' | 'talentNodeIds' | 'talentLevels'>) {
  const attributes = data.attributes[member.characterId ?? '']
  if (!attributes) return []
  const requested = member.talentNodeIds === undefined ? undefined : new Set(member.talentNodeIds)
  const legacyCounts = { ...member.talentLevels }
  if (member.characterId === '1004' && legacyCounts.ampRate === undefined) legacyCounts.ampRate = legacyCounts.critRate
  const selected = new Set<number>()
  const attributeById = new Map(attributes.map((entry) => [entry[0], entry]))
  return data.nodes.filter(([id]) => id >= 5).map(([id, requiredLevel, parents]) => {
    const attr = attributeById.get(id)
    const key = attr?.[1]
    const previousCount = key ? legacyCounts[key] : undefined
    const legacySelected = previousCount === undefined ? member.enableTalents : previousCount > 0
    if (key && previousCount !== undefined) legacyCounts[key] = previousCount - 1
    const canSelect = member.level >= requiredLevel && parents.every((parent) => selected.has(parent))
    const passive = id === 5 ? getCharacterTalentPassive(member.characterId) : undefined
    const active = canSelect && ((passive && member.enableTalents) || (requested?.has(id) ?? legacySelected))
    if (active) selected.add(id)
    const specialCost = id === 5 ? getSkillUpgradeCost(member.characterId!, id, 1) : undefined
    return { id, key, passive, value: attr?.[2] ?? 0, requiredLevel, parents, canSelect, active,
      money: attr?.[3] ?? specialCost?.money ?? 0, materials: attr?.[4] ?? specialCost?.materials ?? [] }
  })
}
