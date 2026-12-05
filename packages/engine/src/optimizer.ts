import {
  CHARACTERS,
  CHARACTER_MAP,
  ENEMY_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATIONS,
  REVELATION_MAP,
  SUITS,
  SUIT_MAP,
  createEmptySubstats,
  createPresetSubstats,
  getDefaultEnemy,
} from './catalog'
import { evaluateTeamStrategies } from './strategy'
import { searchTeamRotations } from './rotationSearch'
import { simulateTimeline } from './timeline'
import type {
  EnemyDef,
  OptimizerCandidate,
  OptimizerRequest,
  OptimizerResult,
  OptimizerUpgradeHint,
  OwnedCharacterItem,
  PlayerBoxSnapshot,
  SubstatAllocation,
  StrategySimulationResult,
  OwnedSuitGearItem,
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
    quickSubstatTier: 'standard',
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
    exactGears: [],
  }
}

/** Upgrade older v1 cached boxes so all 3-star motives, all revelations, and all suits are owned by default. */
export function ensureDefaultBoxOwnership(box: PlayerBoxSnapshot): PlayerBoxSnapshot {
  if ((box.schemaVersion ?? 1) >= 2) return box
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

    // 3. Pick suit & substats (quick vs exact mode)
    let suitId: string | null = box.mode === 'quick' ? box.availableSuitIds[0] ?? null : null
    let suitPieceCount: 0 | 2 | 4 = suitId ? 4 : 0
    let substats: SubstatAllocation = box.mode === 'quick' ? createPresetSubstats(box.quickSubstatTier) : createEmptySubstats()
    let suitUids: string[] = []

    if (box.mode === 'exact') {
      // Group unused exact gears by suitId, pick suit with >=4 slots available or highest quality
      const avail = box.exactGears.filter((g) => !(enforceUniqueGear && usedGearUids.has(g.uid)))
      const bySuit = new Map<string, typeof avail>()
      for (const g of avail) {
        const list = bySuit.get(g.suitId) ?? []
        list.push(g)
        bySuit.set(g.suitId, list)
      }
      let bestPieces: typeof avail = []
      let bestSuit: string | null = suitId
      for (const [sid, list] of bySuit.entries()) {
        const uniqueBySlot = new Map<string, (typeof avail)[0]>()
        for (const item of list) {
          if (!uniqueBySlot.has(item.slot)) uniqueBySlot.set(item.slot, item)
        }
        const picked = Array.from(uniqueBySlot.values())
        if (picked.length > bestPieces.length) {
          bestPieces = picked
          bestSuit = sid
        }
      }
      if (bestPieces.length >= 2) {
        suitId = bestSuit
        suitPieceCount = bestPieces.length >= 4 ? 4 : 2
        const equipped = bestPieces.slice(0, suitPieceCount)
        suitUids = equipped.map((piece) => piece.uid)
        substats = sumGearSubstats(equipped)
        for (const piece of equipped) {
          usedGearUids.add(piece.uid)
        }
      }
    } else if (box.availableSuitIds.length > 0) {
      // Smart quick suit selection: prefer ATK/crit/dmg suits for DPS, Ult/Amp suits for supports
      const isDps = ch.profession === '英雄' || ch.profession === '凶手'
      const preferred = box.availableSuitIds.find((sid) => {
        const s = SUIT_MAP.get(sid)
        if (!s) return false
        return isDps
          ? Boolean(s.twoPieceBonuses.atkPct || s.twoPieceBonuses.critRate || s.twoPieceBonuses.allDmg)
          : Boolean(s.twoPieceBonuses.ultChargeEff || s.twoPieceBonuses.ampMult)
      })
      suitId = preferred ?? box.availableSuitIds[0]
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
      suitId,
      suitPieceCount,
      revelationId: chosenRev?.revelationId ?? null,
      revelationStudyLevels: chosenRev ? [...chosenRev.studyLevels] as [number, number, number] : [0, 0, 0],
      substats,
      enableTalents: true,
    }
    return { build, motiveUid: chosenMotive?.uid, revelationUid: chosenRev?.uid, suitUids }
  })
}

function sumGearSubstats(pieces: OwnedSuitGearItem[]): SubstatAllocation {
  const substats = createEmptySubstats()
  for (const piece of pieces) {
    for (const [key, value] of Object.entries(piece.substats)) {
      if (typeof value === 'number') substats[key as keyof SubstatAllocation] += value
    }
  }
  return substats
}

