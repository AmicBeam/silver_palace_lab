import {
  CHARACTER_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  REVELATION_MAP,
  SUITS,
  getRevelationDisplayName,
  getStandardRevelation,
} from './catalog'
import { equipGear, getEquippedGear, getSuitGearMatchingLoadout, resolveOwnedGear } from './gear'
import { computeTeamStats, getMotiveRefinement } from './stats'
import { replayRotation, teamUsesStunWindow } from './rotationModes'
import { compareRotationResults } from './rotationSearch'
import { getFiniteEnemyHp } from './enemyKill'
import { getFirstStunRecoveryEndTick } from './stun'
import { withMaxUnlockedTalents } from './talents'
import { resolveOwnedRevelationAtRarity } from './playerBox'
import {
  formatRevelationResearchRank, getRevelationResearchEffects, revelationResearchAlternatives, revelationResearchSignature,
} from './revelationResearch'
import motiveBanners from './data/motiveBanners.json'
import standardGoldWaivers from './data/standardGoldWaivers.json'
import type {
  EnemyDef,
  FormulaConfig,
  OwnedMotiveItem,
  OwnedRevelationItem,
  PlayerBoxSnapshot,
  RotationStep,
  RotationSettings,
  TeamMemberBuild,
} from './types'

interface RotationCheck {
  label: string
  detail?: string
}

export type SuitRankingInventory = Pick<PlayerBoxSnapshot, 'mode' | 'availableSuitIds' | 'exactGears'>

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
  stockIssue?: string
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
  gearIds?: string[]
  gearRefinements?: TeamMemberBuild['gearRefinements']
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
  rarity: number
  studyLevels: TeamMemberBuild['revelationStudyLevels']
  research: TeamMemberBuild['revelationResearch']
  stockIssue?: string
  rotationCheck?: RotationCheck
}

