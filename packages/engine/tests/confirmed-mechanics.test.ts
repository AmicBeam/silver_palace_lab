import { expect, it } from 'vitest'
import { ACTION_MAP, alignCoaxialSwitches, buildTimelineCardLayout, createDefaultFormulaConfig, createDefaultMemberBuild, ENEMY_MAP, getAllowedForegroundActionsAtTick, getAllowedForegroundActionsFromTimeline, getEffectiveDurationTicks, getForegroundReleaseMarkTicks, getForegroundReleaseTicks, getHudStateAtTick, getRotationInsertableActions, MORGANE_RETURN, prepareInsertionTick, simulateTimeline, SWITCH_CHARACTER_ACTION_ID } from '../src/index'

const enemy = { ...ENEMY_MAP.get('dummy_zero_def')!, initialFullUlt: true, maxStun: 100_000 }
const config = createDefaultFormulaConfig()
const action = (actionId: string, startTick: number, slot = 0, durationTicksOverride?: number) =>
  ({ id: `${actionId}-${startTick}`, slot, actionId, startTick, durationTicksOverride })

it('detonates every rose once when a subsequent fire hit reaches the group or its timer expires', () => {
  const party = [createDefaultMemberBuild(0, '1504'), createDefaultMemberBuild(1, '1501')]
  const q = action('1504_15041005_Ultimate', 0)
  const timed = simulateTimeline(party, [q], enemy, { ...config, captureActionDetails: true }, 90)
  const roseTicks = timed.events[0].directHits?.filter(({ backgroundEffect }) => backgroundEffect === '蔷薇引爆').map(({ tick }) => tick)
  expect(roseTicks).toEqual(Array(8).fill(timed.events[0].endTick + 50))
  const fire = simulateTimeline(party, [q, action('1501_15013001_Ultimate', 30, 1)], enemy, config, 90)
  expect(fire.warnings).toEqual([])
  expect(fire.events[0].directHits?.slice(1).map(({ tick }) => tick))
    .toEqual(Array(8).fill(fire.events[1].directHits![0].tick))
})

it('settles the six first-constellation skill roses in a gap before the next action', () => {
  const party = [{ ...createDefaultMemberBuild(0, '1504'), constellation: 1 }]
  const opening = { ...config, initialRotationResources: { '1504': { secondary: 10 } } }
  const result = simulateTimeline(party, [action('1504_15044002_SelfSkill', 0),
    action('1504_15041011_BasicAttack', 110)], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.slice(10).map(({ tick }) => tick)).toEqual(Array(6).fill(result.events[0].endTick + 50))
})

it('settles every firefly with the skill and ultimate that spawned it', () => {
  const party = [createDefaultMemberBuild(0, '1016')]
  const opening = { ...config, initialRotationResources: { '1016': { primary: 300 } } }
  const e = simulateTimeline(party, [action('1016_10164101_SelfSkill', 0)], enemy, opening, 60)
  const q = simulateTimeline(party, [action('1016_10163001_Ultimate', 0)], enemy, config, 60)
  expect(e.warnings).toEqual([])
  expect(q.warnings).toEqual([])
  expect(e.events[0].directHits?.slice(1).map(({ tick }) => tick)).toEqual(Array(3).fill(e.events[0].endTick))
  expect(q.events[0].directHits?.slice(1).map(({ tick }) => tick)).toEqual(Array(5).fill(q.events[0].endTick))
  const firstHitTick = e.events[0].directHits![0].tick
  expect(e.buffSpans.find(({ id }) => id === 'guna_flies')).toMatchObject({
    startTick: firstHitTick, endTick: firstHitTick + 500, summary: '敌人受到纯化伤害+10% · 50秒',
  })
  expect(q.buffSpans.some(({ id }) => id === 'guna_flies')).toBe(false)
})

it('allows a late switch from Guna’s held E as soon as its hit fills the reactor', () => {
  const party = [createDefaultMemberBuild(0, '1016'), createDefaultMemberBuild(1, '1004')]
  const opening = { ...config, initialReactorEnergy: 79, initialRotationResources: { '1016': { primary: 300 } } }
  const e = { ...action('1016_10164101_SelfSkill', 0), timeBasis: 'display' } as const
  const chainId = '1004_10042011_ChainSkill'
  const openingOnly = simulateTimeline(party, [e], enemy, opening)
  const ready = openingOnly.events[0].directHits![0].visualTick!
  expect(ready).toBe(18)
  expect(getAllowedForegroundActionsAtTick(party, [e], enemy, opening, 1, ready - 1)
    .find(({ action }) => action.id === chainId)?.allowed).toBe(false)
  expect(getAllowedForegroundActionsAtTick(party, [e], enemy, opening, 1, ready)
    .find(({ action }) => action.id === chainId)?.allowed).toBe(true)
  expect(prepareInsertionTick([e], opening, 1, ready, chainId, 0)).toBe(ready)
  const chain = { ...action(chainId, ready, 1), timeBasis: 'display' } as const
  const result = simulateTimeline(party, [e, chain], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.map(({ tick }) => tick))
    .toEqual(openingOnly.events[0].directHits?.map(({ tick }) => tick))
})

it('refreshes Guna’s second-constellation team buff without stacking on another chain attack', () => {
  const party = [createDefaultMemberBuild(0, '1003'), { ...createDefaultMemberBuild(1, '1016'), constellation: 2 }]
  const target = { ...enemy, parryReactorGain: 100 }
  const result = simulateTimeline(party, [
    action('1003_parry_success', 0), action('1016_10167001_ChainSkill', 5, 1),
    action('1003_parry_success', 105), action('1016_10167001_ChainSkill', 110, 1),
    action('1003_10031011_BasicAttack', 510), action('1003_10031011_BasicAttack', 620),
  ], target, config)
  expect(result.warnings).toEqual([])
  const buff = result.buffSpans.find(({ name }) => name === '关门弟子')
  expect(buff?.summary).toContain('+10%')
  expect(buff?.endTick).toBe(610)
  expect(result.events[4].activeBuffs.find(({ name }) => name === '关门弟子')?.summary).toContain('+10%')
  expect(result.events[5].activeBuffs.some(({ name }) => name === '关门弟子')).toBe(false)
})

it('lets Alf start the slide immediately upon the end of her heavy attack', () => {
  const party = [createDefaultMemberBuild(0, '1004')]
  const opening = { ...config, initialRotationResources: { '1004': { secondary: 6, auxiliary: 1 } } }
  const heavy = { ...action('1004_10042002_ChargeAttack', 0), timeBasis: 'display' } as const
  const end = getEffectiveDurationTicks(ACTION_MAP.get(heavy.actionId)!, config)
  const slide = { ...action('1004_10044001_flash_SelfSkill', end), timeBasis: 'display' } as const
  expect(end).toBe(23)
  expect(prepareInsertionTick([heavy], config, 0, end, slide.actionId, 0)).toBe(end)
  expect(simulateTimeline(party, [heavy, slide], enemy, opening).warnings).toEqual([])
})

it('uses the resource available for Faessy’s shot count and credits each pair when it fires', () => {
  const party = [createDefaultMemberBuild(0, '1014')]
  const opening = { ...config, initialRotationResources: { '1014': { primary: 24 } } }
  const result = simulateTimeline(party, [action('1014_1014400101_SelfSkill', 0),
    action('1014_1014400101_burst_SelfSkill', 20)], enemy, opening, 40)
  expect(result.warnings).toEqual([])
  expect(result.events[1].directHits?.map(({ tick }) => tick)).toEqual([23, 23, 24, 24])
  expect(getHudStateAtTick(result, 23)?.slotResource[0]).toBe(12)
  expect(getHudStateAtTick(result, 24)?.slotSecondaryResource[0]).toBe(24)
})

it('allows Susan’s delivery from A4 without spending the ordinary delivery resource', () => {
  const party = [createDefaultMemberBuild(0, '1013')]
  const opening = { ...config, initialRotationResources: { '1013': { primary: 0 } } }
  const combo = [action('1013_10131011_BasicAttack', 0), action('1013_10131021_BasicAttack', 12),
    action('1013_10131031_BasicAttack', 24), action('1013_10131041_BasicAttack', 36)]
  const result = simulateTimeline(party, [...combo, action('1013_10133003_SelfSkill', 48)], enemy, opening, 60)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 48)?.slotResource[0]).toBeCloseTo(4.8, 4)
  expect(getHudStateAtTick(result, 60)?.slotSecondaryResource[0]).toBe(1)
  const withoutA4 = simulateTimeline(party, [action('1013_10133003_SelfSkill', 0)], enemy, opening)
  expect(withoutA4.events[0].weaponResourceBlocked).toBe(true)
})

