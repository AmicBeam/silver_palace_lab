#!/usr/bin/env python3
"""Import public-release newcomers. Timing assumptions are documented alongside the generated actions."""

import argparse
import json
import math
import re
from collections import defaultdict
from pathlib import Path

from action_timing import reviewed_hit_ticks
from sync_game_icons import unpacked_icon_url
from sync_release_loadouts import OUTPUT, Release, read_json


PUBLIC_CODES = {
    1010: 'Skink', 1011: 'Cordelia', 1013: 'Susan', 1014: 'Faessy', 1507: 'Morgane', 1509: 'Tinsley',
}
DAMAGE_PIPELINE = {'Normal': 'normal_direct', 'Pursue_Damage': 'followup_direct'}
DAMAGE_SOURCE = {'Causer_ATK': 'attack', 'Causer_DEF': 'defense', 'Causer_MAXHP': 'maxHp',
                 'Target_MAXHP': 'targetMaxHp'}
SKILL_ICON = {
    'BasicAttack': 'basic', 'ChargeAttack': 'basic', 'SelfSkill': 'skill',
    'Ultimate': 'ultimate', 'ChainSkill': 'chain', 'Execution': 'basic',
}
DEFAULT_INPUT = {'BasicAttack': 'LMB', 'ChargeAttack': '长按 LMB', 'SelfSkill': 'E', 'Ultimate': 'Q',
                 'ChainSkill': '切人', 'Execution': '处决'}
RECORDED_MINIMUM = {
    'BasicAttack': 6, 'ChargeAttack': 13, 'SelfSkill': 9, 'Ultimate': 15, 'ChainSkill': 12, 'Execution': 19,
}
DOC = OUTPUT.parents[3] / 'docs/MISSING_ACTION_DETAILS.md'


def depot(name, maximum, initial, rate=0, **tracks):
    return {'mode': 'release', 'name': name, 'max': maximum, 'initial': initial, 'regenPerSec': rate, **tracks}


def change(delta=None, track='primary', **conditions):
    return {'track': track, **({'delta': delta} if delta is not None else {}), **conditions}


def team_buff(name, seconds, effects, summary, *, last_hit=False):
    return {'name': name, 'durationTicks': seconds * 10, 'effects': effects, 'summary': summary,
            **({'afterLastHit': True} if last_hit else {})}


def repeated(row, count):
    return [row] * count


def verify_details(details, rows):
    """Published skill UI strings specify multiplicity, including repeated scans using the same damage row."""
    for level in (0, 9):
        for rendered, packets in details:
            display = rendered[level].split('$')[0]
            expected = sum(float(value) * int(count or 1) for value, count in
                           re.findall(r'([\d.]+)%\s*(?:\*\s*(\d+))?', display)) / 100
            actual = sum(Release.curve(rows[packet]['Lev_DamageScales'])[level] for packet in packets)
            assert math.isclose(expected, actual, rel_tol=0, abs_tol=max(1, len(packets)) / 10_000), (display, packets, expected, actual)


