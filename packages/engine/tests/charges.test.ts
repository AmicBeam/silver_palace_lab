import { expect, it } from 'vitest'
import { ACTION_MAP, ENEMY_MAP, buildTimelineCardLayout, calculationTickFromVisual, cynthiaCandyBombActionId,
  createDefaultFormulaConfig, createDefaultMemberBuild, getAllowedForegroundActionsAtTick,
  getEffectiveDurationTicks, getForegroundReleaseMarkTicks, getForegroundReleaseTicks, getHudStateAtTick,
  prepareInsertionTick, simulateTimeline } from '../src/index'

const enemy = ENEMY_MAP.get('dummy_zero_def')!
const formula = createDefaultFormulaConfig()
const candyBomb = '1505_15051101_ChargeAttack'
const enhancedLeap = '1505_15052011_SelfSkill'
const rosieFull = '1504_15042001_level2_ChargeAttack'
const rosieSetup = '1504_15042002_ChargeAttack'
const grimmBasic = '1005_10051011_BasicAttack'
const step = (actionId: string, startTick = 0, slot = 0) => ({ id: `${slot}-${startTick}`, actionId, startTick, slot })

it.each([5, 9, 24])('slows only the selectable %s-tick candy hold while teammate hits continue', (hold) => {
  const team = [createDefaultMemberBuild(0, '1501'), createDefaultMemberBuild(1, '1505')]
  const config = { ...formula, initialRotationResources: { '1501': { auxiliary: 25 }, '1505': { primary: 100 } } }
  const sweep = { ...step('1501_15014101_SelfSkill'), timeBasis: 'display' } as const
  const candy = { ...step(cynthiaCandyBombActionId(hold), 2, 1), timeBasis: 'display' } as const
  const baseline = simulateTimeline(team, [sweep], enemy, config)
  const result = simulateTimeline(team, [sweep, candy], enemy, config)
  const cast = result.events[1]
  expect(result.warnings).toEqual([])
  expect(cast).toMatchObject({ visualEndTick: 2 + hold + 9, durationTicks: Math.round(hold * 0.2) + 9 })
  const release = 2 + hold
  const releaseTick = calculationTickFromVisual(release, result.timeStopIntervals)
  const before = calculationTickFromVisual(release - 1, result.timeStopIntervals)
  expect(releaseTick).toBe(2 + Math.round(hold * 0.2))
  expect(getHudStateAtTick(result, before, release - 1)?.slotResource[1]).toBe(100)
  expect(getHudStateAtTick(result, releaseTick, release)?.slotResource[1]).toBe(0)
  expect(result.events[0].directHits?.map(({ visualTick }) => visualTick)).toEqual(
    baseline.events[0].directHits?.map(({ visualTick }) => visualTick))
  expect(cast.directHits?.map(({ visualTick }) => visualTick)).toEqual([3, 4, 5, 6, 7, 8].map((tick) => hold + tick))
  expect(result.buffSpans.find(({ id }) => id === 'cynthia_sweetness')?.startTick).toBe(cast.directHits?.[0].tick)
  expect(buildTimelineCardLayout(result.events, config, result.timeStopIntervals).maskBands).toContainEqual(
    { stepId: candy.id, startTick: 2, endTick: 2 + hold, slowRate: 0.2 })
  const noSugar = simulateTimeline(team, [sweep, candy], enemy,
    { ...config, initialRotationResources: { ...config.initialRotationResources, '1505': { primary: 0 } } })
  expect(noSugar.warnings).toHaveLength(1)
  expect(noSugar.timeStopIntervals).toEqual([])
})