/** Replay owned gear swaps on a legal rotation before replanning for the winning loadout. */
function improveGearFromBox(
  initial: AssignedLoadout[], rotation: StrategySimulationResult, enemy: EnemyDef, req: OptimizerRequest,
): AssignedLoadout[] {
  const equipped = [...initial]
  const { box, enforceUniqueGear, formulaConfig } = req
  let bestDamage = rotation.timeline.totalDamage
  for (let index = 0; index < equipped.length; index++) {
    const others = equipped.filter((_, otherIndex) => otherIndex !== index)
    const char = CHARACTER_MAP.get(equipped[index].build.characterId!)!
    const available = (id: string, used: Array<string | undefined>) => !enforceUniqueGear || !used.includes(id)
    const offer = (patch: Partial<TeamMemberBuild>, ownership: Partial<Omit<AssignedLoadout, 'build'>>) => {
      const current = equipped[index]
      const build = { ...current.build, ...patch }
      const team = equipped.map((entry, slot) => slot === index ? build : entry.build)
      const replay = simulateTimeline(team, rotation.steps, enemy, formulaConfig, rotation.timeline.totalTicks)
      if (!replay.warnings.length && replay.totalDamage > bestDamage) {
        equipped[index] = { ...current, ...ownership, build }
        bestDamage = replay.totalDamage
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
      offer({ revelationId: revelation.revelationId, revelationStudyLevels: revelation.studyLevels }, { revelationUid: revelation.uid })
    }
    if (box.mode === 'quick') {
      for (const suitId of box.availableSuitIds) {
        if (suitId === equipped[index].build.suitId || !SUIT_MAP.has(suitId)) continue
        offer({ suitId, suitPieceCount: 4 }, {})
      }
      continue
    }

    const used = others.flatMap((entry) => entry.suitUids)
    const groups = new Map<string, OwnedSuitGearItem[]>()
    for (const piece of box.exactGears) {
      if (!available(piece.uid, used) || !SUIT_MAP.has(piece.suitId)) continue
      const group = groups.get(piece.suitId) ?? []
      group.push(piece)
      groups.set(piece.suitId, group)
    }
    for (const [suitId, pieces] of groups) {
      const slotScore = (piece: OwnedSuitGearItem) => Object.values(piece.substats).reduce((sum, rolls) => sum + rolls, 0)
      const distinct = new Map<string, OwnedSuitGearItem>()
      for (const piece of [...pieces].sort((a, b) => slotScore(b) - slotScore(a))) {
        if (!distinct.has(piece.slot)) distinct.set(piece.slot, piece)
      }
      for (const count of [2, 4] as const) {
        if (distinct.size < count) continue
        for (const selected of combinations([...distinct.values()], count)) {
          offer({ suitId, suitPieceCount: count, substats: sumGearSubstats(selected) }, { suitUids: selected.map((piece) => piece.uid) })
        }
      }
    }
  }
  return equipped
}

function generateUpgradeHints(
  team: TeamMemberBuild[],
  baseDps: number,
  enemyId: string,
  req: OptimizerRequest,
): OptimizerUpgradeHint[] {
  const hints: OptimizerUpgradeHint[] = []
  const enemy = ENEMY_MAP.get(enemyId) ?? getDefaultEnemy()
  if (baseDps <= 0) return hints

  // Hint 1: Upgrading main DPS revelation study to [5,5,5]
  const main = team[0]
  if (main?.revelationId && main.revelationStudyLevels.some((lv) => lv < 5)) {
    const upgraded = team.map((m, i) =>
      i === 0 ? { ...m, revelationStudyLevels: [5, 5, 5] as [number, number, number] } : m,
    )
    const sim = evaluateTeamStrategies(upgraded, enemy, req.formulaConfig, req.targetDurationSec)[0]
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
    const sim = evaluateTeamStrategies(upgraded, enemy, req.formulaConfig, req.targetDurationSec)[0]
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
  const shortlisted: Array<{ equipped: AssignedLoadout[]; estimatedDps: number }> = []

  for (const { sq } of prunedSquads) {
    const equipped = assignBestGearFromBox(sq, req.box, req.enforceUniqueGear)
    const team = equipped.map((entry) => entry.build)
    const sims = evaluateTeamStrategies(team, enemy, req.formulaConfig, req.targetDurationSec)
    evaluatedStrategies += sims.length
    if (sims[0]) {
      shortlisted.push({ equipped, estimatedDps: sims[0].timeline.dps })
    }
  }

  const topK = Math.max(1, Math.min(12, req.topK || 6))
  shortlisted.sort((a, b) => b.estimatedDps - a.estimatedDps)
  const rankedCandidates: Array<{ team: TeamMemberBuild[]; sim: StrategySimulationResult }> = []
  for (const { equipped } of shortlisted.slice(0, topK + 2)) {
    const team = equipped.map((entry) => entry.build)
    const [initial] = searchTeamRotations(team, enemy, req.formulaConfig, req.targetDurationSec, true)
    if (!initial) continue
    evaluatedStrategies++
    const recommended = improveGearFromBox(equipped, initial, enemy, req)
    const recommendedTeam = recommended.map((entry) => entry.build)
    if (recommended.every((entry, index) => entry === equipped[index])) {
      rankedCandidates.push({ team, sim: initial })
      continue
    }
    const [replanned] = searchTeamRotations(recommendedTeam, enemy, req.formulaConfig, req.targetDurationSec, true)
    if (replanned) evaluatedStrategies++
    const replay = simulateTimeline(recommendedTeam, initial.steps, enemy, req.formulaConfig, initial.timeline.totalTicks)
    const best = replanned && replanned.timeline.dps > replay.dps
      ? replanned
      : { ...initial, timeline: replay }
    rankedCandidates.push({ team: recommendedTeam, sim: best })
  }
  rankedCandidates.sort((a, b) => b.sim.timeline.dps - a.sim.timeline.dps)
  const candidates: OptimizerCandidate[] = rankedCandidates.slice(0, topK).map((entry, idx) => ({
    rank: idx + 1,
    team: entry.team,
    strategy: entry.sim.strategy,
    steps: entry.sim.steps,
    timeline: entry.sim.timeline,
    phaseTransitionActive: entry.sim.timeline.phaseTransitionActive,
    gearAssignments: entry.team.map((m) => ({
      slot: m.slot,
      characterName: CHARACTER_MAP.get(m.characterId ?? '')?.name ?? '-',
      motiveName: MOTIVE_MAP.get(m.motiveId ?? '')?.name ?? '无动机',
      suitName: SUIT_MAP.get(m.suitId ?? '')?.name ?? '无套装',
      revelationName: REVELATION_MAP.get(m.revelationId ?? '')?.name ?? '无启示',
    })),
    upgradeHints: idx < 3 ? generateUpgradeHints(entry.team, entry.sim.timeline.dps, enemy.id, req) : [],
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
