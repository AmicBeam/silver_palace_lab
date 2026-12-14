"""Build and check the exact directory for toy update. No account or network required."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[4]
SITE = ROOT / "apps/web/dist"
ARCHIVE = ROOT / "dist/silver-palace-lab-toy.zip"
PLAZA_ROOT = re.compile(rb"""["']https://amicbeam\.fun/silver-palace["']""")
TOY_SHARES = b"https://amicbeam.fun/silver-palace/rotation-shares"
SENSITIVE = re.compile(
    rb"-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:SESSDATA|bili_jct)\s*=\s*[^;\s]{8,}"
    rb"|(?:deploy[_-]?token|client[_-]?secret|access[_-]?token|api[_-]?key)"
    rb"""["']?\s*[:=]\s*["'][^\s"']{12,}["']"""
    rb"|Bearer\s+[a-z0-9._~-]{24,}|(?:github_pat_|gh[pousr]_)[a-z0-9_]{24,}",
    re.I,
)


def check_archive(site, archive, online, toy_shares):
    if not site.is_dir() or site.is_symlink():
        raise SystemExit("Missing or linked web dist")
    paths = list(site.rglob("*"))
    if any(p.is_symlink() or p.name.startswith(".") for p in paths):
        raise SystemExit("Hidden files or symlinks in web dist")
    files = {p.relative_to(site).as_posix(): p for p in paths if p.is_file()}
    found_plaza = found_toy_shares = False
    with ZipFile(archive) as package:
        names = package.namelist()
        if len(names) != len(files) or set(names) != set(files) or "index.html" not in files:
            raise SystemExit("ZIP content differs from web dist")
        for name, path in files.items():
            if path.suffix not in {".html", ".css", ".js", ".webp"}:
                raise SystemExit(f"Unexpected file type: {name}")
            data = package.read(name)
            if data != path.read_bytes():
                raise SystemExit(f"File changed after packaging: {name}")
            if SENSITIVE.search(data):
                raise SystemExit(f"Possible credential in {name}. Inspect locally before uploading.")
            if path.suffix == ".js":
                found_plaza |= PLAZA_ROOT.search(data) is not None
                found_toy_shares |= TOY_SHARES in data
    if found_plaza != online or found_toy_shares != toy_shares:
        raise SystemExit("Wrong plaza mode in bundle")
    print(f"Verified {len(files)} files. SHA256 {hashlib.sha256(archive.read_bytes()).hexdigest()}")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("mode", choices=["offline", "online", "toy-short"])
    cli.add_argument("--check-only", action="store_true", help="Recheck current dist without rebuilding")
    args = cli.parse_args()
    online = args.mode == "online"
    toy_shares = args.mode == "toy-short"
    if not args.check_only:
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        if not npm or not (ROOT / "scripts/package_toy.py").is_file():
            raise SystemExit("Need npm and the Silver Palace Toy build scripts")
        env = dict(os.environ, VITE_ONLINE_PLAZA="1" if online else "0", VITE_SHORT_SHARES="0",
                   VITE_TOY_SHORT_SHARES="1" if toy_shares else "0")
        for script in ("typecheck", "test:plaza", "build:toy"):
            subprocess.run([npm, "run", script], cwd=ROOT, env=env, check=True)
    check_archive(SITE, ARCHIVE, online, toy_shares)
    print(f"Mode {args.mode}. CLI directory: apps/web/dist. No upload performed.")


if __name__ == "__main__":
    main()
