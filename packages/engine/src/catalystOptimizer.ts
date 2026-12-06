import {
  ACTION_MAP, CATALYSTS, CHARACTER_MAP, MAX_CATALYSTS_PER_MEMBER, computeMemberCatalystPower, getTeamCatalystPowerLimit,
} from './catalog'
import { replayRotation } from './rotationModes'
import type { EnemyDef, FormulaConfig, RotationSettings, RotationStep, TeamMemberBuild } from './types'

export interface CatalystOptimizationRequest {
  team: TeamMemberBuild[]
  steps: RotationStep[]
  enemy: EnemyDef
  formulaConfig: FormulaConfig
  endTick: number
  rotationSettings?: RotationSettings
  requiredUserSlot?: number
  availableCatalystIds?: readonly string[]
}

export interface CatalystRecommendation {
  idsByMember: string[][]
  power: number
  dps: number
  warnings: number
}

export function optimizeTeamCatalysts({
  team, steps, enemy, formulaConfig, endTick, availableCatalystIds, rotationSettings, requiredUserSlot,
}: CatalystOptimizationRequest): CatalystRecommendation {
  const elements = new Set(team.map((member) => CHARACTER_MAP.get(member.characterId ?? '')?.element))
  const owned = availableCatalystIds && new Set(availableCatalystIds)
  const candidates = CATALYSTS.filter((item) => (!owned || owned.has(item.id)) &&
    (item.element === '通用' || elements.has(item.element)))
  const limit = getTeamCatalystPowerLimit(formulaConfig.maxTeamCatalystPower)
  const chainSlots = new Set(steps.filter((step) => ACTION_MAP.get(step.actionId)?.skillType === 'ChainSkill').map((step) => step.slot))
  const owners = team.flatMap((member, index) => member.characterId && chainSlots.has(member.slot) ? [index] : [])
  const startingIds = team.map((member) => member.catalystIds ?? [])
  type Candidate = CatalystRecommendation & { damage: number; changes: number; sustainable: boolean }
  const seen = new Map<string, Candidate>()
  function evaluate(idsByMember: string[][]): Candidate {
    const key = JSON.stringify(idsByMember.map((ids) => [...ids].sort()))
    const cached = seen.get(key)
    if (cached) return cached
    const loadout = team.map((member, i) => ({ ...member, catalystIds: idsByMember[i] }))
    const result = replayRotation(loadout, steps, enemy, formulaConfig, endTick, rotationSettings)
    const candidate = {
      idsByMember, power: idsByMember.reduce((total, ids) => total + computeMemberCatalystPower(ids), 0),
      dps: result.dps, warnings: result.warnings.length, damage: result.totalDamage, sustainable: result.rotationBalance?.sustainable ?? true,
      changes: idsByMember.reduce((total, ids, i) => total + ids.filter((id) => !startingIds[i].includes(id)).length +
        startingIds[i].filter((id) => !ids.includes(id)).length, 0),
    }
    seen.set(key, candidate)
    return candidate
  }
  const legalIds = new Set(candidates.map(({ id }) => id))
  const empty = team.map((): string[] => [])
  const current = empty.map((): string[] => [])
  const usedCurrent = new Set<string>()
  let remaining = limit
  for (const [index, member] of team.entries()) {
    if (!member.characterId) continue
    for (const id of startingIds[index]) {
      const ids = current[index]
      if (!legalIds.has(id) || usedCurrent.has(id) || ids.length === MAX_CATALYSTS_PER_MEMBER) continue
      const cost = computeMemberCatalystPower([...ids, id]) - computeMemberCatalystPower(ids)
      if (cost > remaining) continue
      ids.push(id)
      usedCurrent.add(id)
      remaining -= cost
    }
  }
  const compare = (a: Candidate, b: Candidate) =>
    a.warnings - b.warnings || Number(b.sustainable) - Number(a.sustainable) || b.damage - a.damage || a.changes - b.changes || a.power - b.power
  const baseline = evaluate(current)
  if (!owners.length) return baseline
  const focus = requiredUserSlot === undefined ? undefined : team.findIndex(({ slot }) => slot === requiredUserSlot)
  const beamWidth = focus === undefined ? 8 : 2
  let beam = focus === undefined ? [evaluate(empty)] : candidates.flatMap(({ id }) => {
    if (!owners.includes(focus) || computeMemberCatalystPower([id]) > limit) return []
    const ids = [...empty]
    ids[focus] = [id]
    return [evaluate(ids)]
  }).sort(compare).slice(0, beamWidth)
  if (!beam.length) return baseline
  let best = (focus === undefined || baseline.idsByMember[focus]?.length) && compare(baseline, beam[0]) <= 0 ? baseline : beam[0]
  // Compare full replays after each addition. Keep several contenders so combined effects can win.
  for (let depth = 0; depth < owners.length * MAX_CATALYSTS_PER_MEMBER && beam.length; depth++) {
    const next = new Set<Candidate>()
    for (const candidate of beam) {
      const used = new Set(candidate.idsByMember.flat())
      for (const slot of owners) {
        const equipped = candidate.idsByMember[slot]
        if (equipped.length >= MAX_CATALYSTS_PER_MEMBER) continue
        for (const { id } of candidates) {
          if (used.has(id)) continue
          const updated = [...equipped, id]
          if (candidate.power - computeMemberCatalystPower(equipped) + computeMemberCatalystPower(updated) > limit) continue
          const ids = [...candidate.idsByMember]
          ids[slot] = updated
          next.add(evaluate(ids))
        }
      }
    }
    beam = [...next].sort(compare).slice(0, beamWidth)
    if (beam[0] && compare(beam[0], best) < 0) best = beam[0]
  }
  return best
}
