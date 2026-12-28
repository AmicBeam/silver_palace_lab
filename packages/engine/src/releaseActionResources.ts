import raw from './data/release-action-resources.json'
import publicCoaxialWindows from './data/release-coaxial-windows.json'
import publicUltimatePauses from './data/release-ultimate-pauses.json'
import type { ActionDef, WeaponResourceChange } from './types'

type HitResources = [id: number, reactor: number, ultimate: number, stun: number, resonanceByLevel: number[],
  damageByLevel: number[], pursuit: number]
type HealPacket = [id: number, scales: number[], flatValues: number[]]
const { actions: windowProfiles } = publicCoaxialWindows as {
  actions: Record<string, { windows?: number[][]; lockTicks?: number; releaseTicks?: number }>
}
const { profiles: ultimatePauseProfiles } = publicUltimatePauses as {
  profiles: Partial<Record<string, { frames: number[]; overlapFrames: number[] }>>
}
const profiles = raw as unknown as Record<string, {
  hits: HitResources[]
  castReactor?: number
  rollSugar?: { startFrame: number; endFrame: number; perSecond: number }
  quenchHit?: HitResources
  summonHit?: HitResources
  conditionalHit?: HitResources
  shields?: { scale: number[]; flat: number[] }[]
  vitality?: { costValue: number; costIntervalTicks: number; costPulseCount: number; heals: [HealPacket, HealPacket] }
  ticks?: number[]
  timingEstimated?: boolean
  clock?: Pick<ActionDef, 'durationTicks' | 'durationSource' | 'durationTimingEstimated' | 'cinematicPauseSec' | 'timeStopMaskTicks' | 'hitTimingClock' | 'hitsContinueAfterAction'>
    & Partial<Pick<ActionDef, 'baseValidHitTimeSec'>>
  coaxialWindows?: ActionDef['coaxialWindows']
  sourceIds?: ActionDef['sourceIds']
}>

export const gratiaShields = profiles['1502_15022011_SelfSkill'].shields!
export const ashleyQuenchHit = profiles['1501_15013001_Ultimate'].quenchHit!
export const rosyFlowerHit = profiles['1504_15041005_Ultimate'].summonHit!
export const gunaFireflyHit = profiles['1016_10164101_SelfSkill'].summonHit!
export const firthoVitality = profiles['1003_10032011_SelfSkill'].vitality!
export const grimmWarmupHit = profiles['1005_10053002_SelfSkill'].conditionalHit!
export const cordeliaTalentHit = profiles['1011_10111011_BasicAttack'].conditionalHit!
export const rexLightningHit = profiles['1503_15034031_SelfSkill'].conditionalHit!
export const cynthiaRollSweetnessHit = profiles['1505_15051041_BasicAttack'].conditionalHit!
export const cynthiaFinisherSweetnessHit = profiles['1505_15051051_BasicAttack'].conditionalHit!

export function cynthiaRollSugarChanges(durationTicks: number): WeaponResourceChange[] {
  const { startFrame, endFrame, perSecond } = profiles['1505_15051041_BasicAttack'].rollSugar!
  const framesPerTick = 6
  const startTick = Math.floor(startFrame / framesPerTick)
  const lastTick = Math.min(durationTicks, Math.ceil(endFrame / framesPerTick))
  return Array.from({ length: Math.max(0, lastTick - startTick) }, (_, index) => {
    const tick = startTick + index + 1
    const frames = Math.min(endFrame, tick * framesPerTick) - Math.max(startFrame, (tick - 1) * framesPerTick)
    return { track: 'primary', tick, delta: frames * (perSecond / 60) }
  })
}

export function annotateActionTiming(action: ActionDef): ActionDef {
  const profile = profiles[action.id]
  const windowId = /^1501_15014101_\d+shots_SelfSkill$/.test(action.id) ? '1501_15014101_SelfSkill'
    : action.characterId === '1507' && action.skillId === '15074001' ? '1507_15074001_SelfSkill'
      : action.id
  const timing = windowProfiles[windowId]
  const windows: ActionDef['coaxialWindows'] = timing?.windows?.map(([start, end]) => [start, end])
  // Public runtime frame mappings carry an explicit window array, which can be empty.
  const hasPublicFrames = profile?.coaxialWindows !== undefined
  const ultimatePause = action.skillType === 'Ultimate' ? ultimatePauseProfiles[action.skillId] : undefined
  return {
    ...action,
    ...(ultimatePause && {
      durationTicks: 0,
      durationSource: 'unpacked_clock',
      durationTimingEstimated: false,
      cinematicPauseSec: (ultimatePause.frames[1] - ultimatePause.frames[0]) / 60,
      timeStopMaskTicks: Math.floor((ultimatePause.overlapFrames[1] - ultimatePause.overlapFrames[0]) / 6),
    }),
    ...(windows && { coaxialWindows: windows, foregroundReleaseTicks: undefined }),
    ...(timing?.releaseTicks !== undefined && { foregroundReleaseTicks: timing.releaseTicks }),
    ...(timing?.lockTicks && { foregroundSwitchLockTicks: timing.lockTicks }),
    ...(action.hitCount > 0 && { hitTimingEstimated: profile?.timingEstimated ??
      (action.hitTimingEstimated ?? !hasPublicFrames) }),
    switchTimingEstimated: timing?.releaseTicks === undefined && !(windows ?? profile?.coaxialWindows)?.length,
  }
}

