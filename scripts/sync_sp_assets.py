#!/usr/bin/env python3
"""
Offline data sync script for Silver Palace Lab.
Fetches & normalizes v0.10.82.1 static data from:
  1. https://sp-cbt2.csxylic.com/ (15 characters, 40 motives, 13 suits, 30 revelations, enemies)
  2. GitHub mc-ctrl/SilverPalaceAssets via `gh api` (DT_DamageInfo, DT_AttackEffect_*, DT_SkillRecoverEnergy)
  3. Authoritative constants from 《白银之城数据机制导论》(2026/12/05)

Writes deterministic JSON snapshots into packages/engine/src/data/.
"""

from __future__ import annotations

import concurrent.futures
import html
import json
import os
import re
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "packages" / "engine" / "src" / "data"
WIKI_BASE = "https://sp-cbt2.csxylic.com"
ASSET_REPO = "mc-ctrl/SilverPalaceAssets"

CHAR_IDS = [
    1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1016,
    1501, 1502, 1503, 1504, 1505,
]

CHAR_META: dict[int, dict[str, Any]] = {
    1001: {
        "code": "Munin", "displayName": "侦探（女）", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "ammo_energy", "name": "子弹 / 重力势能", "max": 100, "initial": 0, "regenPerSec": 0, "secondaryName": "子弹", "secondaryMax": 6, "secondaryInitial": 6},
    },
    1002: {
        "code": "Hugin", "displayName": "侦探（男）", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "ammo_energy", "name": "子弹 / 重力势能", "max": 100, "initial": 0, "regenPerSec": 0, "secondaryName": "子弹", "secondaryMax": 6, "secondaryInitial": 6},
    },
    1003: {
        "code": "Firtho", "displayName": "法索", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 5,
        "resource": {"mode": "hit_build", "name": "锯刃能量", "max": 10, "initial": 0, "regenPerSec": 0},
    },
    1004: {
        "code": "Alf", "displayName": "阿芙", "ultMax": 130, "ultReactorRefund": 10, "normalReactorRefund": 0,
        "resource": {"mode": "ammo", "name": "专属弹药", "max": 6, "initial": 6, "regenPerSec": 0},
    },
    1005: {
        "code": "Grimm", "displayName": "格林", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "clock_regen", "name": "一手情报", "max": 60, "initial": 0, "regenPerSec": 1.0},
    },
    1006: {
        "code": "Lorin", "displayName": "劳伦", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "hybrid_state", "name": "战斗本能", "max": 6, "initial": 0, "regenPerSec": 0, "secondaryName": "副蓄能", "secondaryMax": 60, "secondaryInitial": 60},
    },
    1007: {
        "code": "Argos", "displayName": "尔阁", "ultMax": 100, "ultReactorRefund": 15, "normalReactorRefund": 0,
        "resource": {"mode": "state_trigger", "name": "香槟泡沫", "max": 6, "initial": 6, "regenPerSec": 0},
    },
    1008: {
        "code": "Bentham", "displayName": "边沁", "ultMax": 130, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "ammo_clock", "name": "流动资产", "max": 6, "initial": 0, "regenPerSec": 0, "secondaryName": "技能仓", "secondaryMax": 40, "secondaryInitial": 40},
    },
    1009: {
        "code": "Lisa", "displayName": "咯噔队长", "ultMax": 130, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "clock_pressure", "name": "压力值", "max": 60, "initial": 60, "regenPerSec": 3.0},
    },
    1016: {
        "code": "Guna", "displayName": "古科", "ultMax": 100, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "channel_build", "name": "学术热忱", "max": 300, "initial": 0, "regenPerSec": 0},
    },
    1501: {
        "code": "Ashley", "displayName": "厄什栗", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "decay_timer", "name": "淬火状态", "max": 12, "initial": 0, "regenPerSec": -1.0, "secondaryName": "机枪热量", "secondaryMax": 120, "secondaryInitial": 120},
    },
    1502: {
        "code": "Gratia", "displayName": "库拉蒂", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "hit_clock_shield", "name": "战意", "max": 100, "initial": 0, "regenPerSec": 5.0},
    },
    1503: {
        "code": "Rex", "displayName": "雷可司", "ultMax": 130, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "dual_clock_state", "name": "怒意", "max": 60, "initial": 60, "regenPerSec": 1.0},
    },
    1504: {
        "code": "Rosy", "displayName": "红蔷薇", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "decay_count", "name": "玫瑰花瓣", "max": 6, "initial": 6, "regenPerSec": 0, "secondaryName": "燃烧能量", "secondaryMax": 8, "secondaryInitial": 0},
    },
    1505: {
        "code": "Cynthia", "displayName": "馨西亚二世", "ultMax": 100, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "fast_clock", "name": "甜度", "max": 100, "initial": 100, "regenPerSec": 6.0},
    },
}

