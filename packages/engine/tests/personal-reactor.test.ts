import { expect, it } from 'vitest'
import {
  ACTION_MAP, ACTIONS_BY_CHAR, analyzeRotationUltimateEfficiency, createDefaultFormulaConfig, createDefaultMemberBuild, ENEMY_MAP,
  getAllowedForegroundActionsAtTick, getHudStateAtTick, replayRotation, searchTeamRotations, simulateTimeline, summarizeRotation,
} from '../src/index'
import { getAshleyQuenchEndTick } from '../src/timeline'

const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, maxStun: 100_000, initialFullUlt: true }
const config = createDefaultFormulaConfig()
const alfEntry = '1004_10042011_ChainSkill'
const alfBasic = '1004_10041011_BasicAttack'
const team = [createDefaultMemberBuild(0, '1001'), createDefaultMemberBuild(1, '1004')]
const step = (id: string, slot: number, actionId: string, startTick: number) =>
  ({ id, slot, actionId, startTick, timeBasis: 'display' as const })

it('blocks a saved Firtho entry on Faessy without spending the outgoing reactor', () => {
  const members = [team[0], createDefaultMemberBuild(1, '1014')]
  const opening = { ...config, initialRotationResources: { '1001': { reactor: 100 }, '1014': { primary: 0 } } }
  const result = simulateTimeline(members, [step('old', 1, '1003_10031101_ChainSkill', 0)], enemy, opening)
  expect(result.events[0]).toMatchObject({ damage: 0, warnings: [expect.stringContaining('法索')] })
  expect(getHudStateAtTick(result, 12)?.slotReactor.slice(0, 2)).toEqual([100, 0])
  const own = simulateTimeline(members, [step('own', 1, '1014_1014700103_ChainSkill', 0)], enemy, opening)
  expect(own.warnings).toEqual([])
  expect(getHudStateAtTick(own, 26)?.slotResource[1]).toBe(120)
})

it('cannot use a charged reserve character’s reactor to switch to them', () => {
  const opening = { ...config, initialRotationResources: { '1004': { reactor: 100 } } }
  const allowed = getAllowedForegroundActionsAtTick(team, [], enemy, opening, 1, 0)
  expect(allowed.find(({ action }) => action.id === alfEntry)).toMatchObject({
    allowed: false, reason: expect.stringContaining('反应釜未满'),
  })
  const result = simulateTimeline(team, [step('blocked', 1, alfEntry, 0)], enemy, opening, 25)
  expect(result.events[0]).toMatchObject({ reactorBefore: 100, reactorAfter: 100, damage: 0 })
  expect(result.warnings).toHaveLength(1)
  expect(getHudStateAtTick(result, 25)?.slotReactor).toEqual([0, 100, 0, 0])
})

it('pays from the outgoing character and credits the incoming character for their hits', () => {
  const withCatalyst = [team[0], { ...team[1], catalystIds: ['21501037'] }, createDefaultMemberBuild(2, '1008')]
  const opening = { ...config, initialRotationResources: { '1001': { reactor: 100 }, '1004': { reactor: 37 } } }
  expect(getAllowedForegroundActionsAtTick(withCatalyst, [], enemy, opening, 1, 0)
    .find(({ action }) => action.id === alfEntry)?.allowed).toBe(true)
  const steps = [step('alf-enter', 1, alfEntry, 0), step('switch', 0, '1001_10011011_BasicAttack', 25)]
  const result = simulateTimeline(withCatalyst, steps, enemy, opening, 60)
  expect(result.warnings).toEqual([])
  expect(result.events[0].reactorBefore).toBe(37)
  expect(result.events[0].reactorAfter).toBeGreaterThan(37)
  expect(result.events[0].reactorPayment).toMatchObject({ slot: 0, before: 100, after: 0 })
  const afterEntry = getHudStateAtTick(result, 24)!
  expect(afterEntry.slotReactor[0]).toBe(0)
  expect(result.buffSpans.some(({ id }) => id === 'catalyst_21501037')).toBe(true)
  expect(afterEntry.slotReactor[1]).toBeGreaterThan(37)
  expect(getHudStateAtTick(result, 60)?.slotReactor[1]).toBe(afterEntry.slotReactor[1])
})

