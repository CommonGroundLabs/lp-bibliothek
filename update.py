#!/usr/bin/env python3
"""Aktualisiert die LP-Bibliothek auf die neueste Version, ohne die Sammlung anzufassen.

    python update.py            # prüfen und aktualisieren
    python update.py --check    # nur prüfen
    python update.py --force    # auch bei gleicher Versionsnummer neu schreiben

Zwei Wege:
  * Ist der Ordner ein Git-Checkout (.git vorhanden), wird `git pull --ff-only` benutzt.
  * Sonst wird das aktuelle Archiv von GitHub geladen und nur Code-Dateien ersetzt.

Niemals überschrieben: .env, web/collection.json, web/previews.json, web/trivia.json,
web/gaps.json und deren Caches, web/covers/, Logs.
"""
from __future__ import annotations

import argparse
import io
import json
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

REPO = "CommonGroundLabs/lp-bibliothek"
BRANCH = "main"
UA = "LP-Bibliothek-Updater/1.0"
ROOT = Path(__file__).resolve().parent

# Sammlungsdaten und lokale Zustände: bleiben bei jedem Update unangetastet.
KEEP_EXACT = {".env", ".version", ".env.local"}
KEEP_DIRS = {"web/covers", "__pycache__", ".git", ".venv", "venv"}
KEEP_FILES = {
    "web/collection.json", "web/previews.json",
    "web/trivia.json", "web/trivia_cache.json",
    "web/gaps.json", "web/gaps_cache.json",
}
KEEP_SUFFIX = (".log", ".pyc", ".tmp")


def say(msg: str = "") -> None:
    print(msg, flush=True)


def version_tuple(v: str) -> tuple:
    parts = []
    for chunk in (v or "").split("."):
        num = "".join(c for c in chunk if c.isdigit())
        parts.append(int(num) if num else 0)
    return tuple(parts) or (0,)


