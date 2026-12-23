import { ACTION_MAP, CHARACTER_MAP, REACTOR_MAX } from './catalog'
import type { CharacterComboGuide } from './characterCombos'
import { getActionResonanceGain } from './rotationStatistics'
import {
  ASHLEY_FINISHER_ID, ASHLEY_QUENCH_ACTION_ID, getEffectiveDurationTicks, simulateTimeline,
} from './timeline'
import type { TimelineCarryover } from './timeline'
import { getComboActionDurationTicks, getForegroundReleaseTicks } from './timelineTiming'
import type { CursorHudState, EnemyDef, FormulaConfig, RotationResourceState, RotationStep, TeamMemberBuild } from './types'

export function previewCharacterCombo(
  guide: CharacterComboGuide, member: TeamMemberBuild, enemy: EnemyDef, formula: FormulaConfig,
  options?: { fullOnly?: boolean; effectiveSkillLevel?: number },
) {
  const character = CHARACTER_MAP.get(member.characterId!)!
  const first = guide.actions[0]
  const finisher = first.id === ASHLEY_FINISHER_ID
  const execution = first.skillType === 'Execution'
  const conditional = first.requiresEnemyAttack || first.skillType === 'Parry' || first.inputKey.startsWith('Shift')
  const description = execution ? '从可处决窗口起手' : finisher ? '从淬火状态起手'
    : first.skillType === 'ChainSkill' ? '前台角色满 100 点反应釜能量时，切入该角色发动'
    : conditional ? '需要对应的闪避、化解或敌方动作' : undefined
  const requiredConstellation = Math.max(0, ...guide.actions.map((action) => action.requiredConstellation ?? 0))
  const team = [{ ...member, slot: 0, constellation: Math.max(member.constellation, requiredConstellation) }]
  const config = { ...formula, initialRotationResources: { [character.id]: {
    ultimate: finisher || guide.actions.some((action) => action.ultCost > 0) ? character.ultMax : 0,
    reactor: guide.actions.some((action) => action.reactorCost > 0) ? REACTOR_MAX : 0,
    ...guide.opening,
  } } }
  let carryover: TimelineCarryover | undefined
  let initialResources: RotationResourceState | undefined
  if (finisher) {
    const action = ACTION_MAP.get(ASHLEY_QUENCH_ACTION_ID)!
    simulateTimeline(team, [{ id: 'quench', slot: 0, actionId: action.id, startTick: 0 }], enemy, config,
      getEffectiveDurationTicks(action, config) + 1, false, {
        effectiveSkillLevel: options?.effectiveSkillLevel,
        captureCarryover: (state) => { carryover = state },
        captureResources: (_, end) => { initialResources = end },
      })
  }
  const replay = { startInStun: execution, carryover, initialResources, effectiveSkillLevel: options?.effectiveSkillLevel }
  const opening = simulateTimeline(team, [], enemy, config, 0, false, replay)
  const read = (hud: CursorHudState) => [
    { name: '绝技能量', value: hud.slotUlt[0] },
    { name: '反应釜', value: hud.slotReactor[0] },
    { name: character.weaponResource.name, value: hud.slotResource[0] },
    { name: character.weaponResource.secondaryName, value: hud.slotSecondaryResource[0] },
    { name: character.weaponResource.auxiliaryName, value: hud.slotAuxiliaryResource[0] },
    { name: character.weaponResource.reserveName, value: hud.slotReserveResource[0] },
    { name: '战术耐力', value: hud.teamStamina },
  ]
  const initial = read(opening.snapshots[0])
  const starting = initial.filter(({ name }) => name && name !== '战术耐力')
  const openingBuffs = new Set(opening.buffSpans.map(({ id }) => id))
  const steps: RotationStep[] = []
  let tick = 0
  let lastLingeringHit = 0
  const prefixes = []
  for (const [index, action] of guide.actions.entries()) {
    if (action.gunaPractice) {
      const previous = guide.actions[index - 1]
      const window = previous.gunaPracticeWindow
      if (window) {
        const start = steps[index - 1].startTick
        tick = Math.max(start + window.startTick, Math.min(tick, start + window.endTick - 1))
      }
    }
    steps.push({ id: `combo_${index}`, slot: 0, actionId: action.id, startTick: tick })
    if (action.hitsContinueAfterAction) {
      lastLingeringHit = Math.max(lastLingeringHit, tick + (action.directHitTimings?.at(-1)?.tick ?? 0))
    }
    tick += getComboActionDurationTicks(action, config, guide.actions[index + 1])
    if (options?.fullOnly && index < guide.actions.length - 1) continue
    let ultimateGain = 0
    let ultimateCost = 0
    const result = simulateTimeline(team, steps, enemy, config, lastLingeringHit, false, {
      ...replay,
      onUltimateEnergyChange: (slot, delta) => {
        if (slot !== 0) return
        ultimateGain += Math.max(0, delta)
        ultimateCost += Math.max(0, -delta)
      },
    })
    const end = result.snapshots.at(-1) ?? opening.snapshots[0]
    const last = result.events.at(-1)
    const releaseTick = last ? last.startTick + getForegroundReleaseTicks(ACTION_MAP.get(last.actionId), last.durationTicks) : 0
    const skillMultiplier = result.events.reduce((sum, event) => {
      if (event.warnings.length || event.breakdown.pipeline === 'heal') return sum
      if (event.directHits) return event.directHits.reduce((total, hit) => total + hit.effectiveScale, sum)
      return (ACTION_MAP.get(event.actionId)?.hitCount ?? 0) > 0 ? sum + event.breakdown.effectiveScale : sum
    }, 0)
    const stun = result.events.reduce((sum, event) => sum + event.stunApplied, 0)
    const resonance = result.events.reduce((sum, event) => sum + getActionResonanceGain(event), 0)
    const ratesAt = (ticks: number) => {
      const seconds = ticks / 10
      return {
        seconds,
        multiplierPerSecond: seconds ? skillMultiplier / seconds : 0,
        stunPerSecond: seconds ? stun / seconds : 0,
        resonancePerSecond: seconds ? resonance / seconds : 0,
        ultimatePerSecond: seconds ? ultimateGain / seconds : 0,
      }
    }
    const warning = result.events.find(({ warnings }) => warnings.length)?.warnings[0]
    prefixes.push({
      name: action.shortName,
      timing: [
        { label: '不合轴', ...ratesAt(last?.endTick ?? result.totalTicks) },
        { label: '合轴', ...ratesAt(releaseTick) },
      ],
      damage: result.totalDamage,
      ultimateGain, ultimateCost,
      resources: read(end).map(({ name, value }, i) => ({ name, delta: value - initial[i].value }))
        .filter(({ name, delta }) => name && Math.abs(delta) >= 0.005),
      buffs: [...new Set(result.buffSpans.filter(({ id }) => !openingBuffs.has(id)).map(({ summary }) => summary))],
      warning,
    })
  }
  return { starting, prefixes, description }
}
