import { RESONANCE_SPECS, SUPERCONDUCT_HIT_LIMIT, ZERO_DEGREE_HIT_SCALE } from './catalog'
import { clamp, computeDefenseRatio, finalizeDamage, rateMultiplier, trunc4 } from './fixed'
import type {
  DamageBreakdown,
  DamagePipeline,
  ElementType,
  EnemyDef,
  ResonanceDamagePipeline,
  SkillType,
  StatMap,
} from './types'

export interface HitDamageInput {
  pipeline: DamagePipeline
  attackerLevel: number
  sourceStat: number
  baseScale: number
  scaleBonusPct?: number
  scaleFlatAdd?: number
  flatSkillDamage?: number
  element: ElementType | '无属性'
  skillType: SkillType | 'AbnAttack'
  isAssistantAttack?: boolean
  stats: StatMap
  enemy: EnemyDef
  isStunned?: boolean
  isCrit?: boolean | 'expected'
  useEnhancedAmplitude?: boolean
  modeMultiplier?: number
  modeFlatAdd?: number
  parryReducePct?: number
  blockReducePct?: number
  extraGeneralDmgPct?: number
  extraElemDmgPct?: number
  criticalElementBonus?: number
  extraFinalDmgPct?: number
  extraDefIgnorePct?: number
  extraResPenPct?: number
  nonBreakExtraDmgPct?: number
  nonBreakCoefficient?: number
  targetDefenseLoss?: number
  targetStunVulnerability?: number
  targetDamageTakenPct?: number
  unStunnedDmgReducePct?: number
  captureNonBreakDamage?: boolean
}

function getSkillTypeDmgBonus(stats: StatMap, skillType: HitDamageInput['skillType'], isAssistant: boolean): number {
  if (isAssistant) return stats.assistantDmg
  switch (skillType) {
    case 'BasicAttack':
      return stats.basicDmg
    case 'ChargeAttack':
      return stats.chargeDmg
    case 'SelfSkill':
      return stats.skillDmg
    case 'Ultimate':
      return stats.ultDmg
    case 'ChainSkill':
      return stats.chainDmg
    case 'Execution':
      return stats.execDmg
    default:
      return 0
  }
}

export const getResonanceResistanceMultiplier = (resistance: number, penetration = 0): number =>
  Math.max(0, 1 + Math.round((penetration - resistance) * 5_000) / 10_000)

export const getRollProbability = (rate: number): number =>
  (Math.round(clamp(rate, 0, 1) * 10_000) + 1) / 10_001

/** Guide v3.0 §3.3. The two dice both cover integers 0 through 10,000. */
export function getAmplitudeOutcomes(rate: number, multiplier: number): Array<[scale: number, probability: number]> {
  const t = Math.max(0, multiplier)
  const offset = t >= 2 ? Math.floor(t - 1) : 0
  const p = getRollProbability(rate)
  const first = t <= 1 ? [10000, 0, 0, 0, 0] : [2000, 6500, 1000, 500, 0]
  const second = t <= 1 ? [2000, 6500, 1000, 500, 0] : [0, 2000, 6500, 1000, 500]
  const u = t <= 1 ? t : t % 1
  let boundary = 0
  let consumed = 0
  const outcomes: Array<[number, number]> = [[1, 1 - p]]
  for (let k = 0; k < first.length; k++) {
    boundary += Math.round((1 - u) * first[k] + u * second[k])
    const covered = k === first.length - 1 ? 10001 : Math.min(10001, boundary + 1)
    if (covered > consumed) outcomes.push([1 + offset + k, p * (covered - consumed) / 10001])
    consumed = covered
  }
  return outcomes
}

/**
 * Seven damage pipelines, using the v3.0 order of operations.
 */
export function calculateHitDamage(input: HitDamageInput): DamageBreakdown {
  const result = calculateSingleTargetHit(input)
  // Round each target separately. Only damage is duplicated, never resources or gauges.
  if (input.enemy.targetCount === 2) {
    result.targetCount = 2
    result.expectedDamage *= 2
    result.critDamage *= 2
    result.nonCritDamage *= 2
    if (result.nonBreakDamage !== undefined) result.nonBreakDamage *= 2
  }
  return result
}

