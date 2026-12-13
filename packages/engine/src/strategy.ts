import {
  ACTIONS_BY_CHAR,
  ACTION_MAP,
  CATALYST_MAP,
  CHARACTER_MAP,
  REACTOR_MAX,
  REACTOR_PIP_COST,
  canAutoScheduleAction,
  createOpeningReactorEnergy,
  requiresChainSkillOnSwitch,
} from './catalog'
import { clamp } from './fixed'
import { isMotiveSkillCast } from './motiveBuffs'
import { computeTeamStats } from './stats'
import { addStunGain, estimateActionStunGain, getStunRecoveryEndTick } from './stun'
import { prepareMotiveChargeBonuses } from './ultimate'
import { getEffectiveDurationTicks, simulateTimeline } from './timeline'
import { createWeaponResources, weaponResourceWarning } from './weaponResources'
import type {
  ActionDef,
  CharacterComboDef,
  ComboStepRef,
  EnemyDef,
  FormulaConfig,
  RotationStep,
  StrategyCondition,
  StrategyRule,
  StrategySimulationResult,
  TeamMemberBuild,
  TeamStrategy,
} from './types'

function findActionByRef(charId: string, ref: ComboStepRef): ActionDef | null {
  if (ref.actionId) return ACTION_MAP.get(ref.actionId) ?? null
  const list = (ACTIONS_BY_CHAR.get(charId) ?? []).filter((a) => a.skillType === ref.skillType)
  if (!list.length) return null
  const idx = Math.max(0, Math.min(list.length - 1, (ref.index ?? 1) - 1))
  return list[idx]
}

/**
 * Fallback action sequences for the rule-based scheduler.
 */
