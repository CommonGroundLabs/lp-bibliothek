#!/usr/bin/env python3
"""Kurz-Trivia zu jedem Album: Entstehungsgeschichte, Aufnahme, Beteiligte.

    python sync_trivia.py              # nur was fehlt oder aelter als 120 Tage
    python sync_trivia.py --limit 20   # erst mal 20 Alben
    python sync_trivia.py --refresh    # alles neu holen
    python sync_trivia.py --lang en    # nur englischsprachige Wikipedia

Quelle ist die Wikipedia-API (deutsch zuerst, sonst englisch) – frei, ohne
Schluessel, nur lesende Abfragen. Gesucht wird nach "<Artist> <Titel> Album";
ein Treffer zaehlt nur, wenn der Artikel den Albumnamen im Lemma traegt und
den Artist im Text nennt. Aus dem Artikel werden die Abschnitte zu Entstehung,
Aufnahme, Produktion und Besetzung ausgelesen (nicht Rezeption, Charts, Listen).

Schreibt web/trivia.json (nach Release-ID) und cached die Seiten in
web/trivia_cache.json.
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
OUT = WEB / "trivia.json"
CACHE = WEB / "trivia_cache.json"

CACHE_DAYS = 120
DELAY = 0.6            # Sekunden zwischen zwei Abfragen
UA = "LP-Bibliothek-Trivia/1.0 +https://github.com/CommonGroundLabs/lp-bibliothek"
MAX_CHARS = 1500       # Obergrenze fuer den gespeicherten Text
MAX_CANDIDATES = 3     # so viele Suchtreffer werden hoechstens geprueft
LANGS = ("de", "en")

# Lemma-Zusaetze, die kein Album-Artikel sind (auf dem rohen Titel geprueft,
# weil norm() Klammerzusatz wegnimmt)
PAGE_SKIP = ("(song", " song)", "(single", " single)", "(lied", " lied)", "musikstück",
             "begriffsklärung", "disambiguation", "diskografie", "discography", "(tour", " tour)")

# Abschnitte, die etwas ueber Entstehung und Beteiligte erzaehlen
KEEP_HEAD = (
    "hintergrund", "entstehung", "geschichte", "aufnahme", "aufnahmegeschichte", "produktion",
    "komposition", "besetzung", "beteiligte", "mitwirkende", "musiker", "personal",
    "instrument", "background", "recording", "production", "composition",
    "personnel", "musicians", "development", "writing", "sessions", "konzept", "concept",
)
# Abschnitte, die nichts zur Entstehung beitragen
SKIP_HEAD = (
    "rezeption", "reception", "rezension", "review", "bewertung", "chart", "kommerziell",
    "commercial", "auszeichnung", "certification", "auskopplung", "single", "titel",
    "titelliste", "track", "songtext", "texte", "lyrics", "literatur", "literature",
    "einzelnachweis", "reference", "weblink", "external", "siehe auch", "see also",
    "anmerkung", "note", "veroeffentlichung", "veroffentlichung", "veröffentlichung",
    "release", "tour", "artwork", "legacy", "vermächtnis", "verwendung", "promotion",
    "diskografie", "bibliograph", "further reading", "see also",
)


def log(msg: str = "") -> None:
    print(msg, flush=True)


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s or ""))
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    s = s.replace("ß", "ss").replace("&", " and ")
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[^a-z0-9]+", " ", s.lower())
    return " ".join(s.split())


_last = [0.0]


def wiki(lang: str, params: dict) -> dict:
    """Eine Abfrage an die Wikipedia-API, mit Pause und einem Wiederholungsversuch."""
    wait = _last[0] + DELAY - time.time()
    if wait > 0:
        time.sleep(wait)
    _last[0] = time.time()
    params = dict(params, format="json", formatversion="2")
    url = f"https://{lang}.wikipedia.org/w/api.php?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(req, timeout=25) as res:
                return json.load(res)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            if attempt == 2:
                raise RuntimeError(f"Wikipedia nicht erreichbar: {exc}") from exc
            time.sleep(1.5)
    return {}


def split_sections(text: str) -> list[tuple[int, str, list[str]]]:
    """Zerlegt den Klartext in (Ebene, Ueberschrift, Zeilen); Ebene 0 = Einleitung."""
    out: list[tuple[int, str, list[str]]] = [[0, "", []]]  # type: ignore[list-item]
    for line in text.splitlines():
        m = re.match(r"^(={2,6})\s*(.+?)\s*\1\s*$", line.strip())
        if m:
            out.append([len(m.group(1)), m.group(2), []])   # type: ignore[arg-type]
        else:
            out[-1][2].append(line)                          # type: ignore[union-attr]
    return out  # type: ignore[return-value]


def wanted(heading: str) -> bool:
    h = norm(heading)
    if not h or any(x in h for x in SKIP_HEAD):
        return False
    return any(x in h for x in KEEP_HEAD)


def tidy(lines: list[str]) -> str:
    """Zeilen zu Fliesstext: Absaetze bleiben, Aufzaehlungen werden mit '; ' verbunden."""
    chunks: list[str] = []
    block: list[str] = []
    for raw in lines + [""]:
        line = " ".join(raw.split())
        if not line:
            if block:
                chunks.append(block)
                block = []
            continue
        block.append(line)
    paras = []
    for block in chunks:
        text = ""
        for item in block:
            if not text:
                text = item
            elif re.search(r"[.!?:)»“”]$", text):
                text += " " + item
            else:
                text += "; " + item
        text = re.sub(r"\s*\[\d+\]", "", text).replace("\u00a0", " ")
        text = re.sub(r"\s+", " ", text).strip()
        if text:
            paras.append(text)
    return "\n".join(paras)


def collect(text: str) -> list[str]:
    """Alle gewuenschten Abschnitte in Dokumentreihenfolge, Unterabschnitte inklusive."""
    parts: list[str] = []
    keep_level = 0
    for level, heading, lines in split_sections(text):
        if level == 0:
            continue                                    # Einleitung ueberspringen
        if keep_level and level <= keep_level:
            keep_level = 0
        if not keep_level:
            if not wanted(heading):
                continue
            keep_level = level
        body = tidy(lines)
        if body:
            parts.append(body)
    return parts


def trim(text: str) -> str:
    if len(text) <= MAX_CHARS:
        return text
    cut = text[:MAX_CHARS]
    end = max(cut.rfind(". "), cut.rfind(".\n"))
    if end > MAX_CHARS * 0.5:
        cut = cut[: end + 1]
    return cut.rstrip() + " …"


def page_extract(lang: str, title: str) -> str:
    data = wiki(lang, {
        "action": "query", "prop": "extracts", "explaintext": "1",
        "redirects": "1", "titles": title,
    })
    pages = (data.get("query") or {}).get("pages") or []
    if not pages:
        return ""
    return pages[0].get("extract") or ""


def artist_mentioned(head: str, artist: str) -> bool:
    na = norm(artist)
    if not na:
        return False
    if na in head:
        return True
    tokens = [w for w in na.split() if len(w) >= 4]
    # z. B. "The Beatles" -> "beatles"; "Bruce Springsteen" -> "springsteen"
    return any(re.search(rf"\b{re.escape(w)}\b", head) for w in tokens[:2])


def find_trivia(lang: str, artist: str, title: str) -> dict | None:
    """Sucht in einer Sprachversion und liefert den besten Treffer oder None."""
    hits: list = []
    for query in (f"{artist} {title} Album", f"{artist} {title}"):
        data = wiki(lang, {"action": "query", "list": "search", "srsearch": query,
                           "srlimit": MAX_CANDIDATES, "srprop": "snippet"})
        hits = (data.get("query") or {}).get("search") or []
        if hits:
            break
    ntitle = norm(title)
    ranked = []
    for pos, hit in enumerate(hits):
        name = hit.get("title") or ""
        nname = norm(name)
        score = 0
        if "begriffsklarung" in nname or "disambiguation" in nname:
            score -= 5
        if ntitle and ntitle in nname:
            score += 3
        if "album" in nname:
            score += 1
        ranked.append((score - pos, name))
    ranked.sort(reverse=True)
    nartist = norm(artist)
    for _, name in ranked[:MAX_CANDIDATES]:
        nname = norm(name)
        # Das Lemma muss der Albumtitel sein – sonst landet man bei der Band-Seite
        if len(ntitle) < 4:
            title_ok = nname == ntitle or nname.startswith(ntitle + " ")
        else:
            title_ok = bool(ntitle) and ntitle in nname
        if not title_ok or (nartist and nname == nartist):
            continue
        if any(x in name.lower() for x in PAGE_SKIP):
            continue
        text = page_extract(lang, name)
        if not text:
            continue
        head = norm(text[:2500])
        if not artist_mentioned(head, artist):
            continue
        if "album" not in head and "album" not in norm(name):
            continue
        parts = collect(text)
        if not parts:
            continue
        body = trim("\n\n".join(parts))
        page_url = f"https://{lang}.wikipedia.org/wiki/" + urllib.parse.quote(name.replace(" ", "_"))
        return {
            "text": body,
            "lang": lang,
            "source": f"{lang}.wikipedia.org",
            "page": name,
            "url": page_url,
            "fetched": datetime.now().astimezone().isoformat(timespec="seconds"),
        }
    return None


def lookup(artist: str, title: str, langs: tuple[str, ...]) -> dict:
    """Deutsch zuerst; ist der Text dort duenn, wird die naechste Sprache gefragt
    und die ausfuehrlichere Fassung genommen."""
    best: dict = {}
    for lang in langs:
        found = find_trivia(lang, artist, title)
        if found and len(found.get("text") or "") > len(best.get("text") or ""):
            best = found
        if best and len(best.get("text") or "") >= MAX_CHARS * 0.95:
            break
    return best


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def stale(entry: dict | None) -> bool:
    if not entry:
        return True
    when = entry.get("fetched")
    if not when:
        return True
    try:
        then = datetime.fromisoformat(when)
    except ValueError:
        return True
    return datetime.now().astimezone() - then > timedelta(days=CACHE_DAYS)


def main() -> int:
    ap = argparse.ArgumentParser(description="Trivia zu Alben aus Wikipedia holen")
    ap.add_argument("--limit", type=int, default=0, help="nur die ersten N Alben")
    ap.add_argument("--refresh", action="store_true", help="alles neu holen")
    ap.add_argument("--lang", default="", help="nur diese Sprache (de/en)")
    args = ap.parse_args()

    albums = load_json(COLLECTION, {}).get("albums") or []
    if not albums:
        log("Keine Sammlung gefunden (web/collection.json). Bitte zuerst sync.py laufen lassen.")
        return 2
    langs = tuple(x.strip().lower() for x in args.lang.split(",") if x.strip()) or LANGS
    if args.limit:
        albums = albums[: args.limit]

    cache: dict = load_json(CACHE, {})
    by_release: dict = {}
    skip = {"unbekannt"}
    total = len(albums)
    found = 0
    asked = 0

    for i, album in enumerate(albums, 1):
        key = str(album.get("release_id") or album.get("instance_id") or "")
        artist = str(album.get("artist") or "").strip()
        title = str(album.get("title") or "").strip()
        note = ""
        entry = cache.get(key)
        if entry and not args.refresh and not stale(entry):
            note = "aus dem Cache"
        else:
            asked += 1
            try:
                entry = lookup(artist, title, langs)
            except RuntimeError as exc:
                log(f"  Fehler bei {artist} – {title}: {exc}")
                entry = cache.get(key) or {}
            if not entry.get("text"):
                # Auch "nichts gefunden" merken, sonst fragt jeder Lauf dieselben
                # Alben ohne Artikel erneut ab.
                entry = {"none": True, "fetched": datetime.now().astimezone().isoformat(timespec="seconds")}
            cache[key] = entry
            note = "Wikipedia" if entry.get("text") else "nichts gefunden"
        if entry and entry.get("text"):
            by_release[key] = entry
            found += 1
        log(f"{i}/{total} · {artist} – {title}" + (f"  [{note}]" if note else ""))
        if i % 25 == 0:
            CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")

    CACHE.write_text(json.dumps(cache, ensure_ascii=False, indent=1), encoding="utf-8")
    payload = {
        "meta": {
            "schema": 1,
            "generated_at": datetime.now().astimezone().isoformat(timespec="seconds"),
            "albums": total,
            "withTrivia": found,
            "langs": list(langs),
            "source": "Wikipedia (text under CC BY-SA 4.0)",
        },
        "byRelease": by_release,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    log("")
    log(f"Fertig: {found} von {total} Alben haben Trivia ({asked} neu abgefragt).")
    log(f"Datei: {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
