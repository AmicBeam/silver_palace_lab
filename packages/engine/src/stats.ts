import releaseMotives from './data/release-motives.json'
import {
  CHARACTER_MAP,
  ELEMENTS,
  MOTIVE_MAP,
  RESONANCE_SPECS,
  REVELATION_MAP,
  SUIT_MAP,
  getTalentLevel,
} from './catalog'
import { formatRevelationResearchRank, getRevelationResearchEffects } from './revelationResearch'
import { trunc4 } from './fixed'
import { getEquippedGear } from './gear'
import { getCharacterGrowth, getTalentNodes } from './talents'
import type { ElementType, EnemyDef, MotiveDef, StatMap, TeamMemberBuild } from './types'

const MOTIVE_GROWTH_ANCHORS: Array<[number, number, number]> = [
  // [level, hpGrowth, atkGrowth]
  [1, 0.1, 0.1],
  [20, 0.4347, 0.3315],
  [40, 1.1364, 0.6401],
  [50, 1.4381, 0.7945],
  [60, 1.7398, 0.9488],
  [70, 2.0415, 1.1031],
  [80, 2.1875, 1.1875],
]

function interpAnchors(level: number, anchors: number[][]): number[] {
  const clamped = Math.max(1, Math.min(80, level))
  for (let i = 0; i < anchors.length; i++) {
    if (anchors[i][0] === clamped) return anchors[i].slice(1)
    if (i < anchors.length - 1 && clamped > anchors[i][0] && clamped < anchors[i + 1][0]) {
      const t = (clamped - anchors[i][0]) / (anchors[i + 1][0] - anchors[i][0])
      return anchors[i].slice(1).map((v, idx) => v + (anchors[i + 1][idx + 1] - v) * t)
    }
  }
  return anchors[anchors.length - 1].slice(1)
}

const { growth: motiveGrowth } = releaseMotives as unknown as { growth: Record<number, Record<number, [hp: number, atk: number]>> }

function boundedMotiveLevel(level: number): number {
  return Number.isFinite(level) ? Math.max(1, Math.min(80, Math.trunc(level))) : 1
}

export function getMotiveBreakOptions(level: number): number[] {
  return Object.keys(motiveGrowth[boundedMotiveLevel(level)]).map(Number)
}

export function getMotiveBreakStage(level: number, breakStage?: number): number {
  const stages = getMotiveBreakOptions(level)
  return breakStage !== undefined && stages.includes(breakStage) ? breakStage : stages[0]
}

export function getMotiveBaseStats(motive: MotiveDef, level: number, breakStage?: number): { hp: number; atk: number } {
  if (motive.substatLevels) {
    const stage = getMotiveBreakStage(level, breakStage)
    const [hp, atk] = motiveGrowth[boundedMotiveLevel(level)][stage]
    return { hp: trunc4(motive.rawBase.hp * hp), atk: trunc4(motive.rawBase.atk * atk) }
  }
  if (level === 80) return motive.statsLv80
  const [hpGrowth, atkGrowth] = interpAnchors(level, MOTIVE_GROWTH_ANCHORS)
  return { hp: trunc4(motive.rawBase.hp * hpGrowth), atk: trunc4(motive.rawBase.atk * atkGrowth) }
}

export function getMotiveRefinementCap(motive: MotiveDef): number {
  return motive.substatLevels?.[0]?.[1].length ?? motive.refinements.length
}

export function getMotiveRefinement(motive: MotiveDef, level: number) {
  const index = Math.max(0, Math.min(getMotiveRefinementCap(motive) - 1, Math.trunc(level) - 1))
  return motive.refinements[index] ?? motive.refinements[0]
}

export function getMotiveSubstats(motive: MotiveDef, refinement: number) {
  return (motive.substatLevels ?? []).map(([key, levels]) => {
    const index = Number.isFinite(refinement) ? Math.max(0, Math.min(levels.length - 1, Math.trunc(refinement) - 1)) : 0
    return { key, value: levels[index] }
  })
}