it('applies a delayed hit to the character who made it even after a switch', () => {
  const members = [createDefaultMemberBuild(0, '1009'), createDefaultMemberBuild(1, '1504')]
  const pump = step('pump', 0, '1009_10093011_SelfSkill', 0)
  const ult = step('mask', 1, '1504_15041005_Ultimate', 14)
  const result = simulateTimeline(members, [{ ...pump, durationTicksOverride: 20 }, ult], enemy, config, 50)
  expect(result.warnings).toEqual([])
  const before = getHudStateAtTick(result, 13, 13)!
  const after = getHudStateAtTick(result, 14, 19)!
  expect(after.activeSlot).toBe(1)
  expect(after.slotReactor[0]).toBeGreaterThan(before.slotReactor[0])
})

it('carries the foreground into repeatability checks', () => {
  const opening = { ...config, initialRotationResources: { '1001': { reactor: 100 }, '1004': { reactor: 100 } } }
  const result = replayRotation(team, [step('alf-enter', 1, alfEntry, 0)], enemy, opening, 25, { mode: 'repeatable' })
  expect(result.warnings).toEqual([])
  expect(result.rotationBalance?.resources).toContainEqual(expect.objectContaining({
    slot: 0, resource: 'reactor', start: 100, end: 0,
  }))
  expect(result.rotationBalance).toMatchObject({
    sustainable: false,
    repeatability: { rounds: 2, warnings: [{ stepId: 'alf-enter', message: expect.stringContaining('需切人') }] },
  })
})

it('keeps automatic rotation entries within each actor’s available reactor', () => {
  const [result] = searchTeamRotations(team, enemy, { ...config, initialReactorEnergy: 100 }, 8)
  expect(result.timeline.warnings).toEqual([])
  for (const event of result.timeline.events.filter(({ skillType }) => skillType === 'ChainSkill')) {
    expect(event.reactorPayment).toMatchObject({ before: 100 })
  }
})

it('requires the incoming entry at a full outgoing reactor and keeps ordinary switches legal below full', () => {
  for (const reactor of [99.99, 100]) {
    const opening = { ...config, initialReactorEnergy: reactor }
    const choices = getAllowedForegroundActionsAtTick(team, [], enemy, opening, 1, 0)
    expect(choices.find(({ action }) => action.id === alfBasic)?.allowed).toBe(reactor < 100)
    expect(choices.find(({ action }) => action.id === alfEntry)?.allowed).toBe(reactor === 100)
    const ordinary = simulateTimeline(team, [step('basic', 1, alfBasic, 0)], enemy, opening)
    if (reactor < 100) {
      expect(ordinary.warnings).toEqual([])
      expect(ordinary.events[0].damage).toBeGreaterThan(0)
    } else {
      expect(getAllowedForegroundActionsAtTick(team, [], enemy, opening, 0, 0)
        .find(({ action }) => action.id === '1001_10011011_BasicAttack')?.allowed).toBe(true)
      expect(ordinary.warnings[0].message).toContain('切人时须先发动奇袭技')
      expect(getHudStateAtTick(ordinary, 0)?.activeSlot).toBe(0)
      const chain = step('chain', 1, alfEntry, 0)
      const entered = simulateTimeline(team, [chain, step('basic', 1, alfBasic, 30)], enemy, opening)
      expect(entered.warnings).toEqual([])
      expect(entered.events[0].reactorPayment).toMatchObject({ slot: 0, before: 100, after: 0 })
    }
  }
})

