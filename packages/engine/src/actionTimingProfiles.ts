import raw from './data/release-action-timing.json'
import type { ActionDef, FormulaConfig } from './types'

interface ActionTimingProfile {
  durationFrames?: number
  lockFrames?: Record<string, number>
  // Frame, configured self hitstop in seconds, and the public attack-effect row.
  hitstop?: [number, number, string][]
  chargeTicks?: number
  coaxialWindows?: [number, number][]
  hitFrames?: number[]
  spawnFrames?: number[]
}

const profiles = raw as unknown as {
  actions: Readonly<Partial<Record<string, ActionTimingProfile>>>
  skillGroups: Readonly<Partial<Record<string, string>>>
}
const { actions: actionTimingProfiles, skillGroups } = profiles

function withSelfHitstop(profile: ActionTimingProfile, frames: number, config: Pick<FormulaConfig, 'includeHitstopInDuration'>) {
  if (!config.includeHitstopInDuration || !profile.hitstop) return frames
  const freezes = new Map<number, number>()
  for (const [frame, seconds] of profile.hitstop) {
    if (frame < frames) freezes.set(frame, Math.max(seconds, freezes.get(frame) ?? 0))
  }
  return frames + [...freezes.values()].reduce((sum, seconds) => sum + seconds * 60, 0)
}

function toReadyTick(frames: number) {
  return Math.ceil(frames / 6 - 1e-9)
}

function getProfileTicks(profile: ActionTimingProfile, frames: number): [plain: number, withHitstop: number] {
  return [toReadyTick(frames), toReadyTick(withSelfHitstop(profile, frames, { includeHitstopInDuration: true }))]
}

const timingTicks = new Map(Object.entries(actionTimingProfiles).flatMap(([id, profile]) => profile
  ? [[id, {
    duration: profile.durationFrames === undefined ? undefined : getProfileTicks(profile, profile.durationFrames),
    locks: new Map(Object.entries(profile.lockFrames ?? {}).map(([group, until]) => [group, getProfileTicks(profile, until)])),
  }] as const] : []))

export function getProfileDurationTicks(action: ActionDef, config: FormulaConfig) {
  return timingTicks.get(action.id)?.duration?.[config.includeHitstopInDuration ? 1 : 0]
}

/** Same-character input lock. Explicit cancel routes retain their own verified windows. */
export function getContinuationReadyTicks(previous: ActionDef | undefined, next: ActionDef | undefined,
  config: Pick<FormulaConfig, 'includeHitstopInDuration'>,
) {
  if (!previous || !next || previous.characterId !== next.characterId || next.followUpWindows?.[previous.id] ||
      next.canWeaveIntoBasic || (next.skillType !== 'BasicAttack' && next.skillType !== 'ChargeAttack' && next.skillType !== 'SelfSkill')) return 0
  const group = skillGroups[next.skillId]
  if (!group) return 0
  return timingTicks.get(previous.id)?.locks.get(group)?.[config.includeHitstopInDuration ? 1 : 0] ?? 0
}

export function applyActionTimingPreset(action: ActionDef): ActionDef {
  const profile = actionTimingProfiles[action.id]
  if (!profile) return action
  const packets = action.directHitTimings ?? action.estimatedDirectHits
  const directHitTimings = profile.hitFrames && packets?.length === profile.hitFrames.length
    ? profile.hitFrames.map((frame, index) => ({ ...packets[index], tick: Math.round(frame / 6) }))
    : undefined
  return {
    ...action,
    ...(profile.durationFrames !== undefined && {
      durationTicks: toReadyTick(profile.durationFrames),
      baseValidHitTimeSec: profile.durationFrames / 60,
      durationSource: 'unpacked_clock',
      durationTimingEstimated: Boolean(profile.hitstop?.length),
    }),
    ...(profile.chargeTicks !== undefined && {
      chargeTicks: profile.chargeTicks,
      coaxialWindows: profile.coaxialWindows,
      foregroundReleaseTicks: undefined,
      switchTimingEstimated: false,
    }),
    ...(directHitTimings && { directHitTimings, estimatedDirectHits: undefined, hitTimingEstimated: false }),
    ...(profile.spawnFrames && { hitSpawnTicks: profile.spawnFrames.map(toReadyTick) }),
  }
}

/** Probe only the distinct additional unlock times for the same-character actions in search. */
export function getContinuationOffsets(previous: ActionDef | undefined, config: FormulaConfig, after: number) {
  const locks = previous && timingTicks.get(previous.id)?.locks
  if (!locks?.size) return []
  const index = config.includeHitstopInDuration ? 1 : 0
  return new Set([...locks.values()].map((value) => value[index]).filter((value) => value > after))
}
