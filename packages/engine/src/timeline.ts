import {
  ACTIONS_BY_CHAR,
  ACTION_MAP,
  CATALYST_MAP,
  CHARACTER_MAP,
  ELEMENTS,
  REVELATION_MAP,
  SUIT_MAP,
  REACTOR_MAX,
  REACTOR_PIP_COST,
  RESONANCE_SPECS,
  SUPERCONDUCT_HIT_LIMIT,
  TEAM_STAMINA_MAX,
  TEAM_STAMINA_REGEN_PER_SEC,
  ZERO_DEGREE_HIT_SCALE,
  getRevelationAffix,
} from './catalog'
import { calculateHitDamage, calculateResonanceHit, getResonanceOverflowMultiplier } from './damage'
import { clamp, trunc4 } from './fixed'
import { createMotiveBuffTracker } from './motiveBuffs'
import { computeTeamStats, createZeroElemMap } from './stats'
import type { ComputedMemberStats } from './stats'
import { addPursuit, estimateActionStunGain, getHitResonanceGain, getResonanceEfficiencyMultiplier, getStunRecoveryEndTick } from './stun'
import { prepareMotiveChargeBonuses } from './ultimate'
import { advanceWeaponResource, createWeaponResources, weaponResourceWarning } from './weaponResources'
import {
  appendVisualStep, buildVisualTimeline, calculationTickFromVisual, getChargeDurationTicks, getEffectiveDurationTicks,
  getEarliestVisualStart, getForegroundReleaseTicks, MIN_FOREGROUND_SWITCH_GAP_TICKS, usesVisualTimeline, visualTickFromCalculation,
} from './timelineTiming'
export { getChargeDurationTicks, getEffectiveDurationTicks } from './timelineTiming'
import type {
  ActionDef,
  ActiveBuffInfo,
  CursorHudState,
  ElementType,
  EnemyDef,
  FormulaConfig,
  RotationResourceState,
  RotationStep,
  StatMap,
  TeamMemberBuild,
  TimelineBuffSpan,
  TimelineEventResult,
  TimelineResonanceEvent,
  TimelineResult,
} from './types'

const BUFF_LINE_COLORS = ['#2b6cb0', '#d97706', '#059669', '#9333ea', '#e11d48', '#0891b2']

function pickBuffColor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return BUFF_LINE_COLORS[h % BUFF_LINE_COLORS.length]
}

export interface RuntimeBuff {
  id: string
  name: string
  sourceSlot: number
  sourceName: string
  targetSlot: number | 'team'
  startTick: number
  endTick: number
  effects: {
    atkPct?: number
    flatAtk?: number
    critRate?: number
    critDmg?: number
    basicDmg?: number
    skillDmg?: number
    stunDmgBonus?: number
    allDmg?: number
    targetDamageTakenPct?: number
    ultDmg?: number
    ultChargeEff?: number
    defIgnore?: number
    allResPen?: number
    ampRate?: number
    ampMult?: number
    elemDmg?: Partial<Record<ElementType, number>>
    resonanceRateBonus?: number
    blockStunAndResonance?: boolean
    reactorGainOnHit?: number
    reactorGainOnResonance?: number
  }
  summary: string
}

export interface TimelineCarryover {
  buffs: RuntimeBuff[]
  cooldowns: NonNullable<TimelineResult['initialCooldowns']>
  quenchEnds: Array<number | undefined>
}

interface TimelineReplayOptions {
  teamStats?: ReturnType<typeof computeTeamStats>
  cyclic?: boolean
  carryover?: TimelineCarryover
  captureCarryover?: (state: TimelineCarryover) => void
  initialResources?: RotationResourceState
  captureResources?: (start: RotationResourceState, end: RotationResourceState) => void
}

export const ASHLEY_QUENCH_BUFF_ID = 'ashley_ult_quench'
export const ASHLEY_QUENCH_ACTION_ID = '1501_15013001_Ultimate'
export const ASHLEY_FINISHER_ID = '1501_15013002_Ultimate'
const CYNTHIA_FULL_CHARGE_ID = '1505_15054001_full_SelfSkill'
const ALF_AMMO_CHARGE_ID = '1004_10042001_full_ChargeAttack'
const ALF_EMPTY_CHARGE_ID = '1004_10042001_empty_ChargeAttack'

export function getAshleyQuenchEndTick(tick: number) {
  const countdown = ACTION_MAP.get(ASHLEY_QUENCH_ACTION_ID)?.weaponResources?.find(({ track }) => track === 'primary')
  return tick + (countdown?.tick ?? 0) + Math.round((countdown?.set ?? 12) * 10)
}

export function getPendingAshleyFinisherTick(events: readonly TimelineEventResult[], slot: number): number | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.slot !== slot || event.warnings.length) continue
    if (event.actionId === ASHLEY_FINISHER_ID) return
    if (event.ashleyQuenchEndTick !== undefined) return event.ashleyQuenchEndTick
    if (event.actionId === ASHLEY_QUENCH_ACTION_ID) return getAshleyQuenchEndTick(event.startTick)
  }
}

function stateGateWarning(action: ActionDef, buffs: readonly (Pick<RuntimeBuff, 'id' | 'sourceSlot' | 'endTick'> & { startTick?: number })[], slot: number, tick: number) {
  const gate = action.stateGate
  if (!gate) return
  const active = buffs.some((buff) => buff.id === gate.id && buff.sourceSlot === slot && (buff.startTick ?? tick) <= tick && tick < buff.endTick)
  if (active !== gate.active) return gate.active ? `需处于${gate.name}状态` : `${gate.name}状态下改用对应动作`
}

function getActionSkillLevelIndex(action: ActionDef, build: TeamMemberBuild): number {
  let category: keyof TeamMemberBuild['skillLevels'] = 'basic'
  if (action.skillType === 'SelfSkill') category = 'skill'
  else if (action.skillType === 'Ultimate') category = 'ultimate'
  else if (action.skillType === 'ChainSkill') category = 'chain'
  const isSkill = ['BasicAttack', 'ChargeAttack', 'SelfSkill', 'Ultimate', 'ChainSkill'].includes(action.skillType)
  const bonus = isSkill ? getRevelationAffix(build)?.skillLevels[category] ?? 0 : 0
  const lv = build.skillLevels[category] + bonus
  return Math.max(0, Math.min(action.scalesLv1To20.length - 1, lv - 1))
}

function upsertRuntimeBuff(buffs: RuntimeBuff[], buffSpans: TimelineBuffSpan[], b: RuntimeBuff) {
  const idx = buffs.findIndex((x) => x.id === b.id && x.sourceSlot === b.sourceSlot && x.endTick >= b.startTick)
  if (idx >= 0) buffs[idx] = b
  else buffs.push(b)
  const existingSpan = [...buffSpans].reverse().find((sp) =>
    sp.id === b.id && sp.sourceSlot === b.sourceSlot && sp.endTick >= b.startTick)
  if (existingSpan?.summary === b.summary) {
    existingSpan.endTick = Math.max(existingSpan.endTick, b.endTick)
  } else {
    if (existingSpan) existingSpan.endTick = b.startTick
    buffSpans.push({
      id: b.id, name: b.name, sourceSlot: b.sourceSlot, sourceName: b.sourceName, targetSlot: b.targetSlot,
      startTick: b.startTick, endTick: b.endTick, summary: b.summary, color: pickBuffColor(`${b.id}_${b.sourceSlot}`),
    })
  }
}

const skillCastSuitBuffs = {
  '7': { id: 'life_simulacrum', stat: 'atkPct', conditionStat: 'ampRate', name: '生命伪像', label: '攻击力', perStack: 0.08, duration: 80 },
  '8': { id: 'elite_thunder', stat: 'stunDmgBonus', conditionStat: 'allDmg', name: '雷光', label: '晕眩效率伤害加深', perStack: 0.125, duration: 140 },
} as const