class Builder:
    def __init__(self, release, cid, character, weapon):
        self.release = release
        self.cid = cid
        self.character = character
        self.weapon = weapon
        code = PUBLIC_CODES[cid]
        data = release.root / 'LogicRes/Configs'
        directory = data / f'SPCharacterDataDriven/InstanceCharacterData/{code}'
        command = directory / f'CommandData/DT_Command_{code}.json'
        self.commands = defaultdict(list)
        for name, row in read_json(command)[0]['Rows'].items():
            if 'rogue' not in name.lower() and '肉鸽' not in name:
                self.commands[str(row.get('MatchedSkillID', ''))].append(row)
        self.attacks = read_json(next((data / 'Data/AttackInfo').glob(f'*Hero*{code}*{cid}.json')))[0]['Rows']
        self.attack_effects = read_json(data / f'Data/AttackEffect/DT_AttackEffect_{code}.json')[0]['Rows']
        skill_table = next((data / 'Data/PawnUniqueSkillDTs').glob(f'*{code}*{cid}.json'))
        self.skills = read_json(skill_table)[0]['Rows']
        self.damage = release.index('c', 'damageinfo')
        self.details = release.index('c', 'skilldetailstable')
        self.recovery = {row['RowName']: row for row in release.table('c', 'skillrecoverenergy')}
        client = release.index('c', 'characterclienttable')[cid]
        self.avatar = f"/game-icons/Icon/Character/CharacterHead/{client['HeadIcon']}.webp"
        growth = release.index('c', 'skillgrowthuitable')
        self.icons = {name: unpacked_icon_url(growth[cid * 10 + slot]['IconPath'])
                      for slot, name in enumerate(('basic', 'skill', 'ultimate', 'chain', 'passive'), 1)}
        self.actions = []
        self.guides = []

    def action(self, sid, kind, short, damage_ids, detail=None, *, name=None, seconds=None, suffix='', input_key=None,
               resource=(), parents=None, manual=False, charge=0, offsets=None, battle_clock=True, suppress=False, buff=None, shield=None):
        skill = str(sid)
        assert skill in self.skills, skill
        assert all(str(packet) in self.attacks for packet in damage_ids), (skill, damage_ids)
        rows = [self.damage[packet] for packet in damage_ids]
        if detail is not None:
            verify_details([(self.details[detail]['Values'], damage_ids)], self.damage)
        if parents is None:
            parents = []
            command = self.commands[skill]
            if command:
                requirements = [[str(entry['ID']) for entry in row.get('PreSkills', [])]
                                + ([str(row['PreSkill'])] if row.get('PreSkill') else []) for row in command]
                if all(requirements):
                    parents = sorted({value for row in requirements for value in row})
        duration = round(seconds * 10) if seconds is not None else (
            RECORDED_MINIMUM[kind] + min(8, max(0, len(rows) - 1)))
        gains = [(round(row.get('LightBleed_EnergyAmount', 0), 4), round(row.get('HitPermanentLiquid', 0), 4),
                  row.get('Stun_Hit', 0) + row.get('Stun_Ailments', 0)) for row in rows]
        recovery = self.recovery.get(self.skills[skill].get('SkillRecoverEnergyID'), {})
        assert not any(recovery.get(key) for key in ('ChainSkillEnergy_Recover_Rate', 'UltimateEnergy_Recover_Rate',
                                                     'UltimateEnergy_Recover_Value')), skill
        packets = []
        buildup = []
        for packet_id, row, (reactor, ultimate, stun) in zip(damage_ids, rows, gains):
            scale = Release.curve(row.get('Lev_DamageScales')) or [0]
            flat = Release.curve(row.get('Lev_DamageAdds'))
            packets.append({
                'damageId': packet_id, 'scales': scale, 'pipeline': DAMAGE_PIPELINE[row['DamageCalType']],
                'source': DAMAGE_SOURCE[row['SourceAttribute']], 'reactorGain': reactor, 'ultGain': ultimate,
                'stunGain': stun, **({'flat': flat} if any(flat) else {}),
            })
            buildup.append([row.get('Purse_Rate', 0), (Release.curve(row.get('BloodDamageElement')) or [0])[0], scale[0]])
        scales = [round(sum(packet['scales'][min(level, len(packet['scales']) - 1)] for packet in packets), 6)
                  for level in range(20)]
        hitstop = max((self.attack_effects.get(str(self.attacks[str(packet)]['AttackEffectKey']), {})
                       .get('HitFrozenFrameDuration_Self', 0) for packet in damage_ids), default=0)
        action = {
            'id': f'{self.cid}_{sid}{suffix}_{kind}', 'skillId': skill, 'characterId': str(self.cid),
            'name': name or (f'普攻 {short}' if short.startswith('A') else short), 'shortName': short,
            'skillType': kind, 'pipeline': packets[0]['pipeline'] if packets else 'normal_direct',
            'element': self.character['element'], 'isAssistantAttack': False, 'hitCount': len(rows),
            'scalesLv1To20': scales, 'durationTicks': duration,
            'baseValidHitTimeSec': round(sum(row.get('ValidHitTime', 0) for row in rows), 4),
            'hitstopSec': hitstop, 'durationSource': 'placeholder', 'hitTimingEstimated': bool(packets),
            'reactorCost': 100 if kind == 'ChainSkill' else 0,
            'ultCost': self.character['ultMax'] if kind == 'Ultimate' else 0,
            'staminaCost': 0, 'cooldownTicks': 0,
            'reactorGain': round(sum(gain[0] for gain in gains) + recovery.get('ChainSkillEnergy_Recover_Value', 0), 4),
            'ultGain': round(sum(gain[1] for gain in gains), 4), 'stunGain': sum(gain[2] for gain in gains),
            'resonanceGain': sum(hit[1] for hit in buildup),
            'resonanceByHitLevel': [Release.curve(row.get('BloodDamageElement')) or [0] for row in rows],
            'buildupHits': buildup,
            'requiresStunned': kind == 'Execution', **({'requiresEnemyAttack': True} if manual else {}),
            'isComboStarter': not parents, 'requiredPrevSkillIds': list(map(str, parents)),
            **({'enforceCombo': True} if parents and not manual else {}),
            'inputKey': input_key or DEFAULT_INPUT[kind], 'comboSource': 'dt_command',
            'iconUrl': self.icons[SKILL_ICON[kind]], 'sourceIds': list(map(str, damage_ids)),
            **({'weaponResources': list(resource)} if resource else {}),
            **({'suppressRegenTrack': 'primary'} if suppress else {}),
            **({'chargeTicks': charge} if charge else {}),
            **({'teamBuff': buff} if buff else {}),
            **({'teamShield': shield} if shield else {}),
        }
        ticks = reviewed_hit_ticks(self.release.root, action['id'], damage_ids)
        if ticks is not None:
            action['hitTimingEstimated'] = False
            offsets = ticks
        if offsets is not None:
            assert len(offsets) == len(packets) and offsets == sorted(offsets)
            action['directHitTimings'] = [{'tick': tick, **packet} for tick, packet in zip(offsets, packets)]
            if battle_clock:
                action['hitTimingClock'] = 'battle'
            action['hitsContinueAfterAction'] = offsets[-1] > duration
        elif packets:
            action['estimatedDirectHits'] = packets
        self.actions.append(action)
        return action['id']

    def basics(self, groups, *, resource=(), suppress=False):
        return [self.action(sid, 'BasicAttack', f'A{index}', packets, detail,
                            resource=resource[index - 1] if resource else (), suppress=suppress)
                for index, (sid, packets, detail) in enumerate(groups, 1)]

    def route(self, name, actions, **details):
        self.guides.append({'name': name, 'actions': actions, **details})

    def result(self):
        return {
            'character': {'id': str(self.cid), 'numericId': self.cid, 'code': PUBLIC_CODES[self.cid],
                          'avatarUrl': self.avatar, 'skillIcons': self.icons, 'weaponResource': self.weapon},
            'actions': self.actions, 'combos': self.guides,
        }


