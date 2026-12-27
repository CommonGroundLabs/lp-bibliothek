'use strict';

/* Discogs-Sync in der App: holt die Sammlung direkt von api.discogs.com in den App-Speicher.
   Portierung von sync.py (Collection-Liste, Release-Details, Cover auf 1100 px, dominante
   Farben per Median-Cut, inkrementelles Wiederverwenden, Fortschritt, Abbrechen).
   Laeuft nur in der Android-App (CapacitorHttp + Filesystem), die Seite am Rechner nutzt
   weiterhin sync.py ueber den lokalen Server. */

const DG = {
  api: 'https://api.discogs.com',
  ua: 'LP-Bibliothek/1.3 +https://github.com/CommonGroundLabs/lp-bibliothek',
  minInterval: 1050,      // ~57 Anfragen/Minute (Limit 60)
  last: 0,
  requests: 0,
  token: '',
  user: '',
  cancel: false,
};
const KEY_DG = 'lpb.discogs';
const DG_DEFAULT_COLORS = ['#3b3b46', '#2b2b34', '#4a4a58'];

/* ---------------------------------------------------------------- Zugang */

function dgCreds() {
  try {
    const raw = localStorage.getItem(KEY_DG);
    if (!raw) return null;
    const c = JSON.parse(raw);
    if (c && c.user && c.token) return c;
  } catch (err) { /* egal */ }
  return null;
}

function dgSaveCreds(creds) {
  try { localStorage.setItem(KEY_DG, JSON.stringify({ user: creds.user, token: creds.token })); } catch (err) { /* egal */ }
}

const dgSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function dgThrottle() {
  const wait = DG.minInterval - (Date.now() - DG.last);
  if (wait > 0) await dgSleep(wait);
  DG.last = Date.now();
}

/* GET gegen die Discogs-API (JSON). Wirft bei 401/404 sofort, wiederholt 429 und 5xx. */
async function dgGet(url, params, token) {
  const H = capPlugin('CapacitorHttp');
  if (!H) throw new Error('HTTP ist nicht verfügbar.');
  let full = url;
  if (params) full += `?${new URLSearchParams(params).toString()}`;
  const headers = {
    'User-Agent': DG.ua,
    Authorization: `Discogs token=${token || DG.token}`,
    Accept: 'application/json',
  };
  let lastError = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await dgThrottle();
    let res = null;
    try {
      res = await H.get({ url: full, headers, responseType: 'text' });
    } catch (err) {
      lastError = err;
      await dgSleep(3000 * (attempt + 1));
      continue;
    }
    DG.requests += 1;
    const status = Number(res && res.status) || 0;
    if (status === 200) {
      if (typeof res.data === 'string') return JSON.parse(res.data);
      return res.data;
    }
    if (status === 429) {
      const h = (res && res.headers) || {};
      const wait = Number(h['Retry-After'] || h['retry-after'] || 0) || 5 * (attempt + 1);
      await dgSleep(wait * 1000);
      lastError = new Error('Rate-Limit (429)');
      continue;
    }
    if (status >= 500) {
      lastError = new Error(`Discogs-Server ${status}`);
      await dgSleep(3000 * Math.pow(2, attempt));
      continue;
    }
    if (status === 401) throw new Error('Token ungültig (401) – bitte den Token prüfen.');
    if (status === 404) throw new Error('Nicht gefunden (404) – Benutzername prüfen?');
    throw new Error(`Discogs antwortet mit HTTP ${status}`);
  }
  throw new Error(`Discogs nicht erreichbar (${lastError && lastError.message ? lastError.message : 'Zeitüberschreitung'})`);
}

/* ---------------------------------------------------------------- Farben (Port von dominant_colors) */

function dgRgbToHsl(r, g, b) {
  const rn = r / 255; const gn = g / 255; const bn = b / 255;
  const mx = Math.max(rn, gn, bn); const mn = Math.min(rn, gn, bn);
  const light = (mx + mn) / 2;
  if (mx === mn) return [0, 0, light];
  const delta = mx - mn;
  const sat = light > 0.5 ? delta / (2 - mx - mn) : delta / (mx + mn);
  let hue;
  if (mx === rn) hue = ((gn - bn) / delta) % 6;
  else if (mx === gn) hue = (bn - rn) / delta + 2;
  else hue = (rn - gn) / delta + 4;
  return [hue * 60, sat, light];
}