export function getCombosForCharacter(characterId: string): CharacterComboDef[] {
  const ch = CHARACTER_MAP.get(characterId)
  if (!ch) return []
  const acts = (ACTIONS_BY_CHAR.get(characterId) ?? []).filter(canAutoScheduleAction)
  const basics = acts.filter((a) => a.skillType === 'BasicAttack')
  // Build legal A1 -> A2 -> A3 -> A4 chain using unpacked DT_Command links
  const starterBasic =
    basics.find((a) => a.name === '普攻 A1') ??
    basics.find((a) => a.isComboStarter && !a.name.includes('冲刺')) ??
    basics[0]
  const orderedBasicChain: ActionDef[] = []
  if (starterBasic) {
    orderedBasicChain.push(starterBasic)
    const used = new Set([starterBasic.id])
    for (let step = 0; step < 3; step++) {
      const prev = orderedBasicChain[orderedBasicChain.length - 1]
      const next = basics.find(
        (b) => !used.has(b.id) && b.requiredPrevSkillIds.includes(prev.skillId),
      )
      if (!next) break
      orderedBasicChain.push(next)
      used.add(next.id)
    }
  }
  const skills = acts.filter((a) => a.skillType === 'SelfSkill' && a.isComboStarter)
  const charges = acts.filter((a) => a.skillType === 'ChargeAttack' && a.isComboStarter)
  const ults = acts.filter((a) => a.skillType === 'Ultimate')
  const chains = acts.filter((a) => a.skillType === 'ChainSkill')
  const execs = acts.filter((a) => a.skillType === 'Execution')

  const combos: CharacterComboDef[] = []

  // 1. Burst Combo: Chain -> Skill -> Ult (if available)
  const burstSteps: ComboStepRef[] = []
  if (chains[0]) burstSteps.push({ skillType: 'ChainSkill', actionId: chains[0].id, label: chains[0].shortName })
  if (skills[0]) burstSteps.push({ skillType: 'SelfSkill', actionId: skills[0].id, label: skills[0].shortName })
  if (ults[0]) burstSteps.push({ skillType: 'Ultimate', actionId: ults[0].id, label: ults[0].shortName })
  if (burstSteps.length) {
    combos.push({
      id: `${characterId}_combo_burst`,
      characterId,
      name: `${ch.name}·爆发连招`,
      roleTag: 'burst',
      description: `奇袭/战技接绝技倾泻核心倍率（${burstSteps.map((s) => s.label).join(' → ')}）`,
      steps: burstSteps,
    })
  }

  // 2. Ult-only quick burst
  if (ults[0]) {
    combos.push({
      id: `${characterId}_combo_ult`,
      characterId,
      name: `${ch.name}·绝技释放`,
      roleTag: 'burst',
      description: `绝技就绪时直接释放并触发全队/自身增益`,
      steps: [{ skillType: 'Ultimate', actionId: ults[0].id, label: ults[0].shortName }],
    })
  }

  // 3. Chain-in Quickswap Combo: Chain -> Skill (or Charge)
  if (chains[0]) {
    const qsSteps: ComboStepRef[] = [{ skillType: 'ChainSkill', actionId: chains[0].id, label: chains[0].shortName }]
    if (skills[0]) qsSteps.push({ skillType: 'SelfSkill', actionId: skills[0].id, label: skills[0].shortName })
    else if (charges[0]) qsSteps.push({ skillType: 'ChargeAttack', actionId: charges[0].id, label: charges[0].shortName })
    combos.push({
      id: `${characterId}_combo_quickswap`,
      characterId,
      name: `${ch.name}·奇袭速切`,
      roleTag: 'opener',
      description: `消耗 1 格反应釜入场打奇袭技并衔接技能（${qsSteps.map((s) => s.label).join(' → ')}）`,
      steps: qsSteps,
    })
  }

  // 4. Stun / Execute Combo
  if (execs[0]) {
    const execSteps: ComboStepRef[] = [{ skillType: 'Execution', actionId: execs[0].id, label: execs[0].shortName }]
    if (skills[0]) execSteps.push({ skillType: 'SelfSkill', actionId: skills[0].id, label: skills[0].shortName })
    combos.push({
      id: `${characterId}_combo_execute`,
      characterId,
      name: `${ch.name}·处决回液滴`,
      roleTag: 'execute',
      description: `敌人晕眩时发动处决产出大量反应釜液滴并续接技能`,
      steps: execSteps,
    })
  }

  // 5. On-field Sustain Loop: legal A1..A4 + Charge or Skill
  const loopSteps: ComboStepRef[] = orderedBasicChain.map((b) => ({
    skillType: 'BasicAttack',
    actionId: b.id,
    label: b.shortName,
  }))
  if (charges[0]) loopSteps.push({ skillType: 'ChargeAttack', actionId: charges[0].id, label: charges[0].shortName })
  else if (skills[0]) loopSteps.push({ skillType: 'SelfSkill', actionId: skills[0].id, label: skills[0].shortName })
  if (loopSteps.length) {
    combos.push({
      id: `${characterId}_combo_loop`,
      characterId,
      name: `${ch.name}·站场主力循环`,
      roleTag: 'loop',
      description: `前台常规连段积攒绝技条、反应釜液滴与谐振值（${loopSteps.map((s) => s.label).join(' → ')}）`,
      steps: loopSteps,
    })
  }

  // 6. Skill tap
  if (skills[0]) {
    combos.push({
      id: `${characterId}_combo_skill`,
      characterId,
      name: `${ch.name}·技能点放`,
      roleTag: 'stun',
      description: `战技冷却就绪时释放削韧与积攒资源`,
      steps: [{ skillType: 'SelfSkill', actionId: skills[0].id, label: skills[0].shortName }],
    })
  }

  return combos
}

function scoreMainDpsPriority(member: TeamMemberBuild): number {
  const ch = member.characterId ? CHARACTER_MAP.get(member.characterId) : null
  if (!ch) return -1
  const profWeight: Record<string, number> = { 英雄: 100, 凶手: 95, 亡者: 85, 护卫: 65, 救星: 55, 证人: 50 }
  return (profWeight[ch.profession] ?? 60) + ch.rarity * 10 + member.constellation * 3
}

/**
 * Generates 3 inspectable, human-readable strategy tables tailored to any 4-character squad:
 *  1) 眩晕处决爆发轴 (Stun & Execute Burst)
 *  2) 奇袭速切轮转轴 (Quickswap Reactor Chain)
 *  3) 主C常驻续航轴 (Hypercarry On-Field Loop)
 */
