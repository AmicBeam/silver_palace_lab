import {
  CATALYSTS,
  CATALYST_MAP,
  CHARACTERS,
  CHARACTER_MAP,
  ENEMY_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  REVELATION_MAP,
  SUITS,
  SUIT_MAP,
  getDefaultEnemy,
} from './catalog'
import { evaluateTeamStrategies } from './strategy'
import { compareRotationResults, searchTeamRotations, STUN_CYCLE_LIMIT_SEC } from './rotationSearch'
import { visualEndTickForBattleDuration } from './timelineTiming'
import { getFirstStunRecoveryEndTick } from './stun'
import { simulateTimeline } from './timeline'
import { equipGear, getStandardSuitGear, resolveOwnedGear } from './gear'
import { optimizeTeamCatalysts } from './catalystOptimizer'
import type {
  EnemyDef,
  FormulaConfig,
  OptimizerCandidate,
  OptimizerRequest,
  OptimizerResult,
  OptimizerUpgradeHint,
  OwnedCharacterItem,
  PlayerBoxSnapshot,
  RotationSearchDuration,
  StrategySimulationResult,
  TeamMemberBuild,
} from './types'

export function createStarterPlayerBox(): PlayerBoxSnapshot {
  const starterCharIds = ['1001', '1004', '1007', '1501', '1502', '1503', '1504', '1505']
  // Default own ALL 3-star motives (共感 5), plus starter 4-star/5-star sample motives
  const all3StarMotives = MOTIVES.filter((m) => m.rarity <= 3).map((m) => ({
    uid: `m_3s_${m.id}`,
    motiveId: m.id,
    refinement: 5,
  }))
  const starterHighRarityMotives = MOTIVES.filter((m) => m.rarity >= 4)
    .slice(0, 6)
    .map((m, idx) => ({
      uid: `m_hi_${idx + 1}_${m.id}`,
      motiveId: m.id,
      refinement: m.rarity === 5 ? 1 : 3,
    }))

  return {
    id: 'box_default',
    name: '默认主号仓库',
    schemaVersion: 2,
    importSource: 'manual',
    mode: 'quick',
    updatedAt: new Date().toISOString(),
    quickGearRarity: 5,
    quickGearLevel: 80,
    characters: starterCharIds.map((id) => ({
      characterId: id,
      level: 80,
      constellation: id === '1001' ? 2 : 0,
      skillLevel: 10,
    })),
    motives: [...all3StarMotives, ...starterHighRarityMotives],
    // Default own ALL Revelations & ALL 演绎 Suits
    revelations: REVELATIONS.map((r) => ({
      uid: `r_all_${r.id}`,
      revelationId: r.id,
      studyLevels: [3, 3, 3] as [number, number, number],
    })),
    availableSuitIds: SUITS.map((s) => s.id),
    availableCatalystIds: CATALYSTS.map(({ id }) => id),
    exactGears: [],
  }
}

/** Upgrade older v1 cached boxes so all 3-star motives, all revelations, and all suits are owned by default. */
export function ensureDefaultBoxOwnership(box: PlayerBoxSnapshot): PlayerBoxSnapshot {
  const catalystIds = Array.isArray(box.availableCatalystIds)
    ? [...new Set(box.availableCatalystIds.filter((id) => CATALYST_MAP.has(id)))]
    : CATALYSTS.map(({ id }) => id)
  box = { ...box, availableCatalystIds: catalystIds }
  if ((box.schemaVersion ?? 1) >= 2) {
    if (box.quickGearRarity != null && box.quickGearLevel != null) return box
    return { ...box, quickGearRarity: box.quickGearRarity ?? 5, quickGearLevel: box.quickGearLevel ?? 80 }
  }
  const existingMotiveIds = new Set(box.motives.map((m) => m.motiveId))
  const missing3Stars = MOTIVES.filter((m) => m.rarity <= 3 && !existingMotiveIds.has(m.id)).map((m) => ({
    uid: `m_3s_${m.id}`,
    motiveId: m.id,
    refinement: 5,
  }))
  const existingRevIds = new Set(box.revelations.map((r) => r.revelationId))
  const missingRevs = REVELATIONS.filter((r) => !existingRevIds.has(r.id)).map((r) => ({
    uid: `r_all_${r.id}`,
    revelationId: r.id,
    studyLevels: [3, 3, 3] as [number, number, number],
  }))
  const suitSet = new Set(box.availableSuitIds)
  for (const s of SUITS) suitSet.add(s.id)
  return {
    ...box,
    schemaVersion: 2,
    quickGearRarity: box.quickGearRarity ?? 5,
    quickGearLevel: box.quickGearLevel ?? 80,
    motives: [...box.motives, ...missing3Stars],
    revelations: [...box.revelations, ...missingRevs],
    availableSuitIds: Array.from(suitSet),
  }
}

