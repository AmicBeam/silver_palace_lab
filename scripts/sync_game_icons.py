#!/usr/bin/env python3
"""Convert the lab's referenced game icons from a SilverPalaceAssets checkout to WebP."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import subprocess
from tempfile import NamedTemporaryFile


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'apps/web/public/game-icons'
ATLAS = Path('UI/Common/Atlas')
ICON_URL = re.compile(r'/game-icons/([\w/-]+\.webp)')
LEGACY_ICON_URL = re.compile(r'https://sp-cbt2\.csxylic\.com/icons/([\w/-]+\.webp)')
RETIRED_MOTIVE_ICONS = {'T_Icon_CharacterWeapon_12041004.webp', 'T_Icon_CharacterWeapon_12041006.webp'}


def unpacked_icon_url(asset):
    path = asset.removeprefix('/Game/').rpartition('.')[0]
    return '/game-icons/' + Path(path).relative_to(ATLAS).with_suffix('.webp').as_posix()


def localize_legacy_icon_urls(text):
    def localize(match):
        icon = match[1]
        if Path(icon).name in RETIRED_MOTIVE_ICONS:
            return ''
        # Alf's unpacked textures use a lowercase "skill" in these names.
        if Path(icon).name in {'icon_Skill_Alf_Attack01.webp', 'icon_Skill_Alf_Passive01.webp',
                              'icon_Skill_Alf_Strafe01.webp', 'icon_Skill_Alf_Ultimate01.webp'}:
            icon = icon.replace('/icon_Skill_Alf_', '/icon_skill_Alf_')
        return '/game-icons/Icon/' + icon

    return LEGACY_ICON_URL.sub(localize, text)


def icon_references():
    engine = ROOT / 'packages/engine/src'
    web = ROOT / 'apps/web/src'
    inputs = [*engine.glob('data/*.json'), engine / 'catalog.ts', *web.rglob('*.vue'), *web.rglob('*.ts')]
    icons = set()
    for source in inputs:
        contents = source.read_text(encoding='utf-8')
        if LEGACY_ICON_URL.search(contents):
            raise SystemExit(f'Wiki icon URL in {source.relative_to(ROOT)}')
        icons.update(ICON_URL.findall(contents))
    return sorted(map(Path, icons))


def encode_icon(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=target.parent, suffix='.webp') as temporary:
        subprocess.run([
            'ffmpeg', '-loglevel', 'error', '-y', '-i', str(source), '-frames:v', '1',
            '-c:v', 'libwebp', '-lossless', '1', '-threads', '1', '-pix_fmt', 'bgra', temporary.name,
        ], check=True)
        data = Path(temporary.name).read_bytes()
        if not target.is_file() or target.read_bytes() != data:
            target.write_bytes(data)


def sync_icons(assets):
    icons = icon_references()
    atlas = assets / ATLAS
    missing = [str(icon.with_suffix('.png')) for icon in icons if not (atlas / icon.with_suffix('.png')).is_file()]
    if missing:
        raise SystemExit('Missing unpacked textures:\n' + '\n'.join(missing))
    with ThreadPoolExecutor(max_workers=4) as pool:
        for _ in pool.map(encode_icon, (atlas / icon.with_suffix('.png') for icon in icons),
                          (PUBLIC / icon for icon in icons)):
            pass
    print(f'Synced {len(icons)} unpacked WebP icons to {PUBLIC.relative_to(ROOT)}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets', nargs='?', type=Path, default=ROOT.parent / 'SilverPalaceAssets')
    args = parser.parse_args()
    sync_icons(args.assets)


if __name__ == '__main__':
    main()