export function generateDefaultStrategiesForTeam(
  team: TeamMemberBuild[],
  targetDurationSec = 60,
): TeamStrategy[] {
  const valid = team.filter((m) => m.characterId && CHARACTER_MAP.has(m.characterId))
  if (!valid.length) return []

  const ranked = [...valid].sort((a, b) => scoreMainDpsPriority(b) - scoreMainDpsPriority(a))
  const mainDps = ranked[0]
  const subDps = ranked[1] ?? mainDps
  const supports = ranked.slice(1)

  const pickCombo = (m: TeamMemberBuild, suffix: string): string | undefined => {
    const list = getCombosForCharacter(m.characterId!)
    return list.find((c) => c.id.endsWith(suffix))?.id ?? list[0]?.id
  }

  const chName = (m: TeamMemberBuild) => CHARACTER_MAP.get(m.characterId!)?.name ?? `位置${m.slot + 1}`

  // Strategy 1: Stun & Execute Burst
  const stunRules: StrategyRule[] = []
  let p = 1
  // Execute on stun
  stunRules.push({
    id: `r_stun_exec`,
    priority: p++,
    enabled: true,
    phase: 'stun_window',
    slot: subDps.slot,
    conditions: [{ type: 'enemy_stunned' }],
    comboId: pickCombo(subDps, '_combo_execute'),
    cancelPolicy: 'immediate_switch',
    note: `敌人进入晕眩后由 ${chName(subDps)} 发动处决产出大量反应釜液滴`,
  })
  // Main DPS Ult during stun or whenever ready
  stunRules.push({
    id: `r_main_ult_stun`,
    priority: p++,
    enabled: true,
    phase: 'stun_window',
    slot: mainDps.slot,
    conditions: [{ type: 'enemy_stunned' }, { type: 'ult_ready' }],
    comboId: pickCombo(mainDps, '_combo_ult'),
    cancelPolicy: 'immediate_switch',
    note: `${chName(mainDps)} 趁晕眩易伤窗口倾泻绝技`,
  })
  // Support Ults when ready
  for (const sup of supports) {
    stunRules.push({
      id: `r_sup_ult_${sup.slot}`,
      priority: p++,
      enabled: true,
      phase: 'normal',
      slot: sup.slot,
      conditions: [{ type: 'ult_ready' }],
      comboId: pickCombo(sup, '_combo_ult'),
      cancelPolicy: 'finish_action',
      note: `${chName(sup)} 绝技就绪立刻切出挂全队增益/回反应釜`,
    })
  }
  // Main DPS Ult outside stun if ready
  stunRules.push({
    id: `r_main_ult_normal`,
    priority: p++,
    enabled: true,
    phase: 'normal',
    slot: mainDps.slot,
    conditions: [{ type: 'ult_ready' }],
    comboId: pickCombo(mainDps, '_combo_ult'),
    cancelPolicy: 'finish_action',
    note: `${chName(mainDps)} 绝技就绪释放避免溢能`,
  })
  // Chain quickswap when reactor >= 1 pip for ALL teammates (so every support triggers catalysts & buffs!)
  for (const sup of supports) {
    stunRules.push({
      id: `r_chain_sup_${sup.slot}`,
      priority: p++,
      enabled: true,
      phase: 'normal',
      slot: sup.slot,
      conditions: [{ type: 'reactor_pips_at_least', value: 1 }, { type: 'skill_cd_ready' }],
      comboId: pickCombo(sup, '_combo_quickswap'),
      cancelPolicy: 'finish_action',
      note: `反应釜满 1 格且战技就绪时切 ${chName(sup)} 奇袭触发催化剂并打技能`,
    })
  }
  stunRules.push({
    id: `r_chain_main`,
    priority: p++,
    enabled: true,
    phase: 'normal',
    slot: mainDps.slot,
    conditions: [{ type: 'reactor_pips_at_least', value: 1 }],
    comboId: pickCombo(mainDps, '_combo_quickswap'),
    cancelPolicy: 'finish_action',
    note: `反应釜满 1 格切回 ${chName(mainDps)} 打奇袭爆发`,
  })
  // Main DPS skill CD ready
  stunRules.push({
    id: `r_main_skill`,
    priority: p++,
    enabled: true,
    phase: 'normal',
    slot: mainDps.slot,
    conditions: [{ type: 'skill_cd_ready' }],
    comboId: pickCombo(mainDps, '_combo_skill'),
    cancelPolicy: 'finish_action',
    note: `${chName(mainDps)} 战技 CD 好即放`,
  })
  // Fallback loop
  stunRules.push({
    id: `r_fallback`,
    priority: p++,
    enabled: true,
    phase: 'fallback',
    slot: mainDps.slot,
    conditions: [{ type: 'always' }],
    comboId: pickCombo(mainDps, '_combo_loop'),
    cancelPolicy: 'finish_action',
    note: `${chName(mainDps)} 常驻站场连段积攒能量与谐振值`,
  })

  // Strategy 2: Quickswap Reactor Chain (rotate all 4 members aggressively via 奇袭技)
  const qsRules: StrategyRule[] = []
  let q = 1
  qsRules.push({
    id: 'qs_exec',
    priority: q++,
    enabled: true,
    phase: 'stun_window',
    slot: mainDps.slot,
    conditions: [{ type: 'enemy_stunned' }],
    comboId: pickCombo(mainDps, '_combo_execute'),
    cancelPolicy: 'immediate_switch',
    note: `${chName(mainDps)} 处决收割并回收 1+ 格反应釜`,
  })
  for (const m of ranked) {
    qsRules.push({
      id: `qs_ult_${m.slot}`,
      priority: q++,
      enabled: true,
      phase: 'normal',
      slot: m.slot,
      conditions: [{ type: 'ult_ready' }],
      comboId: pickCombo(m, '_combo_ult'),
      cancelPolicy: 'finish_action',
      note: `${chName(m)} 绝技就绪立刻释放`,
    })
  }
  for (const m of ranked) {
    qsRules.push({
      id: `qs_chain_${m.slot}`,
      priority: q++,
      enabled: true,
      phase: 'normal',
      slot: m.slot,
      conditions: [{ type: 'reactor_pips_at_least', value: 1 }, { type: 'skill_cd_ready' }],
      comboId: pickCombo(m, '_combo_quickswap'),
      cancelPolicy: 'finish_action',
      note: `有 1 格反应釜时切 ${chName(m)} 奇袭技 + 战技轮切`,
    })
  }
  qsRules.push({
    id: 'qs_fallback',
    priority: q++,
    enabled: true,
    phase: 'fallback',
    slot: mainDps.slot,
    conditions: [{ type: 'always' }],
    comboId: pickCombo(mainDps, '_combo_loop'),
    cancelPolicy: 'finish_action',
    note: `${chName(mainDps)} 站场补能量与谐振`,
  })

  // Strategy 3: Hypercarry On-Field Loop (maximize main DPS field time)
  const hcRules: StrategyRule[] = [
    {
      id: 'hc_exec',
      priority: 1,
      enabled: true,
      phase: 'stun_window',
      slot: mainDps.slot,
      conditions: [{ type: 'enemy_stunned' }],
      comboId: pickCombo(mainDps, '_combo_execute'),
      cancelPolicy: 'immediate_switch',
      note: `主 C ${chName(mainDps)} 处决并续接爆发`,
    },
    ...supports.map((sup, idx): StrategyRule => ({
      id: `hc_sup_ult_${sup.slot}`,
      priority: 2 + idx,
      enabled: true,
      phase: 'normal',
      slot: sup.slot,
      conditions: [{ type: 'ult_ready' }],
      comboId: pickCombo(sup, '_combo_ult'),
      cancelPolicy: 'finish_action',
      note: `辅助 ${chName(sup)} 仅在绝技满时速切释放`,
    })),
    {
      id: 'hc_main_ult',
      priority: 10,
      enabled: true,
      phase: 'normal',
      slot: mainDps.slot,
      conditions: [{ type: 'ult_ready' }],
      comboId: pickCombo(mainDps, '_combo_ult'),
      cancelPolicy: 'finish_action',
      note: `主 C ${chName(mainDps)} 绝技倾泻`,
    },
    {
      id: 'hc_main_skill',
      priority: 11,
      enabled: true,
      phase: 'normal',
      slot: mainDps.slot,
      conditions: [{ type: 'skill_cd_ready' }],
      comboId: pickCombo(mainDps, '_combo_skill'),
      cancelPolicy: 'finish_action',
      note: `主 C ${chName(mainDps)} 战技 CD 就绪释放`,
    },
    {
      id: 'hc_main_loop',
      priority: 12,
      enabled: true,
      phase: 'fallback',
      slot: mainDps.slot,
      conditions: [{ type: 'always' }],
      comboId: pickCombo(mainDps, '_combo_loop'),
      cancelPolicy: 'finish_action',
      note: `主 C ${chName(mainDps)} 持续站场最大化输出占比`,
    },
  ]

  return [
    {
      id: 'strat_stun_burst',
      name: '眩晕处决爆发轴',
      archetype: 'stun_burst',
      description: '优先推进破韧进入 5s 晕眩易伤窗口，处决回收大量液滴后衔接主 C 绝技与奇袭爆发。',
      targetDurationSec,
      rules: stunRules,
    },
    {
      id: 'strat_quickswap',
      name: '奇袭速切轮转轴',
      archetype: 'quickswap_chain',
      description: '反应釜满 1 格即高频切人打奇袭技+战技，最大化全队谐振频率与绝技回转。',
      targetDurationSec,
      rules: qsRules,
    },
    {
      id: 'strat_hypercarry',
      name: '主C常驻续航轴',
      archetype: 'hypercarry_loop',
      description: '辅助仅在绝技满时速切挂增益，将绝大部分前台时间留给主 C 持续连招。',
      targetDurationSec,
      rules: hcRules,
    },
  ]
}