def skink(b):
    a = b.basics([(10101011,[1898],1010001),(10101021,[1900],1010002),(10101031,[1904,1905,1906],1010004),
                  (10101041,[1911],1010005)], resource=[(change(1),)] * 4)
    z = b.action(10102001,'ChargeAttack','蓄力匿形',[1908,1909],1010003,charge=7)
    e = [b.action(sid,'SelfSkill',f'短镖 E{i}',[packet], 1010009 + i,resource=(change(-1,min=1),))
         for i, (sid, packet) in enumerate([(10102011,1937),(10102012,1939),(10102013,1941)],1)]
    hold = b.action(10102014,'SelfSkill','蓄力六镖',[1943,1945,1947,1949,1951,5009],1010013,seconds=1.9,
                    input_key='长按 E',charge=5,resource=(change(min=6,set=0),))
    b.action(10101001,'BasicAttack','冲刺攻击',[1918,1919],1010006,input_key='Shift 后 LMB',resource=(change(1),))
    b.action(10102021,'BasicAttack','化解反击',[1916],1010007,manual=True,resource=(change(1),))
    b.action(10102022,'BasicAttack','极限闪反',[1931,1932,1933],1010008,input_key='极限闪避后 LMB',manual=True,resource=(change(2),))
    b.action(10103001,'Ultimate','Q',[5003],1010014,name='深渊涌现而出',
             buff=team_buff('深渊涌现而出',50,{'elemDmg': {'辐射':0.15}},'全队辐射伤害 +15% · 50秒'))
    b.action(10102033,'ChainSkill','奇袭',[1914,5004,5005],1010009,resource=(change(2),))
    b.action(10105001,'Execution','处决',[*repeated(1921,4),5326],1010015,name='处决技')
    b.route('普攻四连',a,condition='普攻每段命中回 1 点短镖，上限 6 点')
    b.route('三段后接蓄力匿形',[*a[:3],z],condition='普攻第 3 或第 4 段后长按普攻，匿形中成功闪避额外回 2 点短镖（待模拟）')
    b.route('短镖三连',e,opening={'primary':3},condition='每次短按 E 消耗 1 点短镖，三连至少需要 3 点')
    b.route('满短镖长按 E',[hold],opening={'primary':6},condition='短镖满 6 点时长按 E，消耗全部短镖')


