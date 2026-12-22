import { expect, test } from 'vitest'
import { CATALYSTS } from '@sp-lab/engine'
import { sources } from '../src/data/release-catalyst-sources.json'

test('matches each catalyst to a release acquisition and identifies every world challenge', () => {
  expect(Object.keys(sources).sort()).toEqual(CATALYSTS.map(({ id }) => id).sort())
  const rows = Object.values(sources)
  const challenges = rows.filter((row) => 'enemy' in row)
  expect(challenges).toHaveLength(12)
  expect(new Set(challenges.map(({ location }) => location)).size).toBe(12)
  for (const row of challenges) {
    expect(row.enemy).toBeTruthy()
    expect(row.level).toBeGreaterThan(0)
  }
  expect(rows.filter((row) => 'reputation' in row).map(({ reputation }) => reputation).sort())
    .toEqual([20, 30, 40, 50, 60, 60, 70, 70])
  expect(sources['21501037']).toMatchObject({ chapter: '第二幕·第三节', quest: '验真' })
})