function dgHslToHex(hueIn, satIn, lightIn) {
  const hue = ((hueIn % 360) + 360) % 360 / 360;
  const sat = Math.max(0, Math.min(1, satIn));
  const light = Math.max(0, Math.min(1, lightIn));
  const hex2 = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
  if (sat === 0) {
    const v = hex2(light);
    return `#${v}${v}${v}`;
  }
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const channel = (tIn) => {
    let t = tIn % 1;
    if (t < 0) t += 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return `#${hex2(channel(hue + 1 / 3))}${hex2(channel(hue))}${hex2(channel(hue - 1 / 3))}`;
}

function dgHueGap(a, b) {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

/* Median-Cut auf RGB-Tripeln; liefert [{count, rgb:[r,g,b]}, ...] */
function dgQuantize(pixels, want) {
  const makeBox = (arr) => {
    let rmin = 255; let rmax = 0; let gmin = 255; let gmax = 0; let bmin = 255; let bmax = 0;
    for (const p of arr) {
      if (p[0] < rmin) rmin = p[0]; if (p[0] > rmax) rmax = p[0];
      if (p[1] < gmin) gmin = p[1]; if (p[1] > gmax) gmax = p[1];
      if (p[2] < bmin) bmin = p[2]; if (p[2] > bmax) bmax = p[2];
    }
    return { arr, rmin, rmax, gmin, gmax, bmin, bmax };
  };
  let boxes = [makeBox(pixels)];
  while (boxes.length < want) {
    let bi = -1; let best = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      const b = boxes[i];
      if (b.arr.length < 2) continue;
      const vol = (b.rmax - b.rmin + 1) * (b.gmax - b.gmin + 1) * (b.bmax - b.bmin + 1);
      if (vol > best) { best = vol; bi = i; }
    }
    if (bi < 0) break;
    const b = boxes[bi];
    const rs = b.rmax - b.rmin; const gs = b.gmax - b.gmin; const bs = b.bmax - b.bmin;
    const ch = rs >= gs && rs >= bs ? 0 : (gs >= bs ? 1 : 2);
    b.arr.sort((p, q) => p[ch] - q[ch]);
    const mid = b.arr.length >> 1;
    const a = b.arr.slice(0, mid); const c = b.arr.slice(mid);
    boxes.splice(bi, 1, makeBox(a), makeBox(c));
  }
  return boxes.map((b) => {
    let r = 0; let g = 0; let bl = 0;
    for (const p of b.arr) { r += p[0]; g += p[1]; bl += p[2]; }
    const n = b.arr.length || 1;
    return { count: b.arr.length, rgb: [r / n, g / n, bl / n] };
  });
}

/* 2-3 dominante, glow-taugliche Farben aus einem Canvas (gleiche Regeln wie sync.py). */
function dgDominantColors(canvas) {
  try {
    const max = 110;
    const s = Math.min(max / Math.max(canvas.width, canvas.height), 1);
    const w = Math.max(1, Math.round(canvas.width * s));
    const h = Math.max(1, Math.round(canvas.height * s));
    const small = document.createElement('canvas');
    small.width = w; small.height = h;
    const ctx = small.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const pixels = [];
    for (let i = 0; i < data.length; i += 4) pixels.push([data[i], data[i + 1], data[i + 2]]);
    const buckets = dgQuantize(pixels, 16);
    const scored = [];
    for (const { count, rgb } of buckets) {
      const [hue, sat, light] = dgRgbToHsl(rgb[0], rgb[1], rgb[2]);
      if (light > 0.94 || light < 0.04) continue;
      scored.push([Math.pow(count, 0.75) * (0.30 + sat) * (1.0 - Math.abs(light - 0.5)), hue, sat, light]);
    }
    if (!scored.length) {
      const top = buckets.slice().sort((a, b) => b.count - a.count).slice(0, 3);
      for (const { count, rgb } of top) {
        const [hue, sat, light] = dgRgbToHsl(rgb[0], rgb[1], rgb[2]);
        scored.push([count, hue, sat, light]);
      }
    }
    scored.sort((a, b) => b[0] - a[0]);
    const chosen = [];
    for (const item of scored) {
      if (chosen.some((c) => dgHueGap(item[1], c[0]) < 28)) continue;
      chosen.push([item[1], item[2], item[3]]);
      if (chosen.length === 3) break;
    }
    let i = 0;
    while (chosen.length < 3 && scored.length) {
      const best = scored[i % scored.length];
      chosen.push([best[1], best[2], best[3]]);
      i += 1;
    }
    return chosen.map(([hue, sat, light]) => dgHslToHex(
      hue,
      Math.min(1, sat * 1.25 + 0.10),
      Math.min(0.62, Math.max(0.40, light * 0.85 + 0.14)),
    ));
  } catch (err) {
    return DG_DEFAULT_COLORS.slice();
  }
}

/* ---------------------------------------------------------------- Aufbereitung (wie build_entry) */

function dgFormatSummary(formats) {
  const parts = [];
  for (const fmt of formats || []) {
    const name = String(fmt.name || '').trim();
    const qty = String(fmt.qty || '').trim();
    let head = name;
    if (qty && qty !== '1') head = name ? `${qty}× ${name}` : qty;
    const descs = (fmt.descriptions || []).filter((x) => x);
    const chunk = head ? [head, ...descs].join(', ') : descs.join(', ');
    if (chunk) parts.push(chunk);
  }
  return parts.join(' · ');
}

function dgPickImage(images) {
  if (!images || !images.length) return null;
  const primary = images.filter((i) => i.type === 'primary');
  for (const cand of [...primary, ...images]) {
    const uri = cand.uri || cand.uri150;
    if (uri) return uri;
  }
  return null;
}

function dgTimestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const oh = pad(Math.floor(Math.abs(off) / 60));
  const om = pad(Math.abs(off) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${oh}${om}`;
}

function dgBuildEntry(item, release, coverRel, colors) {
  const info = item.basic_information || {};
  const rel = release || {};
  const labels = [];
  for (const lab of rel.labels || info.labels || []) {
    const entry = { name: String(lab.name || '').trim(), catno: String(lab.catno || '').trim() };
    if (entry.name || entry.catno) labels.push(entry);
  }
  let artists = (info.artists || []).map((a) => a.name).filter(Boolean);
  if (!artists.length) artists = (rel.artists || []).map((a) => a.name).filter(Boolean);
  const tracks = [];
  for (const tr of rel.tracklist || []) {
    const title = String(tr.title || '').trim();
    if (!title) continue;
    tracks.push({
      position: String(tr.position || '').trim(),
      title,
      duration: String(tr.duration || '').trim(),
    });
  }
  const genres = rel.genres || info.genres || [];
  const styles = rel.styles || info.styles || [];
  const formats = rel.formats || info.formats || [];
  let year = rel.year || info.year || 0;
  year = Number(year) || 0;
  const releaseId = info.id || rel.id;
  return {
    instance_id: item.instance_id,
    release_id: releaseId,
    artist: artists.length ? artists.join(', ') : 'Unbekannt',
    title: String(info.title || rel.title || 'Ohne Titel').trim(),
    year,
    labels,
    label: labels.length ? labels[0].name : '',
    catno: (labels.find((l) => l.catno) || {}).catno || '',
    genres: genres.filter(Boolean),
    styles: styles.filter(Boolean),
    country: rel.country || '',
    formats: formats.map((f) => ({
      name: f.name || '',
      qty: f.qty || '',
      descriptions: (f.descriptions || []).filter(Boolean),
    })),
    format: dgFormatSummary(formats),
    added: item.date_added || '',
    rating: item.rating || 0,
    cover: coverRel,
    colors: colors || DG_DEFAULT_COLORS.slice(),
    tracklist: tracks,
    notes: String(rel.notes || '').trim().slice(0, 400),
    discogs_url: `https://www.discogs.com/release/${releaseId}`,
  };
}