function combinations<T>(arr: T[], k: number): T[][] {
  const out: T[][] = []
  const buf: T[] = []
  function dfs(start: number) {
    if (buf.length === k) {
      out.push([...buf])
      return
    }
    for (let i = start; i <= arr.length - (k - buf.length); i++) {
      buf.push(arr[i])
      dfs(i + 1)
      buf.pop()
    }
  }
  if (k <= 0) return [[]]
  if (arr.length < k) return [arr]
  dfs(0)
  return out
}

function scoreTeamHeuristic(chars: OwnedCharacterItem[]): number {
  const defs = chars.map((c) => CHARACTER_MAP.get(c.characterId)).filter(Boolean)
  const elemCount = new Set(defs.map((d) => d!.element)).size
  const profSet = new Set(defs.map((d) => d!.profession))
  let score = 0
  // 3-element Phase Transition (+42.7% final DMG) is massive!
  if (elemCount >= 3) score += 450
  else if (elemCount === 2) score += 120
  // Role balance: at least 1 Hero/Killer DPS + 1 Support/Guard/Witness
  if (profSet.has('英雄') || profSet.has('凶手')) score += 140
  if (profSet.has('救星') || profSet.has('证人') || profSet.has('护卫')) score += 90
  for (const c of chars) {
    const def = CHARACTER_MAP.get(c.characterId)
    score += c.level * 1.5 + c.constellation * 18 + (def?.rarity ?? 4) * 20
  }
  return score
}

interface AssignedLoadout {
  build: TeamMemberBuild
  motiveUid?: string
  revelationUid?: string
  suitUids: string[]
}

function assignBestGearFromBox(
  squad: OwnedCharacterItem[],
  box: PlayerBoxSnapshot,
  enforceUniqueGear: boolean,
): AssignedLoadout[] {
  const usedMotiveUids = new Set<string>()
  const usedRevUids = new Set<string>()
  const usedGearUids = new Set<string>()

  // Sort squad so primary DPS gets first pick of shared gear
  const ordered = [...squad].sort((a, b) => {
    const ca = CHARACTER_MAP.get(a.characterId)
    const cb = CHARACTER_MAP.get(b.characterId)
    const wa = (ca?.profession === '英雄' || ca?.profession === '凶手' ? 100 : 50) + (ca?.rarity ?? 4) * 10
    const wb = (cb?.profession === '英雄' || cb?.profession === '凶手' ? 100 : 50) + (cb?.rarity ?? 4) * 10
    return wb - wa
  })

  return ordered.map((owned, slot) => {
    const ch = CHARACTER_MAP.get(owned.characterId)!

    // 1. Pick best motive matching profession
    const candidateMotives = box.motives
      .filter((om) => {
        if (enforceUniqueGear && usedMotiveUids.has(om.uid)) return false
        const mdef = MOTIVE_MAP.get(om.motiveId)
        return mdef?.profession === ch.profession
      })
      .sort((a, b) => {
        const ma = MOTIVE_MAP.get(a.motiveId)!
        const mb = MOTIVE_MAP.get(b.motiveId)!
        return mb.rarity * 100 + mb.statsLv80.atk + b.refinement * 15 - (ma.rarity * 100 + ma.statsLv80.atk + a.refinement * 15)
      })
    const chosenMotive = candidateMotives[0] ?? null
    if (chosenMotive) usedMotiveUids.add(chosenMotive.uid)

    // 2. Pick best revelation
    const candidateRevs = box.revelations
      .filter((or) => !(enforceUniqueGear && usedRevUids.has(or.uid)))
      .sort((a, b) => {
        const sumA = a.studyLevels[0] + a.studyLevels[1] + a.studyLevels[2]
        const sumB = b.studyLevels[0] + b.studyLevels[1] + b.studyLevels[2]
        const ra = REVELATION_MAP.get(a.revelationId)
        const rb = REVELATION_MAP.get(b.revelationId)
        const atkBonusA = ra?.mainStat.key === 'allDmg' || ra?.mainStat.key === 'atkPct' ? 8 : 0
        const atkBonusB = rb?.mainStat.key === 'allDmg' || rb?.mainStat.key === 'atkPct' ? 8 : 0
        return sumB + atkBonusB - (sumA + atkBonusA)
      })
    const chosenRev = candidateRevs[0] ?? null
    if (chosenRev) usedRevUids.add(chosenRev.uid)

    let chosenSuit: string | null = null
    let ownedPieces: ReturnType<typeof availableExactGear> = []
    if (box.mode === 'exact') {
      const inventory = availableExactGear(box, enforceUniqueGear ? usedGearUids : new Set())
      const fullSuit = exactSuitOptions(inventory).find((pieces) => pieces.length === 4) ?? []
      ownedPieces = bestPiecePerSlot([...fullSuit, ...inventory])
      for (const piece of ownedPieces) usedGearUids.add(piece.uid)
    } else {
      const isDps = ch.profession === '英雄' || ch.profession === '凶手'
      chosenSuit = box.availableSuitIds.find((sid) => {
        const mods = SUIT_MAP.get(sid)?.fourPieceBonuses
        if (!mods) return false
        return isDps ? Boolean(mods.atkPct || mods.critRate || mods.allDmg) : Boolean(mods.ultChargeEff || mods.ampMult)
      }) ?? box.availableSuitIds[0] ?? null
    }

    const build: TeamMemberBuild = {
      slot,
      characterId: owned.characterId,
      level: owned.level,
      constellation: owned.constellation,
      skillLevels: {
        basic: owned.skillLevel,
        skill: owned.skillLevel,
        ultimate: owned.skillLevel,
        chain: owned.skillLevel,
      },
      motiveId: chosenMotive?.motiveId ?? null,
      motiveRefinement: chosenMotive?.refinement ?? 1,
      suitId: null,
      suitPieceCount: 0,
      revelationId: chosenRev?.revelationId ?? null,
      revelationStudyLevels: chosenRev ? [...chosenRev.studyLevels] as [number, number, number] : [0, 0, 0],
      revelationAffixId: chosenRev?.affixId ?? null,
      enableTalents: true,
    }
    equipGear(build, box.mode === 'exact'
      ? ownedPieces.map((entry) => entry.piece)
      : getStandardSuitGear(chosenSuit, 4, box.quickGearRarity ?? 5, box.quickGearLevel ?? 80))
    return { build, motiveUid: chosenMotive?.uid, revelationUid: chosenRev?.uid, suitUids: ownedPieces.map(({ uid }) => uid) }
  })
}

