import { expect, it } from 'vitest'
import {
  ACTION_MAP, ACTIONS_BY_CHAR, CHARACTERS, ENEMY_MAP, canScheduleCatalogAction, canStartCatalogAction, compareCatalogInsertions, createDefaultFormulaConfig,
  createDefaultMemberBuild, getAllowedForegroundActionsFromTimeline, getComboActionDurationTicks, getEffectiveDurationTicks, getDefaultEnemy,
  getCharacterCatalogComboGuides, getCharacterComboGuides, getCharacterSingleActionGuides, getForegroundReleaseTicks, getHudStateAtTick, previewCharacterCombo, replayRotation, simulateTimeline,
  prepareInsertionTick, searchTeamRotations, trunc4,
} from '../src'
import type { RotationStep, StrategySimulationResult } from '../src'
import { resolveHitFlat } from '../src/executionDamage'
import { ALF_CONTINUOUS_SHOT, ALF_SLIDE, ALF_SLIDE_DODGE, ALF_SLIDE_SWITCH } from '../src/alfActions'

const enemy = getDefaultEnemy()
const formula = createDefaultFormulaConfig()

it.each(['1011_10112011_ChargeAttack', '1014_1014400101_burst_SelfSkill'])(
  'publishes the unresolved action %s in the catalog without inviting automatic scheduling', (id) => {
    const action = ACTION_MAP.get(id)!
    expect(canScheduleCatalogAction(action)).toBe(false)
    expect(getCharacterSingleActionGuides(action.characterId).find((guide) => guide.id === id)?.manual).toBe(true)
  },
)

it('lets Ashley restart the burst normals after A4 without an opening sweep', () => {
  const guide = getCharacterComboGuides('1501').find(({ name }) => name === '淬火普攻接强化重击')!
  const [quench, a1, , , a4] = guide.actions
  expect(quench.id).toBe('1501_15013001_Ultimate')
  expect(canStartCatalogAction(a1, a4.id)).toBe(true)
  expect(previewCharacterCombo(guide, createDefaultMemberBuild(0, '1501'), enemy, formula)
    .prefixes.at(-1)?.warning).toBeUndefined()
})

it('preserves the public hit clocks when Faessy A1 and Grimm’s explosive news detach earlier', () => {
  const a1 = ACTION_MAP.get('1014_1014101101_BasicAttack')!
  expect(a1.coaxialWindows).toEqual([[0, 7]])
  expect(a1.directHitTimings?.[0].tick).toBe(2)
  expect(a1.switchTimingEstimated).toBe(false)
  expect(getForegroundReleaseTicks(a1, getEffectiveDurationTicks(a1, formula))).toBe(2)
  const news = ACTION_MAP.get('1005_10053002_SelfSkill')!
  expect(getEffectiveDurationTicks(news, formula)).toBe(12)
  expect(news.directHitTimings?.map(({ tick }) => tick)).toEqual([7, 7])
  expect(getForegroundReleaseTicks(news, 12)).toBe(2)
})

it('previews Faessy’s free and paid push branches and separates gross blue energy from spending', () => {
  const member = createDefaultMemberBuild(0, '1014')
  const guides = getCharacterComboGuides('1014')
  const free = guides.find(({ name }) => name === '普攻三段接免耗推开烦扰')!
  const paid = guides.find(({ name }) => name === '手雷接推开烦扰')!
  const freeResult = previewCharacterCombo(free, member, enemy, formula).prefixes.at(-1)!
  const paidResult = previewCharacterCombo(paid, member, enemy, formula).prefixes.at(-1)!
  expect(freeResult.warning).toBeUndefined()
  expect(paidResult.warning).toBeUndefined()
  expect(freeResult.ultimateGain).toBeGreaterThan(0)
  expect(paidResult.ultimateCost).toBe(0)
  expect(paidResult.resources).toContainEqual({ name: '慵懒感', delta: -60 })
  expect(freeResult.resources.some(({ name, delta }) => name === '慵懒感' && delta < 0)).toBe(false)
  const q = getCharacterSingleActionGuides('1014').find(({ actions }) => actions[0].skillType === 'Ultimate')!
  const result = previewCharacterCombo(q, member, enemy, formula).prefixes.at(-1)!
  expect(result.ultimateCost).toBe(q.actions[0].ultCost)
  expect(result.ultimateGain).toBeGreaterThanOrEqual(0)
})

it('previews the public Gratia Level 2 charge into A4, A5 and the fast shield', () => {
  const member = createDefaultMemberBuild(0, '1502')
  const guides = getCharacterComboGuides('1502')
  const normal = guides.find(({ name }) => name === '二级蓄力接 A4、A5')!
  const fast = guides.find(({ name }) => name === '二级蓄力接 A4、A5 速接 E')!
  expect(fast.actions.map(({ shortName }) => shortName).slice(1)).toEqual(['A4', 'A5·速接', '速接 E'])
  const normalPreview = previewCharacterCombo(normal, member, enemy, formula).prefixes.at(-1)!
  const fastPreview = previewCharacterCombo(fast, member, enemy, formula).prefixes.at(-1)!
  expect(normalPreview.warning).toBeUndefined()
  expect(fastPreview.warning).toBeUndefined()
  expect(fastPreview.buffs.some((buff) => buff.startsWith('全队护盾'))).toBe(true)
  expect(fastPreview.timing[0].seconds - normalPreview.timing[0].seconds)
    .toBeCloseTo((5 + 19 - getEffectiveDurationTicks(normal.actions.at(-1)!, formula)) / 10)
})

