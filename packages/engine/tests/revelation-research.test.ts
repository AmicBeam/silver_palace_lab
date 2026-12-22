import { expect, it } from 'vitest'
import {
  ENEMY_MAP, REVELATION_RESEARCH_TERMS, computeTeamStats, createDefaultFormulaConfig, createDefaultMemberBuild,
  getRevelationResearchEffects, normalizeRevelationResearch, rankLoadoutForSlot, revelationResearchSignature,
  formatRevelationResearchRank, getRevelationResearchLevels, getRevelationResearchSkillBonus,
  createStarterPlayerBox, ensureDefaultBoxOwnership, getStandardRevelation, REVELATIONS, REVELATION_MAP,
  simulateTimeline, revelationResearchAlternatives, equipGear, getEquippedGear, getStandardSuitGear, optimizeFromPlayerBox,
} from '../src'
import type { OwnedRevelationItem, RevelationResearch, TeamMemberBuild } from '../src'

const enemy = ENEMY_MAP.get('dummy_zero_def')!
const config = createDefaultFormulaConfig()
const steps = [{ id: 'basic', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }]
const member = { ...createDefaultMemberBuild(0, '1001'), revelationId: '72500019' }

it('supports four distinct slots with decoded numeric values', () => {
  const unknownOverride = { id: 'flatAtk', level: 4, baseValue: 999 }
  const research = normalizeRevelationResearch([
    unknownOverride,
    { id: 'flatAtk', level: 1 },
    { id: 'defPct', level: 9 },
    { id: 'allSkillLevels', level: 4 },
    { id: 'atkPct', level: 4 },
  ])
  expect(REVELATION_RESEARCH_TERMS).toHaveLength(22)
  expect([0, 1, 2, 3, 4].map(formatRevelationResearchRank)).toEqual(['基础', '+1', '+2', '+3', '+4'])
  expect(research).toEqual([
    { id: 'flatAtk', level: 4 }, null, { id: 'defPct', level: 4 }, { id: 'allSkillLevels', level: 3 },
  ])
  expect(getRevelationResearchEffects(research).map(({ amount }) => amount)).toEqual([85, 0.34, 3])
  expect(revelationResearchSignature(research)).toBe(revelationResearchSignature(research.toReversed()))
})

it('propagates fixed sourced percentages to the panel and ignores an obsolete single note', () => {
  const numbers = (build: TeamMemberBuild) => computeTeamStats([build], enemy).members.get(0)!.stats
  const research: RevelationResearch = [
    { id: 'flatAtk', level: 4 }, { id: 'atkPct', level: 4 },
    { id: 'stunDmgBonus', level: 2 }, { id: 'defPct', level: 4 },
  ]
  const old = { ...member, revelationAffixId: '2' }
  const base = numbers(member)
  const edited = numbers({ ...old, revelationResearch: research })
  expect(numbers(old)).toEqual(base)
  expect(edited.flatAtk - base.flatAtk).toBeCloseTo(85)
  expect(edited.atkPct - base.atkPct).toBeCloseTo(0.34)
  expect(edited.stunDmgBonus - base.stunDmgBonus).toBeCloseTo(0.204)
  expect(edited.defPct - base.defPct).toBeCloseTo(0.34)
  expect(numbers({ ...old, revelationResearch: [] })).toEqual(base)
  expect(numbers({ ...old, revelationResearch: research, revelationId: null }))
    .toEqual(numbers({ ...member, revelationId: null }))
})

it('settles all 17 numeric notes at each public enhancement and all five skill notes', () => {
  const stats = (revelationResearch?: RevelationResearch) => computeTeamStats([{ ...member, revelationResearch }], enemy).members.get(0)!.stats
  const base = stats()
  const increments = {
    flatHp: 178, flatAtk: 17, flatDef: 12, hpPct: .068, atkPct: .068, defPct: .068,
    critRate: .0816, critDmg: .1632, ampRate: .0816, ampMult: .1632,
    basicDmg: .0952, chargeDmg: .0952, skillDmg: .0952, ultDmg: .0952, chainDmg: .0952,
    stunDmgBonus: .068, ultChargeEff: .102,
  } as const
  for (const [key, increment] of Object.entries(increments) as [keyof typeof increments, number][]) {
    expect(getRevelationResearchLevels(key)).toEqual([0, 1, 2, 3, 4])
    for (const level of getRevelationResearchLevels(key)) {
      const research = [{ id: key, level }]
      expect(stats(research)[key] - base[key]).toBeCloseTo(increment * (level + 1), 7)
    }
  }
  for (const skill of ['basic', 'skill', 'ultimate', 'chain'] as const) {
    const id = `${skill}Level`
    expect(getRevelationResearchLevels(id)).toEqual([1, 2, 3])
    expect(getRevelationResearchSkillBonus([{ id, level: 3 }, { id: 'allSkillLevels', level: 2 }], skill)).toBe(5)
  }
})

