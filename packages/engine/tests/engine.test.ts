import { describe, expect, it } from 'vitest'
import {
  CHARACTERS,
  CHARACTER_MAP,
  ENEMY_MAP,
  MOTIVES,
  MOTIVE_MAP,
  calculateHitDamage,
  calculateResonanceBurst,
  computeDefenseRatio,
  computeTeamInvestmentCost,
  computeTeamStats,
  createDefaultFormulaConfig,
  createDefaultTeam,
  createStarterPlayerBox,
  createZeroElemMap,
  evaluateTeamStrategies,
  getAllowedForegroundActionsAtTick,
  getDefaultEnemy,
  getHudStateAtTick,
  optimizeFromPlayerBox,
  rankLoadoutForSlot,
  simulateTimeline,
  trunc4,
} from '../src/index'
import type { EnemyDef, StatMap } from '../src/types'

function makeBaseStats(overrides: Partial<StatMap> = {}): StatMap {
  return {
    hp: 5000,
    atk: 1000,
    def: 500,
    baseHp: 5000,
    baseAtk: 1000,
    baseDef: 500,
    hpPct: 0,
    atkPct: 0,
    defPct: 0,
    flatHp: 0,
    flatAtk: 0,
    flatDef: 0,
    critRate: 0.05,
    critDmg: 0.5,
    ampRate: 0.05,
    ampMult: 0.5,
    stunDmgBonus: 0.3,
    ultChargeEff: 1.0,
    breakBoost: 100,
    allDmg: 0,
    basicDmg: 0,
    chargeDmg: 0,
    skillDmg: 0,
    ultDmg: 0,
    chainDmg: 0,
    execDmg: 0,
    assistantDmg: 0,
    multiplierBonus: 0,
    finalDmgPct: 0,
    finalDmgFlat: 0,
    defIgnore: 0,
    resPen: {},
    elemDmg: createZeroElemMap(),
    resonanceBurst: 1.0,
    dropletEff: 0,
    ...overrides,
  }
}