it('lets Cordelia use the A3 parry branch without an incoming attack', () => {
  const member = createDefaultMemberBuild(0, '1011')
  const guides = getCharacterComboGuides('1011')
  const guide = guides.find(({ name }) => name === 'E 收尾接 A3 化解和 A4')!
  const [ride, parry, fourth] = guide.actions
  expect(guide.actions.map(({ skillId }) => skillId)).toEqual(['10114001', '10114011', '10111041'])
  expect(parry.name).toBe('A3 化解')
  expect(canStartCatalogAction(parry, ride.id)).toBe(true)
  expect(canStartCatalogAction(parry)).toBe(false)
  expect(ACTION_MAP.has('1011_10114011_BasicAttack')).toBe(false)
  expect(canScheduleCatalogAction(ACTION_MAP.get('1011_10111032_BasicAttack')!)).toBe(false)

  const starts = [0, getEffectiveDurationTicks(ride, formula)]
  starts.push(starts[1] + getEffectiveDurationTicks(parry, formula))
  const steps = [ride, parry, fourth].map(({ id }, i): RotationStep =>
    ({ id, slot: 0, actionId: id, startTick: starts[i], timeBasis: 'display' }))
  const result = simulateTimeline([member], steps, enemy, formula)
  expect(result.warnings).toEqual([])
  const hitTick = starts[1] + 7
  expect(result.events[1].directHits?.map(({ tick }) => tick)).toEqual([hitTick])
  const before = getHudStateAtTick(result, hitTick - 1)!
  const after = getHudStateAtTick(result, hitTick)!
  expect(before.teamStamina).toBeLessThan(before.teamStaminaMax)
  expect(after.teamStamina).toBe(after.teamStaminaMax)
  expect(after.slotResource[0] - before.slotResource[0]).toBe(40)
  expect(simulateTimeline([member], [steps[1]], enemy, formula).events[0].damage).toBe(0)
  const lateParry = { ...steps[1], startTick: starts[1] + 20 }
  expect(simulateTimeline([member], [steps[0], lateParry], enemy, formula).events[1].damage).toBe(0)

  const charged = guides.find(({ name }) => name === '普攻接 A3 化解和二级蓄力')!
  const preview = previewCharacterCombo(charged, member, enemy, formula).prefixes
  expect(preview.every(({ warning }) => !warning)).toBe(true)
  expect(preview.at(-2)?.resources).toContainEqual({ name: '链锯转速', delta: 70 })
  expect(preview.at(-1)?.name).toBe('蓄力二级')
})

it('carries release combo conditions and distinguishes self effects from effects awaiting simulation', () => {
  const cordelia = getCharacterComboGuides('1011').find(({ name }) => name === '绝技接四段和二级蓄力')!
  expect(cordelia.condition).toContain('消耗 80 点')
  expect(cordelia.buffs).toContain('本性 II 自身蓄力攻击最终伤害 +30%')
  expect(cordelia.buffs).toContain('转速至少 40 时，普攻命中可触发天赋追加攻击')

  const tinsley = getCharacterSingleActionGuides('1509').find(({ id }) => id === '1509_15093001_12_Ultimate')!
  expect(tinsley.condition).toContain('12 层弱点击破')
  expect(tinsley.buffs).toContain('本性 VI 自身绝技最终伤害 +20%')
})

it('shows Guna’s charged skill vulnerability and its resource requirement', () => {
  const guide = getCharacterComboGuides('1016').find(({ id }) => id === '1016_10164101_SelfSkill')!
  expect(guide.condition).toBe('学术热忱满 300')
  expect(guide.buffs).toContain('超自然探索命中后，目标受到的纯化伤害 +10%，持续 50 秒')
})

it('uses the current runtime packets, stun state and live panel for execution previews', () => {
  const member = { ...createDefaultMemberBuild(0, '1001'), level: 60 }
  const guide = getCharacterSingleActionGuides('1001').find(({ actions }) => actions[0].id === '1001_10015001_Execution')!
  const [action] = guide.actions
  expect(action.sourceIds).toEqual(['1593', '1594', '1595'])
  expect(action.scalesLv1To20[9]).toBeCloseTo(5.4736, 4)
  expect(resolveHitFlat(action.directHitTimings![0], 9, member.level)).toBeCloseTo(603.460119, 6)
  const step = { id: 'exec', slot: 0, actionId: action.id, startTick: 0 }
  const result = simulateTimeline([member], [step], enemy, formula, 0, false, { startInStun: true })
  expect(result.events[0]).toMatchObject({ isStunnedHit: true, breakdown: { pipeline: 'followup_direct' } })
  expect(result.events[0].directHits).toHaveLength(3)
  expect(result.totalDamage).toBeGreaterThan(2_000)
  const { prefixes: [preview] } = previewCharacterCombo(guide, member, enemy, formula)
  expect(preview.damage).toBe(result.totalDamage)
  const hitMultiplier = result.events[0].directHits!.reduce((sum, hit) => sum + hit.effectiveScale, 0)
  expect(preview.timing[0].multiplierPerSecond).toBeCloseTo(hitMultiplier / result.totalSeconds)
  expect(simulateTimeline([member], [step], enemy, formula).totalDamage).toBe(0)
})