STAT_LABEL_MAP = {
    "生命值": "flatHp",
    "生命值百分比": "hpPct",
    "攻击力": "flatAtk",
    "攻击力百分比": "atkPct",
    "防御力": "flatDef",
    "防御力百分比": "defPct",
    "暴击率": "critRate",
    "暴击伤害": "critDmg",
    "振幅系数": "ampRate",
    "振幅倍率": "ampMult",
    "晕眩效率伤害加深": "stunDmgBonus",
    "提升绝技准备效率": "ultChargeEff",
    "击破增势": "breakBoost",
    "伤害加成": "allDmg",
    "通用伤害加成": "allDmg",
    "重力伤害加成": "elemDmg_重力",
    "辐射伤害加成": "elemDmg_辐射",
    "燃烧伤害加成": "elemDmg_燃烧",
    "电激伤害加成": "elemDmg_电激",
    "凝结伤害加成": "elemDmg_凝结",
    "纯化伤害加成": "elemDmg_纯化",
    "腐化伤害加成": "elemDmg_腐化",
}

SKILL_TYPE_LABELS = {
    "BasicAttack": "普攻",
    "ChargeAttack": "蓄力",
    "SelfSkill": "技能",
    "Ultimate": "绝技",
    "ChainSkill": "奇袭技",
    "Execution": "处决技",
    "AssistantAttack": "辅助攻击",
}


