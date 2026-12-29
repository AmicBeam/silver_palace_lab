import {
  CYNTHIA_AIR_ENHANCED, CYNTHIA_GROUND_ENHANCED, CYNTHIA_HIGHLIGHT_LEAP, CYNTHIA_LEAP, cynthiaLeapWindows,
} from './cynthiaLeaps'
import { cynthiaRollSugarChanges } from './releaseActionResources'
import type { ActionDef, WeaponResourceChange } from './types'

const gratiaLevelTwo = '1502_15022002_ChargeAttack'
const gratiaUltimate = '1502_15023001_Ultimate'
const gratiaFifthAttack = '1502_15021051_BasicAttack'
const gratiaShield = '1502_15022011_SelfSkill'
const gratiaFastShield = '1502_15022012_SelfSkill'
// Keep the original action ID so existing snapshots still refer to the same move.
const gratiaQuickCharge = '1502_15022002_after_q_ChargeAttack'
const gratiaShortCharge = '1502_15022002_short_ChargeAttack'

export function addGratiaChargeVariants(action: ActionDef): ActionDef[] {
  if (action.id !== gratiaLevelTwo) return [action]
  return [action, {
    ...action, id: gratiaQuickCharge, name: '衔接重击', shortName: '衔接重击', inputKey: 'Q、E 或 A5 后预输入长按 LMB',
    chargeTicks: 0, chargeStages: undefined, coaxialWindows: undefined, foregroundReleaseTicks: 2,
    isComboStarter: false, enforceCombo: true, requiredPrevSkillIds: [],
    requiredPrevActionIds: [gratiaUltimate, gratiaFifthAttack, gratiaShield, gratiaFastShield],
    inputBranchReason: '在绝技、流动之盾或 A5 收招时预输入长按普攻，直接进入重击出招',
  }, {
    ...action, id: gratiaShortCharge, name: '蓄力攻击 · 2级短蓄', shortName: '2级短蓄',
    chargeTicks: 8, chargeStages: undefined, coaxialWindows: undefined,
    inputBranchReason: '按住普攻，经蓄力过渡进入二级重击',
  }]
}

const dose = (min: number, tick = 0): WeaponResourceChange => ({ track: 'primary', min, delta: -min, tick })
const gain = (delta: number, tick: number, track: WeaponResourceChange['track'] = 'primary'): WeaponResourceChange =>
  ({ track, delta, tick })
const full = (set: number, tick: number, track: WeaponResourceChange['track'] = 'primary'): WeaponResourceChange =>
  ({ track, set, tick })

