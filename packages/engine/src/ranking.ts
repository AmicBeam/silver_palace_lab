import {
  CHARACTER_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  SUBSTAT_UNIT_VALUES,
  SUITS,
} from './catalog'
import { computeTeamStats } from './stats'
import { simulateTimeline } from './timeline'
import type {
  EnemyDef,
  FormulaConfig,
  RotationStep,
  SubstatAllocation,
  TeamMemberBuild,
} from './types'

export interface MotiveRankItem {
  id: string
  name: string
  iconUrl: string
  rarity: number
  profession: string
  atkLv80: number
  dps: number
  deltaDps: number
  pctOfBaseline: number
  pctOfBest: number
  isCurrent: boolean
  desc: string
}

export interface SuitRankItem {
  id: string
  name: string
  iconUrl: string
  dps: number
  deltaDps: number
  pctOfBaseline: number
  pctOfBest: number
  thresholdDesc: string | null
  thresholdMet: boolean
  isCurrent: boolean
  effectText: string
}

export interface RevelationRankItem {
  id: string
  name: string
  iconUrl: string
  mainStatLabel: string
  substatLabels: string[]
  dps: number
  deltaDps: number
  pctOfBaseline: number
  pctOfBest: number
  isCurrent: boolean
  passiveText: string
}

export interface SubstatRankItem {
  key: keyof SubstatAllocation
  label: string
  dpsGain: number
  pctGain: number
  normalized: number
}

export interface CharacterLoadoutRankingResult {
  slot: number
  characterId: string
  characterName: string
  baselineDps: number
  motives: MotiveRankItem[]
  suits: SuitRankItem[]
  revelations: RevelationRankItem[]
  substats: SubstatRankItem[]
  bestLoadout: {
    motiveId: string | null
    suitId: string | null
    revelationId: string | null
    combinedDps: number
    combinedDeltaPct: number
  }
}

function replaceSlot(
  team: TeamMemberBuild[],
  slot: number,
  patch: Partial<TeamMemberBuild>,
): TeamMemberBuild[] {
  return team.map((m) => (m.slot === slot ? { ...m, ...patch } : m))
}

/**
 * Pure frontend JS/TS Single-Character Loadout Lab & Ranking Engine.
 * Evaluates all profession-matching Motives, all 13 Suits (4pc), all 30 Revelations,
 * and all 13 Substats (+3 rolls) against the current team & rotation timeline.
 */
