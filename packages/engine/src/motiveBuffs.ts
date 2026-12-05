import { MOTIVE_MAP } from './catalog'
import type { RuntimeBuff } from './timeline'
import type { ActionDef, TeamMemberBuild } from './types'
import type { MotiveChargeSource } from './ultimate'

type BuffEffect = keyof Pick<RuntimeBuff['effects'],
  'atkPct' | 'critRate' | 'critDmg' | 'allDmg' | 'ultChargeEff' | 'stunDmgBonus' | 'ampRate' | 'skillDmg'>

interface MotiveBuffRule {
  trigger: 'skill' | 'chain' | 'ultimate' | 'ultimateAfter' | 'ultimateHit'
  name?: string
  effect: BuffEffect
  amount: RegExp
  duration: number
  team?: boolean
  stacks?: number
}

const chainAttack: MotiveBuffRule = {
  trigger: 'chain', effect: 'atkPct', amount: /自身攻击力提升([\d.]+)%/, duration: 160,
}

const timedRules: Record<string, MotiveBuffRule[]> = {
  '12051001': [
    { ...chainAttack, name: '奇袭增攻' },
    { trigger: 'skill', name: '技能暴击', effect: 'critRate', amount: /自身暴击率提升([\d.]+)%/, duration: 40 },
  ],
  '12035002': [
    { trigger: 'skill', effect: 'ultChargeEff', amount: /绝技准备效率提升([\d.]+)%/, duration: 160 },
  ],
  '12034001': [
    { trigger: 'ultimateAfter', effect: 'atkPct', amount: /全队角色的攻击力提升([\d.]+)%/, duration: 400, team: true },
  ],
  '12034002': [chainAttack],
  '12041002': [chainAttack],
  '12041003': [chainAttack],
  '12045002': [{ ...chainAttack, duration: 150 }],
  '12042002': [
    { trigger: 'chain', effect: 'stunDmgBonus', amount: /晕眩效率伤害加深提升([\d.]+)%/, duration: 150 },
  ],
  '12043001': [
    { trigger: 'skill', effect: 'ampRate', amount: /自身振幅系数提升([\d.]+)%/, duration: 120, stacks: 2 },
  ],
  '12046001': [
    { trigger: 'ultimateHit', effect: 'atkPct', amount: /全队角色的攻击力提升([\d.]+)%/, duration: 400, team: true, stacks: 2 },
  ],
  '12046002': [
    { trigger: 'ultimate', effect: 'ampRate', amount: /全队角色的振幅系数提升([\d.]+)%/, duration: 400, team: true },
  ],
}
const effectLabels: Record<BuffEffect, string> = {
  atkPct: '攻击力', critRate: '暴击率', critDmg: '暴击伤害', allDmg: '通用伤害',
  ultChargeEff: '绝技准备效率', stunDmgBonus: '晕眩效率伤害加深', ampRate: '振幅系数', skillDmg: '技能伤害',
}

function getPercent(description: string, amount: RegExp): number {
  return Number(description.match(amount)?.[1] ?? 0) / 100
}

function displayPercent(value: number): number {
  return Math.round(value * 10_000) / 100
}

export function isMotiveSkillCast(action: ActionDef): boolean {
  return action.inputKey === 'E' || action.inputKey === '长按 E' ||
    (action.skillType === 'SelfSkill' && action.isComboStarter)
}