it.each([
  { characterId: '1001', skillId: '10011091', ticks: [3, 5, 8, 9, 10, 12], window: [0, 15], scale: 1.4476 },
  { characterId: '1002', skillId: '10021091', ticks: [3, 5, 7, 8, 8, 11], window: [0, 20], scale: 1.4113 },
])('lists the public six-hit flash counter as a manual action for $characterId', ({ characterId, skillId, ticks, window, scale }) => {
  const id = `${characterId}_${skillId}_BasicAttack`
  const guide = getCharacterSingleActionGuides(characterId).find((entry) => entry.id === id)!
  expect(guide.manual).toBe(true)
  const [flash] = guide.actions
  expect(canScheduleCatalogAction(flash)).toBe(false)
  expect(flash.sourceIds).toEqual(['01', '02', '03', '03', '03', '04'].map((suffix) => skillId + suffix))
  expect(flash.directHitTimings?.map(({ tick }) => tick)).toEqual(ticks)
  expect(flash.coaxialWindows).toEqual([window])
  expect(flash.scalesLv1To20[9]).toBeCloseTo(scale, 4)
})

it('lists one public dash and one manual perfect dodge counter for every playable character', () => {
  for (const { id, name } of CHARACTERS) {
    const actions = ACTIONS_BY_CHAR.get(id) ?? []
    const dash = actions.filter((action) => action.name === '冲刺攻击')
    const counters = actions.filter((action) => action.name.startsWith('极限闪反'))
    expect(dash, name).toHaveLength(1)
    expect(counters, name).toHaveLength(1)
    expect(dash[0].scalesLv1To20[9], name).toBeGreaterThan(0)
    expect(counters[0].scalesLv1To20[9], name).toBeGreaterThan(0)
    expect(counters[0].requiresEnemyAttack, name).toBe(true)
    expect(canScheduleCatalogAction(counters[0]), name).toBe(false)
  }
})

it.each([
  ['1001_10013001_Ultimate', 4, 9.7703],
  ['1002_10023001_Ultimate', 4, 8.8057],
  ['1008_10083001_Ultimate', 28, 3.8388],
  ['1502_15023001_Ultimate', 17, 2.5067],
  ['1501_15013002_Ultimate', 10, 2.2295],
  ['1001_10017001_ChainSkill', 6, 3.1163],
  ['1002_10027001_ChainSkill', 6, 2.5590],
  ['1009_10092011_ChainSkill', 4, 2.9136],
  ['1502_15021051_BasicAttack', 8, 1.2992],
] as const)('uses the full public hit count and Lv.10 scale for %s', (id, count, scale) => {
  const action = ACTION_MAP.get(id)!
  expect(action.hitCount).toBe(count)
  expect(action.directHitTimings).toHaveLength(count)
  expect(action.scalesLv1To20[9]).toBeCloseTo(scale, 4)
})

it.each(['1001', '1002'])('settles %s gravity-field pulses as the battle clock advances', (id) => {
  const member = createDefaultMemberBuild(0, id)
  const steps = [{ id: 'q', slot: 0, startTick: 0, actionId: `${id}_${id}3001_Ultimate` }]
  const target = { ...enemy, initialFullUlt: true }
  const early = simulateTimeline([member], steps, target, formula, 11)
  const full = simulateTimeline([member], steps, target, formula, 22)
  expect(early.events[0].directHits?.map(({ tick }) => tick)).toEqual([0, 0, 11])
  expect(full.events[0].directHits?.map(({ tick }) => tick)).toEqual([0, 0, 11, 22])
  expect(full.totalDamage).toBeGreaterThan(early.totalDamage)
})

it('settles a missing hit offset halfway through the configured action duration', () => {
  const action = ACTION_MAP.get('1005_10051011_BasicAttack')!
  const member = { ...createDefaultMemberBuild(0, '1005'), motiveId: null, suitId: null, revelationId: null,
    enableTalents: false, talentLevels: {} }
  const step = { id: 'hit', slot: 0, actionId: action.id, startTick: 0, durationTicksOverride: 10 }
  const result = simulateTimeline([member], [step], { ...enemy, initialFullUlt: false }, formula)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([5])
  expect(result.snapshots.filter(({ tick }) => tick < 5).every(({ slotReactor }) => slotReactor[0] === 0)).toBe(true)
  expect(result.snapshots.at(-1)?.slotReactor[0]).toBeCloseTo(action.reactorGain, 4)
})

it('keeps only the initial hit of a fully stopped ultimate at the opening tick', () => {
  const member = { ...createDefaultMemberBuild(0, '1504'), motiveId: null, suitId: null, revelationId: null }
  const step = { id: 'hit', slot: 0, actionId: '1504_15041005_Ultimate', startTick: 0, timeBasis: 'display' as const }
  const result = simulateTimeline([member], [step], { ...enemy, initialFullUlt: true }, formula)
  expect(result.warnings).toEqual([])
  expect(result.events[0].directHits?.map(({ tick }) => tick)).toEqual([0])
})

it('uses separate public Alf ammunition pools in the guide and in combat', () => {
  const member = createDefaultMemberBuild(0, '1004')
  const guides = getCharacterComboGuides('1004')
  const { prefixes } = previewCharacterCombo(guides[0], member, enemy, formula)
  expect(prefixes[0].resources).toEqual(expect.arrayContaining([
    { name: '备用弹药', delta: -1 }, { name: '专属弹药', delta: 1 },
  ]))
  expect(prefixes[5].resources).toEqual(expect.arrayContaining([
    { name: '备用弹药', delta: -6 }, { name: '专属弹药', delta: 6 },
  ]))
  expect(prefixes[6].resources.find(({ name }) => name === '专属弹药')).toBeUndefined()

  const [ultimate, charge] = guides.find(({ name }) => name === '绝技接拙稚的一击')!.actions
  const config = { ...formula, initialRotationResources: { '1004': { primary: 2, ultimate: 120 } } }
  const result = simulateTimeline([member], [
    { id: 'ultimate', slot: 0, actionId: ultimate.id, startTick: 0 },
    { id: 'charge', slot: 0, actionId: charge.id, startTick: getEffectiveDurationTicks(ultimate, config) },
  ], enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events.map(({ directHits }) => directHits?.length)).toEqual([12, 7])
  expect(result.snapshots.at(-1)?.slotResource[0]).toBe(2)
  expect(result.snapshots.at(-1)?.slotSecondaryResource[0]).toBe(0)

  expect(ACTION_MAP.has('1004_10042001_full_ChargeAttack')).toBe(false)
})