export interface RevelationResearchRankItem {
  id: string
  label: string
  rankLabel: string
  slot: number
  research: NonNullable<TeamMemberBuild['revelationResearch']>
  dps: number
  deltaDps: number
  pctOfBaseline: number
  pctOfBest: number
  isCurrent: boolean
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
  researchNotes: RevelationResearchRankItem[]
  bestLoadout: {
    motiveId: string | null
    motiveRefinement: number
    suitId: string | null
    gearIds?: string[]
    gearRefinements?: TeamMemberBuild['gearRefinements']
    revelationId: string | null
    revelationStudyLevels: TeamMemberBuild['revelationStudyLevels']
    revelationResearch: TeamMemberBuild['revelationResearch']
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
  ownedRevelations?: readonly OwnedRevelationItem[]
  warehouseResearchLevel?: number | null
  suitInventory?: SuitRankingInventory
}): CharacterLoadoutRankingResult | null {
  const { slot, steps, enemy, formulaConfig, endTick, rotationSettings,
    ownedMotives, ownedRevelations, warehouseResearchLevel, suitInventory } = params
  const team = params.team.map(withMaxUnlockedTalents)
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
      stockIssue: ownedMotives && !stockedRefinements.has(m.id) ? '仓库未拥有此动机' : undefined,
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

  // 2. Four-piece outfit ranking
  const availableParts = new Map<string, ReturnType<typeof getEquippedGear>[number]>()
  if (suitInventory?.mode === 'exact') {
    for (const item of suitInventory.exactGears) {
      const piece = resolveOwnedGear(item)
      if (piece && piece.refinement >= (availableParts.get(piece.id)?.refinement ?? 0)) availableParts.set(piece.id, piece)
    }
  }
  const suitRaw = SUITS.map((s) => {
    const candidate = { ...member }
    const isCurrent = member.suitId === s.id && member.suitPieceCount === 4
    const proposed = getSuitGearMatchingLoadout(s.id, equipped)
    const pieces = !isCurrent && suitInventory?.mode === 'exact'
      ? proposed.map((piece) => availableParts.get(piece.id) ?? piece) : proposed
    equipGear(candidate, pieces)
    const nextTeam = replaceSlot(team, slot, candidate)
    const statsRes = computeTeamStats(nextTeam, enemy)
    const computed = statsRes.members.get(slot)
    const evaluation = score(nextTeam)
    const { dps } = evaluation.timeline
    let stockIssue: string | undefined
    if (suitInventory?.mode === 'quick' && !suitInventory.availableSuitIds.includes(s.id)) {
      stockIssue = '仓库未拥有此套装'
    } else if (suitInventory?.mode === 'exact' &&
      (pieces.length !== 4 || pieces.some(({ id }) => !availableParts.has(id)))) {
      stockIssue = '仓库可用件中凑不齐排行所用的装等、品质'
    }
    return {
      id: s.id,
      name: s.name,
      iconUrl: s.iconUrl,
      gearIds: candidate.gearIds,
      gearRefinements: candidate.gearRefinements,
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

  const currentBook = REVELATION_MAP.get(member.revelationId ?? '')
  const currentRarity = currentBook?.rarity ?? 5
  const ownedByRevelation = new Map<string, OwnedRevelationItem[]>()
  for (const item of ownedRevelations ?? []) {
    const copy = resolveOwnedRevelationAtRarity(item, currentRarity, suitInventory?.mode ?? 'exact')
    if (!copy) continue
    const copies = ownedByRevelation.get(copy.revelationId) ?? []
    copies.push(copy)
    ownedByRevelation.set(copy.revelationId, copies)
  }
  const revIds = REVELATIONS.flatMap(({ id }) => {
    const variant = getStandardRevelation(id, currentRarity)
    return variant ? [variant.id] : []
  })
  if (currentBook && !revIds.includes(currentBook.id)) revIds.unshift(currentBook.id)
  const revRaw = [...revIds].flatMap((id) => {
    const r = id ? REVELATION_MAP.get(id) : undefined
    if (!r) return []
    const isEquipped = currentBook?.id === r.id
    const copies = ownedByRevelation.get(r.id) ?? []
    const choices = copies.map(({ studyLevels, research }) => ({
      studyLevels, research: warehouseResearchLevel !== undefined ? member.revelationResearch : research,
    }))
    const current = { studyLevels: member.revelationStudyLevels, research: member.revelationResearch }
    const trials = (isEquipped || !choices.length ? [current, ...choices] : choices).map((spec) => {
      const isCurrent = isEquipped &&
        revelationResearchSignature(spec.research) === revelationResearchSignature(current.research) &&
        (spec.studyLevels[0] ?? 0) === (current.studyLevels[0] ?? 0)
      const evaluation = isCurrent ? baseline : score(replaceSlot(team, slot, {
        revelationId: r.id, revelationStudyLevels: spec.studyLevels,
        revelationResearch: spec.research,
      }))
      return { ...spec, isCurrent, score: evaluation }
    })
    const [best] = trials.sort(compare)
    const evaluation = best.score
    const { dps } = evaluation.timeline
    const stockIssue = ownedRevelations && !copies.length ? '仓库无同星级启示' : undefined
    return [{
      id: r.id,
      name: getRevelationDisplayName(r),
      iconUrl: r.iconUrl,
      mainStatLabel: r.mainStat.label,
      substatLabels: r.substats.map((sub) => sub.label),
      score: evaluation,
      rotationCheck: check(evaluation),
      dps,
      deltaDps: dps - baselineDps,
      pctOfBaseline: Number(((dps / baselineDps) * 100).toFixed(1)),
      pctOfBest: 100,
      isCurrent: best.isCurrent,
      studyLevels: best.studyLevels,
      research: best.research,
      rarity: r.rarity,
      passiveText: r.passiveText,
      stockIssue,
    }]
  })
  revRaw.sort(compare)
  const bestRevDps = bestAvailableDps(revRaw)
  const revelations: RevelationRankItem[] = revRaw.map(({ score: _score, ...x }) => ({
    ...x,
    pctOfBest: Number(((x.dps / bestRevDps) * 100).toFixed(1)),
  }))

  const researchCandidates = currentBook
    ? revelationResearchAlternatives(member.revelationResearch).map((candidate) => {
      const { entry, research, index, isCurrent } = candidate
      const evaluation = isCurrent ? baseline : score(replaceSlot(team, slot, { revelationResearch: research }))
      const [effect] = getRevelationResearchEffects([entry])
      const { dps } = evaluation.timeline
      return {
        id: entry.id,
        label: effect.label,
        level: entry.level,
        rankLabel: formatRevelationResearchRank(entry.level),
        slot: index,
        research,
        score: evaluation,
        dps,
        deltaDps: dps - baselineDps,
        pctOfBaseline: Number(((dps / baselineDps) * 100).toFixed(1)),
        isCurrent,
        rotationCheck: check(evaluation),
      }
    }).sort(compare) : []
  const rankedResearchIds = new Set<string>()
  const researchRaw = researchCandidates.filter(({ id }) => {
    if (rankedResearchIds.has(id)) return false
    rankedResearchIds.add(id)
    return true
  })
  const bestResearchDps = bestAvailableDps(researchRaw)
  const researchNotes: RevelationResearchRankItem[] = researchRaw.map(({ score: _score, level: _level, ...row }) => ({
    ...row, pctOfBest: Number(((row.dps / bestResearchDps) * 100).toFixed(1)),
  }))

  // 4. Combined best loadout simulation
  const current = {
    motiveId: member.motiveId, motiveRefinement: member.motiveRefinement,
    suitId: member.suitId, revelationId: member.revelationId,
    gearIds: member.gearIds, gearRefinements: member.gearRefinements,
    revelationStudyLevels: member.revelationStudyLevels,
    revelationResearch: member.revelationResearch,
  }
  const canRecommend = (candidate: { score: ReturnType<typeof score>; rotationCheck?: RotationCheck; stockIssue?: string }) =>
    !candidate.rotationCheck && !candidate.stockIssue && candidate.score.timeline.dps >= baseline.timeline.dps &&
    compareRotationResults(candidate.score, baseline) < 0
  const motive = motiveRaw.find(canRecommend)
  const suit = suitRaw.find(canRecommend)
  const currentResearch = revelationResearchSignature(member.revelationResearch)
  const revelation = revRaw.filter(({ stockIssue }) => !stockIssue).map((candidate) => {
    if (revelationResearchSignature(candidate.research) === currentResearch) return candidate
    const evaluation = score(replaceSlot(team, slot, {
      revelationId: candidate.id, revelationStudyLevels: candidate.studyLevels, revelationResearch: member.revelationResearch,
    }))
    return { ...candidate, score: evaluation, rotationCheck: check(evaluation) }
  }).sort(compare).find(canRecommend)
  const revelationPatch = revelation && {
    revelationId: revelation.id, revelationStudyLevels: revelation.studyLevels,
  }
  const research = researchCandidates.find((candidate) => !candidate.isCurrent &&
    (warehouseResearchLevel === undefined || (warehouseResearchLevel !== null && candidate.level <= warehouseResearchLevel)) &&
    canRecommend(candidate))
  const choices = [{ gear: current, score: baseline }]
  if (motive) choices.push({ gear: { ...current, motiveId: motive.id, motiveRefinement: motive.refinement }, score: motive.score })
  const suitPatch = suit && {
    suitId: suit.id, gearIds: suit.gearIds, gearRefinements: suit.gearRefinements,
  }
  if (suit && suitPatch) choices.push({ gear: { ...current, ...suitPatch }, score: suit.score })
  if (revelation && revelationPatch) choices.push({ gear: { ...current, ...revelationPatch }, score: revelation.score })
  if (research) choices.push({ gear: { ...current, revelationResearch: research.research }, score: research.score })
  if (choices.length > 2) {
    const gear = {
      ...current, ...(motive && { motiveId: motive.id, motiveRefinement: motive.refinement }),
      ...suitPatch, ...revelationPatch,
      ...(research && { revelationResearch: research.research }),
    }
    const combined = { ...member, ...gear }
    if (suit) combined.suitPieceCount = suit.gearIds?.length ?? 0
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
    researchNotes,
    bestLoadout: {
      ...best.gear,
      combinedDps,
      combinedDeltaPct,
      improved: best.score !== baseline,
    },
  }
}

/** Count copies of five-stars by their own confirmed pool categories. */
export function computeTeamInvestmentCost(team: TeamMemberBuild[]): {
  goldCost: number
  maxConstellation: number
  fiveStarCharCount: number
  fiveStarMotiveCount: number
  limitedGold: number
  standardGold: number
  unclassifiedMotiveCount: number
  unclassifiedMotiveNames: string[]
} {
  let maxConstellation = 0
  let fiveStarCharCount = 0
  let fiveStarMotiveCount = 0
  let limitedGold = 0
  let standardGold = 0
  const waivers = new Set(standardGoldWaivers as readonly string[])
  const unclassifiedMotiveNames: string[] = []
  for (const m of team) {
    if (!m.characterId) continue
    const ch = CHARACTER_MAP.get(m.characterId)
    if (ch) {
      maxConstellation = Math.max(maxConstellation, m.constellation)
      if (ch.rarity >= 5) {
        fiveStarCharCount += 1
        const characterGold = 1 + Math.max(0, Math.trunc(m.constellation || 0))
        if (ch.banner === 'limited') limitedGold += characterGold
        if (ch.banner === 'standard') standardGold += characterGold - Number(waivers.delete(ch.id))
      }
    }
    if (m.motiveId) {
      const mot = MOTIVE_MAP.get(m.motiveId)
      if (mot && mot.rarity >= 5) {
        fiveStarMotiveCount += 1
        const banner = (motiveBanners as Record<string, string>)[mot.id]
        const motiveGold = Math.max(1, Math.trunc(m.motiveRefinement || 0))
        if (banner === 'limited') limitedGold += motiveGold
        else if (banner === 'standard') standardGold += motiveGold - Number(waivers.delete(mot.id))
        else if (banner !== 'excluded') unclassifiedMotiveNames.push(mot.name)
      }
    }
  }
  return { goldCost: limitedGold + standardGold, maxConstellation, fiveStarCharCount, fiveStarMotiveCount,
    limitedGold, standardGold, unclassifiedMotiveCount: unclassifiedMotiveNames.length, unclassifiedMotiveNames }
}
