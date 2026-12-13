import raw from './data/execution-damage.json'
import type { ActionDef, ActionHitTiming, EnemyDef, StatMap } from './types'

const { actions: profiles, flatByLevel } = raw as {
  actions: Record<string, { hits: Array<ActionHitTiming & { id: number }> }>
  flatByLevel: number[]
}

export function applyExecutionProfile(action: ActionDef): ActionDef {
  const profile = profiles[action.id]
  if (!profile) return action
  const hits = profile.hits
  return {
    ...action,
    pipeline: hits[0].pipeline!,
    hitCount: hits.length,
    scalesLv1To20: hits[0].scales.map((_, level) => hits.reduce((sum, hit) => sum + (hit.scales[level] ?? hit.scales[0]), 0)),
    reactorGain: hits.reduce((sum, hit) => sum + (hit.reactorGain ?? 0), 0),
    ultGain: hits.reduce((sum, hit) => sum + (hit.ultGain ?? 0), 0),
    directHitTimings: hits,
    hitTimingClock: 'battle',
    hitTimingEstimated: true,
    sourceIds: hits.map(({ id }) => String(id)),
  }
}

export function resolveHitSource(source: ActionHitTiming['source'], stats: StatMap, enemy: EnemyDef) {
  switch (source) {
    case 'defense': return stats.def
    case 'maxHp': return stats.hp
    case 'targetMaxHp': return Number.isFinite(enemy.maxHp) ? Math.max(0, enemy.maxHp!) : 0
    default: return stats.atk
  }
}

export function resolveHitFlat(timing: ActionHitTiming, skillLevelIndex: number, attackerLevel: number) {
  const base = timing.flat?.[skillLevelIndex] ?? timing.flat?.[0] ?? 0
  if (timing.pipeline !== 'followup_direct') return base
  const level = Math.max(1, Math.min(flatByLevel.length, Math.floor(attackerLevel)))
  return base * flatByLevel[level - 1]
}
