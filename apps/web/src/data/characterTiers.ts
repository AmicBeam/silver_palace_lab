import { warehouseCharacters } from '../../../../packages/engine/src/roster'

export const roles = ['输出', '压制', '支援', '生存'] as const
export const tiers = ['T0', 'T1', 'T2', 'T3'] as const
export type Tier = typeof tiers[number]
export type Rating = { tier: Tier; ceiling: boolean }
export type Changes = Partial<Record<string, Rating>>

// 同定位内的开服参考评级。男女侦探共用一项，名单、定位和头像沿用图鉴。
const reference: Record<string, { tier: Tier; note: string; ceiling?: boolean }> = {
  1501: { tier: 'T0', note: '灰姑娘的淬火状态持续灼烧全场，结束前能用马车引爆，适合集中打爆发。' },
  1001: { tier: 'T1', note: '男女侦探共用此评级。连续释放技能可积攒重力势能，子弹周转会影响爆发频率。' },
  1503: { tier: 'T1', note: '双棍与长棍派生能持续积攒电激谐振，绝技补充怒意，适合连续进攻。' },
  1004: { tier: 'T2', note: '先把备用弹药转成专属弹药，再集中打出燃烧伤害。需要留出装填时间。' },
  1008: { tier: 'T2', note: '花费资金换取流动资产，在规则场域中打出追击。资源不足时连段容易中断。' },

  1509: { tier: 'T0', note: '远距离蓄力兼顾压制和输出。叠好弱点击破后，绝技还能引爆层数。' },
  1011: { tier: 'T1', note: '绝技能快速补充链锯转速，方便接蓄力压制。转速管理会影响下一轮出手。' },
  1009: { tier: 'T2', note: '靠压力值强化蓄力，适合处理成群目标。对单时要安排好蓄力时机。' },
  1006: { tier: 'T3', note: '重击需要两点战斗本能，常规循环要先积攒街头经验，启动较慢。' },

  1504: { tier: 'T0', note: '绝技能长时间提高全队暴击伤害，适合为战技输出角色铺好爆发窗口。' },
  1505: { tier: 'T0', note: '强化跃击给全队施加毛茸茸，绝技能持续聚怪，多个队伍都能用。' },
  1507: { tier: 'T1', note: '绝技换人后巨花仍会持续攻击。提前切回摩戈会引爆巨花，要留意队伍顺序。' },
  1013: { tier: 'T1', note: '绝技牵引敌人并提高全队重力伤害，与侦探搭档时收益更稳定。' },
  1005: { tier: 'T2', note: '消耗相机电池为电激队提供场外支援，需要提前准备好电池。' },
  1007: { tier: 'T2', note: '绝技持续造成凝结伤害并补满香槟泡沫，适合配合边沁。' },
  1016: { tier: 'T3', note: '长按技能提高敌人受到的纯化伤害，绝技提供全队伤害加深。纯化队更能发挥优势。' },
  1010: { tier: 'T3', note: '绝技提高全队辐射伤害，目前以辐射为主的输出角色较少。' },

  1502: { tier: 'T0', note: '技能提供长时间全队护盾，绝技还能给全队伤害加深，容易融入不同阵容。' },
  1003: { tier: 'T1', note: '长按技能消耗自身生命来提高全队攻击力，结束后持续治疗全队。' },
  1014: { tier: 'T2', note: '攒满小憩时间后提供全队护盾，面对突发伤害需要提前准备。' },
}

export const rankedCharacters = warehouseCharacters.flatMap(character => {
  const entry = reference[character.id]
  if (!entry) return []
  const role = character.roleTag.endsWith('治疗') ? '生存' : roles.find(r => character.roleTag.endsWith(r))
  const name = character.id === '1001' ? '侦探' : character.name
  return [{ ...character, name, role, ...entry, ceiling: entry.ceiling ?? false }]
})

export function readChanges(raw: string | null): Changes {
  const changes: Changes = {}
  if (!raw) return changes
  try {
    const stored = JSON.parse(raw)
    for (const character of rankedCharacters) {
      const value = stored?.[character.id]
      if (tiers.includes(value?.tier) && typeof value.ceiling === 'boolean' &&
        (value.tier !== character.tier || value.ceiling !== character.ceiling)) {
        changes[character.id] = { tier: value.tier, ceiling: value.ceiling }
      }
    }
  } catch {
    // A damaged personal list should not prevent opening the reference.
  }
  return changes
}