it('stops Cynthia’s rolling damage and sugar when A5 follows an early release', () => {
  const party = [createDefaultMemberBuild(0, '1505')]
  const opening = { ...config, initialRotationResources: { '1505': { primary: 0 } } }
  const a3 = action('1505_15051031_BasicAttack', 0)
  const rollStart = 7
  const roll = action('1505_15051041_BasicAttack', rollStart)
  const result = simulateTimeline(party, [a3, { ...roll, durationTicksOverride: 8 },
    action('1505_15051051_BasicAttack', rollStart + 8)], enemy, opening, 25)
  expect(result.warnings).toEqual([])
  expect(result.events[1].directHits?.map(({ tick }) => tick - rollStart)).toEqual([6, 7, 8])
  const full = simulateTimeline(party, [a3, roll, action('1505_15051051_BasicAttack', rollStart + 25)], enemy, opening, 45)
  expect(full.warnings).toEqual([])
  expect(full.events[1].directHits?.map(({ tick }) => tick - rollStart)).toEqual(Array.from({ length: 18 }, (_, i) => i + 6))
  // The first 37 frames are startup. Rolling adds 22.5 sugar per second to the passive 2.5.
  expect(getHudStateAtTick(result, rollStart + 6)?.slotResource[0]).toBeCloseTo(3.25, 8)
  expect(getHudStateAtTick(result, rollStart + 7)?.slotResource[0]).toBeCloseTo(5.375, 8)
  expect(getHudStateAtTick(result, rollStart + 8)?.slotResource[0]).toBeCloseTo(7.875, 8)
  expect(getHudStateAtTick(result, rollStart + 9)?.slotResource[0]).toBeCloseTo(8.125, 8)
  expect(getHudStateAtTick(full, rollStart + 25)?.slotResource[0]).toBeCloseTo(50.375, 8)

  const team = [...party, createDefaultMemberBuild(1, '1001')]
  const switched = simulateTimeline(team, [a3, roll, action('1001_10011011_BasicAttack', rollStart + 2, 1)], enemy, opening, rollStart + 25)
  expect(switched.warnings).toEqual([])
  expect(getHudStateAtTick(switched, rollStart + 25)?.slotResource[0]).toBeCloseTo(50.375, 8)

  const masked = simulateTimeline(team, [a3, roll, action('1001_10013001_Ultimate', rollStart + 2, 1)]
    .map((step) => ({ ...step, timeBasis: 'display' })), enemy, opening)
  expect(masked.warnings).toEqual([])
  expect(masked.events[1].durationTicks).toBeLessThan(25)
  expect(getHudStateAtTick(masked, masked.totalTicks)?.slotResource[0]).toBeCloseTo(42.375 + masked.totalSeconds * 2.5, 8)
})

it('routes Lorin’s ordinary sway to each corresponding attack and applies the third constellation', () => {
  const party = [{ ...createDefaultMemberBuild(0, '1006'), constellation: 3 }]
  const result = simulateTimeline(party, [action('1006_10061011_BasicAttack', 0), action('1006_10066003_BasicAttack', 10),
    action('1006_10061031_BasicAttack', 14), action('1006_10066004_BasicAttack', 25), action('1006_10061051_BasicAttack', 29)],
  enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events[2].activeBuffs?.some(({ id }) => id === 'constellation_1006_3_100607_0')).toBe(true)
  expect(result.events[4].activeBuffs?.some(({ id }) => id === 'constellation_1006_3_100607_0')).toBe(true)
})

it('hands off Morgane’s thought channel and lets all hits finish off field', () => {
  const party = [createDefaultMemberBuild(0, '1507'), createDefaultMemberBuild(1, '1501')]
  const opening = { ...config, initialRotationResources: { '1507': { primary: 150, secondary: 10 } } }
  const channel = { ...action('1507_15074001_SelfSkill', 0), timeBasis: 'display' } as const
  const ally = { ...action('1501_15011011_BasicAttack', 5, 1), timeBasis: 'display' } as const
  expect(prepareInsertionTick([channel], opening, 1, 4, ally.actionId, 0)).toBe(5)
  const overlapped = simulateTimeline(party, [channel, ally], enemy, opening)
  expect(overlapped.warnings).toEqual([])
  expect(overlapped.events[0].directHits).toHaveLength(16)
  const recast = { ...channel, id: 'recast', actionId: '1507_15074001_thought130_SelfSkill', startTick: 5 }
  const duplicate = simulateTimeline(party, [channel, recast], enemy, opening)
  expect(duplicate.warnings).toEqual([expect.objectContaining({ stepId: recast.id,
    message: expect.stringContaining('该动作仍在结算') })])
  expect(duplicate.events[1].damage).toBe(0)
})

it('keeps Morgane’s thought hits on the action clock through a teammate’s mask', () => {
  const party = [createDefaultMemberBuild(0, '1507'), createDefaultMemberBuild(1, '1003')]
  const opening = { ...config, initialRotationResources: { '1507': { primary: 150 } } }
  const channel = { ...action('1507_15074001_SelfSkill', 0), timeBasis: 'display' } as const
  const pause = { ...action('1003_10033001_Ultimate', 19, 1), timeBasis: 'display' } as const
  const pain = '1507_15071071_pain_ChargeAttack'
  const start = prepareInsertionTick([channel, pause], opening, 0, 28, pain, 0)
  expect(start).toBe(33)

  const burst = { ...action(pain, start), timeBasis: 'display' } as const
  const result = simulateTimeline(party, [channel, pause, burst], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.timeStopIntervals).toEqual([{ stepId: pause.id, startTick: 19, endTick: 22 }])
  const layout = buildTimelineCardLayout(result.events, opening, result.timeStopIntervals)
  expect(layout.cards.get(pause.id)).toEqual({ start: 19, width: 5 })
  expect(layout.cards.get(channel.id)).toEqual({ start: 0, width: 35 })
  expect(layout.cards.get(burst.id)?.start).toBe(35)
  expect(layout.fromCanvas(35)).toBe(start)
  expect(result.events[2].startTick).toBe(30)
  const hits = result.events[0].directHits!
  expect(hits.map(({ visualTick }) => visualTick)).toEqual(Array.from({ length: 16 }, (_, index) => 3 + 2 * index))
  expect(hits.slice(8, 11).map(({ tick }) => tick)).toEqual([19, 19, 20])
})

it.each([
  ['1507_15071071_ChargeAttack', 0, 3],
  ['1507_15071071_pain_ChargeAttack', 10, 13],
])('hands off %s at the release mark and keeps its hits', (id, pain, hitCount) => {
  const party = [createDefaultMemberBuild(0, '1507'), createDefaultMemberBuild(1, '1501')]
  const opening = { ...config, initialRotationResources: { '1507': { secondary: pain } } }
  const charge = { ...action(id, 0), timeBasis: 'display' } as const
  const ally = { ...action('1501_15011011_BasicAttack', 2, 1), timeBasis: 'display' } as const
  const alone = simulateTimeline(party, [charge], enemy, opening)
  expect(getForegroundReleaseMarkTicks(ACTION_MAP.get(id)!, alone.events[0].durationTicks)).toBe(2)
  expect(prepareInsertionTick([charge], opening, 1, 1, ally.actionId, 0)).toBe(2)
  const early = simulateTimeline(party, [charge, { ...ally, startTick: 1 }], enemy, opening)
  expect(early.events[1].warnings.join(' ')).toContain('合轴窗口')
  const overlapped = simulateTimeline(party, [charge, ally], enemy, opening)
  expect(overlapped.warnings).toEqual([])
  expect(overlapped.events[0].directHits).toHaveLength(hitCount)
  expect(overlapped.events[0].directHits).toEqual(alone.events[0].directHits)
  expect(overlapped.buffSpans.filter(({ sourceSlot }) => sourceSlot === charge.slot)).toEqual(alone.buffSpans)
})