def cordelia(b):
    a = b.basics([(10111011,[862],1011001),(10111021,[867,869,868],1011002)],
                 resource=[(change(10),)] * 2,suppress=True)
    # Normal and counter A3 share damage frames 22/40/59/61 and spin recovery at 22/40/59.
    third_hits = [873,874,875,875]
    third_timing = dict(seconds=1.0, offsets=[4,7,10,10],
                        resource=(change(3,tick=4),change(3,tick=7),change(4,tick=10)), suppress=True)
    a.append(b.action(10111031,'BasicAttack','A3',third_hits,1011003,**third_timing))
    b.actions[-1]['hitTimingEstimated'] = False
    a.append(b.action(10111041,'BasicAttack','A4',[877,878,879],1011004,resource=(change(10),),suppress=True))
    z = b.action(10112012,'ChargeAttack','蓄力一级',repeated(4807,8),1011007,charge=7,seconds=1.8,
                 parents=[10111041],resource=(change(-40,min=40,maxExclusive=80),),suppress=True)
    # The A4 follow-up enters the full attack after the shared IA_Mouse0 0.2 s Hold trigger.
    full = b.action(10112011,'ChargeAttack','蓄力二级',[*repeated(912,20),*repeated(913,2),*repeated(880,24)],
                    charge=2,seconds=3.4,parents=[10111041],resource=(change(-80,min=80),),suppress=True)
    verify_details([(b.details[1011008]['Values'],[*repeated(912,20),*repeated(913,2)]),
                    (b.details[1011009]['Values'],repeated(880,24))],b.damage)
    e = b.action(10114001,'SelfSkill','骑乘接收尾',[900,901],seconds=1.6,
                 resource=(change(16),),suppress=True)
    b.actions[-1]['staminaCost'] = 24
    # The recorded fastest cancel skips the sustained ride and still plays its finisher.
    cancel = b.action(10114001,'SelfSkill','E取消',[*repeated(900,5),901],name='骑乘 · 快速收尾',
                      seconds=1.5,offsets=[6,7,7,8,8,10],suffix='_cancel',
                      input_key='E → 快速接左键',resource=(change(1,tick=7),change(10,tick=10)),suppress=True)
    b.actions[-1].update(durationSource='measured',staminaCost=6,staminaThreshold=1)
    rush = b.action(10111001,'BasicAttack','冲刺攻击',[896],1011012,input_key='Shift 后 LMB',
                    resource=(change(10),),suppress=True)
    # Cordelia_RushAttack_Runtime: ANConfigTeamResourcesModify at action start.
    b.actions[-1]['staminaCost'] = -10
    # The recorded deflect replaces A3 before its first hit. Measure from A3 startup.
    a3_parry = b.action(10114011,'BasicAttack','A3 化解',[903],1011006,name='A3 化解',
                         suffix='_a3',input_key='LMB 后短按 RMB',seconds=1.4,offsets=[7],
                         parents=[10111021,10114001,10114002],resource=(change(40,tick=7),),suppress=True)
    b.actions[-1].update(durationSource='measured',staminaCost=-90,staminaRecoveryTick=7,staminaThreshold=1,
                         inputBranchReason='需在 A2 或骑乘收尾后衔接，化解按钮亮起时短按右键')
    b.action(10111032,'BasicAttack','化解接三段',third_hits,1011010,manual=True,**third_timing)
    b.actions[-1]['hitTimingEstimated'] = False
    b.action(10111042,'BasicAttack','极限闪反',[890,891,892],1011011,input_key='极限闪避后 LMB',manual=True,suppress=True)
    q = b.action(10113001,'Ultimate','Q',[909,*repeated(910,4)],1011018,name='恶作剧大作战',
                 resource=(change(80),),suppress=True)
    # Cordelia_ChainSkill restores 10 points at frames 55 and 78.
    b.action(10112001,'ChainSkill','奇袭',[882,882,883],1011017,
             resource=(change(10,tick=9),change(10,tick=13)),suppress=True)
    b.action(10115001,'Execution','处决',[885,886],1011013,name='处决技',suppress=True)
    b.route('普攻四连',a,condition='每段普攻获得 10 点链锯转速')
    b.route('冲刺攻击',[rush],usage='rotation')
    b.route('普攻四连接一级蓄力',[*a,z],condition='A4 后长按普攻，链锯转速至少 40 且低于 80，消耗 40 点')
    b.route('绝技接四段和二级蓄力',[q,a[3],full],condition='绝技获得 80 点链锯转速并直接 A4，随后长按普攻消耗 80 点')
    b.route('E 收尾接 A3、A4',[e,*a[2:]],condition='短按 E 骑乘，可切后台；切回等骑乘收尾后，可直接接 A3')
    b.route('E 收尾接 A3 化解和 A4',[e,a3_parry,a[3]],
            condition='E 收尾后起手 A3，化解按钮亮起时短按右键。化解命中获得 40 点链锯转速并恢复 90 点体力')
    b.route('E 快速收尾接 A3 化解和 A4',[cancel,a3_parry,a[3]],
            condition='点按 E 后尽早按左键接 A3。快速收尾约 1.5 秒，结算骑乘命中和收尾击。化解按钮亮起时短按右键，再接 A4。')
    b.route('普攻接 A3 化解和二级蓄力',[*a[:2],a3_parry,a[3],full],opening={'primary':10},
            condition='起手至少有 10 点链锯转速。A3 化解回 40 点，接 A4 后转速满 80 时长按普攻')


def susan(b):
    a = b.basics([(10131011,[1972],1013001),(10131021,[1974,1976],1013002),(10131031,[1978,1956],1013003),
                  (10131041,[1980,1982],1013004),(10131051,[1984],1013005)])
    e = b.action(10133002,'SelfSkill','素白信笺',[1999,2001,2003],1013011,
                 resource=(change(min=6,set=0),change(1,'secondary')))
    free = b.action(10133003,'SelfSkill','特约专送',[1999,2001,2003],1013011,
                    input_key='松开 E', parents=[10131041],resource=(change(1,'secondary'),))
    hold = b.action(10133001,'SelfSkill','蓄力暗纹信件',[*repeated(1992,5),1995],1013012,charge=2,input_key='长按 E',
                    resource=(change(track='secondary',min=2,set=0),change(1,'auxiliary')))
    # IA_Mouse0 starts the skill after 0.2 s. The background charge enters the shot by frame 92.
    z = b.action(10132001,'ChargeAttack','蓄力镀银信函',[1997],1013009,charge=18,seconds=2.4,
                 resource=(change(track='auxiliary',min=1,set=0),))
    b.action(10131001,'BasicAttack','冲刺攻击',[2005],1013006,input_key='Shift 后 LMB')
    b.action(10132003,'BasicAttack','化解反击',[1968],1013007,manual=True)
    b.action(10132004,'BasicAttack','极限闪反',[1970],1013008,input_key='极限闪避后 LMB',manual=True)
    b.action(10134001,'Ultimate','Q',[2007,4550],1013013,name='死亡信件已送达',
             buff=team_buff('死亡信件已送达',50,{'elemDmg':{'重力':0.15}},'全队重力伤害 +15% · 50秒'))
    entry = b.action(10132101,'ChainSkill','奇袭',[1954,1986,1988,1990],1013010,resource=(change(1,'secondary'),),
                     buff=team_buff('加急特派',50,{'damageDeepening':0.08},'全队伤害加深 +8% · 50秒'))
    b.action(10135001,'Execution','处决',[1958,1959,1960,1961,1962],1013014,name='处决技')
    b.route('普攻五连',a)
    b.route('特约专送接普攻五段',[*a[:4],free,a[4]],condition='A4 后在特约专送窗口短按 E，免耗单点送递，随后直接 A5')
    b.route('奇袭接信笺、暗纹信件与镀银信函',[entry,e,hold,z],condition='奇袭先给 1 点多线送递，满 6 点单点送递短按 E 再得 1 点，满 2 点后长按 E 解锁镀银信函')


