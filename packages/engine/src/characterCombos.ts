import { ACTIONS_BY_CHAR, ACTION_MAP, RELEASE_CHARACTER_COMBOS, canAutoScheduleAction } from './catalog'
import {
  CYNTHIA_AIR_ENHANCED, CYNTHIA_HIGHLIGHT_CONTINUE, CYNTHIA_HIGHLIGHT_LEAP, CYNTHIA_LEAP, CYNTHIA_LEAP_CONTINUE,
} from './cynthiaLeaps'
import { MORGANE_RETURN } from './morganeActions'
import type { ActionDef, RotationResource } from './types'
import { ALF_SLIDE_DODGE, ALF_SLIDE_SWITCH } from './alfActions'

export interface CharacterComboGuide {
  id: string
  name: string
  condition?: string
  actions: ActionDef[]
  opening?: Partial<Record<RotationResource, number>>
  buffs?: readonly string[]
  manual?: boolean
}

function guideFromActions(name: string, ids: string[], details: Omit<CharacterComboGuide, 'id' | 'name' | 'actions'>): CharacterComboGuide {
  const actions = ids.map((key) => {
    const action = ACTION_MAP.get(key)
    if (!action || action.combatUnavailableReason) throw new Error(`Invalid combo action: ${key}`)
    return action
  })
  return { id: actions.map(({ id }) => id).join('/'), name, actions, ...details }
}

function route(characterId: string, name: string, ids: string, details: Omit<CharacterComboGuide, 'id' | 'name' | 'actions'> = {}): CharacterComboGuide {
  return guideFromActions(name, ids.split(' ').map((id) => `${characterId}_${id}`), details)
}

function detective(id: string) {
  const female = id === '1001'
  const e = female ? '10011051_BasicAttack 10011061_SelfSkill' : '10021061_SelfSkill 10021071_SelfSkill'
  const a5 = female ? '10011081_SelfSkill' : '10021051_BasicAttack'
  const e3 = female ? '10011071_SelfSkill' : '10021081_SelfSkill'
  const quick = female ? '10012002_ChargeAttack' : '10022103_ChargeAttack'
  return [
    route(id, '左轮三连接快速二级蓄力', `${e} ${e3} ${quick}`,
      { opening: { secondary: 3 }, condition: '起手至少 3 发子弹，连按 E 三次后短按普攻' }),
    route(id, '左轮连段接快速二级蓄力', `${e} ${a5} ${e3} ${quick}`,
      { condition: 'E1、E2 和 E3 各耗 1 发，穿插 A5 装填 2 发' }),
    route(id, '左轮三连', `${e} ${e3}`),
    route(id, '普攻五连', `${id}1011_BasicAttack ${id}1021_BasicAttack ${id}1031_BasicAttack ${id}1041_BasicAttack ${a5}`),
    route(id, '奇袭接左轮三连', `${id}7001_ChainSkill ${e} ${e3}`, { condition: '奇袭装填子弹' }),
    route(id, '蓄力强化 E', `${id}4001_SelfSkill`, { opening: { primary: 100 }, condition: '重力势能满 100' }),
    route(id, '蓄力一级', `${id}2101_ChargeAttack`),
    route(id, '蓄力二级', `${id}2102_ChargeAttack`),
  ]
}

const alfBasics = '10041011_BasicAttack 10041021_BasicAttack 10041031_BasicAttack'
const alfFireToCharge = `${Array(5).fill('10042001_SelfSkill').join(' ')} 10042002_ChargeAttack`

