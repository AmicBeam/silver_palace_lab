import type { ActionDef, WeaponResourceChange } from './types'
import { selectHits } from './actionHitSelection'

const alf = '1004'
const ref = (id: string) => `${alf}_${id}`
const dodgeId = ref('10046002_Dodge')
export const ALF_SLIDE = ref('10044001_SelfSkill')
export const ALF_SLIDE_DODGE = ref('10044001_flash_SelfSkill')
export const ALF_SLIDE_SWITCH = ref('10044001_switch_SelfSkill')
export const ALF_MORGANE_ENTRY = ref('10042011_morgane_ChainSkill')
const SLIDE_CONTACT_TICK = 3
const SLIDE_FIRST_SHOT_TICK = 5
export const ALF_CONTINUOUS_SHOT = ref('10042001_SelfSkill')
const leaveShotgun: WeaponResourceChange = { track: 'auxiliary', set: 0 }
const outsideShotgun: WeaponResourceChange = { track: 'auxiliary', max: 0 }
const insideShotgun: WeaponResourceChange = { track: 'auxiliary', min: 1 }
const reserveGain = (amount: number, tick: number): WeaponResourceChange => ({ track: 'primary', delta: amount, tick })
const fire = (tick: number): WeaponResourceChange[] => [
  { track: 'primary', min: 1, delta: -1, tick },
  { track: 'secondary', delta: 1, tick },
]
const enter = (tick: number): WeaponResourceChange[] => [outsideShotgun,
  { track: 'auxiliary', set: 1 }, ...fire(tick)]

type AlfAction = Pick<ActionDef, 'skillId' | 'name' | 'shortName' | 'skillType' | 'inputKey' | 'durationTicks' | 'weaponResources'> &
  Partial<Pick<ActionDef, 'requiresEnemyAttack' | 'requiredPrevSkillIds' | 'requiredPrevActionIds' | 'chargeTicks' | 'locksForeground' |
    'foregroundSwitchLockTicks' | 'iconUrl' | 'baseValidHitTimeSec' | 'hitstopSec' | 'durationSource'>>

const shotgun = (skillId: string, inputKey: string, shortName: string, durationTicks: number,
  weaponResources: WeaponResourceChange[], requiredPrevSkillIds?: string[]): AlfAction => ({
  skillId, name: `零号霰弹 · ${shortName}`, shortName, durationTicks, inputKey,
  skillType: 'SelfSkill', weaponResources, requiredPrevSkillIds,
  ...(skillId === '10042001' && { durationSource: 'unpacked_clock' }),
})