def faessy(b):
    normal = change(track='auxiliary',max=0)
    aim = change(track='auxiliary',min=1)
    a = b.basics([(1014101101,[1042],1014001),(1014101102,[1045,1045,1046],1014002),
                  (1014101103,[1049,1051],1014003),(1014101104,[*repeated(1056,3),1058,1058],1014004)],
                  resource=[(normal,change(points)) for points in (15,30,30,45)])
    e = b.action(1014400101,'SelfSkill','手雷',[1040],1014019,resource=(normal,change(track='auxiliary',set=1)))
    shot = b.action(1014400101,'SelfSkill','点按射击',repeated(1038,5),1014011,suffix='_shot',input_key='LMB',
                    resource=(aim,change(-10,min=10),change(20,'secondary')))
    burst = b.action(1014400101,'SelfSkill','蓄力持续射击',repeated(1039,20),1014012,suffix='_burst',input_key='长按 LMB',
                      seconds=1.2,charge=2,resource=(aim,change(min=6)))
    b.actions[-1]['locksForeground'] = True
    exit_aim = b.action(1014400101,'SelfSkill','射击派生',[1065],1014013,suffix='_exit',
                        resource=(change(track='auxiliary',min=1,set=0),))
    release = b.action(1014400201,'SelfSkill','释放压力',[1066],1014015,suffix='_release',input_key='派生',
                       resource=(change(track='secondary',min=120,set=0),),
                       shield={'name':'松弛心态','durationTicks':500,'summary':'全队获得护盾 · 50秒'})
    push_packets = [1063, 1063, 1063, 1062]
    push = b.action(1014400201,'SelfSkill','推开烦扰',push_packets,input_key='RMB',
                    resource=(aim,change(-60,min=60)))
    free_push = b.action(1014400202,'SelfSkill','免耗推开烦扰',push_packets,input_key='RMB',
                         resource=(normal,),parents=[1014101103])
    b.actions[-1].update(followUpWindows={a[2]: {'start':9,'end':15,'preferred':9}},
                         inputBranchReason='A3 起手后 0.883–1.417 秒内短按化解，不消耗慵懒感')
    b.action(1014100101,'BasicAttack','冲刺攻击',[5303],1014007,input_key='Shift 后 LMB',resource=(normal,change(15)))
    b.action(1014200201,'BasicAttack','化解反击',[1050,1052],1014005,manual=True,resource=(normal,change(30)))
    b.action(1014200101,'BasicAttack','极限闪反',[*repeated(1069,4),1060],1014006,input_key='极限闪避后 LMB',manual=True,
             resource=(normal,change(30)))
    b.action(1014800101,'Ultimate','Q',[1067],1014017,name='我要认真了')
    b.action(1014700103,'ChainSkill','奇袭',[1035,1036,1037],1014018,resource=(change(set=120),))
    b.action(1014500101,'Execution','处决',[1075,1057,*repeated(1072,6)],1014008,name='处决技')
    b.route('普攻四连',a,condition='四段普攻分别回 15／30／30／45 点慵懒感')
    b.route('手雷接点按射击与派生',[e,shot,exit_aim],condition='短按 E 进入射击状态，点按普攻耗 10 点慵懒感并回 20 点小憩时间，再按 E 退出射击')
    b.route('手雷接满仓持续射击',[e,burst,release,exit_aim],opening={'primary':120},condition='以 120 点慵懒感起手，射击中长按普攻转为小憩时间，满 120 点触发释放压力')
    b.route('手雷接推开烦扰',[e,push],opening={'primary':60},condition='射击状态下，短按化解消耗 60 点慵懒感')
    b.route('普攻三段接免耗推开烦扰',[*a[:3],free_push],condition='A3 接键窗口内短按化解，不消耗慵懒感')