export function rankLoadoutForSlot(params: {
  team: TeamMemberBuild[]
  slot: number
  steps: RotationStep[]
  enemy: EnemyDef
  formulaConfig: FormulaConfig
}): CharacterLoadoutRankingResult | null {
  const { team, slot, steps, enemy, formulaConfig } = params
  const member = team.find((m) => m.slot === slot)
  if (!member?.characterId) return null
  const ch = CHARACTER_MAP.get(member.characterId)
  if (!ch) return null

  const baselineSim = simulateTimeline(team, steps, enemy, formulaConfig)
  const baselineDps = Math.max(1, baselineSim.dps)

  // 1. Profession-matching Motives ranking
  const matchingMotives = MOTIVES.filter((m) => m.profession === ch.profession)
  const motiveRaw = matchingMotives.map((m) => {
    const nextTeam = replaceSlot(team, slot, { motiveId: m.id })
    const sim = simulateTimeline(nextTeam, steps, enemy, formulaConfig)
    const refIdx = Math.max(0, Math.min(m.refinements.length - 1, member.motiveRefinement - 1))
    return {
      id: m.id,
      name: m.name,
      iconUrl: m.iconUrl,
      rarity: m.rarity,
      profession: m.profession,
      atkLv80: Math.floor(m.statsLv80.atk),
      dps: sim.dps,
      deltaDps: sim.dps - baselineDps,
      pctOfBaseline: Number(((sim.dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      isCurrent: member.motiveId === m.id,
      desc: m.refinements[refIdx]?.desc ?? m.refinements[0]?.desc ?? '',
    }
  })
  motiveRaw.sort((a, b) => b.dps - a.dps)
  const bestMotiveDps = Math.max(1, motiveRaw[0]?.dps ?? baselineDps)
  const motives: MotiveRankItem[] = motiveRaw.map((x) => ({
    ...x,
    pctOfBest: Number(((x.dps / bestMotiveDps) * 100).toFixed(1)),
  }))

  // 2. All 13 演绎 Suits ranking (4pc)
  const suitRaw = SUITS.map((s) => {
    const nextTeam = replaceSlot(team, slot, { suitId: s.id, suitPieceCount: 4 })
    const statsRes = computeTeamStats(nextTeam, enemy)
    const computed = statsRes.members.get(slot)
    const sim = simulateTimeline(nextTeam, steps, enemy, formulaConfig)
    return {
      id: s.id,
      name: s.name,
      iconUrl: s.iconUrl,
      dps: sim.dps,
      deltaDps: sim.dps - baselineDps,
      pctOfBaseline: Number(((sim.dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      thresholdDesc: computed?.suitThresholdDesc ?? s.threshold?.desc ?? null,
      thresholdMet: Boolean(computed?.suitThresholdMet),
      isCurrent: member.suitId === s.id && member.suitPieceCount === 4,
      effectText: s.effectText,
    }
  })
  suitRaw.sort((a, b) => b.dps - a.dps)
  const bestSuitDps = Math.max(1, suitRaw[0]?.dps ?? baselineDps)
  const suits: SuitRankItem[] = suitRaw.map((x) => ({
    ...x,
    pctOfBest: Number(((x.dps / bestSuitDps) * 100).toFixed(1)),
  }))

  // 3. All 30 启示 Revelations ranking
  const revRaw = REVELATIONS.map((r) => {
    const nextTeam = replaceSlot(team, slot, { revelationId: r.id })
    const sim = simulateTimeline(nextTeam, steps, enemy, formulaConfig)
    return {
      id: r.id,
      name: r.name,
      iconUrl: r.iconUrl,
      mainStatLabel: r.mainStat.label,
      substatLabels: r.substats.map((sub) => sub.label),
      dps: sim.dps,
      deltaDps: sim.dps - baselineDps,
      pctOfBaseline: Number(((sim.dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      isCurrent: member.revelationId === r.id,
      passiveText: r.passiveText,
    }
  })
  revRaw.sort((a, b) => b.dps - a.dps)
  const bestRevDps = Math.max(1, revRaw[0]?.dps ?? baselineDps)
  const revelations: RevelationRankItem[] = revRaw.map((x) => ({
    ...x,
    pctOfBest: Number(((x.dps / bestRevDps) * 100).toFixed(1)),
  }))

  // 4. All 13 Substat rolls (+3 effective rolls marginal gain)
  const subRaw = (Object.keys(SUBSTAT_UNIT_VALUES) as Array<keyof SubstatAllocation>).map((key) => {
    const nextTeam = replaceSlot(team, slot, {
      substats: { ...member.substats, [key]: (member.substats[key] ?? 0) + 3 },
    })
    const sim = simulateTimeline(nextTeam, steps, enemy, formulaConfig)
    const gain = Math.max(0, sim.dps - baselineDps)
    return {
      key,
      label: SUBSTAT_UNIT_VALUES[key].label,
      dpsGain: gain,
      pctGain: Number(((gain / baselineDps) * 100).toFixed(2)),
      normalized: 0,
    }
  })
  const maxSubGain = Math.max(0, ...subRaw.map((x) => x.dpsGain))
  const substats: SubstatRankItem[] = subRaw
    .map((x) => ({
      ...x,
      normalized: maxSubGain > 0 ? Number(((x.dpsGain / maxSubGain) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.dpsGain - a.dpsGain)

  // 5. Combined Best Loadout simulation
  const bestMotiveId = motives[0]?.id ?? member.motiveId
  const bestSuitId = suits[0]?.id ?? member.suitId
  const bestRevId = revelations[0]?.id ?? member.revelationId
  const combinedTeam = replaceSlot(team, slot, {
    motiveId: bestMotiveId,
    suitId: bestSuitId,
    suitPieceCount: 4,
    revelationId: bestRevId,
  })
  const combinedSim = simulateTimeline(combinedTeam, steps, enemy, formulaConfig)
  const combinedDeltaPct = Number((((combinedSim.dps - baselineDps) / baselineDps) * 100).toFixed(1))

  return {
    slot,
    characterId: ch.id,
    characterName: ch.name,
    baselineDps,
    motives,
    suits,
    revelations,
    substats,
    bestLoadout: {
      motiveId: bestMotiveId,
      suitId: bestSuitId,
      revelationId: bestRevId,
      combinedDps: combinedSim.dps,
      combinedDeltaPct,
    },
  }
}

/** Count five-star characters and motives, with separate totals for known character banners. */
export function computeTeamInvestmentCost(team: TeamMemberBuild[]): {
  goldCost: number
  maxConstellation: number
  fiveStarCharCount: number
  fiveStarMotiveCount: number
  limitedGold: number
  standardGold: number
} {
  let goldCost = 0
  let maxConstellation = 0
  let fiveStarCharCount = 0
  let fiveStarMotiveCount = 0
  let limitedGold = 0
  let standardGold = 0
  for (const m of team) {
    if (!m.characterId) continue
    const ch = CHARACTER_MAP.get(m.characterId)
    if (ch) {
      maxConstellation = Math.max(maxConstellation, m.constellation)
      if (ch.rarity >= 5) {
        fiveStarCharCount += 1
        const characterGold = 1 + m.constellation
        goldCost += characterGold
        if (ch.banner === 'limited') limitedGold += characterGold
        if (ch.banner === 'standard') standardGold += characterGold
      }
    }
    if (m.motiveId) {
      const mot = MOTIVE_MAP.get(m.motiveId)
      if (mot && mot.rarity >= 5) {
        fiveStarMotiveCount += 1
        goldCost += Math.max(1, m.motiveRefinement)
      }
    }
  }
  return { goldCost, maxConstellation, fiveStarCharCount, fiveStarMotiveCount, limitedGold, standardGold }
}