function availableExactGear(box: PlayerBoxSnapshot, used: ReadonlySet<string>) {
  return box.exactGears.flatMap((item) => {
    const piece = resolveOwnedGear(item)
    return piece && !used.has(item.uid) ? [{ uid: item.uid, piece }] : []
  }).sort((a, b) => b.piece.rarity - a.piece.rarity || b.piece.level - a.piece.level)
}

type ExactGear = ReturnType<typeof availableExactGear>[number]

function bestPiecePerSlot(inventory: ExactGear[]): ExactGear[] {
  const slots = new Map<string, ExactGear>()
  for (const entry of inventory) {
    if (!slots.has(entry.piece.slot)) slots.set(entry.piece.slot, entry)
  }
  return [...slots.values()]
}

function exactSuitOptions(inventory: ExactGear[]): ExactGear[][] {
  const suits = new Map<string, ExactGear[]>()
  for (const entry of inventory) {
    const group = suits.get(entry.piece.suitId) ?? []
    group.push(entry)
    suits.set(entry.piece.suitId, group)
  }
  return [...suits.values()].map(bestPiecePerSlot)
}

function clipToStunCycle(
  team: TeamMemberBuild[], sim: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
): StrategySimulationResult {
  const recoveryEnd = getFirstStunRecoveryEndTick(sim.timeline.snapshots)
  const limit = STUN_CYCLE_LIMIT_SEC * 10
  const end = Math.min(recoveryEnd || limit, limit)
  const included = new Set(sim.timeline.events.filter((event) => event.endTick <= end).map((event) => event.stepId))
  const steps = sim.steps.filter((step) => included.has(step.id))
  const timeline = steps.length === sim.steps.length && sim.timeline.totalTicks === end
    ? sim.timeline
    : simulateTimeline(team, steps, enemy, config, visualEndTickForBattleDuration(steps, config, end))
  return {
    ...sim,
    strategy: { ...sim.strategy, targetDurationSec: end / 10 },
    steps,
    timeline,
    stunCycleCompleted: recoveryEnd > 0 && recoveryEnd <= limit,
  }
}