it.each([
  ['1009_10092002_level1_ChargeAttack', 0, 20],
  ['1009_10092002_level2_ChargeAttack', 33, 39],
  ['1009_10092002_level3_ChargeAttack', 47, 58],
  ['1009_10092003_level2_ChargeAttack', 0, 27],
  ['1009_10092003_level3_ChargeAttack', 37, 52],
] as const)('uses the verified Lisa switch window for %s', (id, open, close) => {
  const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
  const config = { ...formula, includeHitstopInDuration: false,
    initialRotationResources: { '1009': { primary: 90 } } }
  const opener = id.includes('10092003') ? [
    step('1009_10091011_BasicAttack'), step('1009_10091021_BasicAttack', 10),
  ] : []
  const start = 30
  const action = ACTION_MAP.get(id)!
  const duration = getEffectiveDurationTicks(action, config)
  const axis = [...opener, step(id, start)].map((row) => ({ ...row, timeBasis: 'display' as const }))
  expect(simulateTimeline(team, axis, enemy, config).warnings).toEqual([])
  expect(getForegroundReleaseMarkTicks(action, duration)).toBe(open === 0 ? undefined : open + 2)
  const blocked = open === 0 ? [1] : [open - 1, open]
  expect(prepareInsertionTick(axis, config, 1, start + blocked[0])).toBe(start + open + 2)
  expect(prepareInsertionTick(axis, config, 1, start + close)).toBe(start + duration)
  const bounds = [...blocked.map((offset) => [offset, false] as const),
    [open + 2, true], [close - 1, true], [close, close === duration]] as const
  for (const [offset, allowed] of bounds) {
    const next = { ...step('1001_10011011_BasicAttack', start + offset, 1), timeBasis: 'display' as const }
    const choices = getAllowedForegroundActionsAtTick(team, axis, enemy, config, 1, next.startTick)
    expect(choices.find(({ action }) => action.id === next.actionId)?.allowed).toBe(allowed)
    expect(simulateTimeline(team, [...axis, next], enemy, config).warnings).toHaveLength(allowed ? 0 : 1)
  }
})

it('keeps all Lisa level-one charge hits after switching two ticks into the action', () => {
  const team = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1001')]
  const charge = { ...step('1009_10092002_level1_ChargeAttack'), timeBasis: 'display' as const }
  const next = { ...step('1001_10011011_BasicAttack', 2, 1), timeBasis: 'display' as const }
  const alone = simulateTimeline(team, [charge], enemy, formula)
  const detached = simulateTimeline(team, [charge, next], enemy, formula)
  expect(detached.warnings).toEqual([])
  expect(detached.events[0].visualEndTick).toBe(20)
  expect(detached.events[0].directHits).toHaveLength(3)
  expect(detached.events[0].directHits).toEqual(alone.events[0].directHits)
})

it.each([
  ['1001_10012102_ChargeAttack', 12],
  ['1002_10024001_SelfSkill', 3],
  ['1003_10032011_SelfSkill', 22],
  ['1008_10082004_1_ChargeAttack', 9],
  ['1008_10082004_6_ChargeAttack', 34],
  ['1009_10092001_ChargeAttack', 2],
  ['1016_10162102_ChargeAttack', 2],
  ['1016_10164101_SelfSkill', 5],
  ['1501_15014102_ChargeAttack', 2],
  ['1502_15022001_ChargeAttack', 5],
  ['1504_15042001_ChargeAttack', 5],
] as const)('uses the runtime handoff for %s', (id, release) => {
  const def = ACTION_MAP.get(id)!
  const duration = getEffectiveDurationTicks(def, formula)
  expect(getForegroundReleaseTicks(def, duration)).toBe(release)
})

it('does not infer a foreground handoff from an unverified charge duration', () => {
  const def = ACTION_MAP.get(candyBomb)!
  const duration = getEffectiveDurationTicks(def, formula)
  const unknown = { ...def, coaxialWindows: undefined, foregroundReleaseTicks: undefined }
  expect(getForegroundReleaseTicks(unknown, duration)).toBe(duration)
  expect(getForegroundReleaseMarkTicks(unknown, duration)).toBeUndefined()
})