it('extends Cynthia’s constellation ultimate and sweet debuff through the eighth second', () => {
  const cynthia = createDefaultMemberBuild(0, '1505')
  const q = action('1505_15053001_Ultimate', 0)
  const result = simulateTimeline([{ ...cynthia, constellation: 2 }], [q], enemy, config, 90)
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80])
  expect(result.buffSpans.filter(({ id }) => id === 'cynthia_sweetness').at(-1)?.endTick).toBe(480)
})

it('keeps Cynthia in the leap branch after handing off to a teammate', () => {
  const party = [createDefaultMemberBuild(0, '1505'), createDefaultMemberBuild(1, '1501')]
  const leap = { ...action('1505_15052010_SelfSkill', 0), timeBasis: 'display' } as const
  const ally = { ...action('1501_15011011_BasicAttack', 2, 1), timeBasis: 'display' } as const
  const prefix = simulateTimeline(party, [leap, ally], enemy, config, 40)
  expect(prefix.warnings).toEqual([])
  expect(prefix.events[0]).toMatchObject({ durationTicks: 34, visualEndTick: 34 })
  expect(prefix.events[0].directHits?.map(({ tick }) => tick)).toEqual([10])
  const groundLeapAt = (tick: number) => getAllowedForegroundActionsFromTimeline(party, prefix, enemy, config, 0, tick)
    .find(({ action: item }) => item.id === leap.actionId)
  expect(groundLeapAt(12)).toMatchObject({ allowed: false, reason: expect.stringContaining('仍在跃击中') })
  expect(groundLeapAt(34)?.allowed).toBe(true)
  const replay = simulateTimeline(party, [leap, ally, { ...leap, id: 'duplicate-leap', startTick: 12 }], enemy, config)
  expect(replay.warnings).toEqual([expect.objectContaining({ stepId: 'duplicate-leap', message: expect.stringContaining('仍在跃击中') })])
  const highlight = { ...leap, id: 'highlight', actionId: '1505_15052010_highlight_SelfSkill', startTick: 16 }
  const choices = getAllowedForegroundActionsFromTimeline(party, prefix, enemy, config, 0, 16, 16)
  expect(choices.find(({ action: item }) => item.id === highlight.actionId)).toMatchObject({
    allowed: false, reason: '跃击切人后不能续接，须等自然落地',
  })
  expect(simulateTimeline(party, [leap, ally, highlight], enemy, config).events.at(-1)).toMatchObject({
    damage: 0, warnings: ['跃击切人后不能续接，须等自然落地'],
  })

  const continuation = { ...leap, actionId: '1505_15052010_continue_SelfSkill' }
  expect(simulateTimeline(party, [continuation, highlight], enemy, config).warnings).toEqual([])
  expect(simulateTimeline(party, [continuation, { ...ally, startTick: 16 }], enemy, config).events.at(-1)).toMatchObject({
    damage: 0, warnings: ['跃击续接须保持前台，接完后才可切人'],
  })
})

it('switches away after Morgane’s ultimate and detonates on the first return', () => {
  const party = [createDefaultMemberBuild(0, '1507'), createDefaultMemberBuild(1, '1001')]
  const q = action('1507_15073001_Ultimate', 0)
  const basic = action('1507_15071011_BasicAttack', 60)
  const opening = { ...config, captureActionDetails: true }
  expect(getAllowedForegroundActionsAtTick(party, [q], enemy, opening, 0, 60)
    .filter(({ allowed }) => allowed).map(({ action }) => action.id)).toEqual([MORGANE_RETURN])
  for (const cast of [basic, action(SWITCH_CHARACTER_ACTION_ID, 60)]) {
    expect(simulateTimeline(party, [q, cast], enemy, opening).events.at(-1)?.warnings[0]).toContain('须先发动「切回引爆」')
  }
  expect(getAllowedForegroundActionsAtTick(party, [q], enemy, opening, 0, 250)
    .find(({ action }) => action.id === basic.actionId)?.allowed).toBe(true)
  const result = simulateTimeline(party, [q, action(MORGANE_RETURN, 60)], enemy, opening, 180)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, result.events[0].endTick)?.activeSlot).toBe(1)
  expect(result.events[0].directHits?.[0].backgroundEffect).toBeUndefined()
  expect(result.events[0].directHits?.slice(1, -1).map(({ backgroundEffect }) => backgroundEffect)).toEqual(Array(11).fill('巨花持续攻击'))
  expect(result.events[0].directHits?.at(-1)).toMatchObject({ tick: 60, backgroundEffect: '巨花引爆' })
  expect(result.events[0].directHits).toHaveLength(13)
  expect(result.buffSpans.find(({ name }) => name === '直面真实')).toMatchObject({ startTick: 60, endTick: 560 })
})

it('replays Alf’s automatic entry and Morgane’s return without extra casts or switch cooldown', () => {
  const party = ['1507', '1004', '1011'].map((id, slot) => createDefaultMemberBuild(slot, id))
  const opening = { ...config, captureActionDetails: true, initialRotationResources: {
    '1507': { reactor: 100 }, '1004': { primary: 0 },
  } }
  const q = { ...action('1507_15073001_Ultimate', 0), timeBasis: 'display' as const }
  const entry = { ...q, id: 'automatic-entry', slot: 1, actionId: '1004_10042011_morgane_ChainSkill' }
  const cordelia = { ...q, id: 'cordelia-e', startTick: 2, slot: 2, actionId: '1011_10114001_SelfSkill' }
  const returnAction = { ...q, id: 'return', actionId: '1507_15073001_return_AssistantAttack', startTick: 7 }
  expect(getAllowedForegroundActionsAtTick(party, [q], enemy, opening, 1, 0)
    .find(({ action }) => action.id === entry.actionId)?.allowed).toBe(true)
  expect(getAllowedForegroundActionsAtTick(party, [q, entry, cordelia], enemy, opening, 0, 7)
    .find(({ action }) => action.id === returnAction.actionId)?.allowed).toBe(true)
  expect(alignCoaxialSwitches([q, entry, cordelia, returnAction], opening, 0).delay).toBe(0)
  const result = simulateTimeline(party, [q, entry, cordelia, returnAction], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[1]).toMatchObject({ startTick: 0, reactorPayment: { slot: 0, before: 100, after: 0 } })
  expect(getHudStateAtTick(result, 0, 0)?.switchReadyTick).toBe(0)
  expect(result.events[2].startTick).toBe(2)
  expect(getHudStateAtTick(result, 8)?.slotResource[1]).toBe(6)
  expect(result.events[3]).toMatchObject({ durationTicks: 21, damage: 0 })
  expect(result.events[0].directHits?.filter(({ backgroundEffect }) => backgroundEffect === '巨花引爆'))
    .toEqual([expect.objectContaining({ tick: 7 })])
  expect(simulateTimeline(party, [entry], enemy, opening).warnings[0]?.message).toContain('摩戈绝技结束')
  expect(simulateTimeline(party, [returnAction], enemy, opening).warnings[0]?.message).toContain('巨花存在')
})

it('grants Morgane’s talent and first-constellation stats after a successful Pain detonation', () => {
  const member = { ...createDefaultMemberBuild(0, '1507'), level: 60, constellation: 1, enableTalents: true }
  const team = [member, createDefaultMemberBuild(1, '1001')]
  const opening = { ...config, captureActionDetails: true, initialRotationResources: { '1507': { secondary: 10 } } }
  const charge = action('1507_15071071_pain_ChargeAttack', 0)
  const allyHit = action('1001_10011011_BasicAttack', 35, 1)
  const result = simulateTimeline(team, [charge, allyHit], enemy, opening)
  const baseline = simulateTimeline(team, [allyHit], enemy, opening)
  const startTick = result.events[0].directHits![0].tick
  expect(result.warnings).toEqual([])
  expect(result.buffSpans.filter(({ id }) => id.startsWith('morgane_pain'))).toEqual([
    expect.objectContaining({ id: 'morgane_pain_resonance', targetSlot: 'team', startTick, endTick: startTick + 500 }),
    expect.objectContaining({ id: 'morgane_pain_amp_mult', targetSlot: 'team', startTick, endTick: startTick + 500 }),
  ])
  const stats = result.events[1].directHits![0].calculation!.stats
  const baseStats = baseline.events[0].directHits![0].calculation!.stats
  expect(stats.ampRate - baseStats.ampRate).toBeCloseTo(0.18)
  expect(stats.ampMult - baseStats.ampMult).toBeCloseTo(0.36)
  const blocked = simulateTimeline(team, [charge], enemy,
    { ...opening, initialRotationResources: { '1507': { secondary: 9 } } })
  expect(blocked.events[0].weaponResourceBlocked).toBe(true)
  expect(blocked.buffSpans.some(({ id }) => id.startsWith('morgane_pain'))).toBe(false)
})

