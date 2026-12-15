import {
  ACTION_MAP,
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
  clearUnsupportedRevelation,
  computeTeamCatalystPower,
  getDefaultEnemy,
  getTeamCatalystPowerLimit,
  isBreakRole,
} from './catalog'
import { evaluateTeamStrategies } from './strategy'
import { canRecommendRotation, compareCatalogInsertions, compareOpeningBuffs, compareRotationResults, compareTeamPlans, compareUltimateInsertions, findRotationImprovements, refineBlankRotation, retryRepeatableRotations, searchRotationCandidates, searchTeamRotations, STANDARD_ROTATION_LIMIT_SEC, STUN_CYCLE_LIMIT_SEC } from './rotationSearch'
import type { BeamSearchStats, RotationImprovementCandidate, RotationImprovementRequest } from './rotationSearch'
import { configForRotation, replayRotation, resourceShortfall, rotationSettingsForObjective } from './rotationModes'
import { getFiniteEnemyHp } from './enemyKill'
import { visualEndTickForBattleDuration } from './timelineTiming'
import { getFirstStunEndTick } from './stun'
import { simulateTimeline } from './timeline'
import {
  equipGear, getEquippedGear, getStandardSuitGear, getSuitGearMatchingLoadout,
  refineGear, resolveOwnedGear,
} from './gear'
import { optimizeTeamCatalysts } from './catalystOptimizer'
import { computeTeamStats, getMotiveRefinement, getMotiveSubstats } from './stats'
import { prepareMotiveChargeBonuses } from './ultimate'
import { getRevelationResearchEffects, normalizeRevelationResearch, revelationResearchAlternatives } from './revelationResearch'
import { getWarehouseLoadoutPresets } from './defaultWarehouseEquipment'
import type {
  EnemyDef,
  FormulaConfig,
  OptimizerCandidate,
  OptimizerIdleReplacement,
  OptimizerProgress,
  OptimizerRequest,
  OptimizerResult,
  OptimizerStandings,
  OptimizerUpgradeHint,
  OwnedCharacterItem,
  OwnedMotiveItem,
  OwnedRevelationItem,
  PlayerBoxSnapshot,
  RotationSearchDuration,
  StrategySimulationResult,
  TeamMemberBuild,
} from './types'

import {
  DEFAULT_BOX_GEAR_LEVEL, DEFAULT_BOX_GEAR_RARITY, DEFAULT_OPTIMIZER_TOP_K, ensureDefaultBoxOwnership,
  getBoxCharacterLevelLimit, normalizeBoxRevelations, resolveOwnedRevelationAtRarity,
} from './playerBox'

export { createBoxRevelation, createStarterPlayerBox, DEFAULT_OPTIMIZER_TOP_K,
  ensureDefaultBoxOwnership, getBoxCharacterLevelLimit } from './playerBox'

function combinationCount(n: number, k: number): number {
  if (k < 0 || k > n) return 0
  let total = 1
  for (let i = 1; i <= Math.min(k, n - k); i++) total = total * (n - i + 1) / i
  return Math.round(total)
}

function combinations<T, R>(arr: T[], k: number, visit: (items: T[]) => R): R[] {
  const out: R[] = []
  const buf: T[] = []
  function dfs(start: number) {
    if (buf.length === k) {
      out.push(visit([...buf]))
      return
    }
    for (let i = start; i <= arr.length - (k - buf.length); i++) {
      buf.push(arr[i])
      dfs(i + 1)
      buf.pop()
    }
  }
  if (k <= 0) return [visit([])]
  if (arr.length < k) return [visit(arr)]
  dfs(0)
  return out
}

function scoreTeamHeuristic(chars: OwnedCharacterItem[]): number {
  const defs = chars.map((c) => CHARACTER_MAP.get(c.characterId)).filter(Boolean)
  const profSet = new Set(defs.map((d) => d!.profession))
  let score = 0
  // Role balance: at least 1 Hero/Killer DPS + 1 Support/Guard/Witness
  if (profSet.has('英雄') || profSet.has('凶手')) score += 140
  if (profSet.has('救星') || profSet.has('证人') || profSet.has('护卫')) score += 90
  for (const c of chars) {
    const def = CHARACTER_MAP.get(c.characterId)
    score += c.level * 1.5 + c.constellation * 18 + (def?.rarity ?? 4) * 20
  }
  return score
}

const warehouseRoles = ['direct', 'resonance', 'breaker', 'survival', 'support'] as const
type WarehouseRole = typeof warehouseRoles[number]
type WarehouseTeamType = 'direct' | 'resonance'

function warehouseRole(characterId: string): WarehouseRole | undefined {
  const role = CHARACTER_MAP.get(characterId)?.roleTag
  if (role === '战技输出') return 'direct'
  if (role === '谐振输出') return 'resonance'
  if (isBreakRole(role)) return 'breaker'
  if (role?.endsWith('治疗')) return 'survival'
  if (role?.endsWith('支援')) return 'support'
}

function isWarehouseSurvival(characterId: string): boolean {
  return warehouseRole(characterId) === 'survival'
}

function isWarehouseBreaker(characterId: string): boolean {
  return warehouseRole(characterId) === 'breaker'
}

function warehouseTeamType({ direct, resonance, breaker: breakers, survival, support }: Record<WarehouseRole, number>): WarehouseTeamType | undefined {
  if (survival > 1 || direct + resonance + breakers + survival + support !== 4) return
  if (direct === 1 && resonance === 0) return 'direct'
  if (direct === 0 && resonance >= 1 && resonance <= 2) return 'resonance'
}

function countWarehouseRoles(squad: OwnedCharacterItem[]): Record<WarehouseRole, number> {
  const counts = { direct: 0, resonance: 0, breaker: 0, survival: 0, support: 0 }
  for (const member of squad) {
    const role = warehouseRole(member.characterId)
    if (role) counts[role]++
  }
  return counts
}

function templateWarehouseSquads(
  free: OwnedCharacterItem[], locked: OwnedCharacterItem[], valid: (squad: OwnedCharacterItem[]) => boolean,
  requireSurvival: boolean, maxBreakers: number,
) {
  const fixed = countWarehouseRoles(locked)
  if (warehouseRoles.reduce((total, role) => total + fixed[role], 0) !== locked.length) return []
  const buckets: Record<WarehouseRole, number[]> = { direct: [], resonance: [], breaker: [], survival: [], support: [] }
  for (const [index, member] of free.entries()) {
    const role = warehouseRole(member.characterId)
    if (role) buckets[role].push(index)
  }
  const teams: Array<{ sq: OwnedCharacterItem[]; teamType: WarehouseTeamType; indices: number[] }> = []
  function addTeams(counts: Record<WarehouseRole, number>, teamType: WarehouseTeamType) {
    const remaining = warehouseRoles.map((role) => counts[role] - fixed[role])
    if (remaining.some((count, index) => !combinationCount(buckets[warehouseRoles[index]].length, count))) return
    const choices = warehouseRoles.map((role, index) => combinations(buckets[role], remaining[index], (indices) => indices))
    const picked: number[] = []
    function combine(depth: number) {
      if (depth === choices.length) {
        const indices = [...picked].sort((a, b) => a - b)
        const sq = [...locked, ...indices.map((index) => free[index])]
        if (valid(sq)) teams.push({ sq, teamType, indices })
        return
      }
      for (const choice of choices[depth]) {
        picked.push(...choice)
        combine(depth + 1)
        picked.length -= choice.length
      }
    }
    combine(0)
  }
  for (const [direct, resonance] of [[1, 0], [0, 1], [0, 2]]) {
    for (let survival = Number(requireSurvival); survival <= 1; survival++) {
      for (let breaker = 0; breaker <= Math.min(maxBreakers, 4 - direct - resonance - survival); breaker++) {
        const support = 4 - direct - resonance - survival - breaker
        const counts = { direct, resonance, breaker, survival, support }
        const teamType = warehouseTeamType(counts)
        if (teamType) addTeams(counts, teamType)
      }
    }
  }
  // Keep the inventory traversal order for equal heuristic scores.
  return teams.sort((a, b) => {
    for (const [i, index] of a.indices.entries()) {
      if (index !== b.indices[i]) return index - b.indices[i]
    }
    return 0
  })
}

function countValidWarehouseSquads(
  free: OwnedCharacterItem[], locked: OwnedCharacterItem[], needFree: number, requireSurvival: boolean, limitBreakers: boolean,
): number {
  if (requireSurvival) {
    const lockedSurvival = locked.filter(({ characterId }) => isWarehouseSurvival(characterId)).length
    if (lockedSurvival > 1) return 0
    const others = free.filter(({ characterId }) => !isWarehouseSurvival(characterId))
    if (lockedSurvival === 1) return countValidWarehouseSquads(others, locked, needFree, false, limitBreakers)
    return free.filter(({ characterId }) => isWarehouseSurvival(characterId)).reduce((total, survival) =>
      total + countValidWarehouseSquads(others, [...locked, survival], needFree - 1, false, limitBreakers), 0)
  }
  if (limitBreakers) {
    const lockedBreakers = locked.filter(({ characterId }) => isWarehouseBreaker(characterId)).length
    if (lockedBreakers > 1) return 0
    const others = free.filter(({ characterId }) => !isWarehouseBreaker(characterId))
    const withoutExtraBreaker = countValidWarehouseSquads(others, locked, needFree, false, false)
    return lockedBreakers || needFree === 0 ? withoutExtraBreaker : withoutExtraBreaker +
      (free.length - others.length) * countValidWarehouseSquads(others, locked, needFree - 1, false, false)
  }
  const men = free.filter(({ characterId }) => characterId === '1002').length
  const women = free.filter(({ characterId }) => characterId === '1001').length
  const maleLocked = locked.some(({ characterId }) => characterId === '1002')
  const femaleLocked = locked.some(({ characterId }) => characterId === '1001')
  if (maleLocked && femaleLocked) return 0
  if (maleLocked) return combinationCount(free.length - women, needFree)
  if (femaleLocked) return combinationCount(free.length - men, needFree)
  // Count teams without one or both versions of the Detective.
  return combinationCount(free.length - men, needFree) + combinationCount(free.length - women, needFree) -
    combinationCount(free.length - men - women, needFree)
}

