"""Timing helpers for public runtime records and execution timing references."""

import json
from pathlib import Path
from typing import Any


ULTIMATE_CLOCK_STATES = {
    "1001_10013001_Ultimate": ("Munin/Ultimate/Munin_Ultimate_Runtime", ("State2",)),
    "1002_10023001_Ultimate": ("Hugin/Ultimate/Hugin_Ultimate_Runtime", ("State2",)),
}


def apply_ultimate_clock_timing(actions: list[dict[str, Any]], runtimes: dict[str, list[dict]]) -> None:
    # The public frame records name the curve. Its public key values are unavailable.
    clock_rate = 0.001
    for action in actions:
        if action["id"] not in ULTIMATE_CLOCK_STATES:
            continue
        path, states = ULTIMATE_CLOCK_STATES[action["id"]]
        runtime = runtimes[path]
        by_name = {entry["Name"]: entry for entry in runtime}
        skill = next(entry for entry in runtime if entry["Type"] == "SPSkillUniData")
        tasks = {row["Key"].split("::")[-1]: row["Value"]["ConfigList"]
                 for row in skill["Properties"]["TaskConfigData"]}
        battle_frames = 0.0
        paused_frames = 0.0
        for state in states:
            records = [by_name[ref["ObjectName"].rsplit(":", 1)[1].rstrip("'")] for ref in tasks[state]]
            foreground_frames = max(entry["Properties"]["EndFrame"] for entry in records
                                    if entry["Type"] == "ANConfigAtomicState" and entry["Properties"].get("bUnSwitchable"))
            pause = next((entry["Properties"] for entry in records
                          if entry["Type"] == "ANConfigTimeDilation_UltimateSpec"), None)
            clock_window = max(0, min(foreground_frames, pause["EndFrame"]) - pause.get("StartFrame", 0)) if pause else 0
            curve_path = pause.get("DilationCurve", {}).get("ObjectPath", "") if pause else ""
            if clock_window and (curve_path.endswith("/TimeDilationCurve_Ultimate.0")):
                rate = clock_rate
                paused_frames += clock_window if clock_window * rate < 3 else 0
                battle_frames += foreground_frames - clock_window * (1 - rate)
            else:
                battle_frames += foreground_frames
        action.update(durationTicks=round(battle_frames / 6), durationSource="unpacked_clock", durationTimingEstimated=True,
                      cinematicPauseSec=round(paused_frames / 60, 7), timeStopMaskTicks=paused_frames // 6)


def runtime_frame(props: dict, boundary: str) -> int:
    return props.get(boundary + "Frame", round(props.get(boundary + "Time", 0) * 60))


def runtime_state_records(runtime: list[dict], state_key: str) -> list[dict]:
    skill = next((entry["Properties"] for entry in runtime if entry["Type"] == "SPSkillUniData"), {})
    state = next((entry["Value"] for entry in skill.get("TaskConfigData", [])
                  if entry["Key"].split("::")[-1] == state_key), {})
    by_name = {entry["Name"]: entry for entry in runtime}
    records = [by_name.get(ref["ObjectName"].rsplit(":", 1)[-1].rstrip("'")) for ref in state.get("ConfigList", [])]
    return records if all(record is not None for record in records) else []


def ordinary_coaxial_windows(records: list[dict], action_end: int | None = None) -> list[tuple[int, int]]:
    """Read ordinary switch windows for actions that finish without further input."""
    locks = [(runtime_frame(props, 'Start'), runtime_frame(props, 'End'))
             for entry in records if entry['Type'] == 'ANConfigAtomicState'
             and (props := entry['Properties']).get('bUnSwitchable')]
    windows = []
    for entry in records:
        props = entry['Properties']
        if entry['Type'] != 'ANConfigSetCoaxialWindow' or props.get('CoaxialWindowType'):
            continue
        start, end = max(0, runtime_frame(props, 'Start')), runtime_frame(props, 'End')
        if action_end is not None:
            end = min(end, action_end)
        intervals = [(start, end)]
        for lock_start, lock_end in locks:
            if lock_start >= lock_end:
                continue
            intervals = [
                part
                for lo, hi in intervals
                for part in ((lo, min(hi, lock_start)), (max(lo, lock_end), hi))
                if part[0] < part[1]
            ]
        for lo, hi in intervals:
            first, last = (lo + 5) // 6, (hi + 5) // 6
            if first < last:
                windows.append((first, last))
    return sorted(set(windows))


# Entry states checked against the public skill data and ordered damage rows.
REVIEWED_HIT_STATES = {
    '1003_10032010_SelfSkill': ('Firtho/Self/Firtho_SelfSkill', 'State3'),
    '1004_10041031_BasicAttack': ('Alf/Attack/Alf_Attack3', 'State2'),
    '1007_10071141_BasicAttack': ('Argos/Attack/Argos_Attack4-2', 'State2'),
    '1008_10084001_SelfSkill': ('Bentham/Strafe/Bentham_Strafe', 'State4'),
    '1008_10084002_SelfSkill': ('Bentham/Strafe/Bentham_Strafe_2', 'State3'),
    '1009_10093011_SelfSkill': ('Lisa/SelfSkill/Lisa_SelfSkill_Press', 'State4'),
    '1010_10102021_BasicAttack': ('Skink/Attack/Skink_CounterAttack', 'State4'),
    '1010_10102022_BasicAttack': ('Skink/Attack/Skink_PerfectDodgeAttack', 'State4'),
    '1011_10114011_BasicAttack': ('Cordelia/SelfSkill/Cordelia_SpecialCharge', 'State1'),
    '1501_15011031_BasicAttack': ('Ashley/Attack/Ashley_Attack3', 'State2'),
    '1501_15011111_BasicAttack': ('Ashley/FlareAttack/Ashley_FlareAttack1', 'State2'),
    '1502_15022011_SelfSkill': ('Gratia/Self/Gratia_SelfSkill', 'State2'),
    '1502_15022012_SelfSkill': ('Gratia/Self/Gratia_SelfSkill_Attack5', 'State2'),
    '1502_perfect_dodge': ('Gratia/CounterAttack/Gratia_PerfectDodge_Attack', 'State1'),
    '1504_15041041_BasicAttack': ('Rosy/Attack/Rosy_Attack4', 'State2'),
    '1507_15071011_BasicAttack': ('Morgane/Attack/Morgane_NormalAttack1', 'State3'),
    '1507_15071021_BasicAttack': ('Morgane/Attack/Morgane_NormalAttack2', 'State2'),
    '1507_15071061_BasicAttack': ('Morgane/Attack/Morgane_PerfectDodgeAttack', 'State2'),
}


# Public states with matching ordered hit packets and sufficient switch-frame evidence.
REVIEWED_ACTION_STATES = {
    '1001_10011001_BasicAttack': ('Munin/RushAttack/Munin_RushAttack', 'State1', False),
    '1001_10011031_BasicAttack': ('Munin/Attack/Munin_Attack3', 'State1', False),
    '1001_10011081_SelfSkill': ('Munin/Attack/Munin_Attack8', 'State3', False),
    '1002_10021021_BasicAttack': ('Hugin/Attack/Hugin_Attack2', 'State1', False),
    '1002_10021051_BasicAttack': ('Hugin/Attack/Hugin_Attack5', 'State1', False),
    '1005_10053002_SelfSkill': ('Grimm/Self/Grimm_Skill_1', 'State1', True),
    '1007_10071031_BasicAttack': ('Argos/Attack/Argos_Attack3', 'State1', False),
    '1007_10071141_BasicAttack': ('Argos/Attack/Argos_Attack4-2', 'State2', False),
    '1008_10081011_BasicAttack': ('Bentham/Attack/Bentham_Attack1', 'State1', False),
    '1008_10081041_BasicAttack': ('Bentham/Attack/Bentham_Attack4', 'State1', False),
    '1009_10091001_BasicAttack': ('Lisa/Attack/Lisa_RushAttack', 'State1', False),
    '1009_10091021_BasicAttack': ('Lisa/Attack/Lisa_Attack2', 'State1', False),
    '1009_10091031_BasicAttack': ('Lisa/Attack/Lisa_Attack3', 'State1', False),
    '1009_10091041_BasicAttack': ('Lisa/Attack/Lisa_Attack4', 'State1', False),
    '1009_10093011_SelfSkill': ('Lisa/SelfSkill/Lisa_SelfSkill_Press', 'State4', False),
    '1501_15011041_BasicAttack': ('Ashley/Attack/Ashley_Attack4', 'State1', False),
    '1503_15031011_BasicAttack': ('Rex/Attack/Rex_Attack1', 'State1', False),
    '1503_15031031_BasicAttack': ('Rex/Attack/Rex_Attack3', 'State1', False),
    '1503_15031041_BasicAttack': ('Rex/Attack/Rex_Attack4', 'State1', False),
    '1504_15041001_BasicAttack': ('Rosy/RushAttack/Rosy_RushAttack', 'State1', False),
    '1010_10101021_BasicAttack': ('Skink/Attack/Skink_Attack2', 'State1', False),
    '1010_10101031_BasicAttack': ('Skink/Attack/Skink_Attack3', 'State1', False),
    '1010_10101001_BasicAttack': ('Skink/Attack/Skink_Dodge_Attack', 'State1', False),
    '1013_10132003_BasicAttack': ('Susan/RushAttack/Susan_PerfectAttack', 'State1', False),
    '1014_1014101101_BasicAttack': ('Faessy/Attack/Faessy_Attack1', 'State1', False),
    '1014_1014100101_BasicAttack': ('Faessy/Attack/Faessy_DashAttack', 'State1', False),
    '1014_1014101103_BasicAttack': ('Faessy/Attack/Faessy_Attack3', 'State1', False),
    '1014_1014400201_SelfSkill': ('Faessy/Self/Faessy_SelfAttakGp', 'State2', True),
    '1014_1014400202_SelfSkill': ('Faessy/Self/Faessy_SelfAttakGpFree', 'State2', True),
    '1014_1014400201_release_SelfSkill': ('Faessy/Self/Faessy_SelfAttakGp', 'State3', True),
    '1507_15071041_BasicAttack': ('Morgane/Attack/Morgane_NormalAttack4', 'State2', True),
    '1509_15091201_BasicAttack': ('Tinsley/Attack/Tinsley_CounterAttack', 'State1', True),
}

def reviewed_hit_ticks(assets: Path, action_id: str, damage_ids: list[int]) -> list[int] | None:
    mapping = REVIEWED_HIT_STATES.get(action_id)
    if mapping is None:
        return None
    path, state = mapping
    source = assets / f'SPSkill/{path}_Runtime.json'
    if not source.is_file():
        return None
    runtime = json.loads(source.read_text(encoding='utf-8-sig'))
    records = runtime_state_records(runtime, state)
    attacks = sorted((record['Properties'] for record in records if record['Type'] == 'ANConfigFieldAttack'),
                     key=lambda props: runtime_frame(props, 'Start'))
    events = [props['AttackEventInfo'] for props in attacks]
    if ([event['AttackInfoBGID']['NetIndex'] for event in events] != damage_ids
            or any(event.get('TickTraceMaxCount', 1) > 1 for event in events)):
        raise ValueError(f'{action_id} no longer matches the reviewed runtime hits')
    return [(runtime_frame(props, 'Start') + 3) // 6 for props in attacks]


def reviewed_action_timing(runtime: list[dict], state: str, damage_ids: list[int], use_invalid_frame: bool) -> dict:
    records = runtime_state_records(runtime, state)
    attacks = sorted((entry['Properties'] for entry in records if entry['Type'] == 'ANConfigFieldAttack'),
                     key=lambda props: runtime_frame(props, 'Start'))
    if [props['AttackEventInfo']['AttackInfoBGID']['NetIndex'] for props in attacks] != damage_ids:
        raise ValueError(f'{state} no longer matches the reviewed damage packets')
    invalid_frames = {runtime_frame(entry['Properties'], 'Start') for entry in records if entry['Type'] == 'ANConfigSetInvalid'}
    if use_invalid_frame and len(invalid_frames) != 1:
        raise ValueError(f'{state} has no unique release frame for the recorded duration')
    action_end = min(invalid_frames, default=None)
    return {
        'ticks': [(runtime_frame(props, 'Start') + 3) // 6 for props in attacks],
        'timingEstimated': False,
        'coaxialWindows': ordinary_coaxial_windows(records, action_end),
        **({'clock': {'durationTicks': (action_end + 5) // 6,
                      'durationSource': 'unpacked_clock'}} if use_invalid_frame else {}),
    }


def execution_clock_integral(progress: float, keys) -> float:
    elapsed = 0.0
    for (start, first, _, leave), (end, last, arrive, _) in zip(keys, keys[1:]):
        width = end - start
        u = min(1.0, max(0.0, (progress - start) / width))
        a = 2 * first - 2 * last + width * (leave + arrive)
        b = 3 * (last - first) - width * (2 * leave + arrive)
        elapsed += width * u * (first + u * (width * leave / 2 + u * (b / 3 + u * a / 4)))
    return elapsed