function replayWithLoadout(
  team: TeamMemberBuild[], rotation: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
): StrategySimulationResult {
  const useStunCycle = rotation.stunCycleCompleted !== undefined
  const end = useStunCycle ? 0 : visualEndTickForBattleDuration(rotation.steps, config, rotation.timeline.totalTicks)
  const timeline = simulateTimeline(team, rotation.steps, enemy, config, end)
  const replay = { ...rotation, timeline }
  return useStunCycle ? clipToStunCycle(team, replay, enemy, config) : replay
}

/** Replay owned gear swaps on a legal rotation before replanning for the winning loadout. */
function improveGearFromBox(
  initial: AssignedLoadout[], rotation: StrategySimulationResult, enemy: EnemyDef, req: OptimizerRequest,
): AssignedLoadout[] {
  const equipped = [...initial]
  const { box, enforceUniqueGear, formulaConfig } = req
  let bestReplay = rotation
  for (let index = 0; index < equipped.length; index++) {
    const others = equipped.filter((_, otherIndex) => otherIndex !== index)
    const char = CHARACTER_MAP.get(equipped[index].build.characterId!)!
    const available = (id: string, used: Array<string | undefined>) => !enforceUniqueGear || !used.includes(id)
    const offer = (patch: Partial<TeamMemberBuild>, ownership: Partial<Omit<AssignedLoadout, 'build'>>) => {
      const current = equipped[index]
      const build = { ...current.build, ...patch }
      const team = equipped.map((entry, slot) => slot === index ? build : entry.build)
      const replay = replayWithLoadout(team, rotation, enemy, formulaConfig)
      const improves = rotation.stunCycleCompleted === undefined
        ? replay.timeline.totalDamage > bestReplay.timeline.totalDamage
        : compareRotationResults(replay, bestReplay) < 0
      if (!replay.timeline.warnings.length && improves) {
        equipped[index] = { ...current, ...ownership, build }
        bestReplay = replay
      }
    }

    for (const motive of box.motives) {
      if (motive.uid === equipped[index].motiveUid || MOTIVE_MAP.get(motive.motiveId)?.profession !== char.profession) continue
      if (!available(motive.uid, others.map((entry) => entry.motiveUid))) continue
      offer({ motiveId: motive.motiveId, motiveRefinement: motive.refinement }, { motiveUid: motive.uid })
    }
    for (const revelation of box.revelations) {
      if (revelation.uid === equipped[index].revelationUid || !REVELATION_MAP.has(revelation.revelationId)) continue
      if (!available(revelation.uid, others.map((entry) => entry.revelationUid))) continue
      offer({
        revelationId: revelation.revelationId, revelationStudyLevels: revelation.studyLevels,
        revelationAffixId: revelation.affixId ?? null,
      }, { revelationUid: revelation.uid })
    }
    const offerGear = (pieces: ReturnType<typeof getStandardSuitGear>, suitUids: string[]) => {
      const next = { ...equipped[index].build }
      equipGear(next, pieces)
      offer(next, { suitUids })
    }
    if (box.mode === 'quick') {
      for (const suitId of box.availableSuitIds) {
        if (suitId !== equipped[index].build.suitId) {
          offerGear(getStandardSuitGear(suitId, 4, box.quickGearRarity ?? 5, box.quickGearLevel ?? 80), [])
        }
      }
      continue
    }

    const used = enforceUniqueGear ? new Set(others.flatMap((entry) => entry.suitUids)) : new Set<string>()
    const inventory = availableExactGear(box, used)
    for (const group of exactSuitOptions(inventory)) {
      const selected = bestPiecePerSlot([...group, ...inventory])
      offerGear(selected.map(({ piece }) => piece), selected.map(({ uid }) => uid))
    }
    const byUid = new Map(inventory.map((entry) => [entry.uid, entry]))
    const testedGear = new Set<string>()
    for (const alternative of inventory) {
      if (testedGear.has(alternative.piece.id)) continue
      testedGear.add(alternative.piece.id)
      const retained = equipped[index].suitUids.flatMap((uid) => byUid.get(uid) ?? [])
        .filter(({ piece }) => piece.slot !== alternative.piece.slot)
      const selected = [alternative, ...retained]
      offerGear(selected.map(({ piece }) => piece), selected.map(({ uid }) => uid))
    }
  }
  return equipped
}