/**
 * Pure frontend JS/TS strategy simulator.
 * Evaluates the inspectable priority rule table tick-by-tick, expands combos into concrete RotationSteps,
 * and runs the exact same simulateTimeline() engine for 100% consistent damage & resource results!
 */
export function simulateStrategy(
  team: TeamMemberBuild[],
  strategy: TeamStrategy,
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
): StrategySimulationResult {
  const { members } = computeTeamStats(team, enemy)
  const motiveCharge = prepareMotiveChargeBonuses(team)
  const targetTicks = Math.max(50, Math.round(strategy.targetDurationSec * 10))
  const weapon = createWeaponResources(team)
  const resourceBlocked = (action: ActionDef, slot: number) =>
    Boolean(weaponResourceWarning(action, {
      primary: weapon.values.primary[slot],
      secondary: weapon.values.secondary[slot],
      auxiliary: weapon.values.auxiliary[slot], reserve: weapon.values.reserve[slot],
    }))

  // Lightweight mirror state for fast deterministic scheduling decisions
  const slotUlt = [0, 0, 0, 0]
  const slotUltMax = [100, 100, 100, 100]
  const slotCooldowns: Array<Record<string, number>> = [{}, {}, {}, {}]
  const slotStunBlockUntil = [0, 0, 0, 0]
  const teamElements = new Set<string>()
  for (const m of team) {
    const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
    if (ch && m.slot >= 0 && m.slot < 4) {
      slotUltMax[m.slot] = ch.ultMax
      // 假想实验开局全队 4 人绝技满能
      slotUlt[m.slot] = enemy.initialFullUlt ? ch.ultMax : 0
      teamElements.add(ch.element)
    }
  }

  const slotReactor = createOpeningReactorEnergy(team, formulaConfig)
  let enemyStun = 0
  let enemyStunnedUntilTick = -1
  let executionReadyTick = 0
  let executedInCurrentStun = false
  let activeSlot = team.find((m) => m.characterId)?.slot ?? 0
  let curTick = 0
  let stepSeq = 1

  const enabledRules = [...strategy.rules]
    .filter((r) => r.enabled)
    .sort((a, b) => a.priority - b.priority)

  const steps: RotationStep[] = []
  const ruleHits: Record<string, number> = {}

  const resolveRuleActions = (rule: StrategyRule): ActionDef[] => {
    const member = team.find((m) => m.slot === rule.slot)
    if (!member?.characterId) return []
    if (rule.actionId) {
      const act = ACTION_MAP.get(rule.actionId)
      return act && canAutoScheduleAction(act) ? [act] : []
    }
    if (rule.comboId) {
      const combos = getCombosForCharacter(member.characterId)
      const combo = combos.find((c) => c.id === rule.comboId)
      if (!combo) return []
      return combo.steps
        .map((ref) => findActionByRef(member.characterId!, ref))
        .filter((a): a is ActionDef => a !== null && canAutoScheduleAction(a))
    }
    return []
  }

  const checkCondition = (cond: StrategyCondition, rule: StrategyRule): boolean => {
    const isStunned = curTick < getStunRecoveryEndTick(enemy, enemyStunnedUntilTick)
    switch (cond.type) {
      case 'always':
        return true
      case 'enemy_stunned':
        return isStunned
      case 'enemy_stun_ratio_below':
        return enemyStun / enemy.maxStun < (cond.value ?? 0.9)
      case 'reactor_pips_at_least':
        return slotReactor[activeSlot] >= (cond.value ?? 1) * REACTOR_PIP_COST
      case 'ult_ready':
        return slotUlt[rule.slot] >= slotUltMax[rule.slot] && curTick >= (slotCooldowns[rule.slot].Ultimate ?? 0)
      case 'skill_cd_ready':
        return curTick >= (slotCooldowns[rule.slot].SelfSkill ?? 0)
      case 'time_below':
        return curTick < (cond.value ?? 10) * 10
      default:
        return true
    }
  }

  let safetyGuard = 0
  while (curTick < targetTicks && safetyGuard < 500) {
    safetyGuard += 1
    weapon.advanceThrough(curTick)
    if (enemyStunnedUntilTick >= 0 && curTick >= getStunRecoveryEndTick(enemy, enemyStunnedUntilTick)) {
      enemyStunnedUntilTick = -1
      enemyStun = 0
      executedInCurrentStun = false
    }

    let pickedRule: StrategyRule | null = null
    let pickedActions: ActionDef[] = []

    for (const rule of enabledRules) {
      const member = team.find((m) => m.slot === rule.slot)
      if (!member?.characterId) continue
      if (!rule.conditions.every((c) => checkCondition(c, rule))) continue

      const acts = resolveRuleActions(rule)
      if (!acts.length) continue
      const first = acts[0]
      if (first.skillType !== 'ChainSkill' && requiresChainSkillOnSwitch(activeSlot, rule.slot, slotReactor[activeSlot])) continue
      if (resourceBlocked(first, rule.slot)) continue

      // Prevent picking ChainSkill if already on-field with same char (unless only 1 char) or lacking reactor
      if (first.skillType === 'ChainSkill') {
        if (slotReactor[activeSlot] < first.reactorCost) continue
        if (activeSlot === rule.slot && team.filter((m) => m.characterId).length > 1) continue
      }
      if (first.skillType === 'Execution') {
        const isStunned = enemyStunnedUntilTick >= 0 && curTick < enemyStunnedUntilTick
        if (!isStunned || executedInCurrentStun || curTick < executionReadyTick) continue
      }
      if (first.ultCost > 0 && (slotUlt[rule.slot] < slotUltMax[rule.slot] || curTick < (slotCooldowns[rule.slot].Ultimate ?? 0))) {
        continue
      }
      if (first.skillType === 'SelfSkill' && curTick < (slotCooldowns[rule.slot].SelfSkill ?? 0)) {
        continue
      }

      pickedRule = rule
      pickedActions = acts
      break
    }

    if (!pickedRule || !pickedActions.length) {
      curTick += 5
      continue
    }

    ruleHits[pickedRule.id] = (ruleHits[pickedRule.id] ?? 0) + 1
    for (const act of pickedActions) {
      if (curTick >= targetTicks) break
      weapon.advanceThrough(curTick)
      if (resourceBlocked(act, pickedRule.slot)) break
      if (enemyStunnedUntilTick >= 0 && curTick >= getStunRecoveryEndTick(enemy, enemyStunnedUntilTick)) {
        enemyStunnedUntilTick = -1
        enemyStun = 0
        executedInCurrentStun = false
      }
      const isStunned = curTick < getStunRecoveryEndTick(enemy, enemyStunnedUntilTick)
      if (act.ultCost > 0 && slotUlt[pickedRule.slot] < slotUltMax[pickedRule.slot]) continue
      const reactorPayer = act.skillType === 'ChainSkill' ? activeSlot : pickedRule.slot
      if (act.reactorCost > slotReactor[reactorPayer]) continue
      if (act.skillType === 'ChainSkill' && activeSlot === pickedRule.slot && team.filter((m) => m.characterId).length > 1) continue
      if (act.skillType === 'Execution' && (curTick >= enemyStunnedUntilTick || executedInCurrentStun || curTick < executionReadyTick)) continue
      if (act.cooldownTicks > 0 && curTick < (slotCooldowns[pickedRule.slot][act.skillType] ?? 0)) continue

      const dur = getEffectiveDurationTicks(act, formulaConfig)
      if (curTick + dur > targetTicks) {
        curTick = targetTicks
        break
      }
      steps.push({
        id: `auto_${stepSeq++}`,
        slot: pickedRule.slot,
        actionId: act.id,
        startTick: curTick,
        matchedRuleId: pickedRule.id,
        matchedRuleLabel: `P${pickedRule.priority} · ${pickedRule.note}`,
        comboId: pickedRule.comboId,
      })

      // Update lightweight scheduler state
      activeSlot = pickedRule.slot
      weapon.setActiveSlot(activeSlot)
      weapon.apply(act, pickedRule.slot, curTick, dur)
      if (act.reactorCost > 0) slotReactor[reactorPayer] -= act.reactorCost
      if (act.skillType === 'ChainSkill') {
        const curBuild = team.find((m) => m.slot === pickedRule.slot)
        for (const catId of curBuild?.catalystIds ?? []) {
          const cat = CATALYST_MAP.get(catId)
          if (!cat || (cat.element !== '通用' && !teamElements.has(cat.element))) continue
          if (cat.effects.reactorRefundPct) {
            slotReactor[reactorPayer] = clamp(
              slotReactor[reactorPayer] + REACTOR_PIP_COST * cat.effects.reactorRefundPct, 0, REACTOR_MAX,
            )
          }
          if (cat.effects.blockStunAndResonance) {
            slotStunBlockUntil[pickedRule.slot] = Math.max(slotStunBlockUntil[pickedRule.slot], curTick + Math.round(cat.durationSec * 10))
          }
        }
      }
      if (act.ultCost > 0) slotUlt[pickedRule.slot] = 0
      if (act.cooldownTicks > 0) slotCooldowns[pickedRule.slot][act.skillType] = curTick + act.cooldownTicks
      if (act.skillType === 'Execution') {
        executedInCurrentStun = true
        executionReadyTick = curTick + Math.round((enemy.executionCooldownSec ?? 0) * 10)
        // 处决期间眩晕条完全锁定暂停倒计时（与 timeline.ts 一致）
        enemyStunnedUntilTick += dur
      }

      slotReactor[pickedRule.slot] = clamp(slotReactor[pickedRule.slot] + act.reactorGain, 0, REACTOR_MAX)
      const computed = members.get(pickedRule.slot)
      if (isMotiveSkillCast(act)) motiveCharge.onSkill(pickedRule.slot, curTick)
      if (act.ultGain > 0 && computed) {
        slotUlt[pickedRule.slot] = clamp(
          slotUlt[pickedRule.slot] + act.ultGain * (computed.stats.ultChargeEff + motiveCharge.at(pickedRule.slot, curTick)),
          0,
          slotUltMax[pickedRule.slot],
        )
        if (formulaConfig.offFieldUltShareRatio > 0) {
          // 2026/12/06 §4.2.3: 后台统一分摊 50% 未缩放基础充能，零效率放大隔离
          const offFieldGain = act.ultGain * formulaConfig.offFieldUltShareRatio
          for (const m of team) {
            if (m.characterId && m.slot !== pickedRule.slot) {
              slotUlt[m.slot] = clamp(
                slotUlt[m.slot] + offFieldGain,
                0,
                slotUltMax[m.slot],
              )
            }
          }
        }
      }
      if (!isStunned && act.stunGain > 0 && computed && curTick >= slotStunBlockUntil[pickedRule.slot]) {
        const gain = estimateActionStunGain(act, computed.stats.stunGainRate ?? 0, enemy)
        enemyStun = addStunGain(enemyStun, gain, enemy.maxStun)
        if (enemyStun >= enemy.maxStun) {
          const stunStart = curTick + dur
          if (executionReadyTick > stunStart) {
            executionReadyTick = Math.max(stunStart, executionReadyTick - Math.round((enemy.executionStunReductionSec ?? 0) * 10))
          }
          enemyStunnedUntilTick = curTick + dur + Math.round(enemy.stunDurationSec * 10)
          executedInCurrentStun = false
        }
      }

      curTick += dur
      // Allow higher-priority stun_window rules to interrupt fallback loops mid-combo!
      if (pickedRule.phase === 'fallback' && enemyStunnedUntilTick >= 0 && curTick < enemyStunnedUntilTick) {
        break
      }
    }
  }

  const timeline = simulateTimeline(team, steps, enemy, formulaConfig)
  return { strategy, steps, timeline, ruleHits }
}

/** Run all candidate strategies for a team and sort by simulated DPS descending. */
export function evaluateTeamStrategies(
  team: TeamMemberBuild[],
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  targetDurationSec = 60,
): StrategySimulationResult[] {
  const strategies = generateDefaultStrategiesForTeam(team, targetDurationSec)
  const candidates = strategies.map((strat) => simulateStrategy(team, strat, enemy, formulaConfig))
  return candidates.sort((a, b) => b.timeline.dps - a.timeline.dps)
}