it('ignores legacy overrides and uses the public test table values', () => {
  const research = [
    { id: 'critDmg', level: 3 }, { id: 'ampRate', level: 4, baseValue: 4 },
    { id: 'atkPct', level: 4, baseValue: 2.8 }, { id: 'skillDmg', level: 0 },
  ]
  expect(getRevelationResearchEffects(research).map(({ label }) => label)).toEqual([
    '暴击伤害 +65.28%', '谐振暴击 +40.8%', '攻击力百分比 +34%', '技能伤害 +9.52%',
  ])
})

it('models all five qualities and one fixed substat for each normal revelation', () => {
  expect(REVELATIONS.filter(({ level }) => level === 1)).toHaveLength(29)
  expect([...REVELATION_MAP.values()].filter(({ level }) => level === 1)).toHaveLength(145)
  const silver = getStandardRevelation('72500026', 3)!
  expect(silver).toMatchObject({ id: '72300026', rarity: 3, level: 1, affixId: 9261,
    mainStat: { key: 'ultChargeEff', value: 0.147 },
    substats: [{ key: 'defPct', levels: [0.024, 0.0384, 0.0528, 0.0672, 0.0816, 0.096] }] })
  expect(getStandardRevelation('72500009')?.mainStat).toMatchObject({ key: 'atkPct', value: 0.14 })

  const panel = computeTeamStats([{ ...member, revelationId: silver.id, revelationStudyLevels: [5, 5, 5] }], enemy)
    .members.get(0)!.stats
  const without = computeTeamStats([{ ...member, revelationId: null }], enemy).members.get(0)!.stats
  expect(panel.defPct - without.defPct).toBeCloseTo(0.096)

})

it('retains research while selecting the configured quality', () => {
  const box = createStarterPlayerBox()
  const research = [{ id: 'flatAtk', level: 4 }]
  const old: typeof box = { ...box, id: 'box_migration_test', schemaVersion: 2, revelations: [
    { uid: 'r_all_72500026', revelationId: '72500026', studyLevels: [4, 2, 3], research },
    { uid: 'current', revelationId: '72500025', studyLevels: [5, 0, 0], research },
  ] }
  const migrated = ensureDefaultBoxOwnership(old)
  expect(migrated.schemaVersion).toBe(box.schemaVersion)
  expect(box.quickGearRarity).toBe(3)
  expect(box.quickGearLevel).toBe(60)
  expect(box.revelationResearchLevel).toBeNull()
  const catalogue = box.revelations.filter(({ fixedRarity }) => !fixedRarity)
  expect(catalogue).toHaveLength(29)
  expect(catalogue.every(({ revelationId, studyLevels }) =>
    REVELATION_MAP.get(revelationId)?.rarity === 3 && studyLevels[0] === 5)).toBe(true)
  expect(migrated.revelations).toEqual([
    { ...old.revelations[0], revelationId: '72300026', studyLevels: [5, 0, 0] },
    { ...old.revelations[1], revelationId: '72300025' },
  ])
  expect(ensureDefaultBoxOwnership(migrated)).toEqual(migrated)
})

it('runs the shared Red Shoes effect when a normal variant is equipped', () => {
  const wearer = { ...createDefaultMemberBuild(0, '1501'), revelationId: '72200025' }
  const result = simulateTimeline([wearer], [
    { id: 'ult', slot: 0, actionId: '1501_15013001_Ultimate', startTick: 0 },
  ], { ...enemy, initialFullUlt: true }, config, 70)
  expect(result.warnings).toEqual([])
  expect(result.buffSpans.find(({ id }) => id === 'red_shoes_stacks')).toMatchObject({ sourceName: '红舞鞋' })
})