function triggerBuiltinBuffs(
  buffs: RuntimeBuff[],
  upsert: (buff: RuntimeBuff) => void,
  tick: number,
  actionEndTick: number,
  slot: number,
  build: TeamMemberBuild,
  action: ActionDef,
  teamElements: Set<ElementType>,
  computed: ComputedMemberStats,
): { reactorRefund: number } {
  const ch = CHARACTER_MAP.get(build.characterId ?? '')
  if (!ch) return { reactorRefund: 0 }
  let reactorRefund = 0

  const suit = computed.activeSuitId ? SUIT_MAP.get(computed.activeSuitId) : undefined
  const suitName = suit?.name
  const skillCastBuff = skillCastSuitBuffs[computed.activeSuitId as keyof typeof skillCastSuitBuffs]
  if (skillCastBuff && suit?.threshold && action.skillType === 'SelfSkill' &&
      buildRuntimeStats(computed.stats, buffs, slot, tick).stats[skillCastBuff.conditionStat] > suit.threshold.minValue) {
    const { id, stat, name, label, perStack, duration } = skillCastBuff
    const previous = buffs.find((buff) => buff.id === id && buff.sourceSlot === slot && buff.endTick > tick)
    const stacks = Math.min(2, 1 + Math.round((previous?.effects[stat] ?? 0) / perStack))
    upsert({
      id, name, sourceSlot: slot, sourceName: suitName ?? name,
      targetSlot: slot, startTick: tick, endTick: tick + duration, effects: { [stat]: stacks * perStack },
      summary: `${label}+${stacks * perStack * 100}% · ${stacks}层 · ${duration / 10}秒`,
    })
  }

  if (computed.suitThresholdMet && computed.activeSuitId === '13' && action.ultCost > 0) {
    upsert({
      id: 'fire_and_embers', name: '火与烬', sourceSlot: slot, sourceName: suitName ?? '火与烬',
      targetSlot: slot, startTick: tick, endTick: tick + 160, effects: { basicDmg: 0.15 },
      summary: '普攻伤害+15% · 16秒',
    })
  }
  if (computed.suitThresholdMet && computed.activeSuitId === '6' &&
      action.skillType === 'ChargeAttack' && action.inputKey === '长按 LMB') {
    upsert({
      id: 'city_screws', name: '城市的螺丝', sourceSlot: slot, sourceName: suitName ?? '城市的螺丝',
      targetSlot: slot, startTick: tick, endTick: tick + 140, effects: { stunDmgBonus: 0.25 },
      summary: '晕眩效率伤害加深+25% · 14秒',
    })
  }

  // Character Ult / Chain / Execution built-in buffs verified from zh.json & wiki
  if (action.skillType === 'Ultimate') {
    if (ch.id === '1007') {
      const flatAtk = Math.min(150, Math.floor(computed.stats.hp / 1000) * 10)
      upsert({
        id: 'argos_ult_atk',
        name: '尔阁·绝技全队攻',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: actionEndTick,
        endTick: actionEndTick + 400,
        effects: { flatAtk, elemDmg: build.constellation >= 5 ? { 凝结: 0.15 } : undefined },
        summary: `全队攻击力+${flatAtk}${build.constellation >= 5 ? ' · 凝结伤害+15%' : ''} · 40秒`,
      })
    } else if (ch.id === '1016') {
      const ampMult = build.constellation >= 1 ? 0.42 : 0
      const atkPct = build.constellation >= 5 ? 0.20 : 0
      upsert({
        id: 'guna_ult_amp',
        name: '古科·绝技全队振幅',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: actionEndTick,
        endTick: actionEndTick + 400,
        effects: { ampRate: 0.1, ampMult, atkPct },
        summary: `全队振幅系数+10%${ampMult ? ' · 振幅倍率+42%' : ''}${atkPct ? ' · 攻击力+20%' : ''} · 40秒`,
      })
    } else if (ch.id === '1504' && build.constellation >= 3) {
      // 红蔷薇本性III：绝技后全队忽略防御20%/40s
      upsert({
        id: 'rosy_ult_def_ignore',
        name: '红蔷薇·绝技穿防',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: tick,
        endTick: tick + 400,
        effects: { defIgnore: 0.2 },
        summary: '全队忽略防御+20%',
      })
    } else if (ch.id === '1505' && build.constellation >= 3) {
      upsert({
        id: 'cynthia_ult_atk',
        name: '馨西亚二世·绝技全队攻',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: tick,
        endTick: tick + 400,
        effects: { atkPct: 0.2 },
        summary: '全队攻+20%',
      })
    } else if (ch.id === '1502' && build.constellation >= 5) {
      upsert({
        id: 'gratia_ult_atk',
        name: '库拉蒂·绝技全队攻',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: tick,
        endTick: tick + 400,
        effects: { atkPct: 0.2 },
        summary: '全队攻+20%',
      })
    } else if (ch.id === '1501' && action.ultCost > 0) {
      // 厄什栗绝技：进入 12 秒【淬火状态】（解锁爆发普攻）
      upsert({
        id: ASHLEY_QUENCH_BUFF_ID,
        name: '厄什栗·淬火爆发',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: slot,
        startTick: tick,
        endTick: getAshleyQuenchEndTick(tick),
        effects: { critRate: 0.35, atkPct: build.constellation >= 4 ? 0.5 : 0 },
        summary: `淬火状态 12秒 · 暴击率+35%${build.constellation >= 4 ? ' · 攻击力+50%' : ''}`,
      })
    } else if (ch.id === '1004' && build.constellation >= 5) {
      upsert({
        id: 'alf_ult_fire',
        name: '阿芙·绝技全队燃烧',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: tick,
        endTick: tick + 400,
        effects: { elemDmg: { 燃烧: 0.15 } },
        summary: '全队燃烧伤+15%',
      })
    }
  }

  if (action.skillType === 'ChainSkill') {
    if ((ch.id === '1001' || ch.id === '1002') && build.constellation >= 5) {
      upsert({
        id: 'detective_chain_atk',
        name: '侦探·本性V奇袭全队攻',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: tick,
        endTick: tick + 400,
        effects: { atkPct: 0.2 },
        summary: '全队攻+20%',
      })
    }
    // 反应釜催化剂 (Reactor Catalysts equipped on this character, unlocked by team elements)
    for (const catId of build.catalystIds ?? []) {
      const cat = CATALYST_MAP.get(catId)
      if (!cat) continue
      if (cat.element !== '通用' && !teamElements.has(cat.element)) continue
      if (cat.effects.reactorRefundPct) {
        reactorRefund += REACTOR_PIP_COST * cat.effects.reactorRefundPct
      }
      if (cat.durationSec > 0) {
        const effKeys = Object.keys(cat.effects).filter((k) => k !== 'reactorRefundPct')
        if (effKeys.length > 0) {
          const parts: string[] = []
          if (cat.effects.allDmg) parts.push(`增伤+${Math.round(cat.effects.allDmg * 100)}%`)
          if (cat.effects.atkPct) parts.push(`攻+${Math.round(cat.effects.atkPct * 100)}%`)
          if (cat.effects.critRate) parts.push(`暴击+${Math.round(cat.effects.critRate * 100)}%`)
          if (cat.effects.allResPen) parts.push(`全穿+${Math.round(cat.effects.allResPen * 100)}%`)
          if (cat.effects.defIgnore) parts.push(`减防+${Math.round(cat.effects.defIgnore * 100)}%`)
          if (cat.effects.ampRate) parts.push(`振幅+${Math.round(cat.effects.ampRate * 100)}%`)
          if (cat.effects.resonanceRateBonus) parts.push(`谐振效率+${Math.round(cat.effects.resonanceRateBonus * 100)}%`)
          if (cat.effects.reactorGainOnHit) parts.push(`命中回液滴+${cat.effects.reactorGainOnHit}`)
          if (cat.effects.reactorGainOnResonance) parts.push(`谐振回液滴+${cat.effects.reactorGainOnResonance}`)
          if (cat.effects.blockStunAndResonance) parts.push('禁异常/晕眩')
          upsert({
            id: `catalyst_${cat.id}`,
            name: `催化剂·${cat.name}`,
            sourceSlot: slot,
            sourceName: cat.name,
            targetSlot: cat.effects.defIgnore ? 'team' : slot,
            startTick: tick,
            endTick: tick + Math.round(cat.durationSec * 10),
            effects: {
              allDmg: cat.effects.allDmg,
              atkPct: cat.effects.atkPct,
              critRate: cat.effects.critRate,
              allResPen: cat.effects.allResPen,
              defIgnore: cat.effects.defIgnore,
              ampRate: cat.effects.ampRate,
              resonanceRateBonus: cat.effects.resonanceRateBonus,
              blockStunAndResonance: cat.effects.blockStunAndResonance,
              reactorGainOnHit: cat.effects.reactorGainOnHit,
              reactorGainOnResonance: cat.effects.reactorGainOnResonance,
            },
            summary: parts.join(', ') || cat.tags.join('/'),
          })
        }
      }
    }
  }

  const isRosyEnhancedShot = ch.id === '1504' && action.skillId === '15044002'
  const isRosyConstellationBuff = ch.id === '1504' && build.constellation >= 5 && action.skillId === '15042002'
  if (isRosyEnhancedShot || isRosyConstellationBuff) {
    const start = isRosyEnhancedShot ? actionEndTick : tick
    const critDmg = build.constellation >= 5 ? 0.63 : 0.50
    upsert({
      id: 'rosy_floral_rhythm_crit',
      name: '红蔷薇·明快节律',
      sourceSlot: slot,
      sourceName: ch.name,
      targetSlot: 'team',
      startTick: start,
      endTick: start + 400,
      effects: { critDmg },
      summary: `全队暴击伤害+${Math.round(critDmg * 100)}% · 40秒`,
    })
  }

  if (build.revelationId === '72805255' && action.skillType === 'Ultimate' && action.hitCount > 0) {
    const stackIds = ['red_shoes_1', 'red_shoes_2', 'red_shoes_3']
    const stackExpiry = (id: string) => buffs.find((b) =>
      b.id === id && b.sourceSlot === slot && b.endTick > actionEndTick)?.endTick ?? 0
    const next = stackIds.reduce((earliest, id) => stackExpiry(id) < stackExpiry(earliest) ? id : earliest)
    upsert({
      id: next, name: '猩红舞步', sourceSlot: slot, sourceName: REVELATION_MAP.get(build.revelationId)?.name ?? '红舞鞋',
      targetSlot: 'team', startTick: actionEndTick, endTick: actionEndTick + 400,
      effects: { critDmg: 0.14 }, summary: '每层全队暴击伤害+14% · 40秒',
    })
  }

  if (action.skillType === 'SelfSkill') {
    if ((ch.id === '1001' || ch.id === '1002') && action.inputKey === '长按 E') {
      upsert({
        id: 'detective_skill_ult_dmg',
        name: '侦探·厄鸦绝技增伤',
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: slot,
        startTick: tick,
        endTick: tick + 60,
        effects: { ultDmg: 0.2 },
        summary: '绝技伤害+20% · 6秒',
      })
    }
  }

  if (action.skillType === 'Execution') {
    if ((ch.id === '1006' || ch.id === '1009') && build.constellation >= 5) {
      upsert({
        id: `${ch.code}_exec_atk`,
        name: `${ch.name}·处决全队攻`,
        sourceSlot: slot,
        sourceName: ch.name,
        targetSlot: 'team',
        startTick: tick,
        endTick: tick + 400,
        effects: { atkPct: 0.2 },
        summary: '全队攻+20%',
      })
    }
  }

  return { reactorRefund }
}

interface ConstellationActionBuff {
  level: number
  skillType: ActionDef['skillType']
  duration: number
  target: 'self' | 'team'
  effects: RuntimeBuff['effects']
  summary: string
}

const constellationActionBuffs: Partial<Record<string, ConstellationActionBuff[]>> = {
  '1004': [{ level: 4, skillType: 'ChainSkill', duration: 160, target: 'self', effects: { stunDmgBonus: 0.07 }, summary: '晕眩效率伤害加深+7%' }],
  '1005': [
    { level: 4, skillType: 'ChainSkill', duration: 100, target: 'self', effects: { atkPct: 0.10 }, summary: '攻击力+10%' },
    { level: 5, skillType: 'Ultimate', duration: 400, target: 'team', effects: { elemDmg: { 电激: 0.15 } }, summary: '全队电激伤害+15%' },
  ],
  '1009': [{ level: 4, skillType: 'SelfSkill', duration: 100, target: 'self', effects: { elemDmg: { 辐射: 0.15 } }, summary: '辐射伤害+15%' }],
  '1016': [{ level: 3, skillType: 'ChainSkill', duration: 400, target: 'team', effects: { allDmg: 0.10 }, summary: '全队伤害+10%' }],
  '1505': [{ level: 5, skillType: 'ChainSkill', duration: 400, target: 'team', effects: { allDmg: 0.15 }, summary: '全队全属性伤害+15%' }],
}

const alfAttackMethods: Partial<Record<string, Array<'体术' | '霰弹枪' | '喷火枪'>>> = {
  '10041001': ['体术'], '10041011': ['体术'], '10041021': ['体术'], '10041031': ['霰弹枪'], '10041032': ['体术'],
  '10042001': ['体术', '霰弹枪'], '10044001': ['霰弹枪'], '10044004': ['霰弹枪'], '10048001': ['霰弹枪'], '10044002': ['喷火枪'],
}

interface CatalystRuntimeMods {
  resonanceRateBonus: number
  blockStunAndResonance: boolean
  reactorGainOnHit: number
  reactorGainOnResonance: number
}

function buildRuntimeStats(base: StatMap, buffs: RuntimeBuff[], slot: number, tick: number, resonanceElement?: ElementType): {
  stats: StatMap
  activeInfos: ActiveBuffInfo[]
  resonanceBuffs: ActiveBuffInfo[]
  catalystMods: CatalystRuntimeMods
  targetDamageTakenPct: number
} {
  const s: StatMap = {
    ...base,
    elemDmg: { ...base.elemDmg },
    resPen: { ...base.resPen },
  }
  const activeInfos: ActiveBuffInfo[] = []
  const resonanceBuffs: ActiveBuffInfo[] = []
  let targetDamageTakenPct = 0
  const catalystMods: CatalystRuntimeMods = {
    resonanceRateBonus: 0,
    blockStunAndResonance: false,
    reactorGainOnHit: 0,
    reactorGainOnResonance: 0,
  }
  for (const b of buffs) {
    if (tick < b.startTick || tick >= b.endTick) continue
    if (b.targetSlot !== 'team' && b.targetSlot !== slot) continue
    const info = {
      id: b.id,
      name: b.name,
      sourceSlot: b.sourceSlot,
      sourceName: b.sourceName,
      endTick: b.endTick,
      summary: b.summary,
    }
    activeInfos.push(info)
    const { effects } = b
    if (resonanceElement && (effects.atkPct || effects.flatAtk || effects.allDmg || effects.allResPen ||
      effects.ampRate || effects.ampMult || effects.elemDmg?.[resonanceElement] || effects.targetDamageTakenPct)) {
      resonanceBuffs.push(info)
    }
    if (b.effects.atkPct) s.atkPct += b.effects.atkPct
    if (b.effects.flatAtk) s.flatAtk += b.effects.flatAtk
    if (b.effects.critRate) s.critRate += b.effects.critRate
    if (b.effects.critDmg) s.critDmg += b.effects.critDmg
    if (b.effects.basicDmg) s.basicDmg += b.effects.basicDmg
    if (b.effects.skillDmg) s.skillDmg += b.effects.skillDmg
    if (b.effects.stunDmgBonus) s.stunDmgBonus += b.effects.stunDmgBonus
    if (b.effects.allDmg) s.allDmg += b.effects.allDmg
    targetDamageTakenPct += b.effects.targetDamageTakenPct ?? 0
    if (b.effects.ultDmg) s.ultDmg += b.effects.ultDmg
    if (b.effects.ultChargeEff) s.ultChargeEff += b.effects.ultChargeEff
    if (b.effects.defIgnore) s.defIgnore += b.effects.defIgnore
    if (b.effects.allResPen) {
      for (const el of ELEMENTS) s.resPen[el] = (s.resPen[el] ?? 0) + b.effects.allResPen
    }
    if (b.effects.ampRate) s.ampRate += b.effects.ampRate
    if (b.effects.ampMult) s.ampMult += b.effects.ampMult
    if (b.effects.elemDmg) {
      for (const [el, val] of Object.entries(b.effects.elemDmg)) {
        if (val) s.elemDmg[el as ElementType] += val
      }
    }
    if (b.effects.resonanceRateBonus) catalystMods.resonanceRateBonus += b.effects.resonanceRateBonus
    if (b.effects.blockStunAndResonance) catalystMods.blockStunAndResonance = true
    if (b.effects.reactorGainOnHit) catalystMods.reactorGainOnHit += b.effects.reactorGainOnHit
    if (b.effects.reactorGainOnResonance) catalystMods.reactorGainOnResonance += b.effects.reactorGainOnResonance
  }
  const extraAtk = trunc4(s.baseAtk * s.atkPct + s.flatAtk)
  s.atk = trunc4(s.baseAtk + extraAtk)
  return { stats: s, activeInfos, resonanceBuffs, catalystMods, targetDamageTakenPct }
}

