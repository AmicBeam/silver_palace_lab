import { MOTIVE_MAP } from './catalog'
import { trunc4 } from './fixed'
import { getMotiveRefinement } from './stats'
import type { RuntimeBuff } from './timeline'
import type { ActionDef, StatMap, TeamMemberBuild } from './types'

export function isMotiveSkillCast(action: ActionDef): boolean {
  return action.inputKey === 'E' || action.inputKey === '长按 E' ||
    (action.skillType === 'SelfSkill' && action.isComboStarter)
}

export function createMotiveBuffTracker(
  team: TeamMemberBuild[],
  register: (buff: RuntimeBuff, tick: number) => void,
  buffs: readonly RuntimeBuff[],
) {
  const motives = new Map(team.flatMap((member) => {
    const motive = member.characterId ? MOTIVE_MAP.get(member.motiveId ?? '') : undefined
    const refinement = motive && getMotiveRefinement(motive, member.motiveRefinement)
    return motive && refinement?.params ? [[member.slot, { motive, params: refinement.params }] as const] : []
  }))
  const offFieldSince = new Map<number, number>()

  function find(slot: number, key: string, tick: number) {
    return buffs.find((buff) => buff.id === `motive_special_${key}` && buff.sourceSlot === slot &&
      buff.startTick <= tick && tick < buff.endTick)
  }

  function add(slot: number, key: string, tick: number, seconds: number, statBonuses: Record<string, number> = {},
    { targetSlot = slot, stackCount, hidden }: { targetSlot?: number; stackCount?: number; hidden?: boolean } = {}) {
    const source = motives.get(slot)
    if (!source) return
    register({
      id: `motive_special_${key}`, name: source.motive.name, sourceName: source.motive.name,
      sourceSlot: slot, targetSlot, startTick: tick, endTick: tick + seconds * 10, stackCount, hidden,
      effects: { statBonuses }, summary: `${Number(seconds.toFixed(1))}秒`,
    }, tick)
  }

  function onSwitch(outgoing: number, tick: number) {
    offFieldSince.set(outgoing, tick)
  }

  function onCast(slot: number, action: ActionDef, tick: number) {
    const source = motives.get(slot)
    const chain = action.skillType === 'ChainSkill'
    if (chain) {
      for (const [owner, { motive, params: p }] of motives) {
        if (motive.id === '12045004') {
          const stored = find(owner, 'armor', tick)
          const charges = stored?.stackCount ?? 0
          if (charges >= p[2]) {
            stored!.stackCount = charges - p[2]
            add(owner, `armor_atk_${slot}`, tick, p[4], { atkPct: p[3] / 100 }, { targetSlot: slot })
          }
          if (owner === slot) add(owner, 'armor', tick, Infinity, {}, { stackCount: (stored?.stackCount ?? 0) + p[1], hidden: true })
        }
        if (motive.id === '12046005' && owner !== slot) {
          add(owner, `hollow_${slot}`, tick, p[4], {}, { targetSlot: slot })
        }
      }
    }
    if (!source) return
    const p = source.params
    switch (source.motive.id) {
      case '12042008':
        if (chain && tick - (offFieldSince.get(slot) ?? 0) > p[1] * 10) {
          add(slot, 'off_field', tick, p[3], { skillDmg: p[2] / 100 })
        }
        break
      case '12053002':
        if (action.skillType === 'Ultimate' && action.ultCost > 0) {
          add(slot, 'red_hood', tick, p[1], {}, { stackCount: 0, hidden: true })
        }
        break
      case '12051003':
        if (chain) add(slot, 'innocence', tick, p[3], {}, { stackCount: p[1] })
        break
      case '12053001': {
        const burning = buffs.find((buff) => buff.id === `motive_12053001_707101_${slot}` &&
          buff.sourceSlot === slot && buff.startTick === tick && (buff.stackCount ?? 0) >= p[5])
        if (burning) add(slot, 'stone_crit', tick, (burning.endTick - tick) / 10, { critDmg: p[6] / 100 })
        break
      }
    }
  }

  function onHit(slot: number, action: ActionDef, tick: number, hitCount = 1) {
    const source = motives.get(slot)
    if (!source) return
    const p = source.params
    if (source.motive.id === '12053002') {
      const window = find(slot, 'red_hood', tick)
      if (window) window.stackCount = Math.min(p[3], (window.stackCount ?? 0) + hitCount)
    }
    if (source.motive.id === '12044005' && action.skillType === 'SelfSkill') {
      const counter = find(slot, 'tower_hits', tick)
      const hits = (counter?.stackCount ?? 0) + hitCount
      if (hits >= p[1]) add(slot, 'tower_charge', tick, p[3], { chargeDmg: p[2] / 100 })
      add(slot, 'tower_hits', tick, Infinity, {}, { stackCount: hits % p[1], hidden: true })
    }
  }

  function hitStats(slot: number, tick: number, base: StatMap, frontSlot: number, health: number): StatMap {
    const source = motives.get(slot)
    let atkPct = 0
    let allDmg = 0
    let ampMult = 0
    let skillDmg = 0
    if (source) {
      const p = source.params
      switch (source.motive.id) {
        case '12041002':
        case '12041003':
          if (slot === frontSlot) atkPct += p[1] / 100
          break
        case '12035002':
          if (health >= 1) allDmg += p[1] / 100
          break
        case '12051002':
          if (slot === frontSlot && buffs.some((buff) => buff.id === `motive_12051002_705601_${slot}` &&
            buff.sourceSlot === slot && buff.startTick <= tick && tick < buff.endTick)) ampMult += p[3] / 100
          break
        case '12053002':
          atkPct += (find(slot, 'red_hood', tick)?.stackCount ?? 0) * p[2] / 100
          break
        case '12051003': {
          const state = find(slot, 'innocence', tick)
          if (state) skillDmg += Math.max(0, p[1] - Math.floor((tick - state.startTick) / (p[4] * 10)) * p[5]) * p[2] / 100
          break
        }
      }
    }
    for (const [owner, { motive, params: p }] of motives) {
      if (motive.id !== '12046005') continue
      const ramp = find(owner, `hollow_${slot}`, tick)
      if (ramp) atkPct += Math.min(p[3], p[1] + Math.floor((tick - ramp.startTick) / 10) * p[2]) / 100
    }
    if (!atkPct && !allDmg && !ampMult && !skillDmg) return base
    return {
      ...base, atkPct: base.atkPct + atkPct, allDmg: base.allDmg + allDmg,
      atk: atkPct ? trunc4(base.baseAtk + trunc4(base.baseAtk * (base.atkPct + atkPct) + base.flatAtk)) : base.atk,
      ampMult: base.ampMult + ampMult, skillDmg: base.skillDmg + skillDmg,
    }
  }

  return { onSwitch, onCast, onHit, hitStats }
}
