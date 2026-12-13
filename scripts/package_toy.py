"""Package only the built static site, keeping index.html at the ZIP root."""
from pathlib import Path
import re
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
site = root / 'apps/web/dist'
output = root / 'dist/silver-palace-lab-toy.zip'
files = sorted(path for path in site.rglob('*') if path.is_file())
if not 0 < (site / 'index.html').stat().st_size < 1_000_000:
    raise SystemExit('Missing or oversized index.html')
for path in files:
    if path.suffix not in {'.html', '.js', '.css', '.webp'}:
        raise SystemExit(f'Unexpected file in Toy build: {path}')
    if path.suffix != '.webp':
        body = path.read_text(encoding='utf-8')
        if '/api/plaza' in body or re.search(r"""["'(]/(?:assets|game-icons)/""", body):
            raise SystemExit(f'Non-portable path in {path.name}')
output.parent.mkdir(exist_ok=True)
with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
    for path in files:
        archive.write(path, path.relative_to(site).as_posix())
print(f'{output} ({len(files)} files, {output.stat().st_size:,} bytes)')
