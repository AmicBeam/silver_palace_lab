import { describe, expect, it } from 'vitest'
import type { TeamMemberBuild } from '../src'
import {
  ACTION_MAP, CATALYSTS, CHARACTER_MAP, ENEMY_MAP, GEAR_PIECES, MOTIVE_MAP, MOTIVES, RELEASE_ROSTER,
  REVELATIONS, REVELATION_ENCHANTMENT_POOLS, REVELATION_MAP, SUITS, clearUnsupportedRevelation, computeTeamStats,
  createDefaultFormulaConfig, createDefaultMemberBuild, createStarterPlayerBox, ensureDefaultBoxOwnership,
  equipGear, getBaseSkillLevel, getCharacterBreakOptions, getEquippedGear, getMotiveBaseStats, getMotiveSubstats,
  getRevelationResearchEffects, getStandardSuitGear, getTalentNodes, rankLoadoutForSlot, refineGear, resolveOwnedGear,
  replayRotation, simulateTimeline, withMaxUnlockedTalents,
} from '../src'

const config = createDefaultFormulaConfig()
const enemy = ENEMY_MAP.get('dummy_zero_def')!

describe('1.0.0.17 loadouts', () => {
  it('uses public book IDs and their current combat affixes', () => {
    expect(REVELATIONS).toHaveLength(29)
    expect(REVELATION_MAP.size).toBe(145)
    expect([...REVELATION_MAP.values()].every(({ level, substats }) => level === 1 && substats.length === 1)).toBe(true)
    expect(REVELATION_MAP.get('72500009')).toMatchObject({ name: '最后一叶', affixId: 9091 })
    expect(REVELATION_MAP.get('72500015')).toMatchObject({ name: '卑鄙者的王冠', affixId: 9112,
      mainStat: { key: 'atkPct', value: 0.14 }, substats: [{ key: 'ultChargeEff' }] })
    expect(REVELATION_MAP.get('72500026')).toMatchObject({ name: '银中剑', affixId: 9261 })
    const box = { ...createStarterPlayerBox(), mode: 'exact' as const, revelations: [
      { uid: 'copy', revelationId: '72500009', studyLevels: [2, 0, 0] as [number, number, number] },
    ] }
    expect(ensureDefaultBoxOwnership(box).revelations).toEqual(box.revelations)
  })

  it('treats checked-in three-substat book IDs as unequipped and excludes them from both inventories', () => {
    const legacyId = '72705155'
    expect(REVELATION_MAP.has(legacyId)).toBe(false)
    const build: TeamMemberBuild = { ...createDefaultMemberBuild(0, '1001'),
      revelationId: legacyId, revelationStudyLevels: [5, 5, 5], revelationResearch: [{ id: 'atkPct', level: 4 }] }
    const cleaned = clearUnsupportedRevelation(build)
    expect(cleaned).toMatchObject({ revelationId: null, revelationStudyLevels: [0, 0, 0] })
    expect(cleaned.revelationResearch).toBeUndefined()
    expect(computeTeamStats([build], enemy).members.get(0)!.stats)
      .toEqual(computeTeamStats([cleaned], enemy).members.get(0)!.stats)
    const box = createStarterPlayerBox()
    const revelations = [{ uid: 'legacy-copy', revelationId: legacyId, studyLevels: [5, 5, 5] as [number, number, number] }]
    for (const mode of ['quick', 'exact'] as const) {
      expect(ensureDefaultBoxOwnership({ ...box, mode, revelations }).revelations).toEqual([])
    }
  })

  it('uses the actual breakthrough row and the public combat positions', () => {
    const build = { ...createDefaultMemberBuild(0, '1001'), level: 20, motiveId: null }
    const panel = (breakStage?: number) => computeTeamStats([{ ...build, breakStage }], enemy).members.get(0)!.stats
    expect(panel(0).baseAtk).toBeCloseTo(116.5016, 4)
    expect(panel().baseAtk).toBe(panel(0).baseAtk)
    expect(panel(1).baseAtk).toBeCloseTo(147.5744, 4)
    expect(CHARACTER_MAP.get('1004')).toMatchObject({ roleTag: '谐振输出' })
    expect(CHARACTER_MAP.get('1006')).toMatchObject({ roleTag: '谐振压制' })
    expect(RELEASE_ROSTER.find(({ id }) => id === '1014')?.roleTags).toEqual(['生存治疗'])
  })

  it('applies a previously missing permanent motive effect and the corrected Alf awakening', () => {
    const direct = { ...createDefaultMemberBuild(0, '1502'), motiveId: '12044006', motiveRefinement: 1 }
    const without = { ...direct, motiveId: null }
    const allDamage = (member: TeamMemberBuild) => computeTeamStats([member], enemy).members.get(0)!.stats.allDmg
    expect(allDamage(direct) - allDamage(without)).toBeCloseTo(0.18)
    const alf = { ...createDefaultMemberBuild(0, '1004'), constellation: 4, motiveId: null }
    const result = simulateTimeline([alf], [{ id: 'chain', slot: 0, actionId: '1004_10042011_ChainSkill', startTick: 0 }],
      enemy, { ...config, initialReactorEnergy: 100 }, 50)
    expect(result.warnings).toEqual([])
    expect(result.buffSpans.find(({ name }) => name === '无字的空白')).toMatchObject({
      summary: '谐振暴击+7%', startTick: 0, endTick: 160,
    })
  })

  it('evaluates the published values of both kinds of notes', () => {
    expect(Object.values(REVELATION_ENCHANTMENT_POOLS).flat()).toHaveLength(55)
    expect(getRevelationResearchEffects([
      { id: 'flatHp', level: 4 }, { id: 'ampMult', level: 4 }, { id: 'chargeDmg', level: 2 },
      { id: 'allSkillLevels', level: 3 },
    ]).map(({ amount }) => amount)).toEqual([890, 0.816, 0.2856, 3])
  })

  it('preserves refinements in panels and owned copies', () => {
    expect(GEAR_PIECES).toHaveLength(1280)
    const warehouse = createStarterPlayerBox()
    expect(warehouse.quickGearRefinement).toBe(0)
    expect(ensureDefaultBoxOwnership({ ...warehouse, quickGearRefinement: undefined }).quickGearRefinement).toBe(0)
    expect(ensureDefaultBoxOwnership({ ...warehouse, quickGearRefinement: 3 }).quickGearRefinement).toBe(3)
    const book = createDefaultMemberBuild(0, '1001')
    const slots = getStandardSuitGear('1')
    const neck = slots.find(({ slot }) => slot === '项链')!
    const refined = refineGear(neck, 5)
    expect(neck.sub).toContainEqual({ key: 'atkPct', value: 0.15 })
    expect(refined.sub).toContainEqual({ key: 'atkPct', value: 0.3 })
    expect(resolveOwnedGear({ uid: 'copy', gearId: neck.id, refinement: 5 })).toEqual(refined)
    equipGear(book, slots)
    const startingAtk = computeTeamStats([book], enemy).members.get(0)!.stats.atkPct
    equipGear(book, [...slots.filter((piece) => piece !== neck), refined])
    expect(getEquippedGear(book)[1]).toEqual(refined)
    expect(computeTeamStats([book], enemy).members.get(0)!.stats.atkPct - startingAtk).toBeCloseTo(0.15)
  })

  it('uses actual talent prerequisites and adds research after the manual limit', () => {
    const member: TeamMemberBuild = { ...createDefaultMemberBuild(0, '1004'), level: 40, breakStage: 2 }
    expect(getCharacterBreakOptions(40)).toEqual([2, 3])
    expect(getBaseSkillLevel(member, 'skill')).toBe(3)
    const allNodes = getTalentNodes(member)
    expect(allNodes.find(({ id }) => id === 10)?.active).toBe(true)
    expect(allNodes.find(({ id }) => id === 11)?.active).toBe(false)
    member.talentNodeIds = [7, 8, 9, 10]
    const edited = getTalentNodes(member)
    expect(edited.find(({ id }) => id === 5)?.active).toBe(true)
    expect(edited.find(({ id }) => id === 6)?.active).toBe(false)
    expect(getTalentNodes({ ...member, enableTalents: false }).find(({ id }) => id === 10)?.active).toBe(false)
    expect(CHARACTER_MAP.get('1004')!.talentAttributes.ampRate).toEqual([0.036, 0.036])
  })

  it('uses independent motive progression and current catalyst and roster inventories', () => {
    expect(MOTIVES).toHaveLength(72)
    expect(CATALYSTS).toHaveLength(21)
    expect(RELEASE_ROSTER).toHaveLength(21)
    expect(new Set(CHARACTER_MAP.keys())).toEqual(new Set(RELEASE_ROSTER.map(({ id }) => id)))
    const motive = MOTIVE_MAP.get('12051001')!
    expect(getMotiveBaseStats(motive, 80, 7).atk).toBe(551.25)
    expect(getMotiveBaseStats(motive, 80, 6).atk).toBeLessThan(551.25)
    expect(getMotiveBaseStats(motive, 80)).toEqual(getMotiveBaseStats(motive, 80, 6))
    expect(getMotiveBaseStats(motive, 60)).toEqual(getMotiveBaseStats(motive, 60, 4))
    expect(getMotiveSubstats(motive, 5)).toEqual([{ key: 'atkPct', value: 0.32 }])
  })

  it('applies the new ultimate outfit without mutating the configured team', () => {
    expect(SUITS).toHaveLength(16)
    const member = {
      ...createDefaultMemberBuild(0, '1501'), suitId: '13', revelationId: '72500025',
      skillLevels: { basic: 10, skill: 10, ultimate: 10, chain: 10 },
    }
    const before = JSON.stringify(member)
    const result = simulateTimeline([member], [
      { id: 'q', slot: 0, actionId: '1501_15013001_Ultimate', startTick: 0 },
    ], { ...enemy, initialFullUlt: true }, config, 100)
    expect(result.warnings).toEqual([])
    expect(result.buffSpans.some(({ id }) => id === 'fire_and_embers')).toBe(true)
    expect(result.buffSpans.find(({ id }) => id === 'red_shoes_stacks')?.summary).toContain('燃烧伤害')
    expect(JSON.stringify(member)).toBe(before)
  })

  it('updates matched per-hit damage curves without replacing their recorded positions', () => {
    const action = ACTION_MAP.get('1007_10071141_BasicAttack')!
    expect(action.scalesLv1To20[9]).toBeCloseTo(0.8745, 5)
    expect(action.directHitTimings!.map((hit) => hit.scales[9]).reduce((sum, scale) => sum + scale, 0))
      .toBeCloseTo(0.8745, 5)
    const timings = action.directHitTimings!
    expect(timings.map((hit) => hit.tick)).toEqual(timings.map((hit) => hit.tick).sort((a, b) => a - b))
    expect(action.buildupHits?.map((hit) => hit[1])).toEqual([84, 84, 84])
    expect(action.stunGain).toBe(84)
    expect(timings.reduce((sum, hit) => sum + (hit.reactorGain ?? 0), 0)).toBeCloseTo(action.reactorGain, 5)
    expect(action.reactorGain).toBeCloseTo(5.0001, 5)
  })

  it('can compare a refined owned outfit without mutating the equipped copy', () => {
    const member = createDefaultMemberBuild(0, '1001')
    const pieces = getStandardSuitGear('15')
    const result = rankLoadoutForSlot({
      team: [member], slot: 0, steps: [
        { id: 'basic', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 },
      ], enemy, formulaConfig: config, endTick: 40,
      suitInventory: { mode: 'exact', availableSuitIds: [], exactGears: pieces.map((piece) => ({
        uid: piece.id, gearId: piece.id, refinement: 5,
      })) },
    })
    const suit = result!.suits.find(({ id }) => id === '15')
    expect(suit?.stockIssue).toBeUndefined()
    expect(suit?.gearRefinements).toEqual({ 头部: 5, 项链: 5, 副武器: 5, 饰品: 5 })
    expect(member.gearRefinements).toBeUndefined()
  })

  it('ranks a single mixed outfit from owned pieces and includes it in the combined loadout', () => {
    const member = { ...createDefaultMemberBuild(0, '1001'), gearIds: [], suitId: null, suitPieceCount: 0 }
    const head = getStandardSuitGear('1')[0]
    const necklace = refineGear(getStandardSuitGear('1')[1], 5)
    const weapon = refineGear(getStandardSuitGear('15')[2], 3)
    const accessories = [getStandardSuitGear('1')[3], refineGear(getStandardSuitGear('13')[3], 5)]
    const steps = [{ id: 'basic', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }]
    const score = (gear: typeof accessories) => {
      const build = { ...member }
      equipGear(build, gear)
      return simulateTimeline([build], steps, enemy, config, 40).dps
    }
    const exactGears = [head, necklace, weapon, ...accessories].map(({ id, refinement }) => ({ uid: id, gearId: id, refinement }))
    const result = rankLoadoutForSlot({ team: [member], slot: 0, steps, enemy, formulaConfig: config, endTick: 40,
      ownedMotives: [], ownedRevelations: [], suitInventory: { mode: 'exact', availableSuitIds: [], exactGears } })!
    const mixed = result.suits.filter(({ id }) => id === 'mixed')
    expect(mixed).toHaveLength(1)
    expect(mixed[0].stockIssue).toBeUndefined()
    expect(mixed[0].dps).toBe(Math.max(...accessories.map((accessory) => score([head, necklace, weapon, accessory]))))
    expect(result.bestLoadout).toMatchObject({ suitId: null, gearIds: mixed[0].gearIds, combinedDps: mixed[0].dps, improved: true })
    expect(result.bestLoadout.gearRefinements).toMatchObject({ 项链: 5, 副武器: 3 })
  })

  it('uses every unlocked talent for the loadout ranking baseline', () => {
    const member = { ...createDefaultMemberBuild(0, '1001'), level: 60 }
    const edited = { ...member, talentNodeIds: [5] }
    const steps = [{ id: 'basic', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }]
    const fullDps = simulateTimeline([member], steps, enemy, config, 40).dps
    expect(fullDps).toBeGreaterThan(simulateTimeline([edited], steps, enemy, config, 40).dps)
    expect(rankLoadoutForSlot({
      team: [edited], slot: 0, steps, enemy, formulaConfig: config, endTick: 40,
    })?.baselineDps).toBe(fullDps)
    expect(edited.talentNodeIds).toEqual([5])
  })

  it('compares personal DPS with the same character in the baseline replay', () => {
    const member = { ...createDefaultMemberBuild(0, '1001'), motiveId: '12051002' }
    const teammate = createDefaultMemberBuild(1, '1009')
    const steps = [
      { id: 'detective-basic', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 },
      { id: 'teammate-basic', slot: 1, actionId: '1009_10091011_BasicAttack', startTick: 20 },
    ]
    const team = [member, teammate]
    const options = { team, slot: 0, steps, enemy, formulaConfig: config, endTick: 60 }
    const personalDps = (builds: TeamMemberBuild[]) => {
      const result = replayRotation(builds.map(withMaxUnlockedTalents), steps, enemy, config, options.endTick)
      expect(result.slotDamage[1]).toBeGreaterThan(0)
      return result.slotDamage[0] / result.totalSeconds
    }
    const result = rankLoadoutForSlot(options)!
    const candidate = result.motives.find(({ id }) => id === '12051001')!
    const changed = [{ ...member, motiveId: candidate.id, motiveRefinement: candidate.refinement }, teammate]

    expect(result.motives.find(({ isCurrent }) => isCurrent)?.personalPctOfBaseline).toBe(100)
    expect(candidate.personalPctOfBaseline).toBe(Number((100 * personalDps(changed) / personalDps(team)).toFixed(1)))
    expect(candidate.personalPctOfBaseline).not.toBe(candidate.pctOfBaseline)

    const noPersonalDamage = rankLoadoutForSlot({ ...options, steps: steps.slice(1) })!
    expect(noPersonalDamage.baselineDps).toBeGreaterThan(0)
    expect(noPersonalDamage.motives.find(({ isCurrent }) => isCurrent)?.personalPctOfBaseline).toBeNull()
  })
})