it('uses the combined skill-level notes in the hit calculation only with an equipped revelation', () => {
  const lookup = (build: TeamMemberBuild) => simulateTimeline([build], steps, enemy, config).events[0].breakdown.effectiveScale
  const revelationResearch = [{ id: 'basicLevel', level: 2 }, { id: 'allSkillLevels', level: 1 }]
  const base = { ...member, skillLevels: { ...member.skillLevels, basic: 7 } }
  expect(lookup({ ...base, revelationResearch })).toBe(lookup(member))
  expect(lookup({ ...member, revelationResearch })).toBeGreaterThan(lookup(member))
  expect(lookup({ ...member, revelationId: null, revelationResearch })).toBe(lookup({ ...member, revelationId: null }))
})

it('uses the effective basic attack level for every execution hit and its resonance buildup', () => {
  const alf = createDefaultMemberBuild(0, '1004')
  const execute = (basic: number, revelationResearch: RevelationResearch = [], revelationId: string | null = '72500018') => {
    const build = { ...alf, skillLevels: { ...alf.skillLevels, basic }, revelationId, revelationResearch }
    const step = { id: 'execute', slot: 0, actionId: '1004_10045001_Execution', startTick: 0 }
    const result = simulateTimeline([build], [step], enemy, config, 0, false, { startInStun: true })
    expect(result.warnings).toEqual([])
    const event = result.events[0]
    return {
      damage: event.directHits!.map(hit => hit.nonCritDamage),
      buildup: event.resonanceBuildup!.hits.map(hit => hit.gain),
    }
  }
  const five = execute(5)
  const eight = execute(8)
  const all = [{ id: 'allSkillLevels', level: 3 }]
  expect(eight.damage).toHaveLength(3)
  expect(eight.damage[0]).toBeGreaterThan(five.damage[0])
  expect(eight.buildup[0]).toBeGreaterThan(five.buildup[0])
  expect(execute(5, all)).toEqual(eight)
  expect(execute(5, [{ id: 'basicLevel', level: 3 }])).toEqual(eight)
  expect(execute(5, [...all, { id: 'basicLevel', level: 2 }])).toEqual(execute(10))
  expect(execute(5, [{ id: 'skillLevel', level: 3 }])).toEqual(five)
  expect(execute(5, all, null)).toEqual(execute(5, [], null))
})

it('ranks the best available research even when a teammate wears that revelation', () => {
  const revelationId = '72500026'
  const occupied: OwnedRevelationItem = { uid: 'occupied', revelationId, studyLevels: [3, 0, 0],
    research: [{ id: 'flatAtk', level: 4 }, { id: 'atkPct', level: 4 }] }
  const spare: OwnedRevelationItem = { ...occupied, uid: 'spare', research: [{ id: 'atkPct', level: 1 }] }
  const teammate = { ...createDefaultMemberBuild(1, '1004'), revelationId, revelationStudyLevels: occupied.studyLevels, revelationResearch: occupied.research?.toReversed() }
  const result = rankLoadoutForSlot({
    team: [member, teammate], slot: 0, steps, enemy, formulaConfig: config, endTick: 40,
    ownedRevelations: [occupied, spare],
    suitInventory: { mode: 'quick', availableSuitIds: [], exactGears: [] },
  })!
  const expected = simulateTimeline([{ ...member, revelationId, revelationStudyLevels: occupied.studyLevels, revelationResearch: occupied.research }, teammate],
    steps, enemy, config, 40).dps
  expect(result.revelations.find(({ id }) => id === revelationId)).toMatchObject({ research: occupied.research, dps: expected, stockIssue: undefined })
})

it('locks revelation rankings and automatic recommendations to the equipped quality, including with warehouse stock', () => {
  const equipped = { ...member, revelationId: '72300026', revelationStudyLevels: [5, 0, 0] as [number, number, number] }
  const stock = createStarterPlayerBox().revelations.map((item) => ({
    ...item, revelationId: getStandardRevelation(item.revelationId, 5)!.id,
  }))
  const result = rankLoadoutForSlot({
    team: [equipped], slot: 0, steps, enemy, formulaConfig: config, endTick: 40, ownedRevelations: stock,
  })!
  expect(result.revelations).toHaveLength(29)
  expect(result.revelations.every(({ rarity }) => rarity === 3)).toBe(true)
  expect(result.revelations.find(({ id }) => id === equipped.revelationId)).toMatchObject({ isCurrent: true })
  expect(REVELATION_MAP.get(result.bestLoadout.revelationId!)?.rarity).toBe(3)
})

