import { expect, it } from 'vitest'
import {
  ACTION_MAP, CHARGE_SEGMENTS_BY_ACTION, ENEMY_MAP, buildVisualTimeline,
  createDefaultFormulaConfig, createDefaultMemberBuild, getEffectiveDurationTicks, mergeChargeSteps,
  normalizeRotationSteps, prepareInsertionTick, simulateTimeline,
} from '../src'
import type { RotationStep } from '../src'

const config = createDefaultFormulaConfig()
const enemy = ENEMY_MAP.get('thought_exp_max')!
const team = [createDefaultMemberBuild(0, '1001'), createDefaultMemberBuild(1, '1504')]
const charge: RotationStep = {
  id: 'charge', slot: 0, actionId: '1001_10012102_ChargeAttack', startTick: 0, timeBasis: 'display',
}
const mask: RotationStep = {
  id: 'mask', slot: 1, actionId: '1504_15041005_Ultimate', startTick: 17, timeBasis: 'display',
}

it.each([
  ['1502_15023001_Ultimate', '1502_15021011_BasicAttack'],
  ['1007_10073001_Ultimate', '1007_10071011_BasicAttack'],
])('keeps an existing opening %s ahead of an attack inserted or moved to its tick', (ultimate, attack) => {
  const q: RotationStep = { id: 'q', slot: 0, actionId: ultimate, startTick: 0, timeBasis: 'display' }
  const a: RotationStep = { id: 'a', slot: 0, actionId: attack, startTick: 0, timeBasis: 'display' }
  const end = getEffectiveDurationTicks(ACTION_MAP.get(ultimate)!, config)
  expect(prepareInsertionTick([q], config, 0, 0, attack)).toBe(end)
  expect(normalizeRotationSteps([a, q], config, [a.id])).toEqual([q, { ...a, startTick: end }])
  expect(normalizeRotationSteps([q, a], config, [a.id])).toEqual([q, { ...a, startTick: end }])
})

function legacyCharge(step: RotationStep): RotationStep[] {
  return CHARGE_SEGMENTS_BY_ACTION.get(step.actionId)!.map(({ action, offset, nextOffset, level }) => ({
    ...step,
    id: nextOffset === undefined ? step.id : `${step.id}__charge_${level}`,
    actionId: action.id,
    startTick: step.startTick + offset,
  }))
}

it('keeps a masked charge as one full action with its release point and hit events', () => {
  const old = [...legacyCharge(charge), mask]
  const merged = mergeChargeSteps(old)
  expect(merged).toEqual([charge, mask])
  expect(buildVisualTimeline(merged, config).spans.get(charge.id)).toMatchObject({ releaseTick: 12, endTick: 32 })
  const source = simulateTimeline(team, merged, enemy, config)
  const restored = simulateTimeline(team, old, enemy, config)
  expect(restored).toEqual(source)
  expect(restored.timeStopIntervals).toEqual([{ stepId: 'mask', startTick: 17, endTick: 27 }])
  expect(restored.warnings).toEqual([])
  expect(restored.events.map(({ stepId }) => stepId)).toEqual([charge.id, mask.id])
})

it('keeps incomplete legacy holds editable without crediting damage for a missing charge', () => {
  const [start, release] = legacyCharge(charge)
  for (const steps of [[start], [release], [start, { ...release, startTick: 16 }]]) {
    expect(mergeChargeSteps(steps)).toEqual(steps)
    const result = simulateTimeline(team, steps, enemy, config)
    expect(result.totalDamage).toBe(0)
    expect(result.warnings.length).toBeGreaterThan(0)
  }
})

it('restores all defined old charge sequences including three-stage and accelerated branches', () => {
  for (const [actionId, segments] of CHARGE_SEGMENTS_BY_ACTION) {
    const character = ACTION_MAP.get(actionId)!.characterId
    const single = [createDefaultMemberBuild(0, character)]
    const step = { ...charge, actionId }
    const old = legacyCharge(step)
    expect(mergeChargeSteps(old)).toEqual([step])
    expect(simulateTimeline(single, old, enemy, config)).toEqual(simulateTimeline(single, [step], enemy, config))
    const incomplete = segments.length === 3 ? [old[0], old[2]] : [old.at(-1)!]
    expect(simulateTimeline(single, incomplete, enemy, config).warnings.length).toBeGreaterThan(0)
  }
})
