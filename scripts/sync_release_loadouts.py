#!/usr/bin/env python3
"""Generate the laboratory's equipment and talent data from a SilverPalaceAssets checkout."""
import argparse
import json
import math
import re
from collections import defaultdict
from functools import cached_property
from pathlib import Path
from sync_game_icons import sync_icons, unpacked_icon_url

STAT_KEYS = {
    'MAXHP_Add': 'flatHp', 'ATK_Add': 'flatAtk', 'DEF_Add': 'flatDef',
    'MAXHP_Multi': 'hpPct', 'ATK_Multi': 'atkPct', 'DEF_Multi': 'defPct',
    'ATK_CriticalChance': 'critRate', 'ATK_CriticalDamage': 'critDmg',
    'ATK_Abn_CriticalChance': 'ampRate', 'ATK_Abn_CriticalDamage': 'ampMult',
    'ATK_BasicAttackDamage_Add_Rate': 'basicDmg', 'ATK_ChargedAttackDamage_Add_Rate': 'chargeDmg',
    'ATK_SelfSkillDamage_Add_Rate': 'skillDmg', 'ATK_UltimateDamage_Add_Rate': 'ultDmg',
    'ATK_ChainSkillDamage_Add_Rate': 'chainDmg', 'ATK_NonBreakDamage': 'stunDmgBonus',
    'ATK_Damage_Add_Rate': 'allDmg', 'Liquid_AbsorbRate': 'ultChargeEff',
    'ATK_Heal_Add_Rate': 'healBonus', 'DEF_Heal_Add_Rate': 'receivedHealBonus', 'ATK_Pursue_BreakDEF': 'breakBoost',
    'ATK_FinalDamage_Add_Rate': 'finalDmgPct', 'ATK_IgnoreTargetDefence': 'defIgnore',
    'ATK_AbnElemAccumEfficiency': 'resonanceEfficiency', 'ATK_ElementDamage_Spec': 'resonancePen',
    'ATK_ChargedAttack_Add_Rate': 'chargeDmg', 'ATK_CriticalDamage_Add': 'critDmg',
    'ATK_ChainSkill_Multi_Rate': 'chainMultiplier',
    'ATK_Damage_Extra_Rate': 'damageDeepening', 'ATK_FireDamage_Extra_Rate': 'elemDeepening_燃烧',
}
STAT_KEYS.update({
    f'ATK_{element}Damage_Add_Rate': f'elemDmg_{name}'
    for element, name in zip(('Fire', 'Ice', 'Thunder', 'Gravity', 'Radiation', 'Silver', 'BlackIron'),
                             ('燃烧', '凝结', '电激', '重力', '辐射', '纯化', '腐化'))
})
FIXED_KEYS = {'flatHp', 'flatAtk', 'flatDef', 'breakBoost'}
SKILLS = {1: 'basic', 2: 'skill', 3: 'ultimate', 4: 'chain'}
OUTPUT = Path(__file__).resolve().parents[1] / 'packages/engine/src/data'


def read_json(path):
    return json.loads(path.read_bytes())


def number(key, value):
    return round(value if key in FIXED_KEYS else value / 10_000, 8)


def stat(raw_key, value):
    key = STAT_KEYS[raw_key]
    return [key, number(key, value)]


def descriptor(text, params):
    return re.sub(r'\{(\d+)\}', lambda m: str(params[int(m[1])]) if int(m[1]) < len(params) else m[0], text)


