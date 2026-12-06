import {
  CHARACTER_MAP,
  ELEMENTS,
  MOTIVE_MAP,
  PHASE_TRANSITION_FINAL_DMG,
  RESONANCE_SPECS,
  REVELATION_MAP,
  SUIT_MAP,
  getRevelationAffix,
  getTalentLevel,
} from './catalog'
import { trunc4 } from './fixed'
import { getEquippedGear } from './gear'
import type { ElementType, EnemyDef, MotiveDef, StatMap, TeamMemberBuild } from './types'

/**
 * Exact Lv.1~80 growth ratio lookup matching 《白银之城数据机制导论》§1.3.
 */
const CHAR_GROWTH_ANCHORS: Array<[number, number, number, number]> = [
  // [level, hpGrowth, atkGrowth, defGrowth]
  [1, 0.1, 0.1, 0.1],
  [20, 0.2337, 0.3448, 0.505],
  [40, 0.4121, 0.6712, 1.1251],
  [50, 0.5012, 0.8344, 1.4351],
  [60, 0.5904, 0.9976, 1.7452],
  [70, 0.6796, 1.1608, 2.0552],
  [80, 0.7292, 1.25, 2.2053],
]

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

export function getMotiveBaseStats(motive: MotiveDef, level: number): { hp: number; atk: number } {
  if (level === 80) return motive.statsLv80
  const [hpGrowth, atkGrowth] = interpAnchors(level, MOTIVE_GROWTH_ANCHORS)
  return { hp: trunc4(motive.rawBase.hp * hpGrowth), atk: trunc4(motive.rawBase.atk * atkGrowth) }
}

export function getMotiveRefinement(motive: MotiveDef, level: number) {
  const index = Math.max(0, Math.min(motive.refinements.length - 1, Math.trunc(level) - 1))
  return motive.refinements[index] ?? motive.refinements[0]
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
  '2': { ampMult: 0.42 },
  '11': { atkPct: 0.12 },
}

