import {
  ACTION_MAP,
  CATALYSTS,
  CATALYST_MAP,
  CHARACTERS,
  CHARACTER_MAP,
  ENEMY_MAP,
  MOTIVES,
  MOTIVE_MAP,
  REVELATION_AFFIX_MAP,
  REVELATIONS,
  REVELATION_MAP,
  SUITS,
  SUIT_MAP,
  getDefaultEnemy,
} from './catalog'
import { evaluateTeamStrategies } from './strategy'
import { compareRotationResults, compareUltimateInsertions, searchTeamRotations, STUN_CYCLE_LIMIT_SEC } from './rotationSearch'
import { configForRotation, replenishRotation, replayRotation, resourceShortfall, rotationSettingsForObjective } from './rotationModes'
import { clipTimelineToEnemyKill, getFiniteEnemyHp } from './enemyKill'
import { visualEndTickForBattleDuration } from './timelineTiming'
import { getFirstStunRecoveryEndTick } from './stun'
import { simulateTimeline } from './timeline'
import { equipGear, getStandardSuitGear, resolveOwnedGear } from './gear'
import { optimizeTeamCatalysts } from './catalystOptimizer'
import { computeTeamStats } from './stats'
import { prepareMotiveChargeBonuses } from './ultimate'
import type {
  EnemyDef,
  FormulaConfig,
  OptimizerCandidate,
  OptimizerIdleReplacement,
  OptimizerRequest,
  OptimizerResult,
  OptimizerUpgradeHint,
  OwnedCharacterItem,
  PlayerBoxSnapshot,
  RotationSearchDuration,
  StrategySimulationResult,
  TeamMemberBuild,
} from './types'

export function getBoxCharacterLevelLimit(value?: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(1, Math.min(80, Math.trunc(value))) : 60
}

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
    maxCharacterLevel: getBoxCharacterLevelLimit(),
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
  box = { ...box, availableCatalystIds: catalystIds, maxCharacterLevel: getBoxCharacterLevelLimit(box.maxCharacterLevel) }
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
  if (rotation.rotationSettings && (rotation.rotationSettings.mode !== 'single' || rotation.rotationSettings.stopAtKill)) {
    const end = visualEndTickForBattleDuration(rotation.steps, config, rotation.timeline.totalTicks)
    const timeline = replayRotation(team, rotation.steps, enemy, config, end, rotation.rotationSettings)
    const included = new Set(timeline.events.map(({ stepId }) => stepId))
    const recovery = rotation.stunCycleCompleted === undefined ? 0 : getFirstStunRecoveryEndTick(timeline.snapshots)
    return { ...rotation, timeline, steps: timeline.enemyKill?.tick != null
      ? rotation.steps.filter(({ id }) => included.has(id)) : rotation.steps,
      strategy: { ...rotation.strategy, targetDurationSec: timeline.totalSeconds },
      stunCycleCompleted: rotation.stunCycleCompleted === undefined ? undefined : recovery > 0 && recovery <= timeline.totalTicks }
  }
  const useStunCycle = rotation.stunCycleCompleted !== undefined
  const end = useStunCycle ? 0 : visualEndTickForBattleDuration(rotation.steps, config, rotation.timeline.totalTicks)
  const timeline = simulateTimeline(team, rotation.steps, enemy, config, end)
  const replay = { ...rotation, timeline }
  return useStunCycle ? clipToStunCycle(team, replay, enemy, config) : replay
}

type OfferLoadout = (patch: Partial<TeamMemberBuild>, ownership: Partial<Omit<AssignedLoadout, 'build'>>) => void

function visitOwnedMotiveAlternatives(
  equipped: AssignedLoadout[], index: number, box: PlayerBoxSnapshot, enforceUniqueGear: boolean,
  offer: OfferLoadout,
) {
  const { build, motiveUid } = equipped[index]
  const profession = CHARACTER_MAP.get(build.characterId ?? '')?.profession
  const reserved = new Set(equipped.filter((_, otherIndex) => otherIndex !== index).map((entry) => entry.motiveUid))
  for (const motive of box.motives) {
    if (motive.uid === motiveUid || MOTIVE_MAP.get(motive.motiveId)?.profession !== profession) continue
    if (enforceUniqueGear && reserved.has(motive.uid)) continue
    offer({ motiveId: motive.motiveId, motiveRefinement: motive.refinement }, { motiveUid: motive.uid })
  }
}