function calculateSingleTargetHit(input: HitDamageInput): DamageBreakdown {
  const {
    pipeline,
    attackerLevel,
    sourceStat,
    baseScale,
    scaleBonusPct = 0,
    scaleFlatAdd = 0,
    flatSkillDamage = 0,
    element,
    skillType,
    isAssistantAttack = false,
    stats,
    enemy,
    isStunned = false,
    isCrit = 'expected',
    modeMultiplier = 1.0,
    modeFlatAdd = 0,
    parryReducePct = 0,
    blockReducePct = 0,
    extraGeneralDmgPct = 0,
    extraElemDmgPct = 0,
    criticalElementBonus = 0,
    extraFinalDmgPct = 0,
    extraDefIgnorePct = 0,
    extraResPenPct = 0,
    nonBreakExtraDmgPct = 0,
    nonBreakCoefficient = 0,
    targetDefenseLoss = 1,
    targetStunVulnerability = enemy.stunVulnerability ?? 0,
    targetDamageTakenPct = 0,
    unStunnedDmgReducePct = enemy.unstunnedDamageReduction ?? 0,
  } = input
  // True Damage pipeline (Guide §1.1 2026/11/29 errata):
  // Skips multiplier bonus, general/elem dmg, res, defense, crit, zero-invalid, stage 2 & stage 3.
  if (pipeline === 'true_damage') {
    const raw = trunc4((trunc4(sourceStat * baseScale) + flatSkillDamage) * modeMultiplier)
    const dmg = finalizeDamage(raw, false)
    return {
      pipeline,
      sourceStat,
      defenseRatio: 1,
      postDefBase: sourceStat,
      effectiveScale: baseScale,
      generalDmgMult: 1,
      elemDmgMult: 1,
      resNetMult: 1,
      critOrAmpMult: 1,
      stage2Mult: 1,
      stage3FinalMult: modeMultiplier,
      expectedDamage: dmg,
      nonCritDamage: dmg,
      critDamage: dmg,
    }
  }

  // Stage 1.1: Rational Defense Curve (only normal_direct & followup_direct)
  const usesDefense = pipeline === 'normal_direct' || pipeline === 'followup_direct'
  const defIgnoreTotal = clamp(stats.defIgnore + extraDefIgnorePct, 0, 1)
  const defenseRatio = usesDefense
    ? computeDefenseRatio(attackerLevel, enemy.def, defIgnoreTotal).ratio
    : 1.0
  const postDefBase = pipeline === 'followup_direct' && !isStunned ? 0 : trunc4(sourceStat * defenseRatio)

  // Stage 1.2: Nested Skill Effective Multiplier (Assistant Attack is excluded from multiplierBonus pool!)
  const isAssistant = isAssistantAttack || skillType === 'AssistantAttack'
  const isAbnormal = pipeline === 'element_abnormal' || pipeline === 'abnormal_dot'
  const isContinuous = pipeline === 'normal_dot' || pipeline === 'abnormal_dot'
  const masteryMultiplier = skillType === 'ChainSkill' ? stats.chainMultiplier ?? 0 : 0
  const multPool = isAssistant || isAbnormal ? 0 : Math.max(stats.multiplierBonus + masteryMultiplier + scaleBonusPct, -1.0)
  const effectiveScale = trunc4(baseScale * rateMultiplier(multPool) + scaleFlatAdd)
  const stage1Base = trunc4(trunc4(postDefBase * effectiveScale) + flatSkillDamage)

  // Stage 1.3: General, element and skill-type bonuses share the same pool.
  const skillTypeBonus = isAbnormal ? 0 : getSkillTypeDmgBonus(stats, skillType, isAssistant)
  const elemBonus = element === '无属性' ? 0 : (stats.elemDmg[element] ?? 0) + extraElemDmgPct
  const generalDmgPool = stats.allDmg + skillTypeBonus + elemBonus + extraGeneralDmgPct + targetDamageTakenPct
  const generalDmgMult = Math.max(0, rateMultiplier(generalDmgPool))
  let cur = trunc4(stage1Base * generalDmgMult)
  // Kept in the breakdown for older callers. It now represents the separate damage-deepening pool.
  const elementalDeepening = element === '无属性' ? 0 : stats.elementDamageDeepening?.[element] ?? 0
  const elemDmgMult = Math.max(0, rateMultiplier((stats.damageDeepening ?? 0) + elementalDeepening))
  cur = trunc4(cur * elemDmgMult)

  // Stage 1.5: Resistance Penetration vs Target Element Resistance (floor -100% -> 0x)
  const targetRes = element === '无属性' ? 0 : (enemy.resistances[element] ?? 0.1)
  const pen = element === '无属性' ? 0 : (stats.resPen[element] ?? 0) + extraResPenPct
  const resNetMult = 1 + Math.max(pen - targetRes, -1.0)
  cur = trunc4(cur * resNetMult)

  const resonanceRes = getResonanceResistanceMultiplier(enemy.abnormalRes, stats.resonancePen)
  if (pipeline === 'abnormal_dot') cur = trunc4(cur * resonanceRes)

  // Stage 1.8: Dual-track Crit vs Amplitude
  let nonCritVal = cur
  let critVal = cur
  let expectedVal = cur
  let nonBreakBonus = 0
  let expectedWithoutNonBreak = cur
  let critOrAmpMult = 1.0
  const amplitude = isAbnormal ? getAmplitudeOutcomes(stats.ampRate, stats.ampMult) : undefined

  if (usesDefense) {
    const cr = getRollProbability(stats.critRate)
    const netCritDmg = Math.max(0, stats.critDmg - enemy.critRes)
    const critFactor = rateMultiplier(netCritDmg)
    nonBreakBonus = isStunned ? 0 :
      trunc4(cur * trunc4(nonBreakCoefficient * stats.stunDmgBonus + nonBreakExtraDmgPct))
    nonCritVal = cur + nonBreakBonus
    const critBase = criticalElementBonus
      ? trunc4(trunc4(trunc4(stage1Base * Math.max(0, rateMultiplier(generalDmgPool + criticalElementBonus))) * elemDmgMult) * resNetMult)
      : cur
    const critBeforeNonBreak = trunc4(critBase * critFactor)
    critVal = critBeforeNonBreak + nonBreakBonus
    const weightedCritDamage = cur * (1 - cr) + critBase * critFactor * cr
    critOrAmpMult = isCrit === true ? (cur ? critBase * critFactor / cur : critFactor)
      : isCrit === false ? 1.0 : criticalElementBonus && cur ? weightedCritDamage / cur : 1 + cr * netCritDmg
    expectedWithoutNonBreak = isCrit === true ? critBeforeNonBreak : isCrit === false ? cur :
      trunc4(criticalElementBonus ? weightedCritDamage : cur * critOrAmpMult)
    expectedVal = expectedWithoutNonBreak + nonBreakBonus
  } else if (amplitude) {
    critOrAmpMult = amplitude.reduce((total, [scale, weight]) => total + scale * weight, 0)
    critVal = trunc4(cur * Math.max(...amplitude.map(([scale]) => scale)))
    expectedVal = trunc4(cur * critOrAmpMult)
  }

  // Stage 2: Stunned state switch & Parry (skipped by abnormal_dot)
  let stage2Mult = 1.0
  if (!isContinuous) {
    if (isStunned) {
      stage2Mult = (1 + targetStunVulnerability) * (pipeline === 'followup_direct' ? targetDefenseLoss : 1)
    } else if (unStunnedDmgReducePct > 0) {
      stage2Mult = Math.max(0, 1 - unStunnedDmgReducePct)
    }
    if (parryReducePct > 0) {
      stage2Mult = trunc4(stage2Mult * Math.max(0, 1 - parryReducePct))
    }
    nonCritVal = trunc4(nonCritVal * stage2Mult)
    critVal = trunc4(critVal * stage2Mult)
    expectedVal = trunc4(expectedVal * stage2Mult)
  }

  // Stage 3: Final Damage & Block (skipped by abnormal_dot)
  let stage3FinalMult = 1.0
  const applyStage3 = (amount: number) => {
    const v = pipeline === 'element_abnormal' ? trunc4(amount * resonanceRes) : amount
    if (isContinuous) return trunc4(v * modeMultiplier)
    let out = trunc4(v * stage3FinalMult) + stats.finalDmgFlat + modeFlatAdd
    if (blockReducePct > 0) out = trunc4(out * Math.max(0, 1 - blockReducePct))
    return out
  }
  if (!isContinuous) {
    const finalPct = stats.finalDmgPct + extraFinalDmgPct
    stage3FinalMult = Math.max(0, rateMultiplier(finalPct)) * modeMultiplier
  }
  const expectedDamage = amplitude
    ? Math.round(amplitude.reduce((sum, [scale, probability]) =>
      sum + probability * finalizeDamage(applyStage3(trunc4(trunc4(cur * scale) * stage2Mult))), 0))
    : finalizeDamage(applyStage3(expectedVal))

  return {
    pipeline,
    sourceStat,
    defenseRatio,
    postDefBase,
    effectiveScale,
    generalDmgMult,
    elemDmgMult,
    resNetMult,
    critOrAmpMult,
    stage2Mult,
    stage3FinalMult,
    expectedDamage,
    nonCritDamage: finalizeDamage(applyStage3(nonCritVal)),
    critDamage: finalizeDamage(applyStage3(critVal)),
    ...(input.captureNonBreakDamage && {
      nonBreakDamage: nonBreakBonus ? expectedDamage - finalizeDamage(applyStage3(trunc4(expectedWithoutNonBreak * stage2Mult))) : 0,
    }),
  }
}

