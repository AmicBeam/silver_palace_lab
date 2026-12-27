import { CHARACTER_MAP } from './catalog'
import { clamp } from './fixed'
import type { ActionDef, RotationResourceState, RotationStartResources, TeamMemberBuild, WeaponResourceChange, WeaponResourceTrack } from './types'

const tracks = ['primary', 'secondary', 'auxiliary', 'reserve'] as const

export function weaponResourceWarning(
  action: ActionDef,
  values: Record<WeaponResourceTrack, number>,
): string | undefined {
  const isQuenched = values.primary > 1e-8
  if (action.ashleyMode === 'flare' && !isQuenched) return '需处于淬火状态'
  if (action.ashleyMode === 'normal' && isQuenched) return '淬火状态下须使用对应动作'

  const definition = CHARACTER_MAP.get(action.characterId)?.weaponResource
  const names = { primary: definition?.name, secondary: definition?.secondaryName, auxiliary: definition?.auxiliaryName, reserve: definition?.reserveName }
  for (const { track, min, max, maxExclusive } of action.weaponResources ?? []) {
    if (action.id === '1509_15094001_SelfSkill' && track === 'primary' && values.reserve > 0) continue
    const value = values[track]
    if (action.characterId === '1004' && track === 'auxiliary') {
      if (min !== undefined && value < min) return '需处于零号霰弹状态'
      if (max !== undefined && value > max) return '零号霰弹状态下须使用对应动作'
    }
    const current = track === 'primary' && definition?.mode === 'ammo' ? Math.floor(value + 1e-8) : value
    const name = names[track] ?? '武器资源'
    if (min !== undefined && current + 1e-8 < min) return `${name}不足（${Number(current.toFixed(1))}/${min}）`
    if (maxExclusive !== undefined && current >= maxExclusive) {
      return `起手${name}为 ${Number(current.toFixed(3))}，要求低于 ${maxExclusive}`
    }
    if (max !== undefined && current > max + 1e-8) return `需${name}降至 ${max}`
  }
}

