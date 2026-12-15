import type { ActionDef, CursorHudState, DamagePipeline, EnemyDef } from './types'
import { RATE_BASE, clamp, trunc0, trunc4 } from './fixed'

export function estimateActionStunGain(action: Pick<ActionDef, 'stunHits' | 'stunGain'>, stunGainRate: number, enemy: EnemyDef): number {
  const rate = Math.max(0, RATE_BASE + Math.round(RATE_BASE * stunGainRate) - Math.round(RATE_BASE * (enemy.stunResistance ?? 0)))
  const hits = action.stunHits ?? [action.stunGain]
  // The two base values are integers. Keep each hit in fixed-point units until the sum is complete.
  return hits.reduce((sum, value) => sum + trunc0(value * rate), 0) / RATE_BASE
}

export function addStunGain(current: number, gain: number, cap: number): number {
  return Math.min(cap, Math.round((current + gain) * RATE_BASE) / RATE_BASE)
}

/** §2.5. Both target modifiers receive the same per-hit pursuit increment. */
export function addPursuit(current: number, breakBoost: number, pursuit: number): number {
  return clamp(current + Math.floor(breakBoost * pursuit) / 100_000_000, 1, 1.5)
}

export function getResonanceEfficiencyMultiplier(efficiency: number): number {
  return Math.round(Math.pow(1.015, trunc4(efficiency / 0.015)) * 10_000) / 10_000
}

/** An eligible hit reads the target's accumulated rate before applying its own increment. */
export function getTargetResonanceRate(pipeline: DamagePipeline, stunned: boolean, accumulatedRate: number): number {
  return stunned && (pipeline === 'followup_direct' || pipeline === 'true_damage') ? accumulatedRate : 1
}

export function getHitResonanceGain(base: number, efficiencyMultiplier: number, targetRate: number): number {
  return Math.ceil(trunc4(base * efficiencyMultiplier) * targetRate - 1e-9)
}

export function getStunRemainingTicks(tick: number, endTick: number, lockEndTick: number): number {
  return Math.max(0, endTick - Math.max(tick, lockEndTick))
}

export function getStunWindowGauge(maxStun: number, remainingTicks: number, durationTicks: number): number {
  return durationTicks > 0 ? Math.round(maxStun * remainingTicks / durationTicks) : 0
}

export function getFirstStunEndTick(snapshots: readonly CursorHudState[]): number {
  let firstStart = -1
  let stunEnd = 0
  for (const snapshot of snapshots) {
    if (firstStart < 0) firstStart = snapshot.enemyStunStartTick
    if (firstStart < 0) continue
    if (snapshot.enemyStunStartTick !== firstStart) break
    stunEnd = Math.max(stunEnd, snapshot.enemyStunEndTick)
  }
  return stunEnd
}