/* ---------------------------------------------------------------- Cover + Speicher */

function dgBase64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/* Laedt ein Cover, verkleinert auf max. 1100 px, speichert JPEG (q86) im App-Speicher.
   Liefert {cover, colors} – cover ist null, wenn das Bild fehlt/kaputt ist. */
async function dgSaveCover(url, releaseId) {
  const name = `${releaseId}.jpg`;
  if (STORE.covers.has(name)) {
    const cover = `covers/${name}`;
    return { cover, colors: null };   // Farbe kommt aus dem alten Eintrag oder wird neu berechnet
  }
  try {
    const H = capPlugin('CapacitorHttp');
    const F = capPlugin('Filesystem');
    const res = await H.get({
      url,
      headers: { 'User-Agent': DG.ua, Authorization: `Discogs token=${DG.token}` },
      responseType: 'blob',
    });
    if (Number(res && res.status) !== 200 || typeof res.data !== 'string' || res.data.length < 200) return { cover: null, colors: null };
    const blob = dgBase64ToBlob(res.data, 'image/jpeg');
    const bmp = await createImageBitmap(blob);
    const maxPx = 1100;
    const scale = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const colors = dgDominantColors(canvas);
    const b64 = canvas.toDataURL('image/jpeg', 0.86).split(',')[1];
    await F.writeFile({ path: `${STORE.dir}/covers/${name}`, directory: 'DATA', data: b64 });
    STORE.covers.add(name);
    return { cover: `covers/${name}`, colors };
  } catch (err) {
    return { cover: null, colors: null };
  }
}

