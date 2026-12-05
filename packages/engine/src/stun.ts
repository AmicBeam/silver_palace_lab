import type { ActionDef, EnemyDef } from './types'

export function estimateActionStunGain(action: ActionDef, breakBoost: number, enemy: EnemyDef): number {
  // The contribution of 击破增势 is still estimated. Keep target stun resistance in its own channel.
  const rate = Math.max(0, 10_000 + Math.round(20 * breakBoost) - Math.round(10_000 * (enemy.stunResistance ?? 0)))
  const hits = action.stunHits ?? [action.stunGain]
  return hits.reduce((sum, value) => sum + Math.floor(value * rate / 10_000), 0)
}

export function getStunRecoveryEndTick(enemy: EnemyDef, stunEndTick: number): number {
  if (stunEndTick < 0) return -1
  const rate = enemy.stunRecoveryPerSec && enemy.stunRecoveryPerSec > 0 ? enemy.stunRecoveryPerSec : 1334
  return stunEndTick + Math.ceil(enemy.maxStun / rate * 10)
}
