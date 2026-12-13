"""Timing helpers for public runtime records and execution timing references."""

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
        action.update(durationTicks=round(battle_frames / 6), durationSource="unpacked_clock",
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


def execution_clock_integral(progress: float, keys) -> float:
    elapsed = 0.0
    for (start, first, _, leave), (end, last, arrive, _) in zip(keys, keys[1:]):
        width = end - start
        u = min(1.0, max(0.0, (progress - start) / width))
        a = 2 * first - 2 * last + width * (leave + arrive)
        b = 3 * (last - first) - width * (2 * leave + arrive)
        elapsed += width * u * (first + u * (width * leave / 2 + u * (b / 3 + u * a / 4)))
    return elapsed
