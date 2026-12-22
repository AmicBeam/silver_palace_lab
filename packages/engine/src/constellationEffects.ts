import { CHARACTER_MAP } from './catalog'
import { isFirthoHeldSkill } from './firthoActions'
import { isMotiveSkillCast } from './motiveBuffs'
import type { RuntimeBuff } from './timeline'
import type { ActionDef, StatMap, TeamMemberBuild } from './types'

const isDetective = (id: string) => id === '1001' || id === '1002'
const detectiveCharge = (action: ActionDef) => isDetective(action.characterId) && action.inputKey === '长按 E'
const ashleyCharge = '1501_15014102_ChargeAttack'
const ashleyFinisher = '1501_15013002_Ultimate'

export function createConstellationEffects(
  team: TeamMemberBuild[], buffs: readonly RuntimeBuff[], register: (buff: RuntimeBuff, tick: number) => void,
) {
  const members = new Map(team.map((member) => [member.slot, member]))

  function current(slot: number, key: string, tick: number) {
    return buffs.find((buff) => buff.id === `constellation_state_${key}` && buff.sourceSlot === slot &&
      buff.startTick <= tick && tick < buff.endTick)
  }

  function add(slot: number, key: string, level: number, tick: number, layers: number, endTick = Infinity) {
    const character = CHARACTER_MAP.get(members.get(slot)?.characterId ?? '')
    if (!character) return
    register({
      id: `constellation_state_${key}`, name: character.constellations[level - 1]?.name ?? `本性 ${level}`,
      sourceName: character.name, sourceSlot: slot, targetSlot: slot, startTick: tick, endTick,
      stackCount: layers, hidden: true, effects: {}, summary: '',
    }, tick)
  }

  function use(slot: number, key: string, tick: number, amount: number) {
    const buff = current(slot, key, tick)
    const before = buff?.stackCount ?? 0
    if (buff) buff.stackCount = Math.max(0, before - amount)
    return before
  }

  function onCast(slot: number, action: ActionDef, tick: number, endTick: number) {
    const level = members.get(slot)?.constellation ?? 0
    const { characterId } = action
    const ultimate = action.skillType === 'Ultimate' && action.ultCost > 0
    const chain = action.skillType === 'ChainSkill'
    if (isDetective(characterId) && level >= 1) {
      if (chain) add(slot, 'detective_uses', 1, tick, 2)
      if (detectiveCharge(action) && use(slot, 'detective_uses', tick, 1)) add(slot, 'detective_charge', 1, tick, 1, endTick + 1)
    }
    if ((characterId === '1006' && level >= 1) || (characterId === '1016' && level >= 4)) {
      const tier = characterId === '1006' ? 1 : 4
      if (isMotiveSkillCast(action)) add(slot, 'next_ultimate', tier, tick, 1)
      if (ultimate && use(slot, 'next_ultimate', tick, 1)) add(slot, 'ultimate_bonus', tier, tick, 1, endTick + 1)
    }
    if (characterId === '1501' && level >= 3) {
      if (action.id === ashleyCharge) {
        const layers = current(slot, 'ashley_charges', tick)?.stackCount ?? 0
        add(slot, 'ashley_charges', 3, tick, Math.min(3, layers + 1))
      }
      if (action.id === ashleyFinisher) {
        const layers = use(slot, 'ashley_charges', tick, 3)
        if (layers) add(slot, 'ashley_finisher', 3, tick, layers, endTick + 1)
      }
    }
    if (characterId === '1003' && level >= 6 && ultimate) {
      const layers = use(slot, 'firtho_targets', tick, 3)
      if (layers) add(slot, 'firtho_ultimate', 6, tick, layers, endTick + 1)
    }
    return characterId === '1501' && level >= 6 && action.id === ashleyCharge ? 9 : 0
  }

  function onHit(slot: number, action: ActionDef, tick: number, hitIndex: number) {
    const level = members.get(slot)?.constellation ?? 0
    if (isDetective(action.characterId) && level >= 3) {
      if (detectiveCharge(action)) use(slot, 'detective_mark', tick, 1)
      else if (isMotiveSkillCast(action) || action.skillType === 'ChainSkill') add(slot, 'detective_mark', 3, tick, 1)
    }
    if (isFirthoHeldSkill(action) && level >= 6 && hitIndex === 0) {
      const layers = current(slot, 'firtho_targets', tick)?.stackCount ?? 0
      add(slot, 'firtho_targets', 6, tick, Math.min(3, layers + 1))
    }
  }

  function onParry(slot: number, tick: number) {
    const member = members.get(slot)
    if (member?.characterId === '1502' && member.constellation >= 4) add(slot, 'gratia_parry', 4, tick, 1, tick + 100)
  }

  function onPrimaryGain(slot: number, tick: number, gain: number) {
    const member = members.get(slot)
    const id = member?.characterId
    if (!member || !((id === '1010' && member.constellation >= 6) || (id === '1503' && member.constellation >= 3))) return
    const blueTongue = id === '1010'
    const level = blueTongue ? 6 : 3
    const character = CHARACTER_MAP.get(id)!
    const buffId = blueTongue ? 'bluetongue_darts' : 'rex_rage'
    const previous = buffs.find((buff) => buff.id === buffId && buff.sourceSlot === slot && buff.startTick <= tick && tick < buff.endTick)
    const stackCount = Math.min(blueTongue ? 12 : 4, (previous?.stackCount ?? 0) + (blueTongue ? gain : 1))
    const value = blueTongue ? stackCount : 2.5 * stackCount
    register({ id: buffId, name: character.constellations[level - 1].name, sourceName: character.name,
      sourceSlot: slot, targetSlot: slot, startTick: tick, endTick: tick + (blueTongue ? 160 : 80), stackCount,
      effects: blueTongue ? { allDmg: value / 100 } : { atkPct: value / 100 },
      summary: `${stackCount}层 · ${blueTongue ? '伤害' : '攻击力'}+${value}%` }, tick)
  }

  function hitStats(slot: number, action: ActionDef, tick: number, stats: StatMap): StatMap {
    const level = members.get(slot)?.constellation ?? 0
    if (level <= 0) return stats
    let allDmg = 0
    let ultDmg = 0
    let finalDmgPct = 0
    let scaleBonus = 0
    const gunaPenetration = level >= 6 && action.characterId === '1016' &&
      (action.id === '1016_10164101_SelfSkill' || action.id === '1016_10163001_Ultimate')
    if (detectiveCharge(action)) {
      if (current(slot, 'detective_charge', tick)) allDmg += 0.58
      if (current(slot, 'detective_mark', tick)?.stackCount) scaleBonus += 0.18
    }
    if (action.skillType === 'Ultimate' && current(slot, 'ultimate_bonus', tick)) {
      if (action.characterId === '1006') finalDmgPct += 0.10
      else if (action.characterId === '1016') ultDmg += 0.50
    }
    if (action.id === ashleyFinisher) finalDmgPct += current(slot, 'ashley_finisher', tick)?.stackCount ?? 0
    if (action.id === '1501_15014201_SelfSkill' && level >= 1) finalDmgPct += 0.80
    if (action.skillType === 'Ultimate' && action.characterId === '1003') {
      ultDmg += 0.25 * (current(slot, 'firtho_ultimate', tick)?.stackCount ?? 0)
    }
    if (action.characterId === '1502' && current(slot, 'gratia_parry', tick)) finalDmgPct += 0.24
    if (!allDmg && !ultDmg && !finalDmgPct && !scaleBonus && !gunaPenetration) return stats
    return {
      ...stats, allDmg: stats.allDmg + allDmg, ultDmg: stats.ultDmg + ultDmg,
      finalDmgPct: stats.finalDmgPct + finalDmgPct, multiplierBonus: stats.multiplierBonus + scaleBonus,
      ...(gunaPenetration && { resPen: { ...stats.resPen, 纯化: (stats.resPen.纯化 ?? 0) + 0.18 } }),
    }
  }

  return { onCast, onHit, onParry, onPrimaryGain, hitStats }
}