it('spends Cynthia’s sugar at Candy Bomb release and applies Sweetness on impact', () => {
  const team = [createDefaultMemberBuild(0, '1505'), createDefaultMemberBuild(1, '1005')]
  const action = ACTION_MAP.get(candyBomb)!
  const charge = action.chargeTicks!
  const duration = getEffectiveDurationTicks(action, formula)
  expect(action).toMatchObject({ shortName: '糖果炸弹', requiredPrevSkillIds: [], isComboStarter: true, chargeTicks: 2 })
  expect(duration).toBe(11)
  const full = simulateTimeline(team, [step(candyBomb)], enemy, formula)
  expect(full.warnings).toEqual([])
  expect(full.snapshots.find(({ tick }) => tick === 0)?.slotResource[0]).toBe(100)
  expect(full.snapshots.find(({ tick }) => tick === charge)?.slotResource[0]).toBe(0)
  expect(full.events[0].directHits?.map(({ tick }) => tick)).toEqual([3, 4, 5, 6, 7, 8])
  expect(full.buffSpans.find(({ id }) => id === 'cynthia_sweetness')?.startTick).toBe(full.events[0].directHits![0].tick)
  const blocked = simulateTimeline(team, [step(candyBomb), step(grimmBasic, 3, 1)], enemy, formula)
  expect(blocked.events[1].warnings[0]).toContain('合轴窗口')
  const release = getForegroundReleaseMarkTicks(action, duration)!
  expect(release).toBe(4)
  expect(prepareInsertionTick([step(candyBomb)], formula, 1, charge, grimmBasic, 0)).toBe(release)
  const detached = simulateTimeline(team, [step(candyBomb), step(grimmBasic, release, 1)], enemy, formula)
  expect(detached.warnings).toEqual([])
  expect(detached.events[0].directHits).toEqual(full.events[0].directHits)
  expect(getHudStateAtTick(detached, release)?.slotResource[0]).toBe(0)
  expect(getEffectiveDurationTicks(action, formula, 1)).toBeGreaterThan(action.chargeTicks!)

  const inspected = simulateTimeline(team, [step(candyBomb), step(grimmBasic, release, 1)], enemy,
    { ...formula, captureActionDetails: true })
  expect(inspected.events[0].directHits?.filter(({ backgroundEffect }) => backgroundEffect)).toEqual([])
})

