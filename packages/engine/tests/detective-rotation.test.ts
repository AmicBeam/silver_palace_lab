import { expect, it } from 'vitest'
import {
  ACTION_MAP, ACTIONS_BY_CHAR, ENEMY_MAP, alignCoaxialSwitches, createDefaultFormulaConfig, createDefaultMemberBuild, getEffectiveDurationTicks,
  getAllowedForegroundActionsFromTimeline, getCharacterComboGuides, prepareInsertionTick, previewCharacterCombo, searchTeamRotations, simulateTimeline,
} from '../src'
import type { ActionDef } from '../src'
import { getForegroundReleaseMarkTicks, getForegroundReleaseTicks } from '../src/timelineTiming'

const enemy = ENEMY_MAP.get('dummy_zero_def')!
const config = createDefaultFormulaConfig()

it('schedules and marks a switch two ticks inside the window', () => {
  const action = ACTION_MAP.get('1009_10092002_level2_ChargeAttack')!
  const duration = getEffectiveDurationTicks(action, config)
  expect(getForegroundReleaseTicks(action, duration)).toBe(35)
  expect(getForegroundReleaseTicks(action, duration, 34)).toBe(35)
  expect(getForegroundReleaseTicks(action, duration, 36)).toBe(36)
  expect(getForegroundReleaseMarkTicks(action, duration)).toBe(35)
  expect(getForegroundReleaseMarkTicks({ ...action, coaxialWindows: [[33, 35]] }, duration)).toBeUndefined()
  expect(getForegroundReleaseMarkTicks({ ...action, coaxialWindows: [[33, 35], [36, 41]] }, duration)).toBe(38)
  const charged = { ...action, coaxialWindows: undefined, chargeTicks: 26 }
  expect(getForegroundReleaseMarkTicks(charged, duration)).toBe(28)
})

it('moves a recorded early switch and shifts the following actions by the same amount', () => {
  const steps = [
    { id: 'charge', slot: 0, actionId: '1009_10092002_level2_ChargeAttack', startTick: 100, timeBasis: 'display' as const },
    { id: 'switch', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 133, timeBasis: 'display' as const },
    { id: 'next', slot: 1, actionId: '1001_10011021_BasicAttack', startTick: 150, timeBasis: 'display' as const },
  ]
  const aligned = alignCoaxialSwitches(steps, config)
  expect(aligned.delay).toBe(2)
  expect(aligned.steps.map(({ startTick }) => startTick)).toEqual([100, 135, 152])
  expect(alignCoaxialSwitches(aligned.steps, config)).toEqual({ ...aligned, delay: 0 })
})

function sequence(actions: ActionDef[]) {
  let nextTick = 0
  return actions.map((action, index) => {
    const step = { id: `step_${index}`, slot: 0, actionId: action.id, startTick: nextTick }
    nextTick += getEffectiveDurationTicks(action, config)
    return step
  })
}

it.each([['1001', 60], ['1002', 80]] as const)(
  'uses legal cross-slot actions during detective %s charge recovery with a level %i breaker',
  (id, breakerLevel) => {
    const team = [createDefaultMemberBuild(0, id), { ...createDefaultMemberBuild(1, '1009'), level: breakerLevel }]
    const target = { ...enemy, maxStun: 100_000, initialFullUlt: false }
    const [result] = searchTeamRotations(team, target, config, 25, true, 'damage')
    const { events, warnings } = result.timeline
    expect(warnings).toEqual([])
    const overlaps = events.flatMap((outgoing, index) => {
      const incoming = events[index + 1]
      if (outgoing.slot !== 0 || !outgoing.shortName.startsWith('蓄力2级') ||
        incoming?.slot !== 1 || incoming.startTick >= outgoing.endTick) return []
      return [{ outgoing, incoming }]
    })
    expect(overlaps.length).toBeGreaterThan(0)
    for (const { outgoing, incoming } of overlaps) {
      const action = ACTION_MAP.get(outgoing.actionId)!
      const switchTick = incoming.startTick - outgoing.startTick
      expect(getForegroundReleaseTicks(action, outgoing.durationTicks, switchTick)).toBe(switchTick)
      expect(outgoing.directHits).toHaveLength(action.hitCount)
      expect(incoming.damage).toBeGreaterThan(0)
    }
  },
)

