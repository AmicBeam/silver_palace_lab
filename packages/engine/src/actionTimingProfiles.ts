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

export function getProfileDurationTicks(action: ActionDef, config: FormulaConfig) {
  const profile = actionTimingProfiles[action.id]
  if (profile?.durationFrames !== undefined) return toReadyTick(withSelfHitstop(profile, profile.durationFrames, config))
}

/** Same-character input lock. Explicit cancel routes retain their own verified windows. */
export function getContinuationReadyTicks(previous: ActionDef | undefined, next: ActionDef | undefined,
  config: Pick<FormulaConfig, 'includeHitstopInDuration'>,
) {
  if (!previous || !next || previous.characterId !== next.characterId || next.followUpWindows?.[previous.id] ||
      next.canWeaveIntoBasic || (next.skillType !== 'BasicAttack' && next.skillType !== 'ChargeAttack' && next.skillType !== 'SelfSkill')) return 0
  const profile = actionTimingProfiles[previous.id]
  const group = skillGroups[next.skillId]
  const until = group && profile?.lockFrames?.[group]
  return profile && until ? toReadyTick(withSelfHitstop(profile, until, config)) : 0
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
  }
}

/** Probe only the distinct additional unlock times for the same-character actions in search. */
export function getContinuationOffsets(previous: ActionDef | undefined, actions: readonly ActionDef[], config: FormulaConfig) {
  if (!previous || !actionTimingProfiles[previous.id]?.lockFrames) return []
  return new Set(actions.map((next) => getContinuationReadyTicks(previous, next, config)).filter(Boolean))
}