it('uses the equipped rarity for owned catalogue families in a quick warehouse', () => {
  const equipped = { ...member, revelationId: '72500009' }
  const studyLevels: OwnedRevelationItem['studyLevels'] = [5, 0, 0]
  const ownedRevelations = [
    { uid: 'family', revelationId: '72300026', studyLevels },
    { uid: 'fixed', revelationId: '72300025', studyLevels, fixedRarity: true },
  ]
  const input = {
    team: [equipped], slot: 0, steps, enemy, formulaConfig: config, endTick: 40, ownedRevelations,
    suitInventory: { mode: 'quick' as const, availableSuitIds: [], exactGears: [] },
  }
  const quick = rankLoadoutForSlot(input)!
  expect(quick.revelations.find(({ id }) => id === '72500026')).toMatchObject({
    rarity: 5, stockIssue: undefined, studyLevels,
  })
  expect(quick.revelations.find(({ id }) => id === '72500025')?.stockIssue).toBeDefined()
  const exact = rankLoadoutForSlot({ ...input, suitInventory: { ...input.suitInventory, mode: 'exact' } })!
  expect(exact.revelations.find(({ id }) => id === '72500026')?.stockIssue).toBeDefined()
})

it('ranks research replacements at the occupied slots’ current levels and replays the displayed result', () => {
  const research = [{ id: 'flatAtk', level: 1 }, { id: 'critDmg', level: 3 }, null, { id: 'basicLevel', level: 1 }]
  const team = [{ ...member, revelationResearch: research }]
  const args = { team, slot: 0, steps, enemy, formulaConfig: config, endTick: 40 }
  const result = rankLoadoutForSlot(args)!
  expect(result.researchNotes).toHaveLength(22)
  expect(result.researchNotes.some(({ id }) => id === 'ultChargeEff')).toBe(true)
  const flatAtk = result.researchNotes.find(({ id }) => id === 'flatAtk')!
  expect(flatAtk).toMatchObject({ rankLabel: '+1', label: '固定攻击力 +34', slot: 0, isCurrent: true })
  const attack = result.researchNotes.find(({ id }) => id === 'atkPct')!
  expect(attack.isCurrent).toBe(false)
  expect(attack.research).toEqual(research.map((entry, index) =>
    index === attack.slot ? { id: 'atkPct', level: entry!.level } : entry))
  expect(attack.dps).toBe(simulateTimeline([{ ...team[0], revelationResearch: attack.research }],
    steps, enemy, config, 40).dps)
  expect(result.researchNotes.find(({ id }) => id === 'basicLevel')).toMatchObject({ rankLabel: '+1', slot: 3, isCurrent: true })
  expect(rankLoadoutForSlot({ ...args, warehouseResearchLevel: null })!.researchNotes).toEqual(result.researchNotes)
  expect(revelationResearchAlternatives(undefined, 0).find(({ entry }) => entry.id === 'flatAtk')?.entry.level).toBe(0)
})

it('scores automatic loadouts at the current note levels, including when the warehouse copy has stronger notes', () => {
  const revelationResearch = [{ id: 'flatHp', level: 1 }, null, { id: 'defPct', level: 2 }, null]
  const equipped = { ...member, revelationId: '72500008', revelationResearch }
  const loadout = { team: [equipped], slot: 0, steps, enemy, formulaConfig: config, endTick: 40 }
  const stocked = { uid: 'stock', revelationId: '72500019', studyLevels: [5, 0, 0] as [number, number, number],
    research: [{ id: 'atkPct', level: 4 }] }
  const result = rankLoadoutForSlot({ ...loadout, ownedRevelations: [stocked] })!
  const best = result.bestLoadout
  expect(best.improved).toBe(true)
  expect(best.revelationResearch?.map((entry) => entry?.level ?? null)).toEqual([1, null, 2, null])
  expect(result.revelations.find(({ id }) => id === stocked.revelationId)?.research).toEqual(stocked.research)
  expect(best.combinedDps).toBe(simulateTimeline([{ ...equipped, ...best }], steps, enemy, config, 40).dps)
  const empty = rankLoadoutForSlot({ ...loadout, team: [{ ...equipped, revelationResearch: undefined }],
    ownedRevelations: [stocked] })!
  expect(empty.researchNotes).toEqual([])
  expect(empty.bestLoadout.revelationResearch).toBeUndefined()
})