export function createMotiveBuffTracker(team: TeamMemberBuild[], register: (buff: RuntimeBuff, tick: number) => void) {
  const motives = new Map(team.flatMap((build) => {
    const motive = build.characterId && build.motiveId ? MOTIVE_MAP.get(build.motiveId) : undefined
    if (!motive) return []
    const index = Math.max(0, Math.min(motive.refinements.length - 1, build.motiveRefinement - 1))
    return [[build.slot, { motive, description: motive.refinements[index]?.desc ?? '' }] as const]
  }))
  const expirations = new Map<string, number[]>()
  const dreams = new Map<number, { count: number; tick: number }>()

  function emit(slot: number, key: string, name: string, tick: number, duration: number,
    effects: RuntimeBuff['effects'], label: string, teamBuff = false, stacks = 1, fill = false) {
    const source = motives.get(slot)
    if (!source) return
    const id = `motive_${source.motive.id}_${key}`
    const stackKey = `${slot}:${id}`
    const endTick = tick + duration
    const expiry = expirations.get(stackKey) ?? Array<number>(stacks).fill(0)
    const earliest = expiry.indexOf(Math.min(...expiry))
    const layers = fill ? expiry.map((_, index) => index) : [earliest]
    for (const layer of layers) {
      expiry[layer] = endTick
      register({
        id: stacks > 1 ? `${id}_${layer + 1}` : id,
        name, sourceSlot: slot, sourceName: source.motive.name, targetSlot: teamBuff ? 'team' : slot,
        startTick: tick, endTick, effects,
        summary: `${stacks > 1 ? '每层' : ''}${teamBuff ? '全队' : '自身'}${label} · ${duration / 10}秒`,
      }, tick)
    }
    expirations.set(stackKey, expiry)
  }

  function runRules(slot: number, tick: number, triggers: MotiveBuffRule['trigger'][]) {
    const source = motives.get(slot)
    if (!source || !triggers.length) return
    for (const rule of timedRules[source.motive.id] ?? []) {
      if (!triggers.includes(rule.trigger)) continue
      const bonus = getPercent(source.description, rule.amount)
      if (!bonus) continue
      const label = effectLabels[rule.effect]
      emit(slot, rule.trigger, rule.name ?? label, tick, rule.duration,
        { [rule.effect]: bonus }, `${label}+${displayPercent(bonus)}%`, rule.team, rule.stacks)
    }
  }

  function stone(slot: number, description: string, tick: number, fill: boolean) {
    const bonus = getPercent(description, /自身暴击伤害提升([\d.]+)%/)
    if (bonus) emit(slot, 'crit_damage', '普攻暴伤', tick, 50, { critDmg: bonus },
      `暴击伤害+${displayPercent(bonus)}%`, false, 10, fill)
  }

  return {
    onBattleStart(opening: MotiveChargeSource | undefined) {
      if (opening) {
        emit(opening.slot, 'opening_charge', '开场充能', 0, 400, { ultChargeEff: opening.bonus },
          `绝技准备效率+${displayPercent(opening.bonus)}%`, true)
      }
      for (const [slot, source] of motives) {
        if (source.motive.id !== '12032001') continue
        const critRate = getPercent(source.description, /暴击率提升([\d.]+)%/)
        const ampRate = getPercent(source.description, /振幅系数提升([\d.]+)%/)
        if (critRate && ampRate) emit(slot, 'opening', '开场增益', 0, 150, { critRate, ampRate },
          `暴击率+${displayPercent(critRate)}%、振幅系数+${displayPercent(ampRate)}%`)
      }
    },
    onCast(slot: number, action: ActionDef, tick: number) {
      const source = motives.get(slot)
      if (!source) return
      const isSkill = isMotiveSkillCast(action)
      const ultimate = action.skillType === 'Ultimate' && action.ultCost > 0
      const chain = action.skillType === 'ChainSkill'
      const triggers: MotiveBuffRule['trigger'][] = []
      if (isSkill) triggers.push('skill')
      if (chain) triggers.push('chain')
      if (ultimate) triggers.push('ultimate')
      runRules(slot, tick, triggers)

      if (source.motive.id === '12053001' && ultimate) stone(slot, source.description, tick, true)
      if (source.motive.id === '12045001' && (chain || isSkill)) {
        const bonus = getPercent(source.description, /振幅系数提升([\d.]+)%/)
        if (bonus) emit(slot, 'focus', '专注力', tick, 400, { ampRate: bonus },
          `振幅系数+${displayPercent(bonus)}%`, true, 2)
      }
    },
    afterCast(slot: number, action: ActionDef, tick: number) {
      const source = motives.get(slot)
      if (!source) return
      if (action.skillType === 'Ultimate' && action.ultCost > 0) runRules(slot, tick, ['ultimateAfter'])
      if (source.motive.id === '12055001' && isMotiveSkillCast(action)) {
        const bonus = getPercent(source.description, /燃烧属性伤害提升([\d.]+)%/)
        if (bonus) emit(slot, 'burning', '技能燃烧增伤', tick, 400, { elemDmg: { 燃烧: bonus } },
          `燃烧伤害+${displayPercent(bonus)}%`, true, 2)
      }
    },
    onHit(slot: number, action: ActionDef, tick: number) {
      const source = motives.get(slot)
      if (!source) return
      if (action.skillType === 'Ultimate') runRules(slot, tick, ['ultimateHit'])
      if (source.motive.id === '12053001' && action.skillType === 'BasicAttack') stone(slot, source.description, tick, false)

      const kind = isMotiveSkillCast(action) ? 'SelfSkill' : action.skillType
      if (source.motive.id === '12041001' && ['BasicAttack', 'ChargeAttack', 'SelfSkill', 'ChainSkill', 'Ultimate'].includes(kind)) {
        const bonus = getPercent(source.description, /晕眩效率伤害加深提升([\d.]+)%/)
        if (bonus) emit(slot, `pursuit_${kind}`, '不同攻击类型叠层', tick, 160, { stunDmgBonus: bonus },
          `晕眩效率伤害加深+${displayPercent(bonus)}%`)
      }
    },
    onResonance(slot: number, tick: number) {
      const source = motives.get(slot)
      if (source?.motive.id === '12041005') {
        const bonus = getPercent(source.description, /自身伤害提升([\d.]+)%/)
        if (bonus) emit(slot, 'resonance', '谐振增伤', tick, 100, { allDmg: bonus },
          `通用伤害+${displayPercent(bonus)}%`)
      }
      if (source?.motive.id === '12056001') {
        const previous = dreams.get(slot)
        if (previous && tick - previous.tick < 20) return
        const count = (previous?.count ?? 0) + 1
        dreams.set(slot, { count: count % 2, tick })
        if (count < 2) return
        const bonus = getPercent(source.description, /全队角色的技能伤害提升([\d.]+)%/)
        if (bonus) emit(slot, 'dream', '幻梦', tick, 400, { skillDmg: bonus },
          `技能伤害+${displayPercent(bonus)}%`, true)
      }
    },
  }
}