export function alfPublicActions(actions: readonly ActionDef[]): ActionDef[] {
  const templates = new Map(actions.filter(({ characterId }) => characterId === alf).map((action) => [action.id, action]))
  const create = (id: string, template: string, data: AlfAction): ActionDef => {
    const original = templates.get(ref(template))!
    const prev = data.requiredPrevSkillIds ?? []
    const hasPredecessor = prev.length > 0 || Boolean(data.requiredPrevActionIds?.length)
    return {
      ...original, durationSource: 'unpacked_estimate', ...data, id: ref(id), comboSource: 'dt_command',
      requiredPrevSkillIds: prev, isComboStarter: !hasPredecessor, enforceCombo: hasPredecessor,
      requiresEnemyAttack: data.requiresEnemyAttack ?? false,
      cooldownTicks: data.skillId === '10044001' ? original.cooldownTicks : 0,
      chargeTicks: data.chargeTicks, locksForeground: data.locksForeground,
      directHitTimings: undefined, estimatedDirectHits: undefined, hitTimingEstimated: data.skillId !== '10042001',
      buildupHitTicks: undefined,
      teamBuff: undefined, combatUnavailableReason: undefined,
      foregroundReleaseTicks: undefined, coaxialWindows: undefined,
    }
  }
  const normal = (stage: number, skillId: string, durationTicks: number, hitTick: number, prev?: string) =>
    create(`${skillId}_BasicAttack`, `${skillId}_BasicAttack`, {
      skillId, name: `普攻 A${stage}`, shortName: `A${stage}`, skillType: 'BasicAttack', inputKey: 'LMB', durationTicks,
      requiredPrevSkillIds: prev ? [prev] : [], weaponResources: [outsideShotgun, reserveGain(stage, hitTick)],
    })
  const headbutt: AlfAction = {
    skillId: '10042005', name: '空仓头槌', shortName: '头槌', inputKey: 'E / LMB', durationTicks: 9,
    baseValidHitTimeSec: 0.4, hitstopSec: 0.25,
    skillType: 'BasicAttack', weaponResources: [{ track: 'primary', max: 0 }, leaveShotgun],
  }
  const charge: AlfAction = {
    skillId: '10042002', name: '拙稚的一击', shortName: '拙稚的一击', inputKey: '长按 LMB / E', durationTicks: 21,
    baseValidHitTimeSec: 2.267, hitstopSec: 0.2,
    skillType: 'ChargeAttack', chargeTicks: 10,
    weaponResources: [leaveShotgun, { track: 'secondary', min: 6, set: 0, tick: 10 }],
  }
  const ultimate = templates.get(ref('10044002_Ultimate'))!
  const updated = [
    normal(1, '10041011', 4, 2), normal(2, '10041021', 7, 4, '10041011'), normal(3, '10041031', 9, 5, '10041021'),
    create('10044001_SelfSkill', '10044001_SelfSkill', {
      ...shotgun('10044001', 'E', '滑铲射击', 8, enter(5)), locksForeground: true,
    }),
    create('10041041_SelfSkill', '10044001_SelfSkill', shotgun('10041041', 'LMB', 'A3 衔接霰弹', 6, enter(3), ['10041031', '10041002'])),
    create('10042003_SelfSkill', '10044001_SelfSkill', shotgun('10042003', '长按 LMB', '长按进入霰弹', 8, enter(4))),
    create('10042001_SelfSkill', '10044001_SelfSkill', {
      ...shotgun('10042001', 'LMB / E', '连续射击', 4,
        [insideShotgun, ...fire(1)], ['10041041', '10042003', '10042001']),
      requiredPrevActionIds: [ALF_SLIDE],
      locksForeground: true, foregroundSwitchLockTicks: 4,
    }),
    create('10042005_BasicAttack', '10044001_SelfSkill', headbutt),
    create('10042002_ChargeAttack', '10041001_BasicAttack', charge),
    create('10042004_ChargeAttack', '10041001_BasicAttack', {
      ...charge, skillId: '10042004', name: '空仓蓄力射击', shortName: '蓄力射击', inputKey: '长按 LMB', durationTicks: 17, chargeTicks: 7,
      weaponResources: [{ track: 'primary', max: 0 }, { track: 'secondary', maxExclusive: 6 }, leaveShotgun],
    }),
    create('10041001_BasicAttack', '10041001_BasicAttack', {
      skillId: '10041001', name: '追击', shortName: '追击', inputKey: 'Shift 后 LMB', durationTicks: 13,
      skillType: 'BasicAttack', weaponResources: [leaveShotgun, reserveGain(1, 6)],
    }),
    create('10041002_BasicAttack', '10041001_BasicAttack', {
      skillId: '10041002', name: '化解反击', shortName: '化解反击', inputKey: '化解后 LMB', durationTicks: 12,
      skillType: 'BasicAttack', requiresEnemyAttack: true, weaponResources: [leaveShotgun, reserveGain(2, 5)],
    }),
    create('perfect_dodge', '10041001_BasicAttack', {
      skillId: '10041003', name: '闪避反击', shortName: '闪反', inputKey: 'Shift 后 LMB', durationTicks: 13,
      skillType: 'BasicAttack', requiresEnemyAttack: true, weaponResources: [leaveShotgun, reserveGain(2, 6)],
    }),
    create('10042011_ChainSkill', '10042011_ChainSkill', {
      skillId: '10042011', name: '防尘机匣', shortName: '奇袭', inputKey: '切人', durationTicks: 16,
      skillType: 'ChainSkill', weaponResources: [leaveShotgun, { track: 'primary', set: 6, tick: 8 }],
    }),
    { ...ultimate, skillId: '10043001', name: '启蒙焰火弹', hitTimingEstimated: true, buildupHitTicks: undefined,
      weaponResources: [leaveShotgun, { track: 'secondary' as const, set: 6, tick: 2 }] },
  ]
  const byId = new Map(updated.map((action) => [action.id, action]))
  const slideDodge: ActionDef = {
    id: dodgeId, skillId: '10046002', characterId: alf,
    name: '滑铲后前闪', shortName: '闪避', inputKey: 'Shift',
    skillType: 'Dodge', pipeline: 'normal_direct', element: '燃烧', isAssistantAttack: false,
    hitCount: 0, scalesLv1To20: [0], sourceIds: [],
    // The slide's Shift follow-up ends 0.3 s after the 0.6 s input, for a 0.9 s E-dodge.
    durationTicks: 3, durationSource: 'unpacked_estimate', baseValidHitTimeSec: 0, hitstopSec: 0,
    staminaCost: 20, staminaThreshold: 1, cooldownTicks: 0,
    reactorCost: 0, ultCost: 0, reactorGain: 0, ultGain: 0, stunGain: 0, resonanceGain: 0,
    requiresStunned: false, isComboStarter: false, enforceCombo: true,
    requiredPrevSkillIds: ['10044001'],
    followUpWindows: { [ALF_SLIDE]: { start: 6, end: 9, preferred: 6 } },
    inputBranchReason: '滑铲自动首枪后按 Shift，退出零号霰弹状态',
    weaponResources: [leaveShotgun], comboSource: 'dt_command', iconUrl: '',
  }
  return [...actions.map((action) => byId.get(action.id) ?? action),
    ...updated.filter(({ id }) => !templates.has(id)), slideDodge]
}