// Guide v3.1 §3.4. Both targets fill together. A field consumes the other gauge
// and hits both enemies once. Fire instead produces two reciprocal splashes.
export function absorbedResonancePoints(element: ElementType, enemy: EnemyDef) {
  return enemy.targetCount === 2 && (element === '重力' || element === '辐射' || element === '纯化')
    ? enemy.resonanceThreshold : 0
}

export function resonanceHits(element: ElementType, enemy: EnemyDef): readonly (readonly [number, number])[] {
  const hits = RESONANCE_SPECS[element].hits
  return element === '燃烧' && enemy.targetCount === 2 ? [...hits, [0, 0.9753]] : hits
}

type ResonanceDamageInput = {
  modeMultiplier?: number
  element: ElementType
  pipeline?: ResonanceDamagePipeline
  triggerLevel: number
  triggerStats: StatMap
  enemy: EnemyDef
  isStunned: boolean
  targetDamageTakenPct?: number
}

export function calculateResonanceHit(params: ResonanceDamageInput, scale: number): DamageBreakdown {
  return calculateHitDamage({
    modeMultiplier: params.modeMultiplier,
    pipeline: params.pipeline ?? 'element_abnormal',
    attackerLevel: params.triggerLevel,
    sourceStat: params.triggerStats.atk,
    baseScale: scale + absorbedResonancePoints(params.element, params.enemy) / 20_000,
    element: params.element,
    skillType: 'AbnAttack',
    stats: params.triggerStats,
    enemy: params.enemy,
    isStunned: params.isStunned,
    targetDamageTakenPct: params.targetDamageTakenPct,
  })
}

