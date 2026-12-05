/**
 * Exact fixed-point math utilities matching 《白银之城数据机制导论》(2026/12/05).
 * - Internal attribute aggregation & cross-multiplier stages truncate toward zero at 10^-4.
 * - Rates are expressed in myriads (10000 = 100%) in-engine.
 * - Final HP damage is clamped to [1, 900_000_000] and rounded up via Math.ceil.
 */

export const RATE_BASE = 10000
export const MIN_DAMAGE = 1
export const MAX_DAMAGE = 900_000_000
export const ZERO_DAMAGE_EPS = 1e-8

/** Truncate toward zero at 10^-4 precision (4 decimal places). */
export function trunc4(value: number): number {
  if (!Number.isFinite(value)) return 0
  // Add tiny epsilon to avoid IEEE-754 representation drift like 1.15 * 10000 = 11499.999999999998
  const scaled = value * 10000
  const adjusted = scaled >= 0 ? scaled + 1e-9 : scaled - 1e-9
  return Math.trunc(adjusted) / 10000
}

/** Truncate toward zero to integer. */
export function trunc0(value: number): number {
  if (!Number.isFinite(value)) return 0
  const adjusted = value >= 0 ? value + 1e-9 : value - 1e-9
  return Math.trunc(adjusted)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Standard myriad multiplier: (10000 + bonusRate - reduceRate) / 10000 */
export function rateMultiplier(bonusPct: number, reducePct = 0): number {
  const num = RATE_BASE + Math.round(bonusPct * RATE_BASE) - Math.round(reducePct * RATE_BASE)
  return num / RATE_BASE
}

/**
 * Global fixed rational defense curve (Guide §1.6, 2026/12/05 errata):
 *   defenseBaseline = attackerLevel * 10 + 200  (Lv.80 => 1000)
 *   effectiveDef    = trunc4(targetDef * (10000 - clamp(defIgnore, 0, 1) * 10000) / 10000)
 *   denom           = defenseBaseline + effectiveDef > 0 ? defenseBaseline + effectiveDef : 1
 *   ratio           = trunc0((defenseBaseline * 10000) / denom) / 10000
 */
export function computeDefenseRatio(
  attackerLevel: number,
  targetDef: number,
  defIgnorePct = 0,
): { baseline: number; effectiveDef: number; ratio: number } {
  const baseline = attackerLevel * 10 + 200
  const ignoreClamped = clamp(defIgnorePct, 0, 1)
  const effectiveDef = trunc4((targetDef * (RATE_BASE - ignoreClamped * RATE_BASE)) / RATE_BASE)
  const sum = baseline + effectiveDef
  const denom = sum > 0 ? sum : 1
  const ratio = trunc0((baseline * RATE_BASE) / denom) / RATE_BASE
  return { baseline, effectiveDef, ratio }
}

/** Clamp final damage to [1, 900_000_000] and ceil. */
export function finalizeDamage(value: number, checkZeroInvalid = true): number {
  if (checkZeroInvalid && Math.abs(value) <= ZERO_DAMAGE_EPS) return 0
  const clamped = clamp(value, MIN_DAMAGE, MAX_DAMAGE)
  return Math.ceil(clamped - 1e-12)
}