describe('Golden Verification Cases from 《白银之城数据机制导论》(2026/12/05)', () => {
  it('Case 1: Lv.70 5-Ascension 库拉蒂 exact hidden-decimal panel & single hit = 3670', () => {
    const charAtk = trunc4(441 * 1.0883) // 479.9403
    const motiveAtk = trunc4(378 * 1.0345) // 391.0410
    const baseAtk = trunc4(charAtk + motiveAtk) // 870.9813
    const flatAtk = trunc4(162 * 1.2 + 3255 * 0.085) // 471.0750
    const extraAtk = trunc4(baseAtk * 0.34 + flatAtk) // 767.2086
    const panelAtk = trunc4(baseAtk + extraAtk) // 1638.1899

    expect(Math.floor(panelAtk)).toBe(1638)
    expect(panelAtk).toBe(1638.1899)

    const dummy = ENEMY_MAP.get('dummy_zero_def')!
    const res = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 70,
      sourceStat: panelAtk,
      baseScale: 2.24,
      element: '凝结',
      skillType: 'SelfSkill',
      stats: makeBaseStats({ atk: panelAtk }),
      enemy: dummy,
      isCrit: false,
    })
    expect(res.nonCritDamage).toBe(3670)
  })

  it('Case 2: Lv.80 6-Ascension 厄什栗 full 3-stage direct pipeline = 3586 (Lv.80) & 3677 (假想实验 Lv.75)', () => {
    const baseAtk = trunc4(453 * 1.25 + 420 * 1.1875) // 1065.0000
    const flatAtk = trunc4(162 * 1.4 + 3255 * 0.1) // 552.3000
    const extraAtk = trunc4(baseAtk * 0.45 + flatAtk) // 1031.5500
    const panelAtk = trunc4(baseAtk + extraAtk) // 2096.5500

    expect(Math.floor(panelAtk)).toBe(2096)
    expect(panelAtk).toBe(2096.55)

    const stats = makeBaseStats({
      atk: panelAtk,
      critDmg: 0.5,
      multiplierBonus: 0.15,
      allDmg: 0.1,
      finalDmgPct: 0.12,
      elemDmg: { ...createZeroElemMap(), 燃烧: 0.31 },
    })

    const enemy80 = ENEMY_MAP.get('standard_boss_80')!
    const res80 = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: panelAtk,
      baseScale: 1.365,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemy80,
      isCrit: true,
    })
    expect(res80.defenseRatio).toBe(0.5)
    expect(res80.critDamage).toBe(3586)

    const enemyThoughtExp = ENEMY_MAP.get('thought_exp_max')!
    const res75 = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: panelAtk,
      baseScale: 1.365,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemyThoughtExp,
      isCrit: true,
    })
    expect(res75.defenseRatio).toBe(0.5128)
    expect(res75.critDamage).toBe(3677)
  })

  it('Case 3: Normal Direct flat damage (232,187) vs True Damage pipeline bypass (1,064)', () => {
    const enemy80 = ENEMY_MAP.get('standard_boss_80')!
    const stats = makeBaseStats({
      atk: 2000,
      critDmg: 0.5,
      allDmg: 0.6,
      finalDmgPct: 0.5,
      elemDmg: { ...createZeroElemMap(), 燃烧: 0.3 },
    })

    const direct = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: 2000,
      baseScale: 1.125,
      flatSkillDamage: 54000,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemy80,
      isCrit: true,
    })
    expect(direct.critDamage).toBe(232187)

    const trueDmg = calculateHitDamage({
      pipeline: 'true_damage',
      attackerLevel: 80,
      sourceStat: 2000,
      baseScale: 0,
      flatSkillDamage: 1064,
      element: '燃烧',
      skillType: 'BasicAttack',
      stats,
      enemy: enemy80,
      isCrit: true,
    })
    expect(trueDmg.expectedDamage).toBe(1064)
  })

  it('Assistant Attack excludes both multiplierBonus and elementDmg pools (Guide §1.5)', () => {
    const dummy = ENEMY_MAP.get('dummy_zero_def')!
    const stats = makeBaseStats({
      atk: 1000,
      multiplierBonus: 0.5,
      allDmg: 0.2,
      assistantDmg: 0.3,
      elemDmg: { ...createZeroElemMap(), 燃烧: 0.4 },
    })
    const res = calculateHitDamage({
      pipeline: 'normal_direct',
      attackerLevel: 80,
      sourceStat: 1000,
      baseScale: 1.0,
      element: '燃烧',
      skillType: 'AssistantAttack',
      isAssistantAttack: true,
      stats,
      enemy: dummy,
      isCrit: false,
    })
    // Should be 1000 * 1.0 * (1 + 0.2 + 0.3) = 1500 (no +50% scale bonus, no +40% fire bonus)
    expect(res.effectiveScale).toBe(1.0)
    expect(res.elemDmgMult).toBe(1.0)
    expect(res.nonCritDamage).toBe(1500)
  })

  it('Defense curve matches Guide §1.6 table across DEF 0~2000 & DefIgnore 0~50%', () => {
    expect(computeDefenseRatio(80, 950, 0).ratio).toBe(0.5128)
    expect(computeDefenseRatio(80, 950, 0.2).ratio).toBe(0.5681)
    expect(computeDefenseRatio(80, 950, 0.5).ratio).toBe(0.6779)
    expect(computeDefenseRatio(80, 1000, 0.5).ratio).toBe(0.6666)
    expect(computeDefenseRatio(80, 2000, 0.5).ratio).toBe(0.5)
  })

  it('Resonance & Amplitude discrete expectation matches Guide §2.4', () => {
    const enemy: EnemyDef = ENEMY_MAP.get('standard_boss_80')!
    const stats = makeBaseStats({ atk: 2000, ampRate: 0.5, ampMult: 0.5 })
    const resStd = calculateResonanceBurst({
      element: '燃烧',
      triggerLevel: 80,
      triggerStats: stats,
      teamAvgResonanceBurst: 1.0,
      enemy,
      isStunned: false,
      overflowResonance: 0,
      useEnhancedAmplitude: false,
    })
    // Standard tier at p=0.5, m=0.5 => (1 - 0.5) + 2 * 0.5 * 1.5 = 2.0x
    expect(resStd.breakdown.defenseRatio).toBe(1.0)
    expect(resStd.breakdown.critOrAmpMult).toBeCloseTo(2.0, 5)
    expect(resStd.breakdown.expectedDamage).toBeGreaterThan(0)
  })
})