it('lets Alf flash out after the slide and its single automatic shot', () => {
  const member = createDefaultMemberBuild(0, '1004')
  const guide = getCharacterCatalogComboGuides('1004').find(({ name }) => name === '滑铲射击接闪避')!
  const slide = ACTION_MAP.get('1004_10044001_SelfSkill')!
  const dodge = ACTION_MAP.get('1004_10046002_Dodge')!
  const config = { ...formula, initialRotationResources: { '1004': { primary: 2 } } }
  const slideStep = { id: 'slide', slot: 0, actionId: slide.id, startTick: 0, timeBasis: 'display' } as const
  const dodgeStep = { ...slideStep, id: 'dodge', actionId: dodge.id, startTick: getComboActionDurationTicks(slide, config, dodge) }
  const flashStep = { ...slideStep, id: 'flash', actionId: ALF_SLIDE_DODGE }
  const { prefixes } = previewCharacterCombo(guide, member, enemy, formula)
  expect(prefixes).toHaveLength(1)
  expect(prefixes.at(-1)?.warning).toBeUndefined()
  expect(prepareInsertionTick([slideStep], config, 0, dodgeStep.startTick, dodge.id, 0)).toBe(dodgeStep.startTick)

  const result = simulateTimeline([member], [slideStep, dodgeStep], enemy, config)
  expect(result.warnings).toEqual([])
  expect(result.events[0].endTick).toBe(result.events[1].startTick)
  expect(result.events[0].directHits).toHaveLength(8)
  expect(result.events[1]).toMatchObject({ damage: 0, stunApplied: 0 })
  expect(result.events[1].reactorAfter).toBe(result.events[1].reactorBefore)
  expect(result.events[1].ultAfter).toBe(result.events[1].ultBefore)
  expect(result.snapshots.at(-1)).toMatchObject({
    slotResource: [1, 0, 0, 0], slotSecondaryResource: [1, 0, 0, 0],
    slotAuxiliaryResource: [0, 0, 0, 0], teamStamina: 80,
  })
  const flashed = simulateTimeline([member], [flashStep], enemy, config)
  expect(flashed.warnings).toEqual([])
  expect(flashed.events[0].endTick).toBe(9)
  expect(result.events[1].endTick).toBe(flashed.events[0].endTick)
  expect(guide.actions[0].baseValidHitTimeSec).toBe(0.9)
  expect(flashed.events[0].directHits).toEqual(result.events[0].directHits)
  expect(getHudStateAtTick(flashed, 5)).toMatchObject({ slotAuxiliaryResource: [1, 0, 0, 0], teamStamina: 100 })
  expect(getHudStateAtTick(flashed, 6)).toMatchObject({ slotAuxiliaryResource: [0, 0, 0, 0], teamStamina: 80 })
  expect(flashed.snapshots.at(-1)).toMatchObject({
    slotResource: [1, 0, 0, 0], slotSecondaryResource: [1, 0, 0, 0], teamStamina: 80,
  })
  const ally = ACTION_MAP.get('1003_10031011_BasicAttack')!
  expect(prepareInsertionTick([slideStep], config, 1, 2, ally.id, 0)).toBe(8)
  expect(prepareInsertionTick([flashStep], config, 1, 2, ally.id, 0)).toBe(9)
  expect(canStartCatalogAction(guide.actions[0])).toBe(true)

  const secondSlide = { ...slideStep, id: 'second-slide', startTick: result.events[1].endTick }
  const secondDodge = { ...dodgeStep, id: 'second-dodge', startTick: secondSlide.startTick + dodgeStep.startTick }
  const repeated = simulateTimeline([member], [slideStep, dodgeStep, secondSlide, secondDodge], enemy, config)
  expect(repeated.warnings).toEqual([])
  expect(repeated.events.map(({ actionId }) => actionId)).toEqual([
    repeated.events[0].actionId, dodge.id, repeated.events[0].actionId, dodge.id,
  ])
  expect(repeated.events[0]).toMatchObject({ actionId: `${slide.id}__release_6`, durationTicks: 6 })
  expect(repeated.snapshots.at(-1)?.slotResource[0]).toBe(0)
  const flashedTwice = simulateTimeline([member], [flashStep, { ...flashStep, id: 'flash-again', startTick: 9 }], enemy, config)
  expect(flashedTwice.warnings).toEqual([])
  expect(flashedTwice.totalTicks).toBe(18)
  expect(flashedTwice.totalDamage).toBe(repeated.totalDamage)
  expect(flashedTwice.snapshots.at(-1)).toMatchObject({ slotResource: [0, 0, 0, 0], teamStamina: 66 })
})

