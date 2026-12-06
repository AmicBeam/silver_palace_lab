import {
  CHARACTER_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  SUITS,
} from './catalog'
import { equipGear, getEquippedGear, getSuitGearMatchingLoadout } from './gear'
import { computeTeamStats, getMotiveRefinement } from './stats'
import { replayRotation } from './rotationModes'
import motiveBanners from './data/motiveBanners.json'
import type {
  EnemyDef,
  FormulaConfig,
  OwnedMotiveItem,
  RotationStep,
  RotationSettings,
  TeamMemberBuild,
} from './types'

export interface MotiveRankItem {
  id: string
  name: string
  iconUrl: string
  rarity: number
  profession: string
  atkLv80: number
  refinement: number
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

export interface CharacterLoadoutRankingResult {
  slot: number
  characterId: string
  characterName: string
  baselineDps: number
  motives: MotiveRankItem[]
  suits: SuitRankItem[]
  revelations: RevelationRankItem[]
  bestLoadout: {
    motiveId: string | null
    motiveRefinement: number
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
 * Evaluates matching motives, four-piece suits and revelations on the current rotation.
 */
export function rankLoadoutForSlot(params: {
  team: TeamMemberBuild[]
  slot: number
  steps: RotationStep[]
  enemy: EnemyDef
  formulaConfig: FormulaConfig
  endTick?: number
  rotationSettings?: RotationSettings
  ownedMotives?: readonly OwnedMotiveItem[]
}): CharacterLoadoutRankingResult | null {
  const { team, slot, steps, enemy, formulaConfig, endTick, rotationSettings, ownedMotives } = params
  const member = team.find((m) => m.slot === slot)
  if (!member?.characterId) return null
  const ch = CHARACTER_MAP.get(member.characterId)
  if (!ch) return null

  const equipped = getEquippedGear(member)
  const replay = (builds: TeamMemberBuild[]) => replayRotation(builds, steps, enemy, formulaConfig, endTick, rotationSettings)
  const baselineSim = replay(team)
  const baselineDps = Math.max(1, baselineSim.dps)

  // 1. Profession-matching Motives ranking
  const stockedRefinements = new Map<string, number>()
  for (const { motiveId, refinement } of ownedMotives ?? []) {
    stockedRefinements.set(motiveId, Math.max(refinement, stockedRefinements.get(motiveId) ?? 0))
  }
  const matchingMotives = MOTIVES.filter((m) => m.profession === ch.profession)
  const motiveRaw = matchingMotives.map((m) => {
    const isCurrent = member.motiveId === m.id
    const ownedRefinement = isCurrent ? undefined : stockedRefinements.get(m.id)
    const effect = getMotiveRefinement(m, ownedRefinement ?? member.motiveRefinement)
    const refinement = effect?.level ?? member.motiveRefinement
    const nextTeam = replaceSlot(team, slot, { motiveId: m.id, motiveRefinement: refinement })
    const sim = replay(nextTeam)
    return {
      id: m.id,
      name: m.name,
      iconUrl: m.iconUrl,
      rarity: m.rarity,
      profession: m.profession,
      atkLv80: Math.floor(m.statsLv80.atk),
      refinement,
      dps: sim.dps,
      deltaDps: sim.dps - baselineDps,
      pctOfBaseline: Number(((sim.dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      isCurrent,
      desc: effect?.desc ?? '',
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
    const candidate = { ...member }
    equipGear(candidate, getSuitGearMatchingLoadout(s.id, equipped))
    const nextTeam = replaceSlot(team, slot, candidate)
    const statsRes = computeTeamStats(nextTeam, enemy)
    const computed = statsRes.members.get(slot)
    const sim = replay(nextTeam)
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
    const sim = replay(nextTeam)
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

  // 4. Combined best loadout simulation
  const bestMotiveId = motives[0]?.id ?? member.motiveId
  const bestMotiveRefinement = motives[0]?.refinement ?? member.motiveRefinement
  const bestSuitId = suits[0]?.id ?? member.suitId
  const bestRevId = revelations[0]?.id ?? member.revelationId
  const combined = {
    ...member,
    motiveId: bestMotiveId,
    motiveRefinement: bestMotiveRefinement,
    revelationId: bestRevId,
  }
  if (bestSuitId) equipGear(combined, getSuitGearMatchingLoadout(bestSuitId, equipped))
  const combinedSim = replay(replaceSlot(team, slot, combined))
  const combinedDeltaPct = Number((((combinedSim.dps - baselineDps) / baselineDps) * 100).toFixed(1))

  return {
    slot,
    characterId: ch.id,
    characterName: ch.name,
    baselineDps,
    motives,
    suits,
    revelations,
    bestLoadout: {
      motiveId: bestMotiveId,
      motiveRefinement: bestMotiveRefinement,
      suitId: bestSuitId,
      revelationId: bestRevId,
      combinedDps: combinedSim.dps,
      combinedDeltaPct,
    },
  }
}

/** Count copies of five-star characters and motives by their confirmed banners. */
export function computeTeamInvestmentCost(team: TeamMemberBuild[]): {
  goldCost: number
  maxConstellation: number
  fiveStarCharCount: number
  fiveStarMotiveCount: number
  limitedGold: number
  standardGold: number
  unclassifiedMotiveCount: number
} {
  let maxConstellation = 0
  let fiveStarCharCount = 0
  let fiveStarMotiveCount = 0
  let limitedGold = 0
  let standardGold = 0
  let unclassifiedMotiveCount = 0
  for (const m of team) {
    if (!m.characterId) continue
    const ch = CHARACTER_MAP.get(m.characterId)
    if (ch) {
      maxConstellation = Math.max(maxConstellation, m.constellation)
      if (ch.rarity >= 5) {
        fiveStarCharCount += 1
        const characterGold = 1 + Math.max(0, Math.trunc(m.constellation || 0))
        if (ch.banner === 'limited') limitedGold += characterGold
        if (ch.banner === 'standard') standardGold += characterGold
      }
    }
    if (m.motiveId) {
      const mot = MOTIVE_MAP.get(m.motiveId)
      if (mot && mot.rarity >= 5) {
        fiveStarMotiveCount += 1
        const banner = (motiveBanners as Record<string, string>)[mot.id]
        const motiveGold = Math.max(1, Math.trunc(m.motiveRefinement || 0))
        if (banner === 'limited') limitedGold += motiveGold
        else if (banner === 'standard') standardGold += motiveGold
        else if (banner !== 'excluded') unclassifiedMotiveCount++
      }
    }
  }
  return { goldCost: limitedGold + standardGold, maxConstellation, fiveStarCharCount, fiveStarMotiveCount,
    limitedGold, standardGold, unclassifiedMotiveCount }
}