def fetch_url(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "SilverPalaceLabSync/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read().decode("utf-8", errors="replace")


def gh_fetch_json(path: str) -> Any:
    meta = json.loads(subprocess.check_output(
        ["gh", "api", f"repos/{ASSET_REPO}/contents/{path}"],
        stderr=subprocess.DEVNULL,
    ))
    if isinstance(meta, list):
        return meta
    blob = subprocess.check_output(
        ["gh", "api", "-H", "Accept: application/vnd.github.raw+json", f"repos/{ASSET_REPO}/git/blobs/{meta['sha']}"],
        stderr=subprocess.DEVNULL,
    )
    return json.loads(blob)


def parse_num(val: str) -> float:
    s = val.strip().replace(",", "")
    if s.endswith("%"):
        return round(float(s[:-1]) / 100.0, 6)
    return float(s)


def clean_lines(html_str: str) -> list[str]:
    s = re.sub(r"<script[^>]*>.*?</script>", "\n", html_str, flags=re.S)
    s = re.sub(r"<style[^>]*>.*?</style>", "\n", s, flags=re.S)
    s = re.sub(r"<template[^>]*>.*?</template>", "\n", s, flags=re.S)
    s = re.sub(r"</(h[1-6]|p|div|li|tr|section|article|dt|dd)>", "\n", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return [re.sub(r"\s+", " ", line).strip() for line in s.splitlines() if line.strip()]


def parse_character(cid: int) -> dict[str, Any]:
    page = fetch_url(f"{WIKI_BASE}/characters/{cid}/")
    talents_page = fetch_url(f"{WIKI_BASE}/characters/{cid}/talents/")
    meta = CHAR_META[cid]

    # Parse <template id="char-{cid}-data">
    m_tmpl = re.search(rf'<template id="char-{cid}-data">(.*?)</template>', page, re.S)
    lv_data = json.loads(html.unescape(m_tmpl.group(1)))["levels"] if m_tmpl else []
    lv1 = lv_data[0]["values"] if lv_data else ["0"] * 10
    lv80 = lv_data[-1]["values"] if lv_data else ["0"] * 10

    lines = clean_lines(page)
    # Extract rarity, element, profession, tag
    rarity = 5
    element = "重力"
    profession = "英雄"
    role_tag = ""
    for i, line in enumerate(lines):
        if line in ("★★★★★", "★★★★", "★★★"):
            rarity = len(line)
        for el in ("重力", "辐射", "燃烧", "电激", "凝结", "纯化", "腐化"):
            for pr in ("英雄", "护卫", "凶手", "亡者", "救星", "证人"):
                if line.startswith(f"{el} {pr}"):
                    element = el
                    profession = pr
                    role_tag = line[len(f"{el} {pr}"):].strip()

    # Constellations (本性 I ~ VI)
    constellations = []
    if "本性" in lines:
        idx = lines.index("本性")
        cur_num = 0
        for line in lines[idx + 1:]:
            if line == "可用动机":
                break
            m_con = re.match(r"^本性\s+([IV]+)$", line)
            if m_con:
                cur_num += 1
                constellations.append({"level": cur_num, "name": "", "desc": ""})
            elif constellations:
                if not constellations[-1]["name"]:
                    constellations[-1]["name"] = line
                else:
                    constellations[-1]["desc"] = (constellations[-1]["desc"] + " " + line).strip()

    # Talent stat nodes from talents_page
    t_lines = clean_lines(talents_page)
    talent_bonuses: dict[str, float] = {}
    for i, line in enumerate(t_lines):
        if re.match(r"^天赋\s+#\d+$", line) and i + 1 < len(t_lines):
            stat_line = t_lines[i + 1]
            m_st = re.match(r"^(.+?)\s+([\d.,]+%?)$", stat_line)
            if m_st:
                label, val_s = m_st.group(1).strip(), m_st.group(2)
                key = STAT_LABEL_MAP.get(label)
                if key:
                    talent_bonuses[key] = round(talent_bonuses.get(key, 0.0) + parse_num(val_s), 6)

    hp80 = parse_num(lv80[0])
    atk80 = parse_num(lv80[1])
    def80 = parse_num(lv80[2])
    # Exact raw base white values backed out from Lv.80 (6-ascension) growth factors in Guide §1.3:
    # HP: 72.92%, ATK: 125.00%, DEF: 220.53%
    raw_hp = round(hp80 / 0.7292, 4)
    raw_atk = round(atk80 / 1.25, 4)
    raw_def = round(def80 / 2.2053, 4)

    return {
        "id": str(cid),
        "numericId": cid,
        "code": meta["code"],
        "name": meta["displayName"],
        "element": element,
        "profession": profession,
        "roleTag": role_tag,
        "rarity": rarity,
        "avatarUrl": f"{WIKI_BASE}/icons/Character/CharacterHead/icon_character_head_{cid}.png",
        "rawBase": {"hp": raw_hp, "atk": raw_atk, "def": raw_def},
        "statsLv80": {
            "hp": hp80,
            "atk": atk80,
            "def": def80,
            "critRate": parse_num(lv80[3]),
            "critDmg": parse_num(lv80[4]),
            "ampRate": parse_num(lv80[5]),
            "ampMult": parse_num(lv80[6]),
            "stunDmgBonus": parse_num(lv80[7]),
            "ultChargeEff": parse_num(lv80[8]),
            "breakBoost": parse_num(lv80[9]),
        },
        "talentBonuses": talent_bonuses,
        "ultMax": meta["ultMax"],
        "ultReactorRefund": meta["ultReactorRefund"],
        "normalReactorRefund": meta["normalReactorRefund"],
        "weaponResource": meta["resource"],
        "constellations": constellations,
    }


def parse_stat_bonuses_from_text(text: str) -> dict[str, float]:
    """Extract permanent unconditional stat bonuses from motive/suit/revelation Chinese text."""
    bonuses: dict[str, float] = {}
    # Match first sentence / unconditional clauses like "攻击力提升20%" or "暴击率提升25%"
    # Keep it clean & conservative: only parse first sentence before conditional triggers
    first_clause = re.split(r"[。；]", text)[0]
    if any(w in first_clause for w in ("当", "释放", "命中", "触发", "处于", "进入")):
        return bonuses
    patterns = [
        (r"暴击率(?:提升|提高)(\d+(?:\.\d+)?)%", "critRate"),
        (r"暴击伤害(?:提升|提高)(\d+(?:\.\d+)?)%", "critDmg"),
        (r"攻击力(?:提升|提高)(\d+(?:\.\d+)?)%", "atkPct"),
        (r"生命值(?:上限)?(?:提升|提高)(\d+(?:\.\d+)?)%", "hpPct"),
        (r"防御力(?:提升|提高)(\d+(?:\.\d+)?)%", "defPct"),
        (r"振幅系数(?:提升|提高)(\d+(?:\.\d+)?)%", "ampRate"),
        (r"振幅倍率(?:提升|提高)(\d+(?:\.\d+)?)%", "ampMult"),
        (r"绝技准备效率(?:提升|提高)(\d+(?:\.\d+)?)%", "ultChargeEff"),
        (r"晕眩效率伤害加深(?:提升|提高)(\d+(?:\.\d+)?)%", "stunDmgBonus"),
        (r"(?:造成的)?伤害(?:加成)?(?:提升|提高)(\d+(?:\.\d+)?)%", "allDmg"),
    ]
    for pat, key in patterns:
        m = re.search(pat, first_clause)
        if m:
            bonuses[key] = round(float(m.group(1)) / 100.0, 6)
    return bonuses


def parse_motive(mid: str) -> dict[str, Any]:
    page = fetch_url(f"{WIKI_BASE}/motives/{mid}/")
    lines = clean_lines(page)
    name = ""
    rarity = 4
    profession = "英雄"
    substat_label = ""
    for line in lines:
        if line in ("★★★★★", "★★★★", "★★★"):
            rarity = len(line)
        m_title = re.match(r"^(.+?)\s*·\s*动机\s*·", line)
        if m_title and not name:
            name = m_title.group(1).strip()
        for pr in ("英雄", "护卫", "凶手", "亡者", "救星", "证人"):
            if line.startswith(pr) and len(line) < 30:
                profession = pr
                rest = line[len(pr):].strip(" ·")
                if rest and rest in STAT_LABEL_MAP:
                    substat_label = rest

    m_tmpl = re.search(rf'<template id="motive-{mid}-data">(.*?)</template>', page, re.S)
    lv_data = json.loads(html.unescape(m_tmpl.group(1)))["levels"] if m_tmpl else []
    lv80 = lv_data[-1]["values"] if lv_data else ["0", "0"]
    hp80 = parse_num(lv80[0])
    atk80 = parse_num(lv80[1])

    # Refinements 共感 1~5
    refinements = []
    for line in lines:
        m_ref = re.match(r"^共感(\d)阶\s+(\S+)\s+(.+)$", line)
        if m_ref:
            ref_lv = int(m_ref.group(1))
            ref_name = m_ref.group(2)
            ref_desc = m_ref.group(3)
            refinements.append({
                "level": ref_lv,
                "name": ref_name,
                "desc": ref_desc,
                "passiveBonuses": parse_stat_bonuses_from_text(ref_desc),
            })

    return {
        "id": mid,
        "name": name or f"动机#{mid}",
        "rarity": rarity,
        "profession": profession,
        "substatKey": STAT_LABEL_MAP.get(substat_label, ""),
        "substatLabel": substat_label,
        "statsLv80": {"hp": hp80, "atk": atk80},
        "rawBase": {"hp": round(hp80 / 2.1875, 4), "atk": round(atk80 / 1.1875, 4)},
        "refinements": refinements,
    }


def parse_suit(sid: int) -> dict[str, Any]:
    page = fetch_url(f"{WIKI_BASE}/equipment/suit/{sid}/")
    lines = clean_lines(page)
    name = ""
    effect_text = ""
    for i, line in enumerate(lines):
        m_title = re.match(r"^(.+?)\s*·\s*装备\s*·", line)
        if m_title and not name:
            name = m_title.group(1).strip()
        if line == "套装效果" and i + 1 < len(lines):
            effect_text = lines[i + 1]
    # Parse threshold condition if any (e.g. "振幅倍率高于150%")
    threshold = None
    m_th = re.search(r"当角色(振幅倍率|绝技准备效率|晕眩效率伤害加深|暴击率|攻击力)高于(\d+(?:\.\d+)?)%", effect_text)
    if m_th:
        stat_k = STAT_LABEL_MAP.get(m_th.group(1), "")
        if not stat_k and m_th.group(1) == "绝技准备效率":
            stat_k = "ultChargeEff"
        threshold = {
            "stat": stat_k,
            "minValue": float(m_th.group(2)) / 100.0,
            "desc": m_th.group(0),
        }
    return {
        "id": str(sid),
        "name": name or f"套装#{sid}",
        "effectText": effect_text,
        "twoPieceBonuses": parse_stat_bonuses_from_text(effect_text),
        "threshold": threshold,
    }


def parse_revelation(rid: str) -> dict[str, Any]:
    page = fetch_url(f"{WIKI_BASE}/equipment/main/{rid}/")
    lines = clean_lines(page)
    name = ""
    passive_text = ""
    level = 60
    main_stat = {"key": "", "label": "", "value": 0.0}
    substats: list[dict[str, Any]] = []

    for i, line in enumerate(lines):
        m_title = re.match(r"^(.+?)\s*·\s*装备\s*·", line)
        if m_title and not name:
            name = m_title.group(1).strip()
        m_lv = re.search(r"装备等级\s*(\d+)", line)
        if m_lv:
            level = int(m_lv.group(1))
        if line == "描述" and i + 1 < len(lines):
            passive_text = lines[i + 1]
        if line == "主属性" and i + 1 < len(lines):
            m_st = re.match(r"^(.+?)\s+([\d.,]+%?)$", lines[i + 1])
            if m_st:
                lbl = m_st.group(1).strip()
                main_stat = {"key": STAT_LABEL_MAP.get(lbl, ""), "label": lbl, "value": parse_num(m_st.group(2))}
        if line.startswith("研读等级 "):
            headers = line[len("研读等级 "):].strip().split()
            study_cols: list[list[float]] = [[] for _ in headers]
            for j in range(1, 7):
                if i + j < len(lines):
                    parts = lines[i + j].split()
                    if len(parts) == len(headers) + 1 and parts[0].isdigit():
                        for col_idx, val_str in enumerate(parts[1:]):
                            study_cols[col_idx].append(parse_num(val_str))
            substats = [
                {
                    "key": STAT_LABEL_MAP.get(lbl, ""),
                    "label": lbl,
                    "levels": vals,
                }
                for lbl, vals in zip(headers, study_cols)
                if vals
            ]

    return {
        "id": rid,
        "name": name or f"启示#{rid}",
        "level": level,
        "mainStat": main_stat,
        "substats": substats,
        "passiveText": passive_text,
        "passiveBonuses": parse_stat_bonuses_from_text(passive_text),
    }


def build_actions_from_assets(chars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    print("Fetching DT_DamageInfo.json from SilverPalaceAssets...")
    dmg_raw = gh_fetch_json("LogicRes/Configs/Data/AutoDT/DT_DamageInfo.json")[0]["Rows"]

    # Fetch DT_AttackEffect_<Hero>.json for hitstop durations
    ae_map: dict[str, float] = {}
    code_to_ae_file = {
        "Munin": "DT_AttackEffect_Munin.json",
        "Hugin": "DT_AttackEffect_Hugin.json",
        "Firtho": "DT_AttackEffect_Firtho.json",
        "Alf": "DT_AttackEffect_Alf.json",
        "Grimm": "DT_AttackEffect_Grimm.json",
        "Lorin": "DT_AttackEffect_Lorin.json",
        "Argos": "DT_AttackEffect_Argos.json",
        "Bentham": "DT_AttackEffect_Bentham.json",
        "Lisa": "DT_AttackEffect_Lisa.json",
        "Guna": "DT_AttackEffect_Guna.json",
        "Ashley": "DT_AttackEffect_Ashley.json",
        "Gratia": "DT_AttackEffect_Gratia.json",
        "Rex": "DT_AttackEffect_RexHero.json",
        "Rosy": "DT_AttackEffect_Rosy.json",
        "Cynthia": "DT_AttackEffect_Cynthia.json",
    }

    def load_ae(fname: str) -> dict[str, float]:
        try:
            rows = gh_fetch_json(f"LogicRes/Configs/Data/AttackEffect/{fname}")[0]["Rows"]
            return {k: float(v.get("HitFrozenFrameDuration_Self", 0.0) or 0.0) for k, v in rows.items()}
        except Exception:
            return {}

    print("Fetching 15 hero DT_AttackEffect files for hitstop data...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for d in ex.map(load_ae, code_to_ae_file.values()):
            ae_map.update(d)

    # Group damage rows per character & clean into combat timeline actions
    actions: list[dict[str, Any]] = []
    for ch in chars:
        cid = ch["id"]
        elem = ch["element"]
        # Collect rows matching {cid}xxxxxx (10-digit hero damage IDs)
        hero_rows = []
        for k, r in sorted(dmg_raw.items()):
            if k.startswith(cid) and len(k) == 10:
                scales = r.get("Lev_DamageScales") or []
                if not scales:
                    continue
                st = str(r.get("AttackSkillType", "BasicAttack")).split("::")[-1]
                # Aggregate by 8-digit skill group prefix (e.g. 10011011 -> 1001101101/02/03)
                prefix8 = k[:8]
                bde = r.get("BloodDamageElement", [0])
                bde_val = float(bde[0]) if isinstance(bde, list) and bde else float(bde or 0)
                hero_rows.append({
                    "id": k,
                    "prefix8": prefix8,
                    "skillType": st,
                    "scales": [round(float(x), 5) for x in scales[:20]],
                    "reactorGain": float(r.get("LightBleed_EnergyAmount", 0) or 0),
                    "ultGain": float(r.get("HitPermanentLiquid", 0) or 0),
                    "resonanceGain": bde_val,
                    "stunGain": float(r.get("Stun_Hit", 0) or 0),
                    "validHitTime": float(r.get("ValidHitTime", 0) or 0),
                    "hitstopSec": ae_map.get(k, 0.0),
                    "isAssistant": st == "AssistantAttack",
                })

        # Group by (prefix8, skillType)
        grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for hr in hero_rows:
            grouped.setdefault((hr["prefix8"], hr["skillType"]), []).append(hr)

        # Build clean, deduplicated action definitions per skillType
        type_counters: dict[str, int] = {}
        for (prefix8, st), hits in grouped.items():
            # Skip zero-multiplier dummy rows unless execution
            lv1_sum = sum(h["scales"][0] for h in hits)
            if lv1_sum <= 0.001 and st != "Execution":
                continue
            type_counters[st] = type_counters.get(st, 0) + 1
            idx = type_counters[st]
            # Limit noisy unused variants per category (keep up to 6 basic, 3 charge, 4 skill, 2 ult, 2 chain, 1 exec)
            limits = {"BasicAttack": 6, "ChargeAttack": 3, "SelfSkill": 4, "Ultimate": 2, "ChainSkill": 2, "Execution": 2, "AssistantAttack": 2}
            if idx > limits.get(st, 2):
                continue

            # Sum scales across hits in same action
            max_lvs = max(len(h["scales"]) for h in hits)
            scales_sum = [
                round(sum(h["scales"][lv] if lv < len(h["scales"]) else h["scales"][-1] for h in hits), 5)
                for lv in range(max_lvs)
            ]
            reactor_sum = round(sum(h["reactorGain"] for h in hits), 3)
            ult_sum = round(sum(h["ultGain"] for h in hits), 3)
            res_sum = round(sum(h["resonanceGain"] for h in hits), 1)
            stun_sum = round(sum(h["stunGain"] for h in hits), 1)
            hitstop_sum = round(sum(h["hitstopSec"] for h in hits), 3)
            valid_sum = round(sum(h["validHitTime"] for h in hits), 3)

            # Derive battle-timer durationTicks (0.1s unit) cleanly
            # Note: ValidHitTime in DT_DamageInfo aligns closely with cancel window; add realistic bounds by skill type
            default_min_sec = {
                "BasicAttack": 0.4,
                "ChargeAttack": 0.9,
                "SelfSkill": 0.8,
                "Ultimate": 2.0,
                "ChainSkill": 1.2,
                "Execution": 1.8,
                "AssistantAttack": 0.6,
            }.get(st, 0.8)
            raw_sec = max(valid_sum, default_min_sec)
            if st == "Ultimate":
                raw_sec = max(raw_sec, 2.0)
                if raw_sec > 5.0:
                    raw_sec = 3.0
            elif st == "ChainSkill":
                raw_sec = max(min(raw_sec, 2.4), 1.0)
            elif st == "Execution":
                raw_sec = 2.0
            else:
                raw_sec = min(raw_sec, 3.0)

            dur_ticks = max(2, int(round(raw_sec * 10)))

            # Friendly Chinese label
            cn_type = SKILL_TYPE_LABELS.get(st, st)
            if st == "BasicAttack":
                action_name = f"普攻 A{idx}"
                short_name = f"A{idx}"
            elif st == "ChargeAttack":
                action_name = f"蓄力攻击 Z{idx}"
                short_name = f"Z{idx}"
            elif st == "SelfSkill":
                action_name = f"技能 E{idx}" if idx > 1 else "技能 E"
                short_name = f"E{idx}" if idx > 1 else "E"
            elif st == "Ultimate":
                action_name = "绝技 Q" if idx == 1 else f"绝技 Q{idx}"
                short_name = "Q" if idx == 1 else f"Q{idx}"
            elif st == "ChainSkill":
                action_name = "奇袭技" if idx == 1 else f"奇袭技{idx}"
                short_name = "奇袭" if idx == 1 else f"奇袭{idx}"
            elif st == "Execution":
                action_name = "处决技" if idx == 1 else f"处决技{idx}"
                short_name = "处决" if idx == 1 else f"处决{idx}"
            else:
                action_name = f"{cn_type}{idx}"
                short_name = f"{cn_type}{idx}"

            # Extra reactor refund for Ultimate (from Guide §4.3) or Firtho normal
            extra_reactor = 0.0
            if st == "Ultimate" and idx == 1:
                extra_reactor = float(ch["ultReactorRefund"])
            elif st == "BasicAttack" and cid == "1003" and idx == 1:
                extra_reactor = float(ch["normalReactorRefund"])

            actions.append({
                "id": f"{cid}_{prefix8}_{st}",
                "characterId": cid,
                "name": action_name,
                "shortName": short_name,
                "skillType": st,
                "pipeline": "normal_direct",
                "element": elem,
                "isAssistantAttack": st == "AssistantAttack",
                "hitCount": len(hits),
                "scalesLv1To20": scales_sum,
                "durationTicks": dur_ticks,
                "baseValidHitTimeSec": valid_sum,
                "hitstopSec": hitstop_sum,
                "durationSource": "unpacked_estimate",
                "reactorCost": 66.67 if st == "ChainSkill" else 0,
                "ultCost": ch["ultMax"] if st == "Ultimate" else 0,
                "staminaCost": 0,
                "cooldownTicks": 150 if st == "Ultimate" else (60 if st == "SelfSkill" else 0),
                "reactorGain": round(reactor_sum + extra_reactor, 3),
                "ultGain": ult_sum,
                "resonanceGain": res_sum,
                "stunGain": stun_sum,
                "requiresStunned": st == "Execution",
                "sourceIds": [h["id"] for h in hits],
            })

        # Ensure every character has a Dodge Counter (极限闪反, +50 stamina) & Execution fallback
        has_exec = any(a["characterId"] == cid and a["skillType"] == "Execution" for a in actions)
        if not has_exec:
            actions.append({
                "id": f"{cid}_exec_default",
                "characterId": cid,
                "name": "处决技",
                "shortName": "处决",
                "skillType": "Execution",
                "pipeline": "normal_direct",
                "element": elem,
                "isAssistantAttack": False,
                "hitCount": 3,
                "scalesLv1To20": [round(1.8 * (1 + 0.08 * i), 5) for i in range(20)],
                "durationTicks": 20,
                "baseValidHitTimeSec": 2.0,
                "hitstopSec": 0.0,
                "durationSource": "placeholder",
                "reactorCost": 0,
                "ultCost": 0,
                "staminaCost": 0,
                "cooldownTicks": 0,
                "reactorGain": 66.0,
                "ultGain": 0,
                "resonanceGain": 0,
                "stunGain": 0,
                "requiresStunned": True,
                "sourceIds": [],
            })

        actions.append({
            "id": f"{cid}_perfect_dodge",
            "characterId": cid,
            "name": "极限闪反",
            "shortName": "闪反",
            "skillType": "BasicAttack",
            "pipeline": "normal_direct",
            "element": elem,
            "isAssistantAttack": False,
            "hitCount": 1,
            "scalesLv1To20": [round(0.95 * (1 + 0.08 * i), 5) for i in range(20)],
            "durationTicks": 8,
            "baseValidHitTimeSec": 0.8,
            "hitstopSec": 0.1,
            "durationSource": "placeholder",
            "reactorCost": 0,
            "ultCost": 0,
            "staminaCost": -50,  # Refunds +50 stamina!
            "cooldownTicks": 20,
            "reactorGain": 8.0,
            "ultGain": 4.0,
            "resonanceGain": 200.0,
            "stunGain": 60.0,
            "requiresStunned": False,
            "sourceIds": [],
        })

    return actions


def build_enemies() -> list[dict[str, Any]]:
    default_res = {"燃烧": 0.10, "凝结": 0.10, "电激": 0.10, "重力": 0.10, "辐射": 0.10, "纯化": 0.10, "腐化": 0.10}
    return [
        {
            "id": "thought_exp_max",
            "name": "假想实验 · 满层标准目标（默认）",
            "category": "假想实验",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 70,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": dict(default_res),
            "envTeamAtkPct": 0.20,
            "note": "现行假想实验长期课题第10层 & 头脑风暴1~7层：Lv.75、950防（Lv.80角色零穿防承伤51.28%）、常驻全队攻击力+20%。",
        },
        {
            "id": "standard_boss_80",
            "name": "同级理论标尺 · Lv.80 常规首领",
            "category": "常规首领",
            "level": 80,
            "baseDef": 200,
            "def": 1000,
            "tenacity": 70,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": dict(default_res),
            "envTeamAtkPct": 0.0,
            "note": "同级 Lv.80 目标（基础200×5.0=1000防），零穿防承伤精确为 50.00%。",
        },
        {
            "id": "boss_rex_71001",
            "name": "雷可司·督察（轻敏型首领）",
            "category": "首领",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 20,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": {**default_res, "电激": 0.40},
            "envTeamAtkPct": 0.20,
            "note": "电激抗性 40%，其余 10%，轻敏型 20 韧性。",
        },
        {
            "id": "boss_lord_soulless_76001",
            "name": "无魂勋爵（重装型）",
            "category": "高阶精英/首领",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 70,
            "maxStun": 10000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "resonanceThreshold": 2000,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": {k: 0.0 for k in default_res},
            "envTeamAtkPct": 0.20,
            "note": "高眩晕上限 10000、高谐振阈值 2000、特殊 0% 元素抗性。",
        },
        {
            "id": "boss_cinderella_9001",
            "name": "“灰姑娘”车厢中心（凝结弱点）",
            "category": "机制首领",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 70,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": {**default_res, "凝结": -0.20},
            "envTeamAtkPct": 0.20,
            "note": "车厢中心对凝结属性抗性 -20%（天然 1.20x 易伤）。",
        },
        {
            "id": "dummy_zero_def",
            "name": "无防御基准木桩（验算用）",
            "category": "基准木桩",
            "level": 80,
            "baseDef": 0,
            "def": 0,
            "tenacity": 20,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "resonanceThreshold": 1000,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": {k: 0.0 for k in default_res},
            "envTeamAtkPct": 0.0,
            "note": "0 防御、0 抗性、无环境增益，用于纯理论乘区验证。",
        },
    ]


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    t0 = time.time()

    print("1/5 Syncing 15 playable characters from sp-cbt2.csxylic.com...")
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        characters = list(ex.map(parse_character, CHAR_IDS))

    print("2/5 Syncing 40 motives...")
    motives_index = fetch_url(f"{WIKI_BASE}/motives/")
    motive_ids = sorted(set(re.findall(r'href="/motives/(\d+)/"', motives_index)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        motives = list(ex.map(parse_motive, motive_ids))
    # Sort 5-star first, then 4-star, then 3-star
    motives.sort(key=lambda m: (-m["rarity"], m["profession"], m["id"]))

    print("3/5 Syncing 13 equipment suits & 30 revelations...")
    eq_index = fetch_url(f"{WIKI_BASE}/equipment/")
    rev_ids = sorted(set(re.findall(r'href="/equipment/main/(\d+)/"', eq_index)))
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        suits = list(ex.map(parse_suit, range(1, 14)))
        revelations = list(ex.map(parse_revelation, rev_ids))

    print("4/5 Building real actions from SilverPalaceAssets (DT_DamageInfo + DT_AttackEffect)...")
    actions = build_actions_from_assets(characters)

    print("5/5 Writing JSON snapshots...")
    enemies = build_enemies()
    meta = {
        "gameVersion": "v0.10.82.1",
        "guideRevision": "2026-12-05",
        "syncedAt": time.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "counts": {
            "characters": len(characters),
            "motives": len(motives),
            "suits": len(suits),
            "revelations": len(revelations),
            "actions": len(actions),
            "enemies": len(enemies),
        },
        "sources": [
            "https://sp-cbt2.csxylic.com/",
            "https://github.com/mc-ctrl/SilverPalaceAssets",
            "白银之城数据机制导论 (2026/12/05)",
        ],
    }

    for fname, payload in [
        ("characters.json", characters),
        ("motives.json", motives),
        ("suits.json", suits),
        ("revelations.json", revelations),
        ("actions.json", actions),
        ("enemies.json", enemies),
        ("meta.json", meta),
    ]:
        (OUT_DIR / fname).write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"Done in {time.time() - t0:.1f}s! Counts: {meta['counts']}")


if __name__ == "__main__":
    main()