function applyStatBonus(stats: StatMap, key: string, value: number, charElement: ElementType): string | undefined {
  if (!key || !Number.isFinite(value) || value === 0) return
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
    case 'healBonus':
      stats.healBonus = (stats.healBonus ?? 0) + value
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
 * Automatically checks 3-element Phase Transition (相变: +42.7% final DMG),
 * same-element resonance groupings (同色谐振效应与平均谐振爆发),
 * enemy environment ATK% (e.g. +20% in 假想实验), and 演绎 4-piece threshold auras.
 */
export function computeTeamStats(
  team: TeamMemberBuild[],
  enemy?: EnemyDef | null,
  { withStatSources = false } = {},
): {
  members: Map<number, ComputedMemberStats>
  distinctElements: ElementType[]
  phaseTransitionActive: boolean
  elementResonances: TeamElementResonanceInfo[]
} {
  const validMembers = team.filter((m) => m.characterId && CHARACTER_MAP.has(m.characterId))
  const elemSet = new Set<ElementType>()
  for (const m of validMembers) {
    const ch = CHARACTER_MAP.get(m.characterId!)!
    elemSet.add(ch.element)
  }
  const distinctElements = Array.from(elemSet)
  const phaseTransitionActive = distinctElements.length >= 3

  const members = new Map<number, ComputedMemberStats>()

  for (const member of validMembers) {
    const ch = CHARACTER_MAP.get(member.characterId!)!
    const [hpG, atkG, defG] = interpAnchors(member.level, CHAR_GROWTH_ANCHORS)
    const charBaseHp = member.level === 80 ? ch.statsLv80.hp : trunc4(ch.rawBase.hp * hpG)
    const charBaseAtk = member.level === 80 ? ch.statsLv80.atk : trunc4(ch.rawBase.atk * atkG)
    const charBaseDef = member.level === 80 ? ch.statsLv80.def : trunc4(ch.rawBase.def * defG)

    const motive = member.motiveId ? MOTIVE_MAP.get(member.motiveId) : null
    const motiveBase = motive ? getMotiveBaseStats(motive, member.level) : null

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
        const motiveSource = `动机·${motive.name} · Lv.${member.level}`
        recordStatSource(statSources, 'baseHp', motiveSource, motiveBase.hp)
        recordStatSource(statSources, 'baseAtk', motiveSource, motiveBase.atk)
      }
    }
    const addStat = (key: string, value: number, label: string) => {
      const appliedKey = applyStatBonus(stats, key, value, ch.element)
      if (appliedKey) recordStatSource(statSources, appliedKey, label, value)
    }

    // 1. Character Talent stat nodes
    for (const [key, values] of Object.entries(ch.talentAttributes)) {
      const level = getTalentLevel(member, key, values.length)
      if (level === 0) continue
      const bonus = values.slice(0, level).reduce((total, value) => total + value, 0)
      addStat(key, bonus, `天赋属性节点（${level}/${values.length}）`)
      if (!activeSources.includes('天赋属性节点')) activeSources.push('天赋属性节点')
    }

    // 2. Motive refinement passive
    if (motive) {
      const ref = getMotiveRefinement(motive, member.motiveRefinement)
      if (ref) {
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
      const source = `演绎·${suit.name}（4 件）`
      for (const [k, v] of Object.entries(suitBonuses)) {
        addStat(k, v, source)
      }
      activeSources.push(`演绎·${suit.name}(4件)`)
    }

    // 5. 启示 (5th slot) main stat + 3 independent study levels (0~5) + passive
    const rev = member.revelationId ? REVELATION_MAP.get(member.revelationId) : null
    if (rev) {
      const source = `启示·${rev.name}`
      addStat(rev.mainStat.key, rev.mainStat.value, `${source} · 主属性`)
      rev.substats.forEach((sub, idx) => {
        const sLv = Math.max(0, Math.min(sub.levels.length - 1, member.revelationStudyLevels[idx] ?? 0))
        addStat(sub.key, sub.levels[sLv] ?? 0, `${source} · 研读 ${sLv}`)
      })
      for (const [k, v] of Object.entries(rev.passiveBonuses)) {
        addStat(k, v, `${source} · 效果`)
      }
      activeSources.push(`启示·${rev.name}`)
      const affix = getRevelationAffix(member)
      if (affix) {
        for (const [key, value] of Object.entries(affix.attributes)) {
          addStat(key, value, `附记·${affix.description}`)
        }
        activeSources.push(`附记·${affix.description}`)
      }
    }

    // 7. Environment team ATK% (e.g. 假想实验 +20%)
    if (enemy && enemy.envTeamAtkPct) {
      addStat('atkPct', enemy.envTeamAtkPct, `环境·${enemy.name}`)
      activeSources.push(`环境增益·全队攻+${Math.round(enemy.envTeamAtkPct * 100)}%`)
    }

    // 8. Phase Transition (相变: >=3 distinct elements => +42.7% final DMG)
    if (phaseTransitionActive) {
      addStat('finalDmgPct', PHASE_TRANSITION_FINAL_DMG, `相变共鸣（${distinctElements.join(' / ')}）`)
      activeSources.push('相变共鸣·最终伤害+42.7%')
    }

    // Check 4-piece suit threshold
    let suitThresholdMet = false
    let suitThresholdDesc: string | null = null
    if (suit?.threshold) {
      suitThresholdDesc = suit.threshold.desc
      const currentVal = (stats as unknown as Record<string, number>)[suit.threshold.stat] ?? 0
      suitThresholdMet = currentVal > suit.threshold.minValue
      if (suitThresholdMet) {
        for (const [key, value] of Object.entries(conditionalSelfSuitBonuses[suit.id] ?? {})) {
          addStat(key, value, `演绎·${suit.name}（${suit.threshold.desc}）`)
          suitBonuses[key] = (suitBonuses[key] ?? 0) + value
        }
      }
    }

    if (rev?.id === '72605105') {
      addStat('allDmg', Math.min(0.30, Math.max(0, stats.breakBoost - 180) * 0.0015), `启示·${rev.name}（击破增势转化）`)
    }
    if (rev?.id === '72805175') {
      addStat('atkPct', Math.max(0, stats.critRate - 1) * 0.8, `启示·${rev.name}（暴击溢出转化）`)
    }
    if (rev?.id === '72605095') {
      addStat('critDmg', Math.min(1.25, Math.max(0, stats.critRate - 0.50) * 2.5), `启示·${rev.name}（暴击率转化）`)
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
      suitBonuses,
      suitThresholdMet,
      suitThresholdDesc,
      activeSources,
      ...(statSources && { statSources }),
    })
  }

  // Second pass: team-wide threshold auras (e.g., suit 1 天授君权: if ampMult >= 150%, teammates ampMult +18%)
  for (const [ownerSlot, info] of members.entries()) {
    if (!info.suitThresholdMet) continue
    for (const [targetSlot, targetInfo] of members.entries()) {
      if (targetSlot === ownerSlot) continue
      if (info.activeSuitId === '1') {
        targetInfo.stats.ampMult += 0.18
        targetInfo.activeSources.push('队友天授君权·振幅倍率+18%')
        if (targetInfo.statSources) recordStatSource(targetInfo.statSources, 'ampMult', `队友·${CHARACTER_MAP.get(info.characterId)!.name} · 天授君权`, 0.18)
      } else if (info.activeSuitId === '4') {
        targetInfo.stats.critDmg += 0.18
        targetInfo.activeSources.push('队友比银河更早的光·暴击伤害+18%')
        if (targetInfo.statSources) recordStatSource(targetInfo.statSources, 'critDmg', `队友·${CHARACTER_MAP.get(info.characterId)!.name} · 比银河更早的光`, 0.18)
      } else if (info.activeSuitId === '5') {
        const { stats } = targetInfo
        stats.atkPct += 0.08
        stats.atk = trunc4(stats.baseAtk + trunc4(stats.baseAtk * stats.atkPct + stats.flatAtk))
        targetInfo.displayPanel.atk = Math.floor(stats.atk)
        targetInfo.activeSources.push('队友医者的宣誓·攻击力+8%')
        if (targetInfo.statSources) recordStatSource(targetInfo.statSources, 'atkPct', `队友·${CHARACTER_MAP.get(info.characterId)!.name} · 医者的宣誓`, 0.08)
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

  return { members, distinctElements, phaseTransitionActive, elementResonances }
}

export function getElementList(): ElementType[] {
  return ELEMENTS
}