/**
 * 0.1s discrete-event timeline simulator for Silver Palace (4-char standard / 假想实验).
 * - Actions use battle-timer seconds. Opening cinematics are displayed without adding to this clock.
 * - Produces full CursorHudState snapshots so the central top HUD updates live with the cursor!
 */
export function simulateTimeline(
  team: TeamMemberBuild[],
  steps: RotationStep[],
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  minimumEndTick = 0,
  previewWeaponResources = false,
  replay?: TimelineReplayOptions,
): TimelineResult {
  const { members, distinctElements, phaseTransitionActive } = replay?.teamStats ?? computeTeamStats(team, enemy)
  const sortedSteps = [...steps].sort((a, b) => a.startTick - b.startTick)
  let lockedForegroundUntil = 0
  const visualTimeline = usesVisualTimeline(steps) ? buildVisualTimeline(sortedSteps, formulaConfig) : undefined
  const calculationTick = (tick: number) => calculationTickFromVisual(tick, visualTimeline?.intervals)

  const slotUlt = [0, 0, 0, 0]
  const slotUltMax = [100, 100, 100, 100]
  const weapon = createWeaponResources(team, formulaConfig.initialRotationResources, replay?.initialResources)
  const ashleyQuenchEndTicks = [...(replay?.carryover?.quenchEnds ?? [])]
  const slotCooldowns: Array<Record<string, number>> = Array.from({ length: 4 }, (_, slot) =>
    ({ ...replay?.carryover?.cooldowns[slot] }))

  const teamElementSet = new Set<ElementType>(distinctElements)
  for (const m of team) {
    const ch = m.characterId ? CHARACTER_MAP.get(m.characterId) : null
    if (ch && m.slot >= 0 && m.slot < 4) {
      slotUltMax[m.slot] = ch.ultMax
      // 假想实验开局全队 4 人满绝技能量
      const initial = replay?.initialResources?.[m.slot]?.ultimate ?? formulaConfig.initialRotationResources?.[ch.id]?.ultimate
      slotUlt[m.slot] = initial !== undefined && Number.isFinite(initial)
        ? clamp(initial, 0, ch.ultMax) : enemy.initialFullUlt ? ch.ultMax : 0
    }
  }
  const readResources = () => slotUlt.map((ultimate, slot) => ({
    ultimate, primary: weapon.values.primary[slot], secondary: weapon.values.secondary[slot], auxiliary: weapon.values.auxiliary[slot],
  }))
  const openingResources = replay?.captureResources && readResources()

  // Team avg resonance burst per element
  const elemBurstAvg: Record<ElementType, number> = createZeroElemMap()
  for (const el of ELEMENTS) {
    const matching = team
      .map((m) => members.get(m.slot))
      .filter((x) => x && CHARACTER_MAP.get(x.characterId)?.element === el)
    elemBurstAvg[el] =
      matching.length > 0
        ? matching.reduce((acc, x) => acc + (x?.stats.resonanceBurst ?? 1.0), 0) / matching.length
        : 1.0
  }

  let reactorEnergy = clamp(formulaConfig.initialReactorEnergy ?? 0, 0, REACTOR_MAX)
  let teamStamina = TEAM_STAMINA_MAX
  let enemyStun = 0
  // §2.5: Both target modifiers start at 100% and receive identical increments.
  let enemyPursuit = 1
  let enemyStunStartTick = -1
  let enemyStunEndTick = -1
  let enemyStunRecoveryEndTick = -1
  let stunLockEndTick = -1
  let executedInCurrentStun = false
  const enemyResonance = createZeroElemMap()
  const buffs: RuntimeBuff[] = []
  const buffSpans: TimelineBuffSpan[] = []
  const pendingCheckpoints = new Set<number>()
  const gunaSlot = team.find(({ characterId }) => characterId === '1016')?.slot
  let illumination = 0
  const researchNotes = team.filter(({ revelationId }) => revelationId === '72805295')
    .map(({ slot }) => ({ slot, expiries: [] as number[] }))
  const pomegranateKiss = new Set<number>()
  const resonances: TimelineResonanceEvent[] = []
  type PendingResonanceHit = {
    tick: number; normalDamage: number; stunnedDamage: number; effectiveScale: number; resonance: TimelineResonanceEvent
  }
  const pendingResonance = new Map<number, PendingResonanceHit[]>()
  const trackOverloadHits = teamElementSet.has('电激')
  const attackHitTicks: number[] = []
  const overloads: Array<{ eventIndex: number; triggerTick: number; hitIndex: number; discharge: PendingResonanceHit }> = []
  let pendingBuffs: RuntimeBuff[] = []
  const registerBuff = (buff: RuntimeBuff, tick: number) => {
    if (buff.startTick > tick) {
      pendingBuffs.push(buff)
      pendingCheckpoints.add(buff.startTick)
      if (buff.effects.stunDmgBonus) pendingCheckpoints.add(buff.endTick)
      return
    }
    upsertRuntimeBuff(buffs, buffSpans, buff)
    if (buff.effects.stunDmgBonus) pendingCheckpoints.add(buff.endTick)
  }
  let roses: Array<{ slot: number; ready: number; expires: number; count: number }> = []
  const resolveRoseBlooms = (tick: number, fireHit = false) => {
    roses = roses.filter(({ slot, ready, expires, count }) => {
      if (tick < expires && (!fireHit || tick < ready)) return true
      const when = Math.min(tick, expires)
      const prev = buffs.find((buff) => buff.sourceSlot === slot && buff.id === 'rosy_flower_burst' && buff.endTick > when)
      const stacks = Math.min(5, count + Math.round((prev?.effects.elemDmg?.燃烧 ?? 0) / 0.03))
      registerBuff({
        id: 'rosy_flower_burst', name: '玫瑰花朵', sourceSlot: slot, sourceName: '红蔷薇', targetSlot: 'team',
        startTick: when, endTick: when + 400, effects: { elemDmg: { 燃烧: stacks * 0.03 } },
        summary: `全队燃烧伤害+${stacks * 3}% · ${stacks}层 · 40秒`,
      }, when)
      return false
    })
  }
  const afterCharacterAction = (action: ActionDef, build: TeamMemberBuild, slot: number, startTick: number, endTick: number, hit: boolean) => {
    const char = CHARACTER_MAP.get(action.characterId)!
    const add = (id: string, name: string, duration: number, effects: RuntimeBuff['effects'], summary: string, target: number | 'team' = slot) => {
      registerBuff({ id, name, sourceSlot: slot, sourceName: char.name, targetSlot: target,
        startTick: endTick, endTick: endTick + duration, effects, summary }, startTick)
    }
    if (hit && action.id === CYNTHIA_FULL_CHARGE_ID) {
      const percent = build.constellation >= 1 ? 17.5 : 10
      add('cynthia_sweetness', '甜度过量', 400, { targetDamageTakenPct: percent / 100 },
        `敌人受到伤害+${percent}% · 40秒`, 'team')
    }
    for (const rule of constellationActionBuffs[char.id] ?? []) {
      if (action.skillType === rule.skillType && build.constellation >= rule.level) {
        add(`${char.id}_constellation_${rule.level}`, `本性 ${rule.level}`, rule.duration, rule.effects,
          `${rule.summary} · ${rule.duration / 10}秒`, rule.target === 'team' ? 'team' : slot)
      }
    }
    if ((char.id === '1001' || char.id === '1002') && build.constellation >= 2 && hit &&
        (action.inputKey === 'E' || action.inputKey === '长按 E')) {
      const prev = buffs.find((buff) => buff.sourceSlot === slot && buff.id === 'detective_skill_atk' && buff.endTick > endTick)
      const bonus = Math.min(0.26, 0.13 + (prev?.effects.atkPct ?? 0))
      add('detective_skill_atk', '侦探技能命中', 160, { atkPct: bonus }, `攻击力+${Math.round(bonus * 100)}% · 16秒`)
    }
    if ((char.id === '1001' || char.id === '1002') && hit && action.inputKey === '长按 E') {
      add('detective_charge_ultimate', '蓄力强化射击', 60, { ultDmg: 0.10 }, '绝技伤害+10% · 6秒')
    }
    if (char.id === '1007' && action.skillId === '10074001') {
      add('argos_weak_point', '弱点击破', 100, {}, '弱点击破 · 10秒')
    }
    if (char.id === '1007' && hit && action.skillId === '10072002' && buffs.some((buff) =>
      buff.id === 'argos_weak_point' && buff.sourceSlot === slot && startTick >= buff.startTick && startTick < buff.endTick)) {
      const bonus = build.constellation >= 1 ? 0.20 : 0.10
      add('argos_weak_point_team', '弱点击破 · 居合三连斩', 400, { allDmg: bonus }, `全队伤害+${bonus * 100}% · 40秒`, 'team')
    }
    if (char.id === '1004' && hit) {
      for (const method of alfAttackMethods[action.skillId] ?? []) {
        const atkPct = build.constellation >= 3 ? 0.02 : 0
        add(`alf_passive_${method}`, `阿芙·${method}`, 160, { stunDmgBonus: 0.14, atkPct },
          `晕眩效率伤害加深+14%${atkPct ? ' · 攻击力+2%' : ''} · 16秒`)
      }
    }
    if (char.id === '1006' && action.skillId === '10062002') {
      add('lorin_basic_dmg', '以退为进', 50, { basicDmg: 0.40 }, '普攻伤害+40% · 5秒')
    }
    if (char.id === '1003' && action.skillId === '10032011') {
      const ampRate = build.constellation >= 2 ? 0.16 : 0
      add('firtho_needle_team_atk', '第二心脏 · 满蓄', 400, { atkPct: 0.12, ampRate },
        `全队攻击力+12%${ampRate ? ' · 振幅系数+16%' : ''} · 40秒`, 'team')
    }
    if (char.id === '1016' && (action.skillType === 'ChainSkill' || action.skillType === 'SelfSkill')) {
      illumination = Math.min(2, illumination + 1)
    }
    if (char.id === '1008') {
      const assets = action.skillType === 'ChainSkill' && build.constellation >= 1 ? 4
        : action.skillId === '10083001' && build.constellation >= 3 ? 6
        : action.skillId === '10084002' && build.constellation >= 3 ? 1
        : hit && action.skillId === '10081041' && build.constellation >= 1 ? 1 : 0
      if (assets) {
        weapon.apply({ ...action, weaponResources: [{ track: 'primary', delta: assets, tick: endTick - startTick }] },
          slot, startTick, endTick - startTick)
      }
    }
    if (char.id === '1006' && action.skillId === '10061051' && build.constellation >= 3) {
      add('lorin_a5_stun', '劳伦·普攻五段', 50, { stunDmgBonus: 0.05 }, '晕眩效率伤害加深+5% · 5秒')
    }
    if (char.id === '1501' && action.ultCost > 0 && build.constellation >= 5) {
      add('ashley_quench_team_atk', '厄什栗·淬火', 600, { atkPct: 0.20 }, '全队攻击力+20% · 60秒', 'team')
    }
    if (char.id === '1501' && action.skillType === 'Ultimate' && build.constellation >= 4) {
      const id = 'ashley_quench_end_skill'
      const quenchEnd = action.ultCost > 0 ? getAshleyQuenchEndTick(startTick) : endTick
      pendingBuffs = pendingBuffs.filter((buff) => buff.id !== id || buff.sourceSlot !== slot)
      registerBuff({ id, name: '厄什栗·淬火结束', sourceSlot: slot, sourceName: char.name, targetSlot: slot,
        startTick: quenchEnd, endTick: quenchEnd + 50, effects: { skillDmg: 0.40 }, summary: '技能伤害+40% · 5秒' }, startTick)
    }
    if (char.id === '1504' && (action.skillType === 'Ultimate' || action.skillId === '15044002')) {
      roses.push({ slot, ready: endTick, expires: endTick + 50, count: action.skillType === 'Ultimate' ? 8 : 3 })
      pendingCheckpoints.add(endTick + 50)
    }
  }
  const motiveBuffs = createMotiveBuffTracker(team, registerBuff)
  if (!replay?.cyclic) motiveBuffs.onBattleStart(prepareMotiveChargeBonuses(team).opening)
  for (const buff of replay?.carryover?.buffs ?? []) registerBuff({ ...buff }, 0)
  let activeSlot = team.find((m) => m.characterId)?.slot ?? 0

  const events: TimelineEventResult[] = []
  const warnings: Array<{ tick: number; stepId?: string; message: string }> = []
  const slotDamage: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 }

  let directDamage = 0
  let resonanceDamage = 0
  let stunWindowDamage = 0
  let stunCount = 0
  let resonanceCount = 0
  let lastEndTick = 0
  let prevTick = 0
  const pendingDirectHits: Array<{ tick: number; visualTick: number; apply: () => void }> = []

  const snapshots: CursorHudState[] = []

  const advanceTime = (toTick: number) => {
    if (toTick < prevTick) return
    const readyBuffs = pendingBuffs.filter((buff) => buff.startTick <= toTick)
    if (readyBuffs.length) {
      pendingBuffs = pendingBuffs.filter((buff) => buff.startTick > toTick)
      for (const buff of readyBuffs.sort((a, b) => a.startTick - b.startTick)) registerBuff(buff, toTick)
    }
    if (toTick === prevTick) return
    resolveRoseBlooms(toTick)
    const dtSec = (toTick - prevTick) / 10
    teamStamina = clamp(teamStamina + dtSec * TEAM_STAMINA_REGEN_PER_SEC, 0, TEAM_STAMINA_MAX)
    if (enemyStunRecoveryEndTick >= 0 && toTick >= enemyStunRecoveryEndTick) {
      enemyStunStartTick = -1
      enemyStunEndTick = -1
      enemyStunRecoveryEndTick = -1
      stunLockEndTick = -1
      enemyStun = 0
      enemyPursuit = 1
      executedInCurrentStun = false
    }
    prevTick = toTick
  }

  const recordSnapshot = (tick: number, visualTick?: number) => {
    const isStunned = tick >= enemyStunStartTick && tick < enemyStunRecoveryEndTick
    const isRecovering = isStunned && tick >= enemyStunEndTick
    const isStunLocked = isStunned && tick < stunLockEndTick
    const remainTicks = isStunned ? Math.max(0, enemyStunEndTick - Math.max(tick, stunLockEndTick)) : 0
    const activeBuffInfos: ActiveBuffInfo[] = buffs
      .filter((b) => tick >= b.startTick && tick < b.endTick)
      .map((b) => ({
        id: b.id,
        name: b.name,
        sourceSlot: b.sourceSlot,
        sourceName: b.sourceName,
        endTick: b.endTick,
        summary: b.summary,
      }))
    snapshots.push({
      tick,
      visualTick,
      timeSec: Number((tick / 10).toFixed(1)),
      activeSlot,
      enemyStun: Math.round(enemyStun),
      enemyMaxStun: enemy.maxStun,
      enemyStunned: isStunned,
      enemyStunLocked: isStunLocked,
      enemyStunStartTick,
      enemyStunEndTick,
      enemyStunRecoveryEndTick,
      enemyStunRecovering: isRecovering,
      enemyExecutionAvailable: isStunned && !isRecovering && !executedInCurrentStun,
      enemyExecutionUsed: executedInCurrentStun,
      enemyStunLockEndTick: stunLockEndTick,
      enemyStunRemainSec: Number((remainTicks / 10).toFixed(1)),
      enemyStunRecoveryRemainSec: isRecovering ? (enemyStunRecoveryEndTick - tick) / 10 : 0,
      enemyVulnerabilityPct: enemyPursuit * 100,
      enemyResonance: { ...enemyResonance },
      enemyResonanceThreshold: enemy.resonanceThreshold,
      reactorEnergy: Number(reactorEnergy.toFixed(1)),
      reactorMax: REACTOR_MAX,
      reactorPips: Math.floor((reactorEnergy + 0.2) / REACTOR_PIP_COST),
      phaseTransitionActive,
      distinctElements,
      teamStamina: Number(teamStamina.toFixed(1)),
      teamStaminaMax: TEAM_STAMINA_MAX,
      slotUlt: slotUlt.map((v) => Number(v.toFixed(1))),
      slotUltMax: [...slotUltMax],
      slotResource: [...weapon.values.primary],
      slotResourceMax: weapon.maxima.primary,
      slotSecondaryResource: [...weapon.values.secondary],
      slotSecondaryResourceMax: weapon.maxima.secondary,
      slotAuxiliaryResource: [...weapon.values.auxiliary],
      slotAuxiliaryResourceMax: weapon.maxima.auxiliary,
      slotResourceRates: weapon.ratesAt(tick),
      activeBuffs: activeBuffInfos,
    })
  }

  const advanceWithResources = (tick: number) => {
    weapon.advanceThrough(tick, (changeTick) => {
      advanceTime(changeTick)
      recordSnapshot(changeTick)
    })
    advanceTime(tick)
  }

  const settleDirectHitsThrough = (tick: number, visualTick: number) => {
    while (pendingDirectHits.length) {
      const next = pendingDirectHits[0]
      if (next.tick > tick || next.visualTick > visualTick) break
      pendingDirectHits.shift()
      next.apply()
      recordSnapshot(next.tick, next.visualTick)
    }
  }

  const recordCheckpointsThrough = (tick: number, visualTick = Infinity) => {
    const checkpointTicks = [...pendingCheckpoints].filter((checkpoint) => checkpoint <= tick).sort((a, b) => a - b)
    for (const checkpoint of checkpointTicks) {
      advanceWithResources(checkpoint)
      const next = pendingDirectHits[0]
      const limit = checkpoint === tick ? visualTick : Infinity
      settleDirectHitsThrough(checkpoint, limit)
      if (next?.tick !== checkpoint) recordSnapshot(checkpoint)
      if (pendingDirectHits[0]?.tick !== checkpoint) pendingCheckpoints.delete(checkpoint)
    }
  }

  recordSnapshot(0)

  for (const step of sortedSteps) {
    const build = team.find((m) => m.slot === step.slot)
    const computed = members.get(step.slot)
    const ch = build?.characterId ? CHARACTER_MAP.get(build.characterId) : null
    let action = ACTION_MAP.get(step.actionId)
    if (!build || !computed || !ch || !action) continue

    const visualSpan = visualTimeline?.spans.get(step.id)
    const startTick = calculationTick(Math.max(0, Math.round(step.startTick)))
    recordCheckpointsThrough(startTick, step.startTick)
    advanceWithResources(startTick)

    const durationTicks = visualSpan ? calculationTick(visualSpan.endTick) - startTick
      : getEffectiveDurationTicks(action, formulaConfig, step.durationTicksOverride)
    const visualPosition = visualSpan ? { visualStartTick: step.startTick, visualEndTick: visualSpan.endTick } : {}
    const endTick = startTick + durationTicks
    if (endTick > lastEndTick) lastEndTick = endTick

    const reactorBefore = reactorEnergy
    const ultBefore = slotUlt[step.slot]
    const isStunned = startTick >= enemyStunStartTick && startTick < enemyStunRecoveryEndTick
    const stunBefore = startTick >= enemyStunEndTick && isStunned
      ? Math.round(enemy.maxStun * (enemyStunRecoveryEndTick - startTick) / (enemyStunRecoveryEndTick - enemyStunEndTick))
      : enemyStun

    const successfulParry = action.skillType === 'Parry'
    const isAshleyFinisher = action.id === ASHLEY_FINISHER_ID
    const autoFinisher = isAshleyFinisher && ashleyQuenchEndTicks[step.slot] === startTick
    let ammoSpent: number | undefined
    if (action.id === ALF_AMMO_CHARGE_ID || action.id === ALF_EMPTY_CHARGE_ID) {
      const charged = ACTION_MAP.get(ALF_AMMO_CHARGE_ID)!
      const spend = charged.weaponResources!.find((change) => change.track === 'primary' && change.set === 0)!
      const wait = spend.tick ?? 0
      const releaseTick = visualSpan ? calculationTick(step.startTick + wait) : startTick + wait
      ammoSpent = Math.floor(weapon.valueAt('primary', step.slot, Math.min(endTick, releaseTick)) + 1e-8)
      action = ammoSpent > 0 ? charged : ACTION_MAP.get(ALF_EMPTY_CHARGE_ID)!
    }
    let blockedReason = action.combatUnavailableReason
    if (!blockedReason && !previewWeaponResources && startTick < lockedForegroundUntil) {
      blockedReason = '前一动作仍在持续蓄力或收招'
    }
    if (!blockedReason && !previewWeaponResources && !autoFinisher) {
      blockedReason = stateGateWarning(action, buffs, step.slot, startTick) ?? weaponResourceWarning(action, {
        primary: ammoSpent ?? weapon.values.primary[step.slot],
        secondary: weapon.values.secondary[step.slot],
        auxiliary: weapon.values.auxiliary[step.slot],
      })
      if (!blockedReason && action.enforceCombo) {
        const last = events.at(-1)
        const prior = last && ACTION_MAP.get(last.actionId)
        if (!last || last.slot !== step.slot || last.warnings.length || startTick - last.endTick > 15 ||
          !prior || !action.requiredPrevSkillIds.includes(prior.skillId)) {
          blockedReason = '需在前置动作后衔接'
        }
      }
    }
    if (blockedReason) {
      warnings.push({ tick: startTick, stepId: step.id, message: `${ch.name} ${action.name}: ${blockedReason}` })
      events.push({
        stepId: step.id, slot: step.slot, characterId: ch.id, characterName: ch.name,
        actionId: action.id, actionName: action.name, shortName: action.shortName, skillType: action.skillType,
        element: action.element, startTick, endTick, durationTicks, damage: 0,
        ...visualPosition,
        breakdown: {
          pipeline: action.pipeline, sourceStat: 0, defenseRatio: 0, postDefBase: 0,
          effectiveScale: 0, generalDmgMult: 1, elemDmgMult: 1, resNetMult: 1, critOrAmpMult: 1,
          stage2Mult: 1, stage3FinalMult: 1, expectedDamage: 0, nonCritDamage: 0, critDamage: 0,
        },
        isStunnedHit: false, reactorBefore, reactorAfter: reactorBefore, ultBefore, ultAfter: ultBefore,
        stunBefore: Math.round(stunBefore), stunAfter: Math.round(stunBefore),
        stunApplied: 0, stunPotentialWhileStunned: 0,
        warnings: [blockedReason], weaponResourceBlocked: !action.combatUnavailableReason, activeBuffs: [],
      })
      pendingCheckpoints.add(endTick)
      continue
    }
    if (action.locksForeground) lockedForegroundUntil = endTick
    if (activeSlot !== step.slot) {
      for (const buff of [...buffs, ...buffSpans]) {
        if (buff.id === 'guna_illumination' && buff.targetSlot === activeSlot && buff.endTick > startTick) buff.endTick = startTick
      }
    }
    activeSlot = step.slot
    weapon.setActiveSlot(step.slot)
    const pendingQuenchEnd = ashleyQuenchEndTicks[step.slot]
    const pausesQuench = action.id === '1501_15014102_ChargeAttack' && build.constellation >= 2 &&
      pendingQuenchEnd !== undefined && startTick < pendingQuenchEnd
    if (pausesQuench) {
      ashleyQuenchEndTicks[step.slot] = pendingQuenchEnd + durationTicks
      for (const buff of [...buffs, ...buffSpans]) {
        if (buff.id === ASHLEY_QUENCH_BUFF_ID && buff.sourceSlot === step.slot && buff.endTick === pendingQuenchEnd) {
          buff.endTick += durationTicks
        }
      }
      for (const buff of pendingBuffs) {
        if (buff.id === 'ashley_quench_end_skill' && buff.sourceSlot === step.slot && buff.startTick === pendingQuenchEnd) {
          buff.startTick += durationTicks
          buff.endTick += durationTicks
          pendingCheckpoints.add(buff.startTick)
        }
      }
    }
    const durationAdjusted = visualSpan && !action.timeStopMaskTicks && action.weaponResources?.length
      ? { ...action, weaponResources: action.weaponResources.map((change) => ({
          ...change, tick: calculationTick(step.startTick + (change.tick ?? 0)) - startTick,
        })) }
      : action
    weapon.apply(pausesQuench ? { ...durationAdjusted, suppressRegenTrack: 'primary' } : durationAdjusted,
      step.slot, startTick, durationTicks)
    const stepWarnings: string[] = []

    // Check prerequisites & consume costs
    if (action.reactorCost > 0) {
      if (reactorEnergy + 0.2 < action.reactorCost) {
        stepWarnings.push(`反应釜不足 1 格（当前 ${reactorEnergy.toFixed(1)}/${REACTOR_PIP_COST.toFixed(1)}）`)
      }
      reactorEnergy = Math.max(0, reactorEnergy - action.reactorCost)
    }

    if (action.ultCost > 0) {
      if (slotUlt[step.slot] + 0.5 < action.ultCost) {
        stepWarnings.push(`绝技能量不足（当前 ${slotUlt[step.slot].toFixed(1)}/${action.ultCost}）`)
      }
      slotUlt[step.slot] = 0
    }

    if (action.requiresStunned || action.skillType === 'Execution') {
      if (!isStunned) {
        stepWarnings.push('处决技要求敌人处于晕眩状态')
      } else if (startTick >= enemyStunEndTick) {
        stepWarnings.push('处决窗口已结束，敌人正在回韧')
      } else if (executedInCurrentStun) {
        stepWarnings.push('本次晕眩周期已施放过处决技（单次破韧仅可处决 1 次）')
      } else {
        executedInCurrentStun = true
        // 处决期间眩晕条完全锁定暂停倒计时（处决动画不消耗剩余晕眩时间）
        stunLockEndTick = endTick
        enemyStunEndTick += durationTicks
        enemyStunRecoveryEndTick = getStunRecoveryEndTick(enemy, enemyStunEndTick)
      }
    }

    if (action.cooldownTicks > 0) {
      const cdEnd = slotCooldowns[step.slot][action.skillType] ?? 0
      if (startTick < cdEnd) {
        stepWarnings.push(`${action.name} 冷却未就绪（剩余 ${((cdEnd - startTick) / 10).toFixed(1)}s）`)
      }
      slotCooldowns[step.slot][action.skillType] = startTick + action.cooldownTicks
    }

    if (action.staminaCost !== 0) {
      teamStamina = clamp(teamStamina - action.staminaCost, 0, TEAM_STAMINA_MAX)
    }

    // Trigger action start buffs & equipped reactor catalysts
    if (!stepWarnings.length && !successfulParry) {
      const { reactorRefund } = triggerBuiltinBuffs(buffs, (buff) => registerBuff(buff, startTick), startTick, endTick, step.slot, build, action, teamElementSet, computed)
      motiveBuffs.onCast(step.slot, action, startTick)
      if (action.skillType === 'ChainSkill' && gunaSlot !== undefined && step.slot !== gunaSlot && illumination > 0) {
        illumination--
        registerBuff({ id: 'guna_illumination', name: '光照', sourceSlot: gunaSlot, sourceName: '古科', targetSlot: step.slot,
          startTick, endTick: startTick + 160, effects: { ampRate: 0.10 }, summary: '振幅系数+10% · 16秒 · 离场移除' }, startTick)
      }
      if (ch.id === '1008') {
        const previous = buffs.find((buff) => buff.id === 'bentham_standard_schedule' && buff.sourceSlot === step.slot &&
          startTick >= buff.startTick && startTick < buff.endTick)
        const ampMult = action.skillType === 'ChainSkill' ? 0.4 : action.skillType === 'SelfSkill' && previous
          ? Math.min(0.8, (previous.effects.ampMult ?? 0.4) + 0.1) : 0
        if (ampMult) registerBuff({
          id: 'bentham_standard_schedule', name: '标准日程', sourceSlot: step.slot, sourceName: ch.name, targetSlot: step.slot,
          startTick, endTick: startTick + 60, effects: { ampMult }, summary: `振幅倍率+${Math.round(ampMult * 100)}% · 6秒`,
        }, startTick)
      }
      const equipsDancer = build.revelationId === '72805235'
      if (equipsDancer && ['BasicAttack', 'ChargeAttack', 'SelfSkill'].includes(action.skillType)) {
        const prior = buffs.find((buff) => buff.id === 'silk_dance' && buff.sourceSlot === step.slot && buff.endTick > startTick)
        const stacksBefore = Math.round((prior?.effects.elemDmg?.凝结 ?? 0) / 0.015)
        const stacks = Math.min(10, stacksBefore + 1)
        if (stacksBefore === 9) pomegranateKiss.add(step.slot)
        registerBuff({ id: 'silk_dance', name: '纱舞', sourceSlot: step.slot, sourceName: '杀死汝爱', targetSlot: step.slot,
          startTick, endTick: startTick + 160, effects: { elemDmg: { 凝结: stacks * 0.015 } },
          summary: `凝结伤害+${Number((stacks * 1.5).toFixed(1))}% · ${stacks}层 · 16秒` }, startTick)
      }
      for (const notes of researchNotes) {
        notes.expiries = notes.expiries.filter((expiry) => expiry > startTick)
        if (notes.slot === step.slot && ['SelfSkill', 'ChainSkill', 'Ultimate'].includes(action.skillType)) {
          notes.expiries.push(startTick + 400)
          if (notes.expiries.length > 3) notes.expiries.shift()
        }
        if (action.skillType === 'ChainSkill' && notes.expiries.shift() !== undefined) {
          registerBuff({ id: `research_notes_${step.slot}`, name: '实验记录', sourceSlot: notes.slot,
            sourceName: '苏生的怪物', targetSlot: step.slot, startTick, endTick: startTick + 160,
            effects: { ampMult: 0.415 }, summary: '振幅倍率+41.5% · 16秒' }, startTick)
        }
      }
      if (reactorRefund > 0) {
        reactorEnergy = clamp(reactorEnergy + reactorRefund, 0, REACTOR_MAX)
      }
      if (action.id === ASHLEY_QUENCH_ACTION_ID) {
        ashleyQuenchEndTicks[step.slot] = getAshleyQuenchEndTick(startTick)
      }
    }

    // Compute live runtime stats
    const { stats: liveStats, activeInfos, resonanceBuffs, catalystMods, targetDamageTakenPct } = buildRuntimeStats(
      computed.stats, buffs, step.slot, startTick, action.element,
    )
    if (computed.activeSuitId === '2' && !computed.suitThresholdMet && liveStats.ampRate > 0.5) liveStats.ampMult += 0.42
    if (isAshleyFinisher) {
      ashleyQuenchEndTicks[step.slot] = undefined
      for (const buff of [...buffs, ...buffSpans]) {
        if (buff.id === ASHLEY_QUENCH_BUFF_ID && buff.sourceSlot === step.slot && buff.endTick > startTick) {
          buff.endTick = startTick
        }
      }
    }
    const skillLevelIndex = getActionSkillLevelIndex(action, build)
    const ammoMultiplier = (action.ammoDamage?.bonusPerRound ?? 0) * (ammoSpent ?? 0)
    const baseScale = (action.scalesLv1To20[skillLevelIndex] ?? action.scalesLv1To20[0] ?? 1) +
      (action.ammoDamage?.shotScalesLv1To20[skillLevelIndex] ?? 0) * ammoMultiplier
    const visualStart = visualPosition.visualStartTick ?? startTick
    const visualDuration = (visualSpan?.endTick ?? endTick) - visualStart
    const timings = action.directHitTimings
    const directTimings = !stepWarnings.length && timings?.length && timings.every(({ tick }) => tick <= visualDuration)
      ? timings : undefined
    const canBuildPursuit = !stepWarnings.length && !successfulParry && (action.pipeline === 'normal_direct' ||
      action.pipeline === 'followup_direct' || action.pipeline === 'true_damage')
    const canBuildResonance = canBuildPursuit && !catalystMods.blockStunAndResonance && action.resonanceGain > 0
    const resonanceMultiplier = canBuildResonance
      ? getResonanceEfficiencyMultiplier((liveStats.resonanceEfficiency ?? 0) + catalystMods.resonanceRateBonus)
      : 1
    const resonanceHits: Array<{ gain: number; tick: number; visualTick: number; hitIndex: number }> = []
    const firstAttackHitIndex = attackHitTicks.length
    if (trackOverloadHits && successfulParry) attackHitTicks.push(startTick)
    let weightedDefenseLoss = 0
    let hitWeight = 0
    let actionPursuit = enemyPursuit
    if (canBuildPursuit) {
      for (const [index, [pursuit, resonance, weight]] of (action.buildupHits ?? [[0, action.resonanceGain, 1]]).entries()) {
        let visualTick = visualPosition.visualStartTick ?? startTick
        if ((canBuildResonance && resonance > 0) || (trackOverloadHits && action.hitCount > 0)) {
          const offset = action.buildupHitTicks?.[index] ?? 0
          visualTick = Math.min(visualSpan?.endTick ?? endTick, visualTick + offset)
        }
        const tick = calculationTick(visualTick)
        // Damage rows that share one attack timing offer only one overload discharge.
        if (trackOverloadHits && action.hitCount > 0 && (weight > 0 || resonance > 0 || pursuit > 0) &&
          (attackHitTicks.length === firstAttackHitIndex || attackHitTicks.at(-1) !== tick)) {
          attackHitTicks.push(tick)
        }
        if (canBuildResonance && resonance > 0) {
          resonanceHits.push({ gain: getHitResonanceGain(resonance, resonanceMultiplier, isStunned ? actionPursuit : 1),
            tick, visualTick, hitIndex: attackHitTicks.length - 1 })
        }
        actionPursuit = addPursuit(actionPursuit, liveStats.breakBoost, pursuit)
        if (isStunned) {
          const weightedHit = index > 0 && action.ammoDamage && ammoSpent
            ? weight * (1 + action.ammoDamage.bonusPerRound * ammoSpent) : weight
          weightedDefenseLoss += actionPursuit * weightedHit
          hitWeight += weightedHit
        }
      }
    }
    if (!directTimings) enemyPursuit = actionPursuit

    // Calculate Direct Action Damage
    const hitInput = {
      pipeline: action.pipeline,
      attackerLevel: build.level,
      sourceStat: liveStats.atk,
      baseScale,
      element: action.element,
      skillType: action.skillType,
      isAssistantAttack: action.isAssistantAttack,
      stats: liveStats,
      enemy,
      isStunned,
      nonBreakCoefficient: ch.nonBreakCoefficient,
      targetDefenseLoss: hitWeight > 0 ? weightedDefenseLoss / hitWeight : actionPursuit,
      targetDamageTakenPct,
      isCrit: 'expected' as const,
      useEnhancedAmplitude: formulaConfig.useEnhancedAmplitude,
    }
    const breakdown = calculateHitDamage(hitInput)

    const hitDamage = action.hitCount > 0 ? breakdown.expectedDamage : 0
    if (!stepWarnings.length && hitDamage > 0 && action.skillType === 'Ultimate' && action.element === '凝结' && pomegranateKiss.delete(step.slot)) {
      if (!catalystMods.blockStunAndResonance) resonanceHits.push({
        gain: 100, tick: startTick, visualTick: visualPosition.visualStartTick ?? startTick, hitIndex: -1,
      })
    }
    if (action.hitCount === 0) {
      breakdown.expectedDamage = 0
      breakdown.critDamage = 0
      breakdown.nonCritDamage = 0
    }
    if (!directTimings) {
      directDamage += hitDamage
      slotDamage[step.slot] = (slotDamage[step.slot] ?? 0) + hitDamage
      if (isStunned) stunWindowDamage += hitDamage
    }

    // Gains: Reactor (Temporary Liquid), Ult (Permanent Liquid), Stun, Resonance
    const extraCatalystReactor =
      catalystMods.reactorGainOnHit > 0 && action.element === '燃烧' ? catalystMods.reactorGainOnHit : 0
    const reactorGain = successfulParry ? enemy.parryReactorGain ?? 0 : action.reactorGain + extraCatalystReactor
    reactorEnergy = clamp(reactorEnergy + reactorGain, 0, REACTOR_MAX)

    if (action.ultGain > 0) {
      const selfGain = action.ultGain * liveStats.ultChargeEff
      slotUlt[step.slot] = clamp(slotUlt[step.slot] + selfGain, 0, slotUltMax[step.slot])
      if (formulaConfig.offFieldUltShareRatio > 0) {
        // 《白银之城数据机制导论》(2026/12/06) §4.2.3：
        // 后台分摊（同/异元素统一 50%）严格使用未缩放基础值 E_有效基础 × 50%，零效率放大隔离（不吃前台与后台双方绝技准备效率）
        const offFieldGain = action.ultGain * formulaConfig.offFieldUltShareRatio
        for (const m of team) {
          if (m.characterId && m.slot !== step.slot) {
            slotUlt[m.slot] = clamp(
              slotUlt[m.slot] + offFieldGain,
              0,
              slotUltMax[m.slot],
            )
          }
        }
      }
    }

    // Enemy Stun build-up
    const stunPotential = !stepWarnings.length && !catalystMods.blockStunAndResonance && action.stunGain > 0
      ? estimateActionStunGain(action, liveStats.stunGainRate ?? 0, enemy)
      : 0
    let stunApplied = 0
    if (enemyStunStartTick < 0 && stunPotential > 0) {
      stunApplied = Math.min(enemy.maxStun - enemyStun, stunPotential)
      enemyStun += stunApplied
      if (enemyStun >= enemy.maxStun) {
        stunCount += 1
        enemyStunStartTick = endTick
        enemyStunEndTick = endTick + Math.round(enemy.stunDurationSec * 10)
        enemyStunRecoveryEndTick = getStunRecoveryEndTick(enemy, enemyStunEndTick)
        executedInCurrentStun = false
      }
    }

    // Full gauges trigger resonance. Keep its own timestamp, snapshot and credited hits alongside the action totals.
    let triggeredResonance: TimelineEventResult['triggeredResonance']
    const resonanceBuildup: TimelineEventResult['resonanceBuildup'] = resonanceHits.length
      ? { before: enemyResonance[action.element], hits: [] }
      : undefined
    for (const [index, { gain, tick: triggerTick, visualTick, hitIndex }] of resonanceHits.entries()) {
      enemyResonance[action.element] += gain
      if (enemyResonance[action.element] >= enemy.resonanceThreshold) {
        const overflow = enemyResonance[action.element] - enemy.resonanceThreshold
        enemyResonance[action.element] = 0
        if (catalystMods.reactorGainOnResonance > 0) {
          reactorEnergy = clamp(reactorEnergy + catalystMods.reactorGainOnResonance, 0, REACTOR_MAX)
        }
        const burstInput = {
          element: action.element,
          triggerLevel: build.level,
          triggerStats: liveStats,
          teamAvgResonanceBurst: elemBurstAvg[action.element],
          enemy,
          isStunned,
          overflowResonance: overflow,
          targetDamageTakenPct,
          useEnhancedAmplitude: formulaConfig.useEnhancedAmplitude,
        }
        const spec = RESONANCE_SPECS[action.element]
        const hits = action.element === '凝结' && ch.id === '1008'
          ? [...spec.hits, [20, ZERO_DEGREE_HIT_SCALE] as const, [23, ZERO_DEGREE_HIT_SCALE] as const]
          : spec.hits
        const firstScale = hits[0]?.[1] ?? 0
        const firstHit = calculateResonanceHit(burstInput, firstScale)
        const resonance: TimelineResonanceEvent = {
          id: `${step.id}:${index}`, stepId: step.id, slot: step.slot, triggerTick, visualTick,
          element: action.element, effectName: spec.name, damage: 0, hits: [],
          panel: {
            attack: firstHit.sourceStat,
            teamAvgResonanceBurst: burstInput.teamAvgResonanceBurst,
            ampRate: liveStats.ampRate,
            ampMult: liveStats.ampMult,
            effectiveAmpRate: clamp(liveStats.ampRate - enemy.critRes, 0, 1),
            expectedAmpMult: firstHit.critOrAmpMult,
            generalDmgMult: firstHit.generalDmgMult,
            elemDmgMult: firstHit.elemDmgMult,
            resNetMult: firstHit.resNetMult,
            abnormalResMult: Math.max(0, 1 - enemy.abnormalRes),
            finalDmgMult: firstHit.stage3FinalMult,
            finalDmgFlat: liveStats.finalDmgFlat,
            targetDamageTakenPct,
            stunVulnerability: enemy.stunVulnerability ?? 0,
            unstunnedDamageReduction: enemy.unstunnedDamageReduction ?? 0,
            overflowResonance: overflow,
            overflowMult: getResonanceOverflowMultiplier(action.element, overflow),
          },
          activeBuffs: resonanceBuffs,
        }
        resonances.push(resonance)
        let rDmg = 0
        let previousDamage: { scale: number; normalDamage: number; stunnedDamage: number; effectiveScale: number } | undefined
        for (const [offset, scale] of hits) {
          if (offset === 0) {
            const hit = scale === firstScale ? firstHit : calculateResonanceHit(burstInput, scale)
            rDmg += hit.expectedDamage
            resonance.hits.push({
              tick: triggerTick, visualTick, damage: hit.expectedDamage, effectiveScale: hit.effectiveScale, isStunned,
            })
            continue
          }
          if (previousDamage?.scale !== scale) {
            const normal = !isStunned && scale === firstScale
              ? firstHit : calculateResonanceHit({ ...burstInput, isStunned: false }, scale)
            const stunned = isStunned && scale === firstScale
              ? firstHit : calculateResonanceHit({ ...burstInput, isStunned: true }, scale)
            previousDamage = {
              scale,
              normalDamage: normal.expectedDamage,
              stunnedDamage: stunned.expectedDamage,
              effectiveScale: normal.effectiveScale,
            }
          }
          const { normalDamage, stunnedDamage, effectiveScale } = previousDamage
          const pending = { tick: triggerTick + offset, normalDamage, stunnedDamage, effectiveScale, resonance }
          if (action.element === '电激') {
            overloads.push({ eventIndex: events.length, triggerTick, hitIndex, discharge: pending })
          } else {
            const scheduled = pendingResonance.get(events.length) ?? []
            scheduled.push(pending)
            pendingResonance.set(events.length, scheduled)
          }
        }
        if (action.element === '凝结' && ch.id === '1008' && build.constellation >= 5) {
          registerBuff({ id: 'bentham_zero_degree_team', name: '看不见的手', sourceSlot: step.slot, sourceName: ch.name,
            targetSlot: 'team', startTick: triggerTick, endTick: triggerTick + 400, effects: { elemDmg: { 凝结: 0.15 } },
            summary: '全队凝结伤害+15% · 40秒' }, startTick)
        }
        resonanceDamage += rDmg
        resonance.damage += rDmg
        resonanceCount += 1
        slotDamage[step.slot] = (slotDamage[step.slot] ?? 0) + rDmg
        if (isStunned) stunWindowDamage += rDmg
        triggeredResonance ??= {
          element: action.element,
          effectName: spec.name,
          damage: 0,
        }
        triggeredResonance.damage += rDmg
      }
      resonanceBuildup?.hits.push({ visualTick, gain, after: enemyResonance[action.element] })
    }

    if (!stepWarnings.length && !successfulParry) {
      if (!directTimings && hitDamage > 0 && action.element === '燃烧') resolveRoseBlooms(startTick, true)
      afterCharacterAction(action, build, step.slot, startTick, endTick, hitDamage > 0)
      if (!directTimings) motiveBuffs.afterCast(step.slot, action, startTick)
      if (!directTimings && hitDamage > 0) motiveBuffs.onHit(step.slot, action, startTick)
      if (triggeredResonance) motiveBuffs.onResonance(step.slot, startTick)
    }

    for (const msg of stepWarnings) {
      warnings.push({ tick: startTick, stepId: step.id, message: `${ch.name} ${action.name}: ${msg}` })
    }

    const event: TimelineEventResult = {
      stepId: step.id,
      slot: step.slot,
      characterId: ch.id,
      characterName: ch.name,
      actionId: action.id,
      actionName: action.name,
      shortName: action.shortName,
      skillType: action.skillType,
      element: action.element,
      startTick,
      endTick,
      durationTicks,
      ...visualPosition,
      ammoSpent,
      ashleyQuenchEndTick: pausesQuench ? ashleyQuenchEndTicks[step.slot] : undefined,
      damage: (directTimings ? 0 : hitDamage) + (triggeredResonance?.damage ?? 0),
      breakdown,
      isStunnedHit: isStunned,
      reactorBefore: Number(reactorBefore.toFixed(1)),
      reactorAfter: Number(reactorEnergy.toFixed(1)),
      ultBefore: Number(ultBefore.toFixed(1)),
      ultAfter: Number(slotUlt[step.slot].toFixed(1)),
      stunBefore: Math.round(stunBefore),
      stunAfter: Math.round(isStunned ? stunBefore : enemyStun),
      stunApplied,
      stunPotentialWhileStunned: isStunned ? stunPotential : 0,
      resonanceBuildup,
      triggeredResonance,
      selfCheckNote: autoFinisher ? '共燃于烬在淬火结束时自动触发' : undefined,
      warnings: stepWarnings,
      matchedRuleId: step.matchedRuleId,
      matchedRuleLabel: step.matchedRuleLabel,
      activeBuffs: activeInfos,
    }
    events.push(event)

    if (directTimings) {
      const hitAction = action
      const hits: NonNullable<TimelineEventResult['directHits']> = []
      event.directHits = hits
      event.isStunnedHit = false
      const batches = new Map<number, Array<{ scale: number; pursuit: number }>>()
      for (const [index, timing] of directTimings.entries()) {
        const visualTick = visualStart + timing.tick
        const scale = (timing.scales[skillLevelIndex] ?? timing.scales[0]) * (index > 0 ? 1 + ammoMultiplier : 1)
        const pursuit = action.buildupHits?.[index]?.[0] ?? 0
        const batch = batches.get(visualTick)
        if (batch) batch.push({ scale, pursuit })
        else batches.set(visualTick, [{ scale, pursuit }])
      }
      for (const [visualTick, batch] of batches) {
        const tick = calculationTick(visualTick)
        pendingDirectHits.push({ tick, visualTick, apply: () => {
          const current = buildRuntimeStats(computed.stats, buffs, step.slot, tick)
          if (computed.activeSuitId === '2' && !computed.suitThresholdMet && current.stats.ampRate > 0.5) current.stats.ampMult += 0.42
          const stunned = tick >= enemyStunStartTick && tick < enemyStunRecoveryEndTick
          let batchDamage = 0
          const firstBatch = hits.length === 0
          for (const { scale, pursuit } of batch) {
            if (canBuildPursuit) enemyPursuit = addPursuit(enemyPursuit, current.stats.breakBoost, pursuit)
            const damage = calculateHitDamage({ ...hitInput, stats: current.stats, sourceStat: current.stats.atk,
              baseScale: scale, isStunned: stunned, targetDefenseLoss: enemyPursuit,
              targetDamageTakenPct: current.targetDamageTakenPct })
            hits.push({ tick, visualTick, damage: damage.expectedDamage, isStunned: stunned,
              effectiveScale: damage.effectiveScale, nonCritDamage: damage.nonCritDamage, critDamage: damage.critDamage })
            if (hits.length === 1) {
              event.breakdown = damage
              event.activeBuffs = current.activeInfos
            } else {
              event.breakdown.expectedDamage += damage.expectedDamage
              event.breakdown.nonCritDamage += damage.nonCritDamage
              event.breakdown.critDamage += damage.critDamage
              event.breakdown.effectiveScale += damage.effectiveScale
            }
            batchDamage += damage.expectedDamage
          }
          event.damage += batchDamage
          event.isStunnedHit ||= stunned
          directDamage += batchDamage
          slotDamage[step.slot] = (slotDamage[step.slot] ?? 0) + batchDamage
          if (stunned) stunWindowDamage += batchDamage
          if (batchDamage > 0 && hitAction.element === '燃烧') resolveRoseBlooms(tick, true)
          if (hits.length === directTimings.length) motiveBuffs.afterCast(step.slot, hitAction, tick)
          if (batchDamage > 0 && firstBatch) motiveBuffs.onHit(step.slot, hitAction, tick)
        } })
        pendingCheckpoints.add(tick)
      }
      pendingDirectHits.sort((a, b) => a.visualTick - b.visualTick)
      settleDirectHitsThrough(startTick, visualStart)
    }

    recordSnapshot(startTick, visualPosition.visualStartTick)
    pendingCheckpoints.add(endTick)
  }
  recordCheckpointsThrough(lastEndTick)
  const minimumCalculationEndTick = calculationTick(minimumEndTick)
  if (minimumCalculationEndTick > lastEndTick) {
    lastEndTick = minimumCalculationEndTick
    recordCheckpointsThrough(lastEndTick)
    advanceWithResources(lastEndTick)
    recordSnapshot(lastEndTick)
  }
  if (openingResources) replay?.captureResources?.(openingResources, readResources())
  replay?.captureCarryover?.({
    buffs: [...buffs, ...pendingBuffs].filter(({ endTick }) => endTick > lastEndTick)
      .map((buff) => ({ ...buff, startTick: Math.max(0, buff.startTick - lastEndTick), endTick: buff.endTick - lastEndTick }))
      .sort((a, b) => a.sourceSlot - b.sourceSlot || a.id.localeCompare(b.id) || a.startTick - b.startTick),
    cooldowns: slotCooldowns.map((cooldowns) => Object.fromEntries(
      Object.entries(cooldowns).filter(([, end]) => end > lastEndTick).map(([id, end]) => [id, end - lastEndTick]),
    )),
    quenchEnds: ashleyQuenchEndTicks.map((end) => end !== undefined && end >= lastEndTick ? end - lastEndTick : undefined),
  })

  if (overloads.length) {
    const attackHits = attackHitTicks.map((tick, index) => ({ tick, index })).sort((a, b) => a.tick - b.tick || a.index - b.index)
    overloads.sort((a, b) => a.triggerTick - b.triggerTick || a.hitIndex - b.hitIndex)
    const overloadTicks = Math.round(RESONANCE_SPECS['电激'].durationSec * 10)
    let cursor = 0
    for (const [index, overload] of overloads.entries()) {
      const { eventIndex, triggerTick, hitIndex, discharge } = overload
      const next = overloads[index + 1]
      const scheduled = pendingResonance.get(eventIndex) ?? []
      pendingResonance.set(eventIndex, scheduled)
      while (cursor < attackHits.length) {
        const hit = attackHits[cursor]
        if (hit.tick > triggerTick || (hit.tick === triggerTick && hit.index > hitIndex)) break
        cursor++
      }
      for (let count = 0; count < SUPERCONDUCT_HIT_LIMIT && cursor < attackHits.length; count++, cursor++) {
        const hit = attackHits[cursor]
        if (hit.tick >= triggerTick + overloadTicks || (next &&
          (hit.tick > next.triggerTick || (hit.tick === next.triggerTick && hit.index > next.hitIndex)))) break
        scheduled.push({ ...discharge, tick: hit.tick + discharge.tick - triggerTick })
      }
    }
  }

  for (const [eventIndex, pendingHits] of pendingResonance) {
    const event = events[eventIndex]
    const resonance = event.triggeredResonance!
    resonance.hits = []
    pendingHits.sort((a, b) => a.tick - b.tick)
    for (const { tick, normalDamage, stunnedDamage, effectiveScale, resonance: burst } of pendingHits) {
      if (tick > lastEndTick) break
      const isStunned = getHudStateAtTick({ snapshots }, tick)?.enemyStunned ?? false
      const damage = isStunned ? stunnedDamage : normalDamage
      resonance.hits.push({ tick, damage, isStunned })
      resonance.damage += damage
      burst.damage += damage
      burst.hits.push({ tick, visualTick: visualTickFromCalculation(tick, visualTimeline?.intervals), damage, effectiveScale, isStunned })
      event.damage += damage
      slotDamage[event.slot] += damage
      resonanceDamage += damage
      if (isStunned) stunWindowDamage += damage
    }
  }

  const totalDamage = directDamage + resonanceDamage
  const totalSeconds = Math.max(0.1, Number((lastEndTick / 10).toFixed(1)))
  const dps = lastEndTick > 0 ? Math.round(totalDamage / totalSeconds) : 0
  const slotShare: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 }
  for (const s of [0, 1, 2, 3]) {
    slotShare[s] = totalDamage > 0 ? Number(((slotDamage[s] / totalDamage) * 100).toFixed(1)) : 0
  }

  return {
    totalTicks: lastEndTick,
    ...(visualTimeline && {
      visualTotalTicks: Math.max(visualTickFromCalculation(lastEndTick, visualTimeline.intervals),
        ...Array.from(visualTimeline.spans.values(), (span) => span.endTick)),
      timeStopIntervals: visualTimeline.intervals,
    }),
    totalSeconds,
    totalDamage,
    directDamage,
    resonanceDamage,
    stunWindowDamage,
    dps,
    phaseTransitionActive,
    distinctElements,
    stunCount,
    resonanceCount,
    slotDamage,
    slotShare,
    events,
    resonances,
    buffSpans,
    snapshots,
    warnings,
    initialCooldowns: replay?.carryover?.cooldowns,
  }
}

