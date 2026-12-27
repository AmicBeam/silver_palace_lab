#!/usr/bin/env python3
"""Match playable action hits and direct recovery nodes to public release tables."""

import argparse
import json
import math
from collections import defaultdict
from pathlib import Path

from sync_release_loadouts import OUTPUT, Release, read_json
from sync_release_new_characters import verify_details
from action_timing import (REVIEWED_ACTION_STATES, REVIEWED_HIT_STATES, apply_ultimate_clock_timing,
                           ordinary_coaxial_windows, reviewed_action_timing, reviewed_hit_ticks,
                           runtime_frame, runtime_state_records)


REX_BRANCH_STATES = {
    '1503_15034012_BasicAttack': ('Rex/Attack/Rex_StickAttack1', 'State1'),
    '1503_15034013_BasicAttack': ('Rex/Attack/Rex_StickAttack2', 'State1'),
    '1503_15032002_ChargeAttack': ('Rex/Focus/Rex_FocusSkill2', 'State4'),
}

PUBLIC_RUNTIME_STATES = {
    **REX_BRANCH_STATES,
    '1001_10011091_BasicAttack': ('Munin/Attack/Munin_PerfectDodgeAttack', 'State2'),
    '1001_10011003_BasicAttack': ('Munin/Step/Munin_StepCounterAttack', 'State1'),
    '1001_10017001_ChainSkill': ('Munin/Chain/Munin_ChainSkill', 'State1'),
    '1002_10021001_BasicAttack': ('Hugin/RushAttack/Hugin_RushAttack', 'State1'),
    '1002_10021011_BasicAttack': ('Hugin/Attack/Hugin_Attack1', 'State1'),
    '1002_10021091_BasicAttack': ('Hugin/Attack/Hugin_PerfectDodgeAttack', 'State1'),
    '1002_10021003_BasicAttack': ('Hugin/Step/Hugin_StepCounterAttack', 'State1'),
    '1002_10027001_ChainSkill': ('Hugin/Chain/Hugin_ChainSkill', 'State1'),
    '1009_10092005_BasicAttack': ('Lisa/Attack/Lisa_CounterAttack', 'State2'),
}