def morgane(b):
    a = b.basics([(15071011,[1527],1507001),(15071021,[1530,1531],1507002),(15071031,[1533,1533,1534],1507003),
                  (15071041,[1536,1537,1538,1539,1540],1507004),(15071051,[1542,1543,1544],1507005)],
                  resource=[(),(),(),(change(5,'secondary'),),(change(3,'secondary'),)])
    # Both variants use the State3 switch window after the held input.
    z = b.action(15071071,'ChargeAttack','蓄力攻击',repeated(1525,3),1507006,charge=7,
                 resource=(change(track='secondary',maxExclusive=10),))
    pain = b.action(15071071,'ChargeAttack','蓄力引爆苦痛',[*repeated(1525,3),*repeated(1508,10)],suffix='_pain',
                    charge=7,seconds=1.8,resource=(change(track='secondary',min=10,set=0),))
    verify_details([(b.details[1507007]['Values'],repeated(1508,10))],b.damage)
    for thought in range(50, 150, 10):
        hits = thought // 10
        offsets = list(range(3, 3 + 2 * hits, 2))
        cast = b.action(15074001, 'SelfSkill', f'触碰真实·{thought}思绪',
                        [*repeated(1513, 3), *repeated(1514, hits - 3)],
                        suffix='_short' if thought == 50 else f'_thought{thought}', seconds=(offsets[-1] + 2) / 10,
                        offsets=offsets, battle_clock=False, suppress=True,
                        resource=(change(min=thought, maxExclusive=thought + 10),
                                  *(effect for tick in offsets for effect in
                                    (change(-10, tick=tick), change(1, 'secondary', tick=tick)))))
        b.route(f'{thought}思绪引导', [cast], opening={'primary':thought},
                condition=f'起手有 {thought}–{thought + 9} 点思绪，每档结算一段并叠加苦痛')
    full = b.action(15074001,'SelfSkill','触碰真实·满思绪', [*repeated(1513,3),*repeated(1514,13)],1507013,
                    seconds=3.6,offsets=list(range(3,34,2)),battle_clock=False,suppress=True,
                    resource=(change(min=150), *(change(-10,tick=tick) for tick in range(3,32,2)),
                              *(change(1,'secondary',tick=tick) for tick in range(3,34,2))))
    b.action(15071001,'BasicAttack','冲刺攻击',[1546],1507010,input_key='Shift 后 LMB')
    b.action(15071061,'BasicAttack','极限闪反',[1528],1507009,input_key='极限闪避后 LMB',manual=True,resource=(change(3,'secondary'),))
    b.action(15071081,'BasicAttack','化解反击',[1533,1533,1534],1507008,manual=True)
    b.action(15073001,'Ultimate','Q',[1552,*repeated(1554,30),1556],1507015,name='终末降临于此',
             seconds=1.5,offsets=[5,*range(10,156,5),155],
             buff=team_buff('直面真实',50,{'damageDeepening':0.12},'全队伤害加深 +12% · 50秒',last_hit=True))
    b.action(15072012,'ChainSkill','奇袭',[1516,*repeated(1517,8),1518],1507014,seconds=1.8,resource=(change(50),))
    b.action(15075001,'Execution','处决',[1520,1521,1522,1523],1507011,name='处决技')
    b.route('普攻五连',a,condition='A4 和 A5 每次命中叠 1 层苦痛，上限 10 层')
    b.route('普攻蓄力',[z],condition='目标苦痛低于 10 层时，长按普攻打出普通蓄力')
    b.route('满思绪引导接苦痛引爆',[full,pain],condition='满 150 点思绪开 E，目标叠满 10 层苦痛后长按普攻引爆并清空层数')