export function createZeroElemMap(): Record<ElementType, number> {
  return {
    燃烧: 0,
    凝结: 0,
    电激: 0,
    重力: 0,
    辐射: 0,
    纯化: 0,
    腐化: 0,
  }
}

export interface ComputedMemberStats {
  slot: number
  characterId: string
  stats: StatMap
  displayPanel: {
    hp: number
    atk: number
    def: number
  }
  activeSuitId?: string
  talentPassive?: NonNullable<ReturnType<typeof getTalentNodes>[number]['passive']>
  suitBonuses: Record<string, number>
  suitThresholdMet: boolean
  suitThresholdDesc: string | null
  activeSources: string[]
  statSources?: Record<string, StatSource[]>
}

export interface StatSource {
  label: string
  value: number
}

function recordStatSource(sources: ComputedMemberStats['statSources'], key: string, label: string, value: number) {
  if (!sources || value === 0 || !Number.isFinite(value)) return
  const rows = sources[key] ??= []
  rows.push({ label, value })
}

const conditionalSelfSuitBonuses: Record<string, Record<string, number>> = {
  '2': { ampMult: 0.288 },
  '6': { stunDmgBonus: 0.084 },
  '11': { atkPct: 0.12 },
}

export function applyStatBonus(stats: StatMap, key: string, value: number, charElement: ElementType): string | undefined {
  if (!key || !Number.isFinite(value) || value === 0) return
  if (key.startsWith('elemDeepening_')) {
    const element = key.slice('elemDeepening_'.length) as ElementType
    const bonuses = stats.elementDamageDeepening ??= {}
    bonuses[element] = (bonuses[element] ?? 0) + value
    return key
  }
  if (key.startsWith('elemDmg_')) {
    const el = key.slice('elemDmg_'.length) as ElementType
    if (el in stats.elemDmg) {
      stats.elemDmg[el] += value
      return key
    }
    return
  }
  switch (key) {
    case 'flatHp':
      stats.flatHp += value
      break
    case 'hpPct':
      stats.hpPct += value
      break
    case 'flatAtk':
      stats.flatAtk += value
      break
    case 'atkPct':
      stats.atkPct += value
      break
    case 'flatDef':
      stats.flatDef += value
      break
    case 'defPct':
      stats.defPct += value
      break
    case 'critRate':
      stats.critRate += value
      break
    case 'critDmg':
      stats.critDmg += value
      break
    case 'ampRate':
      stats.ampRate += value
      break
    case 'ampMult':
      stats.ampMult += value
      break
    case 'stunDmgBonus':
      stats.stunDmgBonus += value
      break
    case 'ultChargeEff':
      stats.ultChargeEff += value
      break
    case 'breakBoost':
      stats.breakBoost += value
      break
    case 'resonanceEfficiency':
      stats.resonanceEfficiency = (stats.resonanceEfficiency ?? 0) + value
      break
    case 'allDmg':
      stats.allDmg += value
      break
    case 'basicDmg':
      stats.basicDmg += value
      break
    case 'chargeDmg':
    case 'skillDmg':
    case 'ultDmg':
    case 'chainDmg':
      stats[key] += value
      break
    case 'healBonus':
      stats.healBonus = (stats.healBonus ?? 0) + value
      break
    case 'receivedHealBonus':
      stats.receivedHealBonus = (stats.receivedHealBonus ?? 0) + value
      break
    case 'elemDmg':
      stats.elemDmg[charElement] += value
      return `elemDmg_${charElement}`
    case 'defIgnore':
      stats.defIgnore += value
      break
    case 'finalDmgPct':
      stats.finalDmgPct += value
      break
    case 'damageDeepening':
      stats.damageDeepening = (stats.damageDeepening ?? 0) + value
      break
    case 'resonancePen':
      stats.resonancePen = (stats.resonancePen ?? 0) + value
      break
    case 'chainMultiplier':
      stats.chainMultiplier = (stats.chainMultiplier ?? 0) + value
      break
    default:
      return
  }
  return key
}

export interface TeamElementResonanceInfo {
  element: ElementType
  count: number
  effectName: string
  avgResonanceBurst: number
  isSameElementGroup: boolean
  description: string
}

