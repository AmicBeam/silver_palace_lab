import { trunc4 } from './fixed'
import type { ActiveBuffInfo, ElementType, StatMap } from './types'

export interface ResonanceContribution {
  points: number
  slot: number
  stats: StatMap
  buffs: ActiveBuffInfo[]
}

const attributes = ['atk', 'allDmg', 'damageDeepening', 'resonancePen', 'ampRate', 'ampMult',
  'finalDmgPct', 'finalDmgFlat'] as const

/** Consume exactly one threshold. Any unused contribution keeps its original snapshot. */
export function consumeResonanceSnapshot(queue: ResonanceContribution[], threshold: number, element: ElementType) {
  const first = queue[0]
  const stats = { ...first.stats, elemDmg: { ...first.stats.elemDmg }, resPen: { ...first.stats.resPen } }
  const buffs = new Map<string, ActiveBuffInfo>()
  const bySlot = new Map<number, number>()
  for (const key of attributes) stats[key] = 0
  stats.elemDmg[element] = 0
  stats.resPen[element] = 0

  let elementalDeepening = 0
  let remaining = threshold
  while (remaining > 0) {
    const entry = queue[0]
    const used = Math.min(entry.points, remaining)
    const weight = used / threshold
    for (const key of attributes) stats[key] += (entry.stats[key] ?? 0) * weight
    stats.elemDmg[element] += entry.stats.elemDmg[element] * weight
    elementalDeepening += (entry.stats.elementDamageDeepening?.[element] ?? 0) * weight
    stats.resPen[element] += (entry.stats.resPen[element] ?? 0) * weight
    for (const buff of entry.buffs) buffs.set(`${buff.sourceSlot}:${buff.id}`, buff)
    bySlot.set(entry.slot, (bySlot.get(entry.slot) ?? 0) + used)
    remaining -= used
    entry.points -= used
    if (entry.points === 0) queue.shift()
  }
  for (const key of attributes) stats[key] = trunc4(stats[key] ?? 0)
  stats.elemDmg[element] = trunc4(stats.elemDmg[element])
  if (elementalDeepening !== 0 || stats.elementDamageDeepening) {
    stats.elementDamageDeepening = { ...stats.elementDamageDeepening, [element]: trunc4(elementalDeepening) }
  }
  stats.resPen[element] = trunc4(stats.resPen[element] ?? 0)
  return { stats, buffs: [...buffs.values()], contributors: [...bySlot].map(([slot, points]) => ({ slot, points })) }
}