function visitOwnedGearAlternatives(
  equipped: AssignedLoadout[], index: number, box: PlayerBoxSnapshot, enforceUniqueGear: boolean,
  offer: OfferLoadout,
) {
  visitOwnedMotiveAlternatives(equipped, index, box, enforceUniqueGear, offer)
  const others = equipped.filter((_, otherIndex) => otherIndex !== index)
  const reservedRevelations = new Set(others.map((entry) => entry.revelationUid))
  for (const revelation of box.revelations) {
    if (revelation.uid === equipped[index].revelationUid || !REVELATION_MAP.has(revelation.revelationId)) continue
    if (enforceUniqueGear && reservedRevelations.has(revelation.uid)) continue
    offer({
      revelationId: revelation.revelationId, revelationStudyLevels: revelation.studyLevels,
      revelationAffixId: revelation.affixId ?? null,
    }, { revelationUid: revelation.uid })
  }
  const offerGear = (pieces: ReturnType<typeof getStandardSuitGear>, suitUids: string[]) => {
    const current = equipped[index].build
    if (pieces.length === current.gearIds?.length && pieces.every(({ id }) => current.gearIds?.includes(id))) return
    const next = { ...current }
    equipGear(next, pieces)
    offer(next, { suitUids })
  }
  if (box.mode === 'quick') {
    for (const suitId of box.availableSuitIds) {
      if (suitId !== equipped[index].build.suitId) {
        offerGear(getStandardSuitGear(suitId, 4, box.quickGearRarity ?? 5, box.quickGearLevel ?? 80), [])
      }
    }
    return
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

function improveGearFromBox(
  initial: AssignedLoadout[], rotation: StrategySimulationResult, enemy: EnemyDef, req: OptimizerRequest,
  untilStable = false,
): RankedSquad {
  const equipped = [...initial]
  const { box, enforceUniqueGear, formulaConfig } = req
  let bestReplay = rotation
  let beforePass: StrategySimulationResult
  do {
    beforePass = bestReplay
    for (let index = 0; index < equipped.length; index++) {
      visitOwnedGearAlternatives(equipped, index, box, enforceUniqueGear, (patch, ownership) => {
        const current = equipped[index]
        const build = { ...current.build, ...patch }
        const team = equipped.map((entry, slot) => slot === index ? build : entry.build)
        const replay = replayWithLoadout(team, rotation, enemy, formulaConfig)
        const improves = rotation.stunCycleCompleted === undefined && !rotation.timeline.rotationBalance && !rotation.timeline.enemyKill
          ? replay.timeline.totalDamage > bestReplay.timeline.totalDamage
          : compareRotationResults(replay, bestReplay) < 0
        if (!replay.timeline.warnings.length && improves) {
          equipped[index] = { ...current, ...ownership, build }
          bestReplay = replay
        }
      })
    }
    // A teammate's new gear can change threshold buffs and the value of earlier swaps.
  } while (untilStable && bestReplay !== beforePass)
  return { equipped, team: equipped.map(({ build }) => build), sim: bestReplay }
}

function chargeProfile(team: TeamMemberBuild[]) {
  const { members } = computeTeamStats(team)
  const bonuses = prepareMotiveChargeBonuses(team)
  return new Map(team.map(({ slot }) => {
    const base = members.get(slot)?.stats.ultChargeEff ?? 0
    const opening = bonuses.at(slot, 0)
    bonuses.onSkill(slot, 0)
    return [slot, [base, base + opening, base + bonuses.at(slot, 0)]] as const
  }))
}

function improveUltimateUsageFromBox(
  initial: RankedSquad, enemy: EnemyDef, config: FormulaConfig, box: PlayerBoxSnapshot, enforceUniqueGear: boolean,
): RankedSquad {
  let { team, sim } = initial
  let equipped = initial.equipped.map((entry, index) => ({ ...entry, build: team[index] }))
  for (let pass = 0; pass < team.length; pass++) {
    const { best: inserted, energyLimited } = compareUltimateInsertions(team, sim, enemy, config)
    let best = inserted
    let bestEquipment = equipped
    if (energyLimited.size) {
      const currentCharge = chargeProfile(team)
      for (const [index, current] of equipped.entries()) {
        visitOwnedGearAlternatives(equipped, index, box, enforceUniqueGear, (patch, ownership) => {
          const proposed = [...equipped]
          proposed[index] = { ...current, ...ownership, build: { ...current.build, ...patch } }
          const proposedTeam = proposed.map(({ build }) => build)
          const charge = chargeProfile(proposedTeam)
          const trials = new Set<StrategySimulationResult>()
          for (const [slot, candidates] of energyLimited) {
            if (charge.get(slot)?.some((rate, i) => rate > (currentCharge.get(slot)?.[i] ?? 0))) {
              for (const candidate of candidates) trials.add(candidate)
            }
          }
          for (const candidate of trials) {
            const replay = replayWithLoadout(proposedTeam, candidate, enemy, config)
            if (!replay.timeline.warnings.length && compareRotationResults(replay, best) < 0) {
              best = replay
              bestEquipment = proposed
            }
          }
        })
      }
    }
    if (best === sim) break
    sim = best
    equipped = bestEquipment
    team = equipped.map(({ build }) => build)
  }
  return { sim, team, equipped }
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
    if (typeof duration === 'number' && !baseline.timeline.rotationBalance) {
      return evaluateTeamStrategies(upgraded, enemy, formulaConfig, duration)[0]
    }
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

type RankedSquad = { team: TeamMemberBuild[]; sim: StrategySimulationResult; equipped: AssignedLoadout[] }

function characterKey(id: string): string {
  return id === '1002' ? '1001' : id
}

function harmonicMean(a: number, b: number): number {
  return a > 0 && b > 0 ? 2 / (1 / a + 1 / b) : 0
}

function remainingInventory(box: PlayerBoxSnapshot, squad: Pick<RankedSquad, 'team' | 'equipped'>): PlayerBoxSnapshot {
  const motives = new Set(squad.equipped.map(({ motiveUid }) => motiveUid))
  const revelations = new Set(squad.equipped.map(({ revelationUid }) => revelationUid))
  const pieces = new Set(squad.equipped.flatMap(({ suitUids }) => suitUids))
  const catalysts = new Set(squad.team.flatMap(({ catalystIds }) => catalystIds ?? []))
  return {
    ...box,
    motives: box.motives.filter(({ uid }) => !motives.has(uid)),
    revelations: box.revelations.filter(({ uid }) => !revelations.has(uid)),
    exactGears: box.exactGears.filter(({ uid }) => !pieces.has(uid)),
    availableCatalystIds: (box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)).filter((id) => !catalysts.has(id)),
  }
}

function hasInventoryConflict(a: RankedSquad, b: RankedSquad): boolean {
  const used = new Set(a.equipped.flatMap(({ motiveUid, revelationUid, suitUids }, index) => [
    motiveUid ? `m:${motiveUid}` : '',
    revelationUid ? `r:${revelationUid}` : '',
    ...suitUids.map((id) => `g:${id}`),
    ...(a.team[index].catalystIds ?? []).map((id) => `c:${id}`),
  ]).filter(Boolean))
  return b.equipped.some(({ motiveUid, revelationUid, suitUids }, index) =>
    used.has(`m:${motiveUid}`) || used.has(`r:${revelationUid}`) || suitUids.some((id) => used.has(`g:${id}`)) ||
    (b.team[index].catalystIds ?? []).some((id) => used.has(`c:${id}`)))
}

export function optimizeFromPlayerBox(req: OptimizerRequest): OptimizerResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const elapsed = () => Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  const enemy = ENEMY_MAP.get(req.enemyId) ?? getDefaultEnemy()
  const requestedDuration = req.duration ?? req.targetDurationSec ?? 'repeatable'
  const killHp = requestedDuration === 'kill' ? getFiniteEnemyHp(enemy) : undefined
  const duration = requestedDuration === 'kill' && killHp === undefined ? 'repeatable' : requestedDuration
  const settings = duration === 'repeatable' || duration === 'kill'
    ? rotationSettingsForObjective(duration) : req.rotationSettings
  const searchConfig = configForRotation(req.formulaConfig, settings)
  const useStunCycle = duration === 'stun_cycle'
  const banned = new Set(req.bannedCharacterIds)
  const locked = new Set(req.lockedCharacterIds)
  const lockedKeys = new Set(req.lockedCharacterIds.map(characterKey))
  const topK = Math.max(1, Math.min(12, req.topK || 6))
  const levelLimit = getBoxCharacterLevelLimit(req.box.maxCharacterLevel)
  const pool = req.box.characters
    .filter((c) => CHARACTER_MAP.has(c.characterId) && !banned.has(c.characterId))
    .map((c) => ({ ...c, level: Math.min(c.level, levelLimit) }))
  const validTeam = (sq: OwnedCharacterItem[]) =>
    !(sq.some((c) => c.characterId === '1001') && sq.some((c) => c.characterId === '1002'))
  let evaluatedStrategies = 0

  function preview(sq: OwnedCharacterItem[], box = req.box) {
    const equipped = assignBestGearFromBox(sq, box, req.enforceUniqueGear)
    const team = equipped.map((entry) => entry.build)
    if (duration === 'repeatable') {
      const sims = searchTeamRotations(team, enemy, searchConfig, duration, true, req.rotationPolicy, { screenOnly: true })
      evaluatedStrategies += sims.length
      return { equipped, sim: sims[0] }
    }
    const sims = evaluateTeamStrategies(team, enemy, searchConfig, typeof duration === 'number' ? duration : STUN_CYCLE_LIMIT_SEC)
    evaluatedStrategies += sims.length
    const [sim] = useStunCycle
      ? sims.map((entry) => clipToStunCycle(team, entry, enemy, searchConfig)).sort(compareRotationResults)
      : killHp !== undefined ? sims.map((entry) => ({ ...entry, timeline: clipTimelineToEnemyKill(entry.timeline, killHp) }))
        .sort(compareRotationResults) : sims
    return { equipped, sim }
  }

  function refine(equipped: AssignedLoadout[], box = req.box): RankedSquad | undefined {
    const replan = (builds: TeamMemberBuild[], extraChainSlot?: number, screenOnly = false) => {
      const search = (conserveUltimate = false) =>
        searchTeamRotations(builds, enemy, searchConfig, duration, true, req.rotationPolicy, { extraChainSlot, conserveUltimate, screenOnly })[0]
      const initial = search()
      if (!initial || !settings || settings.mode === 'single' || duration === 'repeatable') return initial
      const finish = (result: StrategySimulationResult) => {
        const end = visualEndTickForBattleDuration(result.steps, searchConfig, result.timeline.totalTicks)
        const replay = settings.mode === 'cycle' && typeof duration === 'number'
          ? { steps: result.steps, timeline: replayRotation(builds, result.steps, enemy, req.formulaConfig, end, settings) }
          : replenishRotation(builds, result.steps, enemy, req.formulaConfig, end, settings)
        return { ...result, ...replay, rotationSettings: settings, strategy: {
          ...result.strategy, targetDurationSec: replay.timeline.totalSeconds,
        } }
      }
      const best = finish(initial)
      if (extraChainSlot !== undefined || !best.timeline.rotationBalance?.resources.some((item) =>
        item.resource === 'ultimate' && resourceShortfall(item) > 0)) return best
      const resourceSaving = search(true)
      if (!resourceSaving) return best
      const alternative = finish(resourceSaving)
      return compareRotationResults(alternative, best) < 0 ? alternative : best
    }
    let team = equipped.map((entry) => entry.build)
    const initial = replan(team)
    if (!initial) return
    evaluatedStrategies++
    const recommendation = improveGearFromBox(equipped, initial, enemy, { ...req, box })
    let sim = initial
    const hasClosedRound = (rotation: StrategySimulationResult) =>
      duration === 'repeatable' && rotation.timeline.rotationBalance?.sustainable && rotation.stunCycleCompleted !== false
    if (recommendation.sim !== initial) {
      team = recommendation.team
      const replay = recommendation.sim
      const replanned = replan(team, undefined, hasClosedRound(replay))
      if (replanned) evaluatedStrategies++
      sim = replanned && compareRotationResults(replanned, replay) < 0 ? replanned : replay
    }
    const availableCatalystIds = box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)
    if (availableCatalystIds.length && sim.steps.some(({ actionId }) => ACTION_MAP.get(actionId)?.skillType === 'ChainSkill')) {
      const { idsByMember } = optimizeTeamCatalysts({
        team, steps: sim.steps, enemy, formulaConfig: searchConfig, availableCatalystIds, rotationSettings: settings,
        endTick: visualEndTickForBattleDuration(sim.steps, searchConfig, sim.timeline.totalTicks),
      })
      if (idsByMember.some((ids) => ids.length)) {
        const tuned = team.map((member, i) => ({ ...member, catalystIds: idsByMember[i] }))
        const replay = replayWithLoadout(tuned, sim, enemy, req.formulaConfig)
        const replanned = replan(tuned, undefined, hasClosedRound(replay))
        if (replanned) evaluatedStrategies++
        const best = [replay, ...(replanned ? [replanned] : [])]
          .filter((candidate) => !candidate.timeline.warnings.length).sort(compareRotationResults)[0]
        if (best && compareRotationResults(best, sim) < 0) {
          team = tuned
          sim = best
        }
      }
    }
    if (availableCatalystIds.length && team.length > 1) {
      const usedSlots = new Set(sim.steps.filter(({ actionId }) => ACTION_MAP.get(actionId)?.skillType === 'ChainSkill')
        .map(({ slot }) => slot))
      const extraTrials = team.filter(({ slot }) => !usedSlots.has(slot)).flatMap(({ slot }) => {
        const candidate = replan(team, slot)
        if (candidate) evaluatedStrategies++
        return candidate ? [{ slot, candidate }] : []
      }).sort((a, b) => compareRotationResults(a.candidate, b.candidate)).slice(0, 2)
      for (const { slot, candidate } of extraTrials) {
        const { idsByMember } = optimizeTeamCatalysts({
          team, steps: candidate.steps, enemy, formulaConfig: searchConfig, availableCatalystIds, rotationSettings: settings,
          requiredUserSlot: slot,
          endTick: visualEndTickForBattleDuration(candidate.steps, searchConfig, candidate.timeline.totalTicks),
        })
        const extraUserIndex = team.findIndex((member) => member.slot === slot)
        if (!idsByMember[extraUserIndex]?.length) continue
        const tuned = team.map((member, i) => ({ ...member, catalystIds: idsByMember[i] }))
        const replay = replayWithLoadout(tuned, candidate, enemy, req.formulaConfig)
        if (!replay.timeline.warnings.length && replay.timeline.events.some((event) =>
          event.slot === slot && event.skillType === 'ChainSkill') && compareRotationResults(replay, sim) < 0) {
          team = tuned
          sim = replay
        }
      }
    }
    const finalAxis = improveUltimateUsageFromBox({
      team, sim, equipped: recommendation.equipped,
    }, enemy, req.formulaConfig, box, req.enforceUniqueGear)
    return improveGearFromBox(finalAxis.equipped, finalAxis.sim, enemy, { ...req, box }, true)
  }

  function idleReplacements(entry: RankedSquad, other?: RankedSquad): OptimizerIdleReplacement[] {
    const { team, sim, equipped } = entry
    if (!sim.steps.length || sim.timeline.warnings.length) return []
    const activeSlots = new Set(sim.steps.map(({ slot }) => slot))
    const occupied = new Set([...team, ...(other?.team ?? [])].map(({ characterId }) => characterKey(characterId ?? '')))
    const substitutes = pool.filter(({ characterId }) => !occupied.has(characterKey(characterId)))
    if (!substitutes.length) return []
    const inventory = req.enforceUniqueGear && other ? remainingInventory(req.box, other) : req.box
    return team.flatMap((idle): OptimizerIdleReplacement[] => {
      const { slot, characterId } = idle
      if (activeSlots.has(slot) || !characterId || lockedKeys.has(characterKey(characterId))) return []
      const available = req.enforceUniqueGear ? remainingInventory(inventory, {
        team: team.filter((member) => member.slot !== slot),
        equipped: equipped.filter(({ build }) => build.slot !== slot),
      }) : inventory
      return substitutes.flatMap((owned): OptimizerIdleReplacement[] => {
        const [{ build }] = assignBestGearFromBox([owned], available, req.enforceUniqueGear)
        const profession = CHARACTER_MAP.get(owned.characterId)?.profession
        const canKeepMotive = MOTIVE_MAP.get(idle.motiveId ?? '')?.profession === profession
        const affixOwner = REVELATION_AFFIX_MAP.get(idle.revelationAffixId ?? '')?.characterId
        const [best] = [
          { ...build, slot, catalystIds: [] },
          {
            ...idle, characterId: build.characterId, level: build.level, constellation: build.constellation,
            skillLevels: build.skillLevels, motiveId: canKeepMotive ? idle.motiveId : build.motiveId,
            motiveRefinement: canKeepMotive ? idle.motiveRefinement : build.motiveRefinement,
            revelationAffixId: !affixOwner || affixOwner === owned.characterId ? idle.revelationAffixId : null,
            catalystIds: [],
          },
        ].map((member) => ({
          member,
          replay: replayWithLoadout(team.map((current) => current.slot === slot ? member : current), sim, enemy, req.formulaConfig),
        })).sort((a, b) => compareRotationResults(a.replay, b.replay))
        const { member, replay } = best
        const { timeline } = replay
        if (timeline.warnings.length ||
            (sim.timeline.rotationBalance?.sustainable && !timeline.rotationBalance?.sustainable) ||
            (sim.timeline.enemyKill?.tick != null && timeline.enemyKill?.tick == null)) return []
        return [{
          member, dps: timeline.dps, totalTicks: timeline.totalTicks,
          phaseTransitionActive: timeline.phaseTransitionActive, sustainable: timeline.rotationBalance?.sustainable,
          ...(replay.steps !== sim.steps && { steps: replay.steps }),
        }]
      }).sort((a, b) => b.dps - a.dps)
    })
  }

  function toCandidate(entry: RankedSquad, rank: number, includeHints: boolean, other?: RankedSquad): OptimizerCandidate {
    return {
      rank,
      team: entry.team,
      strategy: entry.sim.strategy,
      steps: entry.sim.steps,
      timeline: entry.sim.timeline,
      rotationSettings: entry.sim.rotationSettings,
      stunCycleCompleted: entry.sim.stunCycleCompleted,
      phaseTransitionActive: entry.sim.timeline.phaseTransitionActive,
      gearAssignments: entry.team.map((m) => ({
        slot: m.slot,
        characterName: CHARACTER_MAP.get(m.characterId ?? '')?.name ?? '-',
        motiveName: MOTIVE_MAP.get(m.motiveId ?? '')?.name ?? '无动机',
        suitName: SUIT_MAP.get(m.suitId ?? '')?.name ?? '无套装',
        revelationName: REVELATION_MAP.get(m.revelationId ?? '')?.name ?? '无启示',
      })),
      upgradeHints: includeHints ? generateUpgradeHints(entry.team, entry.sim, enemy, req.formulaConfig, duration) : [],
      idleReplacements: idleReplacements(entry, other),
    }
  }

  if (req.twoTeams) {
    const characters = [...new Map(pool.map((member) => [characterKey(member.characterId), member])).values()]
    const unavailable = [...locked].some((id) => !characters.some((member) => characterKey(member.characterId) === characterKey(id)))
    if (characters.length < 8 || unavailable || locked.size > 8) {
      return { candidates: [], pairs: [], evaluatedTeams: 0, evaluatedStrategies, elapsedMs: elapsed(),
        message: '双队寻优需要至少 8 名不同的可用角色，并包含所有必带角色。' }
    }
    const bitByCharacter = new Map(characters.map(({ characterId }, i) => [characterKey(characterId), 1 << i]))
    const lockedMask = [...locked].reduce((mask, id) => mask | bitByCharacter.get(characterKey(id))!, 0)
    const groups = combinations(characters, 4).map((squad) => ({
      squad, mask: squad.reduce((mask, { characterId }) => mask | bitByCharacter.get(characterKey(characterId))!, 0),
      score: scoreTeamHeuristic(squad),
    }))
    const possible: Array<{ first: number; second: number; score: number }> = []
    for (const [first, a] of groups.entries()) {
      for (let second = first + 1; second < groups.length; second++) {
        const b = groups[second]
        if ((a.mask & b.mask) || ((a.mask | b.mask) & lockedMask) !== lockedMask) continue
        possible.push({ first, second, score: harmonicMean(a.score, b.score) })
      }
    }

    // Score pairings together before spending full rotation searches on the finalists.
    const previews = new Map<number, ReturnType<typeof preview>>()
    const pairLimit = characters.length === 8 ? possible.length : Math.max(18, topK * 3)
    const paired = possible.sort((a, b) => b.score - a.score).slice(0, pairLimit).flatMap(({ first, second }) => {
      for (const index of [first, second]) {
        if (!previews.has(index)) previews.set(index, preview(groups[index].squad))
      }
      const a = previews.get(first)?.sim
      const b = previews.get(second)?.sim
      return a && b ? [{ first, second, score: harmonicMean(a.timeline.dps, b.timeline.dps) }] : []
    })
    const refined = new Map<number, RankedSquad | undefined>()
    function independent(index: number) {
      if (!refined.has(index)) refined.set(index, refine(previews.get(index)!.equipped))
      return refined.get(index)
    }
    const finalists: Array<{ harmonicDps: number; teams: [RankedSquad, RankedSquad] }> = []
    const pairedBalance = (entry: typeof finalists[number]) =>
      entry.teams.filter(({ sim }) => sim.timeline.rotationBalance?.sustainable && sim.stunCycleCompleted !== false).length
    const comparePairs = (a: typeof finalists[number], b: typeof finalists[number]) =>
      pairedBalance(b) - pairedBalance(a) || b.harmonicDps - a.harmonicDps
    for (const { first, second } of paired.sort((a, b) => b.score - a.score).slice(0, topK + 2)) {
      const a = independent(first)
      const b = independent(second)
      if (!a || !b) continue
      const trials: Array<[RankedSquad, RankedSquad]> = []
      if (req.enforceUniqueGear && hasInventoryConflict(a, b)) {
        // Try giving each squad first pick of the inventory and score the joint result.
        const remainingA = remainingInventory(req.box, b)
        const remainingB = remainingInventory(req.box, a)
        const limitedA = refine(assignBestGearFromBox(groups[first].squad, remainingA, true), remainingA)
        const limitedB = refine(assignBestGearFromBox(groups[second].squad, remainingB, true), remainingB)
        if (limitedA) trials.push([limitedA, b])
        if (limitedB) trials.push([a, limitedB])
      } else {
        trials.push([a, b])
      }
      const [best] = trials.filter((teams) => teams.every(({ sim }) => !sim.timeline.warnings.length))
        .map((teams) => ({ teams, harmonicDps: harmonicMean(teams[0].sim.timeline.dps, teams[1].sim.timeline.dps) }))
        .sort(comparePairs)
      if (best) finalists.push(best)
    }
    const pairs = finalists.sort(comparePairs).slice(0, topK)
      .map(({ teams, harmonicDps }, index) => ({
        rank: index + 1, harmonicDps,
        teams: [toCandidate(teams[0], 1, false, teams[1]), toCandidate(teams[1], 2, false, teams[0])] as [OptimizerCandidate, OptimizerCandidate],
      }))
    return { candidates: [], pairs, evaluatedTeams: previews.size, evaluatedStrategies, elapsedMs: elapsed(),
      ...(!pairs.length && { message: '当前仓库和条件下没有可回放的双队结果。' }) }
  }

  const lockedItems = pool.filter((c) => locked.has(c.characterId)).slice(0, 4)
  const freeItems = pool.filter((c) => !locked.has(c.characterId))
  const squadSize = Math.min(4, pool.length)
  const needFree = Math.max(0, squadSize - lockedItems.length)
  const prunedSquads = combinations(freeItems, needFree).map((picked) => [...lockedItems, ...picked])
    .filter(validTeam).map((sq) => ({ sq, score: scoreTeamHeuristic(sq) }))
    .sort((a, b) => b.score - a.score).slice(0, 18)
  const shortlisted = duration === 'repeatable' && prunedSquads.length <= topK + 2
    ? prunedSquads.map(({ sq }) => assignBestGearFromBox(sq, req.box, req.enforceUniqueGear))
    : prunedSquads.map(({ sq }) => preview(sq))
      .flatMap(({ equipped, sim }) => sim ? [{ equipped, sim }] : [])
      .sort((a, b) => compareRotationResults(a.sim, b.sim)).slice(0, topK + 2).map(({ equipped }) => equipped)
  const ranked = shortlisted.flatMap((equipped) => {
    const result = refine(equipped)
    return result ? [result] : []
  }).sort((a, b) => compareRotationResults(a.sim, b.sim))
  return {
    evaluatedTeams: prunedSquads.length, evaluatedStrategies, elapsedMs: elapsed(),
    candidates: ranked.slice(0, topK).map((entry, index) => toCandidate(entry, index + 1, index < 3)),
  }
}

export function getAllCharacterCount(): number {
  return CHARACTERS.length
}