const routes: Record<string, CharacterComboGuide[]> = {
  '1001': detective('1001'),
  '1002': detective('1002'),
  '1003': [
    route('1003', '满蓄第二心脏', '10032011_SelfSkill',
      { condition: '18 支特制针剂', buffs: ['全队攻击力最多 +12%，持续 50 秒', '本性 II 提供全队谐振暴击 +12%'] }),
    route('1003', '短蓄第二心脏', '10032011_short_SelfSkill',
      { condition: '18 支特制针剂，长按 E 0.5 秒松手。0.9 秒可脱手接自己的绝技、处决或闪避。' }),
    route('1003', '截肢锯普攻六连', '10031011_BasicAttack 10031021_BasicAttack 10031031_BasicAttack 10031041_BasicAttack 10031053_BasicAttack 10031063_BasicAttack'),
    route('1003', '点按第二心脏', '10032010_SelfSkill'),
  ],
  '1004': [
    route('1004', '滑铲射击转拙稚的一击', `10044001_SelfSkill ${alfFireToCharge}`, { condition: '以 6 发备用弹药起手' }),
    guideFromActions('滑铲射击接闪避', [ALF_SLIDE_DODGE],
      { opening: { primary: 2 }, condition: '至少 1 发备用弹药，点按 E 自动开一枪后按 Shift 前闪退出零号霰弹。0.6 秒接键，消耗 20 点战术耐力。' }),
    guideFromActions('滑铲命中后切人', [ALF_SLIDE_SWITCH],
      { opening: { primary: 1 }, condition: '滑铲命中后、开镜前在 0.3 至 0.4 秒接队友。只结算滑铲命中。' }),
    route('1004', '普攻装填转零号霰弹', `${alfBasics} 10041041_SelfSkill ${alfFireToCharge}`, { opening: { primary: 0 } }),
    route('1004', '长按普攻转零号霰弹', `10042003_SelfSkill ${alfFireToCharge}`, { condition: '以 6 发备用弹药起手' }),
    route('1004', '奇袭补弹转零号霰弹', `10042011_ChainSkill 10044001_SelfSkill ${alfFireToCharge}`),
    route('1004', '绝技接拙稚的一击', '10044002_Ultimate 10042002_ChargeAttack'),
    route('1004', '拙稚的一击', '10042002_ChargeAttack', { opening: { secondary: 6 }, condition: '特殊弹药达到 6 发' }),
    route('1004', '空仓蓄力射击', '10042004_ChargeAttack', { opening: { primary: 0 }, condition: '备用弹药为 0，特殊弹药不足 6 发' }),
    route('1004', '空仓头槌', '10042005_BasicAttack', { opening: { primary: 0 } }),
  ],
  '1005': [
    route('1005', '奇袭补情报接双拍与完美瞬间', '10052012_ChainSkill 10053002_SelfSkill 10053003_SelfSkill 10054001_perfect_ChargeAttack'),
    route('1005', '普攻五连', '10051011_BasicAttack 10051021_BasicAttack 10051031_BasicAttack 10051041_BasicAttack 10051051_BasicAttack'),
    route('1005', '爆炸新闻接持续追踪', '10053002_SelfSkill 10053003_SelfSkill', { opening: { primary: 60 },
      buffs: ['持续追踪使目标受到的电激伤害 +10%，持续 50 秒'] }),
    route('1005', '蓄力拍摄', '10054001_standard_ChargeAttack', { opening: { secondary: 3 },
      buffs: ['冲击头条使自身电激伤害 +40%，持续 15 秒'] }),
    route('1005', '完美瞬间', '10054001_perfect_ChargeAttack', { opening: { secondary: 3 },
      condition: '三颗相机电池，焦距锁与卡槽重合时松手' }),
  ],
  '1006': [
    route('1006', '拳击五连', '10061011_BasicAttack 10061021_BasicAttack 10061031_BasicAttack 10061041_BasicAttack 10061051_BasicAttack'),
    route('1006', '一段普攻接摇闪三段', '10061011_BasicAttack 10066003_BasicAttack 10061031_BasicAttack', { manual: true }),
    route('1006', '三段普攻接摇闪五段', '10061011_BasicAttack 10061021_BasicAttack 10061031_BasicAttack 10066004_BasicAttack 10061051_BasicAttack', { manual: true }),
    route('1006', '街头经验满后释放战技', '10063011_SelfSkill'),
    route('1006', '两点战斗本能接银拳重击', '10062004_SelfSkill', { opening: { primary: 2 } }),
    route('1006', '上勾拳与绝技接银拳重击', '10063011_SelfSkill 10068011_Ultimate 10062004_SelfSkill'),
  ],
  '1007': [
    route('1007', '波澜香槟', '10074001_SelfSkill', { opening: { primary: 6 },
      buffs: ['微醺使目标受到的凝结伤害 +5%，持续 50 秒'] }),
    route('1007', '静置香槟', '10074002_SelfSkill', { opening: { primary: 1 } }),
    route('1007', '绝技接满沫香槟', '10073001_Ultimate 10074003_SelfSkill',
      { buffs: ['酩酊使目标受到的凝结伤害 +10%，本性 I 为 +20%，持续 50 秒'] }),
    route('1007', '普攻装满香槟泡沫', '10071011_BasicAttack 10071021_BasicAttack 10071031_BasicAttack', { opening: { primary: 0 } }),
    route('1007', '醉意普攻派生', '10073001_Ultimate 10071011_BasicAttack 10071021_BasicAttack 10071031_BasicAttack 10071141_BasicAttack'),
    route('1007', '奇袭接第三段普攻', '10072101_ChainSkill 10071031_BasicAttack'),
  ],
  '1008': [
    route('1008', '双战技接普攻三、四段', '10084001_SelfSkill 10084002_SelfSkill 10081031_BasicAttack 10081041_BasicAttack',
      { condition: '两次 E 各消耗 40 资金，各回 2 流动资产' }),
    route('1008', '双战技接四资产连踢', '10084001_SelfSkill 10084002_SelfSkill 10082004_4_ChargeAttack',
      { condition: '从零资产开始，两次 E 后转蓄力连踢' }),
    route('1008', '普攻四连', '10081011_BasicAttack 10081021_BasicAttack 10081031_BasicAttack 10081041_BasicAttack'),
    ...Array.from({ length: 7 }, (_, asset) => route('1008', `${asset} 资产连踢`, `10082004_${asset}_ChargeAttack`,
      { opening: { primary: asset }, condition: `起手有 ${asset} 流动资产` })),
  ],
  '1009': [
    route('1009', '技能转快速二级蓄力', '10093011_SelfSkill 10092003_level2_ChargeAttack', { opening: { secondary: 60 } }),
    route('1009', '普攻转快速二级蓄力', '10091011_BasicAttack 10091021_BasicAttack 10092003_level2_ChargeAttack', { opening: { primary: 30 } }),
    route('1009', '普攻转快速三级蓄力', '10091011_BasicAttack 10091021_BasicAttack 10092003_level3_ChargeAttack', { opening: { primary: 60 } }),
    route('1009', '三段普攻转快速二级蓄力', '10091011_BasicAttack 10091021_BasicAttack 10091031_BasicAttack 10092003_level2_ChargeAttack', { opening: { primary: 30 } }),
    route('1009', '四段普攻转快速二级蓄力', '10091011_BasicAttack 10091021_BasicAttack 10091031_BasicAttack 10091041_BasicAttack 10092003_level2_ChargeAttack', { opening: { primary: 30 } }),
    route('1009', '普攻四连', '10091011_BasicAttack 10091021_BasicAttack 10091031_BasicAttack 10091041_BasicAttack'),
    route('1009', '气泵战技', '10093011_SelfSkill'),
    route('1009', '低压重击', '10092001_ChargeAttack', { opening: { primary: 0 }, condition: '起手压力低于 30' }),
    ...[1, 2, 3].map((level) => route('1009', `连续蓄力至 ${level} 级`, `10092002_level${level}_ChargeAttack`,
      { opening: { primary: 30 * level } })),
  ],
  '1016': [
    route('1016', '普攻转研究结论', '10161011_BasicAttack 10161021_BasicAttack 10161031_BasicAttack 10161041_BasicAttack practice',
      { condition: '末段进入实践窗口后短按 E' }),
    route('1016', '奇袭补研究结论接蓄力', '10167001_ChainSkill 10162102_ChargeAttack'),
    route('1016', '追击接实践', '10161001_BasicAttack practice'),
    route('1016', '短普攻接实践', '10161011_BasicAttack 10161021_BasicAttack practice'),
    route('1016', '研究结论满后蓄力', '10162102_ChargeAttack', { opening: { secondary: 300 } }),
    route('1016', '蓄力战技消耗学术热忱', '10164101_SelfSkill', {
      opening: { primary: 300 }, condition: '学术热忱满 300',
      buffs: ['超自然探索命中后，目标受到的纯化伤害 +10%，持续 50 秒'],
    }),
  ],
  '1501': [
    route('1501', '淬火普攻接强化重击', '15013001_Ultimate 15011111_BasicAttack 15011121_BasicAttack 15011131_BasicAttack 15011141_BasicAttack 15014102_ChargeAttack',
      { condition: '热能达到 120 后接强化重击' }),
    route('1501', '战技装填', '15011011_BasicAttack 15011021_BasicAttack 15011031_BasicAttack 15011041_BasicAttack 15014103_SelfSkill'),
    route('1501', '普攻五连', '15011011_BasicAttack 15011021_BasicAttack 15011031_BasicAttack 15011041_BasicAttack 15011051_BasicAttack'),
    route('1501', '淬火普攻四连', '15013001_Ultimate 15011111_BasicAttack 15011121_BasicAttack 15011131_BasicAttack 15011141_BasicAttack'),
    route('1501', '淬火战技接爆发普攻', '15013001_Ultimate 15014201_SelfSkill 15011111_BasicAttack 15011121_BasicAttack 15011131_BasicAttack 15011141_BasicAttack'),
    route('1501', '淬火战技直达四段', '15013001_Ultimate 15014201_SelfSkill 15011141_quick_BasicAttack',
      { condition: '本性 I，淬火战技后可直接接爆发普攻四段' }),
    route('1501', '强化重击', '15014102_ChargeAttack', { opening: { secondary: 120 }, condition: '满 120 热能，普通与淬火状态均可用' }),
    route('1501', '普通蓄力', '15012001_ChargeAttack'),
    ...Array.from({ length: 14 }, (_, index) => {
      const bullets = index + 6
      return route('1501', `机枪扫射 · ${bullets}发`, index === 0 ? '15014101_SelfSkill' : `15014101_${bullets}shots_SelfSkill`,
        { opening: { auxiliary: Math.max(25, bullets * 4) } })
    }),
    route('1501', '机枪首发', '15014001_SelfSkill'),
    route('1501', '完整扫射', '15014002_SelfSkill'),
  ],
  '1502': [
    route('1502', '大剑普攻五连', '15021011_BasicAttack 15021021_BasicAttack 15021031_BasicAttack 15021041_BasicAttack 15021051_BasicAttack'),
    route('1502', '大剑普攻五连接流动之盾', '15021011_BasicAttack 15021021_BasicAttack 15021031_BasicAttack 15021041_BasicAttack 15021051_BasicAttack__release_5 15022012_SelfSkill',
      { condition: '肌肉记忆满 100 时，于 A5 起手后 0.50–1.05 秒短按 E，取消 A5 剩余两段' }),
    route('1502', '一级蓄力续第二段', '15022001_ChargeAttack 15021021_BasicAttack 15021031_BasicAttack'),
    route('1502', '绝技接衔接重击、A4、A5', '15023001_Ultimate 15022002_after_q_ChargeAttack 15021041_BasicAttack 15021051_BasicAttack'),
    route('1502', '流动之盾接衔接重击', '15022011_SelfSkill 15022002_after_q_ChargeAttack',
      { opening: { primary: 100 }, condition: '流动之盾收招时预输入长按普攻' }),
    route('1502', 'A5 接衔接重击', '15021011_BasicAttack 15021021_BasicAttack 15021031_BasicAttack 15021041_BasicAttack 15021051_BasicAttack 15022002_after_q_ChargeAttack'),
    route('1502', '二级短蓄接 A4、A5', '15022002_short_ChargeAttack 15021041_BasicAttack 15021051_BasicAttack'),
    route('1502', '二级蓄力接 A4、A5', '15022002_ChargeAttack 15021041_BasicAttack 15021051_BasicAttack'),
    route('1502', '二级蓄力接 A4、A5 速接 E', '15022002_ChargeAttack 15021041_BasicAttack 15021051_BasicAttack__release_5 15022012_SelfSkill',
      { condition: '二级蓄力后直接接 A4，肌肉记忆满 100 时由 A5 速接流动之盾' }),
    route('1502', '冲刺攻击接 A2', '15021001_BasicAttack 15021021_BasicAttack 15021031_BasicAttack', { manual: true }),
    route('1502', '极限闪反接 A5', 'perfect_dodge 15021051_BasicAttack',
      { condition: '成功极限闪避后短按普攻，反击视为 A4', manual: true }),
    route('1502', '守护战技', '15022011_SelfSkill', { opening: { primary: 100 }, condition: '需要满 100 肌肉记忆' }),
  ],
  '1503': [
    route('1503', '双棍接长棍', '15034011_SelfSkill 15034021_SelfSkill',
      { condition: '每段消耗 60 怒意，回 1 格电能' }),
    route('1503', '双棍接两段飞旋，再接 A3',
      '15034011_SelfSkill 15034012_BasicAttack 15034013_BasicAttack 15031031_BasicAttack'),
    route('1503', '双棍接飞旋，再接长棍',
      '15034011_SelfSkill 15034012_BasicAttack 15034021_SelfSkill'),
    route('1503', '双棍接疾冲重劈，再接 A3',
      '15034011_SelfSkill 15032002_ChargeAttack 15031031_BasicAttack'),
    route('1503', '双棍、长棍接双截棍', '15034011_SelfSkill 15034021_SelfSkill 15034031_SelfSkill', { opening: { secondary: 20 } }),
    route('1503', '满电双截棍', '15034031_SelfSkill', { opening: { secondary: 60 } }),
    route('1503', '普攻四连', '15031011_BasicAttack 15031021_BasicAttack 15031031_BasicAttack 15031041_BasicAttack'),
  ],
  '1504': [
    route('1504', 'E 接蓄力强化射击', '15042002_ChargeAttack 15044002_SelfSkill',
      { condition: '消耗 6 片花瓣，在明快节律内出手', buffs: ['全队伤害加深 +20%，持续 50 秒'] }),
    route('1504', '奇袭回花瓣接强化射击', '15042101_ChainSkill 15042002_ChargeAttack 15044002_SelfSkill',
      { opening: { primary: 0 }, buffs: ['全队伤害加深 +20%，持续 50 秒'] }),
    route('1504', '普攻五连回花瓣', '15041011_BasicAttack 15041021_BasicAttack 15041031_BasicAttack 15041041_BasicAttack 15041051_BasicAttack',
      { opening: { primary: 0 } }),
    route('1504', '瞄准射击', '15044001_SelfSkill'),
    route('1504', '蓄力一级', '15042001_ChargeAttack'),
    route('1504', '蓄力二级', '15042001_level2_ChargeAttack'),
  ],
  '1505': [
    route('1505', '糖果炸弹', '15051101_ChargeAttack',
      { condition: '满 100 糖分后长按普攻', buffs: ['甜度过量使目标受伤 +15%，本性 I 为 +30%，持续 40 秒'] }),
    route('1505', '奇袭接强化跃击', '15057001_ChainSkill 15052011_SelfSkill',
      { buffs: ['毛茸茸使全队伤害加深 +12%，持续 50 秒'] }),
    guideFromActions('跃击自然落地', [CYNTHIA_LEAP], {}),
    guideFromActions('跃击接高亮后自然落地', [CYNTHIA_LEAP_CONTINUE, CYNTHIA_HIGHLIGHT_LEAP], {}),
    guideFromActions('蓬松度过半时接空中强化跃击',
      [CYNTHIA_LEAP_CONTINUE, CYNTHIA_HIGHLIGHT_CONTINUE, CYNTHIA_AIR_ENHANCED],
      { opening: { secondary: 50 }, condition: '蓬松度 50–99 起手，第一段高亮后接空中强化跃击' }),
    guideFromActions('跃击接高亮与强化跃击',
      [CYNTHIA_LEAP_CONTINUE, CYNTHIA_HIGHLIGHT_CONTINUE, CYNTHIA_HIGHLIGHT_CONTINUE, CYNTHIA_AIR_ENHANCED],
      { condition: '普通跃击在 1.6 秒续接，高亮跃击在 1.3 秒续接。蓬松度满后接空中强化跃击',
        buffs: ['毛茸茸使全队伤害加深 +12%，持续 50 秒'] }),
    route('1505', '玩偶家臣普攻五连', '15051011_BasicAttack 15051021_BasicAttack 15051031_BasicAttack 15051041_BasicAttack 15051051_BasicAttack'),
  ],
}