/** Read the latest action state and advance the stun timer to the cursor, including gaps. */
export function getHudStateAtTick(result: Pick<TimelineResult, 'snapshots'>, tick: number, visualTick?: number): CursorHudState | null {
  if (!result.snapshots.length) return null
  let best = result.snapshots[0]
  for (const snap of result.snapshots) {
    if (snap.tick > tick) break
    if (snap.tick === tick && visualTick !== undefined && snap.visualTick !== undefined && snap.visualTick > visualTick) break
    best = snap
  }
  const cursorTick = Math.max(best.tick, tick)
  const elapsed = (cursorTick - best.tick) / 10
  const isStunned = cursorTick >= best.enemyStunStartTick && cursorTick < best.enemyStunRecoveryEndTick
  const isRecovering = isStunned && cursorTick >= best.enemyStunEndTick
  const stunExpired = best.enemyStunRecoveryEndTick >= 0 && cursorTick >= best.enemyStunRecoveryEndTick
  const remainTicks = isStunned ? Math.max(0, best.enemyStunEndTick - Math.max(cursorTick, best.enemyStunLockEndTick)) : 0
  let gauge = best.enemyStun
  if (isRecovering) {
    gauge = Math.round(best.enemyMaxStun * (best.enemyStunRecoveryEndTick - cursorTick) / (best.enemyStunRecoveryEndTick - best.enemyStunEndTick))
  } else if (stunExpired) gauge = 0
  return {
    ...best,
    tick: cursorTick,
    timeSec: cursorTick / 10,
    enemyStun: gauge,
    enemyStunned: isStunned,
    enemyStunLocked: isStunned && cursorTick < best.enemyStunLockEndTick,
    enemyStunRecovering: isRecovering,
    enemyExecutionAvailable: isStunned && !isRecovering && !best.enemyExecutionUsed,
    enemyStunRemainSec: remainTicks / 10,
    enemyStunRecoveryRemainSec: isRecovering ? (best.enemyStunRecoveryEndTick - cursorTick) / 10 : 0,
    enemyVulnerabilityPct: stunExpired ? 100 : best.enemyVulnerabilityPct,
    slotResource: advanceWeaponResource(best.slotResource, best.slotResourceRates.primary, best.slotResourceMax, elapsed),
    slotSecondaryResource: advanceWeaponResource(best.slotSecondaryResource, best.slotResourceRates.secondary, best.slotSecondaryResourceMax, elapsed),
    slotAuxiliaryResource: advanceWeaponResource(best.slotAuxiliaryResource, best.slotResourceRates.auxiliary, best.slotAuxiliaryResourceMax, elapsed),
    activeBuffs: best.activeBuffs.filter((buff) => buff.endTick > cursorTick),
  }
}

