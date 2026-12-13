#!/usr/bin/env python3
"""
Offline data sync script for Silver Palace Lab.
Fetches & normalizes v0.10.82.1 static data from:
  1. https://sp-cbt2.csxylic.com/ (15 characters, 40 motives, 13 suits, 30 revelations, enemies)
  2. GitHub mc-ctrl/SilverPalaceAssets via `gh api` (DT_DamageInfo, DT_AttackEffect_*, DT_SkillRecoverEnergy)
  3. Authoritative constants from 《白银之城数据机制导论》(2026/12/06)

Writes deterministic JSON snapshots into packages/engine/src/data/.
"""

from __future__ import annotations

import concurrent.futures
import html
import json
import math
import os
import re
import subprocess
import time
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any
from sync_game_icons import localize_legacy_icon_urls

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
        "code": "Munin", "displayName": "侦探", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "ammo_energy", "name": "重力势能", "max": 100, "initial": 0, "regenPerSec": 0, "secondaryName": "子弹", "secondaryMax": 6, "secondaryInitial": 6},
    },
    1002: {
        "code": "Hugin", "displayName": "侦探", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "ammo_energy", "name": "重力势能", "max": 100, "initial": 0, "regenPerSec": 0, "secondaryName": "子弹", "secondaryMax": 6, "secondaryInitial": 6},
    },
    1003: {
        "code": "Firtho", "displayName": "法索", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 5,
        "resource": {"mode": "hit_build", "name": "特制针剂", "max": 10, "initial": 10, "regenPerSec": 1},
    },
    1004: {
        "code": "Alf", "displayName": "阿芙", "ultMax": 130, "ultReactorRefund": 10, "normalReactorRefund": 0,
        "resource": {"mode": "ammo", "name": "备用弹药", "max": 6, "initial": 6, "regenPerSec": 0.2},
    },
    1005: {
        "code": "Grimm", "displayName": "格林", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "clock_regen", "name": "相机电量", "max": 40, "initial": 0, "regenPerSec": 4.0},
    },
    1006: {
        "code": "Lorin", "displayName": "劳伦", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "hybrid_state", "name": "战斗本能", "max": 6, "initial": 0, "regenPerSec": 0, "secondaryName": "街头经验", "secondaryMax": 80, "secondaryInitial": 80, "secondaryRegenPerSec": 1.0},
    },
    1007: {
        "code": "Argos", "displayName": "尔阁", "ultMax": 100, "ultReactorRefund": 15, "normalReactorRefund": 0,
        "resource": {"mode": "state_trigger", "name": "倾诉欲", "max": 12, "initial": 12, "regenPerSec": 1.0},
    },
    1008: {
        "code": "Bentham", "displayName": "边沁", "ultMax": 130, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "ammo_clock", "name": "流动资产", "max": 6, "initial": 0, "regenPerSec": 0, "secondaryName": "资金", "secondaryMax": 80, "secondaryInitial": 80, "secondaryRegenPerSec": 1.0},
    },
    1009: {
        "code": "Lisa", "displayName": "咯噔队长", "ultMax": 130, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "clock_pressure", "name": "压力值", "max": 90, "initial": 30, "regenPerSec": 0, "secondaryName": "气泵电量", "secondaryMax": 60, "secondaryInitial": 60, "secondaryRegenPerSec": 10.0},
    },
    1016: {
        "code": "Guna", "displayName": "古科", "ultMax": 100, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "channel_build", "name": "学术热忱", "max": 300, "initial": 0, "regenPerSec": 0,
                     "secondaryName": "学术成果", "secondaryMax": 300, "secondaryInitial": 0,
                     "auxiliaryName": "学术预演", "auxiliaryMax": 300, "auxiliaryInitial": 0},
    },
    1501: {
        "code": "Ashley", "displayName": "厄什栗", "banner": "limited", "ultMax": 130, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "decay_timer", "name": "淬火状态", "max": 12, "initial": 0, "regenPerSec": -1.0, "secondaryName": "热能", "secondaryMax": 120, "secondaryInitial": 0, "auxiliaryName": "复仇之火", "auxiliaryMax": 80, "auxiliaryInitial": 80, "auxiliaryRegenPerSec": 1, "auxiliaryBackstageRegenPerSec": 4},
    },
    1502: {
        "code": "Gratia", "displayName": "库拉蒂", "banner": "standard", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "hit_clock_shield", "name": "肌肉记忆", "max": 100, "initial": 100, "regenPerSec": 5.0},
    },
    1503: {
        "code": "Rex", "displayName": "雷可司", "banner": "standard", "ultMax": 130, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "dual_clock_state", "name": "怒意", "max": 120, "initial": 120, "regenPerSec": 1.0, "secondaryName": "电能", "secondaryMax": 60, "secondaryInitial": 0},
    },
    1504: {
        "code": "Rosy", "displayName": "红蔷薇", "banner": "limited", "ultMax": 100, "ultReactorRefund": 0, "normalReactorRefund": 0,
        "resource": {"mode": "decay_count", "name": "玫瑰花瓣", "max": 6, "initial": 6, "regenPerSec": 0, "secondaryName": "燃烧能量", "secondaryMax": 8, "secondaryInitial": 0, "secondaryRegenPerSec": -1},
    },
    1505: {
        "code": "Cynthia", "displayName": "馨西亚二世", "banner": "standard", "ultMax": 100, "ultReactorRefund": 5, "normalReactorRefund": 0,
        "resource": {"mode": "fast_clock", "name": "糖分", "max": 100, "initial": 100, "regenPerSec": 6.0},
    },
}