const characterActionBuffs: Record<string, readonly string[]> = {
  '1004_10044002_Ultimate': ['本性 V 提供全队燃烧伤害 +15%，持续 50 秒'],
  '1005_10053001_Ultimate': ['天赋使全队伤害加深 +8%，持续 50 秒', '本性 V 全队电激伤害 +10%，持续 50 秒'],
  '1005_10053003_SelfSkill': ['敌人受到电激伤害 +10%，本性 I 为 +20%，持续 50 秒'],
  '1006_10068011_Ultimate': ['本性 V 全队电激伤害 +10%，持续 50 秒'],
  '1007_10073001_Ultimate': ['填满香槟泡沫并进入醉意 10 秒', '本性 III 全队攻击力 +10%，本性 V 全队凝结伤害 +15%，均持续 50 秒'],
  '1016_10163001_Ultimate': ['全队伤害加深 +8%，持续 50 秒', '本性 I 全队谐振暴击倍率 +24%，本性 V 全队攻击力 +10%，均持续 50 秒'],
  '1016_10167001_ChainSkill': ['本性 II 全队伤害 +10%，持续 50 秒，再次触发刷新时长'],
  '1010_10102014_SelfSkill': ['长按技能触发天赋，全队伤害加深 +8%，持续 50 秒', '本性 IV 自身长按技能伤害 +15%'],
  '1010_10103001_Ultimate': ['本性 II 自身绝技伤害 +15%', '本性 III 全队绝技准备效率 +15%，持续 50 秒', '本性 V 降低敌人 15% 辐射抗性'],
  '1011_10111041_BasicAttack': ['转速至少 40 时，普攻命中可触发天赋追加攻击'],
  '1011_10112012_ChargeAttack': ['本性 II 自身蓄力攻击最终伤害 +30%'],
  '1011_10112011_ChargeAttack': ['本性 II 自身蓄力攻击最终伤害 +30%'],
  '1011_10114001_SelfSkill': ['骑乘命中后转速恢复翻倍，收尾再回 10 点', '本性 IV 自身技能最终伤害 +20%'],
  '1011_10113001_Ultimate': ['绝技获得 80 点链锯转速，结束后可直接 A4', '本性 VI 自身绝技最终伤害 +50%'],
  '1011_10112001_ChainSkill': ['本性 III 自身破势伤害 +3%，持续 16 秒', '本性 V 全队燃烧伤害 +15%，持续 50 秒'],
  '1013_10132001_ChargeAttack': ['牵引触发天赋，自身伤害 +12%，持续 5 秒', '本性 I 命中降低敌人 10% 重力抗性，持续 50 秒', '本性 IV 自身蓄力攻击最终伤害 +25%'],
  '1013_10133001_SelfSkill': ['本性 V 全队重力伤害 +15%，持续 50 秒', '本性 VI 自身攻击力 +15%，持续 16 秒'],
  '1013_10134001_Ultimate': ['牵引触发天赋，自身伤害 +12%，持续 5 秒', '本性 II 自身绝技最终伤害 +15%'],
  '1013_10132101_ChainSkill': ['牵引触发天赋，自身伤害 +12%，持续 5 秒'],
  '1014_1014400201_release_SelfSkill': ['小憩时间蓄满触发天赋，全队攻击力 +8%，持续 50 秒', '本性 I 全队持续治疗 10 秒', '本性 II 全队攻击力 +10%，持续 50 秒', '本性 III 自身释放压力最终伤害 +40%'],
  '1014_1014400201_SelfSkill': ['招式期间受击可额外恢复小憩时间 · 敌方交互待模拟'],
  '1014_1014400202_SelfSkill': ['招式期间受击可额外恢复小憩时间 · 敌方交互待模拟'],
  '1014_1014400101_burst_SelfSkill': ['每 0.05 秒消耗 6 点慵懒感并回复 6 点小憩时间。动作表按 120 点连射 20 段。'],
  '1014_1014800101_Ultimate': ['本性 V 全队重力伤害 +10%，持续 50 秒', '本性 VI 自身绝技伤害 +200%'],
  '1014_1014700103_ChainSkill': ['奇袭补满 120 点慵懒感', '本性 IV 自身重力伤害 +10%，持续 20 秒'],
  '1501_15013001_Ultimate': ['进入淬火 12 秒', '本性 V 全队燃烧伤害 +15%，持续 50 秒', '本性 VI 淬火期间无视敌人 55% 防御'],
  '1502_15023001_Ultimate': ['全队伤害加深 +8%，持续 50 秒'],
  '1504_15041005_Ultimate': ['全队暴击伤害 +40%，每 100 点自身攻击力额外 +1%，额外上限 20%，持续 50 秒', '本性 II 全队忽略防御 +10%，持续 50 秒'],
  '1505_15053001_Ultimate': ['本性 III 全队攻击力 +15%，持续 50 秒'],
  '1505_15052010_enhanced_SelfSkill': ['毛茸茸使全队伤害加深 +12%，本性 V 额外全队伤害 +15%，持续 50 秒'],
  '1505_15052011_SelfSkill': ['毛茸茸使全队伤害加深 +12%，本性 V 额外全队伤害 +15%，持续 50 秒'],
  '1505_15051051_BasicAttack': ['目标处于甜度过量时，A5 额外命中一段并结算该段回能'],
  '1507_15071071_ChargeAttack': ['本性 V 全队谐振暴击倍率 +36%，持续 50 秒'],
  '1507_15071071_pain_ChargeAttack': ['引爆 10 层苦痛触发「思潮起落」，全队谐振暴击 +18%，持续 50 秒', '本性 I 引爆苦痛时全队谐振暴击倍率 +36%，持续 50 秒', '本性 III 自身苦痛引爆最终伤害 +42%', '本性 V 全队谐振暴击倍率 +36%，持续 50 秒'],
  '1507_15074001_short_SelfSkill': ['本性 IV 自身技能最终伤害 +42%'],
  '1507_15074001_SelfSkill': ['本性 IV 自身技能最终伤害 +42%'],
  '1507_15072012_ChainSkill': ['本性 II 全队谐振抗性穿透 +7.5%，持续 50 秒'],
  '1507_15073001_Ultimate': ['绝技切至下一位队友，巨花到期或摩戈回场时引爆', '本性 III 直面真实改为施放绝技时立即生效', '本性 VI 自身绝技最终伤害 +47%'],
  '1509_15094001_SelfSkill': ['进入枪炮形态触发天赋，自身破势伤害 +12%，持续 20 秒', '本性 III 自身伤害 +15%，持续 15 秒'],
  '1509_15094001_shot_SelfSkill': ['本性 I 施加弱点击破使自身伤害 +8%，最多 2 层，持续 20 秒'],
  '1509_15094001_heavy_SelfSkill': ['本性 I 施加弱点击破使自身伤害 +8%，最多 2 层，持续 20 秒', '本性 V 全队纯化伤害 +15%，持续 50 秒'],
  '1509_15097001_ChainSkill': ['奇袭获得一份钢弹，可直连蓄力三段再装一份', '本性 IV 自身攻击力 +15%，持续 20 秒'],
  '1509_15093001_Ultimate': ['本性 VI 自身绝技最终伤害 +20%'],
}