/**
 * Compute exact 10^-4 aggregated panel stats for a team of up to 4 characters.
 * Reports three-element compositions and same-element groupings,
 * enemy environment ATK% (e.g. +20% in 假想实验), and 行装 4-piece threshold auras.
 */
export function computeTeamStats(
  team: TeamMemberBuild[],
  enemy?: EnemyDef | null,
  { withStatSources = false } = {},
): {
  members: Map<number, ComputedMemberStats>
  distinctElements: ElementType[]
  elementResonances: TeamElementResonanceInfo[]
  teamTalentUltCharge: number
} {
  const validMembers = team.filter((m) => m.characterId && CHARACTER_MAP.has(m.characterId))
  const elemSet = new Set<ElementType>()
  for (const m of validMembers) {
    const ch = CHARACTER_MAP.get(m.characterId!)!
    elemSet.add(ch.element)
  }
  const distinctElements = Array.from(elemSet)

  const members = new Map<number, ComputedMemberStats>()
  const talentTrees = new Map(validMembers.map((member) => [member.slot, getTalentNodes(member)]))
  const teamTalentSources = validMembers.flatMap((member) => {
    const passive = talentTrees.get(member.slot)?.find((node) => node.active && node.passive)?.passive
    if (!passive?.teamUltChargeEff) return []
    return [{ label: `${CHARACTER_MAP.get(member.characterId!)!.name} · ${passive.name}（全队）`,
      value: passive.teamUltChargeEff }]
  })
  const openingTeamAffixes = validMembers.flatMap((member) => {
    const character = CHARACTER_MAP.get(member.characterId!)!
    const motive = member.motiveId ? MOTIVE_MAP.get(member.motiveId) : undefined
    return [
      ...character.constellations.filter(({ level }) => level <= member.constellation).map((entry) => ({
        label: `${character.name} · 本性 ${entry.level}（全队）`, effects: entry.combatAffixes?.team,
      })),
      ...(motive ? [{ label: `动机·${motive.name}（全队）`, effects: getMotiveRefinement(motive, member.motiveRefinement)?.combatAffixes?.team }] : []),
    ].filter(({ effects }) => effects && Object.keys(effects).length)
  })

  for (const member of validMembers) {
    const ch = CHARACTER_MAP.get(member.characterId!)!
    const [hpG, atkG, defG] = getCharacterGrowth(member)
    const charBaseHp = trunc4(ch.rawBase.hp * hpG)
    const charBaseAtk = trunc4(ch.rawBase.atk * atkG)
    const charBaseDef = trunc4(ch.rawBase.def * defG)

    const motive = member.motiveId ? MOTIVE_MAP.get(member.motiveId) : null
    const motiveLevel = member.motiveLevel ?? member.level
    const motiveBase = motive ? getMotiveBaseStats(motive, motiveLevel, member.motiveBreakStage) : null

    const baseHp = trunc4(charBaseHp + (motiveBase?.hp ?? 0))
    const baseAtk = trunc4(charBaseAtk + (motiveBase?.atk ?? 0))
    const baseDef = trunc4(charBaseDef)

    const stats: StatMap = {
      hp: baseHp,
      atk: baseAtk,
      def: baseDef,
      baseHp,
      baseAtk,
      baseDef,
      hpPct: 0,
      atkPct: 0,
      defPct: 0,
      flatHp: 0,
      flatAtk: 0,
      flatDef: 0,
      critRate: ch.statsLv80.critRate,
      critDmg: ch.statsLv80.critDmg,
      ampRate: ch.statsLv80.ampRate,
      ampMult: ch.statsLv80.ampMult,
      stunDmgBonus: ch.statsLv80.stunDmgBonus,
      ultChargeEff: ch.statsLv80.ultChargeEff,
      breakBoost: ch.statsLv80.breakBoost,
      allDmg: 0,
      basicDmg: 0,
      chargeDmg: 0,
      skillDmg: 0,
      ultDmg: 0,
      chainDmg: 0,
      execDmg: 0,
      assistantDmg: 0,
      multiplierBonus: 0,
      finalDmgPct: 0,
      finalDmgFlat: 0,
      defIgnore: 0,
      resPen: {},
      elemDmg: createZeroElemMap(),
      resonanceBurst: 1.0,
      dropletEff: 0,
    }

    const activeSources: string[] = []
    const statSources: ComputedMemberStats['statSources'] = withStatSources ? {} : undefined
    if (statSources) {
      const characterSource = `${ch.name} · Lv.${member.level}`
      for (const [key, value] of Object.entries({
        baseHp: charBaseHp, baseAtk: charBaseAtk, baseDef: charBaseDef,
        critRate: stats.critRate, critDmg: stats.critDmg, ampRate: stats.ampRate, ampMult: stats.ampMult,
        stunDmgBonus: stats.stunDmgBonus, ultChargeEff: stats.ultChargeEff, breakBoost: stats.breakBoost,
      })) recordStatSource(statSources, key, characterSource, value)
      if (motive && motiveBase) {
        const motiveSource = `动机·${motive.name} · Lv.${motiveLevel}`
        recordStatSource(statSources, 'baseHp', motiveSource, motiveBase.hp)
        recordStatSource(statSources, 'baseAtk', motiveSource, motiveBase.atk)
      }
    }
    const addStat = (key: string, value: number, label: string) => {
      const appliedKey = applyStatBonus(stats, key, value, ch.element)
      if (appliedKey) recordStatSource(statSources, appliedKey, label, value)
    }

    if (ch.id === '1503') {
      if (member.constellation >= 2 && !ch.constellations[1]?.combatAffixes?.static.resonancePen) addStat('resonancePen', 0.08, '本性 II')
      if (member.constellation >= 6 && !ch.constellations[5]?.combatAffixes?.static.resonancePen) addStat('resonancePen', 0.15, '本性 VI')
    }
    if (ch.id === '1505') {
      if (member.constellation >= 2) addStat('ultChargeEff', 0.30, '本性 II')
      if (member.constellation >= 4) addStat('ultDmg', 0.30, '本性 IV')
    }
    for (const { level, combatAffixes } of ch.constellations) {
      if (level > member.constellation) continue
      for (const [key, value] of Object.entries(combatAffixes?.static ?? {})) addStat(key, value, `本性 ${level}`)
    }
    for (const { effects, label } of openingTeamAffixes) {
      for (const [key, value] of Object.entries(effects ?? {})) addStat(key, value, label)
    }

    // The client gates talent nodes by character level and their actual prerequisite nodes.
    const talentNodes = talentTrees.get(member.slot) ?? []
    const talentPassive = talentNodes.find((node) => node.active && node.passive)?.passive
    if (talentNodes.length) {
      for (const { active, key, value, id } of talentNodes) {
        if (active && key) addStat(key, value, `天赋节点 ${id}`)
      }
      if (talentNodes.some(({ active, key }) => active && key)) activeSources.push('天赋属性节点')
    } else {
      for (const [key, values] of Object.entries(ch.talentAttributes)) {
        const level = getTalentLevel(member, key, values.length)
        const bonus = values.slice(0, level).reduce((total, value) => total + value, 0)
        addStat(key, bonus, '天赋属性节点')
      }
    }

    if (talentPassive) {
      const source = `天赋 · ${talentPassive.name}`
      for (const key of ['breakBoost', 'resonancePen', 'resonanceEfficiency'] as const) {
        addStat(key, talentPassive[key] ?? 0, source)
      }
      activeSources.push(source)
    }
    for (const { label, value } of teamTalentSources) addStat('ultChargeEff', value, label)

    // 2. Motive refinement passive
    if (motive) {
      for (const { key, value } of getMotiveSubstats(motive, member.motiveRefinement)) {
        addStat(key, value, `动机·${motive.name} · 副词条`)
      }
      const ref = getMotiveRefinement(motive, member.motiveRefinement)
      if (ref) {
        for (const [key, value] of Object.entries(ref.combatAffixes?.static ?? {})) {
          addStat(key, value, `动机·${motive.name}（共感 ${ref.level}）`)
        }
        const source = `动机·${motive.name}（共感 ${ref.level}）`
        for (const [k, v] of Object.entries(ref.passiveBonuses)) {
          // Older data classified the 40s team-wide opening buff as a permanent self bonus.
          if (motive.id === '12031001' && k === 'ultChargeEff') continue
          addStat(k, v, source)
        }
        activeSources.push(`动机·${motive.name}(共感${ref.level})`)
      }
    }

    const gear = getEquippedGear(member)
    for (const piece of gear) {
      const source = statSources ? `${piece.slot}·${piece.name} · Lv.${piece.level} · ${piece.rarity} 星` : ''
      for (const { key, value } of [...piece.main, ...piece.sub]) {
        addStat(key, value, source)
      }
    }
    const activeSuitId = gear.length === 4 && gear.every((piece) => piece.suitId === gear[0].suitId)
      ? gear[0].suitId
      : undefined
    const suit = activeSuitId ? SUIT_MAP.get(activeSuitId) : undefined
    const suitBonuses = { ...suit?.fourPieceBonuses }
    if (suit) {
      const source = `行装·${suit.name}（4 件）`
      for (const [k, v] of Object.entries(suitBonuses)) {
        addStat(k, v, source)
      }
      activeSources.push(`行装·${suit.name}(4件)`)
    }

    // 启示 main stat, fixed substats and their refinements, passive and research.
    const rev = member.revelationId ? REVELATION_MAP.get(member.revelationId) : null
    if (rev) {
      const source = `启示·${rev.name}`
      addStat(rev.mainStat.key, rev.mainStat.value, `${source} · 主属性`)
      if (rev.equipmentAffix) addStat(...rev.equipmentAffix, `${source} · 启示词缀`)
      rev.substats.forEach((sub, idx) => {
        const sLv = Math.max(0, Math.min(sub.levels.length - 1, member.revelationStudyLevels[idx] ?? 0))
        addStat(sub.key, sub.levels[sLv] ?? 0, `${source} · 精炼 ${sLv}`)
      })
      for (const [k, v] of Object.entries(rev.passiveBonuses)) {
        addStat(k, v, `${source} · 效果`)
      }
      activeSources.push(`启示·${rev.name}`)
      if (member.revelationResearch?.length) {
        for (const effect of getRevelationResearchEffects(member.revelationResearch)) {
          if (effect.amount === undefined) continue
          if (effect.stat) addStat(effect.stat, effect.amount, `附记·${effect.name}（${formatRevelationResearchRank(effect.level)}）`)
          activeSources.push(`附记·${effect.label}`)
        }
      }
    }

    // 7. Environment team ATK% (e.g. 假想实验 +20%)
    if (enemy && enemy.envTeamAtkPct) {
      addStat('atkPct', enemy.envTeamAtkPct, `环境·${enemy.name}`)
      activeSources.push(`环境增益·全队攻+${Math.round(enemy.envTeamAtkPct * 100)}%`)
    }

    // Check 4-piece suit threshold
    let suitThresholdMet = false
    let suitThresholdDesc: string | null = null
    if (suit?.threshold) {
      suitThresholdDesc = suit.threshold.desc
      const currentVal = (stats as unknown as Record<string, number>)[suit.threshold.stat] ?? 0
      suitThresholdMet = suit.threshold.inclusive ? currentVal >= suit.threshold.minValue : currentVal > suit.threshold.minValue
      if (suitThresholdMet) {
        for (const [key, value] of Object.entries(conditionalSelfSuitBonuses[suit.id] ?? {})) {
          addStat(key, value, `行装·${suit.name}（${suit.threshold.desc}）`)
          suitBonuses[key] = (suitBonuses[key] ?? 0) + value
        }
      }
    }

    if (rev?.affixId === 9021) {
      addStat('critRate', Math.min(0.096, Math.max(0, stats.breakBoost - 180) * 0.0012), `启示·${rev.name}`)
    }
    if (rev?.affixId === 9061) {
      addStat('ampMult', Math.min(0.192, Math.max(0, stats.breakBoost - 300) * 0.0024), `启示·${rev.name}`)
    }

    // Final exact 10^-4 aggregation matching Guide §1.3 Case 1 & §7.2 Case 2:
    const extraHp = trunc4(stats.baseHp * stats.hpPct + stats.flatHp)
    const extraAtk = trunc4(stats.baseAtk * stats.atkPct + stats.flatAtk)
    const extraDef = trunc4(stats.baseDef * stats.defPct + stats.flatDef)

    stats.hp = trunc4(stats.baseHp + extraHp)
    stats.atk = trunc4(stats.baseAtk + extraAtk)
    stats.def = trunc4(stats.baseDef + extraDef)

    members.set(member.slot, {
      slot: member.slot,
      characterId: ch.id,
      stats,
      displayPanel: {
        hp: Math.floor(stats.hp),
        atk: Math.floor(stats.atk),
        def: Math.floor(stats.def),
      },
      activeSuitId,
      talentPassive,
      suitBonuses,
      suitThresholdMet,
      suitThresholdDesc,
      activeSources,
      ...(statSources && { statSources }),
    })
  }

  const radiationCount = validMembers.filter(({ characterId }) => CHARACTER_MAP.get(characterId!)?.element === '辐射').length
  // 神父与面包贼（903101）和人间悲剧（8005）对每位同属性受益者各只生效一次。
  const singleRevelationAuras = new Set<string>()
  for (const owner of validMembers) {
    const rev = REVELATION_MAP.get(owner.revelationId ?? '')
    if (!rev) continue
    const element = CHARACTER_MAP.get(owner.characterId!)!.element
    const source = `启示·${rev.name}`
    const ownerAtk = members.get(owner.slot)!.stats.atk
    const auraKey = `${rev.affixId}:${element}`
    const appliesSingleAura = (rev.affixId === 9031 || rev.affixId === 9071) && !singleRevelationAuras.has(auraKey)
    if (appliesSingleAura) singleRevelationAuras.add(auraKey)
    for (const target of members.values()) {
      const targetElement = CHARACTER_MAP.get(target.characterId)!.element
      if (targetElement === element && appliesSingleAura) {
        const key = rev.affixId === 9031 ? 'critDmg' : 'ampMult'
        target.stats[key] += 0.192
        recordStatSource(target.statSources, key, source, 0.192)
      }
      if (targetElement === '重力' && rev.affixId === 9151) {
        const value = Math.min(0.12, ownerAtk / 10_000)
        target.stats.elemDmg.重力 += value
        recordStatSource(target.statSources, 'elemDmg_重力', source, value)
      }
      if (targetElement === '辐射' && rev.affixId === 9112) {
        const value = radiationCount * 0.03
        target.stats.elemDmg.辐射 += value
        recordStatSource(target.statSources, 'elemDmg_辐射', source, value)
      }
    }
  }

  // Build per-element resonance summary (同色人数、对应谐振效应名、全队同属平均谐振爆发)
  const elemCountMap = new Map<ElementType, number[]>()
  for (const m of validMembers) {
    const ch = CHARACTER_MAP.get(m.characterId!)!
    const info = members.get(m.slot)
    const list = elemCountMap.get(ch.element) ?? []
    list.push(info?.stats.resonanceBurst ?? 1.0)
    elemCountMap.set(ch.element, list)
  }
  const elementResonances: TeamElementResonanceInfo[] = Array.from(elemCountMap.entries())
    .map(([el, bursts]) => {
      const spec = RESONANCE_SPECS[el]
      const avg = bursts.reduce((a, b) => a + b, 0) / bursts.length
      return {
        element: el,
        count: bursts.length,
        effectName: spec.name,
        avgResonanceBurst: Number(avg.toFixed(3)),
        isSameElementGroup: bursts.length >= 2,
        description: spec.description,
      }
    })
    .sort((a, b) => b.count - a.count)

  return { members, distinctElements, elementResonances,
    teamTalentUltCharge: teamTalentSources.reduce((total, { value }) => total + value, 0) }
}

export function getElementList(): ElementType[] {
  return ELEMENTS
}
