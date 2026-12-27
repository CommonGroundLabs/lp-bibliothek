#!/usr/bin/env python3
"""
Wartet darauf, dass die laufenden Datenlaeufe (sync_trivia.py, sync_previews.py) fertig
sind, und baut die Android-App danach automatisch neu.

Hintergrund: Vorschauen und Trivia entstehen am Rechner und muessen fuer die App ins
Paket (web/ -> assets/public). Statt daran zu denken, baut dieses Skript die APK ein
zweites Mal, sobald die Daten da sind. Fortschritt in build_when_ready.log.

Start (detached):
    python dev/build_when_ready.py
"""
from __future__ import annotations

import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOGS = {"Trivia": ROOT / "sync_trivia.log", "Vorschauen": ROOT / "sync_previews.log"}
OUT = ROOT / "build_when_ready.log"


def finished(name: str) -> bool:
    try:
        tail = LOGS[name].read_text(encoding="utf-8", errors="replace")[-1500:]
    except OSError:
        return False
    return "Fertig:" in tail


def log(text: str) -> None:
    with open(OUT, "a", encoding="utf-8") as fh:
        fh.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {text}\n")


def build(tag: str) -> None:
    log(f"Build ({tag}) startet")
    with open(OUT, "a", encoding="utf-8") as fh:
        res = subprocess.run(
            f'cmd.exe /c "{ROOT / "build_apk.cmd"}"',
            cwd=str(ROOT), stdout=fh, stderr=subprocess.STDOUT,
        )
    log(f"Build ({tag}) beendet, Code {res.returncode}")


def main() -> None:
    log("Warte auf Vorschauen und Trivia")
    built = {name: False for name in LOGS}
    while not all(built.values()):
        for name in LOGS:
            if not built[name] and finished(name):
                build(f"{name} fertig")
                built[name] = True
        if not all(built.values()):
            time.sleep(30)
    log("Fertig – LP-Bibliothek.apk enthaelt jetzt Vorschauen und Trivia")


if __name__ == "__main__":
    main()