def tinsley(b):
    axe = change(track='auxiliary',max=0)
    a = b.basics([(15091013,[2017,2018],1509001),(15091022,[2022,2023,2024,2025],1509002),
                  (15091032,[2030,2031,2032],1509003)],resource=[(axe,),(axe,),(axe,change(1))])
    # After the estimated 0.2 s hold trigger, releasing at frames 32, 49, and 45
    # already enters the charged attack. Later timeouts are only for continued holding.
    z1 = b.action(15091011,'ChargeAttack','蓄力一段',[2019],1509007,charge=8,seconds=1.5,resource=(axe,change(1)))
    z2 = b.action(15091021,'ChargeAttack','蓄力二段',[2026],1509008,charge=11,seconds=1.8,resource=(axe,change(1)))
    z3 = b.action(15091031,'ChargeAttack','蓄力三段',[2036],1509009,charge=10,seconds=1.7,resource=(axe,change(1)))
    aimed = change(track='auxiliary',min=1)
    enter_aim = change(track='auxiliary',set=1)
    leave_aim = change(track='auxiliary',set=0)

    def gun_action(skill, label, damage, detail=None, *, windows=None, **options):
        action_id = b.action(skill,'SelfSkill',label,damage,detail,**options)
        action = b.actions[-1]
        action.update(durationSource='unpacked_clock',hitTimingEstimated=False)
        if windows:
            action['coaxialWindows'] = windows
        return action_id

    e = gun_action(15094001,'切换枪炮',[],seconds=0.8,resource=(axe,change(min=1),enter_aim))
    cuts = [gun_action(skill, label, [packet], 1509019, seconds=seconds, offsets=[hit],
                       windows=[window], resource=(axe,enter_aim))
            for skill, label, packet, seconds, hit, window in ((15094011,'派生斩击',5110,1.3,4,[5,8]),
                (15094021,'A2 派生斩击',5112,1.4,3,[4,8]),(15094031,'三段派生斩击',5114,1.5,4,[5,10]))]
    bullet = gun_action(15094001,'发射三发钢弹',[2041,2043,2043],1509017,suffix='_shot',input_key='LMB',
                        seconds=1.2,offsets=[0,3,7],
                        resource=(aimed,change(-1,min=1),change(3,'secondary')))
    heavy = gun_action(15094001,'发射多合金重弹',[2042],1509018,suffix='_heavy',input_key='LMB',
                       seconds=2.6,offsets=[16],
                       resource=(aimed,change(max=0),leave_aim,change(-1,'reserve',min=1),change(3,'secondary',tick=16)))
    b.action(15091101,'BasicAttack','冲刺攻击',[5025],1509006,input_key='Shift 后 LMB',resource=(axe,))
    b.action(15091201,'BasicAttack','化解反击',[5022,5023],1509004,manual=True,resource=(axe,))
    b.action(15096301,'BasicAttack','极限闪反',[2052],1509005,input_key='极限闪避后 LMB',manual=True,resource=(axe,change(1)))
    ultimate = {}
    for layers in range(0,13,3):
        ultimate[layers] = b.action(15093001,'Ultimate','Q' if not layers else f'Q·{layers}层',[2011,*repeated(2012,layers)],
                                    1509020 if not layers else None,seconds=1.6,
                                    name='调试实验' if not layers else f'调试实验 · {layers} 层弱点击破',
                                    suffix=f'_{layers}' if layers else '',
                                    resource=(change(track='secondary',min=layers,max=layers,set=0),leave_aim))
    chain = b.action(15097001,'ChainSkill','奇袭',[2038,2039],1509022,resource=(change(1),leave_aim))
    b.action(15095001,'Execution','处决',[*repeated(2045,2),2046],1509013,name='处决技',resource=(leave_aim,))
    b.route('三段蓄力接十二层引爆',[z1,z2,z3,cuts[2],*repeated(bullet,3),heavy,ultimate[12]],
            condition='蓄力一至三段各装一份钢弹，装满时追加一发重弹。三段蓄力后按 E 派生斩击进枪炮，点按三次发射钢弹，再打重弹，叠满 12 层弱点击破后开绝技。')
    b.route('三段蓄力',[z1,z2,z3],condition='斧形态连续长按普攻，每段蓄力获得一份钢弹')
    b.route('奇袭接三段蓄力',[chain,z3],
            condition='奇袭后可直接三段蓄力，再获得一份钢弹')
    b.route('满弹连射接重弹',[e,*repeated(bullet,3),heavy,ultimate[12]],opening={'primary':3},
            condition='已有三份钢弹时按 E 进枪炮，发射三组钢弹后接重弹，绝技引爆 12 层弱点击破')
    b.route('瞄准连续发射钢弹',[e,bullet,bullet],opening={'primary':2},condition='备有两份钢弹，每隔 1.2 秒可再次点按，切人结束瞄准')
    b.route('普攻三连',a,condition='A3 命中获得一份钢弹',usage='catalog')
    b.route('普攻一段接二段蓄力',[a[0],z2],condition='A1 后长按普攻，二段蓄力获得一份钢弹',usage='catalog')
    b.route('两段普攻接三段蓄力',[*a[:2],z3],condition='A2 后长按普攻，三段蓄力获得一份钢弹',usage='catalog')
    b.route('A2 派生斩击接钢弹',[*a[:2],cuts[1],bullet],opening={'primary':1},
            condition='A2 后按 E 派生斩击并进入枪炮，每次点按单独发射',usage='catalog')
    b.route('普攻装弹接钢弹',[*a,cuts[2],bullet],condition='A3 装弹后按 E 派生斩击并进入枪炮，点按普攻发射钢弹并附加 3 层弱点击破',usage='catalog')