export interface InsertableActionItem {
  action: ActionDef
  durationTicks: number
  allowed: boolean
  isComboFollowUp: boolean
  reason?: string
}

/**
 * Evaluate which foreground actions for `slot` are currently allowed to be inserted at `cursorTick`,
 * based on exact battle state at `cursorTick` (unpacked DT_Command combo prerequisites, reactor pips,
 * active foreground slot, ult gauge, enemy stunned state, and skill cooldowns).
 */
export function getAllowedForegroundActionsAtTick(
  team: TeamMemberBuild[],
  steps: RotationStep[],
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  slot: number,
  cursorTick: number,
): InsertableActionItem[] {
  const priorSteps = steps.filter((step) => step.startTick < cursorTick)
  const sim = simulateTimeline(team, priorSteps, enemy, formulaConfig)
  return getAllowedForegroundActionsFromTimeline(team, sim, enemy, formulaConfig, slot,
    calculationTickFromVisual(cursorTick, sim.timeStopIntervals))
}

/** Reuse a simulated prefix when evaluating several actions at the same decision point. */
export function getAllowedForegroundActionsFromTimeline(
  team: TeamMemberBuild[],
  sim: TimelineResult,
  enemy: EnemyDef,
  formulaConfig: FormulaConfig,
  slot: number,
  cursorTick: number,
): InsertableActionItem[] {
  const member = team.find((m) => m.slot === slot)
  if (!member?.characterId) return []
  const charId = member.characterId

  const hud = getHudStateAtTick(sim, cursorTick)

  // Compute cooldown end ticks for this slot from priorSteps
  const cdEndByType: Record<string, number> = { ...sim.initialCooldowns?.[slot] }
  for (const ev of sim.events) {
    if (ev.slot !== slot || ev.weaponResourceBlocked) continue
    const act = ACTION_MAP.get(ev.actionId)
    if (act && act.cooldownTicks > 0) {
      cdEndByType[act.skillType] = Math.max(cdEndByType[act.skillType] ?? 0, ev.startTick + act.cooldownTicks)
    }
  }

  // Last foreground action before cursorTick for combo-chain gating (from DT_Command PreSkill/PreSkills)
  let lastEvent: TimelineEventResult | undefined
  for (let i = sim.events.length - 1; i >= 0; i--) {
    const event = sim.events[i]
    if (!event.weaponResourceBlocked && event.startTick <= cursorTick) {
      lastEvent = event
      break
    }
  }
  const prevAction = lastEvent ? ACTION_MAP.get(lastEvent.actionId) ?? null : null
  // Combo link window: same character remained on-field and gap after previous action end <= 1.5s (15 ticks)
  const sameSlotComboActive = Boolean(
    lastEvent &&
      lastEvent.slot === slot &&
      prevAction &&
      cursorTick - lastEvent.endTick <= 15,
  )

  // Detect active burst-state buffs for this character at cursorTick (e.g. 厄什栗 12s 淬火爆发)
  const hasBurstState = Boolean(
    hud?.activeBuffs.some((b) => b.sourceSlot === slot && b.id === ASHLEY_QUENCH_BUFF_ID),
  )

  const validTeamCount = team.filter((m) => m.characterId).length
  const canAutoFinishAshley = charId === '1501' && getPendingAshleyFinisherTick(sim.events, slot) === cursorTick
  const actions = ACTIONS_BY_CHAR.get(charId) ?? []
  const skillIdToName = new Map<string, string>()
  for (const a of actions) {
    if (!skillIdToName.has(a.skillId)) skillIdToName.set(a.skillId, a.name)
  }

  const rawItems: InsertableActionItem[] = actions.map((action) => {
    const durationTicks = getEffectiveDurationTicks(action, formulaConfig)
    let allowed = true
    let isComboFollowUp = false
    let reason: string | undefined

    if (hud && !(action.id === ASHLEY_FINISHER_ID && canAutoFinishAshley)) {
      reason = stateGateWarning(action, hud.activeBuffs, slot, cursorTick) ?? weaponResourceWarning(action, {
        primary: hud.slotResource[slot],
        secondary: hud.slotSecondaryResource[slot],
        auxiliary: hud.slotAuxiliaryResource[slot],
      })
      allowed = reason === undefined
    }

    // 1. Unpacked DT_Command combo-chain prerequisite check
    if (allowed && !action.isComboStarter && action.requiredPrevSkillIds.length > 0) {
      if (sameSlotComboActive && prevAction && action.requiredPrevSkillIds.includes(prevAction.skillId)) {
        isComboFollowUp = true
      } else {
        allowed = false
        const reqNames = action.requiredPrevSkillIds
          .map((sid) => skillIdToName.get(sid) ?? sid)
          .slice(0, 3)
        reason = `需先施放前置连段：${reqNames.join(' / ')}`
      }
    }

    // 2. Resource / Cooldown / State gating
    if (allowed && action.skillType === 'ChainSkill') {
      const reactor = hud?.reactorEnergy ?? 0
      if (reactor + 0.2 < REACTOR_PIP_COST) {
        allowed = false
        reason = `反应釜不足 1 格（${reactor.toFixed(1)}/${REACTOR_PIP_COST.toFixed(1)}）`
      } else if (validTeamCount > 1 && hud && hud.activeSlot === slot && sim.events.length > 0) {
        allowed = false
        reason = '该角色当前已在前台，需切人触发奇袭技'
      }
    } else if (allowed && action.skillType === 'Ultimate' && action.ultCost > 0) {
      const curUlt = hud?.slotUlt[slot] ?? 0
      const maxUlt = hud?.slotUltMax[slot] ?? action.ultCost
      const cdEnd = cdEndByType.Ultimate ?? 0
      if (curUlt + 0.5 < maxUlt) {
        allowed = false
        reason = `绝技充能未满（${curUlt.toFixed(1)}/${maxUlt}）`
      } else if (cursorTick < cdEnd) {
        allowed = false
        reason = `绝技冷却中（剩 ${((cdEnd - cursorTick) / 10).toFixed(1)}s）`
      }
    } else if (allowed && (action.requiresStunned || action.skillType === 'Execution')) {
      if (!hud?.enemyStunned) {
        allowed = false
        reason = `敌人未晕眩（当前破韧 ${hud?.enemyStun ?? 0}/${enemy.maxStun}）`
      } else if (hud.enemyStunRecovering) {
        allowed = false
        reason = '处决窗口已结束，敌人正在回韧'
      } else if (!hud.enemyExecutionAvailable) {
        allowed = false
        reason = '本次晕眩周期已施放过处决技（处决后剩余晕眩期可继续打易伤输出）'
      }
    } else if (allowed && action.cooldownTicks > 0 && !isComboFollowUp) {
      const cdEnd = cdEndByType[action.skillType] ?? 0
      if (cursorTick < cdEnd) {
        allowed = false
        reason = `冷却中（剩 ${((cdEnd - cursorTick) / 10).toFixed(1)}s）`
      }
    }

    return { action, durationTicks, allowed, isComboFollowUp, reason }
  })

  // 3. Enforce STRICT 1-action-per-inputKey resolution (every button corresponds to at most ONE active action
  //    in the current combo/burst state, eliminating duplicate E / LMB / Z / 处决 entries!)
  const scoreItemForKey = (item: InsertableActionItem): number => {
    let score = 0
    const a = item.action
    if (item.isComboFollowUp) score += 1000
    if (hasBurstState && (a.ashleyMode === 'flare' || a.name.includes('爆发普攻'))) score += 600
    if (a.comboSource === 'dt_command') score += 400
    if (a.weaponResources?.some((change) => change.min && change.set === undefined && (change.delta ?? 0) < 0 &&
        (a.inputKey === '长按 LMB' || a.inputKey === 'E'))) score += 500
    if (a.inputKey === '长按 LMB' && a.weaponResources?.some((change) => change.min && change.set === 0)) score += 500
    if (a.inputKey === 'LMB') {
      if (a.name === '普攻 A1' || a.name === 'A1') score += 300
      if (a.skillType === 'BasicAttack') score += 50
    } else if (a.inputKey === 'E') {
      if (a.skillType === 'SelfSkill') score += 200
      if (a.name === '战技 E' || a.name === '技能 E') score += 150
    } else if (a.inputKey === '长按 LMB') {
      if (a.skillType === 'ChargeAttack') score += 200
      if (a.name.includes('Z1') || a.name === '蓄力攻击' || a.name === '普攻蓄力') score += 100
    } else if (a.inputKey === 'Q') {
      if (a.skillType === 'Ultimate') score += 200
      if (a.name === '绝技 Q') score += 100
    } else if (a.inputKey === '处决') {
      if (a.name === '处决技') score += 200
    } else if (a.inputKey === 'Shift') {
      if (a.name === '极限闪反') score += 200
    }
    // Tie-break toward lower skillId (primary skill entry)
    const numericId = Number.parseInt(a.skillId.replace(/\D/g, ''), 10) || 99999999
    score -= numericId * 1e-9
    return score
  }

  const bestByKey = new Map<string, InsertableActionItem>()
  for (const item of rawItems) {
    if (!item.allowed) continue
    const k = item.action.inputKey || item.action.skillType
    const cur = bestByKey.get(k)
    if (!cur || scoreItemForKey(item) > scoreItemForKey(cur)) {
      bestByKey.set(k, item)
    }
  }

  return rawItems.map((item) => {
    if (!item.allowed) return item
    const k = item.action.inputKey || item.action.skillType
    const winner = bestByKey.get(k)
    if (winner && winner.action.id !== item.action.id) {
      const reason = item.action.inputBranchReason ?? (winner.isComboFollowUp && prevAction
        ? `「${prevAction.name}」后该按键触发「${winner.action.name}」`
        : hasBurstState && winner.action.name.includes('爆发普攻')
          ? `淬火状态下该按键触发「${winner.action.name}」`
          : '未知解包动作')
      return {
        ...item,
        allowed: false,
        reason,
      }
    }
    return item
  })
}

