import { CATALYST_MAP, CHARACTER_MAP } from './catalog'
import type { RuntimeBuff } from './timeline'
import type { ActionDef, StatMap, TeamMemberBuild } from './types'

export const CATALYST_PREREQUISITES: Readonly<Record<string, string>> = {
  '21501029': '21501028',
  '21501032': '21501031',
  '21501035': '21501034',
  '21501038': '21501037',
}

const effectLabels: Record<string, string> = {
  critRate: '暴击率', critDmg: '暴击伤害', ampRate: '谐振暴击', ampMult: '谐振暴击倍率',
  atkPct: '攻击力', allDmg: '伤害', ultDmg: '绝技伤害', skillDmg: '技能伤害', defPct: '防御力', targetDamageTakenPct: '目标受伤',
}

const skillTypes = ['SelfSkill', 'BasicAttack', 'ChargeAttack'] as const
const isDodge = (action: ActionDef) => action.id.endsWith('_perfect_dodge')
const isSkillCast = (action: ActionDef) => action.skillType === 'SelfSkill' &&
  (action.isComboStarter || action.inputKey === 'E' || action.inputKey === '长按 E')

export function createCatalystEffects(
  team: TeamMemberBuild[],
  buffs: readonly RuntimeBuff[],
  register: (buff: RuntimeBuff, tick: number) => void,
  expire: (buff: RuntimeBuff, tick: number) => void,
  checkpoint: (tick: number) => void,
  onHeal: (slot: number, target: number, tick: number) => void = () => {},
) {
  const elements = new Set(team.map(({ characterId }) => CHARACTER_MAP.get(characterId ?? '')?.element))
  const equipped = new Map(team.filter((member) => member.characterId && member.catalystIds?.length)
    .map(({ slot, catalystIds }) => [slot, new Set(catalystIds!.filter((id) => {
      const catalyst = CATALYST_MAP.get(id)
      return catalyst && (catalyst.element === '通用' || elements.has(catalyst.element))
    }))]))
  const has = (slot: number, id: string) => equipped.get(slot)?.has(id)
  const party = team.filter(({ characterId }) => characterId).map(({ slot }) => slot)

  function current(slot: number, id: string, tick: number) {
    return buffs.find((buff) => buff.sourceSlot === slot && buff.id === `catalyst_${id}` &&
      buff.startTick <= tick && tick < buff.endTick)
  }

  function grant(slot: number, id: string, name: string, tick: number, seconds: number,
    effects: RuntimeBuff['effects'] = {}, target: RuntimeBuff['targetSlot'] = slot,
    state?: Pick<RuntimeBuff, 'stackCount' | 'stackSources' | 'nextPulseTick' | 'hidden'>, createdAt = tick) {
    const summary = Object.entries(effects).flatMap(([key, value]) => {
      const label = effectLabels[key]
      if (label && typeof value === 'number') return [`${label} ${value > 0 ? '+' : ''}${Number((value * 100).toFixed(2))}%`]
      if (key === 'elemDmg' && value && typeof value === 'object') return Object.entries(value).map(([element, amount]) =>
        `${element}伤害 +${Number((amount * 100).toFixed(2))}%`)
      return []
    })
    register({ id: `catalyst_${id}`, name, sourceName: name, sourceSlot: slot, targetSlot: target,
      startTick: tick, endTick: tick + seconds * 10, effects, summary: [...summary, `${seconds}秒`].join(' · '), ...state }, createdAt)
  }

  function marker(slot: number, id: string, name: string, tick: number, seconds: number, stackCount = 0) {
    grant(slot, id, name, tick, seconds, {}, slot, { stackCount, hidden: true })
  }

  function signal(owner: number, id: string, name: string, tick: number) {
    if (buffs.some((buff) => buff.id === `catalyst_${id}_ready` && buff.startTick <= tick && tick < buff.endTick)) {
      grant(owner, id, name, tick, 50, { allDmg: 0.03 }, 'team')
    }
  }

  function armJupiter(slot: number, tick: number) {
    const seconds = has(slot, '21501029') ? 6 : 12
    grant(slot, '21501028_ready', '木星', tick, seconds, {}, slot, { nextPulseTick: tick + seconds * 10, hidden: true })
    checkpoint(tick + seconds * 10)
  }

  function detonateJupiter(ready: RuntimeBuff, tick: number, layers: number) {
    const slot = ready.sourceSlot
    ready.nextPulseTick = undefined
    expire(ready, tick)
    if (layers > 0) grant(slot, '21501028', '彗星撞击', tick, 10, { elemDmg: { 重力: layers / 100 } })
    if (layers === 12) {
      signal(slot, '21501030', '辉晨星', tick)
      if (has(slot, '21501029')) armJupiter(slot, tick)
    }
  }

  function onTaken(slot: number, tick: number, damageHpFraction = 0) {
    if (damageHpFraction > 0) changeHealth(slot, tick, -damageHpFraction)
    const ready = current(slot, '21501028_ready', tick)
    if (!ready) return
    const layers = Math.min(12, Math.floor((tick - ready.startTick) / 10) * (has(slot, '21501029') ? 2 : 1))
    detonateJupiter(ready, tick, layers)
  }

  function getHealthRatio(slot: number, tick: number) {
    return current(slot, 'hp', tick)?.stackCount ?? 1
  }

  function updatePipes(slot: number, tick: number) {
    if (getHealthRatio(slot, tick) >= 0.8) return
    for (const [id, name, healthy] of [['21501021', '哑火', '雷管'], ['21501023', '挥发', '硝酸']]) {
      const buff = current(slot, id, tick)
      if (buff?.name === healthy) grant(slot, id, name, tick, (buff.endTick - tick) / 10, { defPct: -0.15 })
    }
  }

  function changeHealth(slot: number, tick: number, amount: number, floor = 0) {
    const before = getHealthRatio(slot, tick)
    const after = Math.max(Math.min(before, floor), Math.min(1, Number((before + amount).toFixed(12))))
    if (after !== before) {
      marker(slot, 'hp', '生命值', tick, Infinity, after)
      updatePipes(slot, tick)
    }
    return { before, after }
  }

  function startBleeding(slot: number, tick: number, createdAt: number) {
    grant(slot, '21501025_ready', '流血', tick, 10, {}, slot, { nextPulseTick: tick + 10, hidden: true }, createdAt)
    checkpoint(tick + 10)
  }

  function bleedPulse(bleeding: RuntimeBuff, tick: number) {
    const slot = bleeding.sourceSlot
    const shared = has(slot, '21501026')
    const wash = buffs.some((buff) => buff.id === 'catalyst_21501027' && buff.startTick <= tick && tick < buff.endTick)
    const amount = (wash ? 1 : -1) * (shared ? 0.02 : 0.01)
    for (const target of shared ? party : [slot]) {
      const { before, after } = changeHealth(target, tick, amount)
      if (wash && after > before) onHeal(slot, target, tick)
    }
    const before = current(slot, 'dedication', tick)?.stackCount ?? 0
    marker(slot, 'dedication', '奉献', tick, Infinity, before + 1 + Number(shared) + Number(wash))
    bleeding.nextPulseTick = tick + 10 <= bleeding.endTick ? tick + 10 : undefined
    if (bleeding.nextPulseTick !== undefined) checkpoint(bleeding.nextPulseTick)
  }

  function onSwitch(outgoing: number, tick: number) {
    const dedication = current(outgoing, 'dedication', tick)
    if (!dedication?.stackCount) return
    expire(dedication, tick)
    grant(outgoing, '21501025', '奉献', tick, 50, { atkPct: dedication.stackCount * 0.003 }, 'team')
  }

  function armChainEffects(slot: number, tick: number, endTick: number) {
    if (has(slot, '21501018')) marker(slot, '21501018', '狩猎', tick, 20)
    if (has(slot, '21501019')) marker(slot, '21501019', '三形态', tick, 20)
    if (has(slot, '21501020')) grant(slot, '21501020', '压缩', tick, 20, { atkPct: -0.10, skillDmg: 0.172 }, slot, { stackCount: 0 })
    if (has(slot, '21501021')) grant(slot, '21501021', '雷管', tick, 20, { critRate: 0.072 })
    if (has(slot, '21501023')) grant(slot, '21501023', '硝酸', tick, 20, { ampRate: 0.072 })
    updatePipes(slot, tick)
    if (has(slot, '21501025')) startBleeding(slot, endTick, tick)
    if (has(slot, '21501027')) grant(slot, '21501027', '洗礼', tick, 50, {}, 'team')
    for (const [id, name] of [['21501022', '重黑铅'], ['21501024', '方铅矿'], ['21501031', '引雷'], ['21501034', '灼烧']]) {
      if (has(slot, id)) marker(slot, id, name, tick, 20)
    }
    for (const [id, name] of [['21501030', '辉晨星'], ['21501033', '金河沙'], ['21501036', '玫瑰辉']]) {
      if (has(slot, id)) marker(slot, `${id}_ready`, name, tick, Infinity)
    }
    if (has(slot, '21501028')) armJupiter(slot, tick)
    if (['21501022', '21501024', '21501034'].some((id) => has(slot, id))) marker(slot, 'identify', '识破', tick, 20)
  }

  function onCast(slot: number, action: ActionDef, tick: number, endTick = tick) {
    if (!equipped.has(slot)) return
    if (action.skillType === 'ChainSkill') armChainEffects(slot, tick, endTick)

    const limestone = current(slot, '21501020', tick)
    if (limestone?.stackCount !== undefined && isSkillCast(action) && ++limestone.stackCount === 8) {
      grant(slot, '21501020', '内燃', tick, (limestone.endTick - tick) / 10, { atkPct: -0.10, ultDmg: 0.172 })
    }

    const parry = action.skillType === 'Parry'
    const dodge = isDodge(action)
    if (!parry && !dodge) return
    const identify = current(slot, parry ? '21501022' : '21501024', tick)
    const fire = current(slot, '21501034', tick)
    if (!identify && !fire) return

    const shared = current(slot, 'identify', tick)
    if (!shared) marker(slot, 'identify', '识破', tick, 20)
    const observation = shared ?? current(slot, 'identify', tick)!
    const before = observation.stackCount ?? 0
    const next = before + (has(slot, '21501035') ? 2 : 1)
    observation.stackCount = next

    if (before < 6 && next >= 6) {
      if (current(slot, '21501022', tick)) grant(slot, '21501022_bonus', '重黑铅', tick, 50, { critDmg: 0.144 }, 'team')
      if (current(slot, '21501024', tick)) grant(slot, '21501024_bonus', '方铅矿', tick, 50, { ampMult: 0.144 }, 'team')
    }
    if (fire && next >= 8) {
      observation.stackCount = next - 8
      grant(slot, '21501034_bonus', '炎爆', tick, 10, { elemDmg: { 燃烧: 0.12 } })
      signal(slot, '21501036', '玫瑰辉', tick)
      if (has(slot, '21501035')) marker(slot, '21501034', '灼烧', tick, 20)
    }
  }

  function hitStats(slot: number, action: ActionDef, tick: number, base: StatMap): StatMap {
    if (!equipped.has(slot)) return base
    const hunt = action.skillType === 'ChargeAttack' ? current(slot, '21501018', tick)?.stackCount ?? 0 : 0
    const form = current(slot, '21501019', tick)
    const category = skillTypes.find((type) => type === action.skillType)
    const night = form && category && !form.stackSources?.includes(category)
    return hunt || night ? { ...base, critDmg: base.critDmg + hunt * 0.0072, ampMult: base.ampMult + (night ? 0.072 : 0) } : base
  }

  function onHit(slot: number, action: ActionDef, tick: number, hitCount = 1) {
    if (!equipped.has(slot)) return
    const hunt = current(slot, '21501018', tick)
    if (hunt && action.skillType === 'SelfSkill') hunt.stackCount = Math.min(20, (hunt.stackCount ?? 0) + hitCount)

    const form = current(slot, '21501019', tick)
    const category = skillTypes.find((type) => type === action.skillType)
    if (form && category && !form.stackSources?.includes(category)) {
      const spent = [...(form.stackSources ?? []), category]
      form.stackSources = spent.length === skillTypes.length ? [] : spent
    }

    const lightning = current(slot, '21501031', tick)
    if (lightning && action.skillType === 'BasicAttack' && !current(slot, '21501031_cd', tick)) {
      marker(slot, '21501031_cd', '导电间隔', tick, 1)
      const limit = has(slot, '21501032') ? 8 : 16
      const layers = (lightning.stackCount ?? 0) + 1
      lightning.stackCount = layers
      if (layers >= limit) {
        lightning.stackCount = 0
        grant(slot, '21501031_bonus', '雷击', tick, 10, { elemDmg: { 电激: 0.12 } })
        signal(slot, '21501033', '金河沙', tick)
        if (has(slot, '21501032')) marker(slot, '21501031', '引雷', tick, 20)
      }
    }

    if (action.skillType === 'ChainSkill' && has(slot, '21501037')) {
      grant(slot, '21501037', '创伤', tick, has(slot, '21501038') ? 50 : 20, { targetDamageTakenPct: 0.03 }, 'team')
    }
  }

  function advance(tick: number) {
    if (!equipped.size) return
    while (true) {
      const due = buffs.reduce<RuntimeBuff | undefined>((earliest, buff) => {
        if (buff.nextPulseTick === undefined || buff.nextPulseTick > tick) return earliest
        return !earliest || buff.nextPulseTick < earliest.nextPulseTick! ? buff : earliest
      }, undefined)
      if (!due) return
      const at = due.nextPulseTick!
      if (due.id === 'catalyst_21501025_ready') {
        bleedPulse(due, at)
      } else {
        detonateJupiter(due, at, 12)
      }
    }
  }

  return { onCast, hitStats, onHit, onSwitch, onTaken, getHealthRatio, changeHealth, advance }
}