interface AssignedLoadout {
  build: TeamMemberBuild
  motiveUid?: string
  revelationUid?: string
  suitUids: string[]
}

type GearExclusivity = Pick<OptimizerRequest, 'enforceUniqueGear' | 'disallowDuplicateMotives'>

function chargeFromAttributes(attributes: readonly { key: string; value: number }[]) {
  return attributes.reduce((total, { key, value }) => total + (key === 'ultChargeEff' ? value : 0), 0)
}

function motiveCharge(item: OwnedMotiveItem) {
  const motive = MOTIVE_MAP.get(item.motiveId)!
  const ref = getMotiveRefinement(motive, item.refinement)
  return chargeFromAttributes(getMotiveSubstats(motive, item.refinement)) +
    (ref?.combatAffixes?.static.ultChargeEff ?? 0) + (ref?.combatAffixes?.team?.ultChargeEff ?? 0) +
    (motive.id === '12031001' ? 0 : ref?.passiveBonuses.ultChargeEff ?? 0)
}

function revelationCharge(item: OwnedRevelationItem) {
  const definition = REVELATION_MAP.get(item.revelationId)!
  const researchCharge = getRevelationResearchEffects(item.research).reduce((total, effect) =>
    total + (effect.stat === 'ultChargeEff' ? effect.amount : 0), 0)
  return (definition.mainStat.key === 'ultChargeEff' ? definition.mainStat.value : 0) +
    (definition.equipmentAffix?.[0] === 'ultChargeEff' ? definition.equipmentAffix[1] : 0) +
    definition.substats.reduce((total, { key, levels }, index) => total + (key === 'ultChargeEff'
      ? levels[Math.max(0, Math.min(levels.length - 1, item.studyLevels[index] ?? 0))] ?? 0 : 0), 0) +
    (definition.passiveBonuses.ultChargeEff ?? 0) + researchCharge
}

function fitChargeResearch(item: OwnedRevelationItem, box: PlayerBoxSnapshot): OwnedRevelationItem {
  if (box.mode !== 'quick' || box.revelationResearchLevel == null) return item
  const chargeNote = revelationResearchAlternatives(item.research, box.revelationResearchLevel)
    .find(({ entry }) => entry.id === 'ultChargeEff')
  if (!chargeNote) return item
  const configured = { ...item, research: chargeNote.research }
  return revelationCharge(configured) > revelationCharge(item) ? configured : item
}

function gearPieceCharge(piece: ReturnType<typeof getStandardSuitGear>[number]) {
  return chargeFromAttributes(piece.main) + chargeFromAttributes(piece.sub)
}

function gearCharge(pieces: ReturnType<typeof getStandardSuitGear>) {
  const fullSuit = pieces.length === 4 && pieces.every(({ suitId }) => suitId === pieces[0].suitId)
  return pieces.reduce((total, piece) => total + gearPieceCharge(piece), 0) +
    (fullSuit ? SUIT_MAP.get(pieces[0].suitId)?.fourPieceBonuses.ultChargeEff ?? 0 : 0)
}

function trackOwnedLoadout(
  team: TeamMemberBuild[], box: PlayerBoxSnapshot,
  resolveRevelation = (item: OwnedRevelationItem, _build: TeamMemberBuild): OwnedRevelationItem | undefined => item,
): AssignedLoadout[] {
  const usedMotives = new Set<string>()
  const usedRevelations = new Set<string>()
  const usedPieces = new Set<string>()
  const claim = <T extends { uid: string }>(items: readonly T[], used: Set<string>, matches: (item: T) => boolean) => {
    const item = items.find((item) => !used.has(item.uid) && matches(item))
    if (item) used.add(item.uid)
    return item?.uid
  }
  const inventory = availableExactGear(box, usedPieces)
  return team.map((build) => ({
    build,
    motiveUid: claim(box.motives, usedMotives, (item) => item.motiveId === build.motiveId && item.refinement === build.motiveRefinement),
    revelationUid: claim(box.revelations, usedRevelations, (item) => {
      const copy = resolveRevelation(item, build)
      return Boolean(copy && copy.revelationId === build.revelationId &&
        (box.mode === 'quick' || (JSON.stringify(copy.studyLevels) === JSON.stringify(build.revelationStudyLevels) &&
          JSON.stringify(copy.research ?? []) === JSON.stringify(build.revelationResearch ?? []))))
    }),
    suitUids: getEquippedGear(build).flatMap(({ id, refinement }) => {
      const uid = claim(inventory, usedPieces, ({ piece }) => piece.id === id && piece.refinement === refinement)
      return uid ? [uid] : []
    }),
  }))
}

