import { RESONANCE_SPECS, SUPERCONDUCT_HIT_LIMIT, ZERO_DEGREE_HIT_SCALE } from './catalog'
import { clamp, computeDefenseRatio, finalizeDamage, rateMultiplier, trunc4 } from './fixed'
import type {
  DamageBreakdown,
  DamagePipeline,
  ElementType,
  EnemyDef,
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
  extraFinalDmgPct?: number
  extraDefIgnorePct?: number
  extraResPenPct?: number
  nonBreakExtraDmgPct?: number
  nonBreakCoefficient?: number
  targetDefenseLoss?: number
  targetStunVulnerability?: number
  targetDamageTakenPct?: number
  unStunnedDmgReducePct?: number
}

function getSkillTypeDmgBonus(stats: StatMap, skillType: HitDamageInput['skillType'], isAssistant: boolean): number {
  if (isAssistant || skillType === 'AssistantAttack') return stats.assistantDmg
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

/**
 * Seven damage pipelines. Stun modifiers follow the revised guide §1.7.
 */
export function calculateHitDamage(input: HitDamageInput): DamageBreakdown {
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
    useEnhancedAmplitude = false,
    modeMultiplier = 1.0,
    modeFlatAdd = 0,
    parryReducePct = 0,
    blockReducePct = 0,
    extraGeneralDmgPct = 0,
    extraElemDmgPct = 0,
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
  const applyTargetDamageTaken = (value: number) =>
    targetDamageTakenPct ? trunc4(value * rateMultiplier(targetDamageTakenPct)) : value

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

  // Normal DoT pipeline: skips multiplier bonus, general/elem dmg, res, defense, crit, stage 2; stage 3 only mode mult/add.
  if (pipeline === 'normal_dot') {
    const effScale = trunc4(baseScale + scaleFlatAdd)
    const raw = trunc4((trunc4(sourceStat * effScale) + flatSkillDamage) * modeMultiplier + modeFlatAdd)
    const dmg = finalizeDamage(applyTargetDamageTaken(raw), false)
    return {
      pipeline,
      sourceStat,
      defenseRatio: 1,
      postDefBase: sourceStat,
      effectiveScale: effScale,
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
  const postDefBase = trunc4(sourceStat * defenseRatio)

  // Stage 1.2: Nested Skill Effective Multiplier (Assistant Attack is excluded from multiplierBonus pool!)
  const multPool = isAssistantAttack ? 0 : Math.max(stats.multiplierBonus + scaleBonusPct, -1.0)
  const effectiveScale = trunc4(baseScale * rateMultiplier(multPool) + scaleFlatAdd)
  const stage1Base = trunc4(trunc4(postDefBase * effectiveScale) + flatSkillDamage)

  // Stage 1.3: General + Skill-Type Damage Pool
  const skillTypeBonus = getSkillTypeDmgBonus(stats, skillType, isAssistantAttack)
  const generalDmgMult = Math.max(0, rateMultiplier(stats.allDmg + skillTypeBonus + extraGeneralDmgPct))
  let cur = trunc4(stage1Base * generalDmgMult)

  // Stage 1.4: Element Damage Pool (Independent multiplier! Assistant Attack is excluded!)
  const elemBonus =
    isAssistantAttack || element === '无属性' ? 0 : (stats.elemDmg[element] ?? 0) + extraElemDmgPct
  const elemDmgMult = Math.max(0, rateMultiplier(elemBonus))
  cur = trunc4(cur * elemDmgMult)

  // Stage 1.5: Resistance Penetration vs Target Element Resistance (floor -100% -> 0x)
  const targetRes = element === '无属性' ? 0 : (enemy.resistances[element] ?? 0.1)
  const pen = element === '无属性' ? 0 : (stats.resPen[element] ?? 0) + extraResPenPct
  const resNetMult = 1 + Math.max(pen - targetRes, -1.0)
  cur = trunc4(cur * resNetMult)

  // Stage 1.7: Abnormal universal 50% damage reduction (element_abnormal & abnormal_dot)
  const isAbnormal = pipeline === 'element_abnormal' || pipeline === 'abnormal_dot'
  if (isAbnormal) {
    cur = trunc4(cur * Math.max(0, 1 - enemy.abnormalRes))
  }

  // Stage 1.8: Dual-track Crit vs Amplitude
  let nonCritVal = cur
  let critVal = cur
  let expectedVal = cur
  let critOrAmpMult = 1.0

  if (usesDefense) {
    const cr = clamp(stats.critRate, 0, 1)
    const netCritDmg = Math.max(0, stats.critDmg - enemy.critRes)
    const critFactor = rateMultiplier(netCritDmg)
    const nonBreakBonus = isStunned ? 0 :
      trunc4(cur * trunc4(nonBreakCoefficient * stats.stunDmgBonus + nonBreakExtraDmgPct))
    nonCritVal = cur + nonBreakBonus
    critVal = trunc4(cur * critFactor) + nonBreakBonus
    critOrAmpMult =
      isCrit === true ? critFactor : isCrit === false ? 1.0 : 1 + cr * netCritDmg
    expectedVal = isCrit === true ? critVal : isCrit === false ? nonCritVal :
      trunc4(cur * critOrAmpMult) + nonBreakBonus
  } else if (isAbnormal) {
    // Resonance Amplitude Track (Guide §2.4): p = clamp(ampRate - enemy.critRes, 0, 1)
    // Standard tier E[N]=2.0, Enhanced tier E[N]=3.0
    const p = clamp(stats.ampRate - enemy.critRes, 0, 1)
    const expectedSegments = useEnhancedAmplitude ? 3.0 : 2.0
    const singleSegMult = 1 + stats.ampMult
    critOrAmpMult = (1 - p) + expectedSegments * p * singleSegMult
    nonCritVal = cur
    critVal = trunc4(cur * expectedSegments * singleSegMult)
    expectedVal = trunc4(cur * critOrAmpMult)
  }

  // Stage 2: Stunned state switch & Parry (skipped by abnormal_dot)
  let stage2Mult = 1.0
  if (pipeline !== 'abnormal_dot') {
    if (isStunned) {
      stage2Mult = (1 + targetStunVulnerability) * (usesDefense ? targetDefenseLoss : 1)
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
  if (pipeline !== 'abnormal_dot') {
    const finalPct = stats.finalDmgPct + extraFinalDmgPct
    stage3FinalMult = Math.max(0, rateMultiplier(finalPct)) * modeMultiplier
    const applyStage3 = (v: number) => {
      let out = trunc4(v * stage3FinalMult) + stats.finalDmgFlat + modeFlatAdd
      if (blockReducePct > 0) {
        out = trunc4(out * Math.max(0, 1 - blockReducePct))
      }
      return out
    }
    nonCritVal = applyStage3(nonCritVal)
    critVal = applyStage3(critVal)
    expectedVal = applyStage3(expectedVal)
  }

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
    expectedDamage: finalizeDamage(applyTargetDamageTaken(expectedVal)),
    nonCritDamage: finalizeDamage(applyTargetDamageTaken(nonCritVal)),
    critDamage: finalizeDamage(applyTargetDamageTaken(critVal)),
  }
}

type ResonanceDamageInput = {
  element: ElementType
  triggerLevel: number
  triggerStats: StatMap
  teamAvgResonanceBurst: number
  enemy: EnemyDef
  isStunned: boolean
  overflowResonance: number
  targetDamageTakenPct?: number
  useEnhancedAmplitude?: boolean
}

export function getResonanceOverflowMultiplier(element: ElementType, overflowResonance: number): number {
  const spec = RESONANCE_SPECS[element]
  return spec.supportsOverflowBonus && overflowResonance > 0
    ? 1 + Math.floor(overflowResonance / 200) * 0.01 : 1
}

export function calculateResonanceHit(params: ResonanceDamageInput, scale: number): DamageBreakdown {
  return calculateHitDamage({
    pipeline: 'element_abnormal',
    attackerLevel: params.triggerLevel,
    sourceStat: params.triggerStats.atk,
    baseScale: scale * params.teamAvgResonanceBurst * getResonanceOverflowMultiplier(params.element, params.overflowResonance),
    element: params.element,
    skillType: 'AbnAttack',
    stats: params.triggerStats,
    enemy: params.enemy,
    isStunned: params.isStunned,
    targetDamageTakenPct: params.targetDamageTakenPct,
    useEnhancedAmplitude: params.useEnhancedAmplitude,
  })
}

/** Full Level-5 resonance damage with all hits landed (Guide §2.2–§2.4). */
export function calculateResonanceBurst(params: ResonanceDamageInput & { zeroDegreeHitCount?: number }): {
  effectName: string; breakdown: DamageBreakdown
} {
  const spec = RESONANCE_SPECS[params.element]
  const scales = params.element === '凝结' && params.zeroDegreeHitCount !== undefined
    ? Array.from({ length: params.zeroDegreeHitCount }, () => ZERO_DEGREE_HIT_SCALE)
    : spec.hits.map(([, scale]) => scale)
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