def update_doc(results, roster):
    intro = '<!-- public-newcomer-actions:start -->'
    end = '<!-- public-newcomer-actions:end -->'
    rows = [
        intro, '## 公测新增角色的估算', '',
        '公测 1.0.0.17 有这六位角色的指令表、攻击行和技能面板。各技能的运行时序导出缺失，'
        '当前时长均为经验值。倍率和段数优先逐项与技能面板对照。普通命中按本文开头的规则折算，'
        '合轴窗口、时停和时缓暂缺，使用动作结束作为切人点。自身顿帧暂取该动作对应伤害行的最大单次配置，'
        '已合入表中默认记录时长。引导、弹仓和持续状态另见表后。', '',
        '| 角色 | 动作 | 动作 ID | 记录时长（秒） | 命中段数 | 待核信息 |',
        '| --- | --- | --- | ---: | ---: | --- |',
    ]
    for result in results:
        for a in result['actions']:
            if a['durationSource'] == 'unpacked_clock':
                continue
            pending = '走表时间、命中帧、合轴起点' if a['hitTimingEstimated'] else '走表时间、合轴起点'
            if a.get('chargeTicks'):
                pending += f'、蓄力门槛（暂用 {a["chargeTicks"]/10:g} 秒）'
            if not a['hitCount']:
                pending = '走表时间、形态切换时点'
            hitstop_ticks = 0 if a['durationSource'] == 'measured' else math.floor(a['hitstopSec'] * 10 + 0.5)
            recorded = (a['durationTicks'] + hitstop_ticks) / 10
            rows.append(f'| {roster[int(result["character"]["id"])]["name"]} | {a["name"]} | `{a["id"]}` | '
                        f'{recorded:g} | {a["hitCount"]} | {pending} |')
    rows += ['', '### 尚待核对的角色分支', '',
             '- 蓝舌。普攻、追击、奇袭按文案补短镖。影中刃爪·匿形成功闪避回镖属于敌方交互分支。绝技减抗和本性 VI 短镖叠层已接入。普通长按 E 按表的四轻两重六段。',
             '- 考狄莱。骑乘每 0.1 秒消耗 4 点战术耐力并恢复 1 点转速，命中以后翻倍，收尾固定获得 10 点转速。首次接触暂按骑乘后 0.3 秒，收尾暂按 1 秒。实际接触次数、翻倍有效区间及锯片驻留仍待核。',
             '- 梭闪。特约专送暂用与普通素白信笺相同的三段。A4 后免耗窗口、技能牵引目标数量、联动命中帧待核。',
             '- 菲斯。持续射击按当前慵懒感和动作时长结算，每 0.05 秒消耗 6 点慵懒感并回复 6 点小憩时间。松弛心态按释放压力的估算命中时点触发护盾及相关增益。本性 I 按 10 次治疗结算，A2 至 A4 后的空档按每秒 15 点恢复慵懒感。摸鱼起始帧、形态切人、护盾吸收和松手时最后一发的有效判定待核。',
             '- 摩戈。E 收录 50 至 150 点思绪，以 10 点一档逐 0.2 秒结算。中档命中与收招时点为估算。绝技接续切到下一位队友，回场或到期引爆，结算独立爆炸伤害及增益。周期伤害暂按原设半秒间隔，和回场同刻时先结算该跳。实际走表节奏待核。',
             '- 汀思黎。满 3 颗钢弹时补充重弹。当前分别记录两种弹药，先切枪炮再开火。两类弹各附 3 层弱点击破。绝技按 0、3、6、9、12 层消耗并结算。受击触发蓄力派生、空中和特殊处决、满钢弹时游戏是否同步扣弹待核。瞄准和开火间隔见公测动作时序审计。',
             '- 六位角色的位移、聚怪、多目标计数、未解析的天赋及条件本性仍需运行时状态。', '', end]
    content = DOC.read_text()
    if intro in content:
        begin = content.index(intro)
        finish = content.index(end, begin) + len(end)
        content = content[:begin] + '\n'.join(rows) + content[finish:]
    else:
        content = content.rstrip() + '\n\n' + '\n'.join(rows) + '\n'
    DOC.write_text(content)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path, nargs='?', default=OUTPUT.parents[4] / 'SilverPalaceAssets')
    args = parser.parse_args()
    release = Release(args.assets, tables_only=True)
    roster = {int(character['id']): character for character in read_json(OUTPUT / 'release-roster.json')}

    setups = [
        (1010, skink, depot('短镖',6,6)),
        (1011, cordelia, depot('链锯转速',120,0,-5)),
        (1013, susan, depot('单点送递',6,6,1,secondaryName='多线送递',secondaryMax=2,auxiliaryName='联合送递',auxiliaryMax=1)),
        (1014, faessy, depot('慵懒感',120,120,secondaryName='小憩时间',secondaryMax=120,auxiliaryName='射击状态',auxiliaryMax=1)),
        (1507, morgane, depot('思绪',150,150,3,secondaryName='苦痛',secondaryMax=10)),
        (1509, tinsley, depot('三发钢弹',3,0,secondaryName='弱点击破',secondaryMax=12,auxiliaryName='枪炮形态',auxiliaryMax=1,reserveName='多合金重弹',reserveMax=1)),
    ]
    results = []
    for cid, build, weapon in setups:
        character = roster[cid]
        builder = Builder(release,cid,character,weapon)
        build(builder)
        assert len({a['id'] for a in builder.actions}) == len(builder.actions)
        results.append(builder.result())
    def compact(value):
        return json.dumps(value,ensure_ascii=False,separators=(',',':'))
    def format_result(entry):
        actions = ',\n'.join('      ' + compact(action) for action in entry['actions'])
        combos = ',\n'.join('      ' + compact(combo) for combo in entry['combos'])
        return ('  {\n    "characterId": ' + compact(entry['character']['id']) + ',\n    "actions": [\n' + actions
                + '\n    ],\n    "combos": [\n' + combos + '\n    ]\n  }')
    entries = ',\n'.join(map(format_result, results))
    (OUTPUT / 'release-new-characters.json').write_text(f'[\n{entries}\n]\n')
    stats = ',\n'.join('  ' + compact(entry['character']) for entry in results)
    (OUTPUT / 'release-new-character-stats.json').write_text(f'[\n{stats}\n]\n')
    update_doc(results, roster)
    print(f'Generated {len(results)} characters and {sum(len(entry["actions"]) for entry in results)} actions.')


if __name__ == '__main__':
    main()