function isAtomicForegroundLock(action?: ActionDef | null): boolean {
  return Boolean(action && (action.locksForeground || action.skillType === 'Ultimate' || action.skillType === 'Execution'))
}

function getForegroundLockTicks(action: ActionDef | undefined, durationTicks: number): number {
  return isAtomicForegroundLock(action) ? durationTicks : getChargeDurationTicks(action, durationTicks)
}

/**
 * Snap insertion tick out of any same-slot action or active atomic Ultimate/Execution lock
 * (adapted from NTE prepareInsertionTick, excluding NTE-only 0s time-stop / ring-entry).
 */
export function prepareInsertionTick(
  steps: RotationStep[],
  formulaConfig: FormulaConfig,
  slot: number,
  targetTick: number,
): number {
  let tick = Math.max(0, Math.round(targetTick))
  if (usesVisualTimeline(steps)) {
    const prior = steps.filter((step) => step.startTick < tick)
    return getEarliestVisualStart(buildVisualTimeline(prior, formulaConfig), slot, tick)
  }
  const sorted = [...steps].sort((a, b) => a.startTick - b.startTick)
  for (let pass = 0; pass < sorted.length + 1; pass++) {
    let pushed = false
    let previous: RotationStep | undefined
    for (const s of sorted) {
      const act = ACTION_MAP.get(s.actionId)
      const dur = act ? getEffectiveDurationTicks(act, formulaConfig, s.durationTicksOverride) : 10
      const start = Math.max(0, Math.round(s.startTick))
      if (start < tick) previous = s
      const end = start + (s.slot === slot ? dur : getForegroundLockTicks(act, dur))
      if (start < tick && tick < end) {
        tick = end
        pushed = true
      }
    }
    const action = previous && ACTION_MAP.get(previous.actionId)
    if (previous && previous.slot !== slot && action?.coaxialWindows) {
      const duration = getEffectiveDurationTicks(action, formulaConfig, previous.durationTicksOverride)
      const release = previous.startTick + getForegroundReleaseTicks(action, duration, tick - previous.startTick)
      pushed ||= release > tick
      tick = release
    }
    if (!pushed) break
  }
  return tick
}

