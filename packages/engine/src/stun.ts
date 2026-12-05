import type { EnemyDef } from './types'

export function getStunRecoveryEndTick(enemy: EnemyDef, stunEndTick: number): number {
  if (stunEndTick < 0) return -1
  const rate = enemy.stunRecoveryPerSec && enemy.stunRecoveryPerSec > 0 ? enemy.stunRecoveryPerSec : 1334
  return stunEndTick + Math.ceil(enemy.maxStun / rate * 10)
}

// Cinderella CBT2 footage shows ×100% at empty gauge and up to ×150% at full gauge.
export const FULL_STUN_VULNERABILITY = 0.5