/* Falls das Cover schon im Speicher liegt (Wiederaufnahme), Farben aus der Datei rechnen. */
async function dgColorsFromStoredCover(coverRel) {
  try {
    const res = await fetch(convSrc(`${STORE.base}/${coverRel}`), { cache: 'no-store' });
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    canvas.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    return dgDominantColors(canvas);
  } catch (err) {
    return null;
  }
}

async function dgWriteCollection(albums, username) {
  const F = capPlugin('Filesystem');
  const noYear = albums.filter((a) => !a.year).length;
  const noCover = albums.filter((a) => !a.cover).length;
  const noTracks = albums.filter((a) => !a.tracklist || !a.tracklist.length).length;
  const payload = {
    meta: {
      schema: 1,
      username,
      generated_at: dgTimestamp(),
      count: albums.length,
      fixture: false,
      stats: { without_year: noYear, without_cover: noCover, without_tracklist: noTracks },
    },
    albums,
  };
  await F.mkdir({ path: STORE.dir, directory: 'DATA', recursive: true }).catch(() => {});
  await F.writeFile({ path: `${STORE.dir}/collection.json`, directory: 'DATA', data: JSON.stringify(payload), encoding: 'utf8' });
  STORE.files.add('collection.json');
  return payload;
}

/* ---------------------------------------------------------------- Lauf */

/* Holt Sammlung + Releases + Cover direkt von Discogs in den App-Speicher.
   ui = { stage, count, bar, fill, err, log }; liefert true bei Erfolg. */
