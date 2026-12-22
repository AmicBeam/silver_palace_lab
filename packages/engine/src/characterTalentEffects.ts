import { CHARACTER_MAP } from './catalog'
import { isMotiveSkillCast } from './motiveBuffs'
import type { ComputedMemberStats } from './stats'
import type { RuntimeBuff } from './timeline'
import type { ActionDef } from './types'

const alfEntrySkills = new Set(['10041041', '10044001', '10042003', '10042005'])
const alfBonusSkills = new Set(['10042001', '10042006'])

export function createCharacterTalentEffects(
  members: Map<number, ComputedMemberStats>,
  buffs: readonly RuntimeBuff[],
  register: (buff: RuntimeBuff, tick: number) => void,
) {
  const faessyCharged = new Set<number>()

  function current(id: string, slot: number, tick: number) {
    return buffs.find((buff) => buff.id === id && buff.sourceSlot === slot && buff.startTick <= tick && tick < buff.endTick)
  }

  function add(slot: number, tick: number, id: string, seconds: number, effects: RuntimeBuff['effects'], summary: string,
    { target = slot as RuntimeBuff['targetSlot'], stackCount, hidden }: {
      target?: RuntimeBuff['targetSlot']; stackCount?: number; hidden?: boolean
    } = {}) {
    const member = members.get(slot)
    const passive = member?.talentPassive
    if (!passive) return
    register({
      id, name: passive.name, sourceSlot: slot, sourceName: CHARACTER_MAP.get(member.characterId)!.name,
      targetSlot: target, startTick: tick, endTick: tick + seconds * 10, effects, stackCount, hidden,
      summary: `${summary} · ${Number(seconds.toFixed(1))}秒`,
    }, tick)
  }

  function attackStack(slot: number, tick: number, id: string, amount: number, seconds: number, cap: number,
    clockEnd?: number, initial = 0) {
    const stackCount = Math.min(cap, (current(id, slot, tick)?.stackCount ?? 0) + 1)
    const atkPct = initial + stackCount * amount
    const duration = clockEnd === undefined ? seconds : (clockEnd - tick) / 10
    add(slot, tick, id, duration, { atkPct }, `攻击力+${Number((atkPct * 100).toFixed(2))}% · ${stackCount}层`, { stackCount })
  }

  function addFaessyAttackBuff(slot: number, tick: number) {
    const passive = members.get(slot)?.talentPassive
    if (!passive) return
    const [amount, seconds] = passive.params.map(Number)
    add(slot, tick, 'talent_faessy_release', seconds, { atkPct: amount / 100 }, `全队攻击力+${amount}%`, { target: 'team' })
  }

  function onSecondaryResourceFull(slot: number, tick: number) {
    if (members.get(slot)?.characterId !== '1014') return
    faessyCharged.add(slot)
    addFaessyAttackBuff(slot, tick)
  }

  function onCast(slot: number, action: ActionDef, tick: number, weaponPrimary: number) {
    const member = members.get(slot)
    const passive = member?.talentPassive
    if (!passive) return
    const p = passive.params.map(Number)
    const chain = action.skillType === 'ChainSkill'
    const skill = isMotiveSkillCast(action)
    switch (member.characterId) {
      case '1004':
        if (alfEntrySkills.has(action.skillId) && weaponPrimary >= p[0]) {
          add(slot, tick, 'talent_alf_shotgun', p[2], {}, `指定攻击技能伤害+${p[1]}%`, { hidden: true })
        }
        break
      case '1005':
      case '1007':
        if (action.skillType === 'Ultimate' && action.ultCost > 0) {
          add(slot, tick, 'talent_ultimate_deepening', p[1], { damageDeepening: p[0] / 100 },
            `全队伤害加深+${p[0]}%`, { target: 'team' })
        }
        break
      case '1010':
        if (action.skillId === '10102014') add(slot, tick, 'talent_bluetongue_deepening', p[1], { damageDeepening: p[0] / 100 },
          `全队伤害加深+${p[0]}%`, { target: 'team' })
        break
      case '1509':
        if (action.weaponResources?.some(({ track, set }) => track === 'auxiliary' && set === 1)) {
          add(slot, tick, 'talent_tinsley_gun', p[4], { stunDmgBonus: p[3] / 100 }, `破势伤害+${p[3]}%`)
        }
        break
      case '1006':
        if (skill) add(slot, tick, 'talent_lorin_skill', p[4], { stunDmgBonus: p[3] / 100 }, `破势伤害+${p[3]}%`)
        break
      case '1008':
        if (chain) {
          add(slot, tick, 'talent_bentham_schedule', p[2], { atkPct: p[0] / 100 },
            `攻击力+${p[0]}%`, { stackCount: 0 })
        } else if (skill) {
          const base = current('talent_bentham_schedule', slot, tick)
          if (base) attackStack(slot, tick, 'talent_bentham_schedule', p[1] / 100, p[2], p[3] / p[1], base.endTick, p[0] / 100)
        }
        break
      case '1016':
        if (chain || skill) attackStack(slot, tick, 'guna_illumination', p[1] / 100, p[2], p[3])
        break
      case '1014':
        if (action.id === '1014_1014400201_release_SelfSkill' && !faessyCharged.delete(slot)) {
          // Standalone previews and rotations with prefilled resources skip the depot-full event.
          addFaessyAttackBuff(slot, tick)
        }
        break
      case '1502':
        if (chain) add(slot, tick, 'talent_gratia_chain_hp', p[1], { hpPct: p[0] / 100 }, `生命值上限+${p[0]}%`)
        break
    }
  }

  function onHit(slot: number, action: ActionDef, tick: number, hitIndex = 0) {
    const member = members.get(slot)
    const passive = member?.talentPassive
    if (!passive) return
    if ((member.characterId === '1001' || member.characterId === '1002') &&
      (action.skillId === '10014002' || action.skillId === '10024002' || action.id === '1001_10014001_SelfSkill')) {
      const [amount, seconds, cap] = passive.params.map(Number)
      attackStack(slot, tick, 'talent_detective_razor', amount / 100, seconds, cap)
    }
    if (member.characterId === '1503' && action.skillId === '15034011' && action.element === '电激') {
      const [amount, seconds, cap] = passive.params.map(Number)
      attackStack(slot, tick, 'talent_rex_baton', amount / 100, seconds, cap)
    }
    if (hitIndex === 0 && member.characterId === '1013' && ['10132001', '10134001', '10132101'].includes(action.skillId)) {
      const [amount, seconds] = passive.params.map(Number)
      add(slot, tick, 'talent_susan_route', seconds, { allDmg: amount / 100 }, `自身伤害+${amount}%`)
    }
  }

  function onPressureSpent(slot: number, tick: number) {
    const member = members.get(slot)
    const passive = member?.talentPassive
    if (member?.characterId === '1009' && passive) {
      const amount = Number(passive.params[3])
      add(slot, tick, 'talent_lisa_pressure', Number(passive.params[4]), { stunDmgBonus: amount / 100 },
        `破势伤害+${amount}%`)
    }
  }

  function onMorganeDetonation(slot: number, tick: number) {
    const passive = members.get(slot)?.talentPassive
    if (!passive) return
    const [amount, seconds] = passive.params.map(Number)
    add(slot, tick, 'morgane_pain_resonance', seconds, { ampRate: amount / 100 },
      `全队谐振暴击+${amount}%`, { target: 'team' })
  }

  function onRoseHits(slot: number, tick: number, hitCount: number, constellation: number) {
    const passive = members.get(slot)?.talentPassive
    if (!passive || hitCount <= 0) return
    const [baseAmount, seconds, baseCap] = passive.params.map(Number)
    const amount = constellation >= 1 ? baseAmount * 1.5 : baseAmount
    const cap = baseCap + (constellation >= 1 ? 5 : 0)
    const count = Math.min(cap, (current('rosy_flower_burst', slot, tick)?.stackCount ?? 0) + hitCount)
    add(slot, tick, 'rosy_flower_burst', seconds, { elemDmg: { 燃烧: amount * count / 100 } },
      `全队燃烧伤害+${amount * count}% · ${count}层`, { target: 'team', stackCount: count })
  }

  function extraSkillDamage(slot: number, action: ActionDef, tick: number, damageId?: number): number {
    const passive = members.get(slot)?.talentPassive
    // Sliding E combines slide contact (4814) and the automatic 10042001 volley.
    const autoShot = action.skillId === '10044001' && (damageId === 4785 || damageId === 4786)
    if (!passive || !(autoShot || alfBonusSkills.has(action.skillId)) || !current('talent_alf_shotgun', slot, tick)) return 0
    return Number(passive.params[1]) / 100
  }

  return { onCast, onHit, onPressureSpent, onMorganeDetonation, onRoseHits, onSecondaryResourceFull, extraSkillDamage }
}