describe('Data Sync, Timeline Simulation, Strategy Engine & Local Box Optimizer', () => {
  it('loaded all 15 playable characters and real actions', () => {
    expect(CHARACTERS.length).toBe(15)
  })

  it('runs strategy-driven auto-rotation and produces matching timeline HUD snapshots', () => {
    const team = createDefaultTeam()
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()

    const results = evaluateTeamStrategies(team, enemy, config, 45)
    expect(results.length).toBe(3)
    const best = results[0]
    expect(best.steps.length).toBeGreaterThan(10)
    expect(best.timeline.dps).toBeGreaterThan(0)
    expect(best.timeline.phaseTransitionActive).toBe(true)
    expect(best.steps[0].matchedRuleId).toBeTruthy()

    // Re-running manual timeline on generated steps yields identical DPS
    const manual = simulateTimeline(team, best.steps, enemy, config)
    expect(manual.dps).toBe(best.timeline.dps)
    expect(manual.totalDamage).toBe(best.timeline.totalDamage)

    // Central Top HUD cursor lookup works across ticks
    const midHud = getHudStateAtTick(manual, 200)
    expect(midHud).not.toBeNull()
    expect(midHud!.enemyMaxStun).toBe(enemy.maxStun)
    expect(midHud!.reactorMax).toBe(200)
  })

  it('optimizes Top-K teams & strategies from local player box in pure JS', () => {
    const box = createStarterPlayerBox()
    const res = optimizeFromPlayerBox({
      box,
      enemyId: 'thought_exp_max',
      lockedCharacterIds: ['1001'],
      bannedCharacterIds: [],
      targetDurationSec: 40,
      enforceUniqueGear: true,
      topK: 4,
      formulaConfig: createDefaultFormulaConfig(),
    })

    expect(res.candidates.length).toBeGreaterThan(0)
    expect(res.candidates.length).toBeLessThanOrEqual(4)
    // Locked character 1001 must appear in every candidate
    for (const c of res.candidates) {
      expect(c.team.some((m) => m.characterId === '1001')).toBe(true)
    }
    // Candidates are sorted by DPS descending
    for (let i = 1; i < res.candidates.length; i++) {
      expect(res.candidates[i - 1].timeline.dps).toBeGreaterThanOrEqual(res.candidates[i].timeline.dps)
    }
  }, 15000)

  it('filters insertable foreground actions strictly by cursor state & unpacked DT_Command combo chain', () => {
    const team = createDefaultTeam()
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()

    // Battle starts at 0 reactor energy and defaults to 100% team-wide ult energy sharing!
    expect(config.offFieldUltShareRatio).toBe(1.0)
    const emptySim = simulateTimeline(team, [], enemy, config)
    expect(getHudStateAtTick(emptySim, 0)?.reactorEnergy).toBe(0)

    // At t=0: Ult is not full, Enemy is not stunned, Reactor is 0, AND A2 must be blocked before A1!
    const itemsAtZero = getAllowedForegroundActionsAtTick(team, [], enemy, config, 0, 0)
    const ult = itemsAtZero.find((i) => i.action.skillType === 'Ultimate')
    const exec = itemsAtZero.find((i) => i.action.skillType === 'Execution')
    const chain = itemsAtZero.find((i) => i.action.skillType === 'ChainSkill')
    const a1 = itemsAtZero.find((i) => i.action.name === '普攻 A1')
    const a2 = itemsAtZero.find((i) => i.action.name === '普攻 A2')
    const a3 = itemsAtZero.find((i) => i.action.name === '普攻 A3')

    expect(ult?.allowed).toBe(false)
    expect(exec?.allowed).toBe(false)
    expect(chain?.allowed).toBe(false)
    expect(a1?.allowed).toBe(true)
    expect(a2?.allowed).toBe(false)
    expect(a3?.allowed).toBe(false)

    // Immediately after casting A1 (slot 0), A2 unlocks as combo follow-up while A3 stays locked!
    const afterA1 = getAllowedForegroundActionsAtTick(
      team,
      [{ id: 's1', slot: 0, actionId: a1!.action.id, startTick: 0 }],
      enemy,
      config,
      0,
      a1!.durationTicks,
    )
    const a2After = afterA1.find((i) => i.action.name === '普攻 A2')
    const a3After = afterA1.find((i) => i.action.name === '普攻 A3')
    expect(a2After?.allowed).toBe(true)
    expect(a2After?.isComboFollowUp).toBe(true)
    expect(a3After?.allowed).toBe(false)
  })

  it('matches motive professions accurately and keeps default builds under 100% crit rate', () => {
    const profs = new Set(MOTIVES.map((m) => m.profession))
    expect(profs.size).toBe(6)

    const team = createDefaultTeam()
    const stats = computeTeamStats(team, getDefaultEnemy())
    for (const m of team) {
      const ch = CHARACTER_MAP.get(m.characterId!)!
      const motive = MOTIVE_MAP.get(m.motiveId!)!
      expect(motive.profession).toBe(ch.profession)
      const computed = stats.members.get(m.slot)!
      expect(computed.stats.critRate).toBeLessThanOrEqual(1.0)
    }
  })

  it('ranks single-character motives, suits, revelations and substats accurately', () => {
    const team = createDefaultTeam()
    const enemy = getDefaultEnemy()
    const config = createDefaultFormulaConfig()
    const bestStrat = evaluateTeamStrategies(team, enemy, config, 30)[0]
    const rank = rankLoadoutForSlot({
      team,
      slot: 0,
      steps: bestStrat.steps,
      enemy,
      formulaConfig: config,
    })

    expect(rank).not.toBeNull()
    expect(rank!.motives.length).toBeGreaterThanOrEqual(4)
    expect(rank!.suits.length).toBe(13)
    expect(rank!.revelations.length).toBe(30)
    expect(rank!.substats.length).toBe(13)
    expect(rank!.motives[0].dps).toBeGreaterThanOrEqual(rank!.motives[rank!.motives.length - 1].dps)
    expect(rank!.bestLoadout.combinedDps).toBeGreaterThan(0)

    const inv = computeTeamInvestmentCost(team)
    expect(inv.goldCost).toBeGreaterThan(0)
  }, 15000)
})