export function addAlfSlideVariants(actions: ActionDef[]): ActionDef[] {
  const dodge = actions.find(({ id }) => id === dodgeId)!
  const dodgeTick = dodge.followUpWindows![ALF_SLIDE].preferred
  return actions.flatMap((action) => action.id === ALF_SLIDE ? [action, {
    ...action,
    id: ALF_SLIDE_DODGE,
    name: '零号霰弹 · 滑铲前闪', shortName: 'E闪', inputKey: 'E → Shift',
    durationTicks: dodgeTick + dodge.durationTicks,
    baseValidHitTimeSec: (dodgeTick + dodge.durationTicks) / 10,
    staminaCost: dodge.staminaCost, staminaThreshold: dodge.staminaThreshold, dodgeStaminaSpendTick: dodgeTick,
    weaponResources: [...(action.weaponResources ?? []), { ...leaveShotgun, tick: dodgeTick }],
    coaxialWindows: undefined, foregroundReleaseTicks: undefined, switchTimingEstimated: false,
  }, {
    ...selectHits(action, action.directHitTimings!, [[0, SLIDE_CONTACT_TICK]]),
    id: ALF_SLIDE_SWITCH,
    name: '滑铲 · 开镜前切人', shortName: '滑铲切人', inputKey: 'E → 切人',
    durationTicks: SLIDE_CONTACT_TICK, durationSource: 'unpacked_clock',
    baseValidHitTimeSec: SLIDE_CONTACT_TICK / 10, hitstopSec: 0,
    weaponResources: [outsideShotgun, { track: 'primary', min: 1 }],
    coaxialWindows: undefined, foregroundReleaseTicks: undefined, locksForeground: true,
  }] : [action])
}

export function addAlfMorganeEntry(action: ActionDef): ActionDef[] {
  if (action.id !== ref('10042011_ChainSkill')) return [action]
  return [action, {
    ...action,
    id: ALF_MORGANE_ENTRY,
    name: '防尘机匣 · 摩戈自动切入',
    shortName: '自动奇袭',
    inputKey: '摩戈 Q 自动切入',
    inputBranchReason: '摩戈 Q 结束自动切入阿芙时消耗摩戈的反应釜，0.2 秒可脱手',
    foregroundReleaseTicks: 2,
    switchTimingEstimated: false,
  }]
}

export function alfSlideSwitchWarning(offset: number, staying: boolean): string | undefined {
  if (staying) return '滑铲切人须衔接队友动作'
  if (offset >= SLIDE_FIRST_SHOT_TICK) return '已错过滑铲后的开镜前切人窗口'
}

export function isAlfSlideSwitchWindow(offset: number): boolean {
  return offset >= SLIDE_CONTACT_TICK && offset < SLIDE_FIRST_SHOT_TICK
}

export function canStartAlfSlideSwitch(startTick: number, switchReadyTick: number, staying: boolean): boolean {
  return staying && switchReadyTick < startTick + SLIDE_FIRST_SHOT_TICK
}
