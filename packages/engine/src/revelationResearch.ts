import releaseEquipment from './data/release-equipment.json'
import type { RevelationResearch, RevelationResearchEntry, StatMap, TeamMemberBuild } from './types'

type SkillCategory = keyof TeamMemberBuild['skillLevels']
type ResearchTerm =
  | { id: keyof StatMap; name: string; unit: '%' | ''; values: readonly number[]; skills?: never }
  | { id: string; name: string; skills: readonly SkillCategory[]; unit?: never; values: readonly number[] }

export const REVELATION_RESEARCH_SLOTS = 4
const allSkills: readonly SkillCategory[] = ['basic', 'skill', 'ultimate', 'chain']

const { enchantments: enchantmentValues, enchantmentPools: REVELATION_ENCHANTMENT_POOLS,
  enchantmentProtection: REVELATION_ENCHANTMENT_PROTECTION } = releaseEquipment as unknown as {
  enchantments: Record<string, number[]>
  enchantmentPools: Record<string, [id: string, weight: number, effective: boolean][]>
  enchantmentProtection: number
}
export { REVELATION_ENCHANTMENT_POOLS, REVELATION_ENCHANTMENT_PROTECTION }

function numericTerm(id: keyof StatMap, name: string, unit: '%' | ''): ResearchTerm {
  return { id, name, unit, values: enchantmentValues[id] }
}

function skillTerm(id: string, name: string, skills: readonly SkillCategory[]): ResearchTerm {
  return { id, name, skills, values: enchantmentValues[id] }
}

export const REVELATION_RESEARCH_TERMS: readonly ResearchTerm[] = [
  numericTerm('flatHp', '固定生命值', ''),
  numericTerm('flatAtk', '固定攻击力', ''),
  numericTerm('flatDef', '固定防御力', ''),
  numericTerm('hpPct', '生命值百分比', '%'),
  numericTerm('atkPct', '攻击力百分比', '%'),
  numericTerm('defPct', '防御力百分比', '%'),
  numericTerm('critRate', '暴击率', '%'),
  numericTerm('critDmg', '暴击伤害', '%'),
  numericTerm('ampRate', '谐振暴击', '%'),
  numericTerm('ampMult', '谐振暴击倍率', '%'),
  numericTerm('basicDmg', '普攻伤害', '%'),
  numericTerm('chargeDmg', '蓄力攻击伤害', '%'),
  numericTerm('skillDmg', '技能伤害', '%'),
  numericTerm('ultDmg', '绝技伤害', '%'),
  numericTerm('chainDmg', '奇袭技伤害', '%'),
  numericTerm('stunDmgBonus', '破势伤害', '%'),
  numericTerm('ultChargeEff', '绝技准备效率', '%'),
  skillTerm('basicLevel', '普攻等级', ['basic']),
  skillTerm('skillLevel', '技能等级', ['skill']),
  skillTerm('ultimateLevel', '绝技等级', ['ultimate']),
  skillTerm('chainLevel', '奇袭技等级', ['chain']),
  skillTerm('allSkillLevels', '四类技能等级', allSkills),
]

export const REVELATION_RESEARCH_MAP = new Map(REVELATION_RESEARCH_TERMS.map((term) => [term.id, term]))
const choicesById = new Map(REVELATION_RESEARCH_TERMS.map((term) => [term.id,
  term.skills ? term.values : term.values.map((_, index) => index)]))

export function getRevelationProtectionTerms(pools: readonly number[] = []) {
  const eligible = new Set(pools.flatMap((id) => (REVELATION_ENCHANTMENT_POOLS[id] ?? [])
    .filter(([, weight, effective]) => effective && weight > 0).map(([term]) => term)))
  return REVELATION_RESEARCH_TERMS.filter(({ id }) => eligible.has(id))
}

export function getRevelationResearchLevels(id: string): readonly number[] {
  return choicesById.get(id) ?? []
}

export function formatRevelationResearchRank(level: number): string {
  return level > 0 ? `+${level}` : '基础'
}

function normalizeEntry(entry: RevelationResearchEntry): RevelationResearchEntry | null {
  const levels = getRevelationResearchLevels(entry.id)
  if (!levels.length) return null
  const level = Number.isFinite(entry.level) ? Math.trunc(entry.level) : levels[0]
  return {
    id: entry.id,
    level: levels.find((option) => option >= level) ?? levels[levels.length - 1],
  }
}

export function normalizeRevelationResearch(research: readonly (RevelationResearchEntry | null)[] | undefined): RevelationResearch {
  const used = new Set<string>()
  return (Array.isArray(research) ? research : []).slice(0, REVELATION_RESEARCH_SLOTS).map((entry) => {
    if (!entry || used.has(entry.id)) return null
    const valid = normalizeEntry(entry)
    if (valid) used.add(valid.id)
    return valid
  })
}

export function getRevelationResearchEffects(research: RevelationResearch | undefined) {
  return normalizeRevelationResearch(research).flatMap((entry) => {
    if (!entry) return []
    const term = REVELATION_RESEARCH_MAP.get(entry.id)!
    const amount = term.skills ? entry.level : term.values[entry.level]
    const value = amount * (term.unit === '%' ? 100 : 1)
    return [{
      ...entry, name: term.name, skills: term.skills, value,
      stat: term.skills ? undefined : term.id,
      amount,
      label: `${term.name} +${Number(value.toFixed(4))}${term.unit ?? ''}`,
    }]
  })
}

export function getRevelationResearchSkillBonus(research: RevelationResearch, category: SkillCategory): number {
  return normalizeRevelationResearch(research).reduce((total, entry) =>
    entry && REVELATION_RESEARCH_MAP.get(entry.id)?.skills?.includes(category) ? total + entry.level : total, 0)
}

export function revelationResearchSignature(research: RevelationResearch | undefined): string | undefined {
  if (research === undefined) return
  return JSON.stringify(normalizeRevelationResearch(research).filter((entry) => entry !== null)
    .sort((a, b) => a.id.localeCompare(b.id)).map(({ id, level }) => [id, level]))
}

/** With no requested rank, use the existing rank of each occupied slot. */
export function revelationResearchAlternatives(research: RevelationResearch | undefined, level?: number) {
  const normalized = normalizeRevelationResearch(research)
  const current = Array.from({ length: REVELATION_RESEARCH_SLOTS }, (_, index) => normalized[index] ?? null)
  const emptyIndex = current.indexOf(null)
  return REVELATION_RESEARCH_TERMS.flatMap((term) => {
    const levels = getRevelationResearchLevels(term.id)
    const occupiedIndex = current.findIndex((entry) => entry?.id === term.id)
    const indices = occupiedIndex >= 0 ? [occupiedIndex]
      : level !== undefined && emptyIndex >= 0 ? [emptyIndex] : current.map((_, index) => index)
    return indices.flatMap((index) => {
      const rank = level === undefined ? current[index]?.level
        : levels[Math.max(0, Math.min(levels.length - 1, Math.trunc(level)))]
      if (rank === undefined || !levels.includes(rank)) return []
      const target = { id: term.id, level: rank }
      return [{
        entry: target,
        index,
        isCurrent: current[index]?.id === term.id && current[index]?.level === rank,
        research: current.map((entry, slot) => slot === index ? target : entry),
      }]
    })
  })
}