export function getCharacterActionGuideBuffs(action: ActionDef): readonly string[] {
  const guideId = action.skillId === '15093001' ? '1509_15093001_Ultimate' :
    action.characterId === '1509' && action.weaponResources?.some(({ track, set }) => track === 'auxiliary' && set === 1)
      ? '1509_15094001_SelfSkill' : action.id
  return [
    ...(action.teamBuff ? [action.teamBuff.summary] : []),
    ...(action.teamShield ? [action.teamShield.summary] : []),
    ...(characterActionBuffs[guideId] ?? []),
  ]
}

function singleActionCondition(action: ActionDef): string | undefined {
  if (action.combatUnavailableReason) return action.combatUnavailableReason
  if (action.skillId === '15093001') {
    const layers = action.weaponResources?.find(({ track }) => track === 'secondary')?.min ?? 0
    return layers ? `目标有 ${layers} 层弱点击破时发动，命中引爆全部弱点击破` : '目标无弱点击破时的基础绝技'
  }
  if (action.id === '1014_1014400201_SelfSkill') return '射击状态下短按化解，消耗 60 点慵懒感'
  if (action.id === '1006_10066003_BasicAttack' || action.id === '1006_10066004_BasicAttack') {
    return '需要前置动作，见角色连招中的摇闪派生'
  }
  return action.inputBranchReason
}