it('charges riding stamina by tick and doubles Cordelia’s spin recovery from the contact', () => {
  const party = [createDefaultMemberBuild(0, '1011')]
  const opening = { ...config, initialRotationResources: { '1011': { primary: 0 } } }
  const result = simulateTimeline(party, [action('1011_10114001_SelfSkill', 0, 0, 16)], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([3, 16])
  expect(getHudStateAtTick(result, 3)?.slotResource[0]).toBe(3)
  expect(getHudStateAtTick(result, 6)?.slotResource[0]).toBe(9)
  expect(getHudStateAtTick(result, 16)?.slotResource[0]).toBe(19)
  expect(getHudStateAtTick(result, 6)?.teamStamina).toBe(getHudStateAtTick(result, 0)!.teamStamina - 24)
})

it('stops Cordelia’s ride stamina drain on handoff and delays her return until the ride finishes', () => {
  const party = [createDefaultMemberBuild(0, '1011'), createDefaultMemberBuild(1, '1501')]
  const ride = { ...action('1011_10114001_SelfSkill', 0, 0, 24), timeBasis: 'display' } as const
  const handoff = { ...action('1501_15011011_BasicAttack', 2, 1), timeBasis: 'display' } as const
  const returning = { ...action('1011_10111011_BasicAttack', 7), timeBasis: 'display' } as const
  const early = simulateTimeline(party, [ride, { ...handoff, startTick: 1 }], enemy, config)
  expect(early.events[1].warnings.join(' ')).toContain('合轴窗口')
  const solo = simulateTimeline(party, [ride], enemy, config)
  const aligned = alignCoaxialSwitches([ride, handoff, returning], config)
  expect(aligned.steps[2].startTick).toBe(24)
  const switched = simulateTimeline(party, aligned.steps, enemy, config)
  expect(switched.warnings).toEqual([])
  expect(getHudStateAtTick(switched, 2)?.teamStamina).toBe(92)
  expect(getHudStateAtTick(switched, 8)?.teamStamina).toBeGreaterThan(92)
  expect(getHudStateAtTick(solo, 8)?.teamStamina).toBe(68)
  expect(switched.events[0].directHits?.map(({ tick }) => tick)).toEqual([3, 24])
})

it('lets Alf leave between the slide hit and aiming without firing the shotgun', () => {
  const party = [createDefaultMemberBuild(0, '1004'), createDefaultMemberBuild(1, '1501')]
  const opening = { ...config, initialRotationResources: { '1004': { primary: 6, secondary: 0 } } }
  const slide = { ...action('1004_10044001_switch_SelfSkill', 0), timeBasis: 'display' } as const
  const fullSlide = { ...slide, actionId: '1004_10044001_SelfSkill' }
  const ally = { ...action('1501_15011011_BasicAttack', 3, 1), timeBasis: 'display' } as const
  expect(prepareInsertionTick([fullSlide], opening, ally.slot, 3, ally.actionId)).toBe(3)
  expect(getAllowedForegroundActionsAtTick(party, [fullSlide], enemy, opening, ally.slot, 3)
    .find(({ action }) => action.id === ally.actionId)).toMatchObject({ allowed: true })
  const result = simulateTimeline(party, [fullSlide, ally], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events[0].actionId).toBe(slide.actionId)
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([3])
  expect(result.events[0].damage).toBeGreaterThan(0)
  const hud = getHudStateAtTick(result, 3)!
  expect([hud.activeSlot, hud.slotResource[0], hud.slotSecondaryResource[0], hud.slotAuxiliaryResource[0], hud.teamStamina])
    .toEqual([1, 6, 0, 0, 100])
  const late = simulateTimeline(party, [slide, { ...ally, startTick: 5 }], enemy, opening)
  expect(late.events[1].warnings).toContain('已错过滑铲后的开镜前切人窗口')
  const normal = simulateTimeline(party, [fullSlide], enemy, opening)
  expect(normal.events[0].directHits).toHaveLength(8)
})

it('replays Cordelia’s fast ride finish, A3 deflect, and A4 with the recorded timing', () => {
  const party = [createDefaultMemberBuild(0, '1011')]
  const opening = { ...config, initialRotationResources: { '1011': { primary: 0 } } }
  const cancel = { ...action('1011_10114001_cancel_SelfSkill', 0), timeBasis: 'display' } as const
  const deflect = { ...action('1011_10114011_a3_BasicAttack', 15), timeBasis: 'display' } as const
  const fourth = { ...action('1011_10111041_BasicAttack', 29), timeBasis: 'display' } as const
  const prefix = simulateTimeline(party, [cancel], enemy, opening)
  expect(getAllowedForegroundActionsFromTimeline(party, prefix, enemy, opening, 0, 15, 15)
    .find(({ action }) => action.id === deflect.actionId)).toMatchObject({ allowed: true, isComboFollowUp: true })
  const result = simulateTimeline(party, [cancel, deflect, fourth], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(result.events.map(({ startTick, durationTicks }) => [startTick, durationTicks]).slice(0, 2))
    .toEqual([[0, 15], [15, 14]])
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([6, 7, 7, 8, 8, 10])
  expect(result.events[1].directHits?.map(({ tick }) => tick)).toEqual([22])
  expect(getHudStateAtTick(result, 10)?.slotResource[0]).toBe(11)
  expect(getHudStateAtTick(result, 22)?.slotResource[0]).toBe(51)
  expect(result.events[2].damage).toBeGreaterThan(0)
})

it('offers Rex’s double-baton follow-ups and settles their hits and rage', () => {
  const team = [createDefaultMemberBuild(0, '1503')]
  const twin = '1503_15034011_SelfSkill'
  const firstSpin = '1503_15034012_BasicAttack'
  const secondSpin = '1503_15034013_BasicAttack'
  const heavy = '1503_15032002_ChargeAttack'
  const staff = '1503_15034021_SelfSkill'
  const a3 = '1503_15031031_BasicAttack'
  const after = (steps: ReturnType<typeof action>[], tick: number) =>
    getAllowedForegroundActionsAtTick(team, steps, enemy, config, 0, tick)
      .filter(({ allowed, isComboFollowUp }) => allowed && isComboFollowUp)
      .map(({ action }) => action.id)
  const fromTwin = [action(twin, 0)]
  const fromSpin1 = [...fromTwin, action(firstSpin, 12)]
  const fromSpin2 = [...fromSpin1, action(secondSpin, 23)]
  const fromHeavy = [...fromSpin2, action(heavy, 35)]

  expect(after(fromTwin, 11)).not.toContain(firstSpin)
  expect(after(fromTwin, 12)).toEqual(expect.arrayContaining([firstSpin, heavy, staff]))
  expect(after(fromTwin, 12)).not.toContain(secondSpin)
  expect(after(fromSpin1, 23)).toEqual(expect.arrayContaining([secondSpin, heavy, staff]))
  expect(after(fromSpin2, 35)).toEqual(expect.arrayContaining([heavy, staff, a3]))
  expect(after(fromHeavy, 57)).toContain(a3)

  const result = simulateTimeline(team, fromHeavy, enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events.slice(1).map(({ directHits }) => directHits?.length)).toEqual([3, 1, 4])
  expect(result.snapshots.at(-1)?.slotResource[0]).toBeCloseTo(100 + result.totalSeconds)
  expect(result.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(20)
})

it.each([[0, 1.6], [1, 120]])('credits Rex’s Chain to electric energy at constellation %i', (constellation, rage) => {
  const team = [createDefaultMemberBuild(0, '1001'), { ...createDefaultMemberBuild(1, '1503'), constellation }]
  const opening = { ...config, initialRotationResources: { '1001': { reactor: 100 }, '1503': { primary: 0, secondary: 0 } } }
  const result = simulateTimeline(team, [action('1503_15032101_ChainSkill', 0, 1)], enemy, opening)
  expect(result.warnings).toEqual([])
  expect(getHudStateAtTick(result, 15)?.slotSecondaryResource[1]).toBe(0)
  expect(getHudStateAtTick(result, 16)?.slotSecondaryResource[1]).toBe(20)
  expect(getHudStateAtTick(result, 16)?.slotResource[1]).toBeCloseTo(rage)
})

it('credits Grimm’s automatic camera hit to him when another teammate enters with Chain', () => {
  const team = [createDefaultMemberBuild(0, '1001'), { ...createDefaultMemberBuild(1, '1005'), constellation: 2 },
    createDefaultMemberBuild(2, '1006')]
  const setup = { ...config, initialRotationResources: { '1001': { reactor: 100 }, '1005': { secondary: 1 } } }
  const result = simulateTimeline(team, [action('1006_10069011_ChainSkill', 0, 2)], enemy, setup, 30)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.filter(({ sourceSlot }) => sourceSlot === 1)).toHaveLength(1)
  expect(result.slotDamage[1]).toBeGreaterThan(0)
  expect(result.snapshots.at(-1)?.slotSecondaryResource[1]).toBe(0)
  expect(result.buffSpans).toContainEqual(expect.objectContaining({ targetSlot: 2, summary: '电激伤害+15% · 20秒' }))
})

it('settles Faessy’s first constellation heal ten times without an incoming attack', () => {
  const team = [{ ...createDefaultMemberBuild(0, '1014'), constellation: 1 }]
  const setup = { ...config, captureActionDetails: true, initialRotationResources: { '1014': { secondary: 120 } } }
  const result = simulateTimeline(team, [action('1014_1014400201_release_SelfSkill', 0),
    action('1014_1014101101_BasicAttack', 120)], enemy, setup, 130)
  expect(result.warnings).toEqual([])
  const heals = result.events[0].healthChanges!
  expect(heals).toHaveLength(10)
  expect(heals.at(-1)!.tick - heals[0].tick).toBe(90)
  expect(heals[0].overheal).toBeGreaterThan(35)
  expect(result.snapshots.findIndex(({ tick }) => tick === heals.at(-1)!.tick))
    .toBeLessThan(result.snapshots.findIndex(({ tick }) => tick === result.events[1].startTick))
})

it('uses Tinsley’s heavy round after all three steel volleys while staying in gun mode', () => {
  const team = [{ ...createDefaultMemberBuild(0, '1509'), constellation: 5 }]
  const setup = { ...config, initialRotationResources: { '1509': { primary: 3 } } }
  const aim = action('1509_15094001_SelfSkill', 0)
  const heavy = action('1509_15094001_heavy_SelfSkill', 45)
  const premature = simulateTimeline(team, [aim, heavy], enemy, setup)
  expect(premature.warnings[0]?.message).toContain('需三发钢弹降至 0')

  const shots = [8, 20, 32].map((tick) => action('1509_15094001_shot_SelfSkill', tick))
  const result = simulateTimeline(team, [aim, ...shots, heavy], enemy, setup)
  expect(result.warnings).toEqual([])
  expect(result.snapshots.at(-1)?.slotReserveResource[0]).toBe(0)
  expect(result.snapshots.at(-1)?.slotResource[0]).toBe(0)
  expect(result.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(12)
})

it.each([
  ['1004', '1004_10044001_SelfSkill', '1004_10042001_SelfSkill', 8, 4, 3, [1, 1, 1, 1, 1, 1, 1]],
  ['1509', '1509_15094001_SelfSkill', '1509_15094001_shot_SelfSkill', 8, 12, 2, [0, 3, 7]],
] as const)('runs each aimed shot for %s only on input and locks switching until it can finish',
  (characterId, aimId, shotId, firstTick, interval, primary, hitOffsets) => {
    const team = [createDefaultMemberBuild(0, characterId), createDefaultMemberBuild(1, '1501')]
    const setup = { ...config, initialRotationResources: { [characterId]: { primary } } }
    const aim = { ...action(aimId, 0), timeBasis: 'display' } as const
    const shot = { ...action(shotId, firstTick), timeBasis: 'display' } as const
    const nextShot = { ...action(shotId, firstTick + interval), timeBasis: 'display' } as const
    const ally = { ...action('1501_15011011_BasicAttack', firstTick + interval, 1), timeBasis: 'display' } as const
    expect(prepareInsertionTick([aim, shot], setup, 1, firstTick + 1, ally.actionId, 0)).toBe(ally.startTick)
    const uninterrupted = simulateTimeline(team, [aim, shot, nextShot], enemy, setup)
    expect(uninterrupted.warnings).toEqual([])
    expect(uninterrupted.events[1].directHits?.map(({ tick }) => tick - uninterrupted.events[1].startTick)).toEqual(hitOffsets)
    expect(uninterrupted.events[2].damage).toBeGreaterThan(0)

    const switched = simulateTimeline(team, [aim, shot, ally], enemy, setup, 70)
    expect(switched.warnings).toEqual([])
    expect(switched.events.filter(({ actionId }) => actionId === shotId)).toHaveLength(1)
    expect(switched.snapshots.at(-1)?.slotAuxiliaryResource[0]).toBe(0)
  })

it.each([
  ['1011_10111021_BasicAttack', 15, [3, 6, 7], [867, 869, 868]],
  ['1014_1014101104_BasicAttack', 24, [4, 5, 6, 12, 16], [1056, 1056, 1056, 1058, 1058]],
  ['1507_15071051_BasicAttack', 23, [1, 5, 14], [1542, 1543, 1544]],
] as const)('keeps the released normal attack duration and every authored hit for %s', (id, duration, ticks, damageIds) => {
  const definition = ACTION_MAP.get(id)!
  expect(getEffectiveDurationTicks(definition, config)).toBe(duration)
  expect(definition.directHitTimings?.map(({ tick }) => tick)).toEqual(ticks)
  expect(definition.directHitTimings?.map(({ damageId }) => damageId)).toEqual(damageIds)
  expect(definition.hitTimingEstimated).toBe(false)
})

it.each([
  ['1011_10112001_ChainSkill', 28, 2, [9, 13, 22], [882, 882, 883], '1011_10114001_SelfSkill'],
  ['1014_1014700103_ChainSkill', 26, 2, [2, 5, 20], [1035, 1036, 1037], '1014_1014101101_BasicAttack'],
  [
    '1507_15072012_ChainSkill', 30, 2, [4, 14, 15, 16, 17, 18, 19, 20, 21, 22],
    [1516, ...Array<number>(8).fill(1517), 1518], '1507_15071011_BasicAttack',
  ],
  ['1010_10102033_ChainSkill', 22, 22, [8, 14, 16], [1914, 5004, 5005], '1010_10101011_BasicAttack'],
] as const)('uses the earliest continuation and release hit frames for %s', (id, duration, release, hitOffsets, damageIds, followUp) => {
  const definition = ACTION_MAP.get(id)!
  const party = ['1001', definition.characterId, '1011'].map((character, slot) => createDefaultMemberBuild(slot, character))
  const setup = { ...config, initialReactorEnergy: 100 }
  const chain = { ...action(id, 0, 1), timeBasis: 'display' } as const
  const ally = { ...action('1011_10111011_BasicAttack', Math.max(release, 5), 2), timeBasis: 'display' } as const

  expect(getEffectiveDurationTicks(definition, config)).toBe(duration)
  expect(getForegroundReleaseTicks(definition, duration)).toBe(release)
  expect(definition.directHitTimings?.map(({ damageId }) => damageId)).toEqual(damageIds)
  expect(ACTION_MAP.has(followUp)).toBe(true)
  expect(prepareInsertionTick([chain], setup, 1, duration - 1, followUp, 0)).toBe(duration)

  const result = simulateTimeline(party, [chain, ally], enemy, setup)
  expect(result.warnings).toEqual([])
  expect(result.events[0]).toMatchObject({ durationTicks: duration })
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual(hitOffsets)
})

it.each([
  ['1013_10132101_ChainSkill', [6, 10, 14, 18], '1013_10131011_BasicAttack', 24],
  ['1509_15097001_ChainSkill', [5, 21], '1509_15091031_ChargeAttack', 27],
] as const)('settles every hit of the 2.4-second tactical %s after switching away', (id, hitOffsets, followUp, ready) => {
  const definition = ACTION_MAP.get(id)!
  const party = ['1001', definition.characterId, '1011'].map((character, slot) => createDefaultMemberBuild(slot, character))
  const setup = { ...config, initialReactorEnergy: 100 }
  const chain = { ...action(id, 0, 1), timeBasis: 'display' } as const
  const ally = { ...action('1011_10111011_BasicAttack', 5, 2), timeBasis: 'display' } as const
  expect(getEffectiveDurationTicks(definition, config)).toBe(24)
  expect(getForegroundReleaseTicks(definition, 24)).toBe(2)
  const result = simulateTimeline(party, [chain, ally], enemy, setup)
  expect(result.warnings).toEqual([])
  expect(result.events[0]).toMatchObject({ durationTicks: 24 })
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual(hitOffsets)
  expect(prepareInsertionTick([chain], setup, 1, 23, followUp, 0)).toBe(ready)
})

it('uses the reviewed release windows for held and automatic actions', () => {
  const starts = [
    ['1004_10041041_SelfSkill', 2],
    ['1004_10042002_ChargeAttack', 16], ['1004_10042004_ChargeAttack', 9],
    ['1005_10054001_standard_ChargeAttack', 5], ['1005_10054001_perfect_ChargeAttack', 17],
    ['1010_10102001_ChargeAttack', 9], ['1010_10102014_SelfSkill', 7],
    ['1013_10133001_SelfSkill', 4], ['1013_10132001_ChargeAttack', 4],
    ['1509_15091011_ChargeAttack', 10], ['1509_15091021_ChargeAttack', 13],
    ['1509_15091031_ChargeAttack', 12], ['1509_15094001_heavy_SelfSkill', 2],
    ['1509_15091013_BasicAttack', 2], ['1509_15091022_BasicAttack', 2], ['1509_15091032_BasicAttack', 2],
    ['1509_15091101_BasicAttack', 2], ['1509_15091201_BasicAttack', 2], ['1509_15096301_BasicAttack', 2],
    ['1509_15094011_SelfSkill', 2], ['1509_15094021_SelfSkill', 2], ['1509_15094031_SelfSkill', 2],
    ['1509_15097001_ChainSkill', 2],
  ] as const
  for (const [id, release] of starts) {
    const def = ACTION_MAP.get(id)!
    const duration = getEffectiveDurationTicks(def, config)
    expect(getForegroundReleaseTicks(def, duration, release - 1), id).toBe(release)
    expect(getForegroundReleaseMarkTicks(def, duration), id).toBe(release === 2 ? undefined : release)
  }

  const afterAction = [
    '1004_10044001_SelfSkill', '1004_10044001_flash_SelfSkill', '1004_10042003_SelfSkill',
    '1004_10042001_SelfSkill', '1505_15052010_continue_SelfSkill',
    '1505_15052010_highlight_continue_SelfSkill', '1014_1014400101_burst_SelfSkill',
    '1509_15094001_SelfSkill', '1509_15094001_shot_SelfSkill',
  ]
  for (const id of afterAction) {
    const def = ACTION_MAP.get(id)!
    const duration = getEffectiveDurationTicks(def, config)
    expect(getForegroundReleaseTicks(def, duration), id).toBe(duration)
  }
  expect(ACTION_MAP.get('1004_10042002_ChargeAttack')?.foregroundSwitchLockTicks).toBe(14)
})

it('uses the early Tinsley release without clipping the charged hit or the action card', () => {
  const party = [createDefaultMemberBuild(0, '1509'), createDefaultMemberBuild(1, '1501')]
  const charge = { ...action('1509_15091011_ChargeAttack', 0), timeBasis: 'display' } as const
  const ally = { ...action('1501_15011011_BasicAttack', 10, 1), timeBasis: 'display' } as const
  expect(prepareInsertionTick([charge], config, ally.slot, 9, ally.actionId, 0)).toBe(10)

  const alone = simulateTimeline(party, [charge], enemy, config, 50)
  const switched = simulateTimeline(party, [charge, ally], enemy, config, 50)
  expect(switched.warnings).toEqual([])
  const chargeEvent = switched.events[0]
  expect(chargeEvent.endTick - chargeEvent.startTick).toBe(24)
  expect(chargeEvent.directHits).toEqual(alone.events[0].directHits)
  expect(chargeEvent.directHits?.[0]?.tick).toBeGreaterThanOrEqual(ally.startTick)
  expect(switched.snapshots.at(-1)?.slotResource[0]).toBe(1)
})

it('uses separate Cordelia A4 times for a charged follow-up, a normal follow-up, and a handoff', () => {
  const team = [createDefaultMemberBuild(0, '1011'), createDefaultMemberBuild(1, '1001')]
  const display = (id: string, tick: number, slot = 0) => ({ ...action(id, tick, slot), timeBasis: 'display' as const })
  const a4 = display('1011_10111041_BasicAttack', 0)
  const prefix = [display('1011_10113001_Ultimate', 0), a4]
  const charge = '1011_10112011_ChargeAttack'
  const normal = '1011_10111011_BasicAttack'
  const ally = '1001_10011011_BasicAttack'
  expect(prepareInsertionTick(prefix, config, 0, 1, charge, 0)).toBe(18)
  expect(prepareInsertionTick(prefix, config, 0, 1, normal, 0)).toBe(23)
  expect(prepareInsertionTick(prefix, config, 1, 1, ally, 0)).toBe(2)
  expect(getRotationInsertableActions(team, prefix, enemy, config, 100, { mode: 'single' }, 0, 18)
    .find(({ action }) => action.id === normal)).toMatchObject({ allowed: true, continuationReadyTick: 23 })

  const tooEarly = [...prefix, display(normal, 18)]
  expect(simulateTimeline(team, tooEarly, enemy, config).events.at(-1)?.warnings).toContain('前一动作的续招输入尚未解锁')
  const legal = alignCoaxialSwitches(tooEarly, config)
  expect(legal.steps.at(-1)?.startTick).toBe(23)
  const result = simulateTimeline(team, legal.steps, enemy, config)
  expect(result.warnings).toEqual([])
  const layout = buildTimelineCardLayout(result.events, config, result.timeStopIntervals)
  expect(layout.cards.get(a4.id)?.width).toBe(18)
  expect(layout.continuationWaits).toEqual([expect.objectContaining({ stepId: a4.id, width: 5, ticks: 5 })])
  const switched = simulateTimeline(team, [...prefix, display(ally, 2, 1)], enemy, config)
  expect(switched.warnings).toEqual([])
  expect(switched.events.find((event) => event.stepId === a4.id)?.damage)
    .toBe(result.events.find((event) => event.stepId === a4.id)?.damage)
})

it('uses Lisa A4 active frames and a separate wait for the ordinary attack group', () => {
  const a4 = { ...action('1009_10091041_BasicAttack', 0), timeBasis: 'display' as const }
  expect(getEffectiveDurationTicks(ACTION_MAP.get(a4.actionId)!, config)).toBe(20)
  expect(prepareInsertionTick([a4], config, 0, 1, '1009_10092002_level1_ChargeAttack', 0)).toBe(20)
  expect(prepareInsertionTick([a4], config, 0, 1, '1009_10091011_BasicAttack', 0)).toBe(32)
  expect(prepareInsertionTick([a4], config, 1, 1, '1001_10011011_BasicAttack', 0)).toBe(2)
})

it('uses Ashley A5 recovery for a shot and evaluates ammunition separately', () => {
  const team = [createDefaultMemberBuild(0, '1501'), createDefaultMemberBuild(1, '1001')]
  const normals = ['15011011', '15011021', '15011031', '15011041', '15011051']
    .map((id, index) => ({ ...action(`1501_${id}_BasicAttack`, index * 20), timeBasis: 'display' as const }))
  const a5 = normals[normals.length - 1]
  const start = a5.startTick + 11
  const shotId = '1501_15014001_SelfSkill'
  const shot = { ...action(shotId, start), timeBasis: 'display' as const }
  const opening = { ...config, initialRotationResources: { '1501': { auxiliary: 25 } } }
  expect(prepareInsertionTick(normals, opening, 0, start, shotId, 0)).toBe(start)
  expect(prepareInsertionTick([a5], config, 0, start, normals[0].actionId, 0)).toBe(a5.startTick + 14)
  expect(prepareInsertionTick([a5], config, 1, a5.startTick + 1, '1001_10011011_BasicAttack', 0)).toBe(a5.startTick + 2)

  const steps = [...normals, shot]
  const result = simulateTimeline(team, steps, enemy, opening)
  expect(result.warnings).toEqual([])
  expect(buildTimelineCardLayout(result.events, opening, result.timeStopIntervals).continuationWaits).toEqual([])

  const lowAmmo = { ...config, initialRotationResources: { '1501': { auxiliary: 0 } } }
  const fullSweep = { ...shot, actionId: '1501_15014002_SelfSkill' }
  const blocked = simulateTimeline(team, [...normals, fullSweep], enemy, lowAmmo)
  expect(blocked.events.at(-1)?.weaponResourceBlocked).toBe(true)
  expect(buildTimelineCardLayout(blocked.events, lowAmmo, blocked.timeStopIntervals).continuationWaits).toEqual([])
})

it.each([
  ['1509', '1509_15094001_heavy_SelfSkill', { primary: 0, reserve: 1 }, '1509_15094001_SelfSkill', 1],
] as const)('fully settles the automatic shot for %s after an early switch',
  (character, id, resources, prefixId, hits) => {
    const party = [createDefaultMemberBuild(0, character), createDefaultMemberBuild(1, '1501')]
    const setup = { ...config, initialRotationResources: { [character]: resources } }
    const display = (id: string, tick: number, slot = 0) => ({ ...action(id, tick, slot), timeBasis: 'display' as const })
    const shot = display(id, prefixId ? 10 : 0)
    const prefix = prefixId ? [display(prefixId, 0), shot] : [shot]
    const ally = display('1501_15011011_BasicAttack', shot.startTick + 2, 1)
    const alone = simulateTimeline(party, prefix, enemy, setup)
    const switched = simulateTimeline(party, [...prefix, ally], enemy, setup)
    expect(switched.warnings).toEqual([])
    expect(switched.events[prefix.length - 1].directHits).toHaveLength(hits)
    expect(switched.events[prefix.length - 1].directHits).toEqual(alone.events.at(-1)?.directHits)
    expect(switched.snapshots.at(-1)?.slotAuxiliaryResource[0]).toBe(0)
    for (const track of ['slotResource', 'slotReserveResource', 'slotSecondaryResource'] as const) {
      expect(switched.snapshots.at(-1)?.[track][0], track).toBe(alone.snapshots.at(-1)?.[track][0])
    }
  })

it('replays an intermediate Morgane cast and a partial Ashley sweep as distinct hit packets', () => {
  const morgane = simulateTimeline([createDefaultMemberBuild(0, '1507')],
    [action('1507_15074001_thought120_SelfSkill', 0)], enemy,
    { ...config, initialRotationResources: { '1507': { primary: 125 } } })
  expect(morgane.warnings).toEqual([])
  expect(morgane.events[0].directHits).toHaveLength(12)
  expect(morgane.snapshots.at(-1)?.slotResource[0]).toBe(5)
  const ashley = simulateTimeline([createDefaultMemberBuild(0, '1501')],
    [action('1501_15014101_12shots_SelfSkill', 0)], enemy,
    { ...config, initialRotationResources: { '1501': { auxiliary: 50 } } })
  expect(ashley.warnings).toEqual([])
  expect(ashley.events[0].directHits).toHaveLength(13)
  expect(ashley.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(36)
})


it.each([
  ['1013_10133001_SelfSkill', { secondary: 2 }, 6],
  ['1013_10132001_ChargeAttack', { auxiliary: 1 }, 1],
] as const)('allows Susan to hand off %s at 0.4 seconds while the original hits finish', (actionId, resources, hitCount) => {
  const party = [createDefaultMemberBuild(0, '1013'), createDefaultMemberBuild(1, '1001')]
  const setup = { ...config, initialRotationResources: { '1013': resources } }
  const cast = { ...action(actionId, 0), timeBasis: 'display' } as const
  const ally = { ...action('1001_10011011_BasicAttack', 4, 1), timeBasis: 'display' } as const
  const alone = simulateTimeline(party, [cast], enemy, setup, 40)
  const switched = simulateTimeline(party, [cast, ally], enemy, setup, 40)
  expect(switched.warnings).toEqual([])
  expect(switched.events[0].directHits).toHaveLength(hitCount)
  expect(switched.events[0].directHits?.map(({ tick }) => tick)).toEqual(alone.events[0].directHits?.map(({ tick }) => tick))
})

it('uses the manual detach point for the action card and preserves hits through the following dodge', () => {
  const party = [createDefaultMemberBuild(0, '1505'), createDefaultMemberBuild(1, '1001')]
  const bomb = { ...action('1505_15051101_ChargeAttack', 0), detachAtRelease: true, timeBasis: 'display' } as const
  const dodge = { ...action('1505_dodge', 4), timeBasis: 'display' } as const
  const options = getAllowedForegroundActionsAtTick(party, [bomb], enemy, config, 0, 4)
  expect(options.find(({ action: def }) => def.id === dodge.actionId)?.allowed).toBe(true)
  expect(options.find(({ action: def }) => def.id === '1505_15051011_BasicAttack')?.allowed).toBe(false)
  expect(prepareInsertionTick([bomb], config, 0, 3, dodge.actionId, 0)).toBe(4)

  const result = simulateTimeline(party, [bomb, dodge], enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events[0]).toMatchObject({ visualEndTick: 4, detachDurationTicks: 4 })
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([3, 4, 5, 6, 7, 8])
  expect(buildTimelineCardLayout(result.events, config).cards.get(bomb.id)?.width).toBe(4)
  expect(result.snapshots.at(-1)?.teamStamina).toBe(80)
})

it('requires an immediate same-character execution, ultimate or dodge after manual detach', () => {
  const party = [createDefaultMemberBuild(0, '1504'), createDefaultMemberBuild(1, '1001')]
  const dash = { ...action('1504_15041001_BasicAttack', 0), detachAtRelease: true, timeBasis: 'display' } as const
  const manual = { ...config, includeHitstopInDuration: false }
  const exec = { ...action('1504_15045001_Execution', 2), timeBasis: 'display' } as const
  const ultimate = { ...action('1504_15041005_Ultimate', 2), timeBasis: 'display' } as const
  expect(simulateTimeline(party, [dash, exec], enemy, manual, 0, false, { startInStun: true }).warnings).toEqual([])
  expect(simulateTimeline(party, [dash, ultimate], enemy, manual).warnings).toEqual([])
  for (const steps of [[dash], [dash, { ...ultimate, startTick: 3 }],
    [dash, { ...ultimate, slot: 1, actionId: '1001_10013001_Ultimate' }],
    [dash, { ...action('1504_15041011_BasicAttack', 2), timeBasis: 'display' as const }]]) {
    expect(simulateTimeline(party, steps, enemy, manual).warnings.find(({ stepId }) => stepId === dash.id)?.message)
      .toContain('须在脱手点接同一角色的处决、绝技或闪避')
  }
})

it.each([16, 20])('uses a %i-tick E interrupt across a teammate mask before Gratia’s Q and buffered heavy', (interruptAtTicks) => {
  const party = [createDefaultMemberBuild(0, '1502'), createDefaultMemberBuild(1, '1016')]
  const display = (id: string, start: number, slot = 0) =>
    ({ ...action(id, start, slot), timeBasis: 'display' } as const)
  const e = { ...display('1502_15022011_SelfSkill', 0), interruptAtTicks }
  const teammateQ = display('1016_10163001_Ultimate', 6, 1)
  const q = display('1502_15023001_Ultimate', interruptAtTicks)
  const heavy = display('1502_15022002_after_q_ChargeAttack', interruptAtTicks)
  const result = simulateTimeline(party, [e, teammateQ, q, heavy], enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events[0].interruptDurationTicks).toBe(interruptAtTicks)
  expect(result.events[0].directHits).toHaveLength(1)
  expect(result.events.at(-1)?.directHits).toHaveLength(2)
  expect(getForegroundReleaseMarkTicks(ACTION_MAP.get(heavy.actionId)!, result.events.at(-1)!.durationTicks)).toBe(2)
  expect(simulateTimeline(party, [e, teammateQ, { ...q, startTick: interruptAtTicks + 1 }], enemy, config)
    .warnings.find(({ stepId }) => stepId === e.id)?.message).toContain('须在打断点接')
  expect(simulateTimeline(party, [heavy], enemy, config).events[0].warnings).toContain('需在前置动作后衔接')
})

it('requires Gratia to continue with A4 as soon as the buffered heavy recovers', () => {
  const party = [createDefaultMemberBuild(0, '1502')]
  const q = { ...action('1502_15023001_Ultimate', 0), timeBasis: 'display' } as const
  const heavy = { ...action('1502_15022002_after_q_ChargeAttack', 0), timeBasis: 'display' } as const
  const duration = getEffectiveDurationTicks(ACTION_MAP.get(heavy.actionId)!, config)
  expect(duration).toBe(32)
  const a4 = { ...action('1502_15021041_BasicAttack', duration), timeBasis: 'display' } as const
  expect(simulateTimeline(party, [q, heavy, a4], enemy, config).warnings).toEqual([])
  const delayed = simulateTimeline(party, [q, heavy, { ...a4, startTick: duration + 1 }], enemy, config)
  expect(delayed.events.at(-1)?.warnings).toContain('需在前置动作后衔接')
})

it('reuses Gratia’s buffered heavy after A5 with a teammate acting during the recovery', () => {
  const party = [createDefaultMemberBuild(0, '1502'), createDefaultMemberBuild(1, '1016')]
  const heavyId = '1502_15022002_after_q_ChargeAttack'
  const display = (id: string, start: number, slot = 0) =>
    ({ ...action(id, start, slot), timeBasis: 'display' } as const)
  const heavyDuration = getEffectiveDurationTicks(ACTION_MAP.get(heavyId)!, config)
  const a4 = display('1502_15021041_BasicAttack', heavyDuration)
  const a5 = display('1502_15021051_BasicAttack',
    a4.startTick + getEffectiveDurationTicks(ACTION_MAP.get(a4.actionId)!, config))
  const ready = a5.startTick + getEffectiveDurationTicks(ACTION_MAP.get(a5.actionId)!, config)
  const teammate = display('1016_10161011_BasicAttack', a5.startTick + 5, 1)
  const prefix = [display('1502_15023001_Ultimate', 0), display(heavyId, 0), a4, a5, teammate]
  const follow = display(heavyId, ready)
  expect(getAllowedForegroundActionsAtTick(party, prefix, enemy, config, 0, ready)
    .find(({ action }) => action.id === heavyId)).toMatchObject({ allowed: true, isComboFollowUp: true })
  const result = simulateTimeline(party, [...prefix, follow], enemy, config)
  expect(result.warnings).toEqual([])
  const qHeavy = result.events[1]
  const a5Heavy = result.events.at(-1)!
  expect(a5Heavy.durationTicks).toBe(qHeavy.durationTicks)
  expect(a5Heavy.directHits?.map(({ tick }) => tick - a5Heavy.startTick))
    .toEqual(qHeavy.directHits?.map(({ tick }) => tick - qHeavy.startTick))
  expect(simulateTimeline(party, [...prefix, { ...follow, startTick: ready + 1 }], enemy, config)
    .events.at(-1)?.warnings).toContain('需在前置动作后衔接')
})

it.each(['1502_15022011_SelfSkill', '1502_15022012_SelfSkill'])(
  'allows Gratia’s buffered heavy at the end of %s', (shieldId) => {
    const party = [createDefaultMemberBuild(0, '1502')]
    const display = (id: string, start: number) => ({ ...action(id, start), timeBasis: 'display' } as const)
    const fastShield = shieldId === '1502_15022012_SelfSkill'
    const prefix = fastShield
      ? [display('1502_15021051_BasicAttack', 0), display(shieldId, 5)]
      : [display('1502_15023001_Ultimate', 0), display(shieldId, 0)]
    const ready = prefix[1].startTick + getEffectiveDurationTicks(ACTION_MAP.get(shieldId)!, config)
    const heavy = display('1502_15022002_after_q_ChargeAttack', ready)
    expect(getAllowedForegroundActionsAtTick(party, prefix, enemy, config, 0, ready)
      .find(({ action }) => action.id === heavy.actionId)).toMatchObject({ allowed: true, isComboFollowUp: true })
    const replay = simulateTimeline(party, [...prefix, heavy], enemy, config)
    expect(replay.warnings).toEqual([])
    expect(replay.events.at(-1)).toMatchObject({ durationTicks: 32, directHits: [expect.anything(), expect.anything()] })
    expect(simulateTimeline(party, [...prefix, { ...heavy, startTick: ready + 1 }], enemy, config)
      .events.at(-1)?.warnings).toContain('需在前置动作后衔接')
  },
)

it('uses a fixed, shorter hold for Gratia’s second-level short charge', () => {
  const party = [createDefaultMemberBuild(0, '1502')]
  const heavy = action('1502_15022002_short_ChargeAttack', 0)
  const variant = ACTION_MAP.get(heavy.actionId)!
  expect(getEffectiveDurationTicks(variant, config)).toBe(30)
  expect(getForegroundReleaseTicks(variant, 30)).toBe(10)
  const result = simulateTimeline(party, [heavy, action('1502_15021041_BasicAttack', 30)], enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([13, 24])
})

it('clips a level-two charge on dodge without settling the interrupted hits', () => {
  const party = [createDefaultMemberBuild(0, '1001')]
  const charge = { ...action('1001_10012102_ChargeAttack', 0), timeBasis: 'display' } as const
  const dodge = { ...action('1001_dodge', 23), timeBasis: 'display' } as const
  const early = { ...charge, interruptAtTicks: 23 }
  const truncated = simulateTimeline(party, [early, dodge], enemy, config)
  expect(truncated.warnings).toEqual([])
  expect(truncated.events[0].directHits?.map(({ tick }) => tick)).toEqual([19, 22])
  expect(buildTimelineCardLayout(truncated.events, config).cards.get(charge.id)?.width).toBe(23)
  expect(truncated.snapshots.at(-1)?.teamStamina).toBe(80)
  expect(getAllowedForegroundActionsAtTick(party, [early], enemy, config, 0, 23)
    .find(({ action }) => action.id === dodge.actionId)?.allowed).toBe(true)

  const afterLastHit = simulateTimeline(party, [{ ...charge, interruptAtTicks: 27 }, { ...dodge, startTick: 27 }], enemy, config)
  expect(afterLastHit.warnings).toEqual([])
  expect(afterLastHit.events[0].directHits?.map(({ tick }) => tick)).toEqual([19, 22, 27])
  expect(simulateTimeline(party, [early, { ...dodge, startTick: 24 }], enemy, config).warnings[0]?.message)
    .toContain('须在打断点接')
})

it('retains Susan’s already launched first projectile when cancelling Chain into Q', () => {
  const party = [createDefaultMemberBuild(0, '1001'), createDefaultMemberBuild(1, '1013')]
  const chain = { ...action('1013_10132101_ChainSkill', 0, 1), timeBasis: 'display' } as const
  const ultimate = { ...action('1013_10134001_Ultimate', 3, 1), timeBasis: 'display' } as const
  const fullReactor = { ...config, initialReactorEnergy: 100 }
  const retained = simulateTimeline(party, [{ ...chain, interruptAtTicks: 3 }, ultimate], enemy, fullReactor, 24)
  expect(retained.warnings).toEqual([])
  expect(retained.events[0].directHits).toHaveLength(1)
  expect(retained.events[0].directHits?.[0].tick).toBeGreaterThan(3)
  const earlier = simulateTimeline(party, [{ ...chain, interruptAtTicks: 2 }, { ...ultimate, startTick: 2 }], enemy, fullReactor)
  expect(earlier.warnings).toEqual([])
  expect(earlier.events[0].damage).toBe(0)
})

it('uses the ordinary input unlock and point-blank hitstop for Munin’s held E', () => {
  const heldE = ACTION_MAP.get('1001_10014001_SelfSkill')!
  expect(getEffectiveDurationTicks(heldE, config)).toBe(20)
  expect(getEffectiveDurationTicks(heldE, { ...config, includeHitstopInDuration: false })).toBe(16)
  expect(getForegroundReleaseTicks(heldE, 20)).toBe(3)
})
