import type { ActionDef, CursorHudState, EnemyDef } from './types'
import { clamp, trunc4 } from './fixed'

export function estimateActionStunGain(action: ActionDef, stunGainRate: number, enemy: EnemyDef): number {
  const rate = Math.max(0, 10_000 + Math.round(10_000 * stunGainRate) - Math.round(10_000 * (enemy.stunResistance ?? 0)))
  const hits = action.stunHits ?? [action.stunGain]
  return hits.reduce((sum, value) => sum + Math.floor(value * rate / 10_000), 0)
}

/** §2.5. Both target modifiers receive the same per-hit pursuit increment. */
export function addPursuit(current: number, breakBoost: number, pursuit: number): number {
  return clamp(current + Math.floor(breakBoost * pursuit) / 100_000_000, 1, 1.5)
}

export function getResonanceEfficiencyMultiplier(efficiency: number): number {
  return Math.round(Math.pow(1.015, trunc4(efficiency / 0.015)) * 10_000) / 10_000
}

export function getHitResonanceGain(base: number, efficiencyMultiplier: number, targetRate: number): number {
  return Math.ceil(trunc4(base * efficiencyMultiplier) * targetRate - 1e-9)
}

export function getStunRecoveryEndTick(enemy: EnemyDef, stunEndTick: number): number {
  if (stunEndTick < 0) return -1
  const rate = enemy.stunRecoveryPerSec && enemy.stunRecoveryPerSec > 0 ? enemy.stunRecoveryPerSec : 1334
  return stunEndTick + Math.ceil(enemy.maxStun / rate * 10)
}

export function getFirstStunRecoveryEndTick(snapshots: readonly CursorHudState[]): number {
  let firstStart = -1
  let recoveryEnd = 0
  for (const snapshot of snapshots) {
    if (firstStart < 0) firstStart = snapshot.enemyStunStartTick
    if (firstStart < 0) continue
    if (snapshot.enemyStunStartTick !== firstStart) break
    recoveryEnd = Math.max(recoveryEnd, snapshot.enemyStunRecoveryEndTick)
  }
  return recoveryEnd
}