it('resets each reactor to its configured opening value before the next round', () => {
  const opening = { ...config, initialReactorEnergy: 99 }
  const charged = step('charge', 0, '1001_10012102_ChargeAttack', 0)
  const rotation = [charged, step('switch', 1, alfBasic, 17), step('return', 0, '1001_10011011_BasicAttack', 36)]
  const replay = replayRotation(team, rotation, enemy, opening, 55, { mode: 'repeatable' })
  expect(replay.warnings).toEqual([])
  expect(replay.rotationBalance?.resources).toEqual(expect.arrayContaining([
    expect.objectContaining({ slot: 0, resource: 'reactor', start: 99, end: 100 }),
  ]))
  expect(replay.rotationBalance?.repeatability?.rounds).toBeGreaterThan(1)
  expect(replay.rotationBalance?.repeatability?.warnings).toEqual([])
})

it('uses the reactor at the time of the switch inside a detached attack', () => {
  const opening = { ...config, initialReactorEnergy: 99.2 }
  const charged = step('charge', 0, '1001_10012102_ChargeAttack', 0)
  const available = (tick: number, actionId: string) =>
    getAllowedForegroundActionsAtTick(team, [charged], enemy, opening, 1, tick)
      .find(({ action }) => action.id === actionId)?.allowed
  expect(available(17, alfBasic)).toBe(true)
  expect(available(19, alfBasic)).toBe(false)
  expect(available(19, alfEntry)).toBe(true)
  const replay = simulateTimeline(team, [charged, step('entry', 1, alfEntry, 19)], enemy, opening)
  expect(replay.warnings).toEqual([])
  expect(replay.events[1].reactorPayment).toMatchObject({ slot: 0, before: 100, after: 0 })
  expect(replay.events[0].directHits?.filter(({ tick }) => tick > 19)).toHaveLength(2)
  expect(replay.snapshots.at(-1)?.slotReactor[0]).toBeCloseTo(6.6668, 4)
})

it('keeps Cordelia’s estimated charge hits after Firtho enters with a masked ultimate', () => {
  const members = [createDefaultMemberBuild(0, '1011'), createDefaultMemberBuild(1, '1003')]
  const opening = { ...config, initialRotationResources: { '1011': { primary: 70, reactor: 65 } } }
  const prefix = [
    step('ride', 0, '1011_10114001_cancel_SelfSkill', 0),
    step('deflect', 0, '1011_10114011_a3_BasicAttack', 15),
    step('fourth', 0, '1011_10111041_BasicAttack', 29),
    step('charge', 0, '1011_10112011_ChargeAttack', 39),
  ]
  const q = step('mask', 1, '1003_10033001_Ultimate', 43)
  const choices = getAllowedForegroundActionsAtTick(members, prefix, enemy, opening, q.slot, q.startTick)
  expect(choices.find(({ action }) => action.id === q.actionId)?.allowed).toBe(true)
  expect(choices.find(({ action }) => action.id === '1003_10031101_ChainSkill')).toMatchObject({
    allowed: false, reason: expect.stringContaining('88.1/100'),
  })

  const soloCharge = simulateTimeline(members, prefix, enemy, opening)
  const masked = simulateTimeline(members, [...prefix, q], enemy, opening)
  expect(masked.warnings).toEqual([])
  expect(masked.timeStopIntervals).toEqual([{ stepId: q.id, startTick: 43, endTick: 73 }])
  expect(masked.events.at(-1)).toMatchObject({ startTick: 43, endTick: 43, visualEndTick: 73 })
  expect(summarizeRotation(members, masked).members[1].actions[0]).toMatchObject({ fieldSeconds: 0 })
  const hits = masked.events[3].directHits!
  expect(hits).toHaveLength(46)
  expect(hits.map(({ visualTick }) => visualTick)).toEqual(soloCharge.events[3].directHits!.map(({ visualTick }) => visualTick))
  const entry = getHudStateAtTick(masked, 43, 43)!
  expect(entry.activeSlot).toBe(1)
  expect(entry.slotReactor[0]).toBeCloseTo(88.1, 1)
  expect(getHudStateAtTick(masked, 43, 72)?.slotReactor[0]).toBe(100)

  const afterFilling = simulateTimeline(members, [...prefix, { ...q, startTick: 73 }], enemy, opening)
  expect(afterFilling.warnings[0]?.message).toContain('切人时须先发动奇袭技')
})