/** Full resonance damage with all hits landed. */
export function calculateResonanceBurst(params: ResonanceDamageInput & { zeroDegreeHitCount?: number }): {
  effectName: string; breakdown: DamageBreakdown
} {
  const spec = RESONANCE_SPECS[params.element]
  const scales = params.element === '凝结' && params.zeroDegreeHitCount !== undefined
    ? Array.from({ length: params.zeroDegreeHitCount }, () => ZERO_DEGREE_HIT_SCALE)
    : resonanceHits(params.element, params.enemy).map(([, scale]) => scale)
  const breakdown = calculateResonanceHit(params, scales[0] ?? 0)
  for (const scale of scales.slice(1)) {
    const hit = calculateResonanceHit(params, scale)
    breakdown.effectiveScale += hit.effectiveScale
    breakdown.expectedDamage += hit.expectedDamage
    breakdown.nonCritDamage += hit.nonCritDamage
    breakdown.critDamage += hit.critDamage
  }
  if (params.element === '电激') {
    breakdown.effectiveScale *= SUPERCONDUCT_HIT_LIMIT
    breakdown.expectedDamage *= SUPERCONDUCT_HIT_LIMIT
    breakdown.nonCritDamage *= SUPERCONDUCT_HIT_LIMIT
    breakdown.critDamage *= SUPERCONDUCT_HIT_LIMIT
  }
  return { effectName: spec.name, breakdown }
}
