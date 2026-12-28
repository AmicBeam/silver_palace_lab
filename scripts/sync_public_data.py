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
# In Brainstorm 7-1, Firtho’s level-one charged skill + ultimate fill ~34%
# of the radiation gauge (673 buildup). The asset's level-five value is 1000.
EFFECTIVE_RESONANCE_THRESHOLDS = {'boss_clam_treasury_74001': 2000}
RESONANCE_ROOMS = {'brainstorm_6_upper': 200601, 'boss_clam_treasury_74001': 200701}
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

    # The combat attribute holds basis points. Abyss rooms apply a second basis-point multiplier.
    resistance = {
        enemy_id: combat_stats[monster_id][RESONANCE_RES_FIELD] / 10_000
        for enemy_id, (monster_id, _, _) in PUBLIC_BOSSES.items()
    }
    for enemy_id, room_id in RESONANCE_ROOMS.items():
        room = rooms[room_id]
        monster_id, = room['BossPreview']
        resistance[enemy_id] = (
            combat_stats[monster_id][RESONANCE_RES_FIELD] * scales[room['AttributeID']][RESONANCE_RES_FIELD] / 100_000_000
        )
    resistance['thought_exp_max'] = resistance['boss_clam_treasury_74001']
    resistance['thought_exp_max_neutral'] = resistance['boss_clam_treasury_74001']

    path = OUTPUT / 'enemies.json'
    enemies = read_json(path)
    for enemy in enemies:
        enemy_id = enemy['id']
        if enemy_id in resistance:
            enemy['abnormalRes'] = resistance[enemy_id]
        if enemy_id not in PUBLIC_BOSSES:
            continue
        monster_id, armor_override, element_state = PUBLIC_BOSSES[enemy_id]
        monster = monsters[monster_id]
        resistances = armor[armor_override or monster['ArmorID']]
        element_path = assets / 'LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData' / element_state
        levels = read_json(element_path)[0]['Properties']['ElementStateConfigList']
        threshold = next(level['SPES_RequirementStateValue'] for level in levels if level['SPES_StateLevel'] == 5)
        enemy.update(
            parryReactorGain=monster['ParrySuccessBleedValue'],
            resonanceThreshold=EFFECTIVE_RESONANCE_THRESHOLDS.get(enemy['id'], threshold),
            stunDurationSec=monster.get('StaticWeakenDuration', monster['StunTime']) / 1000,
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
