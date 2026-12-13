import { CHARGE_SEGMENT_MAP, CHARGE_SEGMENTS_BY_ACTION } from './catalog'
import type { RotationStep } from './types'

/** Replace intact split charges in older axes with their original hold action. */
export function mergeChargeSteps(steps: RotationStep[]): RotationStep[] {
  if (!steps.some(({ actionId }) => CHARGE_SEGMENT_MAP.has(actionId))) return steps
  return compileChargeSteps([...steps].sort((a, b) => a.startTick - b.startTick)).steps
}

/** Keep the original hit and resource timings for uninterrupted sequences. */
export function compileChargeSteps(ordered: RotationStep[]) {
  if (!ordered.some(({ actionId }) => CHARGE_SEGMENT_MAP.has(actionId))) {
    return { steps: ordered, errors: new Map<string, string>() }
  }
  const chains = new Map<string, RotationStep[]>()
  const completed = new Set<string>()
  const errors = new Map<string, string>()
  for (const [index, step] of ordered.entries()) {
    const segment = CHARGE_SEGMENT_MAP.get(step.actionId)
    if (!segment || segment.nextOffset !== undefined || index < segment.index) continue
    const required = CHARGE_SEGMENTS_BY_ACTION.get(segment.source.id)!
    const chain = ordered.slice(index - segment.index, index + 1)
    if (!chain.every((part, i) => part.slot === step.slot && part.actionId === required[i].action.id &&
      part.startTick === chain[0].startTick + required[i].offset)) continue
    chains.set(step.id, chain)
    for (const part of chain) completed.add(part.id)
  }

  const steps = ordered.flatMap((step, index) => {
    const chain = chains.get(step.id)
    if (chain) return [{ ...step, actionId: CHARGE_SEGMENT_MAP.get(step.actionId)!.source.id, startTick: chain[0].startTick }]
    if (completed.has(step.id)) return []
    const segment = CHARGE_SEGMENT_MAP.get(step.actionId)
    if (segment) {
      const required = CHARGE_SEGMENTS_BY_ACTION.get(segment.source.id)!
      const previous = required[segment.index - 1]
      const prior = ordered[index - 1]
      const next = required[segment.index + 1]
      const incomingMissing = previous && (prior?.actionId !== previous.action.id || prior.slot !== step.slot ||
        prior.startTick + segment.offset - previous.offset !== step.startTick)
      errors.set(step.id, incomingMissing ? `需连续衔接${previous.level}级蓄力` :
        next ? `需连续接上${next.level}级蓄力并完成出招` : '蓄力前置段不完整')
    }
    return [step]
  })
  return { steps, errors }
}