/**
 * NTE-inspired foreground collision push-out & downstream gap preservation for Silver Palace.
 * - Same character actions never overlap (covered actions are pushed forward cleanly).
 * - Atomic Ultimate / Execution animations lock the foreground for all teammates until completion.
 * - Cross-character starts maintain a minimum 0.2s quickswap stagger.
 * - Priority belongs to moved/inserted `priorityStepIds`, pushing overlapped steps behind them while
 *   preserving downstream spacing on pushed tracks.
 */
export function normalizeRotationSteps(
  steps: RotationStep[],
  formulaConfig: FormulaConfig,
  priorityStepIds: string[] = [],
): RotationStep[] {
  if (steps.length <= 1) {
    return steps.map((s) => ({ ...s, startTick: Math.max(0, Math.round(s.startTick)) }))
  }
  const cloned = steps.map((s) => ({ ...s, startTick: Math.max(0, Math.round(s.startTick)) }))
  const prioritySet = new Set(priorityStepIds)
  const originalStartTicks = new Map(cloned.map((s) => [s.id, s.startTick]))
  const visual = usesVisualTimeline(steps)

  const cmpSteps = (a: RotationStep, b: RotationStep) => {
    const dt = a.startTick - b.startTick
    if (dt !== 0 || visual) return dt
    const lockDelta =
      Number(isAtomicForegroundLock(ACTION_MAP.get(b.actionId))) -
      Number(isAtomicForegroundLock(ACTION_MAP.get(a.actionId)))
    return lockDelta || a.slot - b.slot
  }

  const applyOrder = (ordered: RotationStep[]) => {
    if (visual) {
      const layout = buildVisualTimeline([], formulaConfig)
      for (const step of ordered) {
        step.startTick = getEarliestVisualStart(layout, step.slot, step.startTick, prioritySet.size > 0)
        appendVisualStep(layout, step, formulaConfig)
      }
      return
    }
    const slotBlockingEnd = new Map<number, number>()
    const foregroundLocks: number[] = []
    let previous: RotationStep | undefined
    let prevDuration = 0

    for (const step of ordered) {
      const act = ACTION_MAP.get(step.actionId)
      const dur = act ? getEffectiveDurationTicks(act, formulaConfig, step.durationTicksOverride) : 10
      let start = Math.max(0, step.startTick)

      // 1. Same-slot overlap push-out
      const slotEnd = slotBlockingEnd.get(step.slot) ?? 0
      if (start < slotEnd) start = slotEnd

      // 2. Atomic Ultimate / Execution foreground lock push-out
      let lockPush = Math.max(0, ...foregroundLocks.filter((endT) => start < endT))
      while (lockPush > start) {
        start = lockPush
        lockPush = Math.max(0, ...foregroundLocks.filter((endT) => start < endT))
      }

      // 3. Minimum stagger between different characters' action starts
      if (previous && previous.slot !== step.slot && prevDuration > 0) {
        start = Math.max(start, previous.startTick + MIN_FOREGROUND_SWITCH_GAP_TICKS)
        // Preserve the recorded timing of legacy axes, checking the runtime window for edited pairs.
        if (prioritySet.has(step.id) || prioritySet.has(previous.id)) {
          const previousAction = ACTION_MAP.get(previous.actionId)
          if (previousAction?.coaxialWindows) {
            start = previous.startTick + getForegroundReleaseTicks(previousAction, prevDuration, start - previous.startTick)
          }
        }
      }

      step.startTick = start
      const end = start + dur
      slotBlockingEnd.set(step.slot, end)
      previous = step
      prevDuration = dur
      const lockTicks = getForegroundLockTicks(act, dur)
      if (lockTicks > 0) {
        foregroundLocks.push(start + lockTicks)
      }
    }
  }

  const resolveOnce = () => {
    if (prioritySet.size === 0) {
      applyOrder([...cloned].sort(cmpSteps))
      return
    }
    const prioSteps = cloned.filter((s) => prioritySet.has(s.id)).sort(cmpSteps)
    if (!prioSteps.length) {
      applyOrder([...cloned].sort(cmpSteps))
      return
    }
    const prioMin = Math.min(...prioSteps.map((s) => s.startTick))
    const pre: RotationStep[] = []
    const post: RotationStep[] = []
    for (const s of cloned) {
      if (prioritySet.has(s.id)) continue
      if (s.startTick < prioMin) pre.push(s)
      else post.push(s)
    }
    pre.sort(cmpSteps)
    post.sort(cmpSteps)
    applyOrder([...pre, ...prioSteps, ...post])
  }

  const preserveGapsOnce = () => {
    const orderedByOrig = [...cloned].sort(
      (a, b) =>
        (originalStartTicks.get(a.id) ?? a.startTick) - (originalStartTicks.get(b.id) ?? b.startTick) ||
        a.slot - b.slot,
    )
    const carriedShiftBySlot = new Map<number, number>()
    for (const step of orderedByOrig) {
      const origTick = originalStartTicks.get(step.id) ?? step.startTick
      const carried = carriedShiftBySlot.get(step.slot) ?? 0
      if (prioritySet.has(step.id)) {
        carriedShiftBySlot.set(step.slot, 0)
        continue
      }
      step.startTick = Math.max(step.startTick, origTick + carried)
      carriedShiftBySlot.set(step.slot, Math.max(carried, step.startTick - origTick))
    }
  }

  const maxPasses = Math.max(2, cloned.length + 1)
  for (let pass = 0; pass < maxPasses; pass++) {
    const before = cloned.map((s) => `${s.id}:${s.startTick}`).join('|')
    resolveOnce()
    preserveGapsOnce()
    const after = cloned.map((s) => `${s.id}:${s.startTick}`).join('|')
    if (after === before) break
  }

  return cloned.sort(cmpSteps)
}

/** Compact steps sequentially from t=0 eliminating empty gaps (like NTE 「前移」). */
export function compactRotationSteps(
  steps: RotationStep[],
  formulaConfig: FormulaConfig,
): RotationStep[] {
  const sorted = [...steps].sort((a, b) => a.startTick - b.startTick)
  const slotEnds = new Map<number, number>()
  let previous: { step: RotationStep; action: ActionDef | undefined; duration: number } | undefined
  return sorted.map((step) => {
    const action = ACTION_MAP.get(step.actionId)
    const duration = action ? getEffectiveDurationTicks(action, formulaConfig, step.durationTicksOverride) : 10
    let startTick = slotEnds.get(step.slot) ?? 0
    if (previous && previous.step.slot !== step.slot) {
      const offset = startTick - previous.step.startTick
      startTick = previous.step.startTick + getForegroundReleaseTicks(previous.action, previous.duration, offset)
    }
    const next = { ...step, startTick }
    slotEnds.set(step.slot, startTick + duration)
    previous = { step: next, action, duration }
    return next
  })
}

