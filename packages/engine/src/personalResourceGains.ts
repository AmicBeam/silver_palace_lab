import type { ActionDef, WeaponResourceTrack } from './types'

interface HitResourceGain {
  track: WeaponResourceTrack
  delta: number
  damageIds?: readonly number[]
}

// IDs refer to the hit rows of the public damage table, not the action's LegacyDamageIDs.
const bullet = (delta: number, ...damageIds: number[]): HitResourceGain => ({ track: 'secondary', delta, damageIds })
const rage = (delta: number, ...damageIds: number[]): HitResourceGain => ({ track: 'primary', delta, damageIds })
const hitGains: Partial<Record<string, readonly HitResourceGain[]>> = {
  // Detective affixes 42040 and 42042.
  '1001_10011011_BasicAttack': [bullet(1, 1568)],
  '1001_10011031_BasicAttack': [bullet(1, 1573)],
  '1001_10011081_SelfSkill': [bullet(2, 1586)],
  '1001_10011001_BasicAttack': [bullet(1, 1615)],
  '1001_10011003_BasicAttack': [bullet(1, 4511)],
  '1001_10011091_BasicAttack': [bullet(1, 1613, 4512)],
  '1002_10021011_BasicAttack': [bullet(1, 1309)],
  '1002_10021031_BasicAttack': [bullet(1, 1314)],
  '1002_10021051_BasicAttack': [bullet(2, 1318)],
  // Both packets in this sweep share the affix cooldown on the same hit frame.
  '1002_10021001_BasicAttack': [bullet(1, 1358)],
  '1002_10021003_BasicAttack': [bullet(1, 4521)],
  '1002_10021091_BasicAttack': [bullet(1, 1351, 1352)],
  '1003_10031001_BasicAttack': [{ track: 'primary', delta: 0.5 }],
  '1007_10076301_BasicAttack': [{ track: 'primary', delta: 1 }],
  '1008_perfect_dodge': [{ track: 'secondary', delta: 4, damageIds: [756] }], // 53018
  '1016_perfect_dodge': [
    { track: 'primary', delta: 15, damageIds: [1291, 1292] },
    { track: 'primary', delta: 30, damageIds: [1293] },
    { track: 'auxiliary', delta: 30, damageIds: [1291, 1292] },
    { track: 'auxiliary', delta: 90, damageIds: [1293] },
  ],
  '1501_perfect_dodge': [{ track: 'auxiliary', delta: 4, damageIds: [567] }], // 43030
  // Rex affixes 52011–52017.
  '1503_15031021_BasicAttack': [rage(6, 1682, 1683, 1684)],
  '1503_15031031_BasicAttack': [rage(4, 1686, 1687, 1688, 1689, 1690, 1691, 1692)],
  '1503_15031041_BasicAttack': [rage(4, 1694, 1695, 1696, 1697, 1698)],
  '1503_15034012_BasicAttack': [rage(4, 1751, 1752, 1753)],
  '1503_15034013_BasicAttack': [rage(12, 1755)],
  '1503_15032002_ChargeAttack': [rage(4, 1727, 1728, 1729, 1730)],
  '1503_perfect_dodge': [rage(1, 1724, 1725)],
}

export function usesHitResourceGains(actionId: string): boolean {
  return hitGains[actionId] !== undefined
}

export function personalResourceGains(actionId: string, damageId: number | undefined, priorHits: number): readonly HitResourceGain[] {
  if (actionId === '1002_10021001_BasicAttack' && priorHits > 0) return []
  return hitGains[actionId]?.filter(({ damageIds }) => !damageIds || (damageId !== undefined && damageIds.includes(damageId))) ?? []
}

export function addChampagneCounters(action: ActionDef): ActionDef[] {
  if (action.skillId !== '10074001' && action.skillId !== '10074002') return [action]
  return [action, {
    ...action, id: action.id.replace('_SelfSkill', '_counter_SelfSkill'),
    name: `${action.name} · 对抗`, shortName: `${action.shortName} · 对抗`,
    requiresEnemyAttack: true, inputBranchReason: '射击命中正在释放黄光攻击的敌人',
  }]
}

export function isChampagneCounter(action: ActionDef): boolean {
  return action.id === '1007_10074001_counter_SelfSkill' || action.id === '1007_10074002_counter_SelfSkill'
}