export function applyPublicSkillActions(actions: readonly ActionDef[]): ActionDef[] {
  const byId = new Map(actions.map((action) => [action.id, action]))
  const added: ActionDef[] = []
  const change = (id: string, patch: Partial<ActionDef>) => {
    byId.set(id, { ...byId.get(id)!, ...patch })
  }
  const add = (id: string, template: string, patch: Partial<ActionDef>) => {
    added.push({
      ...byId.get(template)!, id,
      durationSource: 'unpacked_estimate', baseValidHitTimeSec: 0, hitstopSec: 0, cooldownTicks: 0,
      directHitTimings: undefined, estimatedDirectHits: undefined, hitTimingEstimated: true, buildupHitTicks: undefined,
      chargeTicks: undefined, chargeStages: undefined, locksForeground: undefined,
      hitTimingClock: undefined, hitsContinueAfterAction: undefined, timeStopMaskTicks: undefined,
      foregroundReleaseTicks: undefined, coaxialWindows: undefined, cinematicPauseSec: undefined, teamBuff: undefined,
      stateGate: undefined, inputBranchReason: undefined, requiresEnemyAttack: undefined,
      followUpWindows: undefined, requiredPrevActionIds: undefined,
      isComboStarter: true, requiredPrevSkillIds: [], enforceCombo: false,
      ...patch,
    })
  }
  const follow = (...requiredPrevSkillIds: string[]) => ({ requiredPrevSkillIds, isComboStarter: false, enforceCombo: true })
  const perfectDodge = {
    name: '极限闪反', shortName: '极限闪反', inputKey: '极限闪避后 LMB',
    requiresEnemyAttack: true, inputBranchReason: '触发完美闪避后短按普攻',
  } as const
  const parryCounter = {
    name: '化解反击', shortName: '化解反击', inputKey: '化解后 LMB',
    requiresEnemyAttack: true, inputBranchReason: '成功化解后短按普攻',
  } as const
  const dashAttack = { name: '冲刺攻击', shortName: '冲刺攻击', inputKey: 'Shift 后 LMB' } as const

  change('1001_10011091_BasicAttack', { inputKey: '极限闪避后 LMB' })
  add('1002_10021091_BasicAttack', '1002_10021001_BasicAttack', {
    ...perfectDodge, skillId: '10021091', name: '极限闪反追击', shortName: '闪反追击',
    durationTicks: 17, weaponResources: [], // The runtime opens the combo window at frame 100.
  })
  for (const characterId of ['1001', '1002']) {
    const skillId = `${characterId}1003`
    add(`${characterId}_${skillId}_BasicAttack`, `${characterId}_${characterId}1011_BasicAttack`, {
      ...parryCounter, skillId, durationTicks: 8, weaponResources: [], hitTimingEstimated: false,
    })
  }
  change('1001_10017001_ChainSkill', { durationTicks: 15 })
  for (const id of ['1001_10012102', '1001_10012002', '1002_10022102', '1002_10022103']) {
    const action = byId.get(`${id}_ChargeAttack`)!
    change(action.id, { weaponResources: action.weaponResources?.map((resource) => (
      resource.track === 'secondary' && resource.delta === 1 ? { ...resource, delta: 2 } : resource
    )) })
  }

  const firthoAttacks = ['10031011', '10031021', '10031031', '10031041']
  firthoAttacks.forEach((skillId, index) => change(`1003_${skillId}_BasicAttack`, {
    weaponResources: [gain(index < 3 ? 0.5 : 1, [3, 5, 3, 11][index])],
    ...(index > 0 && follow(firthoAttacks[index - 1])),
  }))
  for (const [index, skillId] of ['10031053', '10031063'].entries()) {
    const name = `A${index + 5}`
    add(`1003_${skillId}_BasicAttack`, '1003_10031041_BasicAttack', {
      skillId, name: `普攻 ${name}`, shortName: name, durationTicks: 9, weaponResources: [gain(1, 5)],
      ...follow(index ? '10031053' : '10031041', ...(index ? [] : ['10032022', '10031063'])),
    })
  }
  change('1003_10032010_SelfSkill', { weaponResources: [dose(6)] })
  change('1003_10032011_SelfSkill', { weaponResources: [dose(18, 16)] })
  change('1003_10031101_ChainSkill', { skillId: '10032012' })
  add('1003_10031001_BasicAttack', '1003_10031011_BasicAttack', {
    ...dashAttack, skillId: '10031001', durationTicks: 9, durationSource: 'placeholder', weaponResources: [],
  })
  change('1003_perfect_dodge', { skillId: '10032022', requiresEnemyAttack: true, weaponResources: [gain(1.5, 5)] })
  add('1003_10032021_BasicAttack', '1003_10031011_BasicAttack', {
    skillId: '10032021', name: '化解反击', shortName: '化解反击', inputKey: '化解后 LMB', durationTicks: 8,
    requiresEnemyAttack: true, weaponResources: [gain(0.5, 5)],
  })

  const grimmAttacks = ['10051011', '10051021', '10051031', '10051041', '10051051']
  grimmAttacks.forEach((skillId, index) => change(`1005_${skillId}_BasicAttack`, {
    name: `普攻 A${index + 1}`, shortName: `A${index + 1}`,
    weaponResources: [gain([4, 4, 4, 8, 10][index], [4, 5, 5, 6, 12][index])],
    ...(index > 0 && follow(grimmAttacks[index - 1], ...(index === 3 ? ['10053002', '10052012', '10051004', '10052003'] : []))),
  }))
  change('1005_10052012_ChainSkill', { weaponResources: [full(60, 14)] })
  change('1005_10051001_BasicAttack', { name: '追击', shortName: '追击', inputKey: 'Shift 后 LMB', weaponResources: [gain(4, 4)] })
  change('1005_perfect_dodge', { skillId: '10052003', requiresEnemyAttack: true, weaponResources: [gain(4, 5)] })
  add('1005_10051004_BasicAttack', '1005_10051031_BasicAttack', {
    skillId: '10051004', name: '化解反击', shortName: '化解反击', inputKey: '化解后 LMB', durationTicks: 10,
    requiresEnemyAttack: true, weaponResources: [gain(4, 5)],
  })
  change('1005_10053002_SelfSkill', {
    name: '爆炸新闻', shortName: '爆炸新闻', weaponResources: [dose(30), gain(1, 5, 'secondary')], cooldownTicks: 0,
    stateGate: { id: 'grimm_follow_up', name: '爆炸新闻派生窗口', active: false },
  })
  add('1005_10053003_SelfSkill', '1005_10053002_SelfSkill', {
    skillId: '10053003', name: '爆炸新闻 · 持续追踪', shortName: '持续追踪', durationTicks: 11,
    weaponResources: [dose(30), gain(2, 7, 'secondary')],
    stateGate: { id: 'grimm_follow_up', name: '爆炸新闻派生窗口', active: true },
  })
  for (const [suffix, name] of [['standard', '蓄力拍摄'], ['perfect', '完美瞬间']]) {
    add(`1005_10054001_${suffix}_ChargeAttack`, '1005_10051011_BasicAttack', {
      skillId: '10054001', name, shortName: name, inputKey: suffix === 'perfect' ? '长按 LMB · 完美松手' : '长按 LMB',
      skillType: 'ChargeAttack',
      durationTicks: 23, chargeTicks: 13,
      weaponResources: [{ track: 'secondary', min: 3, set: 0, tick: 13 }],
    })
  }

  const lorinAttacks = ['10061011', '10061021', '10061031', '10061041', '10061051']
  lorinAttacks.forEach((skillId, index) => change(`1006_${skillId}_BasicAttack`, {
    weaponResources: [gain([2, 2, 10, 6, 20][index], [2, 4, 7, 3, 6][index], 'secondary')],
  }))
  for (const [skillId, next, parents] of [
    ['10066003', 'A3', ['10061011', '10061021', '10061051']],
    ['10066004', 'A5', ['10061031', '10061041', '10062002', '10063011', '10062004', '10063001', '10068011']],
  ] as const) {
    add(`1006_${skillId}_BasicAttack`, '1006_10061011_BasicAttack', {
      skillId, name: `摇闪 · 接 ${next}`, shortName: '摇闪', inputKey: 'Shift', durationTicks: 3,
      hitCount: 0, scalesLv1To20: [0], sourceIds: [], weaponResources: [], buildupHits: [],
      stunGain: 0, ultGain: 0, reactorGain: 0, resonanceGain: 0, ...follow(...parents),
    })
  }
  for (const [skillId, parents] of [['10061031', ['10061021', '10062002', '10066003']],
    ['10061051', ['10061041', '10066004']]] as const) {
    change(`1006_${skillId}_BasicAttack`, follow(...parents))
  }
  change('1006_10063011_SelfSkill', {
    name: '以退为进', shortName: '上勾拳', weaponResources: [{ track: 'secondary', min: 60, set: 0 }, gain(1, 8)],
  })
  add('1006_10062004_SelfSkill', '1006_10063011_SelfSkill', {
    skillId: '10062004', name: '银拳的重击', shortName: '银拳重击', inputKey: '长按 E',
    durationTicks: 25, weaponResources: [{ track: 'primary', min: 2, set: 0 }],
  })
  change('1006_10068011_Ultimate', { weaponResources: [gain(1, 4)] })
  change('1006_10069011_ChainSkill', { weaponResources: [full(60, 0, 'secondary')] })
  change('1006_perfect_dodge', { skillId: '10062003', requiresEnemyAttack: true, weaponResources: [gain(10, 5, 'secondary')] })
  add('1006_10061001_BasicAttack', '1006_10061011_BasicAttack', {
    ...dashAttack, skillId: '10061001', durationTicks: 9, durationSource: 'placeholder', weaponResources: [gain(5, 3, 'secondary')],
  })
  add('1006_10061003_BasicAttack', '1006_10061011_BasicAttack', {
    ...parryCounter, skillId: '10061003', durationTicks: 9, durationSource: 'placeholder', weaponResources: [gain(5, 3, 'secondary')],
  })

  const drunk = (active: boolean) => ({ id: 'argos_drunk', name: '醉意', active })
  const argosAttacks = ['10071011', '10071021', '10071031']
  argosAttacks.forEach((skillId, index) => change(`1007_${skillId}_BasicAttack`, {
    weaponResources: [gain(index + 1, [2, 5, 8][index])],
    ...(index > 0 && follow(argosAttacks[index - 1], ...(index === 2 ? ['10072101'] : ['10071001']))),
  }))
  change('1007_10071001_BasicAttack', { name: '追击', shortName: '追击', inputKey: 'Shift 后 LMB', weaponResources: [gain(1, 4)] })
  change('1007_10071141_BasicAttack', {
    name: '醉意普攻派生', shortName: '醉意派生', weaponResources: [gain(3, 8)], stateGate: drunk(true),
    ...follow('10071031'),
  })
  change('1007_10072101_ChainSkill', { weaponResources: [gain(3, 13)] })
  change('1007_10073001_Ultimate', { name: '阿耳戈斯之眼', weaponResources: [full(6, 0)], hitsContinueAfterAction: true })
  change('1007_10074001_SelfSkill', {
    name: '波澜香槟', shortName: '波澜香槟', weaponResources: [dose(6)], stateGate: drunk(false),
    cooldownTicks: 0, hitsContinueAfterAction: true,
  })
  add('1007_10074002_SelfSkill', '1007_10074001_SelfSkill', {
    skillId: '10074002', name: '静置香槟', shortName: '静置香槟', durationTicks: 8,
    weaponResources: [dose(1), { track: 'primary', max: 5 }],
  })
  add('1007_10074003_SelfSkill', '1007_10074001_SelfSkill', {
    skillId: '10074003', name: '满沫香槟', shortName: '满沫香槟', durationTicks: 14, canWeaveIntoBasic: true,
    weaponResources: [dose(6)], stateGate: drunk(true),
  })
  change('1007_perfect_dodge', { skillId: '10072003', requiresEnemyAttack: true })
  add('1007_10076301_BasicAttack', '1007_10071001_BasicAttack', {
    ...parryCounter, skillId: '10076301', durationTicks: 8, durationSource: 'placeholder', weaponResources: [],
  })

  const lizAttacks = ['10091011', '10091021', '10091031', '10091041']
  lizAttacks.forEach((skillId, index) => change(`1009_${skillId}_BasicAttack`, {
    weaponResources: [gain(15, 0)], enforceCombo: index > 0,
  }))
  change('1009_10091001_BasicAttack', { weaponResources: [gain(15, 0)] })
  change('1009_perfect_dodge', { weaponResources: [gain(15, 0)] })
  add('1009_10092005_BasicAttack', '1009_10091031_BasicAttack', {
    ...parryCounter, skillId: '10092005', durationTicks: 11, weaponResources: [gain(15, 0)],
  })
  change('1009_10093011_SelfSkill', {
    weaponResources: [{ track: 'secondary', min: 60, set: 0 }, gain(60, 19)],
  })
  change('1009_10092011_ChainSkill', { weaponResources: [gain(60, 8)] })
  // Level II consumes 30 pressure. Level III consumes 60 more after that.
  change('1009_10092002_level1_ChargeAttack', { weaponResources: [] })
  change('1009_10092002_level2_ChargeAttack', { weaponResources: [dose(30, 11)] })
  const lizQuickCharge = '1009_10092003_level2_ChargeAttack'
  change(lizQuickCharge, { ...follow(...byId.get(lizQuickCharge)!.requiredPrevSkillIds, byId.get('1009_10093011_SelfSkill')!.skillId, '10092005') })
  change('1009_10092002_level3_ChargeAttack', {
    weaponResources: [{ track: 'primary', min: 90 }, gain(-30, 11), gain(-60, 27)],
  })

  change('1016_10167001_ChainSkill', {
    weaponResources: [2, 4, 12].flatMap((tick) => [gain(50, tick), gain(100, tick, 'secondary')]),
    gunaPracticeWindow: undefined,
  })
  for (const [index, skillId] of ['10161011', '10161021', '10161031', '10161041'].entries()) {
    const id = `1016_${skillId}_BasicAttack`
    change(id, {
      weaponResources: [gain([10, 20, 20, 25][index], 0), gain([20, 40, 40, 50][index], 0, 'auxiliary')],
      gunaPracticeWindow: { ...byId.get(id)!.gunaPracticeWindow!, enthusiasm: undefined },
    })
  }
  const gunaDash = '1016_10161001_BasicAttack'
  change(gunaDash, {
    weaponResources: [gain(10, 0), gain(20, 0, 'auxiliary')],
    gunaPracticeWindow: { startTick: 0, endTick: byId.get(gunaDash)!.durationTicks + 2 },
  })
  change('1016_10162102_ChargeAttack', {
    gunaPracticeWindow: { ...byId.get('1016_10162102_ChargeAttack')!.gunaPracticeWindow!, enthusiasm: undefined },
  })
  change('1016_perfect_dodge', { gunaPracticeWindow: { startTick: 10, endTick: 32 } })
  change('1016_10164101_SelfSkill', { weaponResources: [{ track: 'primary', min: 300, set: 0, tick: 10 }] })

  for (const [index, skillId] of ['15011111', '15011121', '15011131', '15011141'].entries()) {
    change(`1501_${skillId}_BasicAttack`, { weaponResources: [gain(index === 3 ? 60 : 20, [4, 7, 10, 15][index], 'secondary')] })
  }
  for (const [index, skillId] of ['15011011', '15011021', '15011031', '15011041', '15011051'].entries()) {
    change(`1501_${skillId}_BasicAttack`, { weaponResources: [gain([4, 4, 5, 5, 6][index], [3, 5, 5, 3, 7][index], 'auxiliary')] })
  }
  change('1501_15011001_BasicAttack', { weaponResources: [gain(4, 4, 'auxiliary')] })
  change('1501_15012001_ChargeAttack', { weaponResources: [gain(4, 6, 'auxiliary')] })
  change('1501_15014103_SelfSkill', { weaponResources: [gain(6, 6, 'auxiliary')] })
  for (const id of ['15014001', '15014002', '15014101']) {
    const action = byId.get(`1501_${id}_SelfSkill`)!
    change(action.id, { weaponResources: action.weaponResources?.map((resource) => {
      if (resource.track === 'secondary' && resource.delta === 4.5) return { ...resource, delta: 3 }
      if (resource.track === 'auxiliary' && resource.min !== undefined && id !== '15014002') return { ...resource, min: 25 }
      return resource
    }) })
  }
  change('1501_15014201_SelfSkill', {
    weaponResources: [], stateGate: { id: 'ashley_flare_cooling', name: '烈焰灰烟充能中', active: false },
  })
  change('1501_15011121_BasicAttack', follow('15011111'))
  change('1501_15011141_BasicAttack', { requiredPrevSkillIds: ['15011131'] })
  for (const [index, skillId] of ['15031011', '15031021', '15031031', '15031041'].entries()) {
    const shortName = `A${index + 1}`
    change(`1503_${skillId}_BasicAttack`, { name: `普攻 ${shortName}`, shortName })
  }
  change('1502_15021021_BasicAttack', {
    requiredPrevSkillIds: ['15021001', '15021011'], requiredPrevActionIds: ['1502_15022001_ChargeAttack'],
  })
  change('1502_15021041_BasicAttack', {
    ...follow('15021031', '15021032'), requiredPrevActionIds: [gratiaLevelTwo, gratiaQuickCharge, gratiaShortCharge],
  })
  change('1502_15021051_BasicAttack', { requiredPrevSkillIds: ['15021041', '15021042'] })
  change(gratiaShield, {
    durationTicks: 26, durationSource: 'unpacked_clock', baseValidHitTimeSec: 155 / 60,
    cooldownTicks: 0, weaponResources: [dose(100)],
    teamShield: { name: '流动之盾', summary: '全队护盾 · 50秒', durationTicks: 500 },
  })
  const gratiaSkill = byId.get(gratiaShield)!
  add(gratiaFastShield, gratiaSkill.id, {
    skillId: '15022012', name: '流动之盾 · A5 快速衔接', shortName: '速接 E',
    durationTicks: 19, durationSource: 'unpacked_clock', baseValidHitTimeSec: 113 / 60,
    teamShield: gratiaSkill.teamShield, hitTimingEstimated: false,
    ...follow('15021051'),
    followUpWindows: { '1502_15021051_BasicAttack': { start: 5, end: 11, preferred: 5 } },
    inputBranchReason: '在普攻 A5 起手后 0.50–1.05 秒短按 E，需要满 100 肌肉记忆',
  })
  change('1502_15023001_Ultimate', { hitTimingClock: 'battle', hitsContinueAfterAction: true })
  change('1503_15032101_ChainSkill', { weaponResources: [gain(20, 16, 'secondary')] })
  add('1503_15034012_BasicAttack', '1503_15031011_BasicAttack', {
    skillId: '15034012', name: '飞旋一击 · 1段', shortName: '飞旋1', inputKey: 'LMB',
    ...follow('15034011'), weaponResources: [gain(12, 6)],
  })
  add('1503_15034013_BasicAttack', '1503_15031011_BasicAttack', {
    skillId: '15034013', name: '飞旋一击 · 2段', shortName: '飞旋2', inputKey: 'LMB',
    ...follow('15034012'), weaponResources: [gain(12, 6)],
  })
  add('1503_15032002_ChargeAttack', '1503_15031011_BasicAttack', {
    skillId: '15032002', skillType: 'ChargeAttack', name: '疾冲重劈', shortName: '疾冲重劈', inputKey: '长按 LMB',
    ...follow('15034011', '15034012', '15034013'), weaponResources: [gain(16, 12)],
  })

  change('1504_15041005_Ultimate', { skillId: '15043001' })
  for (const [skillId, amount, tick] of [['15041011', 1, 2], ['15041031', 2, 4], ['15041051', 3, 6]] as const) {
    change(`1504_${skillId}_BasicAttack`, { weaponResources: [gain(amount, tick)] })
  }
  change('1504_15042001_level2_ChargeAttack', {
    weaponResources: [{ track: 'secondary', max: 0 }, gain(3, 25)],
  })
  change('1504_15042002_ChargeAttack', {
    weaponResources: [{ track: 'primary', min: 6, set: 0 }, full(10, 21, 'secondary')],
  })

  change('1505_15051031_BasicAttack', { durationTicks: 6, hitTimingEstimated: true })
  const cynthiaBasic = '1505_15051031_BasicAttack'
  const cynthiaSkill = {
    iconUrl: '/game-icons/Icon/Character/CharacterAbility/Cynthia/icon_Skill_Cynthia_Strafe01.webp',
    comboSource: 'heuristic',
  } as const
  const cynthiaEnhanced: Partial<ActionDef> = {
    ...cynthiaSkill, skillType: 'SelfSkill', inputKey: 'E',
    weaponResources: [{ track: 'secondary', min: 100, set: 0 }],
    durationSource: 'unpacked_clock', hitTimingEstimated: false,
  }
  add('1505_15051041_BasicAttack', cynthiaBasic, {
    skillId: '15051041', name: '普攻 A4 · 滚动冲刺', shortName: 'A4', inputKey: 'LMB', skillType: 'BasicAttack',
    durationTicks: 25, weaponResources: cynthiaRollSugarChanges(25),
    ...follow('15051031'),
  })
  add('1505_15051051_BasicAttack', cynthiaBasic, {
    skillId: '15051051', name: '普攻 A5', shortName: 'A5', inputKey: '松开 LMB', skillType: 'BasicAttack', durationTicks: 11,
    weaponResources: [], ...follow('15051041'),
  })
  add('1505_15051101_ChargeAttack', cynthiaBasic, {
    ...cynthiaSkill,
    skillId: '15051101', name: '糖果炸弹', shortName: '糖果炸弹', skillType: 'ChargeAttack', inputKey: '长按 LMB',
    suppressRegenTrack: 'primary',
    // The 0.9 s hold counts at 0.2×, rounded to two battle ticks. The throw still takes nine ticks.
    durationTicks: 11, chargeTicks: 2, weaponResources: [dose(100, 2)],
  })
  add(CYNTHIA_LEAP, cynthiaBasic, {
    ...cynthiaSkill, skillType: 'SelfSkill',
    skillId: '15052010', name: '跃击 · 自然落地', shortName: '跃击落地', inputKey: 'E',
    durationTicks: 34, durationSource: 'unpacked_clock', baseValidHitTimeSec: 199 / 60,
    weaponResources: [gain(25, 24, 'secondary'), { track: 'secondary', maxExclusive: 100 }],
  })
  add(CYNTHIA_HIGHLIGHT_LEAP, cynthiaBasic, {
    ...cynthiaSkill, skillType: 'SelfSkill',
    skillId: '15052010', name: '高亮跃击 · 自然落地', shortName: '高亮落地', inputKey: 'E',
    durationTicks: 50, durationSource: 'unpacked_clock', baseValidHitTimeSec: 295 / 60,
    weaponResources: [gain(50, 0, 'secondary'), gain(25, 40, 'secondary'), { track: 'secondary', maxExclusive: 100 }],
    ...follow('15052010'), followUpWindows: cynthiaLeapWindows,
    inputBranchReason: '需在前一跃击的固定续接点短按 E，且蓬松度未满',
  })
  add(CYNTHIA_GROUND_ENHANCED, cynthiaBasic, {
    ...cynthiaEnhanced, skillId: '15052011', name: '强化跃击 · 地面起手', shortName: '地面强化跃击',
    durationTicks: 22, baseValidHitTimeSec: 130 / 60,
  })
  add(CYNTHIA_AIR_ENHANCED, cynthiaBasic, {
    ...cynthiaEnhanced, skillId: '15052010', name: '强化跃击 · 跃击中衔接', shortName: '空中强化跃击',
    durationTicks: 14, baseValidHitTimeSec: 79 / 60,
    ...follow('15052010'), followUpWindows: cynthiaLeapWindows,
    inputBranchReason: '需在前一跃击的固定续接点短按 E，且蓬松度已满',
  })
  change('1505_15057001_ChainSkill', { skillId: '15052012', weaponResources: [full(100, 12, 'secondary')] })
  change('1505_15053001_Ultimate', { hitsContinueAfterAction: true, hitTimingEstimated: true })
  change('1505_perfect_dodge', { skillId: '15051002', requiresEnemyAttack: true })
  add('1505_15051003_BasicAttack', cynthiaBasic, {
    ...parryCounter, skillId: '15051003', durationTicks: 8, durationSource: 'placeholder', weaponResources: [],
  })

  for (const [characterId, skillId, durationTicks] of [
    ['1008', '10086021', 8], ['1009', '10092004', 10], ['1016', '10161051', 22],
    ['1501', '15016021', 10], ['1502', '15021042', 12], ['1503', '15032001', 12],
  ] as const) {
    change(`${characterId}_perfect_dodge`, { ...perfectDodge, skillId, durationTicks, durationSource: 'placeholder', hitTimingEstimated: true })
  }
  change('1502_perfect_dodge', {
    name: '极限闪反 · A4', shortName: '闪反 A4',
    durationTicks: 10, durationSource: 'unpacked_clock', baseValidHitTimeSec: 1,
    weaponResources: [gain(5, 2), gain(5, 3), gain(5, 4)],
  })
  for (const characterId of ['1003', '1004', '1005', '1006', '1007', '1505']) {
    change(`${characterId}_perfect_dodge`, perfectDodge)
  }
  change('1504_15042003_SelfSkill', {
    ...perfectDodge, name: '极限闪反 · 重击', shortName: '闪反重击', hitTimingEstimated: true,
  })
  for (const characterId of ['1001', '1002', '1004', '1005', '1007', '1008', '1009', '1016', '1501', '1502', '1503', '1504', '1505']) {
    change(`${characterId}_${characterId}1001_BasicAttack`, dashAttack)
  }

  // Released command-table predecessors whose corresponding actions are already available.
  for (const [actionId, ...extras] of [
    ['1001_10011021_BasicAttack', '10011003'],
    ['1002_10021021_BasicAttack', '10021003'],
    ['1003_10031021_BasicAttack', '10031001'],
    ['1003_10031041_BasicAttack', '10032021'],
    ['1004_10041021_BasicAttack', '10041001'],
    ['1005_10051021_BasicAttack', '10051001'],
    ['1006_10061021_BasicAttack', '10061001'],
    ['1007_10071021_BasicAttack', '10076301'],
    ['1007_10071141_BasicAttack', '10072003'],
    ['1008_10081031_BasicAttack', '10086021'],
    ['1009_10091021_BasicAttack', '10092004'],
    ['1501_15011031_BasicAttack', '15016021'],
    ['1503_15031021_BasicAttack', '15031001'],
    ['1503_15031031_BasicAttack', '15034013', '15032002'],
    ['1503_15031041_BasicAttack', '15034021'],
  ]) {
    change(actionId, { requiredPrevSkillIds: [...new Set([...byId.get(actionId)!.requiredPrevSkillIds, ...extras])] })
  }

  return [...byId.values(), ...added]
}