it.each(['1001', '1002'])('catalogs the direct revolver chain into a quick charge with legal early stops for detective %s', (id) => {
  const guide = getCharacterComboGuides(id).find(({ name }) => name === '左轮三连接快速二级蓄力')!
  expect(guide.actions.map(({ shortName }) => shortName)).toEqual(['射击1', '射击2', '射击3', '蓄力2级·快'])
  const member = createDefaultMemberBuild(0, id)
  const { prefixes } = previewCharacterCombo(guide, member, enemy, config)
  expect(prefixes.map(({ warning }) => warning)).toEqual([undefined, undefined, undefined, undefined])
  expect(prefixes.map(({ resources }) => resources.find(({ name }) => name === '子弹')?.delta))
    .toEqual([-1, -2, -3, -1])
})

it('schedules a legal revolver prefix when the quick charge cannot fit', () => {
  const team = [{ ...createDefaultMemberBuild(0, '1001'), level: 60 }]
  const target = { ...enemy, maxStun: 100_000, initialFullUlt: false }
  const limited = { ...config, initialRotationResources: { '1001': { secondary: 3, ultimate: 0 } } }
  const search = (seconds: number) => searchTeamRotations(team, target, limited, seconds, true, 'damage', { screenOnly: true })[0].timeline
  const short = search(5)
  const full = search(7)
  expect(short.warnings).toEqual([])
  expect(full.warnings).toEqual([])
  expect(short.events.slice(0, 3).map(({ shortName }) => shortName)).toEqual(['射击1', '射击2', '射击3'])
  expect(short.events.some(({ shortName }) => shortName === '蓄力2级·快')).toBe(false)
  expect(full.events.slice(0, 4).map(({ shortName }) => shortName)).toEqual(['射击1', '射击2', '射击3', '蓄力2级·快'])
})

it.each(['1001', '1002'])('resolves the actual quick second charge after E3 for detective %s', (id) => {
  const actions = ACTIONS_BY_CHAR.get(id)!
  const byName = (shortName: string) => actions.find((action) => action.shortName === shortName)!
  const setup = ['射击1', '射击2', 'A5', '射击3'].map(byName)
  const quick = byName('蓄力2级·快')
  const normal = byName('蓄力2级')
  const team = [createDefaultMemberBuild(0, id)]
  const before = simulateTimeline(team, sequence(setup), enemy, config)
  const ready = getAllowedForegroundActionsFromTimeline(team, before, enemy, config, 0, before.totalTicks)
  expect(ready.find(({ action }) => action.id === quick.id)).toMatchObject({ allowed: true, isComboFollowUp: true })
  expect(ready.find(({ action }) => action.id === normal.id)?.allowed).toBe(false)
  expect(quick.sourceIds).toEqual(normal.sourceIds)
  expect(quick.chargeTicks).toBe(0)
  expect(quick.inputKey).toBe('左轮射击 3 后短按 LMB')
  expect(getEffectiveDurationTicks(quick, config)).toBeLessThan(getEffectiveDurationTicks(normal, config))
  const linked = simulateTimeline(team, sequence([...setup, quick]), enemy, config)
  expect(linked.warnings).toEqual([])
  const last = linked.events.at(-1)!
  expect(last.directHits?.map(({ tick }) => tick - last.startTick)).toEqual(id === '1001' ? [4, 7, 12] : [3, 7, 14])
  expect(linked.snapshots.at(-1)!.slotSecondaryResource[0]).toBe(before.snapshots.at(-1)!.slotSecondaryResource[0] + 1)
  const outOfCombo = simulateTimeline(team, sequence([quick]), enemy, config)
  expect(outOfCombo.warnings[0].message).toContain('需在前置动作后衔接')
  expect(outOfCombo.totalDamage).toBe(0)
})

it.each(['1001', '1002'])('allows detective %s to hand off the quick shot without cutting its hits', (id) => {
  const actions = ACTIONS_BY_CHAR.get(id)!
  const byName = (name: string) => actions.find(({ shortName }) => shortName === name)!
  const quick = byName('蓄力2级·快')
  const normal = byName('蓄力2级')
  const steps = sequence(['射击1', '射击2', 'A5', '射击3', '蓄力2级·快'].map(byName))
    .map((step) => ({ ...step, timeBasis: 'display' as const }))
  const team = [createDefaultMemberBuild(0, id), createDefaultMemberBuild(1, '1501')]
  const quickStart = steps.at(-1)!.startTick
  const swap = { id: 'swap', slot: 1, actionId: '1501_15011011_BasicAttack', timeBasis: 'display' as const }
  const duration = getEffectiveDurationTicks(quick, config)
  expect(getForegroundReleaseTicks(quick, duration)).toBe(2)
  expect(getForegroundReleaseMarkTicks(quick, duration)).toBeUndefined()
  expect(getForegroundReleaseTicks(normal, getEffectiveDurationTicks(normal, config))).toBeGreaterThan(2)
  expect(prepareInsertionTick(steps, config, 1, quickStart + 1, swap.actionId, 0)).toBe(quickStart + 2)
  const tooEarly = simulateTimeline(team, [...steps, { ...swap, startTick: quickStart + 1 }], enemy, config)
  expect(tooEarly.warnings[0]?.message).toContain('不在合轴窗口')
  const handedOff = simulateTimeline(team, [...steps, { ...swap, startTick: quickStart + 2 }], enemy, config)
  expect(handedOff.warnings).toEqual([])
  expect(handedOff.events.at(-2)?.directHits?.map(({ tick }) => tick - quickStart))
    .toEqual(id === '1001' ? [4, 7, 12] : [3, 7, 14])
})