it('uses the opening gauge for one-off ultimates and still checks the next cast for a repeatable axis', () => {
  const member = { ...createDefaultMemberBuild(0, '1003'), motiveId: null, suitId: null, revelationId: null,
    enableTalents: false, talentLevels: {} }
  const basic = step('basic', 0, '1003_10031011_BasicAttack', 0)
  const q = step('q', 0, '1003_10033001_Ultimate', 30)
  const steps = [basic, q]
  const displayed = simulateTimeline([member], steps, enemy, config, 200)
  const read = (mode: 'single' | 'repeatable', target = enemy) =>
    analyzeRotationUltimateEfficiency([member], steps, target, config, 200, { mode }, displayed).get(0)!
  expect(read('single')).toMatchObject({ current: 1, minimum: 0 })
  const gain = ACTION_MAP.get(basic.actionId)!.ultGain + ACTION_MAP.get(q.actionId)!.ultGain
  expect(read('repeatable').minimum).toBeCloseTo(100 / gain, 2)
  expect(read('single', { ...enemy, initialFullUlt: false }).minimum)
    .toBeCloseTo(100 / ACTION_MAP.get(basic.actionId)!.ultGain, 2)
})

it.each([
  ['1001', '1001_10017001_ChainSkill', 3],
  ['1002', '1002_10027001_ChainSkill', 2],
] as const)('loads %s’s revolver during a regular chain skill', (detective, action, firstRoundTick) => {
  const members = [createDefaultMemberBuild(0, '1004'), createDefaultMemberBuild(1, detective)]
  const opening = { ...config, initialRotationResources: {
    '1004': { reactor: 100 }, [detective]: { primary: 25, secondary: 0 },
  } }
  const result = simulateTimeline(members, [step('entry', 1, action, 0)], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, firstRoundTick - 1)?.slotSecondaryResource[1]).toBe(0)
  expect(getHudStateAtTick(result, firstRoundTick)?.slotSecondaryResource[1]).toBe(1)
  expect(result.snapshots.at(-1)?.slotSecondaryResource[1]).toBe(6)
  expect(result.snapshots.at(-1)?.slotResource[1]).toBe(25)
})

it('credits Grimm’s three distinct skill refunds to the caster at cast time', () => {
  const members = [createDefaultMemberBuild(0, '1005'), createDefaultMemberBuild(1, '1004')]
  const result = simulateTimeline(members, [step('e', 0, '1005_10053002_SelfSkill', 0),
    step('follow-up', 0, '1005_10053003_SelfSkill', 20), step('q', 0, '1005_10053001_Ultimate', 40)], enemy, config)
  expect(result.warnings).toEqual([])
  for (const [tick, total] of [[0, 22], [20, 42], [40, 76]]) {
    expect(getHudStateAtTick(result, tick)?.slotReactor).toEqual([total, 0, 0, 0])
  }
})

it('adds Alf’s absolute refund to the existing skill recovery and caps the pool', () => {
  const members = [createDefaultMemberBuild(0, '1004')]
  const q = step('q', 0, '1004_10044002_Ultimate', 0)
  const result = simulateTimeline(members, [q], enemy, config)
  expect(getHudStateAtTick(result, 0)?.slotReactor[0]).toBe(40)
  const capped = simulateTimeline(members, [q], enemy, { ...config, initialReactorEnergy: 92 })
  expect(getHudStateAtTick(capped, 0)?.slotReactor[0]).toBe(100)
})

