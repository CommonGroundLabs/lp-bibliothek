#!/usr/bin/env python3
"""Spotify-Anbindung für den Setlisten-Export (OAuth 2.0 mit PKCE, kein Secret nötig).

Ablauf:
  1. Im Spotify-Developer-Dashboard eine App anlegen, Redirect-URI
     http://127.0.0.1:8765/callback eintragen, Client-ID kopieren.
  2. Client-ID im Programm hinterlegen, "Mit Spotify verbinden" klicken.
  3. Setliste exportieren -> Playlist entsteht im eigenen Account (privat).

Zugangsdaten liegen in spotify.json (von .gitignore ausgeschlossen).
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONF = ROOT / "spotify.json"
UA = "LP-Bibliothek/1.1 +https://github.com/CommonGroundLabs/lp-bibliothek"
SCOPES = "playlist-modify-private playlist-modify-public user-read-private"
AUTH_URL = "https://accounts.spotify.com/authorize"
TOKEN_URL = "https://accounts.spotify.com/api/token"
API = "https://api.spotify.com/v1"


# ---------------------------------------------------------------- Konfiguration

def load() -> dict:
    try:
        return json.loads(CONF.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def save(data: dict) -> None:
    CONF.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    if os.name != "nt":
        try:
            CONF.chmod(0o600)
        except OSError:
            pass


def configured() -> bool:
    return bool(load().get("client_id"))


def connected() -> bool:
    data = load()
    return bool(data.get("refresh_token") or data.get("access_token"))


def forget_tokens() -> None:
    data = load()
    for key in ("access_token", "refresh_token", "expires_at", "user", "user_id"):
        data.pop(key, None)
    save(data)


# ---------------------------------------------------------------- PKCE

def pkce_pair() -> tuple[str, str]:
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(48)).decode().rstrip("=")
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode("ascii")).digest()).decode().rstrip("=")
    return verifier, challenge


def challenge_for(verifier: str) -> str:
    """Nur für Tests/Diagnose: S256-Challenge zu einem Verifier."""
    return base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode("ascii")).digest()).decode().rstrip("=")


def auth_url(client_id: str, redirect: str, state: str, challenge: str) -> str:
    params = {
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect,
        "scope": SCOPES,
        "state": state,
        "code_challenge_method": "S256",
        "code_challenge": challenge,
        "show_dialog": "false",
    }
    return AUTH_URL + "?" + urllib.parse.urlencode(params)


# ---------------------------------------------------------------- HTTP

def _post_form(url: str, data: dict) -> dict:
    body = urllib.parse.urlencode(data).encode()
    req = urllib.request.Request(url, data=body, headers={
        "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read().decode("utf-8"))


def _api(method: str, path: str, token: str, payload: dict | None = None,
         attempts: int = 3) -> dict:
    data = json.dumps(payload).encode() if payload is not None else None
    for attempt in range(attempts):
        req = urllib.request.Request(API + path, data=data, method=method, headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": UA,
        })
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                raw = res.read()
                return json.loads(raw.decode("utf-8")) if raw else {}
        except urllib.error.HTTPError as exc:
            if exc.code == 429 and attempt < attempts - 1:
                wait = float(exc.headers.get("Retry-After") or 2 ** attempt)
                time.sleep(min(wait, 10))
                continue
            raw = exc.read()[:400].decode("utf-8", "replace")
            message = ""
            try:
                parsed = json.loads(raw)
                err = parsed.get("error")
                message = (err.get("message") if isinstance(err, dict) else err) or \
                          parsed.get("error_description") or ""
            except (json.JSONDecodeError, AttributeError):
                message = raw.strip()
            raise RuntimeError(f"Spotify ({exc.code}): {message or 'unbekannter Fehler'}") from exc
    raise RuntimeError("Spotify antwortet nicht.")


def exchange_code(client_id: str, code: str, verifier: str, redirect: str) -> dict:
    tok = _post_form(TOKEN_URL, {
        "client_id": client_id,
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect,
        "code_verifier": verifier,
    })
    return tok


def access_token() -> str:
    """Gültiges Access-Token, erneuert bei Bedarf über den Refresh-Token."""
    data = load()
    token = data.get("access_token")
    expires = float(data.get("expires_at") or 0)
    if token and time.time() < expires - 60:
        return token
    refresh = data.get("refresh_token")
    if not refresh:
        raise RuntimeError("Nicht mit Spotify verbunden.")
    try:
        tok = _post_form(TOKEN_URL, {
            "client_id": data["client_id"],
            "grant_type": "refresh_token",
            "refresh_token": refresh,
        })
    except urllib.error.HTTPError as exc:
        if exc.code in (400, 401):
            forget_tokens()
            raise RuntimeError("Spotify-Anmeldung ist abgelaufen – bitte neu verbinden.") from exc
        raise RuntimeError(f"Spotify-Anmeldung fehlgeschlagen (HTTP {exc.code}).") from exc
    data["access_token"] = tok.get("access_token", "")
    data["expires_at"] = time.time() + float(tok.get("expires_in") or 3600)
    if tok.get("refresh_token"):
        data["refresh_token"] = tok["refresh_token"]
    save(data)
    if not data["access_token"]:
        raise RuntimeError("Spotify hat kein Token geliefert.")
    return data["access_token"]


def me() -> dict:
    return _api("GET", "/me", access_token())


# ---------------------------------------------------------------- Export

def _search_uri(token: str, artist: str, title: str, album: str = "") -> str | None:
    def q(parts: list[str], typ: str = "track"):
        query = " ".join(parts)
        res = _api("GET", "/search?" + urllib.parse.urlencode(
            {"q": query, "type": typ, "limit": 3, "market": "DE"}), token)
        items = ((res.get(typ + "s") or {}).get("items") or [])
        return items[0].get("uri") if items else None

    for attempt in (
        [f'artist:"{artist}"', f'track:"{title}"'],
        [artist, title],
        [title, album],
    ):
        uri = q([p for p in attempt if p])
        if uri:
            return uri
    return None


def create_playlist(name: str, description: str, uris: list[str]) -> dict:
    token = access_token()
    pl = _api("POST", "/me/playlists", token, {
        "name": name[:100],
        "description": (description or "")[:300],
        "public": False,
    })
    pid = pl.get("id")
    if not pid:
        raise RuntimeError("Playlist konnte nicht angelegt werden.")
    # Spotify nimmt pro Aufruf höchstens 100 Titel – den Rest in Blöcken nachlegen.
    for start in range(0, len(uris), 100):
        chunk = uris[start:start + 100]
        try:
            _api("POST", f"/playlists/{pid}/items", token, {"uris": chunk})
        except RuntimeError:
            _api("POST", f"/playlists/{pid}/tracks", token, {"uris": chunk})
        if start + 100 < len(uris):
            time.sleep(0.3)
    return {"id": pid, "url": (pl.get("external_urls") or {}).get("spotify", ""),
            "name": pl.get("name", name)}


def export_tracks(name: str, tracks: list[dict]) -> dict:
    """Sucht jeden Titel und legt daraus eine private Playlist an."""
    token = access_token()
    found: list[str] = []
    missed: list[dict] = []
    for item in tracks:
        artist = (item.get("artist") or "").strip()
        title = (item.get("title") or "").strip()
        album = (item.get("album") or "").strip()
        if not title:
            continue
        uri = None
        try:
            uri = _search_uri(token, artist, title, album)
        except RuntimeError as exc:
            if "HTTP 401" in str(exc):
                raise
        if uri:
            found.append(uri)
        else:
            missed.append({"artist": artist, "title": title})
        time.sleep(0.12)
    playlist = create_playlist(name, f"Aus der LP-Bibliothek · {len(found)} von {len(tracks)} Titeln", found)
    return {
        "ok": True,
        "playlist": playlist,
        "added": len(found),
        "total": len(tracks),
        "missed": missed[:40],
        "missed_total": len(missed),
    }