const unresolvedReactiveActions: Readonly<Record<string, string>> = {
  '1006_10062003_BasicAttack': '摇闪反击',
  '1008_10082001_ChargeAttack': '规则场域 · 化解派生一',
  '1008_10082002_ChargeAttack': '规则场域 · 化解派生二',
  '1008_10082003_ChargeAttack': '规则场域 · 化解派生三',
  '1016_10161051_BasicAttack': '极限闪避反击',
}

const singleActions = new Map<string, CharacterComboGuide[]>()
const catalogRoutes = new Map<string, CharacterComboGuide[]>()
const allowed = new Set<string>()
const starts = new Set<string>()
const followers = new Map<string, Set<string>>()

for (const { characterId, combos } of RELEASE_CHARACTER_COMBOS) {
  const entries = combos.map(({ name, actions, condition, opening, usage }) => ({
    guide: guideFromActions(name, actions, { condition, opening }), usage,
  }))
  routes[characterId] = entries.filter(({ usage }) => usage !== 'catalog').map(({ guide }) => guide)
  catalogRoutes.set(characterId, entries.filter(({ usage }) => usage !== 'rotation').map(({ guide }) => guide))
}

for (const [characterId, guides] of Object.entries(routes)) {
  for (const guide of new Set([...guides, ...(catalogRoutes.get(characterId) ?? [])])) {
    guide.buffs = [...new Set([...(guide.buffs ?? []), ...guide.actions.flatMap(getCharacterActionGuideBuffs)])]
  }
  const singles = (ACTIONS_BY_CHAR.get(characterId) ?? []).filter((action) =>
    unresolvedReactiveActions[action.id] || (!action.combatUnavailableReason &&
      (action.skillType === 'Ultimate' || action.skillType === 'ChainSkill' ||
        action.skillType === 'Execution' || action.id === MORGANE_RETURN || !canAutoScheduleAction(action))))
    .map((action): CharacterComboGuide => ({
      id: action.id, name: unresolvedReactiveActions[action.id] ?? action.name, actions: [action],
      buffs: getCharacterActionGuideBuffs(action), condition: singleActionCondition(action),
      opening: Object.fromEntries((action.weaponResources ?? []).flatMap(({ track, min }) =>
        min !== undefined ? [[track, min]] : [])),
      ...(canAutoScheduleAction(action) ? {} : { manual: true }),
    }))
  singleActions.set(characterId, singles)
  for (const guide of [...guides, ...singles]) {
    if (guide.manual) continue
    for (const [index, action] of guide.actions.entries()) {
      allowed.add(action.id)
      const previous = guide.actions[index - 1]
      if (!previous) starts.add(action.id)
      else {
        const next = followers.get(previous.id) ?? new Set<string>()
        next.add(action.id)
        followers.set(previous.id, next)
      }
    }
  }
}

export function getCharacterComboGuides(characterId: string): readonly CharacterComboGuide[] {
  return routes[characterId] ?? []
}

export function getCharacterCatalogComboGuides(characterId: string): readonly CharacterComboGuide[] {
  return catalogRoutes.get(characterId) ?? getCharacterComboGuides(characterId)
}

export function getCharacterSingleActionGuides(characterId: string): readonly CharacterComboGuide[] {
  return singleActions.get(characterId) ?? []
}

export function canScheduleCatalogAction(action: ActionDef): boolean {
  return canAutoScheduleAction(action) && allowed.has(action.id)
}

export function canStartCatalogAction(action: ActionDef, previous?: string): boolean {
  return canScheduleCatalogAction(action) && (starts.has(action.id) ||
    (action.ashleyMode === 'flare' && action.isComboStarter) ||
    Boolean(previous && followers.get(previous)?.has(action.id)))
}