export function applyReleaseActionResources(action: ActionDef): ActionDef {
  const profile = profiles[action.id]
  if (!profile) return action
  const { hits, castReactor = 0, ticks, coaxialWindows, sourceIds, timingEstimated, clock } = profile
  if (!hits.length) {
    const packets = action.estimatedDirectHits ?? action.directHitTimings
    const directHitTimings = ticks && packets?.length === ticks.length
      ? packets.map((packet, index) => ({ ...packet, tick: ticks[index] })) : undefined
    return {
      ...action,
      ...clock,
      ...(coaxialWindows && { coaxialWindows }),
      ...(directHitTimings && { directHitTimings, estimatedDirectHits: undefined, hitTimingEstimated: timingEstimated }),
    }
  }
  const damageByLevel = (packets: HitResources[]) => action.scalesLv1To20.map((_, level) =>
    packets.reduce((sum, hit) => sum + (hit[5][level] ?? hit[5][0]), 0))
  const previousTimings = ticks?.map((tick) => ({ tick })) ??
    (action.directHitTimings?.length === hits.length ? action.directHitTimings : undefined)
  const hitPackets = hits.map(([damageId, reactorGain, ultGain, stunGain, , scales]) =>
    ({ damageId, reactorGain, ultGain, stunGain, scales }))
  const directHitTimings = previousTimings?.map((timing, index) => ({ ...timing, ...hitPackets[index] }))
  return {
    ...action,
    ...clock,
    hitCount: hits.length,
    ...(coaxialWindows && { coaxialWindows }),
    ...(sourceIds && { sourceIds }),
    ...(timingEstimated !== undefined && { hitTimingEstimated: timingEstimated }),
    scalesLv1To20: damageByLevel(hits),
    reactorGain: hits.reduce((sum, hit) => sum + hit[1], castReactor),
    ultGain: hits.reduce((sum, hit) => sum + hit[2], 0),
    stunGain: hits.reduce((sum, hit) => sum + hit[3], 0),
    stunHits: hits.map((hit) => hit[3]),
    resonanceGain: hits.reduce((sum, hit) => sum + hit[4][0], 0),
    resonanceByHitLevel: hits.map((hit) => hit[4]),
    buildupHits: hits.map((hit) => [hit[6], hit[4][0], hit[5][0]]),
    directHitTimings,
    estimatedDirectHits: directHitTimings?.length ? undefined : hitPackets,
  }
}


// The public profile records 20 bullets and a finisher at full resource. Partial sweeps use
// the same per-bullet packets and retain the finisher, with its offset estimated from the last shot.
export function addAshleySweepVariants(actions: ActionDef[]): ActionDef[] {
  const partialId = '1501_15014101_SelfSkill'
  const template = actions.find(({ id }) => id === partialId)!
  const full = actions.find(({ id }) => id === '1501_15014002_SelfSkill')!
  const fullHits = full.directHitTimings!
  const finisher = fullHits.at(-1)!
  return actions.flatMap((action) => {
    if (action.id === '1501_15011141_BasicAttack') {
      return [action, { ...action, id: '1501_15011141_quick_BasicAttack', name: '爆发普攻4 · 速接',
        shortName: '爆发A4·快', requiredConstellation: 1, requiredPrevSkillIds: ['15014201'],
        isComboStarter: false, enforceCombo: true }]
    }
    if (action.id !== partialId) return [action]
    return Array.from({ length: 14 }, (_, index): ActionDef => {
      const bullets = index + 6
      const shots = fullHits.slice(0, bullets)
      const finishTick = shots.at(-1)!.tick + finisher.tick - fullHits.at(-2)!.tick
      const hits = [...shots, { ...finisher, tick: finishTick }]
      const indices = [...shots.map((_, index) => index), fullHits.length - 1]
      return {
        ...template,
        id: index === 0 ? partialId : `1501_15014101_${bullets}shots_SelfSkill`,
        name: `机枪扫射 · ${bullets}发`, shortName: `扫射${bullets}发`,
        durationTicks: finishTick + full.durationTicks - finisher.tick,
        hitCount: hits.length, directHitTimings: hits, estimatedDirectHits: undefined, hitTimingEstimated: true,
        scalesLv1To20: full.scalesLv1To20.map((_, level) => hits.reduce((sum, hit) => sum + (hit.scales[level] ?? hit.scales[0]), 0)),
        reactorGain: hits.reduce((sum, hit) => sum + (hit.reactorGain ?? 0), 0),
        ultGain: hits.reduce((sum, hit) => sum + (hit.ultGain ?? 0), 0),
        stunGain: hits.reduce((sum, hit) => sum + (hit.stunGain ?? 0), 0),
        stunHits: hits.map((hit) => hit.stunGain ?? 0),
        resonanceGain: indices.reduce((sum, hit) => sum + full.buildupHits![hit][1], 0),
        resonanceByHitLevel: indices.map((hit) => full.resonanceByHitLevel![hit]),
        buildupHits: indices.map((hit) => full.buildupHits![hit]),
        sourceIds: indices.map((hit) => full.sourceIds[hit]),
        weaponResources: [{ track: 'auxiliary', min: Math.max(25, bullets * 4), maxExclusive: (bullets + 1) * 4 },
          ...shots.flatMap(({ tick }) => [{ track: 'auxiliary', delta: -4, tick }, { track: 'secondary', delta: 3, tick }] as const)],
      }
    })
  })
}