def public_timing(assets, damage, runtime_state):
    runtime, state = runtime_state
    records = runtime_state_records(read_json(assets / f'SPSkill/{runtime}_Runtime.json'), state)
    hit_frames = public_attack_frames(records)
    rows = [damage[event['AttackInfoBGID']['NetIndex']] for _, event in hit_frames]
    timing = {
        'ticks': [int((frame + 3) // 6) for frame, _ in hit_frames],
        'coaxialWindows': ordinary_coaxial_windows(records),
        'sourceIds': [str(row.get('LegacyDamageID') or event['AttackInfoID'])
                      for row, (_, event) in zip(rows, hit_frames)],
    }
    return rows, timing


def public_attack_frames(records):
    attacks = sorted((record['Properties'] for record in records if record['Type'] == 'ANConfigFieldAttack'),
                     key=lambda props: runtime_frame(props, 'Start'))
    hit_frames = []
    for props in attacks:
        event = props['AttackEventInfo']
        start = runtime_frame(props, 'Start')
        end = runtime_frame(props, 'End')
        interval = event.get('TraceInterval', 0) * 60
        max_count = max(1, event.get('TickTraceMaxCount', 1))
        hit_frames.extend((start + index * interval, event) for index in range(max_count)
                          if index == 0 or (interval > 0 and start + index * interval < end))
    return sorted(hit_frames, key=lambda item: item[0])


def ashley_flare_skill(assets, damage):
    runtime = read_json(assets / 'SPSkill/Ashley/Self/Ashley_FlareSelfSkill_Runtime.json')
    opening, ranged, pursuit = (runtime_state_records(runtime, state) for state in ('State2', 'State3', 'State4'))

    def pursuit_start(records):
        return next(runtime_frame(record['Properties'], 'End') for record in records
                    if record['Type'] == 'ANConfigSkillStateTimeOut'
                    and record['Properties'].get('TargetState') == 'ESkillState::State4')

    transition = pursuit_start(opening)
    # The initial distance check selects one of two equivalent opening volleys.
    assert transition == pursuit_start(ranged) and public_attack_frames(opening) == public_attack_frames(ranged)
    opening_hits = public_attack_frames(opening)
    pursuit_hits = public_attack_frames(pursuit)
    assert len(opening_hits) == 4 and len(pursuit_hits) == 9
    hit_frames = opening_hits + [(transition + frame, event) for frame, event in pursuit_hits]
    end = transition + next(runtime_frame(record['Properties'], 'Start') for record in pursuit
                            if record['Type'] == 'ANConfigSetInvalid')
    # The opening switch window runs up to the state transition. The pursuit keeps it open.
    switch_windows = ordinary_coaxial_windows(opening, transition)
    follow_up_windows = ordinary_coaxial_windows(pursuit, end - transition)
    assert transition % 6 == 0 and switch_windows == [(0, transition // 6)] and follow_up_windows[0][0] == 0
    rows = [damage[event['AttackInfoBGID']['NetIndex']] for _, event in hit_frames]
    return rows, {
        'ticks': [int((frame + 3) // 6) for frame, _ in hit_frames],
        'coaxialWindows': [(0, transition // 6 + follow_up_windows[0][1])],
        'sourceIds': [str(row['LegacyDamageID']) for row in rows],
        'timingEstimated': False,
        'clock': {'durationTicks': (end + 5) // 6, 'durationSource': 'unpacked_clock',
                  'baseValidHitTimeSec': end / 60},
    }


def detective_ultimate(assets, damage, action_id, code):
    runtime_path = f'{code}/Ultimate/{code}_Ultimate_Runtime'
    runtime = read_json(assets / f'SPSkill/{runtime_path}.json')
    records = runtime_state_records(runtime, 'State2')
    attack = next(record['Properties'] for record in records if record['Type'] == 'ANConfigFieldAttack')
    trap = read_json(assets / f'LogicRes/DevelopGame/BattleDevelop/Summon/Trap/Summoned_Trap_{code}GravityField.json')
    loop = next(state for state in trap[0]['Properties']['SummonedAssemblyData']['SummonedStateConfigs']
                if state['PhaseTag'] == 'Loop')
    period = next(record['Properties']['TrapPeriodSeconds'] for record in trap if record['Type'] == 'SPTrapStrategy_Cyclical')
    pulse = next(record['Properties'] for record in trap if record['Type'] == 'SPTrapStrategy_Attack')
    pulse_event = next(value for value in pulse.values() if isinstance(value, dict) and 'AttackInfoBGID' in value)
    pulse_ticks = [round(index * period * 10) for index in range(math.ceil(loop['StateDuration'] / period))]
    rows = [damage[attack['AttackEventInfo']['AttackInfoBGID']['NetIndex']]] + [
        damage[pulse_event['AttackInfoBGID']['NetIndex']]] * len(pulse_ticks)
    clock = {'id': action_id}
    apply_ultimate_clock_timing([clock], {runtime_path: runtime})
    del clock['id']
    return rows, {
        'ticks': [0, *pulse_ticks],
        'sourceIds': [str(row['LegacyDamageID']) for row in rows],
        'timingEstimated': True,
        'clock': {**clock, 'hitTimingClock': 'battle', 'hitsContinueAfterAction': True},
    }


ALF_PUBLIC_PACKETS = {
    # C_SkillDetailsTable 1004001–1004017 identifies the packet counts and curves.
    '1004_10041001_BasicAttack': ([4790], [6]),
    '1004_10041002_BasicAttack': ([4783, 4782], [5, 5]),
    '1004_perfect_dodge': ([440] * 8, [6] * 8),
    '1004_10041011_BasicAttack': ([422], [2]),
    '1004_10041021_BasicAttack': ([424, 425], [2, 4]),
    '1004_10041031_BasicAttack': ([427, 428], [5, 5]),
    '1004_10041041_SelfSkill': ([4481] + [4482] * 6, [3] * 7),
    '1004_10042003_SelfSkill': ([4481] + [4482] * 6, [4] * 7),
    '1004_10042001_SelfSkill': ([4481] + [4482] * 6, [1] * 7),
    '1004_10042005_BasicAttack': ([4484] * 3, [4, 5, 6]),
    '1004_10042004_ChargeAttack': ([4809] + [4810] * 6, [10] * 7),
    '1004_10042002_ChargeAttack': ([4486] + [4487] * 6, [10] * 7),
    '1004_10042011_ChainSkill': ([435], [8]),
    '1004_10044001_SelfSkill': ([4814, 4785] + [4786] * 6, [2] + [5] * 7),
    '1004_10044002_Ultimate': ([459] + [457] * 11, [2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]),
}

PUBLIC_SKILL_PACKETS = {
    '1003_10031053_BasicAttack': ([4939], [5]),
    '1003_10031063_BasicAttack': ([4941], [5]),
    '1003_10032021_BasicAttack': ([1139], [5]),
    '1003_perfect_dodge': ([1123], [5]),
    '1003_10031101_ChainSkill': ([1098] + [1100] * 5 + [1099], [3, 4, 5, 6, 7, 8, 9]),
    '1005_10053002_SelfSkill': ([4195, 4196], [3, 5]),
    '1005_10053003_SelfSkill': ([4203] * 3, [4, 6, 7]),
    '1005_10054001_standard_ChargeAttack': ([4205], [16]),
    '1005_10054001_perfect_ChargeAttack': ([1233], [16]),
    '1005_10051004_BasicAttack': ([5093], [5]),
    '1005_perfect_dodge': ([1225] * 2, [4, 5]),
    '1005_10053001_Ultimate': ([5305], [6]),
    '1006_10062004_SelfSkill': ([1433] * 3 + [1435] * 3 + [1436] * 3, list(range(8, 17))),
    '1006_perfect_dodge': ([1438], [5]),
    '1007_10071141_BasicAttack': ([480, 481, 4417], [4, 6, 8]),
    '1007_10072101_ChainSkill': ([485, 487] + [488] * 4 + [486], [3, 5, 7, 8, 9, 10, 13]),
    '1007_10073001_Ultimate': ([528] * 10, list(range(2, 48, 5))),
    '1007_10074001_SelfSkill': ([4436] + [4416] * 6, [6, 6, 16, 26, 36, 46, 56]),
    '1007_10074002_SelfSkill': ([492], [5]),
    '1007_10074003_SelfSkill': ([4432] * 3 + [4433] * 3 + [4434] * 3 + [4435], list(range(3, 13))),
    '1007_perfect_dodge': ([4418], [5]),
    '1504_15041005_Ultimate': ([1833], [0]),
    '1505_15051031_BasicAttack': ([952] * 5, [1, 2, 3, 4, 5]),
    '1505_15051051_BasicAttack': ([938], [6]),
    '1505_15051101_ChargeAttack': ([954] + [955] * 5, [3, 4, 5, 6, 7, 8]),
    '1505_15053001_Ultimate': ([959] + [960] * 5, [0, 10, 20, 30, 40, 50]),
    '1505_perfect_dodge': ([971] * 5, [3, 4, 5, 6, 7]),
}

# Counts and curves from C_SkillDetailsTable, with action branches from DT_Command.
# Null offsets use the simulator's estimated timing where no matching runtime was published.
PUBLIC_REVIEWED_PACKETS = {
    '1003_10031001_BasicAttack': ([1139], None),
    '1006_10061001_BasicAttack': ([1455, 1456], None),
    '1006_10061003_BasicAttack': ([1455, 1456], None),
    '1007_10076301_BasicAttack': ([490], None),
    '1008_perfect_dodge': ([756], None),
    '1009_perfect_dodge': ([1396], None),
    '1009_10091001_BasicAttack': ([1398] * 3, [6, 7, 8]),
    '1009_10092011_ChainSkill': ([1379] * 3 + [1380], [13, 13, 13, 14]),
    '1016_perfect_dodge': ([1291, 1292, 1293], None),
    '1501_perfect_dodge': ([567], None),
    '1501_15013002_Ultimate': ([563] * 5 + [564] * 4 + [565], [0, 2, 3, 5, 6, 18, 19, 21, 22, 23]),
    '1502_perfect_dodge': ([1161, 1161, 1162], [2, 3, 4]),
    '1502_15021051_BasicAttack': ([1164] * 6 + [1165, 1166], [3, 3, 3, 3, 4, 4, 12, 13]),
    '1502_15022011_SelfSkill': ([4530], [10]),
    '1502_15022012_SelfSkill': ([4530], [3]),
    '1502_15022021_ChainSkill': ([1171], [10]),
    '1503_perfect_dodge': ([1724, 1725, 1724, 1725, 5118], None),
    '1504_15042003_SelfSkill': ([1809] * 4, None),
    '1505_15051001_BasicAttack': ([962] * 6, [1, 2, 3, 4, 5, 6]),
    '1505_15051003_BasicAttack': ([968], None),
}

def cynthia_roll_timing(runtime, depots):
    preparation = next(record['Properties'] for record in runtime_state_records(runtime, 'State1')
                       if record['Type'] == 'ANConfigSkillStateTimeOut'
                       and record['Properties'].get('TargetState') == 'ESkillState::State2')
    roll = runtime_state_records(runtime, 'State2')
    attack = next(record['Properties'] for record in roll
                  if record['Type'] == 'ANConfigFieldAttack'
                  and record['Properties']['AttackEventInfo'].get('AttackInfoBGID'))
    event = attack['AttackEventInfo']
    start = runtime_frame(attack, 'Start')
    width = runtime_frame(attack, 'End') - start
    interval = event['TraceInterval'] * 60
    preparation_frames = runtime_frame(preparation, 'End')
    assert interval > 0
    ticks = [round((preparation_frames + start + index * interval) / 6)
             for index in range(event['TickTraceMaxCount']) if index * interval < width]
    recovery = next(record['Properties'] for record in roll if record['Type'] == 'ANConfigConsumeDepot'
                    and record['Properties'].get('DepotOperationType') == 'EDepotOperationType::RegainContinuous'
                    and record['Properties'].get('bOperationEnergy'))
    depot = next(depot for depot in depots[0]['Properties']['AmmoDepots'] if depot['ID'] == recovery['DepotID'])
    sugar = {
        'startFrame': preparation_frames + runtime_frame(recovery, 'Start'),
        'endFrame': preparation_frames + runtime_frame(recovery, 'End'),
        'perSecond': recovery['OperationEnergyValue'] * 100 / depot['BulletMaxEnergy'],
    }
    return event['AttackInfoBGID']['NetIndex'], ticks, sugar


def cynthia_leap_hits(runtime, enhanced_runtime):
    def state(runtime, key):
        return runtime_state_records(runtime, key)

    def timeout(records):
        return next(runtime_frame(record['Properties'], 'End') for record in records
                    if record['Type'] == 'ANConfigSkillStateTimeOut')

    def hit(records, offset=0):
        attack = next(record['Properties'] for record in records if record['Type'] == 'ANConfigFieldAttack')
        return attack['AttackEventInfo']['AttackInfoBGID']['NetIndex'], math.ceil((offset + runtime_frame(attack, 'Start')) / 6)

    normal = state(runtime, 'State2')
    highlight = state(runtime, 'State3')
    return {
        '1505_15052010_SelfSkill': [hit(normal, timeout(state(runtime, 'State1')))],
        '1505_15052010_highlight_SelfSkill': [hit(highlight), hit(normal, timeout(highlight))],
        '1505_15052010_enhanced_SelfSkill': [hit(state(runtime, 'State4'))],
        '1505_15052011_SelfSkill': [hit(state(enhanced_runtime, 'State6'))],
    }

REVIEWED_SKILL_DETAILS = {
    '1001_10011081_SelfSkill': 1001005,
    '1001_10011091_BasicAttack': 1001007,
    '1001_10011003_BasicAttack': 1001008,
    '1001_10017001_ChainSkill': 1001010,
    '1001_10013001_Ultimate': 1001015,
    '1002_10021051_BasicAttack': 1002005,
    '1002_10021091_BasicAttack': 1002007,
    '1002_10021003_BasicAttack': 1002008,
    '1002_10027001_ChainSkill': 1002010,
    '1002_10023001_Ultimate': 1002015,
    '1003_10031001_BasicAttack': 1003007,
    '1006_10061001_BasicAttack': 1006008,
    '1006_10061003_BasicAttack': 1006006,
    '1007_10076301_BasicAttack': 1007005,
    '1008_10083001_Ultimate': 1008013,
    '1008_perfect_dodge': 1008014,
    '1009_perfect_dodge': 1009006,
    '1009_10091001_BasicAttack': 1009007,
    '1009_10092011_ChainSkill': 1009019,
    '1016_perfect_dodge': 1016006,
    '1501_perfect_dodge': 1501012,
    '1501_15013002_Ultimate': 1501023,
    '1502_15021051_BasicAttack': 1502005,
    '1502_15022021_ChainSkill': 1502009,
    '1502_15022011_SelfSkill': 1502010,
    '1502_15023001_Ultimate': 1502011,
    '1502_perfect_dodge': 1502012,
    '1503_perfect_dodge': 1503009,
    '1504_15042003_SelfSkill': 1504009,
    '1505_15051001_BasicAttack': 1505008,
    '1505_15051003_BasicAttack': 1505010,
}


def summon_timing(assets):
    summon_dir = assets / 'LogicRes/DevelopGame/BattleDevelop/Summon'
    enforcer_hits = []
    for path in sorted((summon_dir / 'Bentham').glob('Summoned_Bentham_Enforcer*.json')):
        summon = read_json(path)
        static = next(entry['Properties']['SummonedAssemblyData'] for entry in summon
                      if 'SummonedAssemblyData' in entry['Properties'])
        duration = static['SummonedStateConfigs'][0]['StateDuration']
        cycle = next(record['Properties'] for record in summon if record['Type'] == 'SPTrapStrategy_Cyclical')
        # The published 28 rounds include the terminal scan for the equal-length windows.
        for index in range(math.floor((duration - cycle['DelayTime']) / cycle['TrapPeriodSeconds'] + 1e-6) + 1):
            time = cycle['DelayTime'] + index * cycle['TrapPeriodSeconds']
            enforcer_hits.append((max(0, 6 + round(time * 60) - 161) + 3) // 6)
    spear = read_json(summon_dir / 'AssemblyData/Summon_AssemblyData_GratiaSpearNew.json')
    flight, pulse, burst = (entry['Properties']['FlyerAttackEventInfo'] for entry in spear
                            if entry['Type'] == 'SPFlyerStrategy_Attack')
    states = next(entry['Properties']['SummonedAssemblyData']['SummonedStateConfigs']
                  for entry in spear if 'SummonedAssemblyData' in entry['Properties'])
    loop = next(state['StateDuration'] for state in states if state['PhaseTag'] == 'Loop')
    interval = pulse['TraceInterval']
    pulse_ticks = [int(index * interval * 10 + 0.5) for index in range(math.ceil(loop / interval))]
    flight_id, pulse_id, burst_id = (event['AttackInfoBGID']['NetIndex'] for event in (flight, pulse, burst))
    return {
        '1008_10083001_Ultimate': ([760] * len(enforcer_hits), sorted(enforcer_hits)),
        '1502_15023001_Ultimate': (
            [flight_id] + [pulse_id] * len(pulse_ticks) + [burst_id],
            [0, *pulse_ticks, round(loop * 10)],
        ),
    }


def build_profiles(assets, actions, executions):
    release = Release(assets, tables_only=True)
    damage = release.index('c', 'damageinfo')
    by_legacy = defaultdict(list)
    for row in damage.values():
        by_legacy[str(row.get('LegacyDamageID'))].append(row)
    logic = assets / 'LogicRes/Configs/Data'
    attack_ids = defaultdict(set)
    for path in (logic / 'AttackInfo').glob('DT_AttackInfo_Hero_*.json'):
        attack_ids[path.stem.rsplit('_', 1)[-1]].update(read_json(path)[0]['Rows'])
    skill_recovery = {}
    for path in (logic / 'PawnUniqueSkillDTs').glob('DT_SkillData_Hero_*.json'):
        for key, row in read_json(path)[0].get('Rows', {}).items():
            if row.get('SkillRecoverEnergyID', -1) > 0:
                skill_recovery[key] = row['SkillRecoverEnergyID']
    recovery = {row['RowName']: row for row in release.table('c', 'skillrecoverenergy')}
    # These editor actions use a damage-group or synthetic ID for the actual input skill.
    skill_ids = {'1003_10031011_BasicAttack': '10031001', '1004_10044002_Ultimate': '10043001'}

    def packets(rows):
        return [[row['ID'], round(row.get('LightBleed_EnergyAmount', 0), 4),
                 round(row.get('HitPermanentLiquid', 0), 4),
                 row.get('Stun_Hit', 0) + row.get('Stun_Ailments', 0),
                 Release.curve(row.get('BloodDamageElement')) or [0],
                 Release.curve(row.get('Lev_DamageScales')) or [0], row.get('Purse_Rate', 0)] for row in rows]

    profiles = {}
    for action in actions:
        action_id = action['id']
        if action.get('combatUnavailableReason'):
            continue
        timing = {}
        if action_id == '1501_15014202_BasicAttack':
            continue  # Legacy editor step. These damage packets now belong to the automatic pursuit.
        if action_id == '1501_15014201_SelfSkill':
            rows, timing = ashley_flare_skill(assets, damage)
        elif action_id in PUBLIC_RUNTIME_STATES:
            rows, timing = public_timing(assets, damage, PUBLIC_RUNTIME_STATES[action_id])
        elif action['skillType'] == 'Execution':
            rows = [damage[hit['id']] for hit in executions[action_id]['hits']]
        else:
            if not action.get('sourceIds'):
                continue
            rows = []
            for source in action['sourceIds']:
                matches = by_legacy[source]
                if len(matches) > 1:
                    matches = [row for row in matches if str(row['ID']) in attack_ids[action['characterId']]]
                if len(matches) != 1:
                    raise ValueError(f'{action_id} damage {source} has {len(matches)} matches')
                rows.append(matches[0])
        if not timing and action['skillType'] != 'Execution' and len(rows) != action['hitCount']:
            raise ValueError(f'{action_id} hit count differs from source rows')

        skill_id = skill_ids.get(action_id, action['skillId'])
        direct = recovery.get(skill_recovery.get(skill_id), {})
        if any(direct.get(key) for key in ('ChainSkillEnergy_Recover_Rate', 'UltimateEnergy_Recover_Rate',
                                           'UltimateEnergy_Recover_Value')):
            raise ValueError(f'{action_id} has an unsupported direct recovery field')
        fixed = direct.get('ChainSkillEnergy_Recover_Value', 0)
        hits = packets(rows)
        if action_id == '1003_10031011_BasicAttack':  # This skill recovery node settles with the first hit.
            hits[0][1] += fixed
            fixed = 0
        profiles[action_id] = {'hits': hits, **timing, **({'castReactor': fixed} if fixed else {})}
    for action_id in ('1001_10011003_BasicAttack', '1002_10021003_BasicAttack', '1002_10021091_BasicAttack',
                      '1009_10092005_BasicAttack', *REX_BRANCH_STATES):
        rows, timing = public_timing(assets, damage, PUBLIC_RUNTIME_STATES[action_id])
        profiles[action_id] = {'hits': packets(rows), **timing}
    for action_id, code in (('1001_10013001_Ultimate', 'Munin'), ('1002_10023001_Ultimate', 'Hugin')):
        rows, timing = detective_ultimate(assets, damage, action_id, code)
        profiles[action_id].update(hits=packets(rows), **timing)
    for action_id, (damage_ids, ticks) in (ALF_PUBLIC_PACKETS | PUBLIC_SKILL_PACKETS).items():
        old = profiles.get(action_id, {})
        assert all(str(damage_id) in attack_ids[action_id.split('_', 1)[0]] for damage_id in damage_ids)
        profiles[action_id] = {**old, 'hits': packets([damage[damage_id] for damage_id in damage_ids]),
                               'ticks': ticks, 'sourceIds': list(map(str, damage_ids))}
    for action_id, (damage_ids, ticks) in (PUBLIC_REVIEWED_PACKETS | summon_timing(assets)).items():
        assert all(str(damage_id) in attack_ids[action_id.split('_', 1)[0]] for damage_id in damage_ids)
        profiles[action_id] = {**profiles.get(action_id, {}), 'hits': packets([damage[damage_id] for damage_id in damage_ids]),
                               'sourceIds': list(map(str, damage_ids)), 'timingEstimated': True,
                               **({'ticks': ticks} if ticks is not None else {})}
    for action_id, profile in profiles.items():
        ticks = reviewed_hit_ticks(assets, action_id, [hit[0] for hit in profile['hits']])
        if ticks is not None:
            profile.update(ticks=ticks, timingEstimated=False)
    cynthia_roll = read_json(assets / 'SPSkill/Cynthia/Attack/Cynthia_Attack4_Runtime.json')
    cynthia_depots = read_json(assets / (
        'LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData/Cynthia/WeaponData/'
        'BattleEmptyHand/Logic/BattleEmptyHand_Logic_AmmoDepot_Cynthia.json'))
    roll_damage_id, roll_ticks, roll_sugar = cynthia_roll_timing(cynthia_roll, cynthia_depots)
    profiles['1505_15051041_BasicAttack'] = {
        'rollSugar': roll_sugar,
        'hits': packets([damage[roll_damage_id]] * len(roll_ticks)),
        'ticks': roll_ticks,
        'sourceIds': [str(roll_damage_id)] * len(roll_ticks),
        'timingEstimated': False,
    }
    cynthia = assets / 'SPSkill/Cynthia/Skill'
    leap_hits = cynthia_leap_hits(read_json(cynthia / 'Cynthia_Skill_Runtime.json'),
                                 read_json(cynthia / 'Cynthia_Skill_Enhanced_Runtime.json'))
    for action_id, hits in leap_hits.items():
        profiles[action_id] = {'hits': packets([damage[damage_id] for damage_id, _ in hits]),
                               'ticks': [tick for _, tick in hits],
                               'sourceIds': [str(damage_id) for damage_id, _ in hits],
                               'timingEstimated': False}
    newcomer_actions = {action['id']: action for entry in read_json(OUTPUT / 'release-new-characters.json')
                        for action in entry['actions']}
    for action_id, (runtime, state, use_invalid_frame) in REVIEWED_ACTION_STATES.items():
        profile = profiles.setdefault(action_id, {'hits': []})
        damage_ids = [hit[0] for hit in profile['hits']]
        if not damage_ids:
            damage_ids = list(map(int, newcomer_actions[action_id]['sourceIds']))
        profile.update(reviewed_action_timing(read_json(assets / f'SPSkill/{runtime}_Runtime.json'),
                                             state, damage_ids, use_invalid_frame))
    lisa_press = '1009_10093011_SelfSkill'
    if profiles[lisa_press].get('timingEstimated') is False:
        _, timing = public_timing(assets, damage, REVIEWED_HIT_STATES[lisa_press])
        profiles[lisa_press]['coaxialWindows'] = timing['coaxialWindows']
    quench_tick = damage[624]
    assert str(quench_tick['ID']) in attack_ids['1501']
    profiles['1501_15013001_Ultimate']['quenchHit'] = packets([quench_tick])[0]
    for action_id, damage_id in {
        '1504_15041005_Ultimate': 1835,
        '1016_10164101_SelfSkill': 1299,
    }.items():
        assert str(damage_id) in attack_ids[action_id.split('_', 1)[0]]
        profiles[action_id]['summonHit'] = packets([damage[damage_id]])[0]
    for action_id, damage_id in {
        '1005_10053002_SelfSkill': 1231,  # 预热摄制
        '1011_10111011_BasicAttack': 863,  # 鬼点子生成中
        '1503_15034031_SelfSkill': 1770,  # 本性 VI 落雷
        '1505_15051041_BasicAttack': 918,  # 本性 VI 甜度过量
        '1505_15051051_BasicAttack': 916,  # 甜度过量派生
    }.items():
        assert str(damage_id) in attack_ids[action_id.split('_', 1)[0]]
        profiles.setdefault(action_id, {'hits': []})['conditionalHit'] = packets([damage[damage_id]])[0]
    shield_rows = release.index('c', 'shieldinfotable')
    profiles['1502_15022011_SelfSkill']['shields'] = [
        {'scale': Release.curve(row['SourceAttributeRates']), 'flat': Release.curve(row['ShieldBaseValues'])}
        for row in (shield_rows[150201], shield_rows[150202]) if row['SourceAttributeType'] == 'MAXHP'
    ]
    assert len(profiles['1502_15022011_SelfSkill']['shields']) == 2
    firtho_config = read_json(logic.parent / 'SPCharacterDataDriven/InstanceCharacterData/Firtho/BP_CustomizedProcess_Firtho.json')
    bleed = next(entry['Properties'] for entry in firtho_config if 'BleedDamageSkill' in entry.get('Properties', {}))
    assert bleed['BleedDamageSkill']['ID'] == 10032011
    heal_rows = [damage[1078], damage[1116]]
    assert all(row['DamageCalType'] == 'Heal' and row['SourceAttribute'] == 'Causer_MAXHP' for row in heal_rows)
    profiles['1003_10032011_SelfSkill']['vitality'] = {
        'costValue': bleed['Damage_Value'],
        'costIntervalTicks': round(bleed['Tick_Interval'] * 10),
        'costPulseCount': round(bleed['BleedDuration'] / bleed['Tick_Interval']),
        'heals': [[row['ID'], Release.curve(row['Lev_DamageScales']), Release.curve(row['Lev_DamageAdds'])]
                  for row in heal_rows],
    }
    details = release.index('c', 'skilldetailstable')
    verify_details([(details[detail_id]['Values'], [hit[0] for hit in profiles[action_id]['hits']])
                    for action_id, detail_id in REVIEWED_SKILL_DETAILS.items()], damage)
    return profiles


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    args = parser.parse_args()
    profiles = build_profiles(args.assets, read_json(OUTPUT / 'actions.json'),
                              read_json(OUTPUT / 'execution-damage.json')['actions'])
    entries = ',\n'.join(f'  {json.dumps(key)}: {json.dumps(profile, separators=(",", ":"))}'
                         for key, profile in profiles.items())
    (OUTPUT / 'release-action-resources.json').write_text(f'{{\n{entries}\n}}\n')


if __name__ == '__main__':
    main()