function generateUpgradeHints(
  team: TeamMemberBuild[],
  baseline: StrategySimulationResult,
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  duration: RotationSearchDuration,
): OptimizerUpgradeHint[] {
  const hints: OptimizerUpgradeHint[] = []
  const baseDps = baseline.timeline.dps
  if (baseDps <= 0) return hints
  const estimate = (upgraded: TeamMemberBuild[]) => {
    if (duration !== 'stun_cycle') return evaluateTeamStrategies(upgraded, enemy, formulaConfig, duration)[0]
    const replay = replayWithLoadout(upgraded, baseline, enemy, formulaConfig)
    if (!replay.timeline.warnings.length && replay.stunCycleCompleted === baseline.stunCycleCompleted) return replay
  }

  // Hint 1: Upgrading main DPS revelation study to [5,5,5]
  const main = team[0]
  if (main?.revelationId && main.revelationStudyLevels.some((lv) => lv < 5)) {
    const upgraded = team.map((m, i) =>
      i === 0 ? { ...m, revelationStudyLevels: [5, 5, 5] as [number, number, number] } : m,
    )
    const sim = estimate(upgraded)
    if (sim && sim.timeline.dps > baseDps) {
      const gain = ((sim.timeline.dps - baseDps) / baseDps) * 100
      const chName = CHARACTER_MAP.get(main.characterId ?? '')?.name ?? '主C'
      const revName = REVELATION_MAP.get(main.revelationId)?.name ?? '启示'
      hints.push({
        title: `拉满 ${chName}「${revName}」全 5 级研读`,
        detail: `预计队伍 DPS 由 ${baseDps.toLocaleString()} 提升至 ${sim.timeline.dps.toLocaleString()}`,
        estimatedGainPct: Number(gain.toFixed(1)),
      })
    }
  }

  // Hint 2: Upgrading main DPS skill levels +2 (up to 15)
  if (main && main.skillLevels.skill < 15) {
    const nextLv = Math.min(15, main.skillLevels.skill + 2)
    const upgraded = team.map((m, i) =>
      i === 0
        ? { ...m, skillLevels: { basic: nextLv, skill: nextLv, ultimate: nextLv, chain: nextLv } }
        : m,
    )
    const sim = estimate(upgraded)
    if (sim && sim.timeline.dps > baseDps) {
      const gain = ((sim.timeline.dps - baseDps) / baseDps) * 100
      const chName = CHARACTER_MAP.get(main.characterId ?? '')?.name ?? '主C'
      hints.push({
        title: `将 ${chName} 技能等级提升至 Lv.${nextLv}`,
        detail: `预计队伍 DPS 提升至 ${sim.timeline.dps.toLocaleString()}`,
        estimatedGainPct: Number(gain.toFixed(1)),
      })
    }
  }

  return hints.sort((a, b) => b.estimatedGainPct - a.estimatedGainPct)
}

/**
 * Pure frontend JS/TS 3-Stage Pruned Optimal DPS Solver based on Player Box Cache.
 * Designed to run inside a browser Web Worker (or directly in Vitest / Node).
 */
