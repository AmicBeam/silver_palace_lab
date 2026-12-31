import { CHARACTER_MAP, MOTIVE_MAP, isPerfectDodgeAction } from './catalog'
import { formatGearAttribute } from './gear'
import { isMotiveSkillCast } from './motiveBuffs'
import { applyStatBonus, getMotiveRefinement } from './stats'
import { RELEASE_HIT_DAMAGE_IDS, RELEASE_SKILL_REACTOR_AFFIXES } from './talents'
import type { RuntimeBuff } from './timeline'
import type { ActionDef, CombatAffixRule, ElementType, StatMap, TeamMemberBuild } from './types'

export function createReleaseAffixEffects(
  team: TeamMemberBuild[], buffs: readonly RuntimeBuff[], register: (buff: RuntimeBuff, tick: number) => void,
) {
  const reactorRules = new Map(team.map(({ slot, characterId }) =>
    [slot, RELEASE_SKILL_REACTOR_AFFIXES[characterId ?? ''] ?? []]))
  const sources = new Map(team.flatMap((member) => {
    const character = CHARACTER_MAP.get(member.characterId ?? '')
    if (!character) return []
    const motive = MOTIVE_MAP.get(member.motiveId ?? '')
    const refinement = motive && getMotiveRefinement(motive, member.motiveRefinement)
    const entries = character.constellations.filter(({ level }) => level <= member.constellation).map((entry) => ({
      id: `constellation_${character.id}_${entry.level}`, name: entry.name, sourceName: character.name,
      rules: entry.combatAffixes?.events ?? [],
    }))
    if (motive && refinement) entries.push({
      id: `motive_${motive.id}`, name: refinement.name || motive.name, sourceName: motive.name,
      rules: refinement.combatAffixes?.events ?? [],
    })
    return [[member.slot, entries] as const]
  }))

  function matches(rule: CombatAffixRule, action?: ActionDef, hitIndex?: number, element?: ElementType) {
    if (rule.element && rule.element !== element) return false
    if (rule.skills) {
      const releaseAlias = action?.id === '1004_10044002_Ultimate' ? '10043001'
        : action?.id === '1001_10014001_SelfSkill' ? '10014002' : undefined
      if (!action || (!rule.skills.includes(action.skillId) && (!releaseAlias || !rule.skills.includes(releaseAlias)))) return false
    }
    if (rule.damageIds) {
      const ids = action?.sourceIds ?? []
      const source = ids.length === 1 ? ids[0] : action?.directHitTimings?.length === ids.length && hitIndex !== undefined ? ids[hitIndex] : undefined
      const hitPackets = action?.directHitTimings ?? action?.estimatedDirectHits
      const exact = hitIndex === undefined ? undefined : hitPackets?.[hitIndex]?.damageId
      if (!rule.damageIds.includes(exact ?? RELEASE_HIT_DAMAGE_IDS[Number(source)])) return false
    }
    if (rule.normal && action?.pipeline !== 'normal_direct') return false
    if (!rule.types) return true
    return Boolean(action && rule.types.some((type) => {
      if (type === 'Dodge') return isPerfectDodgeAction(action) || action.id.includes('_dodge_')
      if (type === 'SelfSkill' && rule.event === 'cast') return isMotiveSkillCast(action)
      if (type === 'Ultimate' && rule.event === 'cast') return action.skillType === 'Ultimate' && action.ultCost > 0
      return type === action.skillType
    }))
  }

  function trigger(slot: number, tick: number, event: CombatAffixRule['event'], action?: ActionDef,
    count = 1, hitIndex?: number, element?: ElementType) {
    for (const source of sources.get(slot) ?? []) {
      for (const rule of source.rules) {
        if (rule.event !== event || !matches(rule, action, hitIndex, element)) continue
        const targets: Array<number | 'team'> = rule.scope === 'allies'
          ? [...sources.keys()].filter((target) => target !== slot) : [rule.scope === 'team' || rule.scope === 'target' ? 'team' : slot]
        for (const target of targets) {
          const id = `${source.id}_${rule.id}_${target}`
          const previous = buffs.find((buff) => buff.id === id && buff.sourceSlot === slot && buff.startTick <= tick && buff.endTick > tick)
          const stackCount = Math.min(rule.layers ?? 1, (previous?.stackCount ?? 0) + (rule.count ?? 1) * count)
          const statBonuses = Object.fromEntries(Object.entries(rule.stats).map(([key, value]) => [key, value * stackCount]))
          const { targetDamageTakenPct, ...buffStats } = statBonuses
          const attributes = Object.entries(statBonuses).map(([key, value]) => {
            const { label, valueText } = formatGearAttribute({ key, value: Math.abs(value) })
            return `${key === 'targetDamageTakenPct' ? '敌人受到伤害' : label}${value < 0 ? `−${valueText.slice(1)}` : valueText}`
          }).join(' · ')
          const summary = stackCount > 1 ? `${stackCount}层 · ${attributes}` : attributes
          register({
            id, name: source.name, sourceSlot: slot, sourceName: source.sourceName, targetSlot: target,
            startTick: tick, endTick: tick + (rule.ticks ?? Infinity), stackCount,
            effects: { statBonuses: buffStats, targetDamageTakenPct }, summary,
          }, tick)
        }
      }
    }
  }

  function hitStats(slot: number, action: ActionDef, stats: StatMap, targetHpRatio: number, hitIndex?: number): StatMap {
    const rules = (sources.get(slot) ?? []).flatMap(({ rules }) => rules.filter((rule) =>
      rule.event === 'beforeHit' && (rule.targetBelow === undefined || targetHpRatio < rule.targetBelow) && matches(rule, action, hitIndex)))
    if (!rules.length) return stats
    const result = { ...stats, elemDmg: { ...stats.elemDmg }, resPen: { ...stats.resPen },
      ...(stats.elementDamageDeepening && { elementDamageDeepening: { ...stats.elementDamageDeepening } }) }
    for (const rule of rules) {
      for (const [key, value] of Object.entries(rule.stats)) applyStatBonus(result, key, value, action.element)
    }
    return result
  }

  const skillHitClaimed = new Set<number>()
  const skillHitReady = new Map<number, number>()

  function beginSkillReactorCast(slot: number, action: ActionDef) {
    if (isMotiveSkillCast(action)) skillHitClaimed.delete(slot)
  }

  function skillFrameReactorGains(slot: number, action: ActionDef) {
    return (reactorRules.get(slot) ?? []).flatMap((rule) => {
      if (rule.event !== 'skillFrame') return []
      const offset = rule.ticksBySkill[action.skillId]
      return offset === undefined ? [] : [{ offset, amount: rule.amount }]
    })
  }

  function firstSkillHitReactorGain(slot: number, tick: number, action: ActionDef): number {
    if (action.skillType !== 'SelfSkill' || skillHitClaimed.has(slot) || tick < (skillHitReady.get(slot) ?? 0)) return 0
    const rule = reactorRules.get(slot)?.find((rule) => rule.event === 'firstSkillHit')
    if (rule?.event !== 'firstSkillHit') return 0
    skillHitClaimed.add(slot)
    skillHitReady.set(slot, tick + rule.cooldownTicks)
    return rule.amount
  }

  function actionReactorGain(slot: number, event: 'cast' | 'hit', action: ActionDef, commandId = action.skillId): number {
    const rules = reactorRules.get(slot)
    if (!rules) return 0
    let gain = 0
    for (const rule of rules) {
      if (rule.event !== event || (rule.types && !rule.types.includes(action.skillType)) ||
          (rule.skills && !rule.skills.includes(commandId))) continue
      gain += rule.amount
    }
    return gain
  }

  function depotFullReactorGain(slot: number, depotId: number): number {
    return (reactorRules.get(slot) ?? []).reduce((total, rule) =>
      total + (rule.event === 'depotFull' && rule.depotId === depotId ? rule.amount : 0), 0)
  }

  function consumeTinsleyUltimateBonus(slot: number, tick: number, expire: (buff: RuntimeBuff, tick: number) => void): number {
    const id = `constellation_1509_2_51509201_${slot}`
    const buff = buffs.find((entry) => entry.id === id && entry.sourceSlot === slot && entry.startTick <= tick && tick < entry.endTick)
    if (!buff) return 0
    expire(buff, tick)
    return buff.effects.statBonuses?.ultDmg ?? 0
  }

  return { trigger, hitStats, actionReactorGain, depotFullReactorGain, consumeTinsleyUltimateBonus,
    beginSkillReactorCast, skillFrameReactorGains, firstSkillHitReactorGain }
}