class Release:
    def __init__(self, root, *, tables_only=False):
        self.root = root
        if tables_only:
            return
        self.locale = {
            row['ID']: row['TransInfo']
            for path in sorted((root / 'Localization/zh').glob('*.json'))
            for row in read_json(path) if 'TransInfo' in row
        }
        self.items = self.index('c', 'itemuitable')

    def table(self, domain, table):
        path = self.root / 'TableData/Binary/Client' / domain / f'{table}.json'
        return [{key.split('(')[0]: value for key, value in row.items()} for row in read_json(path)]

    def index(self, domain, table):
        return {row['ID']: row for row in self.table(domain, table)}

    def gold_banners(self):
        pools = self.table('c', 'gachatable')

        def classify(field, standard_type, limited_type):
            standard = {entry for pool in pools if pool['GachaTypeShare'] == standard_type for entry in pool.get(field, [])}
            limited = {entry for pool in pools if pool['GachaTypeShare'] == limited_type for entry in pool.get(field, [])}
            return {str(entry): 'standard' if entry in standard else 'limited' for entry in sorted(standard | limited)}

        characters = classify('SSRCharacters', 1, 3)
        motives = classify('DetailSSRItems', 2, 4)
        # Mirror Riddle and the six public-release Antique Coin exchanges cost no gold in the lab.
        motives.update(dict.fromkeys(('12051001', '12051003', '12052002', '12053002',
                                     '12054001', '12055003', '12056002'), 'excluded'))
        return characters, motives

    def limited_character_release_order(self, character_banners, previous_order):
        # Keep the established order through reruns and prepend the new releases from this sync.
        seen = set(previous_order)
        new_characters = []
        for pool in sorted(self.table('c', 'gachatable'), key=lambda pool: pool['ID'], reverse=True):
            if pool['GachaTypeShare'] != 3:
                continue
            for character_id in map(str, pool.get('SSRCharacters', [])):
                if character_banners.get(character_id) == 'limited' and character_id not in seen:
                    new_characters.append(character_id)
                    seen.add(character_id)
        return new_characters + previous_order

    def character_motives(self, roster, motives):
        supported = {motive['id'] for motive in motives}
        affinity = self.index('p', 'affinitymotive')

        def temporary_motives(domain):
            result = defaultdict(set)
            for row in self.table(domain, 'tmpmotivetable'):
                result[str(row['ID'] // 100_000)].add(str(row['MotiveID']))
            return result

        client, gameplay = temporary_motives('c'), temporary_motives('p')
        result = {}
        for character in roster:
            cid = character['id']
            motive = str(affinity.get(int(cid), {}).get('MotiveID', ''))
            if motive in supported:
                result[cid] = {'motiveId': motive, 'source': 'affinity'}
            elif len(client[cid]) == 1 and client[cid] == gameplay[cid] and client[cid] <= supported:
                result[cid] = {'motiveId': next(iter(client[cid])), 'source': 'trial'}
        return result

    def name(self, item_id):
        return self.locale[self.items[item_id]['Name']]

    def description(self, row, key, params):
        return descriptor(self.locale[row[key]], row.get(params, []))

    @cached_property
    def combat_affix_tables(self):
        return (self.index('c', 'affixtable'), self.index('c', 'affixatomtable'),
                {row['BuffID']: row for row in self.table('c', 'buffdata') if row['Buff_Level'] == 1})

    def combat_affixes(self, ids):
        affixes, atoms, buffs = self.combat_affix_tables
        result = {'static': {}, 'team': {}, 'events': []}
        for aid in ids:
            for atom_id in affixes[aid]['AffixAtoms']:
                atom = atoms[atom_id]
                trigger = re.sub(r'\s+', '', atom.get('Trigger', ''))
                condition = re.sub(r'\s+', '', atom.get('Condition', ''))
                behavior = re.sub(r'\s+', '', atom.get('Behavior', ''))
                event = self.combat_event(trigger, condition)
                if not event:
                    continue
                if event['event'] == 'battle':
                    for scope, attribute, raw in re.findall(r'(?:^|&)30002\[(@[15]),([\w_]+),(-?\d+)(?:,0?)?\](?=&|$)', behavior):
                        if attribute in STAT_KEYS:
                            key, value = stat(attribute, int(raw))
                            group = result['team' if scope == '@5' else 'static']
                            group[key] = group.get(key, 0) + value
                hit = re.fullmatch(r'31036\[0,([\w_]+),(-?\d+)\]', behavior)
                if hit and event['event'] == 'beforeHit' and hit[1] in STAT_KEYS:
                    key, value = stat(hit[1], int(hit[2]))
                    result['events'].append({'id': atom_id, **event, 'stats': {key: value}})
                    continue
                add = re.search(r'(?:^|&)30005\[(@[135]|15\[\]),(\d+),(\d+),0\](?=&|$)', behavior)
                if not add or int(add[2]) not in buffs or add[2] in ('766101', '101607'):
                    continue
                buff = buffs[int(add[2])]
                properties = {}
                for key, value in buff.items():
                    match = re.fullmatch(r'ChangeAttribute_(\d+)_Type', key)
                    if not match:
                        continue
                    raw = str(buff.get(f'ChangeAttribute_{match[1]}_Value', ''))
                    if not re.fullmatch(r'-?\d+', raw):
                        continue
                    if value == 'DEF_Damage_Sub_Rate' and add[1] == '@3':
                        properties['targetDamageTakenPct'] = -int(raw) / 10_000
                    elif value in STAT_KEYS and add[1] != '@3':
                        attribute, amount = stat(value, int(raw))
                        properties[attribute] = amount
                if not properties:
                    continue
                scope = {'@1': 'self', '@3': 'target', '@5': 'team', '15[]': 'allies'}[add[1]]
                duration = buff['BuffDuration']
                layers = max(1, buff['Source_Limit_Any'])
                count = min(layers, int(add[3]))
                if event['event'] == 'battle' and (duration < 0 or duration >= 99_999_000) and scope in ('self', 'team'):
                    group = result['static' if scope == 'self' else 'team']
                    for key, value in properties.items():
                        group[key] = group.get(key, 0) + value * count
                else:
                    result['events'].append({'id': int(add[2]), **event, 'scope': scope,
                                             'ticks': duration / 100 if duration >= 0 else None,
                                             'layers': layers, 'count': count, 'stats': properties})
        return result

    @staticmethod
    def combat_event(trigger, condition):
        category = {'Skill': 'SelfSkill', 'BaseAttack': 'BasicAttack', 'FocusAttack': 'ChargeAttack',
                    'Step': 'Dodge', 'Ultimate': 'Ultimate', 'ChainSkill': 'ChainSkill'}
        if condition == '1':
            if trigger in ('10000[]', '10000[0]'):
                return {'event': 'battle'}
            fixed = {'10007[@1]': 'parry', '10031[@1]': 'dodge', '10015[@1]': 'heal', '10051[@1]': 'shield',
                     '10024[@1,]': 'resonance', '10005[@1]': 'taken', '10012[@1]': 'kill', '10018[]': 'hit'}
            if trigger in fixed:
                return {'event': fixed[trigger]}
        cast = re.fullmatch(r'10011\[@1,(\w*)\]', trigger)
        if cast:
            if condition == '1' and cast[1].isdigit():
                return {'event': 'cast', 'skills': [cast[1]]}
            if condition == '1' and cast[1].startswith('SkillType_') and cast[1][10:] in category:
                return {'event': 'cast', 'types': [category[cast[1][10:]]]}
            types = re.findall(r'4\[SkillType\]=SkillType_(\w+)', condition)
            if not cast[1] and types and all(t in category for t in types) and re.fullmatch(r'\(?4\[SkillType\]=SkillType_\w+(?:\|4\[SkillType\]=SkillType_\w+)*\)?', condition):
                return {'event': 'cast', 'types': [category[t] for t in types]}
            skills = re.findall(r'4\[SkillID\]=(\d+)', condition)
            if not cast[1] and skills and re.fullmatch(r'\(?4\[SkillID\]=\d+(?:\|4\[SkillID\]=\d+)*\)?', condition):
                return {'event': 'cast', 'skills': skills}
        hit = re.fullmatch(r'(10001|10004|11001)\[@1,([^,]*),([^,]*),([^,]*),([^,]*),\]', trigger)
        identifiers = re.fullmatch(r'\(?4\[(DamageID|SkillID)\]={1,2}\d+(?:\|4\[\1\]={1,2}\d+)*\)?(?:&4\[AttackedCount\]<1)?', condition)
        if hit and not hit[2] and hit[3] in ('', 'Normal') and (condition == '1' or condition == '20001[@3,HP]/20001[@3,MAXHP]<0.5' or identifiers):
            result = {'event': 'beforeHit' if hit[1] == '11001' else 'hit'}
            if hit[3]:
                result['normal'] = True
            if hit[4]:
                result['skills'] = [hit[4]]
            if hit[5]:
                result['types'] = [category.get(hit[5].removeprefix('SkillType_'), hit[5])]
            if condition == '20001[@3,HP]/20001[@3,MAXHP]<0.5':
                result['targetBelow'] = .5
            if identifiers:
                ids = re.findall(r'4\[\w+\]={1,2}(\d+)', condition)
                if identifiers[1] == 'DamageID':
                    result['damageIds'] = [int(i) for i in ids]
                elif not hit[4]:
                    result['skills'] = ids
            return result
        resonance = re.fullmatch(r'10024\[@1,(\w+)\]', trigger)
        if resonance and condition == '1':
            elements = dict(zip(('Fire', 'Ice', 'Thunder', 'Gravity', 'Radiation', 'Silver', 'BlackIron'),
                                ('燃烧', '凝结', '电激', '重力', '辐射', '纯化', '腐化')))
            if resonance[1] in elements:
                return {'event': 'resonance', 'element': elements[resonance[1]]}
        if trigger == '10054[]' and condition == '20005[100]&4[OldValue]>4[NewValue]':
            return {'event': 'stamina'}

    def factor_table(self, table, family, level, value):
        groups = defaultdict(dict)
        for row in self.table('p', table):
            groups[row[family]][row[level]] = row[value] / 10_000
        return groups

    def equipment(self):
        refine = self.factor_table('mainequipmentrefinetable', 'RefineID', 'SubAttributeLevel', 'SubAttributeScale')
        subscales = {
            (row['ScaleID'], row['Rare'], row['EquipmentLevel']): row['AttributeScale'] / 10_000
            for row in self.table('p', 'subequipmentattrscaletable')
        }
        groups = self.index('p', 'subequipmentattrgrouptable')
        client_revelations = self.index('c', 'mainequipmenttable')
        active_families = defaultdict(set)
        gear = []
        for row in self.table('p', 'subequipmenttable'):
            rid = row['ID']
            level, rarity = row['EquipmentLevel'], self.items[rid]['Rare']
            group = groups[row['AttributeGroupID']]
            main = [
                stat(group[f'MainAttributeType{i}'], group[f'MainAttributeValue{i}'] * subscales[scale, rarity, level])
                for i, scale in enumerate(group['MainAttributeScaleID'], 1)
            ]
            sub = self.refined_attributes(group, refine)
            gear.append([str(rid), self.name(rid), row['Slot'], str(row['SuitID']), level, rarity, main, sub])

        revelations = []
        for row in self.table('p', 'mainequipmenttable'):
            rid, level = row['ID'], row['EquipmentLevel']
            if level != 1:
                continue
            item = self.items[rid]
            rarity = item['Rare']
            name = self.name(rid)
            book_id = str(rid)
            family_id = f'{book_id[:2]}5{book_id[3:]}'
            main = stat(row['MainAttributeType1'], row['MainAttributeValue1'])
            sub = self.refined_attributes(row, refine)
            if len(sub) != 1:
                continue
            active_families[family_id].add(rarity)
            icon_url = unpacked_icon_url(item['Icon'])
            text = self.description(client_revelations[rid], 'AffixDesc', 'AffixDescParams')
            affix_attribute = stat(row['AffixAttributeType'], row['AffixAttributeValue']) if 'AffixAttributeType' in row else None
            revelations.append([book_id, family_id, name, icon_url, rarity,
                                row['AffixID'], main, sub, text, row.get('EnchantPools', []), level, affix_attribute])
        assert all(rarities == {1, 2, 3, 4, 5} for rarities in active_families.values())
        assert len({row[0] for row in revelations}) == len(revelations)

        enchant_scales = defaultdict(dict)
        for row in self.table('p', 'mainequipmentenchantlvtable'):
            enchant_scales[row['UpgradeID']][row['Level']] = row['Factor']
        enchantments = {}
        by_id = {}
        for row in self.table('p', 'mainequipmentenchanttable'):
            factors = [factor for _, factor in sorted(enchant_scales[row['UpgradeID']].items())]
            if 'AttributeType' in row:
                key, _ = stat(row['AttributeType'][0], row['AttributeValue'][0])
                amounts = [number(key, row['AttributeValue'][0] * factor // 10_000) for factor in factors]
                enchantments[key] = amounts
            else:
                skills = [SKILLS[skill] for skill in row['SkillType']]
                key = f'{skills[0]}Level' if len(skills) == 1 else 'allSkillLevels'
                assert len(set(row['SkillLevel'])) == 1
                enchantments[key] = [row['SkillLevel'][0] * factor // 10_000 for factor in factors]
            by_id[row['ID']] = key
        pools = defaultdict(list)
        for row in self.table('p', 'mainequipmentenchantpooltable'):
            pools[row['PoolID']].append([by_id[row['EnchantID']], row['Weight'], row['Effective']])

        protection = next(int(row['Value']) for row in self.table('p', 'equipmentconstconfig')
                          if row['Key'] == 'MainEquipmentEnchantSubsistenceAllowance')
        return {'gear': gear, 'revelations': revelations, 'enchantments': enchantments,
                'enchantmentPools': pools, 'enchantmentProtection': protection}

    @staticmethod
    def refined_attributes(row, tables):
        values = []
        for i, refine_id in enumerate(row.get('SubAttributeRefineID', []), 1):
            key = STAT_KEYS[row[f'SubAttributeType{i}']]
            base = row[f'SubAttributeBaseValue{i}']
            values.append([key, [number(key, base * factor) for _, factor in sorted(tables[refine_id].items())]])
        return values

    def motives(self):
        side_scale = self.factor_table('motiverefinetemplatetable', 'TemplateID', 'RefineLevel', 'SubAttributeScale')
        client_effects = self.index('c', 'motiveeffecttable')
        effects = defaultdict(list)
        for row in self.table('p', 'motiveeffecttable'):
            client = client_effects[row['ID']]
            effects[row['MotiveID']].append({
                'level': row['RefineLv'], 'name': self.locale[client['Name']],
                'desc': self.description(client, 'Desc', 'DescParams'),
                'params': [float(value.rstrip('%')) for value in client.get('DescParams', [])],
                'affixIds': row['AffixID'], 'passiveBonuses': {}, 'combatAffixes': self.combat_affixes(row['AffixID']),
            })
        growth = defaultdict(dict)
        for row in self.table('p', 'motiveleveltemplatetable'):
            growth[row['Level']][row['BreakLevel']] = [row['Scale_MAXHP'] / 10000, row['Scale_ATK'] / 10000]
        professions = ('英雄', '护卫', '凶手', '亡者', '救星', '证人')
        images = (5, 1, 4, 3, 2, 6)
        motives = []
        for row in self.table('p', 'motivetable'):
            rid = row['ID']
            identity = row['Identity'] - 1
            sub = []
            for attribute, value in zip(row['SubAttributeType'], row['SubAttributeValue']):
                key = STAT_KEYS[attribute]
                levels = [number(key, value * scale) for _, scale in sorted(side_scale[row['RefineTemplateID']].items())]
                sub.append([key, levels])
            motives.append({
                'id': str(rid), 'name': self.name(rid), 'rarity': row['Rare'],
                'profession': professions[identity], 'motiveType': row['MotiveType'],
                'iconUrl': unpacked_icon_url(self.items[rid]['Icon']),
                'professionIconUrl': f'/game-icons/Icon/Character/CharacterType/icon_character_charactertype_{images[identity]:02d}.webp',
                'substatKey': sub[0][0], 'substatLabel': '', 'substatLevels': sub,
                'rawBase': {'hp': row['MAXHP'], 'atk': row['ATK']},
                'statsLv80': {'hp': row['MAXHP'] * growth[80][7][0], 'atk': row['ATK'] * growth[80][7][1]},
                'refinements': sorted(effects[rid], key=lambda effect: effect['level']),
            })
        motives.sort(key=lambda motive: (-motive['rarity'], motive['profession'], motive['id']))
        return {'items': motives, 'growth': growth}

    def suits(self):
        static_bonuses = {2: ('ampMult', 0), 6: ('breakBoost', 0), 15: ('ultChargeEff', 0)}
        thresholds = {1: ('critRate', 1, False), 2: ('ampRate', 1, True),
                      4: ('ultChargeEff', 0, True), 6: ('breakBoost', 1, True),
                      11: ('ultChargeEff', 0, True), 12: ('ultChargeEff', 0, True)}
        labels = {'critRate': '暴击率', 'ampRate': '谐振暴击', 'breakBoost': '击破增势', 'ultChargeEff': '绝技准备效率'}
        suits = []
        for row in self.table('c', 'equipmentsuittable'):
            rid = row['ID']
            values = [float(v) for v in row['DescParams'][0].split('$')]
            threshold = None
            if rid in thresholds:
                key, idx, inclusive = thresholds[rid]
                unit = '点' if key in FIXED_KEYS else '%'
                op = '≥' if inclusive else '>'
                threshold = {'stat': key, 'minValue': values[idx] if key in FIXED_KEYS else values[idx] / 100,
                             'inclusive': inclusive, 'desc': f'{labels[key]} {op} {values[idx]:g}{unit}'}
            bonus = {}
            if rid in static_bonuses:
                key, idx = static_bonuses[rid]
                bonus[key] = values[idx] if key in FIXED_KEYS else values[idx] / 100
            icon = self.items[71201001 + rid * 10]['Icon']
            suits.append({
                'id': str(rid), 'name': self.locale[row['Name']],
                'effectText': descriptor(self.locale[row['Desc'][0]], [f'{v:g}' for v in values]),
                'iconUrl': unpacked_icon_url(icon), 'params': values,
                'fourPieceBonuses': bonus, 'threshold': threshold,
            })
        return suits

    def roster(self):
        chars = self.index('c', 'characterclienttable')
        growth = self.index('p', 'developattributetable')
        fixed = self.index('c', 'fixedattributetable')
        positions = self.index('c', 'characterbattlepositiontable')
        talent_ids = {row['CharacterID'] for row in self.table('p', 'talenttemplatetable')}
        moves = self.index('c', 'constellationtable')
        public_moves = self.index('p', 'constellationtable')
        skills = self.index('c', 'skillgrowthuitable')
        old = {int(row['id']): row for row in read_json(OUTPUT / 'characters.json')}
        elements_by_id = {
            row['Element_Type']: old[row['ID']]['element']
            for row in self.table('p', 'charactertable') if row['ID'] in old
        }
        elements_by_id[7] = '腐化'
        professions = ('英雄', '护卫', '凶手', '亡者', '救星', '证人')
        characters = []
        for row in self.table('p', 'charactertable'):
            cid = row['ID']
            if cid not in talent_ids:
                continue
            client = chars[cid]
            attr = growth[row['Develop_Attribute_Id']]
            role_tags = [self.locale[positions[index]['Name']] for index in client['BattlePosition']]
            name = self.locale[client['Name']]
            if name.startswith('<TextMask'):
                name = old[cid]['name']
            constellations = []
            for level in range(1, 7):
                effect = moves[cid * 100 + level]
                constellations.append({'level': level, 'name': self.locale[effect['Name']],
                                       'desc': self.description(effect, 'EffectDescription', 'EffectDescriptionParams'),
                                       'combatAffixes': self.combat_affixes(public_moves[effect['ID']]['AffixID'])})
            characters.append({
                'id': str(cid), 'name': name, 'title': self.locale[client['Title']], 'roleTags': role_tags,
                'rarity': row['Rare_Type'], 'element': elements_by_id[row['Element_Type']],
                'profession': professions[row['Identity_Type'] - 1],
                'rawBase': {'hp': attr['MAXHP'], 'atk': attr['ATK'], 'def': attr['DEF']},
                'baseCombatStats': {
                    'critRate': attr['ATK_CriticalChance'] / 10_000, 'critDmg': attr['ATK_CriticalDamage'] / 10_000,
                    'ampRate': attr['ATK_Abn_CriticalChance'] / 10_000, 'ampMult': attr['ATK_Abn_CriticalDamage'] / 10_000,
                    'ultChargeEff': attr['Liquid_AbsorbRate'] / 10_000, 'breakBoost': attr['ATK_Pursue_BreakDEF'],
                },
                'ultMax': fixed[row['Fixed_Attribute_Id']]['PERMANENT_LIQUID_MAX'],
                'constellations': constellations,
                'skills': [{
                    'category': category, 'name': self.locale[skills[cid * 10 + index]['Name']],
                    'description': re.sub(r'<[^>]*>', '', self.description(skills[cid * 10 + index], 'Intro', 'IntroValues')),
                } for index, category in enumerate(('普攻', '技能', '绝技', '奇袭技'), 1)],

                **self.runtime_inventory(client['NameIcon']),

            })
        return characters

    def runtime_inventory(self, code):
        assets = self.root / 'LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData' / code
        skills = assets / f'CDA_Skill_{code}.json'
        if not skills.is_file():
            return {}
        component = read_json(skills)[0]['Properties']
        return {
            'defaultSkillCount': len(component.get('DefaultSkills', [])),
            'runtimeExports': len(list((self.root / 'SPSkill' / code).glob('*_Runtime.json'))),
        }

    def catalysts(self):
        tags = self.index('c', 'gemtag')
        elements = ('通用', '燃烧', '凝结', '电激', '重力', '辐射', '纯化', '通用')
        catalyst_rows = self.table('p', 'gemtable')
        notes = {
            **dict.fromkeys((21501021, 21501023, 21501025, 21501026, 21501027), '生命值结算包含催化剂引起的变动'),
            **dict.fromkeys((21501028, 21501029, 21501030), '结算星屑满层引爆及设定时刻的前台受击引爆'),
        }
        return [{
            'id': str(row['ID']), 'name': self.locale[row['GemName']], 'element': elements[row['GemType'] - 1],
            'iconUrl': unpacked_icon_url(self.items[row['ID']]['Icon']),
            'desc': self.description(row, 'GemDesc', 'GemDescParams'),
            'tags': [self.locale[name] for tag in row.get('GemTag', []) if tag in tags
                     for name in [tags[tag].get('Name')] if name in self.locale],
            'affixIds': row.get('GemAffixID', []),
            **({'simulationNote': notes[row['ID']]} if row['ID'] in notes else {}),
            'durationSec': 0, 'effects': {},
        } for row in catalyst_rows]

    def combat_review(self, previous):
        before = {row['ID']: row for row in previous.table('c', 'damageinfo')}
        current = defaultdict(list)
        for row in self.table('c', 'damageinfo'):
            if row.get('LegacyDamageID'):
                current[str(row['LegacyDamageID'])].append(row)
        measured_fields = (
            'Lev_DamageScales', 'Lev_DamageAdds', 'BloodDamageElement', 'Stun_Hit',
            'Stun_Ailments', 'HitPermanentLiquid', 'LightBleed_EnergyAmount', 'SourceAttribute',
            'DamageCalType', 'ValidHitTime',
        )
        damage_keys = ('DamageCalType', 'SourceAttribute', 'AttackSkillType', 'DamageSubType', 'Lev_DamageAdds')
        review = {}
        overlays = {}
        for action in read_json(OUTPUT / 'actions.json'):
            sources = action.get('sourceIds', [])
            rows = [current.get(source, []) for source in sources]
            unambiguous = [row[0] for row in rows if len(row) == 1 and row[0]['ID'] in before]
            changed = sorted({
                field for row in unambiguous for field in measured_fields
                if not self.same_value(row.get(field), before[row['ID']].get(field))
            })
            if changed:
                review[action['id']] = {'sourceIds': sources, 'currentIds': [row['ID'] for row in unambiguous],
                                        'fields': changed}
            if (not changed or len(unambiguous) != len(sources) or len(sources) != action['hitCount']
                or action.get('chargeStages') or action.get('combatUnavailableReason') or action['skillType'] == 'Execution'):
                continue
            old_rows = [before[row['ID']] for row in unambiguous]
            if any(old.get(key) != new.get(key) for old, new in zip(old_rows, unambiguous) for key in damage_keys):
                continue
            old_curves = [self.curve(row.get('Lev_DamageScales')) for row in old_rows]
            new_curves = [self.curve(row.get('Lev_DamageScales')) for row in unambiguous]
            if any(any(old) and not any(new) for old, new in zip(old_curves, new_curves)):
                continue
            overlay = self.combat_data_overlay(action, old_curves, new_curves, old_rows, unambiguous)
            if overlay:
                overlays[action['id']] = overlay
                review[action['id']]['applied'] = [key for key in overlay if key != 'hits']
        monsters = self.index('c', 'monsterinfotable')
        old_monsters = previous.index('c', 'monsterinfotable')
        newcomers = [{'id': mid, 'name': self.locale[monsters[mid]['Name']]}
                     for mid in sorted(monsters.keys() - old_monsters.keys())]
        return review, overlays, newcomers

    @staticmethod
    def combat_data_overlay(action, old_curves, new_curves, old_rows, new_rows):
        overlay = {}
        timings = action.get('directHitTimings') or []
        entries = [{} for _ in timings]
        existing = action['scalesLv1To20']
        if (old_curves != new_curves
            and all(len(curve) == len(existing) and any(curve) for curve in [*old_curves, *new_curves])
            and all(math.isclose(value, sum(parts), abs_tol=0.00002)
                    for value, parts in zip(existing, zip(*old_curves)))
            and (not timings or (len(timings) == len(old_curves)
                                 and all(t['scales'] == curve for t, curve in zip(timings, old_curves))))):
            overlay['scalesLv1To20'] = [round(sum(parts), 5) for parts in zip(*new_curves)]
            for entry, curve in zip(entries, new_curves):
                entry['scales'] = curve

        resources = {
            'reactorGain': ('LightBleed_EnergyAmount',), 'ultGain': ('HitPermanentLiquid',),
            'stunGain': ('Stun_Hit', 'Stun_Ailments'), 'resonanceGain': ('BloodDamageElement',),
        }
        for key, columns in resources.items():
            before = [sum(Release.first_number(row.get(column)) for column in columns) for row in old_rows]
            after = [sum(Release.first_number(row.get(column)) for column in columns) for row in new_rows]
            if (not math.isclose(sum(before), action.get(key, 0), abs_tol=0.005)
                or all(math.isclose(a, b, abs_tol=0.0005) for a, b in zip(before, after))):
                continue
            if any(key in entry for entry in timings):
                if len(timings) != len(before) or any(not math.isclose(t.get(key, 0), value, abs_tol=0.005)
                                                       for t, value in zip(timings, before)):
                    continue
                for entry, value in zip(entries, after):
                    entry[key] = round(value, 7)
            if key == 'resonanceGain' and action.get('buildupHits'):
                hits = action['buildupHits']
                if len(hits) != len(before) or any(not math.isclose(t[1], value, abs_tol=0.05)
                                                   for t, value in zip(hits, before)):
                    continue
                overlay['buildupHits'] = [[hit[0], round(val, 7), *hit[2:]] for hit, val in zip(hits, after)]
            overlay[key] = round(sum(after), 7)
        if any(entries):
            overlay['hits'] = entries
        return overlay

    @staticmethod
    def first_number(raw):
        return (Release.curve(raw) or [0])[0]

    @staticmethod
    def same_value(left, right):
        if isinstance(left, (int, float)) and isinstance(right, (int, float)):
            return math.isclose(left, right, abs_tol=1e-7)
        return left == right

    @staticmethod
    def curve(value):
        if isinstance(value, str):
            return [float(number) for number in value.strip('()').split(',') if number]
        if isinstance(value, (int, float)):
            return [value]
        return value or []

    def skill_reactor_affixes(self, affix_ids, affixes, atoms):
        for affix_id in affix_ids:
            for atom_id in affixes[affix_id]['AffixAtoms']:
                atom = atoms[atom_id]
                trigger, condition, behavior = (re.sub(r'\s+', '', atom.get(key, ''))
                                                for key in ('Trigger', 'Condition', 'Behavior'))
                amount = re.fullmatch(r'30009\[(?:@1,)?(\d+(?:\.\d+)?)\]', behavior)
                if not amount:
                    continue
                event = self.combat_event(trigger, condition)
                if event and event['event'] in ('cast', 'hit'):
                    yield {'id': atom_id, 'amount': float(amount[1]), **event}
                    continue
                depot = re.fullmatch(r'10043\[@1,,(\d+)\]', trigger)
                if depot and condition == f'20011[@1,-1,{depot[1]}]=1':
                    yield {'id': atom_id, 'amount': float(amount[1]), 'event': 'depotFull', 'depotId': int(depot[1])}
                    continue
                raise ValueError(f'Unmapped skill reactor affix {atom_id}: {trigger} {condition}')

    def talents(self):
        nodes = self.table('p', 'talentnodetable')
        growth = self.index('p', 'skillgrowthtable')
        client = self.index('c', 'skillgrowthuitable')
        affixes = self.index('c', 'affixtable')
        atoms = self.index('c', 'affixatomtable')
        passives = {}
        skill_reactor_affixes = defaultdict(dict)
        skill_groups = defaultdict(list)
        attributes = defaultdict(list)
        costs = defaultdict(list)
        unlocks = {}
        for row in self.table('p', 'talentattributecontenttable'):
            attributes[row['CharacterID']].append([
                row['NodeID'], *stat(row['AttributeType'], row['AttributeValue']),
                row.get('MoneyCount', 0), list(zip(row.get('ItemIDList', []), row.get('ItemCountList', []))),
            ])
        for row in self.table('p', 'talentskillcontenttable'):
            skill = growth[row['SkillID']]
            cid, node_id = row['CharacterID'], row['NodeID']
            costs[cid].append([
                node_id, row['Level'], row.get('BreakLevel', 0), row.get('MoneyCount', 0),
                list(zip(row.get('ItemIDList', []), row.get('ItemCountList', []))),
            ])
            if row['Level'] == 1:
                entry = client[row['SkillID']]
                description = re.sub(r'<[^>]*>', '', self.description(entry, 'Intro', 'IntroValues'))
                skill_data = {'name': self.locale[entry['Name']], 'description': description}
                if node_id <= 4:
                    skill_groups[cid].append({'nodeId': node_id, **skill_data})
                    for rule in self.skill_reactor_affixes(skill.get('AffixIDs', []), affixes, atoms):
                        skill_reactor_affixes[cid][rule['id']] = rule
                else:
                    affix_ids = skill.get('AffixIDs', [])
                    passives[cid] = {
                        **skill_data, 'affixIds': affix_ids, 'params': entry.get('IntroValues', []),
                        **self.passive_shared_rules(cid, affix_ids, affixes, atoms, description),
                    }
            if node_id <= 4:
                skill_level = row['Level'] + skill['InitLevel']
                assert unlocks.get(skill_level, row['BreakLevel']) == row['BreakLevel']
                unlocks[skill_level] = row['BreakLevel']
        stage_min_levels = {}
        character_growth = defaultdict(dict)
        for row in self.table('p', 'leveluptemplatetable'):
            stage, level = row['BreakLevel'], row['Level']
            stage_min_levels[stage] = min(level, stage_min_levels.get(stage, level))
            character_growth[level][stage] = [row[f'Scale_{stat}'] / 10_000 for stat in ('MAXHP', 'ATK', 'DEF')]
        material_ids = {mid for rows in (*attributes.values(), *costs.values()) for row in rows for mid, _ in row[-1]}
        # Firtho A1 previously stored a fixed refund together with the raw hit energy.
        damage = self.table('c', 'damageinfo')
        firtho_hit = next(row for row in damage if row.get('LegacyDamageID') == 10031004)
        damage_ids = defaultdict(list)
        for row in damage:
            if row.get('LegacyDamageID'):
                damage_ids[row['LegacyDamageID']].append(row['ID'])
        return {
            'normalHitBaseReactor': {'1003_10031011_BasicAttack': firtho_hit['LightBleed_EnergyAmount']},
            'materials': {mid: self.name(mid) for mid in sorted(material_ids) if mid in self.items},
            'stageMinLevels': [stage_min_levels[stage] for stage in sorted(stage_min_levels)],
            'characterGrowth': character_growth,
            'hitDamageIds': {old: ids[0] for old, ids in damage_ids.items() if len(ids) == 1},
            'passives': passives,
            'skillReactorAffixes': {cid: list(rules.values()) for cid, rules in skill_reactor_affixes.items()},
            'skillGroups': {cid: sorted(rows, key=lambda row: row['nodeId']) for cid, rows in skill_groups.items()},
            'nodes': [[row['NodeID'], row['UnlockLevel'], row.get('ParentIDList', [])] for row in nodes],
            'skillBreaks': [0, *(unlocks[level] for level in sorted(unlocks))],
            'characterBreaks': self.table('p', 'breaklimittable'),
            'attributes': attributes,
            'costs': costs,
        }


    def passive_shared_rules(self, cid, affix_ids, affixes, atoms, description):
        result = {}
        for affix_id in affix_ids:
            behaviors = [atoms[aid].get('Behavior', '') for aid in affixes[affix_id]['AffixAtoms']]
            for behavior in behaviors:
                charge = re.search(r'30002\[@5,Liquid_AbsorbRate,(\d+)\]', behavior)
                if charge:
                    result['teamUltChargeEff'] = int(charge[1]) / 10_000
                rate = re.search(r'30002\[@1,ATK_AbnElemAccumEfficiency,(\d+)\]', behavior)
                if rate:
                    result['resonanceEfficiency'] = int(rate[1]) / 10_000
                boost = re.search(r'30002\[@1,ATK_Pursue_BreakDEF,(\d+)', behavior)
                if boost:
                    result['breakBoost'] = int(boost[1])
                pen = re.search(r'30002\[@1,ATK_ElementDamage_Spec,(\d+)', behavior)
                if pen:
                    result['resonancePen'] = int(pen[1]) / 10_000
        if cid == 1004:
            result['resonanceEfficiency'] = float(re.search(r'谐振效率提升([0-9.]+)%', description)[1]) / 100
        if 4014 in affix_ids:
            match = re.search(r'额外获得([0-9.]+)点反应釜能量，冷却时间为([0-9.]+)秒', description)
            result['basicReactor'] = [float(match[1]), round(float(match[2]) * 10)]
        if 4011 in affix_ids:
            match = re.search(r'进入晕眩状态时，获得([0-9.]+)点反应釜能量，冷却时间为([0-9.]+)秒', description)
            result['stunReactor'] = [float(match[1]), round(float(match[2]) * 10)]
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', type=Path)
    parser.add_argument('--previous-assets', type=Path, help='Optional baseline for combat table comparison.')
    parser.add_argument('--combat-review', type=Path, help='Write per-action change fields to this file.')
    args = parser.parse_args()
    release = Release(args.assets)
    release_motives = release.motives()
    roster = release.roster()
    character_banners, motive_banners = release.gold_banners()
    order_path = OUTPUT / 'limitedCharacterReleaseOrder.json'
    previous_limited_order = read_json(order_path) if order_path.exists() else []
    datasets = {
        'release-equipment': release.equipment(), 'release-talents': release.talents(),
        'release-motives': release_motives, 'release-suits': release.suits(),
        'release-catalysts': release.catalysts(), 'release-roster': roster,
        'release-character-motives': release.character_motives(roster, release_motives['items']),
        'characterBanners': character_banners, 'motiveBanners': motive_banners,
        'limitedCharacterReleaseOrder': release.limited_character_release_order(character_banners, previous_limited_order),
    }
    if args.previous_assets:
        review, overlays, monsters = release.combat_review(Release(args.previous_assets, tables_only=True))
        datasets['release-action-scales'] = overlays
        if args.combat_review:
            args.combat_review.write_text(json.dumps({'actions': review, 'newMonsters': monsters}, ensure_ascii=False, indent=2) + '\n')
    elif args.combat_review:
        parser.error('--combat-review requires --previous-assets')
    for name, contents in datasets.items():
        (OUTPUT / f'{name}.json').write_text(json.dumps(contents, ensure_ascii=False, separators=(',', ':')) + '\n')
    sync_icons(args.assets)


if __name__ == '__main__':
    main()
