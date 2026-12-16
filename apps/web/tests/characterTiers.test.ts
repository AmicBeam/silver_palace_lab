import { expect, test } from 'vitest'
import { warehouseCharacters } from '../../../packages/engine/src/roster'
import { rankedCharacters, readChanges, roles, tiers } from '../src/data/characterTiers'

test('ranks every release character once, combining both detectives', () => {
  const expected = warehouseCharacters.map(c => c.id).filter(id => id !== '1002')
  expect(rankedCharacters.map(c => c.id)).toEqual(expected)
  expect(rankedCharacters.filter(c => c.name === '侦探')).toHaveLength(1)
  expect(roles).toEqual(['输出', '压制', '支援', '生存'])
  expect(tiers).toEqual(['T0', 'T1', 'T2', 'T3'])
  for (const c of rankedCharacters) {
    expect(roles).toContain(c.role)
    expect(c.roleTag).toContain(c.role === '生存' ? '治疗' : c.role)
    expect(tiers).toContain(c.tier)
    expect(c.avatarUrl).toBeTruthy()
  }
})

test('only restores valid personal grades and badges for known characters', () => {
  expect(readChanges(null)).toEqual({})
  expect(readChanges('{')).toEqual({})
  const [alice, bob, carol] = rankedCharacters
  const mark = { tier: alice.tier, ceiling: !alice.ceiling }
  const data = {
    [alice.id]: { ...mark, name: 'override' },
    [bob.id]: { tier: 'T0.5', ceiling: false },
    [carol.id]: { tier: 'T2', ceiling: 'false' },
    unknown: mark,
  }
  expect(readChanges(JSON.stringify(data))).toEqual({ [alice.id]: mark })
})