it('credits Firtho’s Second Heart at cast and adds its liquid on hit', () => {
  const members = [createDefaultMemberBuild(0, '1003')]
  const e = step('e', 0, '1003_10032011_SelfSkill', 0)
  const result = simulateTimeline(members, [e], enemy, config)
  expect(result.warnings).toEqual([])
  const hit = result.events[0].directHits![0]
  expect(getHudStateAtTick(result, 0)?.slotReactor[0]).toBeCloseTo(20.05, 4)
  expect(getHudStateAtTick(result, hit.tick - 1)?.slotReactor[0]).toBeCloseTo(20.05, 4)
  expect(getHudStateAtTick(result, hit.tick)?.slotReactor[0]).toBeCloseTo(40.1, 4)
  const blocked = simulateTimeline(members, [e], enemy,
    { ...config, initialRotationResources: { '1003': { primary: 0 } } })
  expect(blocked.warnings).toHaveLength(1)
  expect(blocked.snapshots.at(-1)?.slotReactor[0]).toBe(0)
})

it('keeps Firtho’s tap skill reactor gain on hit without the Second Heart cast affix', () => {
  const members = [createDefaultMemberBuild(0, '1003')]
  const result = simulateTimeline(members, [step('tap-e', 0, '1003_10032010_SelfSkill', 0)], enemy, config)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 0)?.slotReactor[0]).toBe(0)
  expect(result.events[0].reactorAfter).toBeCloseTo(13.5)
})

it('credits Faessy when her pressure depot reaches full, once per fill', () => {
  const members = [createDefaultMemberBuild(0, '1014')]
  const opening = { ...config, initialRotationResources: { '1014': { primary: 60, secondary: 100 } } }
  const shots = [step('aim', 0, '1014_1014400101_SelfSkill', 0), step('fill', 0, '1014_1014400101_shot_SelfSkill', 20),
    step('at-cap', 0, '1014_1014400101_shot_SelfSkill', 40)]
  const result = simulateTimeline(members, shots, enemy, opening)
  expect(result.warnings).toEqual([])
  const reactorAt = (tick: number) => getHudStateAtTick(result, tick)!.slotReactor[0]
  expect(reactorAt(20) - reactorAt(19)).toBeCloseTo(39.25, 4)
  expect(reactorAt(40)).toBe(reactorAt(39))
})

it('uses one Ashley finisher in the action list and resolves either official command on replay', () => {
  const members = [createDefaultMemberBuild(0, '1501')]
  const opener = step('open', 0, '1501_15013001_Ultimate', 0)
  const finisher = '1501_15013002_Ultimate'
  const expiry = getAshleyQuenchEndTick(0)
  expect(ACTION_MAP.has('1501_15013003_Ultimate')).toBe(false)
  expect(ACTIONS_BY_CHAR.get('1501')?.filter(({ skillType, ultCost }) => skillType === 'Ultimate' && !ultCost)
    .map(({ id }) => id)).toEqual([finisher])
  for (const tick of [50, expiry]) {
    const allowed = getAllowedForegroundActionsAtTick(members, [opener], enemy, config, 0, tick)
    expect(allowed.find(({ action }) => action.id === finisher)?.allowed).toBe(true)
    const result = simulateTimeline(members, [opener, step('finish', 0, finisher, tick)], enemy, config)
    expect(result.warnings).toEqual([])
    expect(result.events[1].selfCheckNote).toBe(tick === expiry ? '共燃于烬在淬火结束时自动触发' : undefined)
    expect(getHudStateAtTick(result, tick)?.slotReactor[0]).toBeCloseTo(36.66, 4)
  }
})