NON_BREAK_COEFFICIENTS = {
    # 《白银之城数据机制导论》2026/12/06 深度实证修订版 §1.7.
    1001: 0.5724, 1002: 0.5724, 1003: 0.8750, 1004: 0.8424, 1005: 1.3291,
    1006: 2.4068, 1007: 0.8668, 1008: 0.8424, 1009: 1.6374, 1016: 1.3125,
    1501: 0.5408, 1502: 0.7936, 1503: 0.8258, 1504: 0.8495, 1505: 1.2742,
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
    "绝技准备效率": "ultChargeEff",
    "晕眩效率伤害加深": "stunDmgBonus",
    "提升绝技准备效率": "ultChargeEff",
    "击破增势": "breakBoost",
    "谐振效率": "resonanceEfficiency",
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

ELEMENT_ICON_MAP = {
    "燃烧": f"{WIKI_BASE}/icons/Character/CharacterElement/icon_character_element_fire.webp",
    "凝结": f"{WIKI_BASE}/icons/Character/CharacterElement/icon_character_element_ice.webp",
    "电激": f"{WIKI_BASE}/icons/Character/CharacterElement/icon_character_element_thunder.webp",
    "重力": f"{WIKI_BASE}/icons/Character/CharacterElement/icon_character_element_gravity.webp",
    "辐射": f"{WIKI_BASE}/icons/Character/CharacterElement/icon_character_element_radiation.webp",
    "纯化": f"{WIKI_BASE}/icons/Character/CharacterElement/icon_character_element_burst.webp",
    "腐化": f"{WIKI_BASE}/icons/Character/CharacterElement/icon_character_element_radiation.webp",
}

PROFESSION_ICON_MAP = {
    "护卫": f"{WIKI_BASE}/icons/Character/CharacterType/icon_character_charactertype_01.webp",
    "救星": f"{WIKI_BASE}/icons/Character/CharacterType/icon_character_charactertype_02.webp",
    "亡者": f"{WIKI_BASE}/icons/Character/CharacterType/icon_character_charactertype_03.webp",
    "凶手": f"{WIKI_BASE}/icons/Character/CharacterType/icon_character_charactertype_04.webp",
    "英雄": f"{WIKI_BASE}/icons/Character/CharacterType/icon_character_charactertype_05.webp",
    "证人": f"{WIKI_BASE}/icons/Character/CharacterType/icon_character_charactertype_06.webp",
}

CHAR_TYPE_NUM_TO_PROF = {
    "01": "护卫",
    "02": "救星",
    "03": "亡者",
    "04": "凶手",
    "05": "英雄",
    "06": "证人",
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


def build_talent_attributes(rows: list[dict[str, Any]]) -> dict[int, dict[str, list[float]]]:
    stat_keys = {
        "MAXHP_Multi": "hpPct", "ATK_Multi": "atkPct", "Liquid_AbsorbRate": "ultChargeEff",
        "ATK_CriticalChance": "critRate", "ATK_CriticalDamage": "critDmg",
        "ATK_Abn_CriticalChance": "ampRate", "ATK_Abn_CriticalDamage": "ampMult",
        "ATK_Pursue_BreakDEF": "breakBoost", "ATK_NonBreakDamage": "stunDmgBonus", "ATK_Heal_Add_Rate": "healBonus",
        **{f"ATK_{name}Damage_Add_Rate": f"elemDmg_{element}" for name, element in zip(
            ["Fire", "Ice", "Thunder", "Gravity", "Radiation", "Silver", "BlackIron"],
            ["燃烧", "凝结", "电激", "重力", "辐射", "纯化", "腐化"],
        )},
    }
    talents: dict[int, dict[str, list[float]]] = {}
    for row in sorted(rows, key=lambda row: (row["CharacterID"], row["NodeID"])):
        if row["CharacterID"] not in CHAR_IDS:
            continue
        stat = stat_keys[row["AttributeType"]]
        raw_value = row["AttributeValue"]
        value = raw_value if stat == "breakBoost" else raw_value / 10000
        talents.setdefault(row["CharacterID"], {}).setdefault(stat, []).append(value)
    return talents


def parse_character(cid: int, talent_attributes: dict[str, list[float]]) -> dict[str, Any]:
    page = fetch_url(f"{WIKI_BASE}/characters/{cid}/")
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

    hp80 = parse_num(lv80[0])
    atk80 = parse_num(lv80[1])
    def80 = parse_num(lv80[2])
    # Exact raw base white values backed out from Lv.80 (6-ascension) growth factors in Guide §1.3:
    # HP: 72.92%, ATK: 125.00%, DEF: 220.53%
    raw_hp = round(hp80 / 0.7292, 4)
    raw_atk = round(atk80 / 1.25, 4)
    raw_def = round(def80 / 2.2053, 4)

    # Extract skill icons from character page
    ability_icons = sorted(set(re.findall(r'/icons/Character/CharacterAbility/[^"\']+\.webp', page)))
    skill_icons: dict[str, str] = {}
    for u in ability_icons:
        full_u = f"{WIKI_BASE}{u}"
        ul = u.lower()
        if "attack" in ul and "basic" not in skill_icons:
            skill_icons["basic"] = full_u
        elif ("strafe" in ul or "skill" in ul) and "attack" not in ul and "ultimate" not in ul and "entry" not in ul and "passive" not in ul and "skill" not in skill_icons:
            skill_icons["skill"] = full_u
        elif "ultimate" in ul and "ultimate" not in skill_icons:
            skill_icons["ultimate"] = full_u
        elif "entry" in ul and "chain" not in skill_icons:
            skill_icons["chain"] = full_u
        elif "passive" in ul and "passive" not in skill_icons:
            skill_icons["passive"] = full_u
    if "skill" not in skill_icons and ability_icons:
        skill_icons["skill"] = skill_icons.get("passive") or f"{WIKI_BASE}{ability_icons[0]}"

    m_el_icon = re.search(r'/icons/Character/CharacterElement/icon_character_element_[a-z]+\.webp', page)
    elem_icon_url = f"{WIKI_BASE}{m_el_icon.group(0)}" if m_el_icon else ELEMENT_ICON_MAP.get(element, "")
    m_pr_icon = re.search(r'/icons/Character/CharacterType/icon_character_charactertype_(\d+)\.webp', page)
    prof_icon_url = f"{WIKI_BASE}{m_pr_icon.group(0)}" if m_pr_icon else PROFESSION_ICON_MAP.get(profession, "")

    return {
        "id": str(cid),
        "numericId": cid,
        "code": meta["code"],
        "name": meta["displayName"],
        "element": element,
        "profession": profession,
        "roleTag": role_tag,
        "rarity": rarity,
        "avatarUrl": f"{WIKI_BASE}/icons/Character/CharacterHead/icon_character_head_{cid}.webp",
        "elementIconUrl": elem_icon_url,
        "professionIconUrl": prof_icon_url,
        "skillIcons": skill_icons,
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
        "talentAttributes": talent_attributes,
        "nonBreakCoefficient": NON_BREAK_COEFFICIENTS[cid],
        "ultMax": meta["ultMax"],
        "ultReactorRefund": meta["ultReactorRefund"],
        "normalReactorRefund": meta["normalReactorRefund"],
        **({"banner": meta["banner"]} if "banner" in meta else {}),
        "weaponResource": meta["resource"],
        "constellations": constellations,
    }


def parse_stat_bonuses_from_text(text: str) -> dict[str, float]:
    """Extract permanent unconditional stat bonuses from motive/suit/revelation Chinese text."""
    bonuses: dict[str, float] = {}
    # Match first sentence / unconditional clauses like "攻击力提升20%" or "暴击率提升25%"
    # Keep it clean & conservative: only parse first sentence before conditional triggers
    first_clause = re.split(r"[。；]", text)[0]
    if any(w in first_clause for w in ("当", "释放", "命中", "触发", "击败", "处于", "进入", "战斗开始时")):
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
    profession = ""
    substat_label = ""

    # Determine rarity reliably from ID (1205xxxx = 5★, 1204xxxx = 4★, 1203xxxx = 3★) or stars
    if len(mid) >= 4 and mid.startswith("120") and mid[3] in ("3", "4", "5"):
        rarity = int(mid[3])

    # Determine profession reliably from icon_character_charactertype_XX.webp on the detail page!
    m_pr_icon = re.search(r'/icons/Character/CharacterType/icon_character_charactertype_(\d+)\.webp', page)
    if m_pr_icon and m_pr_icon.group(1) in CHAR_TYPE_NUM_TO_PROF:
        profession = CHAR_TYPE_NUM_TO_PROF[m_pr_icon.group(1)]
    icon = re.search(rf'/icons/Character/CharacterWeapon/T_Icon_CharacterWeapon_{mid}(?:_\w+)?\.webp', page)

    for line in lines:
        if line in ("★★★★★", "★★★★", "★★★"):
            rarity = len(line)
        m_title = re.match(r"^(.+?)\s*·\s*动机\s*·", line)
        if m_title and not name:
            name = m_title.group(1).strip()
        if not profession:
            for pr in ("英雄", "护卫", "凶手", "亡者", "救星", "证人"):
                if re.search(rf"(?:^|\s){pr}(?:\s|$)", line) and len(line) < 40:
                    profession = pr
                    break
        for stat_cn in STAT_LABEL_MAP:
            if f"· {stat_cn}" in line or line == stat_cn:
                if not substat_label:
                    substat_label = stat_cn

    if not profession:
        profession = "英雄"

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
        "iconUrl": WIKI_BASE + (icon.group(0) if icon else f"/icons/Character/CharacterWeapon/T_Icon_CharacterWeapon_{mid}.webp"),
        "professionIconUrl": PROFESSION_ICON_MAP.get(profession, ""),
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
    # Extract primary piece icon for this suit
    m_icon = re.search(r'/icons/Item_L/T_ItemLarge_Equipment_\d+\.webp', page)
    icon_url = f"{WIKI_BASE}{m_icon.group(0)}" if m_icon else ""
    threshold = parse_suit_threshold(effect_text)
    four_piece_bonuses = parse_stat_bonuses_from_text(effect_text)
    for pattern, key, factor in (
        (r"使装备角色击破增势增加(\d+)点", "breakBoost", 1),
        (r"使装备角色治疗效果加成提升(\d+(?:\.\d+)?)%", "healBonus", 0.01),
    ):
        bonus = re.search(pattern, effect_text)
        if bonus:
            four_piece_bonuses[key] = float(bonus.group(1)) * factor
    if sid == 10:
        # Guide v3.0 p. 12; the CBT2 wiki still describes the older passive.
        effect_text = "破势伤害 ≥ 100% 时，普攻命中或完美闪避分别获得 1 层或 3 层【极限加注】。每层破势伤害 +8%，持续 5 秒，最多 3 层。"
        four_piece_bonuses = {}
        threshold = {"stat": "stunDmgBonus", "minValue": 1, "inclusive": True, "desc": "破势伤害 ≥ 100%"}
    return {
        "id": str(sid),
        "name": name or f"套装#{sid}",
        "iconUrl": icon_url,
        "effectText": effect_text,
        "fourPieceBonuses": four_piece_bonuses,
        "threshold": threshold,
    }


def parse_suit_threshold(effect_text: str) -> dict[str, Any] | None:
    m_th = re.search(
        r"当角色(?:的)?(振幅系数|振幅倍率|绝技准备效率|晕眩效率伤害加深|暴击率|暴击伤害|攻击力|伤害加成|击破增势)高于(\d+(?:\.\d+)?)(%|点)",
        effect_text,
    )
    if m_th:
        label, amount, unit = m_th.groups()
        return {
            "stat": STAT_LABEL_MAP[label],
            "minValue": parse_num(f"{amount}%" if unit == "%" else amount),
            "desc": f"{label} > {amount}{unit}",
        }
    return None


def parse_revelation(rid: str, raw: dict[str, Any]) -> dict[str, Any]:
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

    if raw.get("MainAttributeType1") == "ATK_Pursue_BreakDEF":
        main_stat["value"] = raw["MainAttributeValue1"]
    passive_bonuses = parse_stat_bonuses_from_text(passive_text)
    raw_passive_key = {
        "ATK_BasicAttackDamage_Add_Rate": "basicDmg",
        "ATK_GravityDamage_Add_Rate": "elemDmg_重力",
        "ATK_IceDamage_Add_Rate": "elemDmg_凝结",
        "ATK_Pursue_BreakDEF": "breakBoost",
    }.get(raw.get("AffixAttributeType"))
    if raw_passive_key:
        passive_bonuses.pop("allDmg", None)
        divisor = 1 if raw_passive_key == "breakBoost" else 10_000
        passive_bonuses[raw_passive_key] = raw["AffixAttributeValue"] / divisor
    return {
        "id": rid,
        "name": name or f"启示#{rid}",
        "iconUrl": f"{WIKI_BASE}/icons/Character/CharacterEquipment/icon_equipment_{rid}.webp",
        "level": level,
        "mainStat": main_stat,
        "substats": substats,
        "passiveText": passive_text,
        "passiveBonuses": passive_bonuses,
    }


def build_gear_data(items, groups, scales, equipment_index):
    names = dict(re.findall(
        r'href="/equipment/sub/(\d+)/"[^>]*>.*?<span class="name">([^<]+)</span>',
        equipment_index,
        re.S,
    ))
    stat_keys = {
        "MAXHP_Add": "flatHp", "ATK_Add": "flatAtk", "DEF_Add": "flatDef",
        "MAXHP_Multi": "hpPct", "ATK_Multi": "atkPct", "ATK_Damage_Add_Rate": "allDmg",
        "ATK_CriticalChance": "critRate", "ATK_CriticalDamage": "critDmg",
        "ATK_Abn_CriticalChance": "ampRate", "ATK_Abn_CriticalDamage": "ampMult",
        "Liquid_AbsorbRate": "ultChargeEff", "ATK_NonBreakDamage": "stunDmgBonus", "ATK_Pursue_BreakDEF": "breakBoost",
    }
    group_names = {}
    for row in items:
        name = names.get(str(row["ID"]))
        if name:
            group_names[row["AttributeGroupID"]] = html.unescape(name)
    normalized_groups = {}
    for group in groups:
        attributes = {}
        for category, suffix in (("Main", "Value"), ("Sub", "BaseValue")):
            scale_ids = group[f"{category}AttributeScaleID"]
            attributes[category.lower()] = [
                [stat_keys[group[f"{category}AttributeType{index}"]], group[f"{category}Attribute{suffix}{index}"], scale_id]
                for index, scale_id in enumerate(scale_ids, 1)
                if group.get(f"{category}AttributeType{index}")
            ]
        key = group["ID"]
        normalized_groups[key] = {"name": group_names.get(key, ""), **attributes}
    return {
        "groups": normalized_groups,
        "scales": {f'{x["ScaleID"]}:{x["Rare"]}:{x["EquipmentLevel"]}': x["AttributeScale"] for x in scales},
        "items": [[str(x["ID"]), x["AttributeGroupID"], x["Slot"], str(x["SuitID"]), x["EquipmentLevel"], int(str(x["ID"])[4])]
                  for x in items],
    }


def build_revelation_affixes(rows, names, localization):
    raw_attrs = {
        "MAXHP_Multi": "hpPct", "ATK_Multi": "atkPct", "ATK_CriticalChance": "critRate",
        "ATK_CriticalDamage": "critDmg", "ATK_Abn_CriticalChance": "ampRate", "ATK_Abn_CriticalDamage": "ampMult",
        "ATK_Pursue_BreakDEF": "breakBoost", "ATK_NonBreakDamage": "stunDmgBonus", "ATK_Heal_Add_Rate": "healBonus",
        **{f"ATK_{key}Damage_Add_Rate": f"elemDmg_{element}" for key, element in zip(
            ["Fire", "Ice", "Thunder", "Gravity", "Radiation", "Silver", "BlackIron"],
            ["燃烧", "凝结", "电激", "重力", "辐射", "纯化", "腐化"],
        )},
    }
    skill_types = {1: "basic", 2: "skill", 3: "ultimate", 4: "chain"}
    labels = {row["ID"]: row["TransInfo"] for row in localization}
    text_ids = {row["ID"]: row for row in names}
    return [
        {
            "id": str(row["ID"]),
            "name": labels[text_ids[row["ID"]]["Name"]],
            "description": labels[text_ids[row["ID"]]["Desc"]],
            "rarity": row["Rare"],
            "characterId": str(row["SuitableCharacterID"]) if row["SuitableCharacterID"] else None,
            "attributes": {
                raw_attrs[key]: value if key == "ATK_Pursue_BreakDEF" else value / 10000
                for key, value in zip(row.get("AttributeType", []), row.get("AttributeValue", []))
            },
            "skillLevels": {skill_types[key]: value for key, value in zip(row.get("SkillType", []), row.get("SkillLevel", []))},
        }
        for row in rows
    ]


def get_hit_stun(row: dict[str, Any]) -> int:
    # DT_BattleMonster uses StunType 0 throughout the unpacked CBT2 table.
    # For this type, ApplyStun combines both contributions on the same hit.
    return row["Stun_Hit"] + row["Stun_Ailments"]


def action_hit_stats(damage_rows, hitstop, ids, *, hitstop_ids=None, reactor_refund=0):
    hits = [damage_rows[key] for key in ids]
    return {
        "hitCount": len(hits),
        "sourceIds": list(ids),
        "scalesLv1To20": [round(sum(levels), 5) for levels in zip(*(row["Lev_DamageScales"] for row in hits))],
        "baseValidHitTimeSec": round(sum(row["ValidHitTime"] for row in hits), 3),
        # Simultaneous pellets and repeated traces keep the existing action-level timing estimate.
        "hitstopSec": round(sum(hitstop.get(key, 0) for key in (ids if hitstop_ids is None else hitstop_ids)), 3),
        "reactorGain": round(sum(row["LightBleed_EnergyAmount"] for row in hits) + reactor_refund, 3),
        "ultGain": round(sum(row["HitPermanentLiquid"] for row in hits), 3),
        "resonanceGain": round(sum((row["BloodDamageElement"] or [0])[0] for row in hits), 1),
        "stunGain": sum(get_hit_stun(row) for row in hits),
    }


def apply_multi_stage_charges(actions: list[dict[str, Any]], damage_rows: dict) -> None:
    by_id = {action["id"]: action for action in actions}

    def charge(action_id, level, hold, duration, hits):
        action = by_id[action_id]
        stages = [dict(level=1, startTick=0)]
        if level == 2:
            stages.append(dict(level=2, startTick=hold))
        action.update(name=f"蓄力攻击 · {level}级", shortName=f"蓄力{level}级",
                      inputKey=f"长按 LMB（至{level}级）", chargeTicks=hold,
                      chargeStages=stages, durationTicks=duration, buildupHitTicks=hits)
        return action

    # Cynthia State1 exits to the low throw at frame 30 or the full throw from
    # frame 92. Integrating Common_FocusSkill1/2 gives the battle-clock ticks.
    # Use the throw's 0.4 s effect delay for an estimated single impact batch.
    for action_id, level, hold, duration, impact, cost in (
        ("1505_15054001_SelfSkill", 1, 2, 16, 3, 20),
        ("1505_15054001_full_SelfSkill", 2, 4, 18, 5, 100),
    ):
        action = charge(action_id, level, hold, duration, [])
        if level == 2:
            action["chargeStages"][1]["startTick"] = 2
        action.update(name=f"蓄力技能 · {level}级", inputKey=f"长按 E（至{level}级松开）",
                      durationSource="unpacked_clock", hitTimingEstimated=True,
                      buildupHitTicks=[impact] * action["hitCount"], suppressRegenTrack="primary",
                      weaponResources=[dict(track="primary", min=cost, delta=-cost, tick=hold)])

    # Secondary releases are part of the same hold. The Argos window follows
    # States 1→2→4, with a separate quick follow-up in the older command table.
    charge("1007_10072001_ChargeAttack", 1, 3, 9, [4])
    argos = charge("1007_10072002_ChargeAttack", 2, 12, 33, [13, 14, 18])
    argos.update(isComboStarter=True, requiredPrevSkillIds=[], enforceCombo=False,
                 coaxialWindows=[[14, 23]])
    charge("1502_15022001_ChargeAttack", 1, 3, 14, [8, 14])
    gratia = charge("1502_15022002_ChargeAttack", 2, 15, 33, [20, 32])
    gratia.update(skillId="15022001", coaxialWindows=[[17, 31]])

    for character, first, second, first_duration, second_duration, hits in (
        ("1001", "10012101", "10012102", 9, 27, [19, 22, 27]),
        ("1002", "10022101", "10022102", 10, 29, [18, 22, 29]),
    ):
        charge(f"{character}_{first}_ChargeAttack", 1, 3, first_duration,
               by_id[f"{character}_{first}_ChargeAttack"]["buildupHitTicks"])
        action = charge(f"{character}_{second}_ChargeAttack", 2, 15, second_duration, hits)
        for change in action["weaponResources"]:
            change["tick"] = 15 if change["track"] == "secondary" else hits[0]

    # The Lorin 10063011 damage group is already assigned to the 10062002 E.
    by_id["1006_10063011_ChargeAttack"]["combatUnavailableReason"] = "此伤害组用于劳伦的战技，常规指令表无独立蓄力入口"

    # Firtho's team attack stacks once every 0.2 s while holding E, up to eight.
    # This action represents the full stack release. Tapped E retains its own action.
    firtho = by_id["1003_10032011_SelfSkill"]
    firtho.update(name="蓄力技能 · 第二心脏", shortName="蓄力 E", inputKey="长按 E（满蓄）",
                  chargeTicks=16, chargeStages=[dict(level=1, startTick=0)], durationTicks=32,
                  buildupHitTicks=[18], weaponResources=[dict(track="primary", min=10, delta=-10, tick=16)])

    # Rosy State5 has four hits. The regular releases are mutually exclusive
    # with the follow-up available during the petal-powered E state.
    rosy = charge("1504_15042001_ChargeAttack", 1, 3, 9, [5, 8])
    rosy["weaponResources"] = [dict(track="secondary", max=0), dict(track="primary", delta=1, tick=3)]
    rosy2_id = "1504_15042001_level2_ChargeAttack"
    if rosy2_id not in by_id:
        rosy2 = {**rosy, **action_hit_stats(damage_rows, {}, [f"150420020{i}" for i in range(1, 5)]),
                 "id": rosy2_id, "coaxialWindows": [[17, 30]], "weaponResources": [dict(track="secondary", max=0)]}
        actions.append(rosy2)
        by_id[rosy2_id] = rosy2
    charge(rosy2_id, 2, 15, 43, [17, 19, 20, 23])

    for action in actions:
        if action["id"] in ("1003_10032001_level1_ChargeAttack", "1003_10032001_ChargeAttack",
                            "1005_10052001_level1_ChargeAttack", "1005_10052001_ChargeAttack"):
            level = 1 if "_level1_" in action["id"] else 2
            stages = [dict(level=1, startTick=0)]
            if level == 2:
                stages.append(dict(level=2, startTick=10))
            action["chargeStages"] = stages


def apply_guna_practice(actions: list[dict[str, Any]]) -> None:
    by_id = {action["id"]: action for action in actions}
    # Lantern depots 1, 101 and 102 hold Enthusiasm, Preview and Results.
    # The final tuple is the short-E input window on the 60 Hz action clock.
    for action_id, gains, window, bonus in (
        ("1016_10161011_BasicAttack", [(18, 10, 20)], (23, 153), 0),
        ("1016_10161021_BasicAttack", [(16, 10, 20), (30, 10, 20)], (36, 167), 0),
        ("1016_10161031_BasicAttack", [(24, 10, 20), (49, 10, 20)], (52, 165), 0),
        ("1016_10161041_BasicAttack", [(19, 10, 25), (52, 15, 50)], (60, 194), 40),
        ("1016_10167001_ChainSkill", [(11, 50, 100), (22, 50, 100), (69, 50, 100)], (80, 200), 40),
        # Intro value 60 is the full charged move's Preview gain. The normal
        # branch has no per-hit split in the export, so credit it on the last hit.
        ("1016_10162102_ChargeAttack", [(112, 50, 0), (124, 50, 0), (151, 50, 60)], (156, 279), 40),
    ):
        action = by_id[action_id]
        action["gunaPracticeWindow"] = dict(startTick=math.ceil(window[0] / 6), endTick=math.ceil(window[1] / 6),
                                             **({"enthusiasm": bonus} if bonus else {}))
        action["weaponResources"] = [dict(track=track, tick=(frame + 3) // 6, delta=value)
                                     for frame, enthusiasm, preview in gains
                                     for track, value in (("primary", enthusiasm), ("auxiliary", preview)) if value]

    for index, skill in enumerate(("10161011", "10161021", "10161031", "10161041"), 1):
        by_id[f"1016_{skill}_BasicAttack"].update(name=f"普攻 A{index}", shortName=f"A{index}", enforceCombo=index > 1)

    # The command table maps only 10162001 to this full-results runtime.
    full = by_id["1016_10162102_ChargeAttack"]
    full.pop("combatUnavailableReason", None)
    full.update(skillId="10162001", name="蓄力攻击 · 二级", shortName="蓄力2级", inputKey="长按 LMB（学术成果满）",
                chargeStages=[dict(level=2, startTick=0)])
    full["weaponResources"].insert(0, dict(track="secondary", min=300, delta=-300, tick=full["chargeTicks"]))
    by_id["1016_10162101_ChargeAttack"]["combatUnavailableReason"] = "常规蓄力由满学术成果的 10162001 指令触发"

    if "1016_practice" not in by_id:
        skill = by_id["1016_10164101_SelfSkill"]
        actions.append(dict(id="1016_practice", skillId="1016_practice", characterId="1016", name="实践", shortName="实践",
                            skillType="SelfSkill", pipeline="normal_direct", element="纯化", isAssistantAttack=False,
                            scalesLv1To20=[0] * 20, hitCount=0, durationTicks=1, baseValidHitTimeSec=0, hitstopSec=0,
                            durationSource="unpacked_clock", reactorCost=0, ultCost=0, staminaCost=0, cooldownTicks=0,
                            reactorGain=0, ultGain=0, resonanceGain=0, stunGain=0, requiresStunned=False,
                            isComboStarter=True, requiredPrevSkillIds=[], inputKey="短按 E（实践窗口）", comboSource="dt_command",
                            iconUrl=skill["iconUrl"], sourceIds=[], gunaPractice=True))


def apply_burning_team_actions(actions: list[dict[str, Any]], damage_rows: dict, hitstop: dict) -> None:
    """Preserve the command branches used in the CBT2 burning-team rotation."""
    by_id = {action["id"]: action for action in actions}

    def label(action_id, name, short, **fields):
        by_id[action_id].update(name=name, shortName=short, **fields)

    def hit_stats(ids, **kwargs):
        return action_hit_stats(damage_rows, hitstop, ids, **kwargs)

    def save(action):
        if action["id"] in by_id:
            by_id[action["id"]].update(action)
        else:
            actions.append(action)

    def resource(track, *, delta=None, fill=None, minimum=None, maximum=None, tick=None):
        return {key: value for key, value in dict(track=track, delta=delta, set=fill, min=minimum, max=maximum, tick=tick).items()
                if value is not None}

    no_hits = dict(hitCount=0, sourceIds=[], scalesLv1To20=[0] * 20, baseValidHitTimeSec=0,
                   hitstopSec=0, reactorGain=0, ultGain=0, resonanceGain=0, stunGain=0)

    # Firtho has eight-digit damage IDs which the generic ten-digit grouping skips.
    firtho = by_id["1003_10032001_ChargeAttack"]
    for index, frames, hit_ids in (
        (1, 30, ["10031004"]), (2, 48, ["10031005", "10031011"]),
        (3, 28, ["10031006"]), (4, 103, ["10031019", "10031007"]),
    ):
        skill_id = f"100310{index}1"
        prev_ids = [] if index == 1 else [f"100310{index - 1}1"]
        save({**firtho, **hit_stats(hit_ids), "id": f"1003_{skill_id}_BasicAttack", "skillId": skill_id,
              "name": f"普攻 A{index}", "shortName": f"A{index}", "skillType": "BasicAttack", "inputKey": "LMB",
              "durationTicks": round(frames / 6), "isComboStarter": not prev_ids,
              "requiredPrevSkillIds": prev_ids, "comboSource": "dt_command"})
    save({**firtho, **hit_stats(["10031009"], reactor_refund=CHAR_META[1003]["ultReactorRefund"]),
          "id": "1003_10033001_Ultimate", "skillId": "10033001", "name": "绝技 Q", "shortName": "Q",
          "iconUrl": f"{WIKI_BASE}/icons/Character/CharacterAbility/Firtho/icon_Skill_Firtho_Ultimate01.webp",
          "skillType": "Ultimate", "inputKey": "Q", "ultCost": CHAR_META[1003]["ultMax"], "cooldownTicks": 150,
          "isComboStarter": True, "requiredPrevSkillIds": [], "comboSource": "dt_command"})
    for sid, key, short, ticks, cost, hit_id in (
        ("10032010", "E", "点按E", 8, 5, "10031015"), ("10032011", "长按 E", "蓄力E", 21, 10, "10031016"),
    ):
        stats = hit_stats([hit_id])
        # This CBT2 short-E row has an unverified outlier far above the character's whole gauge.
        # Do not credit the 2042 points or guess the intended decimal value.
        if hit_id == "10031015" and stats["ultGain"] == 2042:
            stats["ultGain"] = 0
        save({**firtho, **stats, "id": f"1003_{sid}_SelfSkill", "skillId": sid,
              "name": f"第二心脏 · {short}", "shortName": short, "skillType": "SelfSkill", "inputKey": key,
              "durationTicks": ticks, "cooldownTicks": 0, "isComboStarter": True, "requiredPrevSkillIds": [],
              "comboSource": "dt_command", "weaponResources": [resource("primary", minimum=cost, delta=-cost)]})

    grimm_skill = by_id["1005_10054001_SelfSkill"]
    # Grimm_Self's actual depot entry and spend are both 15 in this unpack.
    save({**grimm_skill, **hit_stats(["1005400101"]), "id": "1005_10053002_SelfSkill", "skillId": "10053002",
          "name": "拍摄存证 · 点按", "shortName": "点按E", "inputKey": "E", "durationTicks": 7,
          "cooldownTicks": 0, "comboSource": "dt_command", "isComboStarter": True,
          "requiredPrevSkillIds": [], "weaponResources": [resource("primary", minimum=15, delta=-15)]})

    for prefix, shot_ids, melee_id, prev_ids in (
        ("1001", ["10011051_BasicAttack", "10011061_SelfSkill", "10011071_SelfSkill"],
         "10011081_SelfSkill", [[], ["10011051"], ["10011061", "10011081", "10011091"]]),
        ("1002", ["10021061_SelfSkill", "10021071_SelfSkill", "10021081_SelfSkill"],
         "10021051_BasicAttack", [[], ["10021061"], ["10021071", "10021051", "10021091"]]),
    ):
        for index, (shot_id, predecessors) in enumerate(zip(shot_ids, prev_ids), 1):
            hit_prefix = f"{prefix}10{index + 5}1"
            ids = [hit_prefix + "01"]
            if prefix == "1001" and index == 3:
                ids.append(hit_prefix + "02")
            label(f"{prefix}_{shot_id}", f"左轮射击 {index}", f"射击{index}", **hit_stats(ids),
                  inputKey="E", isComboStarter=not predecessors, requiredPrevSkillIds=predecessors,
                  skillType="SelfSkill", cooldownTicks=0, durationTicks=8 if index < 3 else 10,
                  comboSource="dt_command", weaponResources=[
                      resource("secondary", minimum=1, delta=-1), resource("primary", delta=index * 10, tick=2),
                  ])
        label(f"{prefix}_{melee_id}", "普攻 A5", "A5", **hit_stats(
            [f"{prefix}105101"] if prefix == "1001" else [f"{prefix}10510{i}" for i in (1, 2, 3)]),
              inputKey="LMB", skillType="BasicAttack", cooldownTicks=0, durationTicks=16,
              weaponResources=[resource("secondary", delta=2, tick=6 if prefix == "1001" else 8)])
        for suffix, tick in (("1031_BasicAttack", 3), ("2102_ChargeAttack", 12)):
            by_id[f"{prefix}_{prefix}{suffix}"]["weaponResources"] = [resource("secondary", delta=1, tick=tick)]
        by_id[f"{prefix}_{prefix}2102_ChargeAttack"]["weaponResources"].append(resource("primary", delta=15, tick=12))
        # Public Munin/Hugin_ChainSkill gains one round from the six DepotID 102 events.
        chain_round_frames = (15, 28, 42, 48, 54, 87) if prefix == "1001" else (9, 22, 36, 42, 48, 70)
        by_id[f"{prefix}_{prefix}7001_ChainSkill"]["weaponResources"] = [
            resource("secondary", delta=1, tick=(frame + 3) // 6) for frame in chain_round_frames
        ]
        label(f"{prefix}_{prefix}4001_SelfSkill", "蓄力强化 E", "蓄力强化 E",
              **hit_stats([f"{prefix}400101", f"{prefix}400102"]),
              inputKey="长按 E", cooldownTicks=0, comboSource="dt_command",
              weaponResources=[resource("primary", minimum=100, fill=0)])
    label("1001_10011091_BasicAttack", "极限闪反追击", "闪反追击", inputKey="Shift+LMB",
          weaponResources=[resource("secondary", delta=1, tick=6)])
    by_id["1002_10021051_BasicAttack"].update(isComboStarter=False, requiredPrevSkillIds=["10021041", "10021071"])
    # Guna_Skill's three exclusive release states all use the same hit row.
    label("1016_10164101_SelfSkill", "蓄力技能 E", "蓄力E", **hit_stats(["1016410101"]),
          skillId="10164001", inputKey="长按 E", comboSource="dt_command")

    # Alf_ShotGunStrafe State2 has six baseline pellet groups. Two more require TaskEnableID 100403.
    label("1004_10044001_SelfSkill", "战技 E", "E", comboSource="dt_command",
          **hit_stats(["1004400101"] * 6, hitstop_ids=["1004400101"]),
          weaponResources=[resource("primary", minimum=1, delta=-1)])
    # Alf_SelfAttackNew State2 fires one main hit and six pellets. States 1 and 5 are alternate entries.
    label("1004_10044004_ChargeAttack", "战技派生 E", "E2", skillType="SelfSkill", isComboStarter=False,
          **hit_stats(["1004103115"] + ["1004103105"] * 6,
                      hitstop_ids=["1004103115", "1004103105"]),
          requiredPrevSkillIds=["10044001"], weaponResources=[resource("primary", minimum=1, delta=-1, tick=2)])
    alf_heavy = by_id["1004_10042001_ChargeAttack"]
    # Alf_SelfAttack State1 transitions to the seven-group State2 shot when the slide connects and ammo > 0.
    save({**alf_heavy, **hit_stats(["1004400401", "1004400412"] + ["1004400402"] * 6,
                                 hitstop_ids=["1004400401", "1004400412", "1004400402"]),
          "id": "1004_10042001_full_ChargeAttack", "skillId": "10042001", "name": "蓄力重击", "shortName": "蓄力重击",
          "inputKey": "长按 LMB", "isComboStarter": True, "requiredPrevSkillIds": [], "foregroundReleaseTicks": 8,
          "weaponResources": [resource("primary", minimum=1, fill=0, tick=10)]})
    save({**alf_heavy, **hit_stats(["1004400401", *(["1004103102"] * 3)],
                                 hitstop_ids=["1004400401", "1004103102"]),
          "id": "1004_10042001_empty_ChargeAttack", "skillId": "10042001", "name": "蓄力重击 · 空仓头槌",
          "shortName": "蓄力头槌", "inputKey": "长按 LMB", "isComboStarter": True, "requiredPrevSkillIds": [],
          "foregroundReleaseTicks": 8, "weaponResources": [resource("primary", maximum=0, delta=3, tick=10)]})
    # DT_Command_Alf routes Shift/RMB to Alf_Attack5. Default State3 consumes one round and fires seven groups.
    # Keep the existing rotation ID for the follow-up used after E2.
    label(alf_heavy["id"], "侧闪派生重击", "派生重击", skillId="10048001",
          **hit_stats(["1004103117"] + ["1004103107"] * 6, hitstop_ids=["1004103117", "1004103107"]),
          inputKey="RMB / Shift", comboSource="dt_command", isComboStarter=False, foregroundReleaseTicks=8,
          requiredPrevSkillIds=["10041031", "10044004", "10042001", "10041001", "10041003", "10045001", "10045002"],
          weaponResources=[resource("primary", minimum=2, delta=-1, tick=5)])
    label("1004_10042011_ChainSkill", "奇袭技", "奇袭", weaponResources=[resource("primary", delta=3)])
    # Alf_UltimateNewNew scans every 0.21s in [3.0, 5.15). The 0.22s same-target protection skips every other scan.
    label("1004_10044002_Ultimate", "绝技 Q", "Q", cinematicPauseSec=3.3333333,
          **hit_stats(["1004400201"] + ["1004400202"] * 6,
                      hitstop_ids=["1004400201", "1004400202"], reactor_refund=CHAR_META[1004]["ultReactorRefund"]),
          weaponResources=[resource("primary", fill=6)])
    alf_a3 = by_id["1004_10041031_BasicAttack"]
    label(alf_a3["id"], "普攻 A3 · 霰弹", "A3", **hit_stats(["1004103101"] + ["1004103103"] * 6),
          weaponResources=[resource("primary", minimum=1, delta=-1, tick=5)])
    label("1004_10041031_SelfSkill", "普攻 A3 · 头槌", "头槌", **hit_stats(["1004103102"]),
          skillId="10041032", skillType="BasicAttack", durationTicks=9, cooldownTicks=0,
          weaponResources=[resource("primary", maximum=0, delta=3)])
    save({**alf_heavy, **no_hits, "id": "1004_10041033_SelfSkill", "skillId": "10041033",
          "name": "装填", "shortName": "装填", "inputKey": "E", "skillType": "SelfSkill",
          "foregroundReleaseTicks": 8, "isComboStarter": True, "requiredPrevSkillIds": [],
          "weaponResources": [resource("primary", maximum=0, delta=3)]})

    # Rosy_SuperFocusReady State6 uses the last damage row in two separate attacks.
    rosy_skill_hits = [f"150420030{i}" for i in range(1, 7)]
    label("1504_15042002_ChargeAttack", "战技 E", "E", inputKey="E", cooldownTicks=0,
          **hit_stats(rosy_skill_hits + ["1504200306"], hitstop_ids=rosy_skill_hits),
          weaponResources=[resource("primary", minimum=6, fill=0), resource("secondary", fill=8, tick=20)])
    # Keep the saved action ID. Its hit row is from Rosy_FocusReady_Dodge (command 15042004).
    label("1504_15042003_SelfSkill", "闪避反击重击", "闪避重击", skillId="15042004", inputKey="Shift+LMB",
          comboSource="dt_command", isComboStarter=True, requiredPrevSkillIds=[],
          **hit_stats(["1504200205"]), cooldownTicks=0, durationTicks=12,
          weaponResources=[resource("primary", fill=6)])
    label("1504_15044002_SelfSkill", "强化射击", "强化射击", inputKey="长按 LMB", durationTicks=26,
          foregroundReleaseTicks=24, comboSource="dt_command", isComboStarter=True,
          requiredPrevSkillIds=["15042002"], **hit_stats([f"150440010{i}" for i in range(1, 10)] + ["1504400201"]),
          weaponResources=[resource("secondary", minimum=0.001, fill=0)])
    label("1504_15044001_SelfSkill", "瞄准射击", "瞄准射击", inputKey="RMB+LMB",
          durationTicks=6, **hit_stats(["1504400101"]), weaponResources=[resource("primary", delta=2, tick=3)])
    label("1504_15042001_ChargeAttack", "蓄力攻击 Z1", "Z1",
          weaponResources=[resource("primary", delta=1)])
    label("1504_15042101_ChainSkill", "奇袭技", "奇袭", weaponResources=[resource("primary", fill=6)])
    label("1504_15041031_BasicAttack", "A3", "A3", weaponResources=[resource("primary", delta=1, tick=4)])
    label("1504_15041051_BasicAttack", "A5", "A5", weaponResources=[resource("primary", delta=2, tick=6)])

    # Ashley_SelfSkill fires 5 opening bullets, spends the remaining 60 at base
    # (15 bullets), then runs State3's finisher. The fast collision scan is not a shot counter.
    sweep = by_id["1501_15014001_SelfSkill"]
    opening_shot_ticks = (0, 2, 4, 6, 7)
    save({**sweep, **hit_stats(["1501400101"] * 5), "id": "1501_15014101_SelfSkill",
          "skillId": "15014101", "name": "机枪点射", "shortName": "点射", "inputKey": "E",
          "comboSource": "dt_command", "ashleyMode": "normal", "durationTicks": 10, "cooldownTicks": 0,
          "weaponResources": [resource("auxiliary", minimum=20)] +
            [resource(track, delta=delta, tick=tick) for tick in opening_shot_ticks
             for track, delta in (("auxiliary", -4), ("secondary", 4.5))]})
    burst_shot_ticks = [*opening_shot_ticks, *(8 + round(shot * 2 / 3) for shot in range(15))]
    label("1501_15014002_SelfSkill", "再熔炼 · 完整连射", "扫射", comboSource="dt_command",
          **hit_stats(["1501400101"] * len(burst_shot_ticks) + ["1501400201"]), skillId="15014101", inputKey="长按 E",
          ashleyMode="normal", durationTicks=24, cooldownTicks=0,
          weaponResources=[resource("auxiliary", minimum=80)] +
            [resource(track, delta=delta, tick=tick) for tick in burst_shot_ticks
             for track, delta in (("auxiliary", -4), ("secondary", 4.5))])
    label("1501_15014001_SelfSkill", "机枪点射·首发", "首发", ashleyMode="normal", inputKey="RMB+LMB",
          weaponResources=[resource("auxiliary", minimum=4, delta=-4), resource("secondary", delta=4.5)])
    save({**sweep, **hit_stats(["1501400201"]), "id": "1501_15014103_SelfSkill",
          "skillId": "15014103", "name": "战技装填", "shortName": "装填", "inputKey": "E",
          "cooldownTicks": 0, "comboSource": "dt_command", "ashleyMode": "normal",
          "isComboStarter": False, "requiredPrevSkillIds": ["15011041"],
          "weaponResources": [resource("auxiliary", delta=25)]})
    label("1501_15014201_SelfSkill", "淬火战技", "淬火E", ashleyMode="flare",
          **hit_stats(["1501420101"] * 4),
          weaponResources=[resource("secondary", delta=2.5, tick=tick) for tick in (2, 3, 4, 5)])
    save({**sweep, **hit_stats([f"15014202{hit:02d}" for hit in range(1, 10)]),
          "id": "1501_15014202_BasicAttack", "skillId": "15014202", "name": "淬火战技派生追击",
          "shortName": "淬火追击", "inputKey": "LMB", "skillType": "BasicAttack", "ashleyMode": "flare",
          "durationTicks": 9, "cooldownTicks": 0, "comboSource": "dt_command", "isComboStarter": False,
          "requiredPrevSkillIds": ["15014201"], "enforceCombo": True,
          "weaponResources": [resource("secondary", delta=heat, tick=tick) for tick, heat in ((2, 1.25), (6, 10), (6, 10))]})
    label("1501_15014003_ChainSkill", "奇袭技", "奇袭", weaponResources=[resource("secondary", delta=30)])
    open_ult = by_id["1501_15013001_Ultimate"]
    label(open_ult["id"], "绝技 Q · 淬火", "淬火",
          **hit_stats(["1501300101"], reactor_refund=CHAR_META[1501]["ultReactorRefund"]),
          ashleyMode="normal",
          # Transformation pause continues to frame 200 after the cinematic ends at frame 180.
          weaponResources=[resource("primary", fill=12, tick=3)])
    # The in-game skill details sum nine equal-strength hits. All three runtime rows
    # have identical damage and buildup values; the two sweep windows share the first eight hits.
    save({**open_ult, **hit_stats(["1501300102"] * 5 + ["1501300103"] * 3 + ["1501300104"],
                                hitstop_ids=["1501300102", "1501300103", "1501300104"],
                                reactor_refund=CHAR_META[1501]["ultReactorRefund"]),
          "id": "1501_15013002_Ultimate", "skillId": "15013002", "name": "共燃于烬",
          "shortName": "共燃于烬", "ultCost": 0, "cooldownTicks": 0,
          "ashleyMode": "flare",
          "weaponResources": [resource("primary", minimum=0.1, fill=0)]})
    for action in actions:
        if action["characterId"] == "1501" and action["skillId"].startswith("150110"):
            action["ashleyMode"] = "normal"
    for skill_id, gain, tick in (("15011001", 2, 4), ("15011011", 2, 3), ("15011021", 3, 5),
                                 ("15011031", 5, 5), ("15011041", 5, 3), ("15011051", 5, 7)):
        by_id[f"1501_{skill_id}_BasicAttack"]["weaponResources"] = [resource("auxiliary", delta=gain, tick=tick)]

    heavy = by_id["1501_15012001_ChargeAttack"]
    heavy.update(**hit_stats(["1501200101"]), durationTicks=9,
                 ashleyMode="normal", weaponResources=[resource("auxiliary", delta=10, tick=6)])
    save({**heavy, **hit_stats(["1501200103", "1501200104"]), "id": "1501_15014102_ChargeAttack",
          "skillId": "15014102", "name": "强化重击", "shortName": "强化重击", "durationTicks": 16,
          "ashleyMode": None, "weaponResources": [resource("secondary", minimum=120, fill=0)]})
    template = by_id["1501_15011111_BasicAttack"]
    template.update(ashleyMode="flare", weaponResources=[resource("secondary", delta=15, tick=4)], durationTicks=6)
    # DT_Command_Ashley_FlareMode and the matching runtime A2–A4 combos.
    for index, duration, heat, hit_count, hitstop_count, predecessors in (
        (2, 7, 15, 7, 2, ["15011111", "15014201"]),
        (3, 10, 30, 5, 4, ["15011121"]),
        (4, 15, 60, 7, 3, ["15011131", "15014202"]),
    ):
        skill_id = f"150111{index}1"
        action_id = f"1501_{skill_id}_BasicAttack"
        # Ashley_FlareAttack2–4 State1 baseline groups, excluding explicitly gated attacks.
        hit_ids = [f"{skill_id}{hit:02d}" for hit in range(1, hit_count + 1)]
        save({**template, **hit_stats(hit_ids, hitstop_ids=hit_ids[:hitstop_count]), "id": action_id, "skillId": skill_id,
              "name": f"爆发普攻{index}", "shortName": f"爆发A{index}",
              "weaponResources": [resource("secondary", delta=heat, tick=duration)],
              "durationTicks": duration, "isComboStarter": False, "requiredPrevSkillIds": predecessors})

    # Count runtime hits including repeated row IDs. Cross-check the sum against
    # the matching in-game skill-details row, while retaining the calibrated action clock.
    verified_hits = {
        "1001_10011001_BasicAttack": ["1001100101"],
        "1001_10011031_BasicAttack": ["1001103101"],
        "1002_10021001_BasicAttack": ["1002100101"] * 2,
        "1002_10021031_BasicAttack": ["1002103101"],
        "1002_10021041_BasicAttack": ["1002104101"],
        "1005_10052012_ChainSkill": ["1005201201"] * 3 + ["1005201202"],
        "1006_10069011_ChainSkill": ["1006901101"] * 6 + ["1006901102"],
        "1007_10071011_BasicAttack": ["1007101102"],
        "1007_10071031_BasicAttack": ["1007103101", "1007103102", "1007103103", "1007103102", "1007103103", "1007103104"],
        "1007_10072101_ChainSkill": ["1007210101"] + ["1007210102", "1007210103"] * 4 + ["1007210104"],
        "1008_10081041_BasicAttack": ["1008104101", "1008104102", "1008104102", "1008104103"],
        "1009_10091031_BasicAttack": ["1009103101"] * 2,
        "1009_10092011_ChainSkill": ["1009201101"] * 5,
        "1016_10161011_BasicAttack": ["1016101101"],
        "1501_15011031_BasicAttack": ["1501103101", "1501103101", "1501103102"],
        "1501_15011041_BasicAttack": ["1501104101"] * 2,
        "1501_15011051_BasicAttack": ["1501105101", "1501105102", "1501105102"],
        "1502_15021041_BasicAttack": ["1502104101", "1502104101", "1502104102"],
        "1504_15042101_ChainSkill": ["1504210101"] * 6 + ["1504210102"],
    }
    for action_id, hit_ids in verified_hits.items():
        verified = hit_stats(hit_ids)
        verified.pop("hitstopSec")
        by_id[action_id].update(verified)

    # Argos_Attack4-2 uses damage row 1007114101 and replaces A4 while the E state is active.
    weak_point = {"id": "argos_weak_point", "name": "弱点击破"}
    by_id["1007_10071041_BasicAttack"]["stateGate"] = {**weak_point, "active": False}
    argos_iai = by_id["1007_10071141_BasicAttack"]
    argos_iai.pop("combatUnavailableReason", None)
    argos_iai.update(skillId="10071042", name="普攻 A4 · 居合斩", shortName="居合斩", durationTicks=10,
                     inputKey="LMB", comboSource="dt_command", isComboStarter=False,
                     requiredPrevSkillIds=["10071031"], stateGate={**weak_point, "active": True}, enforceCombo=True,
                     **hit_stats(["1007114101"]))

    rex_skill = by_id["1503_15034011_SelfSkill"]
    rex_skill.pop("combatUnavailableReason", None)
    for suffix, name, ticks, predecessors, hit_count in (
        ("11", "双棍", 12, [], 4), ("21", "长棍", 12, ["15034011", "15034012", "15034013"], 3),
        ("31", "双截棍", 20, [], 6),
    ):
        sid = "150340" + suffix
        save({**rex_skill, **hit_stats([f"{sid}{i:02d}" for i in range(1, hit_count + 1)]),
              "id": f"1503_{sid}_SelfSkill", "skillId": sid, "name": f"多形态铁律 · {name}",
              "shortName": name, "inputKey": "E", "durationTicks": ticks, "cooldownTicks": 0,
              "isComboStarter": not predecessors, "requiredPrevSkillIds": predecessors,
              "enforceCombo": bool(predecessors), "comboSource": "dt_command"})

    # State3 uses a small explosion. State5 launches the full-charge series.
    cynthia_skill = by_id["1505_15054001_SelfSkill"]
    cynthia_skill.update(**hit_stats(["1505400102", "1505400103"]),
                         name="蓄力技能 · 一级", shortName="蓄力E1", inputKey="长按 E", cooldownTicks=0,
                         weaponResources=[resource("primary", minimum=20, delta=-20)], suppressRegenTrack="primary")
    save({**cynthia_skill, **hit_stats(["1505400104", "1505400105"] * 3), "id": "1505_15054001_full_SelfSkill",
          "name": "蓄力技能 · 二级", "shortName": "蓄力E2", "inputKey": "长按 E（蓄满）", "durationTicks": 25,
          "weaponResources": [resource("primary", minimum=100, fill=0)], "suppressRegenTrack": "primary"})


ULTIMATE_CLOCK_STATES = {
    "1001_10013001_Ultimate": ("Munin/Ultimate/Munin_Ultimate_Runtime", ("State2",)),
    "1002_10023001_Ultimate": ("Hugin/Ultimate/Hugin_Ultimate_Runtime", ("State2",)),
    "1003_10033001_Ultimate": ("Firtho/Ultimate/Firtho_Ultimate_Runtime", ("State2",)),
    "1004_10044002_Ultimate": ("Alf/Ultimate/Alf_UltimateNewNew_Runtime", ("State2",)),
    "1005_10053001_Ultimate": ("Grimm/Ultimate/Grimm_Ultimate_Runtime", ("State2",)),
    "1006_10068011_Ultimate": ("Lorin/Ultimate/Lorin_Ultimate_Runtime", ("State2",)),
    "1007_10073001_Ultimate": ("Argos/Ultimate/Argos_Ultimate_Runtime", ("State1",)),
    "1008_10083001_Ultimate": ("Bentham/Ultimate/Bentham_Ultimate_Runtime", ("State2",)),
    "1009_10094001_Ultimate": ("Lisa/Ultimate/Lisa_Ultimate_Runtime", ("State2",)),
    "1016_10163001_Ultimate": ("Guna/Ultimate/Guna_Ultimate_Runtime", ("State1",)),
    "1504_15041005_Ultimate": ("Rosy/Ultimate/Rosy_Ultimate_Runtime", ("State2",)),
    "1501_15013001_Ultimate": ("Ashley/Ultimate/Ashley_Ultimate_Runtime", ("State2",)),
    "1501_15013002_Ultimate": ("Ashley/Ultimate/Ashley_Ultimate2_Runtime", ("State1", "State2")),
    "1502_15023001_Ultimate": ("Gratia/Ultimate/Gratia_Ultimate_Runtime", ("State1",)),
    "1503_15033001_Ultimate": ("Rex/Ultimate/Rex_Ultimate_Runtime", ("State1",)),
    "1505_15053001_Ultimate": ("Cynthia/Ultimate/Cynthia_Ultimate_Runtime", ("State2",)),
}


def ultimate_clock_curve_rate() -> float:
    # TimeDilation.7z / TimeDilation / TimeDilationCurve_Ultimate.json (CBT2).
    # Its only key has Time=0.001 and Value=0.001, giving a constant 0.001× rate.
    curve_dir = os.environ.get("SP_TIME_DILATION_DIR")
    if not curve_dir:
        return 0.001
    with (Path(curve_dir) / "TimeDilationCurve_Ultimate.json").open(encoding="utf-8-sig") as file:
        keys = json.load(file)[0]["Properties"]["FloatCurve"]["Keys"]
    if len(keys) != 1:
        raise ValueError("TimeDilationCurve_Ultimate no longer has one constant key")
    return float(keys[0]["Value"])


def apply_ultimate_clock_timing(actions: list[dict[str, Any]], runtimes: dict[str, list[dict]]) -> None:
    """Apply the clock-specific runtime window, separate from actor-only time dilation."""
    clock_rate = ultimate_clock_curve_rate()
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
            if clock_window and (curve_path.endswith("/TimeDilationCurve_Ultimate.0") or action["id"] == "1504_15041005_Ultimate"):
                # The curve's residual time is too short to occupy a 0.1s tick. Preserve
                # the reference clock for Rosy's unnamed UltimateSpec window as well.
                rate = clock_rate if curve_path else 0.0
                paused_frames += clock_window if clock_window * rate < 3 else 0
                battle_frames += foreground_frames - clock_window * (1 - rate)
            else:
                battle_frames += foreground_frames
        action.update(durationTicks=round(battle_frames / 6), durationSource="unpacked_clock",
                      cinematicPauseSec=round(paused_frames / 60, 7), timeStopMaskTicks=paused_frames // 6)


def apply_grimm_charge_actions(actions: list[dict[str, Any]], damage_rows: dict, hitstop: dict) -> None:
    by_id = {action["id"]: action for action in actions}
    normal_id = "1005_10052001_ChargeAttack"
    normal = by_id[normal_id].copy()
    # State9 / Focus_01 and State1 / Focus_02 are alternative throws. The collision
    # time depends on range; credit each grenade at the launch frame in the single-target model.
    for level, charge, release_frames, damage_id, camera in (
        (1, 2, 50, "1005200101", 5),
        (2, 15, 60, "1005200102", 6),
    ):
        action_id = normal_id if level == 2 else "1005_10052001_level1_ChargeAttack"
        action = {**normal, **action_hit_stats(damage_rows, hitstop, [damage_id]),
                  "id": action_id, "name": f"蓄力攻击 · {level}级", "shortName": f"蓄力{level}级",
                  "inputKey": "长按 LMB（提前松开）" if level == 1 else "长按 LMB",
                  "chargeTicks": charge, "durationTicks": charge + math.ceil(release_frames / 6),
                  "buildupHitTicks": [charge], "coaxialWindows": [[charge + 2, charge + 7]],
                  "weaponResources": [dict(track="primary", tick=charge, delta=camera)]}
        if action_id in by_id:
            by_id[action_id].update(action)
        else:
            actions.append(action)

    # State3 hits once at frame 30 and launches Focus_04 at frame 69.
    quick_id = "1005_10052002_ChargeAttack"
    quick = {**normal, **action_hit_stats(damage_rows, hitstop, ["1005200103", "1005200102"]),
             "id": quick_id, "skillId": "10052002", "name": "蓄力攻击 · 快速派生", "shortName": "蓄力派生",
             "inputKey": "LMB（奇袭派生）", "isComboStarter": False, "requiredPrevSkillIds": ["10052012"], "enforceCombo": True,
             "chargeTicks": 0, "durationTicks": 23, "buildupHitTicks": [5, 12], "coaxialWindows": [[15, 23]],
             "weaponResources": [dict(track="primary", tick=12, delta=10)]}
    if quick_id in by_id:
        by_id[quick_id].update(quick)
    else:
        actions.append(quick)

    # The entry skill has three early projectiles and one late hit. The input block lasts 119f,
    # longer than both the damage and camera gain at 84f.
    by_id["1005_10052012_ChainSkill"].update(durationTicks=20, buildupHitTicks=[6, 7, 7, 14],
                                           weaponResources=[dict(track="primary", tick=14, delta=15)])


def apply_detective_quick_charge(actions: list[dict[str, Any]]) -> None:
    by_id = {action["id"]: action for action in actions}
    for char, skill_id, previous_skill, duration, hit_frames, window_end, combo_skills in (
        ("1001", "10012002", "10011071", 20, [26, 40, 74], 131,
         ["10011061_SelfSkill", "10011071_SelfSkill", "10011081_SelfSkill"]),
        ("1002", "10022103", "10021081", 17, [18, 42, 83], 136,
         ["10021071_SelfSkill", "10021081_SelfSkill", "10021051_BasicAttack"]),
    ):
        for combo in combo_skills:
            by_id[f"{char}_{combo}"]["enforceCombo"] = True
        normal = by_id[f"{char}_{char}2102_ChargeAttack"]
        # DT_Command selects FocusAttack1 immediately after the third shot.
        # It uses the same hit rows as the charged release, starting in its attack state.
        # Duration is the end of the ordinary attack block, excluding optional hitstop.
        ticks = [(frame + 3) // 6 for frame in hit_frames]
        action = {key: value for key, value in normal.items() if key != "chargeStages"}
        action.update(
            id=f"{char}_{skill_id}_ChargeAttack", skillId=skill_id,
            name="蓄力攻击 · 快速二级", shortName="蓄力2级·快",
            durationTicks=duration, chargeTicks=0, isComboStarter=False,
            requiredPrevSkillIds=[previous_skill], enforceCombo=True,
            inputKey="长按 LMB（至2级）", inputBranchReason="需在左轮射击 3 后快速衔接",
            buildupHitTicks=ticks, coaxialWindows=[[math.ceil((hit_frames[-1] + 3) / 6), math.ceil(window_end / 6)]],
            weaponResources=[
                {"track": "primary", "delta": 15, "tick": ticks[0]},
                {"track": "secondary", "delta": 1, "tick": ticks[-1]},
            ],
        )
        if timings := normal.get("directHitTimings"):
            action["directHitTimings"] = [{**hit, "tick": tick} for hit, tick in zip(timings, ticks)]
        actions.append(action)


def apply_verified_action_recheck(actions: list[dict[str, Any]], damage_rows: dict, hitstop: dict) -> None:
    by_id = {action["id"]: action for action in actions}
    # Focus_FromReadyN State2 accepts early release from frame 16. Use the first
    # representable release tick (0.3s), then add the two State3 attack offsets.
    for action_id, hit_frames in (
        ("1001_10012101_ChargeAttack", [23, 37]),
        ("1002_10022101_ChargeAttack", [16, 40]),
    ):
        action = by_id[action_id]
        charge_ticks = 3
        hit_ticks = [charge_ticks + (frame + 3) // 6 for frame in hit_frames]
        action.update(chargeTicks=charge_ticks, buildupHitTicks=hit_ticks,
                      durationTicks=max(action["durationTicks"], max(hit_ticks)))

    # These damage states are reached from a separate aiming or charge state.
    # Early release uses the first representable tick. Full charge uses the
    # authored hold transition deadline when the depot can reach the threshold sooner.
    for action_id, charge_ticks, hit_frames in (
        ("1001_10012102_ChargeAttack", 15, [26, 40, 74]),
        ("1002_10022102_ChargeAttack", 15, [18, 42, 83]),
        ("1003_10032011_SelfSkill", 5, [10]),
        ("1006_10062011_ChargeAttack", 3, [22]),
        ("1007_10072001_ChargeAttack", 3, [6]),
        ("1016_10162101_ChargeAttack", 3, [22]),
        ("1016_10162102_ChargeAttack", 15, [22, 34, 61]),
        ("1502_15022001_ChargeAttack", 3, [31, 63]),
        ("1504_15042001_ChargeAttack", 3, [9, 27]),
    ):
        action = by_id[action_id]
        hit_ticks = [charge_ticks + (frame + 3) // 6 for frame in hit_frames]
        action.update(chargeTicks=charge_ticks, buildupHitTicks=hit_ticks,
                      durationTicks=max(action["durationTicks"], max(hit_ticks)))

    # Lisa starts in State3 (15f) before the sweep. Ashley's reload shot uses
    # State2 (49f) followed by the authored shot at frame 2 of State4.
    for action_id, frame in (("1009_10091001_BasicAttack", 15 + 22), ("1501_15014103_SelfSkill", 49 + 2)):
        action = by_id[action_id]
        tick = (frame + 3) // 6
        action.update(buildupHitTicks=[tick], durationTicks=max(action["durationTicks"], tick))

    # Rosy's entry skill has six scans spaced by five frames before its finisher.
    by_id["1504_15042101_ChainSkill"].update(
        buildupHitTicks=[(frame + 3) // 6 for frame in (50, 55, 60, 65, 70, 75, 91)],
        durationTicks=17, hitTimingEstimated=True,
    )
    # Alf's Q scans every 0.21s and a target cannot be hit again for 0.22s.
    # The cast starts scoring after its own pull. Stop time ends at frame 200.
    alf_ultimate = by_id["1004_10044002_Ultimate"]
    alf_ultimate.update(buildupHitTicks=[
        0, *(math.floor((max(0, 180 + 25.2 * i - 200) + 3) / 6) for i in range(6)),
    ], hitTimingEstimated=True, hitsContinueAfterAction=True)
    # Ashley's Q2 shots are in State2, after the cinematic in State1. Keep
    # the credited scan counts and place them at the authored 0.15s cadence.
    by_id["1501_15013002_Ultimate"].update(
        buildupHitTicks=[(frame + 3) // 6 for frame in (0, 9, 18, 27, 36, 105, 114, 123, 140)],
        hitTimingEstimated=True,
    )
    # Guna's two conditional registrations have the same row and starting frame
    # (218f, within its 261f clock pause). Keep the single credited hit.
    by_id["1016_10163001_Ultimate"]["buildupHitTicks"] = [0]
    # Guna_Attack4 scans repeatedly, using three separately credited sweep groups.
    by_id["1016_10161041_BasicAttack"].update(buildupHitTicks=[5, 6, 9], hitTimingEstimated=True)
    # Rex's final barrage uses 0109 twice in distinct hit groups (frames 290 and 296).
    rex_q_stats = action_hit_stats(damage_rows, hitstop, [
        *(f"15033001{index:02d}" for index in range(1, 10)), "1503300109", "1503300110",
    ], hitstop_ids=[])
    rex_q_stats.pop("hitstopSec")
    by_id["1503_15033001_Ultimate"].update(rex_q_stats)
    # Close-target opening contact, then seven simultaneous traces at release.
    by_id["1004_10042001_full_ChargeAttack"].update(buildupHitTicks=[3] + [10] * 7, hitTimingEstimated=True)
    sweep = by_id["1501_15014002_SelfSkill"]
    shot_ticks = [change["tick"] for change in sweep["weaponResources"]
                  if change["track"] == "auxiliary" and change.get("delta", 0) < 0]
    sweep.update(buildupHitTicks=[*shot_ticks, shot_ticks[-1] + 1], hitTimingEstimated=True)
    # Enforcer01/02/03 ignore time dilation. Their active lifetimes are 5/4/5s
    # after spawning on frame 6. Map each full-overlap scan past the 161f pause.
    enforcer_frames = sorted(6 + tick * 6 for first, end in ((37, 50), (26, 40), (26, 50))
                            for tick in range(first, end, 2))
    by_id["1008_10083001_Ultimate"].update(
        **action_hit_stats(damage_rows, hitstop, ["1008300101"] * len(enforcer_frames), hitstop_ids=[]),
        buildupHitTicks=[(max(0, frame - 161) + 3) // 6 for frame in enforcer_frames],
        hitTimingEstimated=True, hitsContinueAfterAction=True,
    )
    # ArgosUltimate spawns at 185f after the 181f pause. Its trap scans at
    # 0.5s intervals during the 6.1s Loop phase.
    argos_ticks = list(range((185 - 181 + 3) // 6, 62, 5))
    by_id["1007_10073001_Ultimate"].update(
        **action_hit_stats(damage_rows, hitstop, ["1007300101"] * len(argos_ticks), hitstop_ids=[]),
        buildupHitTicks=argos_ticks, hitTimingEstimated=True, hitsContinueAfterAction=True,
    )
    # Lisa_Bear ignores time dilation during its 1s Birth phase before the hit.
    by_id["1009_10094001_Ultimate"].update(
        buildupHitTicks=[(151 + 60 - 193 + 3) // 6], hitTimingEstimated=True,
    )

    firtho = by_id["1003_10032001_ChargeAttack"]
    # Firtho_FocusSkill: releasing from State1 goes to State8; reaching the focus
    # threshold goes through State2 to State5. Neither path hits with both rows.
    for level, charge, hit_frame, end_frame, window_end, row in (
        (1, 3, 12, 65, 65, "1003200101"),
        (2, 15, 37, 126, 110, "1003200102"),
    ):
        action_id = firtho["id"] if level == 2 else "1003_10032001_level1_ChargeAttack"
        action = {**firtho, **action_hit_stats(damage_rows, hitstop, [row]),
                  "id": action_id, "name": f"蓄力攻击 · {level}级", "shortName": f"蓄力{level}级",
                  "inputKey": "长按 LMB（提前松开）" if level == 1 else "长按 LMB",
                  "chargeTicks": charge, "durationTicks": charge + math.ceil(end_frame / 6),
                  "buildupHitTicks": [charge + (hit_frame + 3) // 6],
                  "coaxialWindows": [[charge + 2, charge + math.ceil(window_end / 6)]]}
        if level == 2:
            firtho.update(action)
        else:
            actions.append(action)

    # The first number is the verified input/animation boundary in frames. Hit
    # offsets use the matching attack groups, in the order of the damage rows.
    for action_id, duration_frames, hit_frames in (
        ("1002_10021001_BasicAttack", 58, [20, 31]),
        ("1006_10063011_SelfSkill", 135, [76, 11, 15, 17, 21, 26, 31, 36]),
        ("1006_10069011_ChainSkill", 87, [41, 46, 51, 56, 61, 66, 73]),
        ("1007_10071031_BasicAttack", 60, [14, 23, 31, 38, 44, 49]),
        ("1007_10072101_ChainSkill", 93, [46, 65, 67, 69, 71, 73, 75, 77, 79, 81]),
        ("1008_10081031_BasicAttack", 42, [10, 12, 17, 19]),  # The middle sweep reuses one attack group.
        ("1009_10091031_BasicAttack", 63, [24, 51]),
        ("1009_10092011_ChainSkill", 95, [76, 76, 78, 80, 82]),
        ("1501_15011031_BasicAttack", 36, [11, 15, 30]),
        ("1501_15014201_SelfSkill", 55, [10, 16, 22, 28]),
        ("1502_15021051_BasicAttack", 84, [15, 70, 78]),
        ("1503_15032101_ChainSkill", 110, [28, 32, 32, 84, 87, 90, 93, 96]),
    ):
        action = by_id[action_id]
        action["durationTicks"] = max(action["durationTicks"], math.ceil(duration_frames / 6))
        action["buildupHitTicks"] = [(frame + 3) // 6 for frame in hit_frames]

    by_id["1002_10021021_BasicAttack"].update(name="普攻 A2", shortName="A2")
    by_id["1002_10024001_SelfSkill"]["skillId"] = "10024002"
    by_id["1006_10069011_ChainSkill"].update(skillId="10062012", coaxialWindows=[[14, 29]])
    # Cynthia_Attack5 is the perfect-dodge command. The raw damage-row ID is not a second input.
    by_id["1505_15051051_ChargeAttack"].update(
        **action_hit_stats(damage_rows, hitstop, ["1505106101"]),
        name="极限闪反", shortName="闪反", inputKey="Shift+LMB", buildupHitTicks=[8],
    )

    # Rosy_Self_Strafe State5 fires once with each weapon and awards one petal at each shot.
    aim = by_id["1504_15044001_SelfSkill"]
    aim.update(**action_hit_stats(damage_rows, hitstop, ["1504400101"] * 2, hitstop_ids=["1504400101"]),
               buildupHitTicks=[0, 3],
               weaponResources=[dict(track="primary", tick=tick, delta=1) for tick in (0, 3)])
    # Rosy_RushAttack uses the same hit row as A1, as listed in the character's damage table.
    dash = by_id["1504_15041001_BasicAttack"]
    dash.update(**action_hit_stats(damage_rows, hitstop, ["1504101101"]), durationTicks=6, buildupHitTicks=[4])


def apply_character_resource_actions(actions: list[dict[str, Any]], damage_rows: dict, hitstop: dict) -> None:
    by_id = {action["id"]: action for action in actions}

    def gains(action_id, track, events):
        by_id[action_id]["weaponResources"] = [dict(track=track, tick=tick, delta=amount) for tick, amount in events]

    def spend(action_id, track, amount, *, drain=False):
        change = {"set": 0} if drain else {"delta": -amount}
        by_id[action_id]["weaponResources"] = [dict(track=track, min=amount, **change)]

    # Grimm's camera gains are individual depot events. The held E drains the full charge.
    for skill, events in (
        ("10051001", [(6, 2)]), ("10051011", [(4, 2)]), ("10051021", [(3, 2), (6, 2)]),
        ("10051031", [(5, 6)]), ("10051041", [(4, 2), (5, 2), (7, 2)]), ("10051051", [(12, 10)]),
    ):
        gains(f"1005_{skill}_BasicAttack", "primary", events)
    apply_grimm_charge_actions(actions, damage_rows, hitstop)
    spend("1005_10054001_SelfSkill", "primary", 40, drain=True)

    # Lorin's derived damage prefixes differ from the command skill IDs for E and Q.
    for skill, events in (
        ("10061011", [(2, 5)]), ("10061021", [(2, 2), (4, 3)]), ("10061031", [(2, 6), (3, 6), (7, 8)]),
        ("10061041", [(3, 10.5)]), ("10061051", [(6, 20)]),
    ):
        gains(f"1006_{skill}_BasicAttack", "secondary", events)
    by_id["1006_10063011_SelfSkill"]["skillId"] = "10062002"
    spend("1006_10063011_SelfSkill", "secondary", 80, drain=True)
    by_id["1006_10068011_Ultimate"]["skillId"] = "10063001"
    # The +80 operation on Q is guarded by TaskEnableID 140.
    gains("1006_10062011_ChargeAttack", "secondary", [(2, 12)])
    by_id["1006_10069011_ChainSkill"]["weaponResources"] = [dict(track="secondary", set=80)]

    # The Argos skill consumes depot 10072001. The E-tagged primary-skill entry is the command action.
    spend("1007_10074001_SelfSkill", "primary", 12, drain=True)

    # Bentham's funding cost and asset reward per E are in the skill intro values.
    for skill in ("10084001", "10084002"):
        spend(f"1008_{skill}_SelfSkill", "secondary", 40)
        by_id[f"1008_{skill}_SelfSkill"]["weaponResources"].append(dict(track="primary", delta=2))
        by_id[f"1008_{skill}_SelfSkill"]["cooldownTicks"] = 0
    for skill, tick, gain in (("10081001", 4, 2), ("10081011", 3, 1.5), ("10081021", 5, 3.2),
                              ("10081031", 7, 6), ("10081041", 11, 10)):
        gains(f"1008_{skill}_BasicAttack", "secondary", [(tick, gain)])

    # Normal 10082004 enters the rule field and holds its left-click branch. The
    # enhanced loop adds three projectile rows and consumes one asset per cycle.
    base_kicks = ["1008200121", "1008200122", "1008200123"]
    enhanced_kicks = ["1008200121", "1008200124", "1008200122", "1008200125", "1008200123", "1008200126"]
    for assets in range(7):
        loops = max(1, assets)
        source_ids = enhanced_kicks * loops if assets else base_kicks
        offsets = [5 + 5 * i + offset for i in range(loops) for offset in
                   ((1, 1, 3, 3, 4, 4) if assets else (1, 3, 4))]
        if assets == 6:
            source_ids += ["1008200141", "1008200142"]
            offsets += [37, 37]
        changes = [dict(track="primary", min=assets, max=assets)]
        for i in range(assets):
            changes.append(dict(track="primary", delta=-1, tick=5 + 5 * i))
        for i in range(loops):
            for offset in (1, 3, 4):
                changes.append(dict(track="secondary", delta=0.3 if not assets else 0.6, tick=5 + 5 * i + offset))
        actions.append(dict(
            by_id["1008_10082001_ChargeAttack"],
            id=f"1008_10082004_{assets}_ChargeAttack", skillId="10082004",
            name="蓄力连踢" if not assets else f"蓄力连踢 · {assets}资产",
            shortName="蓄力连踢", inputKey="长按 LMB", isComboStarter=True, requiredPrevSkillIds=[],
            durationTicks=5 + loops * 5 + (19 if assets == 6 else 7), chargeTicks=5 + loops * 5,
            durationSource="unpacked_estimate",
            cooldownTicks=0, weaponResources=changes, buildupHitTicks=offsets,
            **action_hit_stats(damage_rows, hitstop, source_ids, hitstop_ids=[]),
        ))

    # Lisa's E/Q command IDs are paired to the damage prefix used by the corresponding runtime.
    by_id["1009_10093011_SelfSkill"].update(skillId="10094001", buildupHitTicks=[13, 19])
    by_id["1009_10094001_Ultimate"].update(skillId="10093001", name="绝技 Q", shortName="Q")
    by_id["1009_10091021_BasicAttack"].update(name="普攻 A2", shortName="A2")
    spend("1009_10093011_SelfSkill", "secondary", 60, drain=True)
    by_id["1009_10093011_SelfSkill"]["weaponResources"] += [
        dict(track="primary", delta=30, tick=13), dict(track="primary", delta=15, tick=19),
    ]
    for skill, events in (
        ("10091001", [(4, 5)]), ("10091011", [(5, 5)]), ("10091021", [(5, 5), (9, 5)]),
        ("10091031", [(4, 5), (9, 5)]), ("10091041", [(3, 20), (13, 20)]),
    ):
        gains(f"1009_{skill}_BasicAttack", "primary", events)
    lisa_charge = by_id["1009_10092001_ChargeAttack"]
    lisa_charge.update(**action_hit_stats(damage_rows, hitstop, ["1009200101"]),
                       name="低压重击", shortName="低压重击",
                       durationTicks=12, weaponResources=[dict(track="primary", maxExclusive=30, delta=5, tick=2)])
    # Lisa_FocusSkill_L3_Runtime State1 spins. The lower release branches enter
    # State3 or State2 at release, with their final hit 24 or 34 frames later.
    lisa_spin_ticks = [2, 7, 13, 18, 22, 26, 28, 31, 34]
    for level, spins, ticks, release, finish, finish_tick in (
        (1, 2, 20, 10, "1009200102", 14), (2, 5, 42, 26, "1009200103", 32), (3, 9, 71, 34, "1009200104", 44),
    ):
        attack_ids = ["1009200105"] * spins + [finish]
        actions.append({
            **lisa_charge, **action_hit_stats(damage_rows, hitstop, attack_ids),
            "id": f"1009_10092002_level{level}_ChargeAttack", "skillId": "10092002",
            "name": "蓄力攻击 · 一级释放" if level == 1 else f"蓄力攻击 · 连续至{level}级",
            "shortName": "蓄力1级" if level == 1 else "蓄力" + "→".join(map(str, range(1, level + 1))),
            "inputKey": f"长按 LMB（至{level}级）", "comboSource": "dt_command",
            "durationTicks": ticks,
            "buildupHitTicks": lisa_spin_ticks[:spins] + [finish_tick],
            **({
                "chargeTicks": release, "locksForeground": True,
                "chargeStages": [dict(level=i + 1, startTick=tick) for i, tick in enumerate((0, 11, 27)[:level])],
            } if level > 1 else {"foregroundReleaseTicks": release + 2}),
            "weaponResources": [
                dict(track="primary", min=30 * level, delta=-30) if i == 0 else
                dict(track="primary", delta=-30, tick=tick)
                for i, tick in enumerate((0, 11, 27)[:level])
            ],
        })
    # DT_Command_Lisa 10092003 uses the Quick runtime after A2/A3/A4. One 30-point
    # spend reaches the level-2 ending. Holding into the second spend reaches level 3.
    for level, cost_ticks, hit_ticks, duration, release, finish in (
        (2, (0,), [2, 7, 12, 21], 27, 15, "1009200103"),
        (3, (0, 16), [2, 7, 12, 16, 20, 23, 34], 55, 25, "1009200104"),
    ):
        attack_ids = ["1009200105"] * (len(hit_ticks) - 1) + [finish]
        actions.append({
            **lisa_charge, **action_hit_stats(damage_rows, hitstop, attack_ids, hitstop_ids=[]),
            "id": f"1009_10092003_level{level}_ChargeAttack", "skillId": "10092003",
            "name": f"蓄力攻击 · 快速至{level}级", "shortName": "蓄力快2" if level == 2 else "蓄力快2→3",
            "inputKey": f"长按 LMB（至{level}级）", "comboSource": "dt_command",
            "isComboStarter": False, "enforceCombo": True,
            "requiredPrevSkillIds": ["10091021", "10091031", "10091041"],
            "durationTicks": duration, "chargeTicks": release, "locksForeground": True,
            "chargeStages": [dict(level=i + 2, startTick=tick) for i, tick in enumerate(cost_ticks)],
            "buildupHitTicks": hit_ticks,
            "weaponResources": [
                dict(track="primary", min=30 * len(cost_ticks), delta=-30) if tick == 0 else
                dict(track="primary", delta=-30, tick=tick)
                for tick in cost_ticks
            ],
        })

    by_id["1016_10164101_SelfSkill"]["weaponResources"] = [dict(track="primary", set=0, tick=10)]

    # Gratia's sword hits replenish muscle memory, while the shield skill drains that depot.
    gains("1502_15021041_BasicAttack", "primary", [(1, 5), (2, 5), (3, 5)])
    gains("1502_15021051_BasicAttack", "primary", [(3, 9), (4, 6), (12, 10)])
    by_id["1502_15022011_SelfSkill"]["weaponResources"] = [dict(track="primary", set=0)]

    # Rex uses 60 fury per staff skill. Twenty electric depot units are one charge.
    for skill in ("15034011", "15034021"):
        spend(f"1503_{skill}_SelfSkill", "primary", 60)
        by_id[f"1503_{skill}_SelfSkill"]["weaponResources"].append(dict(track="secondary", max=59, delta=20))
    spend("1503_15034031_SelfSkill", "secondary", 60, drain=True)
    for skill, tick, gain in (("15031001", 4, 4), ("15031011", 4, 4), ("15031021", 5, 12),
                              ("15031031", 11, 14), ("15031041", 7, 20)):
        gains(f"1503_{skill}_BasicAttack", "primary", [(tick, gain)])
    by_id["1503_15033001_Ultimate"]["weaponResources"] = [dict(track="primary", set=120)]


def mark_unavailable_combat_actions(actions: list[dict[str, Any]]) -> None:
    # A damage type is not an input. Match duplicate groups against the command's runtime.
    hit_rows = {
        "1003_10032001_BasicAttack": "法索蓄力的伤害数据，普通战斗没有独立指令",
        "1005_10052001_SelfSkill": "格林蓄力的伤害数据，普通战斗没有独立指令",
        "1007_10072001_SelfSkill": "尔阁蓄力的伤害数据，普通战斗没有独立指令",
        "1007_10074001_BasicAttack": "尔阁 E 的伤害组拆分误生成 E7，普通战斗只有消耗倾诉欲的 E",
        "1008_10082001_BasicAttack": "边沁左键派生的伤害数据，普通战斗没有独立指令",
        "1008_10084001_BasicAttack": "边沁 E 的伤害组拆分误生成 E7，普通战斗只有消耗资金的 E",
        "1009_10092001_BasicAttack": "咯噔队长蓄力的伤害数据，普通战斗没有独立指令",
    }
    unmodeled = {
        "1002_10021002_BasicAttack": "常规普攻第二段使用 10021021 指令，此行没有独立指令",
        "1004_10042021_SelfSkill": "这组阿芙伤害数据没有独立 E 指令，派生 E 使用霰弹战技的指令",
        "1006_10061061_BasicAttack": "劳伦常规指令表只定义五段普攻",
        "1006_10062003_BasicAttack": "劳伦摇闪反击要求摇闪状态，当前模拟未建立该状态",
        "1007_10071141_ChargeAttack": "尔阁常规指令表没有这段蓄力",
        "1016_10161051_BasicAttack": "古科的极限闪避反击要求敌人攻击触发",
        "1016_10160000_BasicAttack": "古科普攻起手由 10161011 指令触发",
        "1502_15022003_BasicAttack": "库拉蒂常规指令表没有这段普攻",
        "1503_15030001_BasicAttack": "雷可司普攻起手由 15031011 指令触发",
        "1503_15032001_SelfSkill": "雷可司长棍状态的左键动作，双棍 E 使用独立指令",
        "1503_15032002_SelfSkill": "雷可司长棍状态的左键蓄力派生，长棍 E 使用独立指令",
        "1008_10082001_ChargeAttack": "需要规则场域和化解起手",
        "1008_10082002_ChargeAttack": "需要规则场域和前一段化解派生",
        "1008_10082003_ChargeAttack": "需要规则场域和前一段化解派生",
        "1504_15041115_BasicAttack": "红蔷薇常规指令表没有这段普攻",
        "1505_15051071_BasicAttack": "馨西亚二世常规指令表没有这段普攻",
        "1505_15051061_ChargeAttack": "这是极限闪反的伤害记录，触发指令为 15051051",
        "1505_15053002_Ultimate": "馨西亚二世常规指令表没有独立二段绝技",
        "1005_10057001_SelfSkill": "格林合轴离场伤害由离场事件触发",
        "1009_10097001_ChargeAttack": "咯噔队长合轴离场伤害由离场事件触发",
    }
    rogue = {
        "1003_10032101_ChargeAttack", "1003_10032111_SelfSkill",
        "1501_15014111_SelfSkill", "1502_15022111_ChargeAttack", "1503_15032201_SelfSkill",
    }
    # These commands require a dodge state or a perfect-dodge tag.
    enemy_attack_only = {
        "1001_10011091_BasicAttack",
        "1006_10066011_Execution",
        "1504_15042003_SelfSkill",
        "1505_15051051_ChargeAttack",
        "1505_15056001_Execution",
    }
    # Focus_FromReadyN release states, dodge commands, and DT_ExecuteRule branches.
    second_charge = "持续长按普攻至二级蓄力后释放"
    dodge_counter = "触发完美闪避后短按普攻"
    special_execution = "地面特殊处决，需要目标匹配专用处决规则"
    aerial_execution = "空中处决，需要目标处于被击飞或浮空状态"
    branch_reasons = {
        "1001_10011091_BasicAttack": dodge_counter,
        "1001_10012102_ChargeAttack": second_charge,
        "1002_10022102_ChargeAttack": second_charge,
        "1016_10162102_ChargeAttack": second_charge,
        "1504_15042003_SelfSkill": dodge_counter,
        "1504_15042001_ChargeAttack": "燃烧能量尚未耗尽，长按普攻会触发强化射击",
        "1501_15012001_ChargeAttack": "热能已满，长按普攻会触发强化重击",
        "1001_10015101_Execution": special_execution,
        "1002_10025002_Execution": aerial_execution,
        "1501_15015101_Execution": special_execution,
        "1504_15045002_Execution": aerial_execution,
    }
    for action in actions:
        aid = action["id"]
        if aid in enemy_attack_only:
            action["requiresEnemyAttack"] = True
        if aid in branch_reasons:
            action["inputBranchReason"] = branch_reasons[aid]
        reason = hit_rows.get(aid) or unmodeled.get(aid)
        if aid in rogue:
            reason = "该动作来自肉鸽专用运行时"
        if reason:
            action["combatUnavailableReason"] = reason


def keep_current_combat_actions(actions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # The source tables also contain retired CBT2 inputs. Export only actions for the current simulator.
    retired = {
        "1003_10032001_ChargeAttack", "1003_10032001_level1_ChargeAttack",
        "1004_10041031_SelfSkill", "1004_10042001_ChargeAttack", "1004_10042021_SelfSkill",
        "1004_10044004_ChargeAttack", "1004_10042001_full_ChargeAttack", "1004_10041033_SelfSkill",
        "1004_10042001_empty_ChargeAttack", "1005_10052001_ChargeAttack", "1005_10052001_level1_ChargeAttack",
        "1005_10052002_ChargeAttack", "1005_10054001_SelfSkill", "1006_10062011_ChargeAttack",
        "1007_10071041_BasicAttack", "1007_10072001_ChargeAttack", "1007_10072002_ChargeAttack",
        "1501_15013003_Ultimate", "1505_15051041_ChargeAttack", "1505_15051051_ChargeAttack",
        "1505_15054001_SelfSkill", "1505_15054001_full_SelfSkill",
    }
    pending = {
        "1005_10057001_SelfSkill", "1006_10062003_BasicAttack", "1008_10082001_ChargeAttack",
        "1008_10082002_ChargeAttack", "1008_10082003_ChargeAttack", "1009_10097001_ChargeAttack",
        "1016_10161051_BasicAttack",
    }
    return [action for action in actions if action['id'] not in retired and
            (not action.get('combatUnavailableReason') or action['id'] in pending)]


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

    # Fetch DT_Command_<Hero>.json for all 15 heroes (exact unpacked combo-chain prerequisites!)
    hero_cmd_files: dict[str, list[str]] = {
        "Munin": ["DT_Command_Munin.json"],
        "Hugin": ["DT_Command_Hugin.json"],
        "Firtho": ["DT_Command_Firtho.json"],
        "Alf": ["DT_Command_Alf.json", "DT_Command_Alf_Flamethrower.json"],
        "Grimm": ["DT_Command_Grimm.json"],
        "Lorin": ["DT_Command_Lorin.json"],
        "Argos": ["DT_Command_Argos.json", "DT_Command_Argos_E.json"],
        "Bentham": ["DT_Command_Bentham.json"],
        "Lisa": ["DT_Command_Lisa.json"],
        "Guna": ["DT_Command_Guna.json"],
        "Ashley": ["DT_Command_Ashley.json", "DT_Command_Ashley_FlareMode.json"],
        "Gratia": ["DT_Command_Gratia.json"],
        "Rex": ["DT_Command_Rex.json", "DT_Command_Rex_Batons.json"],
        "Rosy": ["DT_Command_Rosy.json"],
        "Cynthia": ["DT_Command_Cynthia.json"],
    }

    def load_hero_commands(code: str) -> tuple[str, dict[str, dict[str, Any]]]:
        skill_info: dict[str, dict[str, Any]] = {}
        for fname in hero_cmd_files.get(code, []):
            try:
                rows = gh_fetch_json(
                    f"LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData/{code}/CommandData/{fname}"
                )[0]["Rows"]
            except Exception:
                continue
            for rname, row in rows.items():
                # Skip roguelike-only command variants
                if "肉鸽" in rname or "rogue" in rname.lower():
                    continue
                sid = str(row.get("MatchedSkillID", 0))
                if not sid or sid == "0":
                    continue
                pres: set[str] = set()
                if row.get("PreSkill"):
                    pres.add(str(row["PreSkill"]))
                for p in row.get("PreSkills") or []:
                    if isinstance(p, dict) and p.get("ID"):
                        pres.add(str(p["ID"]))
                entry = skill_info.setdefault(
                    sid,
                    {"names": [], "pres": set(), "is_starter": False, "keys": set(), "triggers": set()},
                )
                if not rname.startswith("NewRow") and not re.match(r"^[\d_]+$", rname):
                    if rname not in entry["names"]:
                        entry["names"].append(rname)
                if not pres:
                    entry["is_starter"] = True
                else:
                    entry["pres"].update(pres)
                ki = row.get("InputKeyInfo") or {}
                lk = str(ki.get("LogicKey", "")).replace("ELogicKey::LK_", "")
                tr = str(ki.get("InputTriggerType", "")).replace("ESPInputTriggerType::", "")
                if lk and lk != "None":
                    entry["keys"].add(lk)
                if tr:
                    entry["triggers"].add(tr)
        return code, skill_info

    print("Fetching 15 hero DT_Command files for unpacked combo-chain transitions...")
    cmd_by_code: dict[str, dict[str, dict[str, Any]]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for code, info in ex.map(load_hero_commands, hero_cmd_files.keys()):
            cmd_by_code[code] = info

    def friendly_input_key(st: str, keys: set[str], triggers: set[str]) -> str:
        if st == "Ultimate":
            return "Q"
        if st == "ChainSkill":
            return "切人"
        if st == "Execution":
            return "处决"
        if "Key_Q" in keys:
            return "Q"
        if "Key_E" in keys:
            return "长按 E" if "Hold" in triggers and "Pressed" not in triggers else "E"
        if "Key_Mouse0" in keys:
            return "长按 LMB" if (st == "ChargeAttack" or ("Hold" in triggers and "Pressed" not in triggers and "Released" not in triggers)) else "LMB"
        if "Key_LeftShift" in keys or "Key_Mouse1" in keys:
            return "Shift"
        return {"BasicAttack": "LMB", "ChargeAttack": "长按 LMB", "SelfSkill": "E", "AssistantAttack": "协同"}.get(st, "LMB")

    def clean_cmd_label(raw_names: list[str], st: str, idx: int, prefix8: str = "") -> tuple[str, str]:
        # Normalize unpacked Chinese command names into crisp labels
        cn_digit = {"一": "1", "二": "2", "三": "3", "四": "4", "五": "5", "六": "6"}
        for rn in raw_names:
            s = rn.strip()
            s = re.sub(r"(_release|_press|-地面|_地面|（单人）|\(单人\)|-冲刺时|-翻滚后|-蓄力后|-冲刺攻击后|-化解后)$", "", s).strip()
            for k_cn, k_num in cn_digit.items():
                s = s.replace(f"第{k_cn}段", f"{k_num}段")
            m_na = re.match(r"^普攻\s*(\d)段?$", s)
            if m_na:
                n = m_na.group(1)
                return f"普攻 A{n}", f"A{n}"
            m_sh = re.match(r"^射击派生\s*(\d)$", s)
            if m_sh:
                n = m_sh.group(1)
                return f"射击派生 E{n}", f"E{n}"
            if any(w in s for w in ("冲刺攻击", "闪避攻击", "闪避反击", "化解反击")):
                return "冲刺/反击", "反击"
            if "派生" in s and len(s) <= 10:
                return s, s[:4]
            if any(w in s for w in ("蓄力", "重击")) and len(s) <= 8:
                return f"蓄力 {s}" if "蓄力" not in s else s, f"Z{idx}"
            if any(w in s for w in ("自体技能", "E技能", "主动技能")):
                return ("技能 E" if idx == 1 else f"技能 E{idx}"), ("E" if idx == 1 else f"E{idx}")
            if any(w in s for w in ("大招", "变身", "绝技")):
                return ("绝技 Q" if idx == 1 else f"绝技 Q{idx}"), ("Q" if idx == 1 else f"Q{idx}")
            if "入场技" in s:
                return ("奇袭技" if idx == 1 else f"奇袭技{idx}"), ("奇袭" if idx == 1 else f"奇袭{idx}")
            if "处决" in s:
                return ("处决技" if idx == 1 else f"处决技{idx}"), ("处决" if idx == 1 else f"处决{idx}")
            if 2 <= len(s) <= 8 and not re.search(r"[a-zA-Z]{4,}", s):
                return s, s[:4]

        # Standard hero skill ID convention: xxxx1001 is dash/dodge counter attack
        if st == "BasicAttack" and len(prefix8) == 8 and prefix8.endswith("1001"):
            return "冲刺/反击", "反击"
        # Fallback if no command name matched
        cn_type = SKILL_TYPE_LABELS.get(st, st)
        if st == "BasicAttack":
            return f"普攻 A{idx}", f"A{idx}"
        if st == "ChargeAttack":
            return f"蓄力攻击 Z{idx}", f"Z{idx}"
        if st == "SelfSkill":
            return (f"技能 E{idx}" if idx > 1 else "技能 E"), (f"E{idx}" if idx > 1 else "E")
        if st == "Ultimate":
            return ("绝技 Q" if idx == 1 else f"绝技 Q{idx}"), ("Q" if idx == 1 else f"Q{idx}")
        if st == "ChainSkill":
            return ("奇袭技" if idx == 1 else f"奇袭技{idx}"), ("奇袭" if idx == 1 else f"奇袭{idx}")
        if st == "Execution":
            return ("处决技" if idx == 1 else f"处决技{idx}"), ("处决" if idx == 1 else f"处决{idx}")
        return f"{cn_type}{idx}", f"{cn_type}{idx}"

    # Group damage rows per character & clean into combat timeline actions
    actions: list[dict[str, Any]] = []
    for ch in chars:
        cid = ch["id"]
        code = ch["code"]
        elem = ch["element"]
        hero_cmds = cmd_by_code.get(code, {})
        skill_icons = ch.get("skillIcons") or {}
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
                    "stunGain": get_hit_stun(r),
                    "validHitTime": float(r.get("ValidHitTime", 0) or 0),
                    "hitstopSec": ae_map.get(k, 0.0),
                    "isAssistant": st == "AssistantAttack",
                })

        # Group by (prefix8, skillType)
        grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
        for hr in hero_rows:
            grouped.setdefault((hr["prefix8"], hr["skillType"]), []).append(hr)

        # Build clean, deduplicated action definitions per skillType
        hero_actions: list[dict[str, Any]] = []
        type_counters: dict[str, int] = {}
        seen_names: set[str] = set()
        for (prefix8, st), hits in grouped.items():
            # Skip zero-multiplier dummy rows unless execution
            lv1_sum = sum(h["scales"][0] for h in hits)
            if lv1_sum <= 0.001 and st != "Execution":
                continue
            # Skip pure defuse/dodge damage rows (xxxx61xx/62xx) from BasicAttack clutter since we have 极限闪反
            if st == "BasicAttack" and len(prefix8) == 8 and prefix8[4] == "6":
                continue
            type_counters[st] = type_counters.get(st, 0) + 1
            idx = type_counters[st]
            limits = {"BasicAttack": 7, "ChargeAttack": 3, "SelfSkill": 4, "Ultimate": 2, "ChainSkill": 2, "Execution": 2, "AssistantAttack": 2}
            if idx > limits.get(st, 2):
                continue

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

            cmd_info = hero_cmds.get(prefix8)
            action_name, short_name = clean_cmd_label(cmd_info["names"] if cmd_info else [], st, idx, prefix8)
            if action_name in seen_names:
                action_name = f"{action_name}·{idx}"
                short_name = f"{short_name}·{idx}"
            seen_names.add(action_name)

            # Determine unpacked combo-chain prerequisites
            if cmd_info:
                is_starter = bool(cmd_info["is_starter"])
                raw_pres = sorted(cmd_info["pres"])
                combo_source = "dt_command"
                input_key = friendly_input_key(st, cmd_info["keys"], cmd_info["triggers"])
            else:
                is_starter = True
                raw_pres = []
                combo_source = "heuristic"
                input_key = friendly_input_key(st, set(), set())

            # Ultimate, ChainSkill, Execution are always independent of normal combo chain
            if st in ("Ultimate", "ChainSkill", "Execution"):
                is_starter = True
                raw_pres = []

            # Pick matching skill icon
            icon_key = {
                "BasicAttack": "basic",
                "ChargeAttack": "basic",
                "SelfSkill": "skill",
                "Ultimate": "ultimate",
                "ChainSkill": "chain",
                "Execution": "ultimate",
                "AssistantAttack": "passive",
            }.get(st, "basic")
            act_icon = skill_icons.get(icon_key) or skill_icons.get("basic") or ""

            extra_reactor = 0.0
            if st == "Ultimate" and idx == 1:
                extra_reactor = float(ch["ultReactorRefund"])
            elif st == "BasicAttack" and cid == "1003" and prefix8 == "10031011":
                extra_reactor = float(ch["normalReactorRefund"])

            hero_actions.append({
                "id": f"{cid}_{prefix8}_{st}",
                "skillId": prefix8,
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
                "isComboStarter": is_starter,
                "requiredPrevSkillIds": [] if is_starter else raw_pres,
                "inputKey": input_key,
                "comboSource": combo_source,
                "iconUrl": act_icon,
                "sourceIds": [h["id"] for h in hits],
            })

        # Ensure every character has a Dodge Counter (极限闪反, +50 stamina) & Execution fallback
        has_exec = any(a["skillType"] == "Execution" for a in hero_actions)
        if not has_exec:
            hero_actions.append({
                "id": f"{cid}_exec_default",
                "skillId": f"{cid}_exec",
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
                "isComboStarter": True,
                "requiredPrevSkillIds": [],
                "inputKey": "处决",
                "comboSource": "heuristic",
                "iconUrl": skill_icons.get("ultimate") or "",
                "sourceIds": [],
            })

        hero_actions.append({
            "id": f"{cid}_perfect_dodge",
            "skillId": f"{cid}_dodge",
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
            "stunGain": 0,
            "requiresStunned": False,
            "isComboStarter": True,
            "requiredPrevSkillIds": [],
            "inputKey": "Shift",
            "comboSource": "heuristic",
            "iconUrl": skill_icons.get("basic") or "",
            "sourceIds": [],
        })

        # Normalize requiredPrevSkillIds to only reachable skillIds in hero_actions
        # (mapping xxxx6xxx dodge/defuse IDs to {cid}_dodge!)
        valid_sids = {a["skillId"] for a in hero_actions}
        for a in hero_actions:
            if not a["isComboStarter"] and a["requiredPrevSkillIds"]:
                mapped_pres: list[str] = []
                for psid in a["requiredPrevSkillIds"]:
                    if psid in valid_sids:
                        mapped_pres.append(psid)
                    elif len(psid) == 8 and psid.startswith(cid) and psid[4] == "6":
                        if f"{cid}_dodge" not in mapped_pres:
                            mapped_pres.append(f"{cid}_dodge")
                # Deduplicate preserving order
                a["requiredPrevSkillIds"] = list(dict.fromkeys(mapped_pres))
                # If none of the unpacked PreSkills map to any kept combat action, allow as starter
                if not a["requiredPrevSkillIds"]:
                    a["isComboStarter"] = True

        # Fallback heuristic combo gating for unmapped BasicAttack A2..A5 (if any hero had unmapped basic rows)
        basic_by_num: dict[int, str] = {}
        for a in hero_actions:
            m = re.match(r"^普攻 A(\d)$", a["name"])
            if m:
                basic_by_num[int(m.group(1))] = a["skillId"]
        for a in hero_actions:
            m = re.match(r"^普攻 A(\d)$", a["name"])
            if m and int(m.group(1)) >= 2 and a["isComboStarter"] and a["comboSource"] == "heuristic":
                prev_sid = basic_by_num.get(int(m.group(1)) - 1)
                if prev_sid:
                    a["isComboStarter"] = False
                    a["requiredPrevSkillIds"] = [prev_sid]

        actions.extend(hero_actions)

    apply_burning_team_actions(actions, dmg_raw, ae_map)
    apply_character_resource_actions(actions, dmg_raw, ae_map)
    mark_unavailable_combat_actions(actions)
    apply_verified_action_recheck(actions, dmg_raw, ae_map)
    apply_multi_stage_charges(actions, dmg_raw)
    apply_guna_practice(actions)
    apply_ultimate_clock_timing(actions, {
        path: gh_fetch_json(f"SPSkill/{path}.json") for path, _ in ULTIMATE_CLOCK_STATES.values()
    })
    attach_stun_hits(actions, dmg_raw)
    attach_buildup_hits(actions, dmg_raw)
    apply_runtime_action_timing(actions, dmg_raw, load_runtime_skill_paths(), gh_fetch_json)
    attach_direct_hit_resources(actions, dmg_raw)
    apply_detective_quick_charge(actions)
    return keep_current_combat_actions(actions)


def load_runtime_skill_paths() -> dict[str, str]:
    directory = "LogicRes/Configs/Data/PawnUniqueSkillDTs"
    tables = [entry["path"] for entry in gh_fetch_json(directory)
              if (match := re.fullmatch(r"DT_SkillData_Hero_.*_(\d+)\.json", entry["name"]))
              and int(match[1]) in CHAR_IDS]
    paths: dict[str, set[str]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for table, data in zip(tables, pool.map(gh_fetch_json, tables)):
            character_id = table.rsplit("_", 1)[1].removesuffix(".json")
            for skill_id, row in data[0]["Rows"].items():
                path = (row.get("SkillDataObj") or {}).get("ObjectPath", "")
                if path.startswith("SilverPalace/Content/SPSkill/"):
                    runtime_path = path.split("/Content/", 1)[1].rsplit(".", 1)[0] + ".json"
                    paths.setdefault(f"{character_id}:{skill_id}", set()).add(runtime_path)
    return {key: next(iter(choices)) for key, choices in paths.items() if len(choices) == 1}


def runtime_frame(props: dict, boundary: str) -> int:
    return props.get(boundary + "Frame", round(props.get(boundary + "Time", 0) * 60))


def runtime_state_records(runtime: list[dict], state_key: str) -> list[dict]:
    skill = next((entry["Properties"] for entry in runtime if entry["Type"] == "SPSkillUniData"), {})
    state = next((entry["Value"] for entry in skill.get("TaskConfigData", [])
                  if entry["Key"].split("::")[-1] == state_key), {})
    by_name = {entry["Name"]: entry for entry in runtime}
    records = [by_name.get(ref["ObjectName"].rsplit(":", 1)[-1].rstrip("'")) for ref in state.get("ConfigList", [])]
    return records if all(record is not None for record in records) else []


def get_runtime_coaxial_windows(runtime: list[dict], source_ids: set[str]) -> list[list[int]]:
    skill = next((entry for entry in runtime if entry["Type"] == "SPSkillUniData"), None)
    if not skill:
        return []
    by_name = {entry["Name"]: entry for entry in runtime}
    matches = []
    for state in skill["Properties"].get("TaskConfigData", []):
        records = [by_name.get(ref["ObjectName"].rsplit(":", 1)[-1].rstrip("'"))
                   for ref in state["Value"].get("ConfigList", [])]
        if any(record is None for record in records):
            continue
        attacks = [record["Properties"] for record in records if record["Type"] == "ANConfigFieldAttack"]
        if not source_ids.issubset({str(attack.get("AttackEventInfo", {}).get("AttackInfoID")) for attack in attacks}):
            continue
        # The simulator settles direct damage and its gains on the action event. Until
        # they settle per hit, only use the part of a window after all authored hits,
        # conditional field effects, resource operations and foreground locks finish.
        effects = attacks + [record["Properties"] for record in records
                             if record["Type"] == "ANConfigConsumeDepot" or
                             (record["Type"] == "ANConfigAtomicState" and record["Properties"].get("bUnSwitchable"))]
        release = max(max(runtime_frame(props, "Start"), runtime_frame(props, "End")) for props in effects)
        windows = []
        for record in records:
            props = record["Properties"]
            if record["Type"] != "ANConfigSetCoaxialWindow" or not props.get("bTaskContinueEnable") or props.get("CoaxialWindowType"):
                continue
            start = math.ceil(max(release, runtime_frame(props, "Start")) / 6)
            end = math.ceil(runtime_frame(props, "End") / 6)
            if start < end:
                windows.append([start, end])
        matches.append(sorted(windows))
    return matches[0] if matches and all(windows == matches[0] for windows in matches) else []


def get_state_hit_frames(action: dict, records: list[dict], *, cinematic=False) -> list[int]:
    frames: dict[str, list[int]] = {}
    shared_exec_group = None
    for record in records:
        if record["Type"] not in {"ANConfigFieldAttack", "ANConfigWeaponAttack"}:
            continue
        props = record["Properties"]
        hit = props.get("AttackEventInfo", props)
        hit_id = str(hit.get("AttackInfoID", -1))
        if props.get("TaskEnableID") or hit_id == "-1":
            continue
        # A revolver's detection window closes before its second possible scan.
        # Longer repeating windows need a separate confirmed hit count.
        start, end = runtime_frame(props, "Start"), runtime_frame(props, "End")
        # Munin's ground execution retries the same group against the same
        # execution target. Its single credited hit uses the first valid check.
        if action["id"] == "1001_10015001_Execution" and hit_id == "1001500102" and hit.get("AttackGroup") == 2:
            shared_exec_group = start if shared_exec_group is None else min(start, shared_exec_group)
            continue
        interval_frames = hit.get("TraceInterval", 0) * 60
        can_repeat = hit.get("TickTraceMaxCount", 0) > 1 or (
            cinematic and hit.get("TraceFrequency", "").endswith("::Interval"))
        if can_repeat and (interval_frames <= 0 or interval_frames <= end - start) \
                and action["id"] != "1504_15042002_ChargeAttack":
            return []
        frames.setdefault(hit_id, []).append(max(0, start))
    if shared_exec_group is not None:
        frames["1001500102"] = [shared_exec_group]
    if Counter({key: len(values) for key, values in frames.items()}) != Counter(action["sourceIds"]):
        return []
    for group in frames.values():
        group.sort(reverse=True)
    return [frames[hit_id].pop() for hit_id in action["sourceIds"]]


def get_direct_hit_ticks(action: dict, runtime: list[dict]) -> list[int]:
    # These offsets already follow the selected branch through multiple states.
    if len(ticks := action.get("buildupHitTicks", [])) == len(action["sourceIds"]):
        return ticks
    skill = next((entry["Properties"] for entry in runtime if entry["Type"] == "SPSkillUniData"), {})
    shot_states = {"1004_10044001_SelfSkill": "State2", "1501_15014101_SelfSkill": "State2"}
    state_key = shot_states.get(action["id"], skill.get("DefaultEntryState", "State1").split("::")[-1])
    return [math.floor((frame + 3) / 6)
            for frame in get_state_hit_frames(action, runtime_state_records(runtime, state_key))]


# TimeDilation.7z / TimeDilationCurve_Execution.json. Keys use cubic interpolation
# across the slow-motion window. Keep the two tangents used by each segment.
EXECUTION_CLOCK_KEYS = (
    (0.0, 0.05000002, 0.0, 0.0), (0.1, 0.04999998, 0.0, 0.0),
    (0.9, 0.04999998, 0.019523729, 0.019523729), (1.0, 1.0, 0.0, 0.0),
)


def execution_clock_integral(progress: float, keys=EXECUTION_CLOCK_KEYS) -> float:
    elapsed = 0.0
    for (start, first, _, leave), (end, last, arrive, _) in zip(keys, keys[1:]):
        width = end - start
        u = min(1.0, max(0.0, (progress - start) / width))
        a = 2 * first - 2 * last + width * (leave + arrive)
        b = 3 * (last - first) - width * (2 * leave + arrive)
        elapsed += width * u * (first + u * (width * leave / 2 + u * (b / 3 + u * a / 4)))
    return elapsed


def get_cinematic_hit_ticks(action: dict, runtime: list[dict]) -> list[int]:
    if len(ticks := action.get("buildupHitTicks", [])) == len(action["sourceIds"]):
        return ticks
    if action["skillType"] == "Ultimate":
        clock = ULTIMATE_CLOCK_STATES.get(action["id"])
        if not clock or len(clock[1]) != 1:
            return []
        records = runtime_state_records(runtime, clock[1][0])
    else:
        records = runtime_state_records(runtime, "State2")
        if not any(entry["Type"] == "ANConfigExecuteProcess" for entry in records):
            return []

    frames = get_state_hit_frames(action, records, cinematic=True)
    if not frames:
        return []
    pauses = [entry["Properties"] for entry in records if entry["Type"] == "ANConfigTimeDilation_UltimateSpec"]
    if not pauses:
        return [math.floor((frame + 3) / 6) for frame in frames]
    if len(pauses) != 1:
        return []
    pause = pauses[0]
    start, end = runtime_frame(pause, "Start"), runtime_frame(pause, "End")
    if end <= start:
        return []
    curve = pause.get("DilationCurve", {}).get("ObjectPath", "").rsplit("/", 1)[-1]
    if curve == "TimeDilationCurve_Execution.0":
        elapsed_fraction = execution_clock_integral
    elif curve == "TimeDilationCurve_Ultimate.0":
        rate = ultimate_clock_curve_rate()
        elapsed_fraction = lambda progress: progress * rate
    else:
        return []

    ticks = []
    for frame in frames:
        overlap = max(0, min(frame, end) - start)
        battle_frame = frame - overlap + (end - start) * elapsed_fraction(overlap / (end - start))
        ticks.append(math.floor((battle_frame + 3) / 6))
    return ticks


def apply_runtime_action_timing(actions: list[dict], damage_rows: dict, paths: dict[str, str], load_runtime) -> None:
    # Lower release states restart their frame count when the player lets go.
    # The full-charge finishers run on the original State1 clock.
    lisa_focus_endings = {
        "1009_10092002_level2_ChargeAttack": ("1009200103", 26),
        "1009_10092002_level3_ChargeAttack": ("1009200104", 0),
        "1009_10092003_level2_ChargeAttack": ("1009200103", 15),
        "1009_10092003_level3_ChargeAttack": ("1009200104", 0),
    }
    candidates = []
    for action in actions:
        path = paths.get(f"{action['characterId']}:{action['skillId']}")
        if action["id"] in ULTIMATE_CLOCK_STATES:
            path = f'SPSkill/{ULTIMATE_CLOCK_STATES[action["id"]][0]}.json'
        if not action["sourceIds"] or action.get("combatUnavailableReason") or not (path or action.get("buildupHitTicks")):
            continue
        candidates.append((action, path))
    runtime_paths = sorted({path for _, path in candidates if path})
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        runtimes = dict(zip(runtime_paths, pool.map(load_runtime, runtime_paths)))
    for action, path in candidates:
        runtime = runtimes.get(path, [])
        if ending := lisa_focus_endings.get(action["id"]):
            hit_id, offset = ending
            windows = get_runtime_coaxial_windows(runtime, {hit_id})
            if windows:
                action.pop("locksForeground", None)
                action.pop("foregroundReleaseTicks", None)
                action["coaxialWindows"] = [[offset + start, offset + end] for start, end in windows]
        elif not (action.get("locksForeground") or action.get("chargeTicks") or "蓄力" in action["name"] or
                "foregroundReleaseTicks" in action or action["skillType"] in {"Ultimate", "Execution", "AssistantAttack"} or
                (action["skillType"] == "ChargeAttack" and action["inputKey"] == "长按 LMB")):
            windows = get_runtime_coaxial_windows(runtime, set(action["sourceIds"]))
            if windows:
                action["coaxialWindows"] = windows
        cinematic = action["skillType"] in {"Ultimate", "Execution"}
        ticks = get_cinematic_hit_ticks(action, runtime) if cinematic else get_direct_hit_ticks(action, runtime)
        if not ticks:
            continue
        scales = [(damage_rows.get(hit_id) or {}).get("Lev_DamageScales") for hit_id in action["sourceIds"]]
        total = action["scalesLv1To20"]
        if any(not values or len(values) != len(total) for values in scales):
            continue
        if any(abs(sum(levels) - base) > 0.00001 for levels, base in zip(zip(*scales), total)):
            continue
        if max(ticks) > action["durationTicks"] and not action.get("hitsContinueAfterAction"):
            if action["skillType"] != "Execution":
                continue
            action["durationTicks"] = max(ticks)
        if cinematic:
            action["hitTimingClock"] = "battle"
        if action["skillType"] == "Execution":
            action["hitTimingEstimated"] = True
        action["directHitTimings"] = [dict(tick=tick, scales=values) for tick, values in zip(ticks, scales)]


def attach_direct_hit_resources(actions: list[dict[str, Any]], damage_rows: dict) -> None:
    for action in actions:
        if not (timings := action.get("directHitTimings")):
            continue
        rows = [damage_rows[hit_id] for hit_id in action["sourceIds"]]
        fields = {
            "reactorGain": [row["LightBleed_EnergyAmount"] for row in rows],
            "ultGain": [row["HitPermanentLiquid"] for row in rows],
            "stunGain": [get_hit_stun(row) for row in rows],
        }
        if action["id"] == "1003_10031011_BasicAttack":
            # Guide v3.0 §6.3, first normal hit and SkillRecoverEnergy row 100301.
            fields["reactorGain"][0] += CHAR_META[1003]["normalReactorRefund"]
        for field, values in fields.items():
            # A cast refund can contribute to the reactor total. Other mismatches include
            # explicitly excluded export outliers, so keep the verified action total.
            hit_total = sum(values)
            matches = abs(hit_total - action[field]) <= 0.00051
            if matches or (field == "reactorGain" and hit_total < action[field]):
                for timing, value in zip(timings, values):
                    if value:
                        timing[field] = value


def attach_stun_hits(actions: list[dict[str, Any]], damage_rows: dict) -> None:
    for action in actions:
        hits = [get_hit_stun(damage_rows[hit_id]) for hit_id in action["sourceIds"] if hit_id in damage_rows]
        hits = [value for value in hits if value > 0]
        if len(hits) > 1 and sum(hits) == action["stunGain"]:
            action["stunHits"] = hits


def attach_buildup_hits(actions: list[dict[str, Any]], damage_rows: dict) -> None:
    for action in actions:
        rows = [damage_rows[hit_id] for hit_id in action["sourceIds"] if hit_id in damage_rows]
        if rows:
            hit_types = {row["AttackSkillType"].split("::")[-1] for row in rows}
            if len(hit_types) == 1:
                action["skillType"] = hit_types.pop()
            action["buildupHits"] = [
                [row["Purse_Rate"], (row["BloodDamageElement"] or [0])[0], (row["Lev_DamageScales"] or [0])[0]]
                for row in rows
            ]


def build_enemies(monsters: dict[str, Any]) -> list[dict[str, Any]]:
    # The v2.0 guide §2.6.2 documents the five armor resistances loaded in battle.
    default_res = {"燃烧": 0.10, "凝结": 0.10, "电激": 0.10, "重力": 0.10, "辐射": 0.10, "纯化": 0.0, "腐化": 0.0}
    return [
        {
            "id": "thought_exp_max",
            "parryReactorGain": 10,  # Typical enemy in the guide, §4.3.
            "name": "假想实验 · 满层标准目标（默认）",
            "category": "假想实验",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 70,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "stunRecoveryPerSec": 1334,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": dict(default_res),
            "envTeamAtkPct": 0.20,
            "note": "现行假想实验长期课题第10层 & 头脑风暴1~7层：Lv.75、950防（Lv.80角色零穿防承伤51.28%）、常驻全队攻击力+20%。",
        },
        {
            "id": "standard_boss_80",
            "parryReactorGain": 10,
            "name": "同级理论标尺 · Lv.80 常规首领",
            "category": "常规首领",
            "level": 80,
            "baseDef": 200,
            "def": 1000,
            "tenacity": 70,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "stunRecoveryPerSec": 1334,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": dict(default_res),
            "envTeamAtkPct": 0.0,
            "note": "同级 Lv.80 目标（基础200×5.0=1000防），零穿防承伤精确为 50.00%。",
        },
        {
            "id": "boss_rex_71001",
            "parryReactorGain": monsters["71001"]["ParrySuccessBleedValue"],
            "name": "雷可司·督察（轻敏型首领）",
            "category": "首领",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 20,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "stunRecoveryPerSec": 1334,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": {**default_res, "电激": 0.40},
            "envTeamAtkPct": 0.20,
            "note": "电激抗性 40%，其余 10%，轻敏型 20 韧性。",
        },
        {
            "id": "boss_lord_soulless_76001",
            "parryReactorGain": monsters["76001"]["ParrySuccessBleedValue"],
            "name": "无魂勋爵（重装型）",
            "category": "高阶精英/首领",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 70,
            "maxStun": 10000,
            "unstunnedDamageReduction": 0.25,  # 2026/12/06 guide §1.7
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "stunRecoveryPerSec": 1334,
            "resonanceThreshold": 2000,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": {k: 0.0 for k in default_res},
            "envTeamAtkPct": 0.20,
            "note": "高眩晕上限 10000、高谐振阈值 2000、特殊 0% 元素抗性。",
        },
        {
            "id": "boss_cinderella_9001",
            "executionStunReductionSec": 12,
            "executionKillReductionSec": 12,
            "parryReactorGain": monsters["9001"]["ParrySuccessBleedValue"],
            "name": "“灰姑娘”车厢中心（凝结弱点）",
            "category": "机制首领",
            "level": 75,
            "baseDef": 200,
            "def": 950,
            "tenacity": 70,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "stunRecoveryPerSec": 1334,
            "resonanceThreshold": 1500,
            "abnormalRes": 0.50,
            "critRes": 0.0,
            "resistances": {**default_res, "凝结": -0.20},
            "envTeamAtkPct": 0.20,
            "note": "车厢中心对凝结属性抗性 -20%（天然 1.20x 易伤）。",
        },
        {
            "id": "dummy_zero_def",
            "parryReactorGain": 0,
            "name": "无防御基准木桩（验算用）",
            "category": "基准木桩",
            "level": 80,
            "baseDef": 0,
            "def": 0,
            "tenacity": 20,
            "maxStun": 8000,
            "stunDurationSec": 5.0,
            "stunRecoverDelaySec": 20.0,
            "stunRecoveryPerSec": 1334,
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

    print("1/5 Syncing 15 playable characters and their extracted talent attributes...")
    talent_attributes = build_talent_attributes(
        gh_fetch_json("TableData/Binary/Client/p/talentattributecontenttable.json")
    )
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        characters = list(ex.map(parse_character, CHAR_IDS, (talent_attributes[cid] for cid in CHAR_IDS)))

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
    revelation_config = {
        str(row["ID"]): row for row in gh_fetch_json("TableData/Binary/Client/p/mainequipmenttable.json")
    }
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        suits = list(ex.map(parse_suit, range(1, 14)))
        revelations = list(ex.map(parse_revelation, rev_ids, (revelation_config.get(rid, {}) for rid in rev_ids)))
        gear_tables = list(ex.map(gh_fetch_json, [
            "TableData/Binary/Client/p/subequipmenttable.json",
            "TableData/Binary/Client/p/subequipmentattrgrouptable.json",
            "TableData/Binary/Client/p/subequipmentattrscaletable.json",
        ]))
        affix_tables = list(ex.map(gh_fetch_json, [
            "TableData/Binary/Client/p/mainequipmentenchanttable.json",
            "TableData/Binary/Client/c/mainequipmentenchanttable.json",
            "TableData/Binary/Client/c/zh.json",
        ]))
    gear = build_gear_data(*gear_tables, eq_index)
    revelation_affixes = build_revelation_affixes(*affix_tables)

    print("4/5 Building real actions from SilverPalaceAssets (DT_DamageInfo + DT_AttackEffect)...")
    actions = build_actions_from_assets(characters)

    print("5/5 Writing JSON snapshots...")
    monster_tables = gh_fetch_json("LogicRes/Configs/Data/AutoDT/DT_C_MonsterInherentAttrTable.json")
    enemies = build_enemies(monster_tables[0]["Rows"])
    meta = {
        "gameVersion": "v0.10.82.1",
        "guideRevision": "2026-12-06",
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
            "白银之城数据机制导论 (2026/12/06，击破增势与晕眩效率伤害加深深度实证修订版)",
        ],
    }

    for fname, payload in [
        ("characters.json", characters),
        ("motives.json", motives),
        ("suits.json", suits),
        ("gear.json", gear),
        ("revelations.json", revelations),
        ("revelation-affixes.json", revelation_affixes),
        ("actions.json", actions),
        ("enemies.json", enemies),
        ("meta.json", meta),
    ]:
        options = {"separators": (",", ":")} if fname == "gear.json" else {"indent": 2}
        contents = localize_legacy_icon_urls(json.dumps(payload, ensure_ascii=False, **options))
        (OUT_DIR / fname).write_text(contents + "\n", encoding="utf-8")

    print(f"Done in {time.time() - t0:.1f}s! Counts: {meta['counts']}")


if __name__ == "__main__":
    main()