it('lets Cordelia start a search branch with a dash attack and still excludes her perfect dodge counter', () => {
  const rush = ACTION_MAP.get('1011_10111001_BasicAttack')!
  const counter = ACTION_MAP.get('1011_10111042_BasicAttack')!
  expect(canStartCatalogAction(rush)).toBe(true)
  expect(canScheduleCatalogAction(counter)).toBe(false)
})

it('offers the combined slide and dodge at the start and requires a round of ammunition', () => {
  const team = [createDefaultMemberBuild(0, '1004')]
  const options = (primary: number) => {
    const config = { ...formula, initialRotationResources: { '1004': { primary } } }
    return getAllowedForegroundActionsFromTimeline(team, simulateTimeline(team, [], enemy, config), enemy, config, 0, 0)
      .find(({ action }) => action.id === ALF_SLIDE_DODGE)
  }
  expect(options(1)).toMatchObject({ allowed: true, durationTicks: 9 })
  expect(options(0)).toMatchObject({ allowed: false, reason: expect.stringContaining('备用弹药不足') })
})

it('chains Alf’s 0.9s E-dodges and reserves normal E for continuous shooting', () => {
  const member = { ...createDefaultMemberBuild(0, '1004'), level: 60,
    skillLevels: { basic: 10, chain: 10, skill: 10, ultimate: 10 } }
  const cinderella = ENEMY_MAP.get('boss_cinderella_9001')!
  const search = (primary: number, target = cinderella) => searchTeamRotations([member], { ...target, initialFullUlt: false },
    { ...formula, initialRotationResources: { '1004': { primary } } }, 8, true, 'standard')[0]
  const single = search(1)
  expect(single.steps[0].actionId).toBe(ALF_SLIDE_DODGE)
  expect(single.timeline.warnings).toEqual([])

  const quick = search(6)
  expect(quick.steps.slice(0, 6).map(({ actionId, startTick }) => [actionId, startTick]))
    .toEqual([0, 9, 18, 27, 36, 45].map(tick => [ALF_SLIDE_DODGE, tick]))
  expect(quick.timeline.warnings).toEqual([])

  const magazine = search(6, getDefaultEnemy())
  const slide = magazine.steps.findIndex(({ actionId }) => actionId === ALF_SLIDE)
  expect(slide).toBeGreaterThanOrEqual(0)
  expect(magazine.steps[slide + 1]?.actionId).toBe(ALF_CONTINUOUS_SHOT)
  expect(magazine.timeline.warnings).toEqual([])
})

it('reports each rate over both the full action and its earlier switch point', () => {
  const member = createDefaultMemberBuild(0, '1001')
  const action = ACTION_MAP.get('1001_10012102_ChargeAttack')!
  const { prefixes: [preview] } = previewCharacterCombo({ id: action.id, name: action.name, actions: [action] }, member, enemy, formula)
  const [full, overlap] = preview.timing
  expect([full.label, overlap.label]).toEqual(['不合轴', '合轴'])
  expect(full.seconds).toBe(3.2)
  expect(overlap.seconds).toBe(1.7)
  expect(full.multiplierPerSecond).toBeGreaterThan(0)
  expect(overlap.multiplierPerSecond).toBeGreaterThan(full.multiplierPerSecond)
  expect(overlap.multiplierPerSecond * overlap.seconds).toBeCloseTo(full.multiplierPerSecond * full.seconds)
  expect(overlap.stunPerSecond * overlap.seconds).toBeCloseTo(full.stunPerSecond * full.seconds)
  expect(overlap.resonancePerSecond * overlap.seconds).toBeCloseTo(full.resonancePerSecond * full.seconds)
})

it('checks all character guides and independently previews each playable prefix', () => {
  for (const character of CHARACTERS) {
    const guides = getCharacterComboGuides(character.id)
    expect(guides.length).toBeGreaterThan(0)
    for (const guide of guides) {
      const team = [{ ...createDefaultMemberBuild(0, character.id),
        constellation: Math.max(0, ...guide.actions.map((action) => action.requiredConstellation ?? 0)) }]
      if (guide.actions.some(({ id }) => id === ALF_SLIDE_SWITCH)) team.push(createDefaultMemberBuild(1, '1501'))
      const { prefixes } = previewCharacterCombo(guide, team[0], enemy, formula)
      expect(prefixes.every(({ warning }) => !warning), guide.name).toBe(true)
      const config = { ...formula, initialRotationResources: {
        [character.id]: { ultimate: character.ultMax, reactor: 100, ...guide.opening },
      } }
      const steps: RotationStep[] = []
      let tick = 0
      for (const [index, action] of guide.actions.entries()) {
        const result = simulateTimeline(team, steps, enemy, config)
        const item = getAllowedForegroundActionsFromTimeline(team, result, enemy, config, 0, tick)
          .find(({ action: candidate }) => candidate.id === action.id)
        expect(item?.allowed, `${character.name} ${guide.name} ${action.name} ${item?.reason ?? ''}`).toBe(true)
        steps.push({ id: 'guide_' + steps.length, actionId: action.id, slot: 0, startTick: tick })
        tick += getComboActionDurationTicks(action, config, guide.actions[index + 1])
      }
    }
    const singles = getCharacterSingleActionGuides(character.id)
    expect(singles.some(({ actions }) => actions[0].skillType === 'Ultimate')).toBe(true)
    expect(singles.some(({ actions }) => actions[0].skillType === 'ChainSkill')).toBe(true)
    expect(singles.filter(({ manual }) => manual).every(({ actions }) => !canScheduleCatalogAction(actions[0]))).toBe(true)
  }
})