it('settles Quench damage due on the finisher tick and cancels later ticks', () => {
  const members = [createDefaultMemberBuild(0, '1501')]
  const opener = step('open', 0, '1501_15013001_Ultimate', 0)
  const firstPulse = 13
  const expiry = getAshleyQuenchEndTick(0)
  for (const [finish, count] of [[32, 2], [33, 3], [expiry, 12]]) {
    const result = simulateTimeline(members, [opener, step('finish', 0, '1501_15013002_Ultimate', finish)],
      enemy, { ...config, captureActionDetails: true }, expiry + 20)
    expect(result.warnings).toEqual([])
    const opening = result.events[0]
    expect(opening.directHits?.[0].backgroundEffect).toBeUndefined()
    expect(opening.directHits?.filter(({ backgroundEffect }) => backgroundEffect === '淬火持续燃烧').map(({ tick }) => tick))
      .toEqual(Array.from({ length: count }, (_, index) => firstPulse + index * 10))
    expect(opening.directHits?.slice(1).every(({ damage }) => damage > 0)).toBe(true)
    expect(opening.resonanceBuildup?.hits).toHaveLength(count + 1)
  }
})

it('runs the release 1.0.0.46 champagne and dart reactor triggers on their configured frames', () => {
  const argos = [createDefaultMemberBuild(0, '1007')]
  const full = simulateTimeline(argos, [step('full', 0, '1007_10074001_SelfSkill', 0)], enemy,
    { ...config, initialRotationResources: { '1007': { primary: 6 } } }, 40)
  expect(full.warnings).toEqual([])
  expect(getHudStateAtTick(full, 2)?.slotReactor[0]).toBe(0)
  expect(getHudStateAtTick(full, 3)?.slotReactor[0]).toBe(5)
  expect(full.events[0].reactorAfter).toBe(16.6)
  const low = simulateTimeline(argos, [step('low', 0, '1007_10074002_SelfSkill', 0)], enemy,
    { ...config, initialRotationResources: { '1007': { primary: 4 } } }, 20)
  expect(getHudStateAtTick(low, 0)?.slotReactor[0]).toBe(0)
  const skink = [createDefaultMemberBuild(0, '1010')]
  const dart = simulateTimeline(skink, [step('dart', 0, '1010_10102011_SelfSkill', 0)], enemy, config, 20)
  expect(dart.warnings).toEqual([])
  expect(getHudStateAtTick(dart, 1)?.slotReactor[0]).toBe(0)
  expect(getHudStateAtTick(dart, 2)?.slotReactor[0]).toBeCloseTo(6.2334, 4)
})

it('updates release 1.0.0.46 Guna, Morgane and Rosy rewards through ordinary timelines', () => {
  const guna = [createDefaultMemberBuild(0, '1016')]
  const hit = simulateTimeline(guna, [step('held', 0, '1016_10164101_SelfSkill', 0)], enemy,
    { ...config, initialRotationResources: { '1016': { primary: 300, auxiliary: 300 } } }, 50)
  expect(hit.warnings).toEqual([])
  expect(getHudStateAtTick(hit, 17)?.slotReactor[0]).toBe(0)
  expect(getHudStateAtTick(hit, 18)?.slotReactor[0]).toBeCloseTo(33.2, 4)
  expect(getHudStateAtTick(hit, 50)?.slotReactor[0]).toBeCloseTo(33.2, 4)
  const morgane = [createDefaultMemberBuild(0, '1507')]
  const cast = simulateTimeline(morgane, [step('hold', 0, '1507_15074001_SelfSkill', 0)], enemy, config, 45)
  expect(cast.warnings).toEqual([])
  expect(getHudStateAtTick(cast, 0)?.slotReactor[0]).toBe(0)
  expect(getHudStateAtTick(cast, 11)?.slotReactor[0]).toBeCloseTo(9.827, 4)
  expect(getHudStateAtTick(cast, 33)?.slotReactor[0]).toBeCloseTo(35.0005, 4)
  const rosy = [{ ...createDefaultMemberBuild(0, '1504'), constellation: 5 }]
  const aimed = simulateTimeline(rosy, [step('aim', 0, '1504_15044001_SelfSkill', 0)], enemy, config, 20)
  expect(aimed.warnings).toEqual([])
  expect(aimed.events[0].activeBuffs).toContainEqual(expect.objectContaining({ name: '死之厄', endTick: 500 }))
})
