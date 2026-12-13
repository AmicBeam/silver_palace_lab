#!/usr/bin/env python3
"""Build execution packets from the extracted v3.0 combat runtime and tables."""

import argparse
import json
import math
from pathlib import Path

from action_timing import execution_clock_integral


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "packages/engine/src/data/execution-damage.json"
LEGACY_ID = "LegacyDamageID(Legacy DamageInfo ID for migration compatibility and debugging)"
RUNTIMES = {
    "1001_10015001_Execution": "Munin/Execute/Munin_Execution1_Stand",
    "1001_10015101_Execution": "Munin/Execute/Munin_Execution2_Stand",
    "1002_10025001_Execution": "Hugin/Execute/Hugin_Execution1_Stand",
    "1002_10025002_Execution": "Hugin/Execute/Hugin_Execution2_Stand",
    "1003_exec_default": "Firtho/Execute/Firtho_Execution1_Stand",
    "1004_10045001_Execution": "Alf/Execution/Alf_Execution1_Stand",
    "1005_10055003_Execution": "Grimm/Execute/Grimm_Execution1_Stand",
    "1006_10066011_Execution": "Lorin/Execute/Lorin_Execution1_Stand",
    "1007_10075001_Execution": "Argos/Execute/Argos_Execution1_Stand",
    "1008_10085001_Execution": "Bentham/Execution/Bentham_Execution1_Stand",
    "1009_10095001_Execution": "Lisa/Execution/Lisa_Execution1_Stand",
    "1016_10165001_Execution": "Guna/Execute/Guna_Execution1_Stand",
    "1501_15015001_Execution": "Ashley/Execute/Ashley_Execution1_Stand",
    "1501_15015101_Execution": "Ashley/Execute/Ashley_Execution2_Stand",
    "1502_15025001_Execution": "Gratia/Execute/Gratia_Execution1_Stand",
    "1502_15025101_Execution": "Gratia/Execute/Gratia_Execution2_Stand",
    "1503_15035001_Execution": "Rex/Execute/Rex_Execution1_Stand",
    "1503_15035101_Execution": "Rex/Execute/Rex_Execution2_Stand_Predator",
    "1504_15045001_Execution": "Rosy/Execute/Rosy_Execution_Stand",
    "1504_15045002_Execution": "Rosy/Execute/Rosy_Execution2_Stand",
    "1505_15056001_Execution": "Cynthia/Execution/Cynthia_Execution1_Stand",
}


def read(path):
    return json.loads(path.read_text())


def column(row, prefix):
    return next(value for key, value in row.items() if key.startswith(prefix))


def level_values(serialized):
    return [float(value) for value in serialized.strip("()").split(",")]


def damage_packet(row, tick):
    pipeline = {"Pursue_Damage": "followup_direct", "Normal": "normal_direct"}[column(row, "DamageCalType")]
    source = {"Causer_ATK": "attack", "Causer_DEF": "defense", "Causer_MAXHP": "maxHp",
              "Target_MAXHP": "targetMaxHp"}[column(row, "SourceAttribute")]
    flat = level_values(row.get("Lev_DamageAdds", "(0)"))
    ult_gain = round(row.get("HitPermanentLiquid", 0), 4)
    return {
        "id": row["ID"], "tick": tick, "scales": level_values(row["Lev_DamageScales"]),
        "pipeline": pipeline, "source": source, "reactorGain": round(row.get("LightBleed_EnergyAmount", 0), 4),
        **({"ultGain": ult_gain} if ult_gain else {}),
        **({"flat": flat} if any(flat) else {}),
    }


def level_coefficients(tables):
    rows = sorted(read(tables / "levelcoefficientinfo.json"), key=lambda row: column(row, "ID"))
    return [column(row, "PursueDamageValueCoefficient") / 10_000 for row in rows]


def write_profiles(data):
    header = json.dumps(data["flatByLevel"], separators=(",", ":"))
    actions = ",\n".join(f"    {json.dumps(action)}: {json.dumps(profile, separators=(',', ':'))}"
                          for action, profile in data["actions"].items())
    OUT.write_text(f'{{\n  "flatByLevel": {header},\n  "actions": {{\n{actions}\n  }}\n}}\n')


def refresh_public_packets(assets):
    tables = assets / "TableData/Binary/Client/c"
    rows = {row["ID"]: row for row in read(tables / "damageinfo.json")}
    data = read(OUT)
    data["flatByLevel"] = level_coefficients(tables)
    for profile in data["actions"].values():
        profile["hits"] = [damage_packet(rows[hit["id"]], hit["tick"]) for hit in profile["hits"]]
    write_profiles(data)


def build_profile(root, name, rows, release_rows, keys):
    path = f"SPSkill/{name}_Runtime.json"
    records = read(root / path)
    pauses = [r["Properties"] for r in records if r["Type"] == "ANConfigTimeDilation_UltimateSpec"]
    # When nested states use the same clock curve, use the outer execution window.
    pause = max(pauses, key=lambda p: p["EndFrame"] - p.get("StartFrame", 0), default=None)
    seen = set()
    hits = []
    attacks = (r["Properties"] for r in records if r["Type"] == "ANConfigFieldAttack")
    for props in sorted(attacks, key=lambda p: p.get("StartFrame", 0)):
        event = props["AttackEventInfo"]
        if "AttackInfoBGID" not in event:  # Ally buff fields have no damage packet.
            continue
        damage_id = event["AttackInfoBGID"]["NetIndex"]
        group = (damage_id, event.get("AttackGroup", 0))
        # Repeated scans of the same attack group hit the preview target once.
        if group in seen:
            continue
        seen.add(group)
        row = rows[damage_id]
        # The archive supplies the runtime layout. The public release supplies damage values.
        # Join by the stable damage ID because NetIndex is local to each export.
        release_row = release_rows[row[LEGACY_ID]]
        frame = props.get("StartFrame", 0)
        if pause:
            assert pause["DilationCurve"]["ObjectPath"].endswith("/TimeDilationCurve_Execution.0")
            start, end = pause.get("StartFrame", 0), pause["EndFrame"]
            overlap = max(0, min(frame, end) - start)
            frame += (end - start) * execution_clock_integral(overlap / (end - start), keys) - overlap
        hits.append(damage_packet(release_row, math.floor((frame + 3) / 6)))
    assert hits, path
    return {"runtime": path, "hits": hits}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive_root", type=Path, help="directory with the extracted SPSkill and TableData")
    parser.add_argument("--release-root", type=Path, required=True,
                        help="public release export used for execution damage and resources")
    args = parser.parse_args()
    root = args.archive_root
    tables = root / "TableData/Binary/Client/c"
    rows = {row["ID"]: row for row in read(tables / "damageinfo.json")}
    release_table = args.release_root / "TableData/Binary/Client/c/damageinfo.json"
    release_rows = {row[LEGACY_ID]: row for row in read(release_table) if LEGACY_ID in row}
    curve_path = root / "LogicRes/Configs/Curve/TimeDilation/TimeDilationCurve_Execution.json"
    curve_keys = read(curve_path)[0]["Properties"]["FloatCurve"]["Keys"]
    keys = tuple((key["Time"], key["Value"], key["ArriveTangent"], key["LeaveTangent"]) for key in curve_keys)
    data = {
        # The public export stores this coefficient in ten-thousandths.
        "flatByLevel": level_coefficients(release_table.parent),
        "actions": {action: build_profile(root, runtime, rows, release_rows, keys) for action, runtime in RUNTIMES.items()},
    }
    write_profiles(data)


if __name__ == "__main__":
    main()