it('replays the same complete route for the collapsed card and its expanded prefixes', () => {
  const guide = getCharacterComboGuides('1001')[0]
  const member = { ...createDefaultMemberBuild(0, '1001'), motiveId: null, suitId: null,
    revelationId: null, enableTalents: false }
  const expanded = previewCharacterCombo(guide, member, enemy, formula)
  const summary = previewCharacterCombo(guide, member, enemy, formula, { fullOnly: true })
  expect(expanded.prefixes).toHaveLength(guide.actions.length)
  expect(summary.prefixes).toEqual(expanded.prefixes.slice(-1))
})

it('previews effective skill levels above the base training cap without equipping a revelation', () => {
  const action = ACTION_MAP.get('1501_15011011_BasicAttack')!
  const guide = { id: action.id, name: action.name, actions: [action] }
  const member = { ...createDefaultMemberBuild(0, '1501'), motiveId: null, suitId: null,
    revelationId: null, enableTalents: false }
  const basicAttack = (effectiveSkillLevel?: number) =>
    previewCharacterCombo(guide, member, enemy, formula, { effectiveSkillLevel }).prefixes[0].timing[0]
  const base = basicAttack()
  const boosted = basicAttack(16)
  expect(base.multiplierPerSecond * base.seconds).toBeCloseTo(trunc4(action.scalesLv1To20[9]), 10)
  expect(boosted.multiplierPerSecond * boosted.seconds).toBeCloseTo(trunc4(action.scalesLv1To20[15]), 10)
  expect(boosted.resonancePerSecond).toBeGreaterThan(base.resonancePerSecond)
})

it('uses the public newcomer hit counts and checks their portraits and rotation entries', () => {
  for (const id of ['1010', '1011', '1013', '1014', '1507', '1509']) {
    const character = CHARACTERS.find((entry) => entry.id === id)
    expect(character?.avatarUrl).toContain(`icon_character_head_${id}.webp`)
    const singles = getCharacterSingleActionGuides(id)
    for (const kind of ['Ultimate', 'ChainSkill', 'Execution']) {
      expect(singles.some(({ actions: [action] }) => action.skillType === kind)).toBe(true)
    }
    expect(getCharacterComboGuides(id).length).toBeGreaterThan(1)
  }
  expect(ACTION_MAP.get('1010_10102014_SelfSkill')?.hitCount).toBe(6)
  expect(ACTION_MAP.get('1011_10112011_ChargeAttack')?.hitCount).toBe(46)
  expect(ACTION_MAP.get('1014_1014400101_burst_SelfSkill')?.hitCount).toBe(20)
})

it('shows newcomer team buffs on combo cards and single-action cards', () => {
  const susan = createDefaultMemberBuild(0, '1013')
  const entry = getCharacterComboGuides('1013').find(({ actions }) => actions[0].skillType === 'ChainSkill')!
  expect(entry.buffs).toContain('全队伤害加深 +8% · 50秒')
  expect(entry.buffs).toContain('本性 V 全队重力伤害 +15%，持续 50 秒')
  const [opener] = previewCharacterCombo(entry, susan, enemy, formula).prefixes
  expect(opener.warning).toBeUndefined()
  const ultimate = getCharacterSingleActionGuides('1013').find(({ actions }) => actions[0].skillType === 'Ultimate')!
  expect(ultimate.buffs).toContain('全队重力伤害 +15% · 50秒')
  const shield = getCharacterComboGuides('1014').find(({ actions }) => actions.some((action) => action.teamShield))!
  expect(shield.buffs).toContain('全队获得护盾 · 50秒')
  expect(shield.buffs).toContain('小憩时间蓄满触发天赋，全队攻击力 +8%，持续 50 秒')
  expect(shield.buffs).toContain('本性 II 全队攻击力 +10%，持续 50 秒')
  const heavy = getCharacterComboGuides('1509').find(({ actions }) => actions.some(({ id }) => id === '1509_15094001_heavy_SelfSkill'))!
  expect(heavy.buffs?.some((buff) => buff.includes('全队纯化伤害 +15%'))).toBe(true)
})

it('uses three charge attacks and three volleys before Tinsley’s heavy round and full ultimate', () => {
  const catalog = getCharacterCatalogComboGuides('1509')
  const search = getCharacterComboGuides('1509')
  const guide = catalog.find(({ name }) => name === '三段蓄力接十二层引爆')!
  expect(search).toContain(guide)
  expect(search.flatMap(({ actions }) => actions).some(({ skillType }) => skillType === 'BasicAttack')).toBe(false)
  expect(catalog.some(({ name }) => name === '普攻三连')).toBe(true)

  const member = createDefaultMemberBuild(0, '1509')
  const { prefixes } = previewCharacterCombo(guide, member, enemy, formula)
  expect(prefixes.map(({ warning }) => warning)).toEqual(Array(9).fill(undefined))
  const delta = (name: string) => prefixes.map(({ resources }) => resources.find((resource) => resource.name === name)?.delta ?? 0)
  expect(delta('三发钢弹')).toEqual([1, 2, 3, 3, 2, 1, 0, 0, 0])
  expect(delta('多合金重弹')).toEqual([0, 0, 1, 1, 1, 1, 1, 0, 0])
  expect(delta('弱点击破')).toEqual([0, 0, 0, 0, 3, 6, 9, 12, 0])
  expect(prefixes.at(-1)?.ultimateCost).toBe(120)
})

