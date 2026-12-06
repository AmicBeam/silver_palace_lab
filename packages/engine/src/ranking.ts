import {
  CHARACTER_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  SUITS,
} from './catalog'
import { equipGear, getEquippedGear, getSuitGearMatchingLoadout, resolveOwnedGear } from './gear'
import { computeTeamStats, getMotiveRefinement } from './stats'
import { replayRotation, teamUsesStunWindow } from './rotationModes'
import { compareRotationResults } from './rotationSearch'
import { getFiniteEnemyHp } from './enemyKill'
import { getFirstStunRecoveryEndTick } from './stun'
import motiveBanners from './data/motiveBanners.json'
import type {
  EnemyDef,
  FormulaConfig,
  OwnedMotiveItem,
  PlayerBoxSnapshot,
  RotationStep,
  RotationSettings,
  TeamMemberBuild,
} from './types'

interface RotationCheck {
  label: string
  detail?: string
}

export type SuitRankingInventory = Pick<PlayerBoxSnapshot, 'mode' | 'availableSuitIds' | 'exactGears'> & {
  enforceUniqueGear: boolean
}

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
  rotationCheck?: RotationCheck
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
  rotationCheck?: RotationCheck
  stockIssue?: string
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
  rotationCheck?: RotationCheck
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
    improved: boolean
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
  suitInventory?: SuitRankingInventory
}): CharacterLoadoutRankingResult | null {
  const { team, slot, steps, enemy, formulaConfig, endTick, rotationSettings, ownedMotives, suitInventory } = params
  const member = team.find((m) => m.slot === slot)
  if (!member?.characterId) return null
  const ch = CHARACTER_MAP.get(member.characterId)
  if (!ch) return null

  const equipped = getEquippedGear(member)
  const requireRecovery = rotationSettings?.mode === 'repeatable' && teamUsesStunWindow(team)
  const requireKill = rotationSettings?.stopAtKill && getFiniteEnemyHp(enemy) !== undefined
  const score = (builds: TeamMemberBuild[]) => {
    const result = replayRotation(builds, steps, enemy, formulaConfig, endTick, rotationSettings)
    const { dps, warnings, enemyKill, rotationBalance } = result
    const recovery = requireRecovery ? getFirstStunRecoveryEndTick(result.snapshots) : 0
    return {
      timeline: { dps, warnings, enemyKill, rotationBalance },
      stunCycleCompleted: requireRecovery ? recovery > 0 && recovery <= result.totalTicks : undefined,
    }
  }
  const check = ({ timeline, stunCycleCompleted }: ReturnType<typeof score>): RotationCheck | undefined => {
    if (timeline.warnings.length) return { label: '动作校验未通过', detail: timeline.warnings[0].message }
    if (timeline.rotationBalance && !timeline.rotationBalance.sustainable) {
      const repeatability = timeline.rotationBalance.repeatability
      const warning = repeatability?.warnings[0]
      return {
        label: '循环自检未通过',
        detail: repeatability && warning ? `第 ${repeatability.rounds} 轮 · ${warning.message}` : undefined,
      }
    }
    if (stunCycleCompleted === false) return { label: '眩晕循环未完成' }
    if (requireKill && timeline.enemyKill?.tick == null) return { label: '未击杀' }
  }
  const baseline = score(team)
  const baselineDps = Math.max(1, baseline.timeline.dps)
  const compare = (a: { score: ReturnType<typeof score> }, b: { score: ReturnType<typeof score> }) =>
    compareRotationResults(a.score, b.score)
  const bestAvailableDps = (rows: { dps: number; rotationCheck?: RotationCheck; stockIssue?: string }[]) =>
    Math.max(baselineDps, ...rows.filter((row) => !row.rotationCheck && !row.stockIssue).map(({ dps }) => dps))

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
    const evaluation = score(nextTeam)
    const { dps } = evaluation.timeline
    return {
      id: m.id,
      name: m.name,
      iconUrl: m.iconUrl,
      rarity: m.rarity,
      profession: m.profession,
      atkLv80: Math.floor(m.statsLv80.atk),
      refinement,
      score: evaluation,
      rotationCheck: check(evaluation),
      dps,
      deltaDps: dps - baselineDps,
      pctOfBaseline: Number(((dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      isCurrent,
      desc: effect?.desc ?? '',
    }
  })
  motiveRaw.sort(compare)
  const bestMotiveDps = bestAvailableDps(motiveRaw)
  const motives: MotiveRankItem[] = motiveRaw.map(({ score: _score, ...x }) => ({
    ...x,
    pctOfBest: Number(((x.dps / bestMotiveDps) * 100).toFixed(1)),
  }))

  // 2. All 13 演绎 Suits ranking (4pc)
  const availableParts = new Map<string, number>()
  if (suitInventory?.mode === 'exact') {
    for (const item of suitInventory.exactGears) {
      const piece = resolveOwnedGear(item)
      if (piece) availableParts.set(piece.id, (availableParts.get(piece.id) ?? 0) + 1)
    }
    if (suitInventory.enforceUniqueGear) {
      for (const other of team) {
        if (other.slot === slot) continue
        for (const { id } of getEquippedGear(other)) availableParts.set(id, (availableParts.get(id) ?? 0) - 1)
      }
    }
  }
  const suitRaw = SUITS.map((s) => {
    const candidate = { ...member }
    const pieces = getSuitGearMatchingLoadout(s.id, equipped)
    equipGear(candidate, pieces)
    const nextTeam = replaceSlot(team, slot, candidate)
    const statsRes = computeTeamStats(nextTeam, enemy)
    const computed = statsRes.members.get(slot)
    const evaluation = score(nextTeam)
    const { dps } = evaluation.timeline
    const isCurrent = member.suitId === s.id && member.suitPieceCount === 4
    let stockIssue: string | undefined
    if (!isCurrent && suitInventory?.mode === 'quick' && !suitInventory.availableSuitIds.includes(s.id)) {
      stockIssue = '仓库未选中此套装'
    } else if (!isCurrent && suitInventory?.mode === 'exact' &&
      (pieces.length !== 4 || pieces.some(({ id }) => (availableParts.get(id) ?? 0) < 1))) {
      stockIssue = '仓库可用件中凑不齐排行所用的装等、品质'
    }
    return {
      id: s.id,
      name: s.name,
      iconUrl: s.iconUrl,
      score: evaluation,
      rotationCheck: check(evaluation),
      stockIssue,
      dps,
      deltaDps: dps - baselineDps,
      pctOfBaseline: Number(((dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      thresholdDesc: computed?.suitThresholdDesc ?? s.threshold?.desc ?? null,
      thresholdMet: Boolean(computed?.suitThresholdMet),
      isCurrent,
      effectText: s.effectText,
    }
  })
  suitRaw.sort(compare)
  const bestSuitDps = bestAvailableDps(suitRaw)
  const suits: SuitRankItem[] = suitRaw.map(({ score: _score, ...x }) => ({
    ...x,
    pctOfBest: Number(((x.dps / bestSuitDps) * 100).toFixed(1)),
  }))

  // 3. All 30 启示 Revelations ranking
  const revRaw = REVELATIONS.map((r) => {
    const nextTeam = replaceSlot(team, slot, { revelationId: r.id })
    const evaluation = score(nextTeam)
    const { dps } = evaluation.timeline
    return {
      id: r.id,
      name: r.name,
      iconUrl: r.iconUrl,
      mainStatLabel: r.mainStat.label,
      substatLabels: r.substats.map((sub) => sub.label),
      score: evaluation,
      rotationCheck: check(evaluation),
      dps,
      deltaDps: dps - baselineDps,
      pctOfBaseline: Number(((dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      isCurrent: member.revelationId === r.id,
      passiveText: r.passiveText,
    }
  })
  revRaw.sort(compare)
  const bestRevDps = bestAvailableDps(revRaw)
  const revelations: RevelationRankItem[] = revRaw.map(({ score: _score, ...x }) => ({
    ...x,
    pctOfBest: Number(((x.dps / bestRevDps) * 100).toFixed(1)),
  }))

  // 4. Combined best loadout simulation
  const current = {
    motiveId: member.motiveId, motiveRefinement: member.motiveRefinement,
    suitId: member.suitId, revelationId: member.revelationId,
  }
  const canRecommend = (candidate: { score: ReturnType<typeof score>; rotationCheck?: RotationCheck }) =>
    !candidate.rotationCheck && candidate.score.timeline.dps >= baseline.timeline.dps &&
    compareRotationResults(candidate.score, baseline) < 0
  const motive = motiveRaw.find(canRecommend)
  const suit = suitRaw.find((candidate) => !candidate.stockIssue && canRecommend(candidate))
  const revelation = revRaw.find(canRecommend)
  const choices = [{ gear: current, score: baseline }]
  if (motive) choices.push({ gear: { ...current, motiveId: motive.id, motiveRefinement: motive.refinement }, score: motive.score })
  if (suit) choices.push({ gear: { ...current, suitId: suit.id }, score: suit.score })
  if (revelation) choices.push({ gear: { ...current, revelationId: revelation.id }, score: revelation.score })
  if (choices.length > 2) {
    const gear = {
      ...current, ...(motive && { motiveId: motive.id, motiveRefinement: motive.refinement }),
      ...(suit && { suitId: suit.id }), ...(revelation && { revelationId: revelation.id }),
    }
    const combined = { ...member, ...gear }
    if (suit) equipGear(combined, getSuitGearMatchingLoadout(suit.id, equipped))
    const evaluation = score(replaceSlot(team, slot, combined))
    if (canRecommend({ score: evaluation, rotationCheck: check(evaluation) })) choices.push({ gear, score: evaluation })
  }
  const [best] = choices.sort(compare)
  const combinedDps = best.score.timeline.dps
  const combinedDeltaPct = Number((((combinedDps - baseline.timeline.dps) / baselineDps) * 100).toFixed(1))

  return {
    slot,
    characterId: ch.id,
    characterName: ch.name,
    baselineDps,
    motives,
    suits,
    revelations,
    bestLoadout: {
      ...best.gear,
      combinedDps,
      combinedDeltaPct,
      improved: best.score !== baseline,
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
