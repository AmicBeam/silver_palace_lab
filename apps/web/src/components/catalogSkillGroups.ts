import { ACTIONS_BY_CHAR, type ActionDef, type SkillType } from '@sp-lab/engine'

const nodeForType: Partial<Record<SkillType, number>> = {
  BasicAttack: 1,
  ChargeAttack: 1,
  Parry: 1,
  Dodge: 1,
  SelfSkill: 2,
  Ultimate: 3,
  ChainSkill: 4,
}

const subgroupOptions = [
  { id: 'base', name: '' },
  { id: 'charge', name: '蓄力' },
  { id: 'dodge', name: '闪避' },
  { id: 'parry', name: '化解' },
  { id: 'pursuit', name: '追击' },
  { id: 'follow-up', name: '派生' },
] as const
type Subgroup = typeof subgroupOptions[number]['id']
const skillLabels: Record<number, string> = { 1: '普攻', 2: '战技', 3: '绝技', 4: '奇袭技' }

export function catalogSkillActions(characterId: string) {
  const groups = new Map<number, ActionDef[]>()
  for (const action of ACTIONS_BY_CHAR.get(characterId) ?? []) {
    const node = nodeForType[action.skillType]
    if (!node) continue
    const actions = groups.get(node) ?? []
    actions.push(action)
    groups.set(node, actions)
  }
  return groups
}

function subgroupOf(action: ActionDef): Subgroup {
  const { skillType, inputKey, name, shortName } = action
  if (skillType === 'ChargeAttack') return 'charge'
  if (skillType === 'Parry') return 'parry'
  if (skillType === 'Dodge') return 'dodge'
  if (skillType === 'BasicAttack') {
    const input = [inputKey, name, shortName].join(' ')
    if (/化解/.test(input) || inputKey === 'RMB') return 'parry'
    if (/闪避|闪反|摇闪/.test(input)) return 'dodge'
    if (/Shift|冲刺|追击/.test(input)) return 'pursuit'
  }
  if (skillType === 'SelfSkill') {
    if (/长按|蓄力/.test(inputKey) || /蓄力/.test(name)) return 'charge'
    if (!action.isComboStarter || /派生|松开/.test(inputKey)) return 'follow-up'
  }
  return 'base'
}

const basicAttackOrder = ({ shortName }: ActionDef) =>
  Number(/^A(\d+)$/.exec(shortName)?.[1] ?? Number.MAX_SAFE_INTEGER)

export function catalogActionSubgroups(node: number, actions: ActionDef[]) {
  const sorted = [...actions].sort((a, b) => basicAttackOrder(a) - basicAttackOrder(b))
  return subgroupOptions.map(({ id, name }) => ({
    id,
    name: id === 'base' ? skillLabels[node] : name,
    actions: sorted.filter((action) => subgroupOf(action) === id),
  })).filter(({ actions }) => actions.length)
}