it('grants Faessy’s attack talent on a valid release and applies the shield and C2 on impact', () => {
  const release = ACTION_MAP.get('1014_1014400201_release_SelfSkill')!
  const attack = ACTION_MAP.get('1001_10011011_BasicAttack')!
  const makeMember = (slot: number, id: string) => ({ ...createDefaultMemberBuild(slot, id),
    motiveId: null, suitId: null, revelationId: null, catalystIds: [] })
  const faessy = { ...makeMember(0, '1014'), level: 60, enableTalents: true }
  const ally = makeMember(1, '1001')
  const steps = [
    { id: 'shield', slot: 0, actionId: release.id, startTick: 0 },
    { id: 'hit', slot: 1, actionId: attack.id, startTick: 20 },
  ]
  const config = { ...formula, initialRotationResources: { '1014': { secondary: 120 } } }
  const base = simulateTimeline([{ ...faessy, constellation: 0 }, ally], steps, enemy, config)
  const buffed = simulateTimeline([{ ...faessy, constellation: 2 }, ally], steps, enemy, config)
  const impact = base.events[0].directHits![0].tick
  expect(impact).toBeGreaterThan(0)
  expect(base.warnings).toEqual([])
  expect(buffed.warnings).toEqual([])
  expect(base.buffSpans.find(({ name }) => name === '松弛心态')).toMatchObject({
    startTick: impact, endTick: impact + 500, targetSlot: 'team',
  })
  expect(base.buffSpans.find(({ id }) => id === 'talent_faessy_release')).toMatchObject({
    startTick: base.events[0].startTick, endTick: base.events[0].startTick + 500,
    targetSlot: 'team', summary: '全队攻击力+8% · 50秒',
  })
  expect(base.events[1].activeBuffs.some(({ id }) => id === 'talent_faessy_release')).toBe(true)
  const withoutTalent = simulateTimeline([{ ...faessy, enableTalents: false }, ally], steps, enemy, config)
  expect(withoutTalent.buffSpans.some(({ id }) => id === 'talent_faessy_release')).toBe(false)
  expect(base.events[1].damage).toBeGreaterThan(withoutTalent.events[1].damage)
  expect(base.buffSpans.some(({ id }) => id.includes('51014102'))).toBe(false)
  expect(buffed.buffSpans.find(({ id }) => id.includes('51014102'))).toMatchObject({
    startTick: impact, endTick: impact + 500, targetSlot: 'team',
  })
  expect(buffed.events[1].damage).toBeGreaterThan(base.events[1].damage)
  const geared = simulateTimeline([{ ...faessy, constellation: 0, revelationId: '72500024' }, ally], steps, enemy, config)
  expect(geared.buffSpans.find(({ id }) => id === 'knight_shield')).toMatchObject({ startTick: impact, targetSlot: 'team' })
  const unfunded = simulateTimeline([faessy, ally], steps, enemy, formula)
  expect(unfunded.warnings.length).toBeGreaterThan(0)
  expect(unfunded.buffSpans.some(({ name }) => name === '松弛心态')).toBe(false)
  expect(unfunded.buffSpans.some(({ id }) => id === 'talent_faessy_release')).toBe(false)

  const pressureCombo = getCharacterComboGuides('1014').find(({ actions }) => actions.includes(release))!
  const comboSteps: RotationStep[] = []
  let tick = 0
  for (const action of pressureCombo.actions) {
    if (action === release) tick += 10
    comboSteps.push({ id: action.id, slot: 0, actionId: action.id, startTick: tick })
    tick += getEffectiveDurationTicks(action, formula)
  }
  const combo = simulateTimeline([faessy, ally], comboSteps, enemy, formula)
  expect(combo.warnings).toEqual([])
  const [readyBuff] = combo.buffSpans.filter(({ id }) => id === 'talent_faessy_release')
  expect(readyBuff.startTick).toBeLessThan(combo.events.find(({ actionId }) => actionId === release.id)!.startTick)
  expect(readyBuff.endTick - readyBuff.startTick).toBe(500)
})

it('applies Grimm’s ultimate talent to a Gravity ally at C0', () => {
  const grimm = { ...createDefaultMemberBuild(0, '1005'), level: 60, constellation: 0,
    motiveId: null, suitId: null, revelationId: null, catalystIds: [] }
  const ally = { ...createDefaultMemberBuild(1, '1001'), motiveId: null, suitId: null, revelationId: null, catalystIds: [] }
  const ultimate = getCharacterSingleActionGuides('1005').find(({ actions: [action] }) => action.ultCost > 0)!
  const steps = [
    { id: 'grimm-q', slot: 0, actionId: ultimate.id, startTick: 0 },
    { id: 'gravity-hit', slot: 1, actionId: '1001_10011011_BasicAttack', startTick: 70 },
  ]
  const config = { ...formula, initialRotationResources: { '1005': { ultimate: 120 } } }
  const base = simulateTimeline([{ ...grimm, enableTalents: false }, ally], steps, enemy, config)
  const buffed = simulateTimeline([{ ...grimm, enableTalents: true }, ally], steps, enemy, config)
  expect(ultimate.buffs).toContain('天赋使全队伤害加深 +8%，持续 50 秒')
  expect(buffed.warnings).toEqual([])
  expect(buffed.events[1].activeBuffs.find(({ id }) => id === 'talent_ultimate_deepening')?.summary)
    .toBe('全队伤害加深+8% · 50秒')
  expect(buffed.events[1].damage).toBeGreaterThan(base.events[1].damage)
})