it('keeps Cynthia’s Candy Bomb sugar separate from Enhanced Leap fluff', () => {
  const team = [createDefaultMemberBuild(0, '1505')]
  const twenty = { ...formula, initialRotationResources: { '1505': { primary: 20 } } }
  const invalid = simulateTimeline(team, [step(candyBomb)], enemy, twenty)
  expect(invalid.events[0].warnings[0]).toContain('糖分不足')
  expect(invalid.buffSpans.find(({ id }) => id === 'cynthia_sweetness')).toBeUndefined()
  const leap = simulateTimeline(team, [step(enhancedLeap)], enemy,
    { ...formula, initialRotationResources: { '1505': { primary: 20, secondary: 100 } } })
  expect(leap.warnings).toEqual([])
  expect(leap.events[0]).toMatchObject({ durationTicks: 22, directHits: [expect.objectContaining({ tick: 17 })] })
  expect(leap.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(0)
  expect(leap.buffSpans.find(({ id }) => id === 'cynthia_fluffy')?.startTick).toBe(0)
  expect(leap.buffSpans.find(({ id }) => id === 'cynthia_fluffy')?.summary).toContain('+12%')
})

it('keeps natural sugar recovery through Cynthia’s leaps and can refill for another Candy Bomb after 25.4 seconds', () => {
  const team = [createDefaultMemberBuild(0, '1505')]
  const steps = [
    step(candyBomb),
    step('1505_15052010_continue_SelfSkill', 11),
    step('1505_15052010_highlight_continue_SelfSkill', 27),
    step('1505_15052010_highlight_SelfSkill', 40),
    step('1505_15051011_BasicAttack', 95),
    step('1505_15051021_BasicAttack', 99),
    step('1505_15051031_BasicAttack', 104),
    step('1505_15051041_BasicAttack', 110),
    step(candyBomb, 254),
  ]
  const replay = simulateTimeline(team, steps, enemy, formula)
  expect(replay.warnings).toEqual([])
  expect(getHudStateAtTick(replay, 90)?.slotResource[0]).toBeCloseTo(19.75)
  expect(getHudStateAtTick(replay, 254)?.slotResource[0]).toBe(100)
  expect(getHudStateAtTick(replay, 256)?.slotResource[0]).toBe(0)
})

it('keeps Cynthia’s landing and continuation durations fixed and settles only the selected phases', () => {
  const team = [createDefaultMemberBuild(0, '1505')]
  const normal = '1505_15052010_SelfSkill'
  const highlight = '1505_15052010_highlight_SelfSkill'
  const normalContinue = '1505_15052010_continue_SelfSkill'
  const highlightContinue = '1505_15052010_highlight_continue_SelfSkill'
  const air = '1505_15052010_enhanced_SelfSkill'
  const sequence = [step(normalContinue), step(highlightContinue, 16), step(highlightContinue, 29), step(air, 42)]
  for (const timeBasis of [undefined, 'display'] as const) {
    const result = simulateTimeline(team, sequence.map((part) => ({ ...part, timeBasis, durationTicksOverride: part.actionId === air ? undefined : 20 })), enemy, formula)
    expect(result.warnings).toEqual([])
    expect(result.events.map(({ durationTicks }) => durationTicks)).toEqual([16, 13, 13, 14])
    expect(result.events.map(({ directHits }) => directHits?.map(({ tick }) => tick))).toEqual([[10], [25], [38], [51]])
    expect(getHudStateAtTick(result, 16)?.slotSecondaryResource[0]).toBe(50)
    expect(result.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(0)
    expect(result.buffSpans.find(({ id }) => id === 'cynthia_fluffy')?.startTick).toBe(42)
  }
  const natural = simulateTimeline(team, [{ ...step(normal), durationTicksOverride: 16 }], enemy, formula)
  expect(natural.events[0].durationTicks).toBe(34)
  expect(natural.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(25)

  const fallback = simulateTimeline(team, [step(normalContinue), step(highlight, 16)], enemy, formula)
  expect(fallback.warnings).toEqual([])
  expect(fallback.events.map(({ durationTicks }) => durationTicks)).toEqual([16, 50])
  expect(fallback.events[1].directHits?.map(({ tick }) => tick)).toEqual([25, 42])
  expect(fallback.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(75)

  const opening = getAllowedForegroundActionsAtTick(team, [], enemy, formula, 0, 0)
  expect(opening.filter(({ action }) => [normal, normalContinue].includes(action.id)).map(({ allowed }) => allowed)).toEqual([true, true])
  const next = getAllowedForegroundActionsAtTick(team, sequence.slice(0, 1), enemy, formula, 0, 16)
  expect(next.filter(({ action }) => [highlight, highlightContinue].includes(action.id)).map(({ allowed }) => allowed)).toEqual([true, true])
  for (const invalid of [step(highlight, 15), step(highlight, 17), step(air, 16)]) {
    const result = simulateTimeline(team, [step(normalContinue), invalid], enemy, formula)
    expect(result.warnings).toHaveLength(1)
    expect(result.events[0].durationTicks).toBe(16)
  }
  for (const tick of [28, 30]) {
    expect(simulateTimeline(team, [step(normalContinue), step(highlightContinue, 16), step(highlight, tick)], enemy, formula)
      .warnings).toHaveLength(1)
  }
  expect(simulateTimeline(team, [step(normal), step(highlight, 16)], enemy, formula).events[0].durationTicks).toBe(34)
  expect(simulateTimeline(team, [step(normalContinue), step(highlight, 16), step(air, 29)], enemy, formula)
    .events[1].durationTicks).toBe(50)
  const choices = getAllowedForegroundActionsAtTick(team, sequence.slice(0, 3), enemy, formula, 0, 42)
  expect(choices.find(({ action }) => action.id === air)?.allowed).toBe(true)
  expect(choices.find(({ action }) => action.id === enhancedLeap)?.allowed).toBe(false)
})

it('cancels only the unplayed Gratia A5 hits and resource when chaining the fast shield', () => {
  const team = [createDefaultMemberBuild(0, '1502')]
  const a5 = '1502_15021051_BasicAttack'
  const fast = '1502_15022012_SelfSkill'
  const normal = '1502_15022011_SelfSkill'
  const attack = step(a5)
  const plain = simulateTimeline(team, [attack], enemy, formula)
  expect(plain.events[0].directHits?.map(({ tick }) => tick)).toEqual([3, 3, 3, 3, 4, 4, 12, 13])
  const choices = getAllowedForegroundActionsAtTick(team, [attack], enemy, formula, 0, 5)
  expect(choices.find(({ action }) => action.id === fast)?.allowed).toBe(true)
  expect(choices.find(({ action }) => action.id === normal)?.allowed).toBe(false)
  for (const timeBasis of [undefined, 'display'] as const) {
    const steps = [attack, step(fast, 5)].map((part) => ({ ...part, timeBasis }))
    expect(prepareInsertionTick(steps.slice(0, 1), formula, 0, 5, fast)).toBe(5)
    const result = simulateTimeline(team, steps, enemy, formula)
    expect(result.warnings).toEqual([])
    expect(result.events[0].durationTicks).toBe(5)
    expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([3, 3, 3, 3, 4, 4])
    expect(result.events[1].directHits?.map(({ tick }) => tick)).toEqual([8])
    expect(result.buffSpans.filter(({ name }) => name === '流动之盾')).toMatchObject([{ startTick: 8, endTick: 508 }])
  }
  for (const offset of [4, 11]) {
    expect(simulateTimeline(team, [attack, step(fast, offset)], enemy, formula).warnings).toHaveLength(1)
  }
  const low = { ...formula, initialRotationResources: { '1502': { primary: 50 } } }
  expect(simulateTimeline(team, [step(normal)], enemy, low).warnings[0].message).toContain('肌肉记忆不足')
  expect(simulateTimeline(team, [attack, step(fast, 5)], enemy, low).warnings[0].message).toContain('肌肉记忆不足')
  const charging = { ...formula, initialRotationResources: { '1502': { primary: 90 } } }
  const fromA5 = simulateTimeline(team, [attack, step(fast, 5)], enemy, charging)
  expect(fromA5.warnings).toEqual([])
  expect(getHudStateAtTick(fromA5, 5)?.slotResource[0]).toBe(0)
})

it('uses Rosy’s normal second release outside the petal state and the enhanced branch inside it', () => {
  const team = [createDefaultMemberBuild(0, '1504')]
  const normal = simulateTimeline(team, [step(rosieFull)], enemy, formula)
  expect(normal.warnings).toEqual([])
  expect(normal.events[0].directHits).toHaveLength(4)
  const enhanced = simulateTimeline(team, [step(rosieSetup), step(rosieFull, 30)], enemy, formula)
  expect(enhanced.events[1].warnings[0]).toContain('明快节律')
})

it('Firtho earns the full team attack only after holding E through the eight stacks', () => {
  const team = [createDefaultMemberBuild(0, '1003')]
  const full = '1003_10032011_SelfSkill'
  const tap = '1003_10032010_SelfSkill'
  const result = simulateTimeline(team, [step(full)], enemy, formula)
  expect(result.warnings).toEqual([])
  const stacks = result.buffSpans.filter(({ id }) => id === 'firtho_needle_team_atk')
  expect(stacks.map(({ startTick }) => startTick)).toEqual([2, 4, 6, 8, 10, 12, 14, 16])
  expect(stacks.at(-1)).toMatchObject({ startTick: 16, endTick: 516, summary: expect.stringContaining('全队攻击力+12%') })
  expect(simulateTimeline(team, [step(tap)], enemy, formula).buffSpans.some(({ id }) => id === 'firtho_needle_team_atk')).toBe(false)
})

it('allows low-pressure heavy at zero and reports the pressure when a later cast is blocked', () => {
  const team = [createDefaultMemberBuild(0, '1009')]
  const heavy = '1009_10092001_ChargeAttack'
  const first = '1009_10092002_level1_ChargeAttack'
  const pump = '1009_10093011_SelfSkill'
  const zero = { ...formula, initialRotationResources: { '1009': { primary: 0 } } }
  const fromZero = simulateTimeline(team, [step(heavy)], enemy, zero)
  expect(fromZero.warnings).toEqual([])
  expect(fromZero.events[0].damage).toBeGreaterThan(0)
  expect(fromZero.snapshots.at(-1)?.slotResource[0]).toBe(5)
  const full = simulateTimeline(team, [
    { ...step(first, 0), id: 'spend' }, { ...step(heavy, 24), id: 'low' },
    { ...step(pump, 45), id: 'pump' }, { ...step(heavy, 90), id: 'later' },
  ], enemy, formula)
  expect(full.events.find(({ stepId }) => stepId === 'spend')?.damage).toBeGreaterThan(0)
  expect(full.events.find(({ stepId }) => stepId === 'low')?.weaponResourceBlocked).toBe(true)
  expect(full.events.find(({ stepId }) => stepId === 'later')?.weaponResourceBlocked).toBe(true)
  const exact = simulateTimeline(team, [step(heavy)], enemy, formula)
  expect(exact.events[0].weaponResourceBlocked).toBe(true)
  expect(exact.warnings[0].message).toContain('起手压力值为 30，要求低于 30')
})