it.each(['1001', '1002'])('finds a repeating detective %s rotation with the full linked route', (id) => {
  const team = [{ ...createDefaultMemberBuild(0, id), level: 60 }]
  const [result] = searchTeamRotations(team, enemy, config, 'repeatable', true, 'damage')
  expect(result.timeline.warnings).toEqual([])
  expect(result.timeline.rotationBalance?.sustainable).toBe(true)
  const names = result.steps.map(({ actionId }) => ACTION_MAP.get(actionId)?.shortName)
  expect(names.join('|')).toMatch(/射击1\|射击2\|(?:A5\|)?射击3\|蓄力2级·快/)
  expect(names).toContain('蓄力强化 E')
  const normal = ACTIONS_BY_CHAR.get(id)!.find(({ shortName }) => shortName === '蓄力2级')!
  const count = Math.floor(result.timeline.totalTicks / getEffectiveDurationTicks(normal, config))
  const baseline = simulateTimeline(team, sequence(Array(count).fill(normal)), enemy, config, result.timeline.totalTicks)
  expect(result.timeline.dps).toBeGreaterThan(baseline.dps)
})

it('compares a funded catalog sequence against the repeatable full-ultimate opener on the standard target', () => {
  const target = ENEMY_MAP.get('thought_exp_max')!
  const team = ['1001', '1505'].map((id, slot) => ({ ...createDefaultMemberBuild(slot, id), level: slot === 0 ? 60 : 50 }))
  const [result] = searchTeamRotations(team, target, config, 'repeatable', true, 'damage')
  const names = result.timeline.events.filter(({ slot }) => slot === 0).map(({ shortName }) => shortName)
  expect(result.timeline.warnings).toEqual([])
  expect(result.timeline.rotationBalance?.sustainable).toBe(true)
  expect(names.join('|')).toContain('射击1|射击2|A5|射击3|蓄力2级·快')
  expect(names.filter((name) => name === '蓄力2级·快').length).toBeGreaterThanOrEqual(2)
  expect(names).toContain('蓄力强化 E')
  expect(result.timeline.dps).toBeGreaterThan(1841)
}, 60_000)

it('can recover an empty magazine before scheduling a catalog chain in warehouse screening', () => {
  const target = ENEMY_MAP.get('thought_exp_max')!
  const team = [{ ...createDefaultMemberBuild(0, '1001'), level: 60 }]
  const empty = { ...config, initialRotationResources: { '1001': { secondary: 0, ultimate: 0 } } }
  const [result] = searchTeamRotations(team, target, empty, 'repeatable', true, 'damage', { screenOnly: true })
  const names = result.timeline.events.map(({ shortName }) => shortName)
  expect(result.timeline.warnings).toEqual([])
  expect(result.timeline.rotationBalance?.sustainable).toBe(true)
  const firstReload = names.findIndex((name) => name === 'A5' || name.startsWith('蓄力'))
  const firstShot = names.findIndex((name) => name.startsWith('射击'))
  expect(firstReload).toBeGreaterThanOrEqual(0)
  expect(firstShot).toBeGreaterThan(firstReload)
})

it('finds a legal kill while comparing early breaks and ultimates', () => {
  const target = ENEMY_MAP.get('thought_exp_max')!
  const team = ['1009', '1001', '1505'].map((id, slot) => ({ ...createDefaultMemberBuild(slot, id), level: 60 }))
  const [kill] = searchTeamRotations(team, { ...target, maxStun: 3600, maxHp: 42_000 }, config, 'kill', true)
  expect(kill.timeline.warnings).toEqual([])
  expect(kill.timeline.stunCount).toBe(1)
  expect(kill.timeline.enemyKill?.tick).toBeLessThan(170)
  expect(kill.timeline.events.some(({ skillType }) => skillType === 'Ultimate')).toBe(true)
}, 20_000)