async function dgSync(creds, ui) {
  const F = capPlugin('Filesystem');
  const say = (text, count) => {
    if (ui && ui.stage) ui.stage.textContent = text;
    if (ui && ui.count) ui.count.textContent = count || '';
  };
  const prog = (done, total) => {
    if (!ui || !ui.bar || !ui.fill) return;
    if (!total) { ui.bar.classList.add('indet'); return; }
    ui.bar.classList.remove('indet');
    ui.fill.style.width = `${Math.round((done / total) * 100)}%`;
  };
  const fail = (msg) => {
    if (ui && ui.err) { ui.err.hidden = !msg; ui.err.textContent = msg || ''; }
    return false;
  };
  const logLine = (text) => {
    if (!ui || !ui.log) return;
    ui.log.hidden = false;
    ui.log.textContent = `${ui.log.textContent ? `${ui.log.textContent}\n` : ''}${text}`;
    ui.log.scrollTop = ui.log.scrollHeight;
  };
  if (!F) return fail('Kein Zugriff auf den App-Speicher.');
  fail('');
  DG.cancel = false;
  DG.requests = 0;
  DG.last = 0;
  DG.token = creds.token;
  DG.user = creds.user;
  if (ui && ui.log) { ui.log.hidden = true; ui.log.textContent = ''; }

  await F.mkdir({ path: STORE.dir, directory: 'DATA', recursive: true }).catch(() => {});
  await F.mkdir({ path: `${STORE.dir}/covers`, directory: 'DATA', recursive: true }).catch(() => {});
  if (!STORE.base) {
    try {
      const uri = await F.getUri({ path: STORE.dir, directory: 'DATA' });
      STORE.base = String(uri.uri || '').replace(/\/+$/, '');
    } catch (err) { return fail('Der App-Speicher ist nicht erreichbar.'); }
  }

  DG.running = true;
  try {
    say('Verbinde mit Discogs …');
    prog(0, 0);
    await dgGet(`${DG.api}/oauth/identity`, null, creds.token);
    dgSaveCreds(creds);

    /* Bestand fuer inkrementelles Wiederverwenden */
    let prev = {};
    if (storeHas('collection.json')) {
      try { prev = await storeJson('collection.json'); } catch (err) { prev = {}; }
    }
    const prevByInstance = new Map();
    for (const a of (prev.albums || [])) if (a && a.instance_id != null) prevByInstance.set(a.instance_id, a);

    /* Collection-Liste (seitenweise, 100 pro Seite) */
    const items = [];
    let page = 1;
    let pages = 1;
    let totalItems = 0;
    while (page <= pages) {
      if (DG.cancel) break;
      say(`Sammlung wird gelesen (Seite ${page}) …`);
      const payload = await dgGet(
        `${DG.api}/users/${encodeURIComponent(creds.user)}/collection/folders/0/releases`,
        { per_page: 100, page, sort: 'added', sort_order: 'desc' },
      );
      const pg = payload.pagination || {};
      pages = Number(pg.pages) || 1;
      totalItems = Number(pg.items) || totalItems;
      items.push(...(payload.releases || []));
      logLine(`Sammlung: Seite ${page}/${pages} · ${items.length}${totalItems ? ` von ${totalItems} Einträgen` : ' Einträge'}`);
      page += 1;
    }
    if (DG.cancel) { if (ui && ui.cancel) ui.cancel.hidden = true; say('Abgebrochen – nichts geändert.'); return false; }
    if (!items.length) return fail('Die Sammlung ist leer (oder der Benutzername stimmt nicht).');

    const albums = [];
    let reused = 0;
    let fresh = 0;
    let errors = 0;
    const total = items.length;
    say('Releases werden geladen …', `0 / ${total}`);
    prog(0, total);

    for (let idx = 0; idx < items.length; idx += 1) {
      if (DG.cancel) break;
      const item = items[idx];
      const info = item.basic_information || {};
      const releaseId = info.id;
      const old = prevByInstance.get(item.instance_id);
      const coverName = `${releaseId}.jpg`;
      const reusable = old
        && old.release_id === releaseId
        && Array.isArray(old.tracklist)
        && Array.isArray(old.colors) && old.colors.length
        && (!old.cover || STORE.covers.has(coverName));
      if (reusable) {
        albums.push(old);
        reused += 1;
      } else {
        let release = null;
        try {
          release = await dgGet(`${DG.api}/releases/${releaseId}`);
        } catch (err) {
          errors += 1;
          logLine(`  ! Release ${releaseId}: ${err.message}`);
        }
        let coverRel = null;
        let colors = null;
        if (release) {
          const img = dgPickImage(release.images);
          if (img) {
            const saved = await dgSaveCover(img, releaseId);
            coverRel = saved.cover;
            colors = saved.colors;
            if (coverRel && !colors) {
              colors = await dgColorsFromStoredCover(coverRel);
              if (!colors) { STORE.covers.delete(coverName); coverRel = null; }
            }
          }
        }
        albums.push(dgBuildEntry(item, release, coverRel, colors || DG_DEFAULT_COLORS.slice()));
        fresh += 1;
      }
      const done = idx + 1;
      if (done % 4 === 0 || done === total) {
        prog(done, total);
        say('Releases werden geladen …', `${done} / ${total}`);
      }
      if (done % 25 === 0) {
        logLine(`${done}/${total} · ${fresh} neu, ${reused} aus Bestand`);
        try { await dgWriteCollection(albums, creds.user); } catch (err) { /* naechster Versuch beim naechsten Speichern */ }
      }
    }

    const cancelled = DG.cancel;
    await dgWriteCollection(albums, creds.user);
    logLine(cancelled
      ? `Abgebrochen bei ${albums.length} von ${total} – Stand gespeichert.`
      : `Fertig: ${albums.length} Alben · ${fresh} neu · ${reused} aus Bestand · ${errors} Fehler · ${DG.requests} Anfragen`);
    if (cancelled) {
      say(`Abgebrochen – ${albums.length} von ${total} gespeichert`, '');
      return true;   // Teilergebnis liegt im Speicher, App laedt neu
    }
    prog(1, 1);
    say('Fertig', `${albums.length} Alben`);
    return true;
  } catch (err) {
    return fail(err && err.message ? err.message : String(err));
  } finally {
    DG.running = false;
  }
}
