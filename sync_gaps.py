#!/usr/bin/env python3
"""Findet fehlende Studio-Alben der Kern-Künstler einer Sammlung.

    python sync_gaps.py               # nur neue/abgelaufene Künstler fragen
    python sync_gaps.py --refresh     # alles neu von Discogs holen
    python sync_gaps.py --artists 30  # mehr Künstler berücksichtigen

Schreibt web/gaps.json und cached die Discogs-Antworten in web/gaps_cache.json
(30 Tage gültig). Nur lesende Discogs-Abfragen, ~60 Anfragen pro Lauf.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
COLLECTION = WEB / "collection.json"
OUT = WEB / "gaps.json"
CACHE = WEB / "gaps_cache.json"

CACHE_DAYS = 30
MIN_ALBUMS = 4          # ab so vielen Alben gilt ein Künstler als "Kern" (--min)
DEFAULT_ARTISTS = 20
DELAY = 1.1
UA = "LP-Bibliothek-GapFinder/1.0 +https://github.com/CommonGroundLabs/lp-bibliothek"

SKIP_TITLE = ("best of", "greatest", "collection", "anthology", "essential", "hits",
              "live at", "live in", "live from", "bootleg", "complete", "rarities",
              "remixes", "singles", "box set", "the very best", "definitive", "compilation",
              "concert", "in concert", "tour", "sessions", "demos", "archives", "remix",
              "bbc", "broadcast", "radio", "bootleg series", "outtakes", "alternate")
SKIP_WORDS = re.compile(r"live|unofficial")


def log(msg: str = "") -> None:
    print(msg, flush=True)


def load_env() -> dict:
    env = {}
    try:
        for line in (ROOT / ".env").read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    except OSError:
        pass
    return env


ENV = load_env()
TOKEN = ENV.get("DISCOGS_TOKEN") or ENV.get("DISCOS_TOKEN") or ""

_last = [0.0]


def api(path: str, params: dict | None = None) -> dict:
    wait = _last[0] + DELAY - time.time()
    if wait > 0:
        time.sleep(wait)
    _last[0] = time.time()
    url = "https://api.discogs.com" + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={
        "User-Agent": UA,
        "Authorization": f"Discogs token={TOKEN}" if TOKEN else "",
        "Accept": "application/json",
    })
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.loads(res.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"Discogs HTTP {exc.code} bei {path}") from exc


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\s*=.*$", " ", s)
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    s = re.sub(r"\b(the|a|an|vol|volume|part|pt|deluxe|edition|remaster|remastered|reissue)\b", " ", s)
    return " ".join(s.split())


def clean_artist(s: str) -> str:
    return re.sub(r"\s*\(\d+\)\s*$", "", s or "").strip()


def strip_prefix(title: str, key: str) -> str:
    t = title or ""
    if " - " in t:
        head, rest = t.split(" - ", 1)
        if norm(head).startswith(key[:12]) or key[:12] in norm(head):
            t = rest
    return re.sub(r"\s*=\s*[^=]*$", "", t).strip()


def year_of(v) -> int:
    m = re.match(r"(\d{4})", str(v or ""))
    return int(m.group(1)) if m else 0


def read_json(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def core_artists(albums: list[dict], limit: int, min_albums: int = MIN_ALBUMS) -> list[tuple[str, int]]:
    counts: dict[str, int] = {}
    for a in albums:
        name = clean_artist(a.get("artist") or "")
        if not name or norm(name) == "various":
            continue
        counts[name] = counts.get(name, 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return [(n, c) for n, c in ranked if c >= min_albums][:limit]


def owned_titles(albums: list[dict], key: str) -> set[str]:
    titles = set()
    for a in albums:
        name = norm(clean_artist(a.get("artist") or ""))
        if name == key or name.startswith(key + " ") or name.endswith(" " + key) or f" {key} " in name:
            titles.add(norm(a.get("title") or ""))
    return {t for t in titles if t}


def title_and_head(raw: str, key: str) -> tuple[str, str]:
    """Trennt 'Artist - Album'; der Kopf muss der gesuchte Künstler sein."""
    head, sep, rest = (raw or "").partition(" - ")
    if not sep:
        return (raw or "").strip(), ""
    return re.sub(r"\s*=\s*[^=]*$", "", rest).strip(), norm(head)


ENSEMBLE = ("quintet", "quartet", "trio", "sextet", "septet", "nonet", "band", "orchestra",
            "arkestra", "ensemble", "group", "big band", "all stars", "allstars", "players",
            "experience", "revue", "collective", "unit")


def head_matches(head_key: str, key: str) -> bool:
    """'Prince Buster' darf nicht als 'Prince' durchgehen – Bandsuffixe schon."""
    if not head_key:
        return True  # ohne "Artist - " kein Gegenbeweis
    if head_key == key:
        return True
    if head_key.startswith(key + " "):
        rest = head_key[len(key) + 1:]
        return any(w in rest for w in ENSEMBLE) or "featuring" in rest or "with" in rest
    return False


def missing_for(name: str, key: str, owned: set[str], cache: dict, refresh: bool) -> list[dict]:
    entry = cache.get(name)
    fresh = False
    if entry and not refresh and entry.get("v") == 2:
        try:
            stamp = datetime.fromisoformat(entry.get("fetched", ""))
            fresh = datetime.now() - stamp < timedelta(days=CACHE_DAYS)
        except ValueError:
            fresh = False
    if not fresh:
        results = []
        page, pages = 1, 1
        while page <= min(pages, 3):
            found = api("/database/search", {"artist": name, "type": "master",
                                            "format": "Album", "per_page": 100, "page": page})
            results.extend(found.get("results", []))
            pages = found.get("pagination", {}).get("pages", 1)
            page += 1
        entry = {
            "v": 2,
            "fetched": datetime.now().isoformat(timespec="seconds"),
            "masters": [{
                "raw": r.get("title") or "",
                "year": year_of(r.get("year")),
                "master_id": r.get("master_id") or r.get("id"),
                "format": (r.get("format") or [])[:4],
                "thumb": r.get("cover_image") or r.get("thumb") or "",
                "country": r.get("country") or "",
            } for r in results if (r.get("format") or [])],
        }
        cache[name] = entry

    missing = []
    for m in entry.get("masters", []):
        title, head = title_and_head(m.get("raw", ""), key)
        if not head_matches(head, key):
            continue
        tn = norm(title)
        fmt = " ".join(m.get("format") or []).lower()
        if not tn or "compilation" in fmt or "live" in fmt or "unofficial" in fmt or "box set" in fmt:
            continue
        if SKIP_WORDS.search(tn):
            continue
        if not m.get("year"):
            continue
        if any(w in tn for w in SKIP_TITLE):
            continue
        if any(tn == o or (len(tn) > 8 and (tn in o or o in tn)) for o in owned):
            continue
        if not m.get("master_id"):
            continue
        if all(title != x["title"] for x in missing):
            missing.append({"title": title, "year": m.get("year"), "master_id": m["master_id"],
                            "format": m.get("format"), "thumb": m.get("thumb"),
                            "country": m.get("country")})
    missing.sort(key=lambda x: (x.get("year") or 9999, x.get("title") or ""))
    return missing


def main() -> int:
    ap = argparse.ArgumentParser(description="Fehlende Alben der Kern-Künstler finden")
    ap.add_argument("--artists", type=int, default=DEFAULT_ARTISTS, help=f"Anzahl Künstler (Standard {DEFAULT_ARTISTS})")
    ap.add_argument("--refresh", action="store_true", help="Cache ignorieren")
    ap.add_argument("--min", type=int, default=MIN_ALBUMS,
                    help=f"Mindestanzahl Alben pro Künstler (Standard {MIN_ALBUMS})")
    args = ap.parse_args()

    if not COLLECTION.exists():
        log("Keine web/collection.json – bitte zuerst die Sammlung laden.")
        return 2
    albums = read_json(COLLECTION).get("albums") or []
    if not albums:
        log("Die Sammlung ist leer.")
        return 2

    cache = read_json(CACHE)
    artists = core_artists(albums, max(1, args.artists), max(1, args.min))
    log(f"{len(albums)} Alben · {len(artists)} Kern-Künstler geprüft")

    out_artists, total = [], 0
    for i, (name, count) in enumerate(artists, 1):
        key = norm(name)
        owned = owned_titles(albums, key)
        try:
            missing = missing_for(name, key, owned, cache, args.refresh)
        except RuntimeError as exc:
            log(f"{i}/{len(artists)} · {name}: {exc}")
            continue
        total += len(missing)
        out_artists.append({"name": name, "owned": len(owned), "missing": missing})
        log(f"{i}/{len(artists)} · {name:28s} {len(owned):3d} vorhanden, {len(missing):2d} fehlen")

    data = {
        "meta": {
            "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "collection": len(albums),
            "artists": len(out_artists),
            "missing": total,
            "min_albums": args.min,
        },
        "artists": sorted(out_artists, key=lambda a: (-len(a["missing"]), a["name"])),
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    CACHE.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
    log("")
    log(f"Fertig: {total} fehlende Alben bei {len(out_artists)} Künstlern")
    log(f"Datei: {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