it('shows unowned equipment as a trial and excludes it from automatic selection', () => {
  const unarmed = { ...member, motiveId: null, revelationId: null, suitId: null, suitPieceCount: 0, gearIds: [] }
  const args = { team: [unarmed], slot: 0, steps, enemy, formulaConfig: config, endTick: 40,
    ownedRevelations: [], suitInventory: { mode: 'quick' as const, availableSuitIds: [], exactGears: [] } }
  const empty = rankLoadoutForSlot({ ...args, ownedMotives: [] })!
  expect(empty.motives.some(({ deltaDps, stockIssue }) => deltaDps > 0 && stockIssue === '仓库未拥有此动机')).toBe(true)
  expect(empty.suits.every(({ stockIssue }) => stockIssue === '仓库未拥有此套装')).toBe(true)
  expect(empty.revelations.every(({ stockIssue }) => stockIssue === '仓库无同星级启示')).toBe(true)
  expect(empty.bestLoadout.improved).toBe(false)

  const stock = [{ uid: 'owned', motiveId: '12051001', refinement: 1 }]
  const available = rankLoadoutForSlot({ ...args, ownedMotives: stock })!
  expect(available.motives.filter(({ stockIssue }) => !stockIssue).map(({ id }) => id)).toEqual(['12051001'])
  expect(available.bestLoadout).toMatchObject({ motiveId: '12051001', revelationId: null, suitId: null, improved: true })
})

it('searches with the warehouse note enhancement, gear quality, and refinement', () => {
  const box = createStarterPlayerBox()
  box.revelations = box.revelations.filter(({ fixedRarity }) => !fixedRarity)
  box.loadoutPresets = []
  box.characters = box.characters.filter(({ characterId }) => characterId === '1001')
  box.motives = box.motives.slice(0, 1)
  box.availableSuitIds = box.availableSuitIds.slice(0, 1)
  box.availableCatalystIds = []
  const search = (level: number | null, quickGearRefinement?: number) => optimizeFromPlayerBox({
    box: { ...box, revelationResearchLevel: level, quickGearRefinement }, enemyId: enemy.id,
    lockedCharacterIds: ['1001'], bannedCharacterIds: [], topK: 1,
    enforceUniqueGear: true, formulaConfig: config, duration: 6,
  }).candidates[0]
  const plain = search(null)
  const startingLevel = search(0)
  const enhanced = search(4, 3)
  expect(plain.team[0].revelationResearch).toBeUndefined()
  expect(startingLevel.team[0].revelationResearch?.some((entry) => entry?.level === 0)).toBe(true)
  expect(enhanced.team[0].revelationResearch?.some((entry) => entry?.level === 4)).toBe(true)
  expect(enhanced.timeline.dps).toBeGreaterThan(startingLevel.timeline.dps)
  expect(startingLevel.timeline.dps).toBeGreaterThan(plain.timeline.dps)
  expect(REVELATION_MAP.get(enhanced.team[0].revelationId!)?.rarity).toBe(3)
  expect(enhanced.team[0].revelationStudyLevels).toEqual([5, 0, 0])
  expect(getEquippedGear(plain.team[0]).map(({ refinement }) => refinement)).toEqual([0, 0, 0, 0])
  expect(getEquippedGear(enhanced.team[0]).map(({ rarity, level, refinement }) => [rarity, level, refinement])).toEqual(
    [[3, 60, 3], [3, 60, 3], [3, 60, 3], [3, 60, 3]],
  )
}, 25_000)


it('uses the matching pieces in an exact inventory even when the pieces are worn by a teammate', () => {
  const main = { ...member }
  const teammate = createDefaultMemberBuild(1, '1004')
  equipGear(main, getStandardSuitGear('1', 4, 3, 60))
  const target = getStandardSuitGear('2', 4, 3, 60)
  equipGear(teammate, target)
  const result = rankLoadoutForSlot({
    team: [main, teammate], slot: 0, steps, enemy, formulaConfig: config, endTick: 40,
    suitInventory: {
      mode: 'exact', availableSuitIds: [], exactGears: target.map(({ id }) => ({ uid: id, gearId: id })),
    },
  })!
  expect(result.suits.find(({ id }) => id === '2')?.stockIssue).toBeUndefined()
  expect(result.suits.find(({ id }) => id === '3')?.stockIssue).toBeTruthy()
})
