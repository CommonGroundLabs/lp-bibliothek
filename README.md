# LP · Bibliothek

Deine Discogs-Sammlung als durchblätterbarer Katalog: Cover-Flow mit farbigem Backglow,
Liquid-Glass-Wand, Setlisten für Live-Mixe, 30-Sekunden-Vorschauen pro Track.
Sync-Skript (Python) + statische Seite (Vanilla JS) – **kein Backend, kein Build, keine Cloud**.
Eine Android-App dazu (eigenes Repo, baut auf dieser Seite auf) steht unter
[CommonGroundLabs/lp-bibliothek-android](https://github.com/CommonGroundLabs/lp-bibliothek-android).

![Cover-Flow](docs/flow.jpg)

![Glas-Ansicht](docs/glas.jpg)

## Was drin ist

- **Drei Ansichten** – Cover-Flow (ein Cover groß, Nachbarn perspektivisch gestaffelt,
  Ziehen mit Zeiger/Finger dreht den Flow mit, die Cover drehen sich dabei mit, am Rand
  gibt es Widerstand und beim Loslassen rastet er ein; Pfeiltasten, Mausrad und die
  Pfeilknöpfe drehen ihn weich in derselben Bewegung weiter), Raster und eine Glas-Wand mit
  transluzenten Kacheln.
- **Hintergrund, der mitgeht** – die Leuchtflächen färben sich nach den dominanten Farben
  des Albums, das gerade vorne steht, wabern langsam durch den Farbkreis, atmen auf und
  ab und werden heller, während eine Vorschau läuft.
- **Idle-Ansicht im Cover-Flow** – nach 9 Sekunden Ruhe verschwinden Kopfzeile, Titel und
  Bedienelemente, nur die Cover bleiben. Jede Bewegung holt die Oberfläche zurück;
  abschalten lässt sie sich im ☰-Menü („Idle-Ansicht“), die Einstellung bleibt gespeichert.
- **Detailansicht** – großes Cover, Tracklist mit Position/Dauer, Label, Katalognummer,
  Genre, Styles, Land, Format, Datum des Hinzufügens, Link zu Discogs.
- **Suchen, filtern, sortieren** – Volltext über Artist/Titel/Label/Tracknamen; Filter für
  Medium (Vinyl, Cassette …), Genre, Style, Label, Jahrzehnt und eigene Tags; sechs
  Sortierfelder. Zustand bleibt beim Neuladen erhalten.
- **Setlisten für den Livemix** – mehrere benannte Listen, Drag & Drop, pro Eintrag BPM,
  Camelot-Key, Energie 1–5, Notiz und Trackauswahl; Gesamtdauer gegen ein Ziel,
  Energie-Kurve, Übergangsvorschläge, Export als Text/CSV/JSON, JSON-Import, Druckansicht.
- **30-Sekunden-Vorschauen** pro Track (optional, siehe unten) – in der Detailansicht, in
  der Setliste (▷ je Eintrag, oder **Durchhören** als Warteschlange mit 1,5 s Pause dazwischen)
  und im Gig-Modus.
- **Lücken-Finder** – fehlende Studio-Alben der Künstler, von denen du am meisten hast,
  mit Cover, Jahr und Discogs-Link.
- **Album-Trivia** in der Detailansicht – Entstehungsgeschichte, Aufnahme und Beteiligte
  aus Wikipedia, zwei Zeilen mit „mehr anzeigen“ (siehe unten).
- **YouTube-Link** pro Album in der Detailansicht (Suchlink, kein API-Key nötig).
- **Spotify-Export** – aktuelle Setliste als private Playlist (OAuth/PKCE, optional).
- **Hell- und Dunkelmodus** – Umschalter in der Kopfzeile, folgt sonst dem System.
- **Statistik** – Alben, Tracks, Labels, Genres, Jahrzehnte, Zugänge pro Monat, Lücken.
- **Gig-Modus** – große Bühnenansicht fürs Tablet am Pult: Wake Lock, Blättern per Wisch,
  Vorschau-Taste. Startet mit der aktiven Setliste, ohne Setliste mit der ganzen Sammlung
  ab dem Album, das gerade vorne steht.
- **Vollbildmodus** – `F` (oder ☰ → Vollbild): blendet die Kopfzeile aus, die bei
  Mausbewegung kurz wieder erscheint.
- **Aufgeräumte Kopfzeile** – Suche, Filter, Sortierung, Ansicht, Setliste, Hell/Dunkel und
  ein ☰-Menü für Gig-Modus, Vollbild, Lücken-Finder und Statistik.
- Läuft nach dem Sync **offline**; die Seite ist reines HTML/CSS/JS.

## Schnellstart

Voraussetzung: **Python 3.9+** (Windows: bei der Installation „Add python.exe to PATH“ anhaken).

1. **Laden** – `git clone https://github.com/CommonGroundLabs/lp-bibliothek.git`
   oder „Code → Download ZIP“ und entpacken.
2. **Starten** – im Ordner:
   - Windows: Doppelklick auf **`setup.cmd`**
   - macOS/Linux: `python3 setup.py`
3. **Verbinden** – der Browser öffnet `http://127.0.0.1:8765` und fragt nach
   Discogs-Benutzername und Personal Access Token
   ([hier erzeugen](https://www.discogs.com/settings/developers) → „Generate new token“).
   Danach „Sammlung laden“ – der Fortschritt läuft im Fenster mit.

Fertig. Beim nächsten Mal genügt `start.cmd` bzw. `./start.sh` oder
`python3 app_server.py --open`.

![Einrichtung](docs/einrichtung.jpg)

## Was mit dem Token passiert

Der Token wird **nur an den lokalen Server auf deinem Rechner** geschickt, dort geprüft und
in `.env` gespeichert (in `.gitignore`, Dateirechte 600). Er taucht in keiner API-Antwort,
keinem Log und keinem Frontend-Bundle auf. Auf einem öffentlichen Webspace gibt es diese
Endpunkte nicht – dort ist die Seite rein statisch.

Alternativ von Hand: `.env` anlegen mit

```
DISCOGS_USER=dein_benutzername
DISCOGS_TOKEN=dein_personal_access_token
```

## Ohne Account erst mal ansehen

Im Einrichtungsfenster auf **„Erst mal Demo ansehen“** – es entstehen 24 synthetische Alben
mit generierten Covern (`meta.fixture = true`, die Seite weist darauf hin). Der nächste echte
Sync überschreibt alles.

## Sammlung aktualisieren

```bash
python3 sync.py            # inkrementell: neue/entfernte Releases abgleichen
python3 sync.py --force    # alle Details neu laden
python3 sync.py --limit 20 # Testlauf
python3 sync.py --check    # nur Token und Benutzer prüfen
```

Der erste Lauf holt pro Release Details und Cover – bei ~60 Requests/Minute dauert das für
500 Alben rund 20 Minuten, danach nur noch die Deltas. `Ctrl+C` ist jederzeit möglich
(geschrieben wird am Ende). Ergebnis:

```
web/collection.json   # Sammlung inkl. Tracklists, Formate, dominanter Farben
web/covers/*.jpg      # lokal ausgelieferte Cover (max. 1100 px)
```

## Version aktualisieren

```bash
update.cmd              # Windows: Doppelklick
python update.py        # prüfen und aktualisieren
python update.py --check  # nur nachsehen, ob es etwas Neues gibt
```

Das Skript holt nur den **Code** (Git-Checkout: `git pull --ff-only`, sonst das
GitHub-Archiv) und lässt Sammlungsdaten unangetastet: `.env`, `web/collection.json`,
`web/previews.json` und `web/covers/` werden nie überschrieben. Danach `start.cmd`
schließen und neu starten, damit der Server den neuen Code lädt. Aktueller Stand steht in
`VERSION` und `.version`.

## Vorschauen (optional)

Am einfachsten im Programm: Detailansicht öffnen – solange keine Vorschauen vorliegen,
steht dort **„Vorschauen für die Sammlung laden"**. Der Lauf startet im Hintergrund, der
Fortschritt erscheint im Einrichtungsfenster (abbrechbar). Danach die Seite neu laden.

Alternativ auf der Kommandozeile:

```bash
python sync_previews.py                # alle Alben
python sync_previews.py --limit 20     # Testlauf
python sync_previews.py --retry-missed # Fehlschläge erneut versuchen
```

Quelle ist die iTunes-Search-API (Apple Music): kein Key, keine Anmeldung, pro Track eine
30-Sekunden-URL. Es wird **nichts heruntergeladen**, nur gestreamt. Erwartbar sind ~70 % der
Alben – 12"-Singles kleiner Labels fehlen bei Apple Music oft; die Detailansicht sagt das
dann offen. Jede Vorschau zeigt ihre Quelle im Tooltip (`Quelle: …`).

![Vorschau-Leiste](docs/vorschau.jpg)

In der Setliste spielt **Durchhören** alle vorhandenen Clips nacheinander ab (1,5 s Pause
zwischen den Titeln, Knopf zeigt „Stopp 3/8"). Ein Klick auf ein einzelnes ▷ beendet die
Warteschlange und spielt nur diesen Titel; ebenso das Schließen des Mini-Players.

## Lücken-Finder

```bash
python sync_gaps.py            # Künstler aus der Sammlung, Cache nutzen
python sync_gaps.py --refresh  # alles neu von Discogs holen
python sync_gaps.py --artists 30 --min 3
```

Im Programm: **☰ → Lücken in der Sammlung**. Solange keine Analyse existiert, steht dort
„Analyse starten"; danach zeigt die Ansicht je Künstler die fehlenden Studio-Alben
(Cover, Jahr, Klick öffnet die Discogs-Master-Seite). Ergebnis liegt in `web/gaps.json`,
die Discogs-Antworten im Cache `web/gaps_cache.json` (30 Tage gültig), damit ein zweiter
Lauf nur Sekunden braucht.

Grundlage sind die Künstler mit mindestens 4 Alben in der Sammlung (`--min`), sortiert nach
Anzahl. Gefiltert wird grob: keine Kompilationen, Live-, Bootleg- oder Box-Set-Ausgaben.
Bei sehr großen Diskografien (Yes, Genesis) bleibt der eine oder andere Live-Titel übrig –
die Liste ist als Stöberhilfe gedacht, nicht als vollständige Diskografie.

## Album-Trivia (Wikipedia)

```bash
python sync_trivia.py              # holt, was fehlt oder älter als 120 Tage ist
python sync_trivia.py --limit 20   # erst mal 20 Alben
python sync_trivia.py --refresh    # alles neu fragen
python sync_trivia.py --lang en    # nur englischsprachige Wikipedia
```

Im Programm: **☰ → Trivia zu Alben laden** (läuft im Fortschrittsfenster, etwa eine Sekunde
pro Album). Danach steht in der Detailansicht unter den Fakten ein Kasten „Hintergrund“:
zwei Zeilen Entstehungsgeschichte, darunter **mehr anzeigen** / **weniger anzeigen** und
rechts der Link auf den Wikipedia-Artikel.

Woher die Texte kommen: gesucht wird in der deutschsprachigen, sonst in der
englischsprachigen Wikipedia nach `<Artist> <Titel> Album`. Ein Treffer zählt nur, wenn das
Lemma den Albumtitel trägt (Seiten zu Song, Single, Band oder Begriffsklärung werden
verworfen) und der Artist im Artikeltext vorkommt. Gelesen werden nur die Abschnitte zu
Hintergrund/Geschichte, Entstehung, Aufnahme, Produktion, Komposition, Besetzung bzw.
Background, Recording, Composition, Personnel – **nicht** Rezeption, Charts, Tracklisten.
Auf etwa 1500 Zeichen gekürzt, gespeichert in `web/trivia.json`, die Rohabfragen im Cache
`web/trivia_cache.json` (120 Tage gültig). Kein API-Schlüssel, nur lesende Abfragen; die
Texte stehen unter CC BY-SA 4.0 (Quelle wird in der Ansicht verlinkt). Gibt es keinen
passenden Artikel, bleibt der Kasten weg.

## Spotify-Playlist aus der Setliste

Einmalig einrichten (ca. 2 Minuten):

1. <https://developer.spotify.com/dashboard> → **Create app**, Name beliebig.
2. Unter **Redirect URIs** exakt `http://127.0.0.1:8765/callback` eintragen
   (der Dialog zeigt die URI auch an, falls der Server auf einem anderen Port läuft).
3. **Client ID** kopieren, im Programm unter Setliste → **Spotify** einfügen, speichern.
4. **Mit Spotify verbinden** – der Browser öffnet die Anmeldung, danach schließt sich das
   Fenster. Kein Client-Secret, kein Passwort im Programm: OAuth 2.0 mit PKCE.

Danach: Setliste öffnen → **Spotify** → **Playlist erstellen**. Jeder Eintrag wird gesucht
(gewählter Track, sonst der erste Track des Albums), Treffer landen in einer **privaten**
Playlist `Setlistenname · Datum`. Nicht gefundene Titel werden aufgelistet – für Platten,
die es bei Spotify nicht gibt, ist das der Normalfall.

Ohne Spotify-Konto nutzt **Liste kopieren** denselben Export als Textliste (z. B. für
Soundiiz oder TuneMyMusic).

Zugangsdaten liegen in `spotify.json` (in `.gitignore`), Tokens werden automatisch
erneuert. Der Export läuft nur über den lokalen Server; auf einem rein statischen Webspace
gibt es diesen Knopf nicht.

## Bedienung

| Aktion | Desktop | Mobil |
|---|---|---|
| blättern | ← → ↑ ↓, Mausrad, Klick auf Nachbarcover, Ziehen, Slider | Wischen |
| Details | Klick aufs mittlere Cover, `Enter` | Tipp aufs Cover |
| schließen | `Esc`, Klick außerhalb | Zurück / × |
| Ansicht | Umschalter in der Kopfzeile (Flow · Raster · Glas) | dito |
| Suche | Suchfeld (Artist, Titel, Label, Tracks) | Suchfeld |
| Zufall | `R` oder „⤨ Zufall“ | Button |
| Setlisten | `S` oder „Setliste“ | Button |
| Filter | Button „Filter“ in der Kopfzeile | Button |
| Vorschau | `P` oder `▷` am Track/Setlisteneintrag | `▷` |
| Gig-Modus | `G` oder ☰ → Gig-Modus | ☰ → Gig-Modus |
| Vollbild | `F` oder ☰ → Vollbild | ☰ → Vollbild |
| Lücken | ☰ → Lücken in der Sammlung | ☰ → Lücken |
| Statistik | ☰ → Statistik | ☰ → Statistik |
| Trivia | ☰ → Trivia zu Alben laden | dito |
| Hell/Dunkel | Mond/Sonne in der Kopfzeile | dito |

Eigene Notizen (Setlisten, BPM/Key/Energie, Tags) bleiben im `localStorage` des Browsers;
sind zwei Tabs offen, gleichen sie sich über `storage`-Events ab. Sie werden nie an Discogs
oder sonst wohin geschickt.

## Nur die Seite hosten

Nach dem Sync genügt der Ordner `web/` (HTML, CSS, JS, `collection.json`, `covers/`) – per
FTP/SFTP auf den Webspace kopieren, fertig. Kein PHP, kein Node, keine Datenbank.
Relative Pfade funktionieren auch in einem Unterordner wie `https://example.org/lps/`.

`collection.json`, `previews.json`, `trivia.json` und `covers/` sind bewusst **nicht** im Repo:
sie gehören zur jeweiligen Sammlung.

## Android-App

Fertige APK zum Installieren: [Releases von lp-bibliothek-android](https://github.com/CommonGroundLabs/lp-bibliothek-android/releases/latest).
Die App ist ein eigener Capacitor-Mantel um diese Seite (Repo
[CommonGroundLabs/lp-bibliothek-android](https://github.com/CommonGroundLabs/lp-bibliothek-android),
Seite als Submodul). Sie holt sich ihre Sammlung **selbst von Discogs** – beim ersten Start
Discogs-Benutzername und Personal Access Token eintragen, dann lädt die App Sammlung, Cover
und Tracklisten direkt von der Discogs-API (gleiche Regeln wie `sync.py`: ein Request pro
Sekunde, ~1 h für 2700 Alben, Abbrechen mit Fortschritt, inkrementell beim nächsten Mal;
`web/discogs.js`). Danach läuft sie offline; **☰ → Daten aktualisieren** holt Neues.

Wer die Sammlung schon am Rechner hat, kann sie alternativ per QR-Code übernehmen: im
Ordner `lp-bibliothek/` **`start_lan.cmd`** starten (bzw. `python app_server.py --lan`), in
der Bibliothek **☰ → Aufs Handy (QR)** öffnen, in der App „Vom Rechner holen (QR)“ → Code
scannen. Die App holt dann Sammlung, Cover, Vorschauen, Trivia und Lücken vom Rechner
(derselbe Weg über jeden Webspace mit dem Ordner `web/`); der Server liefert nur statische
Dateien, die `/api`-Endpunkte bleiben lokal.

Dazu gibt es die Variante mit **eingebauter Sammlung** (im App-Repo `build_apk.cmd` ohne
Zusatz, ~215 MB) – die läuft ohne jeden Abgleich, Neues kommt per Discogs oder QR dazu.

Auf der Seite selbst sind für die App nur ein paar Haken nötig, die im Browser wirkungslos
sind: `IS_APP` in `app.js` (blendet Server-Funktionen aus, holt Daten in den App-Speicher),
der QR-Dialog (☰ → Aufs Handy), die Zurück-Taste, die `env(safe-area-inset-*)`-Regeln und die
lokale Inter-Schrift in `web/fonts/`. Der QR-Code wird mit `web/vendor/qrcode.min.js`
(qrcode-generator, MIT) direkt im Browser gezeichnet.

## Struktur

```
lp-bibliothek/
├─ setup.py / setup.cmd     # Erststart: Abhängigkeiten prüfen, Server + Browser
├─ app_server.py            # lokaler Server + Einrichtungs-API (/api/connect, /api/sync …)
├─ sync.py                  # Discogs-Sync: Details, Cover, dominante Farben
├─ sync_previews.py         # 30-s-Vorschauen (iTunes Search API)
├─ sync_gaps.py             # Lücken-Finder: fehlende Alben der Kern-Künstler
├─ sync_trivia.py           # Album-Trivia aus Wikipedia (Entstehung, Besetzung)
├─ spotify.py               # Spotify-Export (OAuth/PKCE), nur lokal
├─ update.py / update.cmd   # Code-Update von GitHub, Daten bleiben erhalten
├─ VERSION                  # Versionsnummer der Installation
├─ start.cmd / start.sh     # täglicher Start (nur lokal)
├─ start_lan.cmd            # fürs Handy: im Heimnetz erreichbar (0.0.0.0), /api bleibt lokal
├─ dev/make_fixture.py      # synthetische Demo-Daten
├─ docs/                    # Screenshots für diese README
└─ web/
   ├─ index.html
   ├─ style.css
   ├─ app.js                # Flow, Filter, Detail, Setlisten, Vorschau, Einrichtung
   ├─ discogs.js            # Discogs-Sync in der App (Collection, Release-Details, Cover, Farben)
   ├─ fonts/                # Inter als woff2 (lokal, offline)
   ├─ vendor/qrcode.min.js  # QR-Codes zeichnen (qrcode-generator, MIT)
   ├─ collection.json       # entsteht beim Sync
   └─ covers/               # entsteht beim Sync
```

## Technische Notizen

- **Virtualisierter Cover-Flow**: nur 5–9 Cover-Elemente im DOM, unabhängig von der
  Sammlungsgröße; Positionen werden über `transform` animiert (60 fps).
- **Glow** aus den dominanten Cover-Farben (Median-Cut + Hue-Diversifizierung, berechnet
  beim Sync), weicher Farbwechsel über drei geblurrte Flächen.
- **Sicherheit**: Token nur lokal; alle Discogs-Felder im Frontend HTML-escaped;
  API-Endpunkte des Assistenten antworten ausschließlich auf `127.0.0.1`/`localhost`.
- **Barrierefreiheit**: Covers sind Buttons mit Alt-Text, Detail ist ein `role="dialog"`
  mit Fokus-Rückgabe, sichtbarer Fokusring, `prefers-reduced-motion` wird respektiert.
- **Fehlerfälle**: fehlendes Cover → Farbverlauf mit Initialen, fehlende Tracklist →
  Hinweis, fehlendes Jahr → „unbekannt“ (nie 0).
- **Cache-Busting**: `index.html` lädt `style.css?v=N` / `app.js?v=N` – nach Änderungen
  die Zahl erhöhen.

## Bekannte Grenzen

- 12"-Singles kleiner Labels haben oft keine Apple-Music-Vorschau (kein Fehler, nur Lücke).
- Der Sync braucht eine Internetverbindung zu Discogs; die Seite selbst läuft danach ohne.
- Setlisten und Metadaten hängen am Browser-Profil – für ein zweites Gerät die JSON-Datei
  exportieren und dort importieren.

## Lizenz

MIT – siehe [LICENSE](LICENSE). Discogs-Daten und Cover gehören ihren Rechten; das Projekt
lädt sie nur für den privaten Gebrauch.