function assignBestGearFromBox(
  squad: OwnedCharacterItem[],
  box: PlayerBoxSnapshot,
  { enforceUniqueGear, disallowDuplicateMotives }: GearExclusivity,
): AssignedLoadout[] {
  const usedMotiveUids = new Set<string>()
  const usedMotiveIds = new Set<string>()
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
  const mainIndex = ordered.findIndex(({ characterId }) => {
    const role = warehouseRole(characterId)
    return role === 'direct' || role === 'resonance'
  })
  if (mainIndex > 0) ordered.unshift(...ordered.splice(mainIndex, 1))

  return ordered.map((owned, slot) => {
    const ch = CHARACTER_MAP.get(owned.characterId)!
    const prioritizeCharge = slot !== 0

    // 1. Pick best motive matching profession
    const candidateMotives = box.motives
      .filter((om) => {
        if (enforceUniqueGear && usedMotiveUids.has(om.uid)) return false
        if (disallowDuplicateMotives && usedMotiveIds.has(om.motiveId)) return false
        const mdef = MOTIVE_MAP.get(om.motiveId)
        return mdef?.profession === ch.profession
      })
      .sort((a, b) => {
        const chargeDifference = prioritizeCharge ? motiveCharge(b) - motiveCharge(a) : 0
        if (chargeDifference) return chargeDifference
        const ma = MOTIVE_MAP.get(a.motiveId)!
        const mb = MOTIVE_MAP.get(b.motiveId)!
        return mb.rarity * 100 + mb.statsLv80.atk + b.refinement * 15 - (ma.rarity * 100 + ma.statsLv80.atk + a.refinement * 15)
      })
    const chosenMotive = candidateMotives[0] ?? null
    if (chosenMotive) {
      usedMotiveUids.add(chosenMotive.uid)
      usedMotiveIds.add(chosenMotive.motiveId)
    }

    // 2. Pick best revelation
    const candidateRevs = box.revelations
      .filter((or) => REVELATION_MAP.has(or.revelationId) && !(enforceUniqueGear && usedRevUids.has(or.uid)))
      .map((item) => prioritizeCharge ? fitChargeResearch(item, box) : item)
      .sort((a, b) => {
        const chargeDifference = prioritizeCharge ? revelationCharge(b) - revelationCharge(a) : 0
        if (chargeDifference) return chargeDifference
        const ra = REVELATION_MAP.get(a.revelationId)
        const rb = REVELATION_MAP.get(b.revelationId)
        const sumA = ra?.substats.reduce((sum, _stat, i) => sum + (a.studyLevels[i] ?? 0), 0) ?? 0
        const sumB = rb?.substats.reduce((sum, _stat, i) => sum + (b.studyLevels[i] ?? 0), 0) ?? 0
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
      if (prioritizeCharge) {
        const sorted = [...inventory].sort((a, b) => gearPieceCharge(b.piece) - gearPieceCharge(a.piece))
        const options = [bestPiecePerSlot(sorted), ...exactSuitOptions(sorted).filter((pieces) => pieces.length === 4)]
        ownedPieces = options.reduce((best, pieces) => gearCharge(pieces.map(({ piece }) => piece)) >
          gearCharge(best.map(({ piece }) => piece)) ? pieces : best, ownedPieces)
      }
      for (const piece of ownedPieces) usedGearUids.add(piece.uid)
    } else {
      const isDps = ch.profession === '英雄' || ch.profession === '凶手'
      chosenSuit = box.availableSuitIds.find((sid) => {
        const mods = SUIT_MAP.get(sid)?.fourPieceBonuses
        if (!mods) return false
        return isDps ? Boolean(mods.atkPct || mods.critRate || mods.allDmg) : Boolean(mods.ultChargeEff || mods.ampMult)
      }) ?? box.availableSuitIds[0] ?? null
      if (prioritizeCharge) {
        chosenSuit = box.availableSuitIds.reduce<string | null>((best, suit) =>
          gearCharge(getQuickBoxSuitGear(box, suit)) > gearCharge(getQuickBoxSuitGear(box, best)) ? suit : best, chosenSuit)
      }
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
      enableTalents: true,
    }
    if (chosenRev?.research) build.revelationResearch = chosenRev.research.map((entry) => entry && { ...entry })
    equipGear(build, box.mode === 'exact'
      ? ownedPieces.map((entry) => entry.piece)
      : getQuickBoxSuitGear(box, chosenSuit))
    return { build, motiveUid: chosenMotive?.uid, revelationUid: chosenRev?.uid, suitUids: ownedPieces.map(({ uid }) => uid) }
  })
}

function getQuickBoxSuitGear(box: PlayerBoxSnapshot, suitId: string | null) {
  const pieces = getStandardSuitGear(suitId, 4, box.quickGearRarity ?? DEFAULT_BOX_GEAR_RARITY,
    box.quickGearLevel ?? DEFAULT_BOX_GEAR_LEVEL)
  return pieces.map((piece) => refineGear(piece, box.quickGearRefinement))
}

function availableExactGear(box: PlayerBoxSnapshot, used: ReadonlySet<string>) {
  return box.exactGears.flatMap((item) => {
    const piece = resolveOwnedGear(item)
    return piece && !used.has(item.uid) ? [{ uid: item.uid, piece }] : []
  }).sort((a, b) => b.piece.rarity - a.piece.rarity || b.piece.level - a.piece.level || b.piece.refinement - a.piece.refinement)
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

function assignWarehousePreset(
  assigned: AssignedLoadout[], box: PlayerBoxSnapshot,
  { enforceUniqueGear, disallowDuplicateMotives }: GearExclusivity, config: FormulaConfig,
): AssignedLoadout[] | undefined {
  const builds = new Map(assigned.map(({ build }) => [build.characterId, build]))
  const catalysts = new Set(box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id))
  const presets = getWarehouseLoadoutPresets(box)
  for (const preset of presets) {
    if (!Array.isArray(preset) || preset.length !== builds.size ||
        preset.some((member) => !member || !Array.isArray(member.catalystIds)) ||
        new Set(preset.map((member) => member.characterId)).size !== builds.size) continue
    const gear: AssignedLoadout[] = []
    const usedMotives = new Set<string>()
    const usedRevelations = new Set<string>()
    const usedPieces = new Set<string>()
    for (const choice of preset) {
      const base = builds.get(choice.characterId)
      if (disallowDuplicateMotives && gear.some(({ build }) => build.motiveId === choice.motiveId)) break
      const motive = box.motives.find((item) => item.motiveId === choice.motiveId &&
        (!enforceUniqueGear || !usedMotives.has(item.uid)))
      const revelation = box.revelations.find((item) => item.uid === choice.revelationUid &&
        (!enforceUniqueGear || !usedRevelations.has(item.uid)))
      if (!base || !motive || !revelation ||
          MOTIVE_MAP.get(motive.motiveId)?.profession !== CHARACTER_MAP.get(choice.characterId)?.profession ||
          !choice.catalystIds.every((id) => catalysts.has(id) && CATALYST_MAP.has(id))) break
      const ownedPieces = box.mode === 'exact'
        ? bestPiecePerSlot(availableExactGear(box, enforceUniqueGear ? usedPieces : new Set())
          .filter(({ piece }) => piece.suitId === choice.suitId)) : []
      const pieces = box.mode === 'exact' ? ownedPieces.map(({ piece }) => piece)
        : box.availableSuitIds.includes(choice.suitId) ? getQuickBoxSuitGear(box, choice.suitId) : []
      if (pieces.length !== 4) break
      const build: TeamMemberBuild = {
        ...base,
        slot: gear.length,
        motiveId: motive.motiveId,
        motiveRefinement: motive.refinement,
        revelationId: revelation.revelationId,
        revelationStudyLevels: revelation.studyLevels,
        revelationResearch: revelation.research,
        catalystIds: choice.catalystIds,
      }
      equipGear(build, pieces)
      usedMotives.add(motive.uid)
      usedRevelations.add(revelation.uid)
      const suitUids = ownedPieces.map(({ uid }) => uid)
      suitUids.forEach((uid) => usedPieces.add(uid))
      gear.push({ build, motiveUid: motive.uid, revelationUid: revelation.uid, suitUids })
    }
    if (gear.length === assigned.length &&
        computeTeamCatalystPower(gear.map(({ build }) => build)) <= getTeamCatalystPowerLimit(config.maxTeamCatalystPower)) return gear
  }
}

function clipToStunCycle(
  team: TeamMemberBuild[], sim: StrategySimulationResult, enemy: EnemyDef, config: FormulaConfig,
): StrategySimulationResult {
  const recoveryEnd = getFirstStunEndTick(sim.timeline.snapshots)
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
  rejectOpeningWarning = false,
): StrategySimulationResult {
  if (rotation.rotationSettings && (rotation.rotationSettings.mode !== 'single' || rotation.rotationSettings.stopAtKill)) {
    const end = visualEndTickForBattleDuration(rotation.steps, config, rotation.timeline.totalTicks)
    const timeline = replayRotation(team, rotation.steps, enemy, config, end, rotation.rotationSettings, undefined,
      rejectOpeningWarning ? { stopOnOpeningWarning: () => true } : undefined)
    const included = new Set(timeline.events.map(({ stepId }) => stepId))
    const recovery = rotation.stunCycleCompleted === undefined ? 0 : getFirstStunEndTick(timeline.snapshots)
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
type GearSearchOptions = Pick<OptimizerRequest, 'box' | 'formulaConfig'> & GearExclusivity & {
  preserveEquipmentLevels?: boolean
}

function revelationForBuild(build: TeamMemberBuild, item: OwnedRevelationItem, box: PlayerBoxSnapshot) {
  const rarity = REVELATION_MAP.get(build.revelationId ?? '')?.rarity
  return resolveOwnedRevelationAtRarity(item, rarity, box.mode)
}

function visitOwnedMotiveAlternatives(
  equipped: AssignedLoadout[], index: number, { box, enforceUniqueGear, disallowDuplicateMotives }: GearSearchOptions,
  offer: OfferLoadout,
) {
  const { build, motiveUid } = equipped[index]
  const profession = CHARACTER_MAP.get(build.characterId ?? '')?.profession
  const others = equipped.filter((_, otherIndex) => otherIndex !== index)
  const reserved = new Set(others.map((entry) => entry.motiveUid))
  const reservedMotiveIds = new Set(others.map(({ build }) => build.motiveId))
  for (const motive of box.motives) {
    if (motive.uid === motiveUid || MOTIVE_MAP.get(motive.motiveId)?.profession !== profession) continue
    if (enforceUniqueGear && reserved.has(motive.uid)) continue
    if (disallowDuplicateMotives && reservedMotiveIds.has(motive.motiveId)) continue
    offer({ motiveId: motive.motiveId, motiveRefinement: motive.refinement }, { motiveUid: motive.uid })
  }
}

function visitOwnedGearAlternatives(
  equipped: AssignedLoadout[], index: number, options: GearSearchOptions,
  offer: OfferLoadout,
) {
  const { box, enforceUniqueGear, preserveEquipmentLevels } = options
  const current = equipped[index].build
  if (!current.characterId) return
  visitOwnedMotiveAlternatives(equipped, index, options, offer)
  const others = equipped.filter((_, otherIndex) => otherIndex !== index)
  const reservedRevelations = new Set(others.map((entry) => entry.revelationUid))
  const currentNotes = normalizeRevelationResearch(current.revelationResearch)
  for (const item of box.revelations) {
    const revelation = preserveEquipmentLevels ? revelationForBuild(current, item, box) : item
    if (!revelation || revelation.uid === equipped[index].revelationUid || !REVELATION_MAP.has(revelation.revelationId)) continue
    if (enforceUniqueGear && reservedRevelations.has(revelation.uid)) continue
    if (preserveEquipmentLevels && box.mode === 'exact') {
      const notes = normalizeRevelationResearch(revelation.research)
      const slots = Math.max(notes.length, currentNotes.length)
      if (Array.from({ length: slots }, (_, slot) => notes[slot]?.level !== currentNotes[slot]?.level).some(Boolean)) continue
    }
    offer({
      revelationId: revelation.revelationId, revelationStudyLevels: revelation.studyLevels,
      revelationResearch: preserveEquipmentLevels && box.mode === 'quick' ? current.revelationResearch : revelation.research,
    }, { revelationUid: revelation.uid })
  }
  if (current.revelationId && box.revelationResearchLevel != null &&
      (!preserveEquipmentLevels || (box.mode === 'quick' && equipped[index].revelationUid))) {
    const level = preserveEquipmentLevels ? undefined : box.revelationResearchLevel
    for (const candidate of revelationResearchAlternatives(current.revelationResearch, level)) {
      if (!candidate.isCurrent && (!preserveEquipmentLevels || candidate.entry.level <= box.revelationResearchLevel)) {
        offer({ revelationResearch: candidate.research }, {})
      }
    }
  }
  const equippedPieces = getEquippedGear(current)
  const bySlot = new Map(equippedPieces.map((piece) => [piece.slot, piece]))
  const offerGear = (pieces: ReturnType<typeof getStandardSuitGear>, suitUids: string[]) => {
    if (preserveEquipmentLevels && equippedPieces.some(({ slot }) => !pieces.some((piece) => piece.slot === slot))) return
    if (pieces.length === equippedPieces.length && pieces.every(({ id, refinement }) =>
      equippedPieces.some((piece) => piece.id === id && piece.refinement === refinement),
    )) return
    const next = { ...current }
    equipGear(next, pieces)
    const { gearIds, gearRefinements, suitId, suitPieceCount } = next
    offer({ gearIds, gearRefinements, suitId, suitPieceCount }, { suitUids })
  }
  if (box.mode === 'quick') {
    for (const suitId of box.availableSuitIds) {
      if (suitId === current.suitId && (!preserveEquipmentLevels || equippedPieces.length === 4)) continue
      const defaults = getQuickBoxSuitGear(box, suitId)
      const pieces = preserveEquipmentLevels ? [
        ...getSuitGearMatchingLoadout(suitId, equippedPieces).filter(({ slot }) => bySlot.has(slot)),
        ...defaults.filter(({ slot }) => !bySlot.has(slot)),
      ] : defaults
      offerGear(pieces, [])
    }
    return
  }

  const used = enforceUniqueGear ? new Set(others.flatMap((entry) => entry.suitUids)) : new Set<string>()
  const inventory = availableExactGear(box, used).filter(({ piece }) => {
    const previous = bySlot.get(piece.slot)
    return !preserveEquipmentLevels || !previous || (piece.level === previous.level && piece.rarity === previous.rarity)
  })
  const byPieceId = new Map([...inventory].reverse().map((entry) => [entry.piece.id, entry]))
  for (const group of exactSuitOptions(inventory)) {
    const selected = bestPiecePerSlot([...group, ...inventory])
    offerGear(selected.map(({ piece }) => piece), selected.map(({ uid }) => uid))
    const sameSpecs = getSuitGearMatchingLoadout(group[0].piece.suitId, equippedPieces)
    const ownedMatches = sameSpecs.flatMap(({ id }) => byPieceId.get(id) ?? [])
    if (ownedMatches.length === 4 && ownedMatches.some(({ piece }) => !selected.some((item) => item.piece.id === piece.id))) {
      offerGear(sameSpecs, ownedMatches.map(({ uid }) => uid))
    }
  }
  const byUid = new Map(inventory.map((entry) => [entry.uid, entry]))
  const testedGear = new Set<string>()
  for (const alternative of inventory) {
    if (testedGear.has(alternative.piece.id)) continue
    testedGear.add(alternative.piece.id)
    const retained = equipped[index].suitUids.flatMap((uid) => byUid.get(uid) ?? [])
      .filter(({ piece }) => piece.slot !== alternative.piece.slot)
    const selected = [alternative, ...retained]
    const unchanged = preserveEquipmentLevels
      ? equippedPieces.filter(({ slot }) => !selected.some(({ piece }) => piece.slot === slot)) : []
    offerGear([...selected.map(({ piece }) => piece), ...unchanged], selected.map(({ uid }) => uid))
  }
}

function improveGearFromBox(
  initial: AssignedLoadout[], rotation: StrategySimulationResult, enemy: EnemyDef,
  req: GearSearchOptions,
  untilStable = false,
): RankedSquad {
  const equipped = [...initial]
  const { formulaConfig } = req
  let bestReplay = rotation
  let beforePass: StrategySimulationResult
  do {
    beforePass = bestReplay
    for (let index = 0; index < equipped.length; index++) {
      const tested = new Set<string>()
      visitOwnedGearAlternatives(equipped, index, req, (patch, ownership) => {
        const current = equipped[index]
        const build = { ...current.build, ...patch }
        const key = JSON.stringify(build)
        if (tested.has(key)) return
        tested.add(key)
        const team = equipped.map((entry, slot) => slot === index ? build : entry.build)
        // Recheck on the winning axis after a pass changes its recovery boundary or kill cutoff.
        const replay = replayWithLoadout(team, beforePass, enemy, formulaConfig, true)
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

function prepareSupportChargeLoadout(initial: AssignedLoadout[], options: GearSearchOptions) {
  const equipped = [...initial]
  const main = equipped.find(({ build }) => {
    const role = warehouseRole(build.characterId ?? '')
    return role === 'direct' || role === 'resonance'
  }) ?? equipped.find(({ build }) => build.characterId)
  for (const [index, member] of equipped.entries()) {
    if (member === main || !member.build.characterId) continue
    const { slot } = member.build
    const charge = (loadout: AssignedLoadout[]) =>
      chargeProfile(loadout.map(({ build }) => build)).get(slot)?.reduce((sum, rate) => sum + rate, 0) ?? 0
    let bestCharge = charge(equipped)
    let previous: AssignedLoadout
    do {
      previous = equipped[index]
      let best = previous
      visitOwnedGearAlternatives(equipped, index, options, (patch, ownership) => {
        const entry = { ...previous, ...ownership, build: { ...previous.build, ...patch } }
        const proposed = equipped.map((current, other) => other === index ? entry : current)
        const score = charge(proposed)
        if (score <= bestCharge) return
        best = entry
        bestCharge = score
      })
      equipped[index] = best
    } while (equipped[index] !== previous)
  }
  if (equipped.some((member, index) => member !== initial[index])) return equipped.map(({ build }) => build)
}

function improveUltimateUsageFromBox(
  initial: RankedSquad, enemy: EnemyDef, options: GearSearchOptions,
  replan: (team: TeamMemberBuild[]) => StrategySimulationResult | undefined,
  checkUltimates = compareUltimateInsertions,
): RankedSquad & { ultimateSearchSettled: boolean } {
  const { formulaConfig: config } = options
  let { team, sim } = initial
  let equipped = initial.equipped.map((entry, index) => ({ ...entry, build: team[index] }))
  let ultimateSearchSettled = false
  for (let pass = 0; pass < team.length; pass++) {
    const { best: inserted, energyLimited: shortfalls } = checkUltimates(team, sim, enemy, config)
    const energyLimited = new Set(shortfalls)
    let best = inserted
    let bestEquipment = equipped
    const settings = sim.rotationSettings
    if (settings?.mode === 'repeatable' || settings?.stopAtKill) {
      const after = inserted.timeline.snapshots.at(-1)
      const used = new Set(inserted.timeline.events.filter(({ actionId, warnings }) =>
        !warnings.length && (ACTION_MAP.get(actionId)?.ultCost ?? 0) > 0).map(({ slot }) => slot))
      for (const { slot } of team) {
        if (!used.has(slot) && after && after.slotUlt[slot] < after.slotUltMax[slot]) energyLimited.add(slot)
      }
    }
    if (energyLimited.size) {
      const currentCharge = chargeProfile(team)
      const byRecipient = new Map<number, { equipped: AssignedLoadout[]; gain: number }>()
      for (const [index, current] of equipped.entries()) {
        visitOwnedGearAlternatives(equipped, index, options, (patch, ownership) => {
          const proposed = [...equipped]
          proposed[index] = { ...current, ...ownership, build: { ...current.build, ...patch } }
          const charge = chargeProfile(proposed.map(({ build }) => build))
          for (const slot of energyLimited) {
            const gain = Math.max(0, ...(charge.get(slot) ?? []).map((rate, i) => rate - (currentCharge.get(slot)?.[i] ?? 0)))
            if (gain > (byRecipient.get(slot)?.gain ?? 0)) byRecipient.set(slot, { equipped: proposed, gain })
          }
        })
      }
      for (const proposed of new Set([...byRecipient.values()].map(({ equipped }) => equipped))) {
        const proposedTeam = proposed.map(({ build }) => build)
        const planned = replan(proposedTeam)
        if (!planned || planned.timeline.warnings.length) continue
        const candidate = checkUltimates(proposedTeam, planned, enemy, config).best
        if (compareTeamPlans(candidate, best, proposedTeam) < 0) {
          best = candidate
          bestEquipment = proposed
        }
      }
    }
    if (best === sim) {
      ultimateSearchSettled = true
      break
    }
    sim = best
    equipped = bestEquipment
    team = equipped.map(({ build }) => build)
  }
  return { sim, team, equipped, ultimateSearchSettled }
}

export interface TimelineOptimizationRequest extends RotationImprovementRequest {
  loadoutInventory?: Pick<OptimizerRequest, 'box'> & GearExclusivity
}

/** Compare owned charge loadouts and the current gear from an empty rotation. */
export function searchPreparedRepeatableTimeline(
  request: TimelineOptimizationRequest, beamSearch: BeamSearchStats,
): RotationImprovementCandidate[] {
  const { team, enemy, formulaConfig, loadoutInventory, holdResourcesForStun, allowComboResumes } = request
  if (!loadoutInventory || request.steps.length || request.objective !== 'repeatable' ||
      team.filter(({ characterId }) => characterId).length !== 4) return []
  const box = normalizeBoxRevelations(loadoutInventory.box)
  const equipped = trackOwnedLoadout(team, box, (item, build) => revelationForBuild(build, item, box))
  const { enforceUniqueGear, disallowDuplicateMotives } = loadoutInventory
  const charged = prepareSupportChargeLoadout(equipped, {
    box, enforceUniqueGear, disallowDuplicateMotives, formulaConfig, preserveEquipmentLevels: true,
  })
  const loadouts = charged ? [
    charged,
    team,
    charged.map((build, index) => isWarehouseBreaker(build.characterId ?? '') ? team[index] : build),
  ] : [team]
  const seen = new Set<string>()
  const candidates = loadouts.flatMap<RotationImprovementCandidate>((builds, loadoutIndex) => {
    const key = JSON.stringify(builds)
    if (seen.has(key)) return []
    seen.add(key)
    return searchTeamRotations(builds, enemy, formulaConfig, 'repeatable', true, 'standard', {
      holdResourcesForStun, allowComboResumes, beamSearch,
    }).map((candidate) => builds === team ? candidate : {
      ...candidate, team: builds,
      strategy: { ...candidate.strategy, id: `${candidate.strategy.id}_gear_${loadoutIndex}`, name: `${candidate.strategy.name} · 调整配装` },
    })
  })
  candidates.sort((a, b) => compareTeamPlans(a, b, team))
  const [best] = candidates
  if (best) candidates[0] = refineBlankRotation(best.team ?? team, best, enemy, formulaConfig)
  return candidates
}

function replayCatalystLoadout(
  draft: Pick<RankedSquad, 'team' | 'sim'>, enemy: EnemyDef, config: FormulaConfig,
  availableCatalystIds: readonly string[], requiredUserSlot?: number,
) {
  const { team, sim } = draft
  if (!availableCatalystIds.length || !sim.timeline.events.some(({ skillType, slot, warnings }) =>
    skillType === 'ChainSkill' && !warnings.length && (requiredUserSlot === undefined || requiredUserSlot === slot))) return draft
  const { idsByMember } = optimizeTeamCatalysts({
    team, steps: sim.steps, enemy, formulaConfig: config, availableCatalystIds, rotationSettings: sim.rotationSettings,
    endTick: visualEndTickForBattleDuration(sim.steps, config, sim.timeline.totalTicks), requiredUserSlot,
  })
  const tuned = team.map((member, index) => {
    const previous = member.catalystIds ?? []
    const next = idsByMember[index]
    return next.length === previous.length && next.every((id, i) => id === previous[i])
      ? member : { ...member, catalystIds: next }
  })
  return tuned.every((member, index) => member === team[index]) ? draft
    : { team: tuned, sim: replayWithLoadout(tuned, sim, enemy, config) }
}

export function optimizeTimeline(request: TimelineOptimizationRequest, { fastBlankSearch = false } = {}) {
  const { loadoutInventory, enemy, formulaConfig, objective, preferredPolicy, holdResourcesForStun, allowComboResumes } = request
  const team = request.team.map(clearUnsupportedRevelation)
  request = { ...request, team }
  if (!loadoutInventory) return findRotationImprovements(request)
  if (fastBlankSearch && preferredPolicy === 'standard' && objective === 'repeatable' &&
      holdResourcesForStun === false && !request.steps.length) {
    const candidates = searchPreparedRepeatableTimeline(request, {
      prefixes: 0, replays: 0, checkOpeningResources: true,
    })
    if (candidates.length) return { current: null, candidates, message: undefined }
  }
  const box = normalizeBoxRevelations(loadoutInventory.box)
  const { enforceUniqueGear, disallowDuplicateMotives } = loadoutInventory
  const duration = objective === 'kill' && getFiniteEnemyHp(enemy) === undefined ? 'repeatable' : objective
  const gearOptions = { box, enforceUniqueGear, disallowDuplicateMotives, formulaConfig, preserveEquipmentLevels: true }
  const availableCatalystIds = box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)
  const equipped = trackOwnedLoadout(team, box, (item, build) => revelationForBuild(build, item, box))
  const replan = (builds: TeamMemberBuild[], extraChainSlot?: number) =>
    searchTeamRotations(builds, enemy, formulaConfig, duration, true, preferredPolicy, { extraChainSlot, holdResourcesForStun, allowComboResumes })[0]
  function adjustLoadout(draft: StrategySimulationResult, current?: StrategySimulationResult) {
    const geared = improveGearFromBox(equipped, draft, enemy, gearOptions)
    const planned = geared.sim !== draft ? replan(geared.team) : undefined
    if (planned && compareTeamPlans(planned, geared.sim, geared.team) < 0) geared.sim = planned
    const adapted = improveUltimateUsageFromBox(geared, enemy, gearOptions, replan)
    let best = { team: adapted.team, sim: adapted.sim }
    function consider(trial: typeof best) {
      if (!trial.sim.timeline.warnings.length && compareTeamPlans(trial.sim, best.sim, trial.team) < 0) best = trial
    }
    if (availableCatalystIds.length) {
      const tuned = replayCatalystLoadout(best, enemy, formulaConfig, availableCatalystIds)
      if (tuned !== best) {
        consider(tuned)
        const axis = replan(tuned.team)
        if (axis) {
          const recalculated = { team: tuned.team, sim: axis }
          consider(recalculated)
          consider(replayCatalystLoadout(recalculated, enemy, formulaConfig, availableCatalystIds))
        }
      }
      if (current && current !== draft && !current.timeline.warnings.length) {
        consider(replayCatalystLoadout({ team, sim: current }, enemy, formulaConfig, availableCatalystIds))
      }
      const catalystTeam = best.team
      const joined = new Set(best.sim.timeline.events.filter(({ skillType }) => skillType === 'ChainSkill').map(({ slot }) => slot))
      const activeMembers = catalystTeam.filter(({ characterId }) => characterId)
      const alternatives = activeMembers.length > 1 ? activeMembers.filter(({ slot }) => !joined.has(slot)) : []
      const entries = alternatives.flatMap(({ slot }) => {
        const axis = replan(catalystTeam, slot)
        return axis && axis.timeline.events.some((event) => event.slot === slot && !event.warnings.length &&
          event.skillType === 'ChainSkill') ? [{ slot, axis }] : []
      }).sort((a, b) => compareTeamPlans(a.axis, b.axis, catalystTeam)).slice(0, 2)
      for (const { slot, axis } of entries) {
        const trial = replayCatalystLoadout({ team: catalystTeam, sim: axis }, enemy, formulaConfig, availableCatalystIds, slot)
        if (trial.team.find((member) => member.slot === slot)?.catalystIds?.length) consider(trial)
      }
    }
    if (best.team.every((member, index) => member === team[index])) return
    const sim = compareOpeningBuffs(best.team, best.sim, enemy, formulaConfig)
    return {
      ...sim, team: best.team,
      strategy: { ...sim.strategy, id: `${sim.strategy.id}_gear`, name: `${sim.strategy.name} · 调整配装` },
    }
  }
  return findRotationImprovements(request, {
    adjustLoadout,
    prepareLoadout: () => prepareSupportChargeLoadout(equipped, gearOptions),
  })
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

  // Hint 1: Refining each fixed revelation substat of the lead member.
  const main = team[0]
  const rev = main?.revelationId ? REVELATION_MAP.get(main.revelationId) : undefined
  if (rev && rev.substats.some((_substat, index) => main.revelationStudyLevels[index] < 5)) {
    const upgraded = team.map((m, i) =>
      i === 0 ? { ...m, revelationStudyLevels: [5, 5, 5] as [number, number, number] } : m,
    )
    const sim = estimate(upgraded)
    if (sim && sim.timeline.dps > baseDps) {
      const gain = ((sim.timeline.dps - baseDps) / baseDps) * 100
      const chName = CHARACTER_MAP.get(main.characterId ?? '')?.name ?? '主C'
      hints.push({
        title: `${chName}「${rev.name}」副属性精炼至 Lv.5`,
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

function remainingInventory(
  box: PlayerBoxSnapshot, squad: Pick<RankedSquad, 'team' | 'equipped'>,
  { enforceUniqueGear, disallowDuplicateMotives }: GearExclusivity,
): PlayerBoxSnapshot {
  if (!enforceUniqueGear && !disallowDuplicateMotives) return box
  const motiveIds = new Set(squad.team.map(({ motiveId }) => motiveId))
  const motives = new Set(squad.equipped.map(({ motiveUid }) => motiveUid))
  const revelations = new Set(squad.equipped.map(({ revelationUid }) => revelationUid))
  const pieces = new Set(squad.equipped.flatMap(({ suitUids }) => suitUids))
  const catalysts = new Set(squad.team.flatMap(({ catalystIds }) => catalystIds ?? []))
  return {
    ...box,
    motives: box.motives.filter(({ uid, motiveId }) =>
      (!enforceUniqueGear || !motives.has(uid)) && (!disallowDuplicateMotives || !motiveIds.has(motiveId))),
    revelations: enforceUniqueGear ? box.revelations.filter(({ uid }) => !revelations.has(uid)) : box.revelations,
    exactGears: enforceUniqueGear ? box.exactGears.filter(({ uid }) => !pieces.has(uid)) : box.exactGears,
    availableCatalystIds: enforceUniqueGear
      ? (box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)).filter((id) => !catalysts.has(id)) : box.availableCatalystIds,
  }
}

function hasInventoryConflict(a: RankedSquad, b: RankedSquad, { enforceUniqueGear, disallowDuplicateMotives }: GearExclusivity): boolean {
  if (disallowDuplicateMotives) {
    const motiveIds = new Set(a.team.map(({ motiveId }) => motiveId))
    if (b.team.some(({ motiveId }) => motiveId && motiveIds.has(motiveId))) return true
  }
  if (!enforceUniqueGear) return false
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

export function optimizeFromPlayerBox(
  req: OptimizerRequest, reportProgress?: (progress: OptimizerProgress) => void,
  onStandings?: (standings: OptimizerStandings) => void,
): OptimizerResult {
  let allowMultipleBreakers = false
  const onProgress = reportProgress && ((progress: OptimizerProgress) => reportProgress(
    allowMultipleBreakers ? { ...progress, expandedBreakerSearch: true } : progress,
  ))
  function trackMatching(total: number, unit: 'teams' | 'pairs') {
    let completed = 0
    const interval = Math.max(1, Math.ceil(total / 100))
    onProgress?.({ phase: 'matching', unit, completed, total })
    return () => {
      completed++
      if (completed === total || completed % interval === 0) {
        onProgress?.({ phase: 'matching', unit, completed, total })
      }
    }
  }
  req = { ...req, box: normalizeBoxRevelations(req.box) }
  if (req.box.mode === 'quick') {
    const { quickGearRarity } = req.box
    req.box.revelations = req.box.revelations.filter(({ revelationId, fixedRarity }) =>
      fixedRarity || REVELATION_MAP.get(revelationId)?.rarity === quickGearRarity)
  }
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const elapsed = () => Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0)
  const enemy = ENEMY_MAP.get(req.enemyId) ?? getDefaultEnemy()
  const requestedDuration = req.duration ?? req.targetDurationSec ?? 'repeatable'
  const killHp = requestedDuration === 'kill' ? getFiniteEnemyHp(enemy) : undefined
  const duration = requestedDuration === 'kill' && killHp === undefined ? 'repeatable' : requestedDuration
  const settings = duration === 'repeatable' || duration === 'kill'
    ? rotationSettingsForObjective(duration) : req.rotationSettings
  const requireRepeatable = settings?.mode === 'repeatable'
  const requireSurvival = req.requireSurvivalSlot === true
  const { holdResourcesForStun, allowComboResumes } = req
  const searchConfig = configForRotation(req.formulaConfig, settings)
  const banned = new Set(req.bannedCharacterIds)
  const locked = new Set(req.lockedCharacterIds)
  const lockedKeys = new Set(req.lockedCharacterIds.map(characterKey))
  const topK = Math.max(1, Math.min(12, req.topK || DEFAULT_OPTIMIZER_TOP_K))
  function standingsPublisher<T>(compare: (a: T, b: T) => number, format: (entries: T[]) => OptimizerStandings) {
    let published: T[] = []
    return (entries: T[]) => {
      if (!onStandings) return
      const next = [...entries].sort(compare).slice(0, topK)
      if (next.length === published.length && next.every((entry, index) => entry === published[index])) return
      published = next
      onStandings(format(next))
    }
  }
  const levelLimit = getBoxCharacterLevelLimit(req.box.maxCharacterLevel)
  const pool = req.box.characters
    .filter((c) => CHARACTER_MAP.has(c.characterId) && !banned.has(c.characterId))
    .map((c) => ({ ...c, level: Math.min(c.level, levelLimit) }))
  const hasMultipleBreakers = (sq: OwnedCharacterItem[]) =>
    sq.filter(({ characterId }) => isWarehouseBreaker(characterId)).length > 1
  const validTeam = (sq: OwnedCharacterItem[]) =>
    !(sq.some((c) => c.characterId === '1001') && sq.some((c) => c.characterId === '1002'))
  const validSurvival = (sq: OwnedCharacterItem[]) =>
    !requireSurvival || sq.filter(({ characterId }) => isWarehouseSurvival(characterId)).length === 1
  let evaluatedStrategies = 0
  let retryDraft: RankedSquad | undefined

  function screen(equipped: AssignedLoadout[]) {
    const team = equipped.map((entry) => entry.build)
    const screenOnly = requireRepeatable && !req.twoTeams ? 'warehouse' : true
    const sims = searchTeamRotations(team, enemy, searchConfig, duration, true, req.rotationPolicy, { screenOnly, holdResourcesForStun, allowComboResumes })
    evaluatedStrategies += sims.length
    const [sim] = sims.sort(compareRotationResults)
    const openingDps = sims.reduce((best, candidate) =>
      candidate.timeline.warnings.length ? best : Math.max(best, candidate.timeline.dps), 0)
    return { equipped, sim, openingDps }
  }

  function refine(
    { equipped, screened }: { equipped: AssignedLoadout[]; screened?: boolean },
    box = req.box, onDraft?: (draft: RankedSquad) => void,
  ): RankedSquad | undefined {
    if (!req.twoTeams && (duration === 'repeatable' || duration === 'kill')) {
      const presetGear = assignWarehousePreset(equipped, box, req, searchConfig)
      if (presetGear) {
        if (onDraft && !screened) {
          const { sim } = screen(equipped)
          if (sim) onDraft({ team: equipped.map(({ build }) => build), equipped, sim })
        }
        const team = presetGear.map(({ build }) => build)
        const presets = searchRotationCandidates(team, enemy, searchConfig, duration, req.rotationPolicy ?? 'damage', { holdResourcesForStun, allowComboResumes })
        evaluatedStrategies += presets.length
        const sim = presets.find((candidate) => canRecommendRotation(candidate, requireRepeatable, team))
        if (sim) {
          const baseline = { team, equipped: presetGear, sim }
          const geared = improveGearFromBox(presetGear, sim, enemy, { ...req, box })
          const available = box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)
          const fitted = replayCatalystLoadout(geared, enemy, req.formulaConfig, available)
          return [baseline, geared, {
            ...fitted, equipped: geared.equipped.map((entry, index) => ({ ...entry, build: fitted.team[index] })),
          }].filter(({ sim, team }) => canRecommendRotation(sim, requireRepeatable, team))
            .sort((a, b) => compareRotationResults(a.sim, b.sim))[0]
        }
      }
    }
    const ultimateChecks = new WeakMap<StrategySimulationResult, {
      team: TeamMemberBuild[]; config: FormulaConfig; result: ReturnType<typeof compareUltimateInsertions>
    }>()
    const checkUltimates: typeof compareUltimateInsertions = (team, rotation, enemy, config) => {
      const previous = ultimateChecks.get(rotation)
      if (previous && config === previous.config && team.every((member, index) => member === previous.team[index])) {
        return previous.result
      }
      const result = compareUltimateInsertions(team, rotation, enemy, config)
      ultimateChecks.set(rotation, { team, config, result })
      return result
    }
    const plan = (builds: TeamMemberBuild[], extraChainSlot?: number, screenOnly = false) => {
      const search = (conserveUltimate = false) =>
        searchTeamRotations(builds, enemy, searchConfig, duration, true, req.rotationPolicy, { extraChainSlot, conserveUltimate, screenOnly, holdResourcesForStun, allowComboResumes })[0]
      const initial = search()
      if (!initial || !settings || settings.mode === 'single' || duration === 'repeatable') return initial
      const finish = (result: StrategySimulationResult) => {
        const end = visualEndTickForBattleDuration(result.steps, searchConfig, result.timeline.totalTicks)
        const timeline = replayRotation(builds, result.steps, enemy, req.formulaConfig, end, settings)
        return { ...result, timeline, rotationSettings: settings, strategy: {
          ...result.strategy, targetDurationSec: timeline.totalSeconds,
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
    const replans = new Map<string, StrategySimulationResult | undefined>()
    const replan = (builds: TeamMemberBuild[], extraChainSlot?: number, screenOnly = false) => {
      const key = JSON.stringify([builds, extraChainSlot, screenOnly])
      if (replans.has(key)) return replans.get(key)
      const result = plan(builds, extraChainSlot, screenOnly)
      replans.set(key, result)
      return result
    }
    const initialTeam = equipped.map((entry) => entry.build)
    let team = initialTeam
    const sharedSearch = duration === 'repeatable' || duration === 'kill'
    function planLongRound(builds: TeamMemberBuild[], draft?: StrategySimulationResult) {
      if (!requireRepeatable || req.twoTeams) return
      const end = draft?.timeline.snapshots.at(-1)
      const trials = retryRepeatableRotations(builds, enemy, searchConfig, req.rotationPolicy, { withoutStunWindow: true, openingHint: end, holdResourcesForStun, allowComboResumes })
      evaluatedStrategies += trials.length
      return trials[0]
    }
    const regular = sharedSearch
      ? searchRotationCandidates(team, enemy, searchConfig, duration, req.rotationPolicy ?? 'damage', { checkUltimates, holdResourcesForStun, allowComboResumes })[0]
      : replan(team)
    const initial = regular ?? planLongRound(team)
    if (!initial) return
    onDraft?.({ team, equipped, sim: initial })
    if (regular) evaluatedStrategies++
    const recommendation = improveGearFromBox(equipped, initial, enemy, { ...req, box })
    let sim = initial
    const hasClosedRound = (rotation: StrategySimulationResult) =>
      duration === 'repeatable' && rotation.timeline.rotationBalance?.sustainable && rotation.stunCycleCompleted !== false
    if (recommendation.sim !== initial) {
      team = recommendation.team
      const replay = recommendation.sim
      const replanned = replan(team, undefined, hasClosedRound(replay))
      if (replanned) evaluatedStrategies++
      sim = replanned && compareTeamPlans(replanned, replay, team) < 0 ? replanned : replay
    }
    const replanForUltimate = (builds: TeamMemberBuild[]) => {
      const candidate = replan(builds)
      if (candidate) evaluatedStrategies++
      return candidate
    }
    let charged = improveUltimateUsageFromBox({ team, sim, equipped: recommendation.equipped },
      enemy, { ...req, box }, replanForUltimate, checkUltimates)
    team = charged.team
    sim = charged.sim
    if (requireRepeatable && !req.twoTeams && !canRecommendRotation(sim, true, team)) {
      const longer = planLongRound(team, sim)
      if (longer) {
        onDraft?.({ team, equipped: charged.equipped, sim: longer })
        if (compareTeamPlans(longer, sim, team) < 0) {
          charged = improveUltimateUsageFromBox({ team, sim: longer, equipped: charged.equipped },
            enemy, { ...req, box }, replanForUltimate, checkUltimates)
          team = charged.team
          sim = charged.sim
        }
      }
    }
    const availableCatalystIds = box.availableCatalystIds ?? CATALYSTS.map(({ id }) => id)
    const beforeCatalysts = { team, sim }
    const fitted = replayCatalystLoadout(beforeCatalysts, enemy, req.formulaConfig, availableCatalystIds)
    if (fitted !== beforeCatalysts) {
      const replanned = replan(fitted.team, undefined, hasClosedRound(fitted.sim))
      if (replanned) evaluatedStrategies++
      const best = [fitted.sim, ...(replanned ? [replanned] : [])]
        .filter((candidate) => !candidate.timeline.warnings.length).sort((a, b) => compareTeamPlans(a, b, fitted.team))[0]
      if (best && compareTeamPlans(best, sim, fitted.team) < 0) {
        team = fitted.team
        sim = best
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
        const trial = replayCatalystLoadout({ team, sim: candidate }, enemy, req.formulaConfig, availableCatalystIds, slot)
        if (!trial.team.find((member) => member.slot === slot)?.catalystIds?.length) continue
        if (!trial.sim.timeline.warnings.length && trial.sim.timeline.events.some((event) =>
          event.slot === slot && event.skillType === 'ChainSkill') && compareTeamPlans(trial.sim, sim, trial.team) < 0) {
          team = trial.team
          sim = trial.sim
        }
      }
    }
    const priorEntries = new Set(sim.timeline.events.filter(({ skillType, warnings }) => skillType === 'ChainSkill' && !warnings.length)
      .map(({ slot }) => slot))
    const unchanged = sharedSearch && team.every((member, index) => member === initialTeam[index]) && sim === initial
    const withEntries = unchanged ? sim : compareCatalogInsertions(team, sim, enemy, searchConfig)
    const finalAxis: RankedSquad = {
      team,
      sim: unchanged || (charged.ultimateSearchSettled && team === charged.team && withEntries === charged.sim)
        ? withEntries : checkUltimates(team, withEntries, enemy, req.formulaConfig).best,
      equipped: charged.equipped.map((entry, index) => ({ ...entry, build: team[index] })),
    }
    const addedEntry = finalAxis.sim.timeline.events.some(({ skillType, slot, warnings }) =>
      skillType === 'ChainSkill' && !warnings.length && !priorEntries.has(slot))
    if (availableCatalystIds.length && addedEntry) {
      const trial = replayCatalystLoadout(finalAxis, enemy, req.formulaConfig, availableCatalystIds)
      if (compareTeamPlans(trial.sim, finalAxis.sim, trial.team) < 0) {
        finalAxis.team = trial.team
        finalAxis.sim = trial.sim
        finalAxis.equipped = finalAxis.equipped.map((entry, index) => ({ ...entry, build: trial.team[index] }))
      }
    }
    const result = unchanged && recommendation.sim === initial
      ? finalAxis : improveGearFromBox(finalAxis.equipped, finalAxis.sim, enemy, { ...req, box }, true)
    const qualified = [result, finalAxis, { team: initialTeam, sim: initial, equipped }]
      .filter(({ sim, team }) => canRecommendRotation(sim, requireRepeatable, team))
    if (qualified.length) {
      const best = qualified.sort((a, b) => requireRepeatable
        ? compareTeamPlans(a.sim, b.sim, initialTeam) : compareRotationResults(a.sim, b.sim))[0]
      return { ...best, sim: compareOpeningBuffs(best.team, best.sim, enemy, searchConfig) }
    }
    onDraft?.(result)
    if (result !== finalAxis) onDraft?.(finalAxis)
    if (requireRepeatable && !req.twoTeams &&
        (!retryDraft || compareTeamPlans(finalAxis.sim, retryDraft.sim, finalAxis.team) < 0)) retryDraft = finalAxis
  }

  function idleReplacements(entry: RankedSquad, other?: RankedSquad): OptimizerIdleReplacement[] {
    const { team, sim, equipped } = entry
    if (!sim.steps.length || sim.timeline.warnings.length) return []
    const activeSlots = new Set(sim.steps.map(({ slot }) => slot))
    const occupied = new Set([...team, ...(other?.team ?? [])].map(({ characterId }) => characterKey(characterId ?? '')))
    const substitutes = pool.filter(({ characterId }) => !occupied.has(characterKey(characterId)))
    if (!substitutes.length) return []
    const inventory = other ? remainingInventory(req.box, other, req) : req.box
    return team.flatMap((idle): OptimizerIdleReplacement[] => {
      const { slot, characterId } = idle
      if (activeSlots.has(slot) || !characterId || lockedKeys.has(characterKey(characterId))) return []
      const available = remainingInventory(inventory, {
        team: team.filter((member) => member.slot !== slot),
        equipped: equipped.filter(({ build }) => build.slot !== slot),
      }, req)
      const breakerSlotAvailable = allowMultipleBreakers ||
        !team.some((member) => member.slot !== slot && isWarehouseBreaker(member.characterId ?? ''))
      return substitutes.flatMap((owned): OptimizerIdleReplacement[] => {
        if (!breakerSlotAvailable && isWarehouseBreaker(owned.characterId)) return []
        if (requireSurvival && isWarehouseSurvival(owned.characterId) !== isWarehouseSurvival(characterId)) return []
        const [{ build }] = assignBestGearFromBox([owned], available, req)
        const profession = CHARACTER_MAP.get(owned.characterId)?.profession
        const canKeepMotive = MOTIVE_MAP.get(idle.motiveId ?? '')?.profession === profession
        const [best] = [
          { ...build, slot, catalystIds: [] },
          {
            ...idle, characterId: build.characterId, level: build.level, constellation: build.constellation,
            skillLevels: build.skillLevels, motiveId: canKeepMotive ? idle.motiveId : build.motiveId,
            motiveRefinement: canKeepMotive ? idle.motiveRefinement : build.motiveRefinement,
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
          sustainable: timeline.rotationBalance?.sustainable,
          ...(replay.steps !== sim.steps && { steps: replay.steps }),
        }]
      }).sort((a, b) => b.dps - a.dps)
    })
  }

  function toCandidate(entry: RankedSquad, rank: number, details?: { includeHints?: boolean; other?: RankedSquad }): OptimizerCandidate {
    return {
      rank,
      team: entry.team,
      strategy: entry.sim.strategy,
      steps: entry.sim.steps,
      timeline: entry.sim.timeline,
      rotationSettings: entry.sim.rotationSettings,
      stunCycleCompleted: entry.sim.stunCycleCompleted,
      rankingInventory: { boxId: req.box.id },
      gearAssignments: entry.team.map((m) => ({
        slot: m.slot,
        characterName: CHARACTER_MAP.get(m.characterId ?? '')?.name ?? '-',
        motiveName: MOTIVE_MAP.get(m.motiveId ?? '')?.name ?? '无动机',
        suitName: SUIT_MAP.get(m.suitId ?? '')?.name ?? '无套装',
        revelationName: REVELATION_MAP.get(m.revelationId ?? '')?.name ?? '无启示',
      })),
      upgradeHints: details?.includeHints ? generateUpgradeHints(entry.team, entry.sim, enemy, req.formulaConfig, duration) : [],
      ...(details && { idleReplacements: idleReplacements(entry, details.other) }),
    }
  }

  if (req.twoTeams) {
    const characters = [...new Map(pool.map((member) => [characterKey(member.characterId), member])).values()]
    const unavailable = [...locked].some((id) => !characters.some((member) => characterKey(member.characterId) === characterKey(id)))
    if (characters.length < 8 || unavailable || locked.size > 8) {
      return { candidates: [], pairs: [], evaluatedTeams: 0, evaluatedStrategies, elapsedMs: elapsed(),
        message: '双队寻优需要至少 8 名不同的可用角色，并包含所有必带角色。' }
    }
    if (requireSurvival && (characters.filter(({ characterId }) => isWarehouseSurvival(characterId)).length < 2 ||
        characters.filter(({ characterId }) => lockedKeys.has(characterKey(characterId)) && isWarehouseSurvival(characterId)).length > 2)) {
      return { candidates: [], pairs: [], evaluatedTeams: 0, evaluatedStrategies, elapsedMs: elapsed(),
        message: '双队各需一名生存位，请确认至少有两名可用生存位，并最多锁定两名。' }
    }
    const bitByCharacter = new Map(characters.map(({ characterId }, i) => [characterKey(characterId), 1 << i]))
    const lockedMask = [...locked].reduce((mask, id) => mask | bitByCharacter.get(characterKey(id))!, 0)
    type Group = { squad: OwnedCharacterItem[]; teamType?: WarehouseTeamType; multipleBreakers: boolean; mask: number; score: number }
    function makeGroups(preferred: boolean, includeMultipleBreakers: boolean, reportProgress = true): Group[] {
      const eligible = (sq: OwnedCharacterItem[]) => validTeam(sq) && (includeMultipleBreakers || !hasMultipleBreakers(sq))
      const entries = preferred ? templateWarehouseSquads(characters, [], eligible, requireSurvival, includeMultipleBreakers ? 4 : 1) :
        combinations(characters, 4, (sq) => eligible(sq) && validSurvival(sq) ? { sq, teamType: warehouseTeamType(countWarehouseRoles(sq)) } : undefined)
          .filter((entry) => entry !== undefined)
      const matchedGroup = reportProgress ? trackMatching(entries.length, 'teams') : undefined
      return entries.map(({ sq: squad, teamType }) => {
        const group = { squad, teamType, multipleBreakers: hasMultipleBreakers(squad),
          mask: squad.reduce((mask, { characterId }) => mask | bitByCharacter.get(characterKey(characterId))!, 0),
          score: reportProgress ? scoreTeamHeuristic(squad) : 0 }
        matchedGroup?.()
        return group
      })
    }
    const pairLimit = characters.length === 8 ? Infinity : Math.max(18, topK * 3)
    function shortlistPairs(groups: Group[], preferred: boolean, requireMultipleBreakers: boolean, firstOnly = false) {
      const pairingShortlist: Array<{ first: number; second: number; score: number }> = []
      const total = groups.reduce((count, group, index) =>
        count + (preferred && !group.teamType ? 0 : groups.length - index - 1), 0)
      const matchedPair = firstOnly ? undefined : trackMatching(total, 'pairs')
      for (const [first, a] of groups.entries()) {
        if (preferred && !a.teamType) continue
        for (let second = first + 1; second < groups.length; second++) {
          const b = groups[second]
          matchedPair?.()
          if (Boolean(a.teamType && b.teamType) !== preferred ||
            (requireMultipleBreakers && !a.multipleBreakers && !b.multipleBreakers) ||
            (a.mask & b.mask) || ((a.mask | b.mask) & lockedMask) !== lockedMask) continue
          const score = harmonicMean(a.score, b.score)
          if (firstOnly) return [{ first, second, score }]
          if (pairingShortlist.length === pairLimit && score <= pairingShortlist.at(-1)!.score) continue
          // Keep the original combination order for equal scores.
          const index = pairingShortlist.findIndex((pair) => pair.score < score)
          if (index < 0) pairingShortlist.push({ first, second, score })
          else pairingShortlist.splice(index, 0, { first, second, score })
          if (pairingShortlist.length > pairLimit) pairingShortlist.pop()
        }
      }
      return pairingShortlist
    }

    // Score pairings together before spending full rotation searches on the finalists.
    const previews = new Map<number, ReturnType<typeof screen>>()
    const refined = new Map<number, RankedSquad | undefined>()
    function independent(mask: number) {
      if (!refined.has(mask)) refined.set(mask, refine(previews.get(mask)!))
      return refined.get(mask)
    }
    const finalists: Array<{ harmonicDps: number; teams: [RankedSquad, RankedSquad] }> = []
    const pairedBalance = (entry: typeof finalists[number]) =>
      entry.teams.filter(({ sim }) => sim.timeline.rotationBalance?.sustainable && sim.stunCycleCompleted !== false).length
    const comparePairs = (a: typeof finalists[number], b: typeof finalists[number]) =>
      pairedBalance(b) - pairedBalance(a) || b.harmonicDps - a.harmonicDps
    function toPair({ teams: [a, b], harmonicDps }: typeof finalists[number], rank: number, detailed = false) {
      const teams: [OptimizerCandidate, OptimizerCandidate] = [
        toCandidate(a, 1, detailed ? { other: b } : undefined),
        toCandidate(b, 2, detailed ? { other: a } : undefined),
      ]
      return { rank, harmonicDps, teams }
    }
    const publishPairs = standingsPublisher(comparePairs, (entries) => ({
      candidates: [], pairs: entries.map((entry, index) => toPair(entry, index + 1)),
    }))
    function rankPairs(preferred: boolean) {
      const groups = makeGroups(preferred, allowMultipleBreakers)
      const shortlist = shortlistPairs(groups, preferred, allowMultipleBreakers)
      const pending = [...new Set(shortlist.flatMap(({ first, second }) => [first, second]))]
        .filter((index) => !previews.has(groups[index].mask))
      if (pending.length) onProgress?.({ phase: 'screening', unit: 'teams', completed: 0, total: pending.length })
      for (const [offset, index] of pending.entries()) {
        previews.set(groups[index].mask, screen(assignBestGearFromBox(groups[index].squad, req.box, req)))
        onProgress?.({ phase: 'screening', unit: 'teams', completed: offset + 1, total: pending.length })
      }
      const paired = shortlist.flatMap(({ first, second }) => {
        const a = previews.get(groups[first].mask)?.sim
        const b = previews.get(groups[second].mask)?.sim
        if (!requireRepeatable && !(a && b)) return []
        return [{ first, second, score: harmonicMean(a?.timeline.dps ?? 0, b?.timeline.dps ?? 0) }]
      }).sort((a, b) => b.score - a.score)
      function refinePair({ first, second }: typeof paired[number]) {
        const a = independent(groups[first].mask)
        const b = independent(groups[second].mask)
        if (!a || !b) return
        const trials: Array<[RankedSquad, RankedSquad]> = []
        if (hasInventoryConflict(a, b, req)) {
          // Try giving each squad first pick of the inventory and score the joint result.
          const remainingA = remainingInventory(req.box, b, req)
          const remainingB = remainingInventory(req.box, a, req)
          const limitedA = refine({ equipped: assignBestGearFromBox(groups[first].squad, remainingA, req) }, remainingA)
          const limitedB = refine({ equipped: assignBestGearFromBox(groups[second].squad, remainingB, req) }, remainingB)
          if (limitedA) trials.push([limitedA, b])
          if (limitedB) trials.push([a, limitedB])
        } else {
          trials.push([a, b])
        }
        const [best] = trials.filter((teams) => (!req.disallowDuplicateMotives || !hasInventoryConflict(...teams, req)) &&
          teams.every(({ sim }) => !sim.timeline.warnings.length))
          .map((teams) => ({ teams, harmonicDps: harmonicMean(teams[0].sim.timeline.dps, teams[1].sim.timeline.dps) }))
          .sort(comparePairs)
        if (best) {
          finalists.push(best)
          publishPairs(finalists)
        }
      }
      if (paired.length) onProgress?.({ phase: 'refining', unit: 'pairs', completed: 0, total: paired.length })
      for (const [index, pair] of paired.entries()) {
        if (index >= topK + 2 && finalists.length) break
        refinePair(pair)
        onProgress?.({ phase: 'refining', unit: 'pairs', completed: index + 1, total: paired.length })
      }
    }
    function searchPairs() {
      if (req.searchScope !== 'other') rankPairs(true)
      if (!finalists.length && req.searchScope !== 'templates') rankPairs(false)
    }
    searchPairs()
    if (!finalists.length && hasMultipleBreakers(characters)) {
      allowMultipleBreakers = true
      searchPairs()
    }
    const results = finalists.sort(comparePairs).slice(0, topK)
    const canSearchMore = !results.length && req.searchScope === 'templates' &&
      shortlistPairs(makeGroups(false, true, false), false, false, true).length > 0
    if (results.length) onProgress?.({ phase: 'ranking', completed: 0, total: results.length })
    const pairs = results.map((entry, index) => {
      const pair = toPair(entry, index + 1, true)
      onProgress?.({ phase: 'ranking', completed: index + 1, total: results.length })
      return pair
    })
    return { candidates: [], pairs, evaluatedTeams: previews.size, evaluatedStrategies, elapsedMs: elapsed(),
      ...(canSearchMore && { canSearchMore }),
      ...(!pairs.length && { message: requireRepeatable
        ? '本次未找到两队都能合轴且通过循环自检的方案。' : '当前仓库和条件下没有可回放的双队结果。' }) }
  }

  if (requireRepeatable && pool.length < 4) {
    return { candidates: [], evaluatedTeams: 0, evaluatedStrategies, elapsedMs: elapsed(),
      message: '可循环单轮的寻优需要至少 4 名可用角色。' }
  }
  const lockedItems = pool.filter((c) => locked.has(c.characterId)).slice(0, 4)
  const freeItems = pool.filter((c) => !locked.has(c.characterId))
  const squadSize = Math.min(4, pool.length)
  const needFree = Math.max(0, squadSize - lockedItems.length)
  const lockedSurvival = lockedItems.filter(({ characterId }) => isWarehouseSurvival(characterId)).length
  if (requireSurvival && (lockedSurvival > 1 ||
      (lockedSurvival === 0 && (!needFree || !freeItems.some(({ characterId }) => isWarehouseSurvival(characterId)))))) {
    return { candidates: [], evaluatedTeams: 0, evaluatedStrategies, elapsedMs: elapsed(),
      message: '每队需要一名生存位，请在仓库启用一名生存位，并检查必带角色。' }
  }
  type Squad = { sq: OwnedCharacterItem[]; teamType?: WarehouseTeamType; score: number }
  function shortlist(entries: Squad[], limit: number) {
    if (entries.length <= limit) return entries
    const picked = new Set<typeof entries[number]>()
    const covered = new Set<string>()
    // Keep the strongest heuristic candidate for each eligible character before filling duplicate lineups.
    for (const entry of entries) {
      if (picked.size >= limit) break
      if (!entry.sq.some(({ characterId }) => !covered.has(characterId))) continue
      picked.add(entry)
      for (const { characterId } of entry.sq) covered.add(characterId)
    }
    for (const entry of entries) {
      if (picked.size >= limit) break
      picked.add(entry)
    }
    return entries.filter((entry) => picked.has(entry))
  }
  const ranked: RankedSquad[] = []
  const compareSquads = (a: RankedSquad, b: RankedSquad) => compareRotationResults(a.sim, b.sim)
  let bestDraft: RankedSquad | undefined
  let publishedDraft: RankedSquad | undefined
  function publishDraft() {
    if (ranked.length || !bestDraft || bestDraft === publishedDraft || !onStandings) return
    publishedDraft = bestDraft
    onStandings({ candidates: [], draft: toCandidate(bestDraft, 0) })
  }
  function considerDraft(entry: RankedSquad) {
    const { timeline, steps } = entry.sim
    if (!requireRepeatable || ranked.length || !steps.length || !timeline.events.length ||
        (req.rotationPolicy === 'standard' && timeline.totalSeconds > STANDARD_ROTATION_LIMIT_SEC) ||
        timeline.warnings.length || timeline.rotationBalance?.sustainable !== true) return
    if (!bestDraft || compareSquads(entry, bestDraft) < 0) bestDraft = entry
    // Send the first replayable draft immediately and batch improvements at phase boundaries.
    if (!publishedDraft) publishDraft()
  }
  const publishSquads = standingsPublisher(compareSquads, (entries) => ({
    candidates: entries.map((entry, index) => toCandidate(entry, index + 1)),
  }))
  function addRankedSquad(result: RankedSquad) {
    ranked.push(result)
    publishSquads(ranked)
  }
  function screenSquads(entries: Squad[]) {
    const sorted = entries.map(({ sq }, index) => {
      if (index === 0) onProgress?.({ phase: 'screening', unit: 'teams', completed: 0, total: entries.length })
      const result = screen(assignBestGearFromBox(sq, req.box, req))
      if (result.sim) considerDraft({ team: result.equipped.map(({ build }) => build), equipped: result.equipped, sim: result.sim })
      onProgress?.({ phase: 'screening', unit: 'teams', completed: index + 1, total: entries.length })
      return { ...result, screened: true }
    })
      .filter(({ sim }) => requireRepeatable || sim)
      .sort((a, b) => a.sim && b.sim ? compareRotationResults(a.sim, b.sim) : Number(Boolean(b.sim)) - Number(Boolean(a.sim)))
    if (!requireRepeatable) return sorted
    // Keep the leading drafts by loop quality and use the other finalist places for opening damage.
    const remaining = sorted.slice(topK).sort((a, b) => b.openingDps - a.openingDps)
    return [...sorted.slice(0, topK), ...remaining]
  }
  let evaluatedTeams = 0
  function rankSquads(eligible: Squad[]) {
    evaluatedTeams += eligible.length
    const finalistCount = topK + 2
    const screened = duration === 'repeatable' && eligible.length <= finalistCount
      ? eligible.map(({ sq }) => ({ equipped: assignBestGearFromBox(sq, req.box, req) }))
      : screenSquads(eligible)
    publishDraft()
    if (screened.length) onProgress?.({ phase: 'refining', unit: 'teams', completed: 0, total: screened.length })
    for (const [index, entry] of screened.entries()) {
      if (index >= finalistCount && ranked.length) break
      const result = refine(entry, req.box, requireRepeatable && !ranked.length ? considerDraft : undefined)
      if (result) addRankedSquad(result)
      else publishDraft()
      onProgress?.({ phase: 'refining', unit: 'teams', completed: index + 1, total: screened.length })
    }
  }
  let templateCount = 0
  function searchSquads() {
    const eligible = (sq: OwnedCharacterItem[]) => validTeam(sq) && hasMultipleBreakers(sq) === allowMultipleBreakers
    if (req.searchScope !== 'other') {
      const templates = squadSize === 4
        ? templateWarehouseSquads(freeItems, lockedItems, eligible, requireSurvival, allowMultipleBreakers ? 4 : 1) : []
      templateCount += templates.length
      const matched = trackMatching(templates.length, 'teams')
      const squads = templates.map(({ sq, teamType }) => {
        const score = scoreTeamHeuristic(sq)
        matched()
        return { sq, teamType, score }
      }).sort((a, b) => b.score - a.score)
      const direct = squads.filter(({ teamType }) => teamType === 'direct')
      const resonance = squads.filter(({ teamType }) => teamType === 'resonance')
      rankSquads([
        ...shortlist(direct, 18 - Math.min(resonance.length, 9)),
        ...shortlist(resonance, 18 - Math.min(direct.length, 9)),
      ])
    }
    if (!ranked.length && req.searchScope !== 'templates') {
      const matched = trackMatching(combinationCount(freeItems.length, needFree), 'teams')
      const other = combinations(freeItems, needFree, (picked) => {
        const sq = [...lockedItems, ...picked]
        const score = eligible(sq) && validSurvival(sq) && !warehouseTeamType(countWarehouseRoles(sq)) ? scoreTeamHeuristic(sq) : undefined
        matched()
        return score === undefined ? undefined : { sq, score }
      }).filter((entry) => entry !== undefined).sort((a, b) => b.score - a.score)
      rankSquads(shortlist(other, 18))
    }
    if (!ranked.length && retryDraft) {
      onProgress?.({ phase: 'refining', unit: 'teams', completed: 0, total: 1 })
      const { team: retryTeam } = retryDraft
      const retries = retryRepeatableRotations(retryTeam, enemy, searchConfig, req.rotationPolicy, { holdResourcesForStun, allowComboResumes })
      evaluatedStrategies += retries.length
      const sim = retries.find((candidate) => canRecommendRotation(candidate, true, retryTeam))
      if (sim) addRankedSquad({ ...retryDraft, sim })
      onProgress?.({ phase: 'refining', unit: 'teams', completed: 1, total: 1 })
    }
  }
  searchSquads()
  const validCount = !ranked.length ? countValidWarehouseSquads(freeItems, lockedItems, needFree, requireSurvival, false) : 0
  if (!ranked.length && validCount > countValidWarehouseSquads(freeItems, lockedItems, needFree, requireSurvival, true)) {
    allowMultipleBreakers = true
    retryDraft = undefined
    searchSquads()
  }
  ranked.sort(compareSquads)
  const results = ranked.slice(0, topK)
  const canSearchMore = !results.length && req.searchScope === 'templates' && validCount > templateCount
  if (results.length) onProgress?.({ phase: 'ranking', completed: 0, total: results.length })
  const candidates = results.map((entry, index) => {
    const candidate = toCandidate(entry, index + 1, { includeHints: index < 3 })
    onProgress?.({ phase: 'ranking', completed: index + 1, total: results.length })
    return candidate
  })
  return {
    evaluatedTeams, evaluatedStrategies, elapsedMs: elapsed(),
    candidates,
    ...(!candidates.length && bestDraft && { draft: toCandidate(bestDraft, 0) }),
    ...(canSearchMore && { canSearchMore }),
    ...(!candidates.length && { message: requireRepeatable
      ? '本次未找到有合轴且通过循环自检的仓库方案。' : '当前仓库和条件下没有可回放的结果。' }),
  }
}

export function getAllCharacterCount(): number {
  return CHARACTERS.length
}
