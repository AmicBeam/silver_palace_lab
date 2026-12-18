import { CHARACTER_MAP, REVELATION_MAP, isPerfectDodgeAction } from './catalog'
import type { ComputedMemberStats } from './stats'
import type { RuntimeBuff } from './timeline'
import type { ActionDef, StatMap, TeamMemberBuild } from './types'

export interface EquipmentEvent {
  build: TeamMemberBuild
  action: ActionDef
  computed: ComputedMemberStats
  tick: number
  frontSlot?: number
  stats: StatMap
}

// 公测 buffdata 的 Source_Limit_Any = 1。按效果与受益人共用一次，和装备者无关。
const sharedSingleEquipmentBuffs = new Set([
  'attendant_grace', 'attendant_shield', 'light_chain', 'healer_ultimate', 'healer_recovery',
  'seance_chain', 'silver_spoon', 'diamond_chain', 'diamond_shield', 'departed_chain',
  'silver_sword', 'petty_clerk', 'knight_shield', 'passage_treatment', 'fatal_blade_treatment',
])

export function createReleaseEquipmentEffects(
  team: TeamMemberBuild[],
  buffs: readonly RuntimeBuff[],
  register: (buff: RuntimeBuff, tick: number) => void,
  members?: ReadonlyMap<number, ComputedMemberStats>,
) {
  const stacks = new Map<string, { count: number; endsAt: number }>()
  function add(event: Pick<EquipmentEvent, 'build' | 'tick'>, id: string, name: string, duration: number, effects: RuntimeBuff['effects'],
    target: RuntimeBuff['targetSlot'] = event.build.slot, count?: number, sourceName = name, hidden = false) {
    const { tick, build } = event
    register({
      id, name, sourceSlot: build.slot, sourceName, targetSlot: target,
      startTick: tick, endTick: tick + duration * 10, effects, stackCount: count, hidden,
      ...(sharedSingleEquipmentBuffs.has(id) || id.startsWith('flowers_and_fate_') ? { sharedAcrossSources: true } : {}),
      summary: count === undefined ? `${duration}秒` : `${count}层 · ${duration}秒`,
    }, tick)
  }

  function current(event: Pick<EquipmentEvent, 'build' | 'tick'>, id: string, teamwide = false) {
    return buffs.find((buff) => buff.id === id && buff.startTick <= event.tick && buff.endTick > event.tick &&
      (teamwide || buff.sourceSlot === event.build.slot))
  }

  function count(event: EquipmentEvent, id: string, added: number, maximum: number, duration: number) {
    const key = `${event.build.slot}:${id}`
    const previous = stacks.get(key)
    const next = Math.min(maximum, (previous && previous.endsAt > event.tick ? previous.count : 0) + added)
    stacks.set(key, { count: next, endsAt: event.tick + duration * 10 })
    return next
  }

  function consume(event: EquipmentEvent, id: string) {
    const key = `${event.build.slot}:${id}`
    const previous = stacks.get(key)
    stacks.delete(key)
    return previous && previous.endsAt > event.tick ? previous.count : 0
  }

  function onCast(event: EquipmentEvent) {
    const { action, build, computed, stats } = event
    const chain = action.skillType === 'ChainSkill'
    const skill = action.skillType === 'SelfSkill' && action.isComboStarter
    const ultimate = action.skillType === 'Ultimate' && action.ultCost > 0
    const revealed = REVELATION_MAP.get(build.revelationId ?? '')?.affixId
    let ultimateRefund = 0
    const ward = ultimate && buffs.find((buff) => buff.id === `kite_shield_${build.slot}` &&
      buff.startTick <= event.tick && event.tick < buff.endTick)
    if (ward) {
      ward.endTick = event.tick
      ultimateRefund = 5
    }
    switch (computed.activeSuitId) {
      case '1':
        if (chain) add(event, 'sovereign_chain', '天授君权', 16, { skillDmg: 0.15, allDmg: stats.critRate > 0.5 ? 0.12 : 0 })
        break
      case '3':
        if (chain) add(event, 'attendant_grace', '侍从的准则', 50, { ultChargeEff: 0.105 }, 'team')
        break
      case '4':
        if (chain && stats.ultChargeEff >= 1.25) add(event, 'light_chain', '比银河更早的光', 50, { critDmg: 0.202 }, 'team')
        break
      case '5':
        if (ultimate) add(event, 'healer_ultimate', '医者的宣誓', 50, { ultChargeEff: 0.07 }, 'team')
        break
      case '8':
        if (skill) {
          const stack = Math.min(2, (current(event, 'elite_thunder')?.stackCount ?? 0) + 1)
          add(event, 'elite_thunder', '雷光', 20, { stunDmgBonus: stack * 0.12 }, build.slot, stack)
        }
        break
      case '10':
        if (isPerfectDodgeAction(action)) add(event, 'jack_raise', '极限加注', 5, { stunDmgBonus: 0.24 }, build.slot, 3)
        break
      case '12':
        if (chain && stats.ultChargeEff >= 1.25) add(event, 'seance_chain', '降灵的私语', 50, { ampMult: 0.202 }, 'team')
        break
      case '13':
        if (ultimate) add(event, 'fire_and_embers', '火与烬', 20, { critDmg: 0.48 })
        break
      case '15':
        if (ultimate) add(event, 'silver_spoon', '天生银汤匙', 50, { atkPct: 0.12 }, 'team')
        break
    }
    switch (revealed) {
      case 9011:
        if (ultimate) add(event, 'white_wake', '怒海白影', 16, { atkPct: Math.min(0.16, stats.critRate) })
        break
      case 9051:
        if (chain) add(event, 'cave_chain', '岩窟恩仇记', 16, { ampRate: 0.192 })
        break
      case 9121:
        if (chain) add(event, 'diamond_chain', '钻石项链', 50, { ultChargeEff: 0.1 }, 'team')
        break
      case 9131:
        if (action.staminaCost > 0) add(event, 'flattery_and_sincerity', '奉承与真心', 16, { elemDmg: { 燃烧: 0.24 } })
        break
      case 9181:
        if (skill) {
          const stack = Math.min(3, (current(event, 'until_death')?.stackCount ?? 0) + 1)
          add(event, 'until_death', '直到死亡分离我们', 16, { elemDmg: { 燃烧: stack * 0.08 } }, build.slot, stack)
        }
        break
      case 9191: {
        if (chain) add(event, 'black_cat', '黑猫咪', 16, { elemDmg: { 重力: 0.10 } }, build.slot, 1)
        if (skill && count(event, 'red_mask_casts', 1, 3, 3600) === 3) {
          consume(event, 'red_mask_casts')
          const stack = Math.min(2, (current(event, 'red_mask')?.stackCount ?? 0) + 1)
          add(event, 'red_mask', '红面具', 16, { skillDmg: stack * 0.07 }, build.slot, stack)
        }
        if (ultimate) {
          const stack = (current(event, 'red_mask')?.stackCount ?? 0) + (current(event, 'black_cat')?.stackCount ?? 0)
          if (stack) add(event, 'mogo_ultimate', '莫戈街惨案', 5, { ultDmg: 0.05 * stack })
        }
        break
      }
      case 9221:
        if (action.skillType === 'Parry' || isPerfectDodgeAction(action)) {
          consume(event, 'knight_dream')
          add(event, 'thunder_strike', '无畏之剑', 8, { elemDmg: { 电激: 0.24 } })
        }
        break
      case 9231:
        if (action.skillType === 'BasicAttack' || skill) {
          const stack = Math.min(5, (current(event, 'silk_dance')?.stackCount ?? 0) + 1)
          add(event, 'silk_dance', '纱舞', 16, { elemDmg: { 凝结: stack * 0.03 } }, build.slot, stack)
          if (count(event, 'silk_casts', 1, 5, 3600) === 5) {
            consume(event, 'silk_casts')
            add(event, 'pomegranate_kiss', '石榴之吻', 16, { allDmg: 0.08 })
          }
        }
        break
      case 9281:
        if (chain) add(event, 'departed_chain', '亡者归途', 50, { ultChargeEff: 0.15 }, 'team')
        break
      case 9291:
        if ((skill || chain || ultimate) && (current(event, 'research_notes')?.stackCount ?? 0) < 3) {
          add(event, 'research_notes', '实验记录', 10, {}, build.slot, (current(event, 'research_notes')?.stackCount ?? 0) + 1)
        }
        break
    }

    return ultimateRefund
  }

  function onHit(event: EquipmentEvent, hitCount: number) {
    const { action, build, computed, tick, frontSlot } = event
    const { element, skillType } = action
    const skill = skillType === 'SelfSkill'
    const ultimate = skillType === 'Ultimate'
    const chain = skillType === 'ChainSkill'
    const revealed = REVELATION_MAP.get(build.revelationId ?? '')?.affixId
    if (computed.activeSuitId === '7') {
      const stack = Math.min(3, (current(event, 'life_simulacrum')?.stackCount ?? 0) + hitCount)
      add(event, 'life_simulacrum', '生命伪像', 16, { ampMult: stack * 0.135 }, build.slot, stack)
    }
    if (computed.activeSuitId === '9' && skill && element === '纯化' && count(event, 'precision', hitCount, 9, 5) === 9) {
      consume(event, 'precision')
      add(event, 'precision_damage', '精密计算', 20, { stunDmgBonus: 0.24 })
    }
    if (computed.activeSuitId === '10' && skill) {
      const stack = Math.min(3, (current(event, 'jack_raise')?.stackCount ?? 0) + hitCount)
      add(event, 'jack_raise', '极限加注', 5, { stunDmgBonus: stack * 0.08 }, build.slot, stack)
    }
    if (computed.activeSuitId === '14' && element === '凝结') {
      const flower = Math.min(10, (current(event, 'flower_cluster')?.stackCount ?? 0) + hitCount)
      add(event, 'flower_cluster', '花簇', Infinity, {}, build.slot, flower, '街头泥土联盟', true)
    }
    if (computed.activeSuitId === '16' && element === '燃烧') {
      const ownerElement = CHARACTER_MAP.get(build.characterId ?? '')?.element
      for (const { slot, characterId } of team) {
        if (slot !== build.slot && CHARACTER_MAP.get(characterId ?? '')?.element === ownerElement) {
          add(event, `flowers_and_fate_${slot}`, '群花与命运', 50, { atkPct: 0.12 }, slot)
        }
      }
    }
    switch (revealed) {
      case 9091:
        if (skill || (frontSlot !== build.slot && current(event, 'pessimism'))) {
          add(event, 'pessimism', '悲观', 8, { critDmg: 0.576 })
        }
        break
      case 9101:
        if (ultimate && element === '腐化') {
          const stack = Math.min(6, (current(event, 'decaying_house')?.stackCount ?? 0) + hitCount)
          add(event, 'decaying_house', '枯朽之屋的倒塌', 50, { atkPct: stack * 0.02 }, 'team', stack)
        }
        break
      case 9141:
        if (skillType === 'ChargeAttack') add(event, 'anticipated_opening', '预期破绽', 20, {})
        if (skill && current(event, 'anticipated_opening')) {
          const stack = Math.min(8, (current(event, 'holy_knight')?.stackCount ?? 0) + hitCount)
          add(event, 'holy_knight', '圣骑士之歌', 10, { elemDmg: { 纯化: stack * 0.03 } }, build.slot, stack)
        }
        break
      case 9171:
        if (ultimate) add(event, 'miracle_fades', '奇迹消散', 15, {})
        break
      case 9201:
        if (chain) add(event, 'death_shadow', '死亡之影', 20, {})
        if (skillType === 'ChargeAttack' && current(event, 'death_shadow')) {
          const stack = Math.min(6, (current(event, 'island_survival')?.stackCount ?? 0) + hitCount)
          add(event, 'island_survival', '荒岛生存记', 5, { elemDmg: { 辐射: stack * 0.04 } }, build.slot, stack)
        }
        break
      case 9221:
        if (skillType === 'BasicAttack' && count(event, 'knight_dream', hitCount, 5, 3600) === 5) {
          consume(event, 'knight_dream')
          add(event, 'thunder_strike', '无畏之剑', 8, { elemDmg: { 电激: 0.24 } })
        }
        break
      case 9251:
        if (ultimate && element === '燃烧') {
          add(event, 'red_shoes_stacks', '猩红舞步', 50, {}, 'team', hitCount, '红舞鞋')
        }
        break
      case 9261:
        if (ultimate && element === '纯化') add(event, 'silver_sword', '银中剑', 50, { elemDmg: { 纯化: 0.12 } }, 'team')
        break
      case 9271:
        if (ultimate && element === '电激') add(event, 'petty_clerk', '小办事员之死', 50, { atkPct: 0.12 }, 'team')
        break
      case 9291: {
        const notes = current(event, 'research_notes')
        if (element === '纯化' && notes?.stackCount) {
          notes.endTick = tick
          add(event, 'research_attack', '实验记录', 50, { atkPct: 0.04 * notes.stackCount }, 'team', notes.stackCount)
        }
        break
      }
      case 9301:
        if (element === '凝结' && frontSlot !== build.slot) {
          const stack = Math.min(3, (current(event, 'barber_aria')?.stackCount ?? 0) + hitCount)
          add(event, 'barber_aria', '咏叹调', 50, { atkPct: stack * 0.04 }, 'team', stack)
        }
        break
    }
  }

  function onShield(build: TeamMemberBuild, computed: ComputedMemberStats, frontSlot: number, tick: number, recipients: number[]) {
    const event = { build, tick }
    if (computed.activeSuitId === '14') {
      const flowers = current(event, 'flower_cluster')
      const stacks = flowers?.stackCount ?? 0
      if (flowers && stacks) {
        flowers.endTick = tick
        for (const recipient of recipients) {
          add(event, `flowers_shield_${recipient}`, '街头泥土联盟', 50,
            { atkPct: 0.01 * stacks, ultChargeEff: 0.015 * stacks }, recipient, stacks)
        }
      }
    }
    if (current(event, 'attendant_grace', true)) {
      for (const member of team) {
        if (recipients.includes(member.slot) && members?.get(member.slot)?.activeSuitId === '3') {
          add({ build: member, tick }, 'attendant_shield', '侍从的准则', 50, { atkPct: 0.07 }, 'team')
        }
      }
    }
    const affix = REVELATION_MAP.get(build.revelationId ?? '')?.affixId
    if (affix === 9121 && frontSlot === build.slot) add(event, 'diamond_shield', '钻石项链', 50, { atkPct: 0.10 }, 'team')
    if (affix === 9241) {
      add(event, 'knight_shield', '再见，骑士时代', 50, { atkPct: 0.10 }, 'team')
      for (const recipient of recipients) {
        const prior = buffs.find((buff) => buff.id === `kite_shield_${recipient}` && buff.endTick > tick)
        if (prior) prior.endTick = tick
        add(event, `kite_shield_${recipient}`, '鸢盾', Infinity, {}, recipient, 1, '再见，骑士时代', true)
      }
    }
  }

  function hitModifiers(build: TeamMemberBuild, action: ActionDef, tick: number, stats: StatMap,
    healthRatio: number, spellStats?: Map<number, ComputedMemberStats>, liveAttack?: (slot: number) => number) {
    const affix = REVELATION_MAP.get(build.revelationId ?? '')?.affixId
    const criticalElementBonus = affix === 9171 && action.element === '燃烧' &&
      current({ build, tick }, 'miracle_fades') ? 0.24 : 0
    let extraGeneralDmgPct = 0
    if (affix === 9211) {
      const raging = spellStats?.get(build.slot)?.activeSuitId === '2' && stats.ampRate >= 0.5
      extraGeneralDmgPct = Math.min(0.12, stats.hp * (raging ? 1 : 1 - healthRatio) * 0.000012)
    }
    let extraElemDmgPct = 0
    if (action.element === '重力' && CHARACTER_MAP.get(build.characterId ?? '')?.element === '重力' && spellStats && liveAttack) {
      for (const owner of team) {
        if (REVELATION_MAP.get(owner.revelationId ?? '')?.affixId !== 9151) continue
        const base = spellStats.get(owner.slot)?.stats.atk
        if (base !== undefined) extraElemDmgPct += (Math.min(1200, liveAttack(owner.slot)) - Math.min(1200, base)) / 10_000
      }
    }
    return { criticalElementBonus, extraGeneralDmgPct, extraElemDmgPct }
  }

  function onHeal(build: TeamMemberBuild, computed: ComputedMemberStats, target: number, tick: number, stats: StatMap, restored = true) {
    const event = { build, computed, tick, stats }
    if (restored && computed.activeSuitId === '5') add(event, 'healer_recovery', '医者的宣誓', 50, { atkPct: 0.07 }, 'team')
    const affix = REVELATION_MAP.get(build.revelationId ?? '')?.affixId
    if (stats.ultChargeEff >= 1.4) {
      if (affix === 9041) add(event, 'passage_treatment', '通行的代价', 50, { critDmg: 0.192 }, 'team')
      if (affix === 9081) add(event, 'fatal_blade_treatment', '致命之胛', 50, { ampMult: 0.192 }, 'team')
    }
    if (affix === 9281) {
      const key = `elegy_${target}`
      const stacks = Math.min(5, (current(event, key)?.stackCount ?? 0) + 1)
      add(event, key, '故爱挽歌', 50, { atkPct: 0.02 * stacks }, target, stacks)
    }
  }

  return { onCast, onHit, onHeal, onShield, hitModifiers }
}