export function createWeaponResources(team: TeamMemberBuild[], initial?: RotationStartResources, carried?: RotationResourceState,
  onChange?: (slot: number, track: WeaponResourceTrack, tick: number, before: number, after: number) => void,
) {
  const values = { primary: [0, 0, 0, 0], secondary: [0, 0, 0, 0], auxiliary: [0, 0, 0, 0], reserve: [0, 0, 0, 0] }
  const maxima = { primary: [0, 0, 0, 0], secondary: [0, 0, 0, 0], auxiliary: [0, 0, 0, 0], reserve: [0, 0, 0, 0] }
  const rates = { primary: [0, 0, 0, 0], secondary: [0, 0, 0, 0], auxiliary: [0, 0, 0, 0], reserve: [0, 0, 0, 0] }
  const regenSuppressedUntil = { primary: [0, 0, 0, 0], secondary: [0, 0, 0, 0], auxiliary: [0, 0, 0, 0], reserve: [0, 0, 0, 0] }
  const auxiliaryForeground = [0, 0, 0, 0]
  const auxiliaryBackstage = [0, 0, 0, 0]
  for (const member of team) {
    const resource = CHARACTER_MAP.get(member.characterId ?? '')?.weaponResource
    if (!resource || member.slot < 0 || member.slot > 3) continue
    const { slot } = member
    values.primary[slot] = resource.initial
    values.secondary[slot] = resource.secondaryInitial ?? 0
    values.auxiliary[slot] = resource.auxiliaryInitial ?? 0
    maxima.primary[slot] = resource.max
    maxima.secondary[slot] = resource.secondaryMax ?? 0
    maxima.auxiliary[slot] = resource.auxiliaryMax ?? 0
    maxima.reserve[slot] = resource.reserveMax ?? 0
    rates.primary[slot] = resource.regenPerSec
    rates.secondary[slot] = resource.secondaryRegenPerSec ?? 0
    auxiliaryForeground[slot] = resource.auxiliaryRegenPerSec ?? 0
    auxiliaryBackstage[slot] = resource.auxiliaryBackstageRegenPerSec ?? auxiliaryForeground[slot]
    if (member.characterId === '1501' && member.constellation >= 3) values.secondary[slot] = maxima.secondary[slot]
    if (member.characterId === '1011' && member.constellation >= 1) rates.primary[slot] = 0
    const custom = initial?.[member.characterId ?? '']
    for (const track of tracks) {
      const value = carried?.[slot]?.[track] ?? custom?.[track]
      if (value !== undefined && Number.isFinite(value)) values[track][slot] = clamp(value, 0, maxima[track][slot])
    }
  }

  let tick = 0
  const tinsleySlot = team.find((member) => member.characterId === '1509')?.slot
  if (tinsleySlot !== undefined && values.primary[tinsleySlot] === 3 &&
      carried?.[tinsleySlot]?.reserve === undefined && initial?.['1509']?.reserve === undefined) {
    values.reserve[tinsleySlot] = 1
  }
  const faessySlot = team.find((member) => member.characterId === '1014')?.slot
  const alfSlot = team.find((member) => member.characterId === '1004')?.slot
  let currentSlot: number | undefined
  const pending: { tick: number; slot: number; change: WeaponResourceChange }[] = []

  function advance(toTick: number) {
    const elapsed = (toTick - tick) / 10
    if (elapsed <= 0) return
    for (const track of tracks) {
      values[track] = values[track].map((value, slot) => clamp(value + rates[track][slot] *
        Math.max(0, toTick - Math.max(tick, regenSuppressedUntil[track][slot])) / 10, 0, maxima[track][slot]))
    }
    tick = toTick
  }

  function applyChange(slot: number, tick: number, { track, delta = 0, set }: WeaponResourceChange) {
    const before = values[track][slot]
    const after = clamp(set ?? before + delta, 0, maxima[track][slot])
    values[track][slot] = after
    if (slot === tinsleySlot && track === 'primary') {
      if (before < 3 && after === 3) values.reserve[slot] = 1
      if (after === 0 && values.reserve[slot] === 0) clearTrack(slot, 'auxiliary')
    }
    if (slot === alfSlot && track === 'primary' && after === 0) clearTrack(slot, 'auxiliary')
    if (before !== after) onChange?.(slot, track, tick, before, after)
  }

  function advanceThrough(toTick: number, snapshot?: (tick: number) => void) {
    while (pending.length && pending[0].tick <= toTick) {
      const next = pending.shift()!
      advance(next.tick)
      applyChange(next.slot, next.tick, next.change)
      snapshot?.(next.tick)
    }
    advance(toTick)
  }

  function apply(action: ActionDef, slot: number, start: number, duration: number) {
    if (slot === faessySlot) {
      const idle = /^101410110[234]$/.test(action.skillId)
      rates.primary[slot] = idle ? 15 : 0
      regenSuppressedUntil.primary[slot] = idle ? start + duration : 0
    }
    const suppressedTrack = action.suppressRegenTrack ?? (action.characterId === '1011' && action.hitCount > 0 ? 'primary' : undefined)
    if (suppressedTrack) {
      const suppressed = regenSuppressedUntil[suppressedTrack]
      suppressed[slot] = Math.max(suppressed[slot], start + duration)
    }
    for (const change of action.weaponResources ?? []) {
      if (change.delta === undefined && change.set === undefined) continue
      pending.push({ tick: start + Math.min(duration, change.tick ?? 0), slot, change })
    }
    pending.sort((a, b) => a.tick - b.tick)
    advanceThrough(start)
  }

  function clearTrack(slot: number, track: WeaponResourceTrack) {
    values[track][slot] = 0
    for (let index = pending.length - 1; index >= 0; index--) {
      if (pending[index].slot === slot && pending[index].change.track === track) pending.splice(index, 1)
    }
  }

  function expireTrack(slot: number, track: WeaponResourceTrack, at: number) {
    for (let index = pending.length - 1; index >= 0; index--) {
      const entry = pending[index]
      if (entry.slot === slot && entry.change.track === track && entry.change.set === 0) pending.splice(index, 1)
    }
    pending.push({ tick: at, slot, change: { track, set: 0 } })
    pending.sort((a, b) => a.tick - b.tick)
  }

  function valueAt(track: WeaponResourceTrack, slot: number, target: number): number {
    let value = values[track][slot]
    let at = tick
    const regen = rates[track][slot] / 10
    const max = maxima[track][slot]
    const since = (end: number) => Math.max(0, end - Math.max(at, regenSuppressedUntil[track][slot]))
    for (const { tick: next, slot: nextSlot, change } of pending) {
      if (next > target) break
      if (nextSlot !== slot || change.track !== track) continue
      value = clamp(change.set ?? (clamp(value + since(next) * regen, 0, max) + (change.delta ?? 0)), 0, max)
      at = next
    }
    return clamp(value + since(target) * regen, 0, max)
  }

  function ratesAt(at: number) {
    return {
      primary: rates.primary.map((rate, slot) => at < regenSuppressedUntil.primary[slot] ? 0 : rate),
      secondary: rates.secondary.map((rate, slot) => at < regenSuppressedUntil.secondary[slot] ? 0 : rate),
      auxiliary: rates.auxiliary.map((rate, slot) => at < regenSuppressedUntil.auxiliary[slot] ? 0 : rate),
      reserve: rates.reserve,
    }
  }

  function setActiveSlot(activeSlot: number) {
    if (alfSlot !== undefined && currentSlot === alfSlot && activeSlot !== alfSlot) clearTrack(alfSlot, 'auxiliary')
    if (tinsleySlot !== undefined && currentSlot === tinsleySlot && activeSlot !== tinsleySlot) clearTrack(tinsleySlot, 'auxiliary')
    if (faessySlot !== undefined && currentSlot === faessySlot && activeSlot !== faessySlot) rates.primary[faessySlot] = 0
    currentSlot = activeSlot
    rates.auxiliary = auxiliaryBackstage.map((rate, slot) => slot === activeSlot ? auxiliaryForeground[slot] : rate)
  }

  setActiveSlot(team.find((member) => member.characterId)?.slot ?? 0)
  return { values, maxima, rates, apply, applyChange, advanceThrough, setActiveSlot, valueAt, ratesAt, clearTrack, expireTrack }
}

export function advanceWeaponResource(values: number[], rates: number[], maxima: number[], elapsed: number): number[] {
  return values.map((value, slot) => clamp(value + rates[slot] * elapsed, 0, maxima[slot]))
}