it('lists and previews Morgane’s team resonance critical chance on the Pain detonation combo', () => {
  const member = { ...createDefaultMemberBuild(0, '1507'), level: 60, enableTalents: true }
  const guides = getCharacterComboGuides('1507')
  const detonation = guides.find(({ name }) => name === '满思绪引导接苦痛引爆')!
  const charge = guides.find(({ name }) => name === '普攻蓄力')!
  expect(detonation.buffs).toContain('引爆 10 层苦痛触发「思潮起落」，全队谐振暴击 +18%，持续 50 秒')
  expect(previewCharacterCombo(detonation, member, enemy, formula).prefixes.at(-1)?.buffs)
    .toContain('全队谐振暴击+18% · 50秒')
  expect(previewCharacterCombo(charge, member, enemy, formula).prefixes.at(-1)?.buffs)
    .not.toContain('全队谐振暴击+18% · 50秒')
})

it('previews all 32 Morgane ultimate hits over the foreground duration and grants the buff at the explosion', () => {
  const member = createDefaultMemberBuild(0, '1507')
  const guide = getCharacterSingleActionGuides('1507').find(({ actions: [action] }) => action.ultCost > 0)!
  const [action] = guide.actions
  const step = { id: 'flower', slot: 0, actionId: action.id, startTick: 0 }
  const config = { ...formula, initialRotationResources: { '1507': { ultimate: 100 } } }
  const clipped = simulateTimeline([member], [step], enemy, config, 150)
  expect(clipped.buffSpans.some(({ name }) => name === '直面真实')).toBe(false)
  const result = simulateTimeline([member], [step], enemy, config, 165)
  expect(result.events[0].directHits).toHaveLength(32)
  expect(result.buffSpans.find(({ name }) => name === '直面真实')).toMatchObject({ startTick: 155, endTick: 655 })
  const [preview] = previewCharacterCombo(guide, member, enemy, formula).prefixes
  expect(preview.damage).toBe(result.totalDamage)
  expect(preview.timing[0].seconds).toBe(getEffectiveDurationTicks(action, config) / 10)
})

it('fits the sweet debuff into a legal route and counts any delay in the final DPS', () => {
  const team = ['1001', '1505'].map((id, slot) => ({ ...createDefaultMemberBuild(slot, id), level: 60 }))
  const steps: RotationStep[] = Array.from({ length: 8 }, (_, index) => ({
    id: `detective_${index}`, slot: 0, actionId: '1001_10012102_ChargeAttack', startTick: 44 * index, timeBasis: 'display',
  }))
  const settings = { mode: 'single' as const }
  const initial: StrategySimulationResult = {
    steps, timeline: replayRotation(team, steps, enemy, formula, 352, settings),
    rotationSettings: settings, ruleHits: {},
    strategy: { id: 'baseline', name: '', description: '', archetype: 'custom', targetDurationSec: 35.2, rules: [] },
  }
  const result = compareCatalogInsertions(team, initial, enemy, formula)
  const cast = result.steps.find(({ actionId }) => actionId === '1505_15051101_ChargeAttack')
  expect(cast).toBeDefined()
  expect(cast?.startTick).toBeLessThan(steps[1].startTick)
  const originalIds = new Set(steps.map(({ id }) => id))
  expect(result.steps.filter(({ id }) => originalIds.has(id)).map(({ id }) => id)).toEqual(steps.map(({ id }) => id))
  expect(result.timeline.warnings).toEqual([])
  for (const { slot } of team) {
    const events = result.timeline.events.filter((event) => event.slot === slot)
    expect(events.every((event, index) => index === 0 || event.visualStartTick! >= events[index - 1].visualEndTick!)).toBe(true)
  }
  expect(result.timeline.events.some(({ slot, activeBuffs }) => slot === 0 &&
    activeBuffs.some(({ id }) => id === 'cynthia_sweetness'))).toBe(true)
  expect(result.timeline.dps).toBeGreaterThan(initial.timeline.dps)
  expect(result.steps.every(({ actionId }) => canScheduleCatalogAction(ACTION_MAP.get(actionId)!))).toBe(true)
})

it('drops actions after the earlier kill achieved by filling a gap', () => {
  const team = ['1001', '1505'].map((id, slot) => ({ ...createDefaultMemberBuild(slot, id), level: 60 }))
  const steps: RotationStep[] = [0, 32, 64].map((startTick, index) => ({
    id: `detective_${index}`, slot: 0, actionId: '1001_10012102_ChargeAttack', startTick, timeBasis: 'display',
  }))
  const settings = { mode: 'single' as const, stopAtKill: true }
  const firstAttack = replayRotation(team, steps.slice(0, 1), enemy, formula, steps[1].startTick - 1,
    { ...settings, stopAtKill: false })
  const target = { ...enemy, maxHp: Math.floor(firstAttack.totalDamage) + 1 }
  const timeline = replayRotation(team, steps, target, formula, 96, settings)
  const initial: StrategySimulationResult = {
    steps: steps.slice(0, timeline.events.length), timeline, rotationSettings: settings, ruleHits: {},
    strategy: { id: 'baseline', name: '', description: '', targetDurationSec: timeline.totalSeconds, rules: [], archetype: 'custom' },
  }
  const result = compareCatalogInsertions(team, initial, target, formula)
  expect(result.timeline.enemyKill?.tick).toBeLessThan(initial.timeline.enemyKill?.tick ?? Infinity)
  expect(result.steps.map(({ id }) => id)).toEqual(result.timeline.events.map(({ stepId }) => stepId))
  expect(result.steps.some(({ id }) => id === steps[1].id)).toBe(false)
})