export function optimizeFromPlayerBox(req: OptimizerRequest): OptimizerResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const enemy = ENEMY_MAP.get(req.enemyId) ?? getDefaultEnemy()
  const duration = req.duration ?? req.targetDurationSec ?? 'stun_cycle'
  const useStunCycle = duration === 'stun_cycle'
  const banned = new Set(req.bannedCharacterIds)
  const locked = new Set(req.lockedCharacterIds)

  const pool = req.box.characters.filter(
    (c) => CHARACTER_MAP.has(c.characterId) && !banned.has(c.characterId),
  )
  const lockedItems = pool.filter((c) => locked.has(c.characterId)).slice(0, 4)
  const freeItems = pool.filter((c) => !locked.has(c.characterId))

  const squadSize = Math.min(4, pool.length)
  const needFree = Math.max(0, squadSize - lockedItems.length)

  // Stage 1: Generate & heuristically prune 4-char squads (never include both Female & Male Detective 1001/1002)
  const rawCombos = combinations(freeItems, needFree)
    .map((picked) => [...lockedItems, ...picked])
    .filter((sq) => !(sq.some((c) => c.characterId === '1001') && sq.some((c) => c.characterId === '1002')))
  const prunedSquads = rawCombos
    .map((sq) => ({ sq, hScore: scoreTeamHeuristic(sq) }))
    .sort((a, b) => b.hScore - a.hScore)
    .slice(0, 18)

  // Stage 2 & Stage 3: Unique gear assignment + Strategy simulation ranking
  let evaluatedStrategies = 0
  const shortlisted: Array<{ equipped: AssignedLoadout[]; sim: StrategySimulationResult }> = []

  for (const { sq } of prunedSquads) {
    const equipped = assignBestGearFromBox(sq, req.box, req.enforceUniqueGear)
    const team = equipped.map((entry) => entry.build)
    const sims = evaluateTeamStrategies(team, enemy, req.formulaConfig, useStunCycle ? STUN_CYCLE_LIMIT_SEC : duration)
    evaluatedStrategies += sims.length
    const [sim] = useStunCycle
      ? sims.map((entry) => clipToStunCycle(team, entry, enemy, req.formulaConfig)).sort(compareRotationResults)
      : sims
    if (sim) shortlisted.push({ equipped, sim })
  }

  const topK = Math.max(1, Math.min(12, req.topK || 6))
  const availableCatalystIds = req.box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)
  shortlisted.sort((a, b) => compareRotationResults(a.sim, b.sim))
  const rankedCandidates: Array<{ team: TeamMemberBuild[]; sim: StrategySimulationResult }> = []
  for (const { equipped } of shortlisted.slice(0, topK + 2)) {
    let team = equipped.map((entry) => entry.build)
    const [initial] = searchTeamRotations(team, enemy, req.formulaConfig, duration, true)
    if (!initial) continue
    evaluatedStrategies++
    const recommended = improveGearFromBox(equipped, initial, enemy, req)
    let sim = initial
    if (recommended.some((entry, index) => entry !== equipped[index])) {
      team = recommended.map((entry) => entry.build)
      const [replanned] = searchTeamRotations(team, enemy, req.formulaConfig, duration, true)
      if (replanned) evaluatedStrategies++
      const replay = replayWithLoadout(team, initial, enemy, req.formulaConfig)
      sim = replanned && compareRotationResults(replanned, replay) < 0 ? replanned : replay
    }
    if (availableCatalystIds.length) {
      const { idsByMember } = optimizeTeamCatalysts({
        team, steps: sim.steps, enemy, formulaConfig: req.formulaConfig, availableCatalystIds,
        endTick: visualEndTickForBattleDuration(sim.steps, req.formulaConfig, sim.timeline.totalTicks),
      })
      if (idsByMember.some((ids) => ids.length)) {
        const tuned = team.map((member, i) => ({ ...member, catalystIds: idsByMember[i] }))
        const replay = replayWithLoadout(tuned, sim, enemy, req.formulaConfig)
        const [replanned] = searchTeamRotations(tuned, enemy, req.formulaConfig, duration, true)
        if (replanned) evaluatedStrategies++
        const best = [replay, ...(replanned ? [replanned] : [])]
          .filter((candidate) => !candidate.timeline.warnings.length).sort(compareRotationResults)[0]
        if (best && compareRotationResults(best, sim) < 0) {
          team = tuned
          sim = best
        }
      }
    }
    rankedCandidates.push({ team, sim })
  }
  rankedCandidates.sort((a, b) => compareRotationResults(a.sim, b.sim))
  const candidates: OptimizerCandidate[] = rankedCandidates.slice(0, topK).map((entry, idx) => ({
    rank: idx + 1,
    team: entry.team,
    strategy: entry.sim.strategy,
    steps: entry.sim.steps,
    timeline: entry.sim.timeline,
    stunCycleCompleted: entry.sim.stunCycleCompleted,
    phaseTransitionActive: entry.sim.timeline.phaseTransitionActive,
    gearAssignments: entry.team.map((m) => ({
      slot: m.slot,
      characterName: CHARACTER_MAP.get(m.characterId ?? '')?.name ?? '-',
      motiveName: MOTIVE_MAP.get(m.motiveId ?? '')?.name ?? '无动机',
      suitName: SUIT_MAP.get(m.suitId ?? '')?.name ?? '无套装',
      revelationName: REVELATION_MAP.get(m.revelationId ?? '')?.name ?? '无启示',
    })),
    upgradeHints: idx < 3 ? generateUpgradeHints(entry.team, entry.sim, enemy, req.formulaConfig, duration) : [],
  }))

  const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  return {
    evaluatedTeams: prunedSquads.length,
    evaluatedStrategies,
    elapsedMs,
    candidates,
  }
}

export function getAllCharacterCount(): number {
  return CHARACTERS.length
}