def read_local_version() -> str:
    try:
        return (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    except OSError:
        return "0"


def http_get(url: str, timeout: int = 30) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return res.read()


def remote_info() -> dict:
    info = {"version": "", "sha": "", "date": "", "error": ""}
    try:
        data = json.loads(http_get(f"https://api.github.com/repos/{REPO}/commits/{BRANCH}"))
        info["sha"] = data.get("sha", "")[:12]
        info["date"] = (data.get("commit", {}).get("committer", {}) or {}).get("date", "")
    except (urllib.error.URLError, OSError, json.JSONDecodeError) as err:
        info["error"] = f"GitHub nicht erreichbar ({err})"
        return info
    try:
        info["version"] = http_get(
            f"https://raw.githubusercontent.com/{REPO}/{BRANCH}/VERSION").decode("utf-8").strip()
    except (urllib.error.URLError, OSError):
        info["version"] = ""
    return info


def keep(rel: str) -> bool:
    rel = rel.replace("\\", "/")
    if rel in KEEP_EXACT or rel in KEEP_FILES:
        return True
    if any(rel == d or rel.startswith(d + "/") for d in KEEP_DIRS):
        return True
    return rel.endswith(KEEP_SUFFIX)


TEXT_EXT = (".py", ".js", ".css", ".html", ".md", ".json", ".cmd", ".bat", ".sh",
            ".txt", ".example", ".yml", ".yaml", ".toml")
TEXT_NAMES = {".gitignore", ".gitattributes", "VERSION"}


def is_text(rel: str) -> bool:
    name = rel.rsplit("/", 1)[-1]
    return rel.endswith(TEXT_EXT) or name in TEXT_NAMES


def same_content(rel: str, a: bytes, b: bytes) -> bool:
    """Gleicht Textdateien mit anderem Zeilenende als identisch an."""
    if a == b:
        return True
    if not is_text(rel):
        return False
    return a.replace(b"\r\n", b"\n") == b.replace(b"\r\n", b"\n")


def newline_style(rel: str, data: bytes, current: bytes | None) -> bytes:
    """Behält CRLF bei Batch-Dateien und dort, wo die lokale Datei CRLF nutzt."""
    if not is_text(rel):
        return data
    wants_crlf = rel.lower().endswith((".cmd", ".bat")) or (current is not None and b"\r\n" in current)
    if not wants_crlf:
        return data
    return data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")


def git_pull() -> int:
    git = shutil.which("git")
    if not git:
        say("git ist nicht installiert – nutze den Download-Weg.")
        return -1
    dirty = subprocess.run([git, "-C", str(ROOT), "status", "--porcelain"],
                           capture_output=True, text=True)
    if dirty.stdout.strip():
        say("Hinweis: Es gibt lokale Änderungen – der Pull kann daran scheitern.")
    say("git pull --ff-only …")
    res = subprocess.run([git, "-C", str(ROOT), "pull", "--ff-only", "origin", BRANCH])
    return res.returncode


def copy_archive() -> tuple[int, list[str]]:
    url = f"https://codeload.github.com/{REPO}/zip/refs/heads/{BRANCH}"
    say(f"Lade Archiv: {url}")
    blob = http_get(url, timeout=120)
    changed: list[str] = []
    with zipfile.ZipFile(io.BytesIO(blob)) as zf:
        names = [n for n in zf.namelist() if not n.endswith("/")]
        for name in names:
            rel = name.split("/", 1)[1] if "/" in name else name
            if not rel or keep(rel):
                continue
            target = ROOT / rel
            data = zf.read(name)
            try:
                current = target.read_bytes()
            except OSError:
                current = None
            if current is not None and same_content(rel, current, data):
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                target.write_bytes(newline_style(rel, data, current))
            except OSError as err:
                say(f"  ! {rel}: {err} – läuft der Server noch? Bitte schließen und erneut versuchen.")
                continue
            changed.append(rel)
    return len(changed), changed


def stamp(info: dict) -> None:
    try:
        (ROOT / ".version").write_text(
            f"{info.get('version') or '?'}\n{info.get('sha') or '?'}\n{info.get('date') or '?'}\n",
            encoding="utf-8")
    except OSError:
        pass


def main() -> int:
    ap = argparse.ArgumentParser(description="LP-Bibliothek aktualisieren")
    ap.add_argument("--check", action="store_true", help="nur prüfen, nichts ändern")
    ap.add_argument("--force", action="store_true", help="auch bei gleicher Version schreiben")
    args = ap.parse_args()

    local = read_local_version()
    say(f"Installiert: Version {local}  ({ROOT})")
    info = remote_info()
    if info["error"]:
        say(f"Fehler: {info['error']}")
        say("Update braucht eine Internetverbindung.")
        return 2

    say(f"GitHub {BRANCH}: Version {info['version'] or '?'} · Commit {info['sha']} · {info['date']}")
    is_git = (ROOT / ".git").exists()

    local_sha = ""
    if is_git:
        git = shutil.which("git") or "git"
        local_sha = subprocess.run([git, "-C", str(ROOT), "rev-parse", "HEAD"],
                                   capture_output=True, text=True).stdout.strip()[:12]

    if is_git and info["sha"]:
        needs = local_sha != info["sha"]
    elif info["version"]:
        needs = version_tuple(info["version"]) > version_tuple(local)
    else:
        needs = False
    if args.force:
        needs = True

    if args.check:
        if is_git:
            say(f"Lokaler Commit: {local_sha or '?'}")
        if not info["version"]:
            say("Hinweis: auf GitHub liegt keine VERSION-Datei – verglichen wird über den Commit.")
        say("Neuere Version verfügbar." if needs else "Bereits aktuell.")
        return 0

    if not needs:
        if is_git:
            say("Bereits aktuell – kein Update nötig.")
        else:
            say(f"Bereits aktuell (lokal {local}, GitHub {info['version'] or '?'}) – nichts zu tun.")
        stamp(info)
        return 0

    if is_git:
        code = git_pull()
        if code == 0:
            say(f"Fertig. Jetzt Version {read_local_version()} – start.cmd neu starten.")
            stamp(info)
            return 0
        say("Git-Pull fehlgeschlagen – versuche den Download-Weg.")

    count, changed = copy_archive()
    if count:
        say(f"\n{count} Datei(en) aktualisiert:")
        for rel in changed[:15]:
            say(f"  · {rel}")
        if len(changed) > 15:
            say(f"  … und {len(changed) - 15} weitere")
        say("\nSammlung, Cover, Vorschauen und Zugangsdaten sind unverändert.")
        say("Jetzt start.cmd schließen und neu starten (damit der Server den neuen Code lädt).")
    else:
        say("Keine Datei war veraltet.")
    stamp(info)
    return 0


if __name__ == "__main__":
    sys.exit(main())
