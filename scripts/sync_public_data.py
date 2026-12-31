#!/usr/bin/env python3
"""Refresh public combat and equipment data without replacing action timing references."""

import argparse
import json
from pathlib import Path
import subprocess
import sys

from sync_execution_damage import refresh_public_packets
from sync_game_icons import sync_icons
from sync_release_loadouts import OUTPUT, Release, read_json

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_BOSSES = {
    'boss_rex_71001': (71001, None, 'Rex/CDA_ElementState_Rex.json'),
    'boss_lord_soulless_76001': (76001, None, 'LordSoulless/CDA_ElementState_LordSoulless.json'),
    'boss_cinderella_9001': (9001, 9003, 'BossAshley/CDA_ElementState_AshleyBoss.json'),
    'boss_clam_treasury_74001': (74001, None, 'ClamTreasury/CDA_ElementState_ClamTreasury.json'),
}
STAGE_ROOMS = {'brainstorm_6_upper': 200601, 'boss_clam_treasury_74001': 200701}
RESONANCE_RES_FIELD = 'DEF_ElementDamage_Res'
ELEMENT_FIELDS = dict(zip('燃烧 凝结 电激 重力 辐射 纯化 腐化'.split(),
                          'Fire Ice Thunder Gravity Radiation Silver BlackIron'.split()))


def sync_enemies(assets):
    release = Release(assets, tables_only=True)
    monsters = release.index('c', 'monsterinherentattributetable')
    armor = release.index('c', 'armorattributetable')
    combat_stats = {row['AttributeID']: row for row in release.table('c', 'monsterfightattributetable')}
    rooms = release.index('p', 'abyssroomtable')
    scales = release.index('c', 'monsterattributescaletable')
    growth = {(row['AttributeGrowthID'], row['Level']): row for row in release.table('c', 'monsterattributegrowthtable')}

    def stun_phases(monster_id):
        monster = monsters[monster_id]
        return {
            'stunDurationSec': monster['StunTime'] / 1000,
            'weakDurationSec': monster['StaticWeakenDuration'] / 1000,
        }

    stage_panels = {}
    for enemy_id, room_id in STAGE_ROOMS.items():
        room = rooms[room_id]
        monster_id, = room['BossPreview']
        base = combat_stats[monster_id]
        level = room['MonsterLevelID']
        level_scale = growth[base['AttributeGrowthID'], level]
        room_scale = scales[room['AttributeID']]
        stage_panels[enemy_id] = {
            **stun_phases(monster_id),
            'level': level,
            'baseDef': base['DEF'],
            'def': round(base['DEF'] * level_scale['DEFGrowthRate'] * room_scale['DEF'] / 100_000_000),
            'maxHp': round(base['MAXHP'] * level_scale['MAXHPGrowthRate'] * room_scale['MAXHP'] / 100_000_000),
            'maxStun': round(base['MaxStun'] * room_scale['MaxStun'] / 10_000),
            'resonanceThreshold': round(base['DEF_AbnElem_Threshold'] * room_scale['DEF_AbnElem_Threshold'] / 10_000),
            'abnormalRes': base[RESONANCE_RES_FIELD] * room_scale[RESONANCE_RES_FIELD] / 100_000_000,
        }
    stage_panels['thought_exp_max'] = stage_panels['boss_clam_treasury_74001']
    stage_panels['thought_exp_max_neutral'] = stage_panels['boss_clam_treasury_74001']

    path = OUTPUT / 'enemies.json'
    enemies = read_json(path)
    for enemy in enemies:
        enemy_id = enemy['id']
        if enemy_id in stage_panels:
            enemy.update(stage_panels[enemy_id])
        if enemy_id not in PUBLIC_BOSSES:
            continue
        monster_id, armor_override, element_state = PUBLIC_BOSSES[enemy_id]
        monster = monsters[monster_id]
        resistances = armor[armor_override or monster['ArmorID']]
        if enemy_id not in stage_panels:
            base = combat_stats[monster_id]
            enemy['maxStun'] = base['MaxStun']
            enemy['abnormalRes'] = base[RESONANCE_RES_FIELD] / 10_000
            element_path = assets / 'LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData' / element_state
            levels = read_json(element_path)[0]['Properties']['ElementStateConfigList']
            enemy['resonanceThreshold'] = next(level['SPES_RequirementStateValue'] for level in levels if level['SPES_StateLevel'] == 5)
        enemy.update(
            parryReactorGain=monster['ParrySuccessBleedValue'],
            **stun_phases(monster_id),
            stunRecoverDelaySec=monster['StunRecoverTime'] / 1000,
            unstunnedDamageReduction=monster['DEF_UnStun_Dam_Sub_Rate'] / 10_000,
            executionStunReductionSec=monster['EnterStunRegainPursuitValue'] / 10_000,
            executionKillReductionSec=monster['DeadlyRegainPursuitValue'] / 10_000,
        )
        # Armor scalar values are in basis points. The carriage region stores fractional values.
        divisor = 1 if armor_override else 10_000
        enemy['resistances'] = {
            element: round(resistances[f'DEF_{field}_Res'] / divisor, 4)
            for element, field in ELEMENT_FIELDS.items()
        }
    path.write_text(json.dumps(enemies, ensure_ascii=False, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', nargs='?', type=Path, default=ROOT.parent / 'SilverPalaceAssets')
    parser.add_argument('--with-icons', action='store_true', help='Also regenerate WebP icons using FFmpeg.')
    args = parser.parse_args()
    assets = args.assets.resolve()
    scripts = ROOT / 'scripts'
    refresh_public_packets(assets)
    for script, options in [
        ('sync_release_loadouts.py', ['--skip-icons']),
        ('sync_release_new_characters.py', []),
        ('sync_release_action_resources.py', []),
    ]:
        subprocess.run([sys.executable, str(scripts / script), str(assets), *options], check=True)
    sync_enemies(assets)
    if args.with_icons:
        sync_icons(assets)


if __name__ == '__main__':
    main()
